import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

export type WikiLang = "pt" | "en";

export type WikiArticle = {
  title: string;
  pageid: number;
  extract: string;
  lang: WikiLang;
};

export type WikiGroupArticle = {
  title: string;
  pageid: number;
};

export type WikiGroup = {
  subject: string;
  category: string;
  pages: number;
  articles: WikiGroupArticle[];
  more: boolean;
  loaded: boolean;
};

const GROUP_CAP = 1000;
const UA = "FolioWikiTrainer/1.0 (educational mini-LM lab)";
const HOST: Record<WikiLang, string> = {
  pt: "https://pt.wikipedia.org",
  en: "https://en.wikipedia.org",
};

function asLang(value: unknown): WikiLang {
  return value === "en" ? "en" : "pt";
}

export function cleanExtract(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function wikiGet(lang: WikiLang, params: Record<string, string>): Promise<unknown> {
  const url = new URL(`${HOST[lang]}/w/api.php`);
  for (const [key, val] of Object.entries(params)) url.searchParams.set(key, val);
  url.searchParams.set("format", "json");
  let response = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    response = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
  }
  if (!response.ok) throw new Error(`A Wikipédia não respondeu (${response.status}).`);
  return response.json();
}

function subjectOf(title: string): string {
  return title.replace(/^Categoria:/, "").replace(/^Category:/, "");
}

function junkCategory(title: string): boolean {
  const name = subjectOf(title);
  if (name.startsWith("!") || name.startsWith("Wikipédia") || name.startsWith("Wikipedia")) return true;
  return /esboç|stub|desambigu|disambigu|predefini|template|portal|manuten|redir|nascid|mortos|deaths|births|biograf|professor/i.test(
    name,
  );
}

function isOutline(title: string, hub: string): boolean {
  const name = subjectOf(title).toLowerCase();
  const hubName = subjectOf(hub).toLowerCase();
  return name.includes(hubName) && /áreas|areas|fields|branches|ramos|disciplinas/.test(name);
}

export async function researchTopics(lang: WikiLang, query: string): Promise<WikiGroup[]> {
  const found = (await wikiGet(lang, {
    action: "query",
    list: "search",
    srsearch: query,
    srnamespace: "14",
    srlimit: "8",
    utf8: "1",
  })) as {
    query?: { search?: Array<{ title: string }> };
  };
  const categories = (found.query?.search ?? []).map((hit) => hit.title).filter((title) => !junkCategory(title));
  const hub = categories[0];
  if (!hub) return articleFallback(lang, query);

  const subJson = (await wikiGet(lang, {
    action: "query",
    list: "categorymembers",
    cmtitle: hub,
    cmtype: "subcat",
    cmlimit: "50",
  })) as { query?: { categorymembers?: Array<{ title: string }> } };
  const children = (subJson.query?.categorymembers ?? []).map((row) => row.title).filter((title) => !junkCategory(title));
  const outline = children.find((title) => isOutline(title, hub));
  let branches = children.filter((title) => title !== outline);
  if (outline) {
    const areaJson = (await wikiGet(lang, {
      action: "query",
      list: "categorymembers",
      cmtitle: outline,
      cmtype: "subcat",
      cmlimit: "50",
    })) as { query?: { categorymembers?: Array<{ title: string }> } };
    const areas = (areaJson.query?.categorymembers ?? [])
      .map((row) => row.title)
      .filter((title) => !junkCategory(title));
    branches = [...new Set([...areas, ...branches])];
  }
  if (branches.length === 0) branches = [hub];

  const info = (await wikiGet(lang, {
    action: "query",
    prop: "categoryinfo",
    titles: branches.slice(0, 40).join("|"),
  })) as {
    query?: { pages?: Record<string, { title?: string; categoryinfo?: { pages?: number } }> };
  };
  const ranked = Object.values(info.query?.pages ?? {})
    .map((page) => ({
      category: page.title || "",
      pages: page.categoryinfo?.pages ?? 0,
    }))
    .filter((row) => row.category && !junkCategory(row.category))
    .sort((a, b) => b.pages - a.pages)
    .slice(0, 6);

  const chosen = ranked.length > 0 ? ranked : branches.slice(0, 6).map((category) => ({ category, pages: 0 }));
  const groups: WikiGroup[] = [];
  for (let i = 0; i < chosen.length; i++) {
    const row = chosen[i];
    if (i > 0) {
      groups.push({
        subject: subjectOf(row.category),
        category: row.category,
        pages: row.pages,
        articles: [],
        more: row.pages > GROUP_CAP,
        loaded: false,
      });
      continue;
    }
    const loaded = await collectGroup(lang, row.category);
    groups.push({
      subject: subjectOf(row.category),
      category: row.category,
      pages: Math.max(row.pages, loaded.articles.length),
      articles: loaded.articles,
      more: loaded.more,
      loaded: true,
    });
  }
  return groups;
}

async function articleFallback(lang: WikiLang, query: string): Promise<WikiGroup[]> {
  const json = (await wikiGet(lang, {
    action: "query",
    list: "search",
    srsearch: query,
    srlimit: "20",
    utf8: "1",
  })) as { query?: { search?: Array<{ title: string; pageid: number }> } };
  const articles = (json.query?.search ?? []).map((hit) => ({ title: hit.title, pageid: hit.pageid }));
  if (articles.length === 0) return [];
  return [{ subject: query, category: "", pages: articles.length, articles, more: false, loaded: true }];
}

export async function collectGroup(lang: WikiLang, category: string): Promise<{ articles: WikiGroupArticle[]; more: boolean }> {
  const articles: WikiGroupArticle[] = [];
  const seenPage = new Set<number>();
  const seenCat = new Set<string>([category]);
  const queue = [category];
  let calls = 0;
  let more = false;
  while (queue.length > 0 && articles.length < GROUP_CAP && calls < 4) {
    const current = queue.shift()!;
    let cont = "";
    let pending = false;
    do {
      if (calls >= 4 || articles.length >= GROUP_CAP) {
        more = true;
        pending = false;
        break;
      }
      const json = (await wikiGet(lang, {
        action: "query",
        list: "categorymembers",
        cmtitle: current,
        cmnamespace: "0",
        cmtype: "page",
        cmlimit: "500",
        ...(cont ? { cmcontinue: cont } : {}),
      })) as {
        continue?: { cmcontinue?: string };
        query?: { categorymembers?: Array<{ title: string; pageid: number }> };
      };
      calls += 1;
      for (const member of json.query?.categorymembers ?? []) {
        if (seenPage.has(member.pageid)) continue;
        seenPage.add(member.pageid);
        articles.push({ title: member.title, pageid: member.pageid });
        if (articles.length >= GROUP_CAP) break;
      }
      cont = json.continue?.cmcontinue ?? "";
      pending = Boolean(cont);
    } while (pending && articles.length < GROUP_CAP && calls < 4);
    if (pending) more = true;
    if (calls >= 4 || articles.length >= GROUP_CAP) {
      if (queue.length > 0 || pending) more = true;
      break;
    }
    const subs = (await wikiGet(lang, {
      action: "query",
      list: "categorymembers",
      cmtitle: current,
      cmtype: "subcat",
      cmlimit: "20",
    })) as { query?: { categorymembers?: Array<{ title: string }> } };
    calls += 1;
    for (const sub of subs.query?.categorymembers ?? []) {
      if (junkCategory(sub.title) || seenCat.has(sub.title)) continue;
      seenCat.add(sub.title);
      queue.push(sub.title);
      if (queue.length >= 6) break;
    }
  }
  if (queue.length > 0) more = true;
  return { articles: articles.slice(0, GROUP_CAP), more };
}

export const researchWiki = createServerFn({ method: "GET" })
  .validator((data: { q: string; lang: string }) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }): Promise<{ ok: true; groups: WikiGroup[] } | { ok: false; error: string }> => {
    const q = String(data?.q ?? "").trim().slice(0, 140);
    const lang = asLang(data?.lang);
    if (q.length < 2) return { ok: false, error: "Digite pelo menos 2 caracteres." };
    try {
      const groups = await researchTopics(lang, q);
      if (groups.length === 0) return { ok: false, error: "Nenhum ramo para esse assunto." };
      return { ok: true, groups };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Falha na pesquisa." };
    }
  });

export const loadGroup = createServerFn({ method: "GET" })
  .validator((data: { category: string; lang: string }) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }): Promise<{ ok: true; group: Pick<WikiGroup, "articles" | "more" | "pages"> } | { ok: false; error: string }> => {
    const category = String(data?.category ?? "").trim().slice(0, 180);
    const lang = asLang(data?.lang);
    if (!/^Categoria:|^Category:/.test(category) || category.includes("|")) {
      return { ok: false, error: "Ramo inválido." };
    }
    try {
      const loaded = await collectGroup(lang, category);
      return { ok: true, group: { articles: loaded.articles, more: loaded.more, pages: loaded.articles.length } };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Falha ao abrir o ramo." };
    }
  });

export const fetchArticle = createServerFn({ method: "GET" })
  .validator((data: { title: string; lang: string }) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }): Promise<{ ok: true; article: WikiArticle } | { ok: false; error: string }> => {
    const title = String(data?.title ?? "").trim().slice(0, 180);
    const lang = asLang(data?.lang);
    if (!title) return { ok: false, error: "Artigo sem título." };
    try {
      const json = (await wikiGet(lang, {
        action: "query",
        prop: "extracts",
        explaintext: "1",
        redirects: "1",
        titles: title,
      })) as {
        query?: {
          pages?: Record<string, { missing?: boolean; title?: string; pageid?: number; extract?: string }>;
        };
      };
      const page = Object.values(json.query?.pages ?? {})[0];
      if (!page || page.missing || !page.extract) {
        return { ok: false, error: "Este artigo não tem texto plano." };
      }
      const extract = cleanExtract(page.extract);
      if (extract.length < 40) return { ok: false, error: "Texto curto demais para treinar." };
      return {
        ok: true,
        article: {
          title: page.title || title,
          pageid: page.pageid ?? 0,
          extract,
          lang,
        },
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Falha ao abrir o artigo." };
    }
  });
