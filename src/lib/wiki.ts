import { createServerFn } from "@tanstack/react-start";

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

const GROUP_CAP = 80;
const CACHE_MS = 5 * 60 * 1000;
const POOL = 4;
const UA = "Folio/1.0 (https://github.com/arthurpinheirokriger-lgtm/folio; educational trainer)";
const HOST: Record<WikiLang, string> = {
  pt: "https://pt.wikipedia.org",
  en: "https://en.wikipedia.org",
};

type Hit = { title: string; pageid: number };

const searchCache = new Map<string, { at: number; groups: WikiGroup[] }>();
const groupCache = new Map<string, { at: number; value: { articles: WikiGroupArticle[]; more: boolean } }>();
const extractCache = new Map<string, { at: number; article: WikiArticle }>();
const inflight = new Map<string, Promise<unknown>>();

function asLang(value: unknown): WikiLang {
  return value === "en" ? "en" : "pt";
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function remember<T>(map: Map<string, T>, key: string, value: T, max = 40) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

export function cleanExtract(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function htmlToText(html: string): string {
  const named: Record<string, string> = {
    nbsp: ' ',
    amp: '&',
    quot: '"',
    apos: "'",
    lt: '<',
    gt: '>',
    aacute: 'á',
    eacute: 'é',
    iacute: 'í',
    oacute: 'ó',
    uacute: 'ú',
    acirc: 'â',
    ecirc: 'ê',
    ocirc: 'ô',
    atilde: 'ã',
    otilde: 'õ',
    ntilde: 'ñ',
    ccedil: 'ç',
    agrave: 'à',
    ordm: 'º',
    ordf: 'ª',
    laquo: '«',
    raquo: '»',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    rsquo: '’',
    lsquo: '‘',
    ldquo: '“',
    rdquo: '”',
  };
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<sup[\s\S]*?<\/sup>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const decoded = stripped.replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (entity, body: string) => {
    const token = body.toLowerCase();
    if (token.startsWith("#x")) {
      const point = Number.parseInt(token.slice(2), 16);
      return point > 0 && point < 0x110000 ? String.fromCodePoint(point) : " ";
    }
    if (token.startsWith("#")) {
      const point = Number(token.slice(1));
      return point > 0 && point < 0x110000 ? String.fromCodePoint(point) : " ";
    }
    return named[token] ?? entity;
  });
  return cleanExtract(decoded);
}

const HEADERS = { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" };

function wikiKind(json: unknown): "pause" | "fail" | null {
  const code = (json as { error?: { code?: string } } | null)?.error?.code;
  if (!code) return null;
  if (code === "maxlag" || code === "ratelimited") return "pause";
  return "fail";
}

async function requestWiki(url: URL): Promise<unknown> {
  let pause = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(350 * attempt);
    let response: Response;
    try {
      response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    } catch {
      continue;
    }
    const text = await response.text();
    if (response.status === 429 || response.status === 503) {
      pause = true;
      const retry = Number(response.headers.get("retry-after"));
      if (Number.isFinite(retry) && retry > 0) await sleep(Math.min(retry, 2) * 1000);
      continue;
    }
    if (!response.ok) {
      if (response.status >= 500) continue;
      throw new Error(`A Wikipédia não respondeu (${response.status}).`);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      if (/too many requests|maxlag/i.test(text)) {
        pause = true;
        continue;
      }
      throw new Error("A Wikipédia respondeu fora do formato esperado.");
    }
    const kind = wikiKind(json);
    if (kind === "pause") {
      pause = true;
      continue;
    }
    if (kind === "fail") throw new Error("A Wikipédia recusou esse pedido.");
    return json;
  }
  throw new Error(
    pause
      ? "A Wikipédia pediu uma pausa. Espere um instante e pesquise de novo."
      : "A Wikipédia não respondeu.",
  );
}

async function wikiGet(lang: WikiLang, params: Record<string, string>): Promise<unknown> {
  const url = new URL(`${HOST[lang]}/w/api.php`);
  for (const [key, val] of Object.entries(params)) url.searchParams.set(key, val);
  url.searchParams.set("format", "json");
  url.searchParams.set("utf8", "1");
  const existing = inflight.get(url.href);
  if (existing) return existing;
  const job = requestWiki(url).finally(() => inflight.delete(url.href));
  inflight.set(url.href, job);
  return job;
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

function hitsOf(json: unknown): Hit[] {
  const rows = (json as { query?: { search?: Array<{ title?: string; pageid?: number }> } }).query?.search ?? [];
  return rows
    .filter((hit) => hit.title && typeof hit.pageid === "number")
    .map((hit) => ({ title: hit.title as string, pageid: hit.pageid as number }));
}

async function searchArticles(lang: WikiLang, query: string): Promise<Hit[]> {
  const json = await wikiGet(lang, {
    action: "query",
    list: "search",
    srsearch: query,
    srlimit: "12",
    srprop: "size",
  });
  return hitsOf(json);
}

async function searchCategories(lang: WikiLang, query: string): Promise<string[]> {
  const json = await wikiGet(lang, {
    action: "query",
    list: "search",
    srsearch: query,
    srnamespace: "14",
    srlimit: "6",
    srprop: "size",
  });
  return hitsOf(json)
    .map((hit) => hit.title)
    .filter((title) => !junkCategory(title))
    .slice(0, 3);
}

async function restSearch(lang: WikiLang, query: string): Promise<Hit[]> {
  const url = new URL(`${HOST[lang]}/w/rest.php/v1/search/page`);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "12");
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
  if (response.status === 429) {
    throw new Error("A Wikipédia pediu uma pausa. Espere um instante e pesquise de novo.");
  }
  if (!response.ok) throw new Error(`A Wikipédia não respondeu (${response.status}).`);
  const json = (await response.json()) as { pages?: Array<{ id?: number; title?: string }> };
  return (json.pages ?? [])
    .filter((page) => page.title && typeof page.id === "number")
    .map((page) => ({ title: page.title as string, pageid: page.id as number }));
}

async function researchFresh(lang: WikiLang, query: string): Promise<WikiGroup[]> {
  const [articleOutcome, categoryOutcome] = await Promise.allSettled([
    searchArticles(lang, query),
    searchCategories(lang, query),
  ]);
  let articles = articleOutcome.status === "fulfilled" ? articleOutcome.value : null;
  if (!articles) {
    try {
      articles = await restSearch(lang, query);
    } catch (error) {
      if (categoryOutcome.status === "rejected") {
        throw error instanceof Error ? error : new Error("Falha na pesquisa.");
      }
      articles = [];
    }
  }
  const categories = categoryOutcome.status === "fulfilled" ? categoryOutcome.value : [];
  const groups: WikiGroup[] = [];
  if (articles.length > 0) {
    groups.push({
      subject: query,
      category: "",
      pages: articles.length,
      articles,
      more: false,
      loaded: true,
    });
  }
  for (const category of categories) {
    groups.push({
      subject: subjectOf(category),
      category,
      pages: 0,
      articles: [],
      more: false,
      loaded: false,
    });
  }
  return groups;
}

export async function researchTopics(lang: WikiLang, query: string): Promise<WikiGroup[]> {
  const key = `${lang}:${query.toLowerCase()}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.groups;
  const pending = inflight.get(`search:${key}`) as Promise<WikiGroup[]> | undefined;
  if (pending) return pending;
  const job = researchFresh(lang, query)
    .then((groups) => {
      if (groups.length > 0) remember(searchCache, key, { at: Date.now(), groups });
      return groups;
    })
    .finally(() => inflight.delete(`search:${key}`));
  inflight.set(`search:${key}`, job);
  return job;
}

export async function collectGroup(
  lang: WikiLang,
  category: string,
): Promise<{ articles: WikiGroupArticle[]; more: boolean }> {
  const key = `${lang}:${category}`;
  const cached = groupCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const json = (await wikiGet(lang, {
    action: "query",
    list: "categorymembers",
    cmtitle: category,
    cmnamespace: "0",
    cmtype: "page",
    cmlimit: String(GROUP_CAP),
  })) as {
    continue?: { cmcontinue?: string };
    query?: { categorymembers?: Array<{ title: string; pageid: number }> };
  };
  const value = {
    articles: (json.query?.categorymembers ?? []).slice(0, GROUP_CAP).map((member) => ({
      title: member.title,
      pageid: member.pageid,
    })),
    more: Boolean(json.continue?.cmcontinue),
  };
  remember(groupCache, key, { at: Date.now(), value });
  return value;
}

function articleFromExtract(lang: WikiLang, title: string, json: unknown): WikiArticle | null {
  const page = Object.values(
    (
      json as {
        query?: { pages?: Record<string, { missing?: boolean; title?: string; pageid?: number; extract?: string }> };
      }
    ).query?.pages ?? {},
  )[0];
  if (!page || page.missing || !page.extract) return null;
  const extract = cleanExtract(page.extract);
  if (extract.length < 40) return null;
  return { title: page.title || title, pageid: page.pageid ?? 0, extract, lang };
}

async function restPlain(lang: WikiLang, title: string): Promise<WikiArticle | null> {
  const path = encodeURIComponent(title.replace(/ /g, "_"));
  const root = `${HOST[lang]}/api/rest_v1/page`;
  const [summaryRes, htmlRes] = await Promise.all([
    fetch(`${root}/summary/${path}`, { headers: HEADERS, signal: AbortSignal.timeout(12000) }),
    fetch(`${root}/html/${path}`, {
      headers: { ...HEADERS, Accept: "text/html" },
      signal: AbortSignal.timeout(12000),
    }),
  ]);
  if (summaryRes.status === 429 || htmlRes.status === 429) {
    throw new Error("A Wikipédia pediu uma pausa. Espere um instante e pesquise de novo.");
  }
  if (!summaryRes.ok && !htmlRes.ok) return null;
  let pageid = 0;
  let resolved = title;
  let summary = "";
  if (summaryRes.ok) {
    const json = (await summaryRes.json()) as { title?: string; pageid?: number; extract?: string };
    pageid = json.pageid ?? 0;
    resolved = json.title || title;
    summary = cleanExtract(json.extract || "");
  }
  let extract = "";
  if (htmlRes.ok) extract = htmlToText(await htmlRes.text());
  if (extract.length < 40) extract = summary;
  if (extract.length < 40) return null;
  return { title: resolved, pageid, extract, lang };
}

async function loadPlain(lang: WikiLang, title: string): Promise<WikiArticle | null> {
  const key = `${lang}:${title.toLocaleLowerCase("pt-BR")}`;
  const cached = extractCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.article;
  const pending = inflight.get(`extract:${key}`) as Promise<WikiArticle | null> | undefined;
  if (pending) return pending;
  const job = (async () => {
    try {
      const json = await wikiGet(lang, {
        action: "query",
        prop: "extracts",
        explaintext: "1",
        redirects: "1",
        titles: title,
      });
      const article = articleFromExtract(lang, title, json);
      if (article) return article;
    } catch {
      /* action API is the fast path; REST is the spare */
    }
    return restPlain(lang, title);
  })()
    .then((article) => {
      if (article) remember(extractCache, key, { at: Date.now(), article });
      return article;
    })
    .finally(() => inflight.delete(`extract:${key}`));
  inflight.set(`extract:${key}`, job);
  return job;
}

async function loadMany(lang: WikiLang, titles: string[]): Promise<WikiArticle[]> {
  const results: Array<WikiArticle | null> = new Array(titles.length);
  let cursor = 0;
  let failure: Error | null = null;
  async function worker() {
    while (cursor < titles.length) {
      const index = cursor++;
      try {
        results[index] = await loadPlain(lang, titles[index]!);
      } catch (error) {
        results[index] = null;
        if (!failure) failure = error instanceof Error ? error : new Error("Falha ao abrir os artigos.");
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(POOL, titles.length) }, () => worker()));
  const articles = results.filter((row): row is WikiArticle => row !== null);
  if (articles.length === 0 && failure) throw failure;
  return articles;
}

export const researchWiki = createServerFn({ method: "GET" })
  .validator((data: { q: string; lang: string }) => data)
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
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; group: Pick<WikiGroup, "articles" | "more" | "pages"> } | { ok: false; error: string }> => {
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
    },
  );

export const fetchArticle = createServerFn({ method: "GET" })
  .validator((data: { title: string; lang: string }) => data)
  .handler(async ({ data }): Promise<{ ok: true; article: WikiArticle } | { ok: false; error: string }> => {
    const title = String(data?.title ?? "").trim().slice(0, 180);
    const lang = asLang(data?.lang);
    if (!title || title.includes("|")) return { ok: false, error: "Artigo sem título." };
    try {
      const article = await loadPlain(lang, title);
      if (!article) return { ok: false, error: "Este artigo não tem texto plano." };
      return { ok: true, article };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Falha ao abrir o artigo." };
    }
  });

export const fetchArticles = createServerFn({ method: "GET" })
  .validator((data: { titles: string[]; lang: string }) => data)
  .handler(async ({ data }): Promise<{ ok: true; articles: WikiArticle[] } | { ok: false; error: string }> => {
    const lang = asLang(data?.lang);
    const titles = (Array.isArray(data?.titles) ? data.titles : [])
      .map((title) => String(title ?? "").trim().slice(0, 180))
      .filter((title) => title && !title.includes("|"))
      .slice(0, 12);
    if (titles.length === 0) return { ok: false, error: "Nenhum artigo para abrir." };
    try {
      const articles = await loadMany(lang, titles);
      if (articles.length === 0) return { ok: false, error: "Esses artigos não têm texto plano." };
      return { ok: true, articles };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Falha ao abrir os artigos." };
    }
  });
