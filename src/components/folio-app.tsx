import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { Pause, Play, RotateCcw, Search } from "lucide-react";
import { saveAdvance } from "@/lib/advances";
import { UserButton } from "@/lib/auth/gates";
import { corpusText, isArticle, MIN_CORPUS } from "@/lib/corpus";
import { portIdPrefix } from "@/lib/preview-path-prefix";
import { LESSONS } from "@/lib/trainer/lessons";
import { M5_PLAN, EN_WIKI_CHARS, TARGET_CHARS, wikiShare } from "@/lib/trainer/scale";
import { fetchArticle, fetchArticles, loadGroup, researchWiki, type WikiArticle, type WikiGroup, type WikiLang } from "@/lib/wiki";
import type { ModelFile } from "@/lib/trainer/gpt";

const STORAGE_KEY = "folio-notebook-v1";
const PACK_URL = "/caderno/artigos.json";

type SavedNotebook = {
  lang?: WikiLang;
  articles?: unknown[];
  prompt?: string;
  temperature?: number;
  pack?: number;
};

function downloadProgram(event: MouseEvent<HTMLAnchorElement>) {
  const prefix = portIdPrefix(window.location.pathname);
  if (!prefix) return;
  event.preventDefault();
  const link = document.createElement("a");
  link.href = `${prefix}/baixar/Folio-Programa.dmg`;
  link.download = "Folio-Programa.dmg";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("folio-notebook", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readNotebook(): Promise<SavedNotebook | null> {
  try {
    const db = await openDb();
    const saved = await new Promise<SavedNotebook | null>((resolve, reject) => {
      const request = db.transaction("state", "readonly").objectStore("state").get("notebook");
      request.onsuccess = () => resolve((request.result as SavedNotebook) ?? null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return saved;
  } catch {
    return null;
  }
}

async function writeNotebook(value: SavedNotebook): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("state", "readwrite");
      tx.objectStore("state").put(value, "notebook");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

function readLocalNotebook(): SavedNotebook | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedNotebook) : null;
  } catch {
    return null;
  }
}

function keptArticles(value: unknown): WikiArticle[] {
  return Array.isArray(value) ? value.filter(isArticle) : [];
}

function mergeArticles(current: WikiArticle[], incoming: WikiArticle[]): WikiArticle[] {
  const seen = new Set(current.map((row) => `${row.lang}:${row.pageid || row.title}`));
  const next = [...current];
  for (const article of incoming) {
    const key = `${article.lang}:${article.pageid || article.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(article);
  }
  return next;
}
const SPEEDS = [1, 2, 4, 8] as const;
const VEZES = [100, 500, 2000] as const;
const TIMES = [
  { ms: 0, label: "Sem limite" },
  { ms: 30_000, label: "30 s" },
  { ms: 120_000, label: "2 min" },
  { ms: 600_000, label: "10 min" },
  { ms: 1_800_000, label: "30 min" },
] as const;
const SEEDS: Record<WikiLang, string[]> = {
  pt: ["Wikipédia", "Aprendizado de máquina"],
  en: ["Wikipedia", "Machine learning"],
};

type Status = "idle" | "running" | "paused" | "error";

type ProgressMsg = {
  type: "progress";
  step: number;
  loss: number;
  ppl: number;
  ms: number;
  sample?: string;
  params: number;
  vocab: number;
  chars: number;
};

function downloadJson(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatNum(value: number, digits = 0) {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function FolioApp() {
  const [hydrated, setHydrated] = useState(false);
  const [pack, setPack] = useState(0);
  const [lang, setLang] = useState<WikiLang>("pt");
  const [articles, setArticles] = useState<WikiArticle[]>([]);
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<WikiGroup[]>([]);
  const [openSubject, setOpenSubject] = useState<string | null>(null);
  const [shown, setShown] = useState(30);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [vezes, setVezes] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [live, setLive] = useState(false);
  const [budgetMs, setBudgetMs] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [stepTarget, setStepTarget] = useState<number | null>(null);
  const [temperature, setTemperature] = useState(0.8);
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [step, setStep] = useState(0);
  const [loss, setLoss] = useState<number | null>(null);
  const [ppl, setPpl] = useState<number | null>(null);
  const [params, setParams] = useState<number | null>(null);
  const [vocab, setVocab] = useState<number | null>(null);
  const [sample, setSample] = useState("");
  const [history, setHistory] = useState<Array<{ step: number; loss: number }>>([]);
  const [hit, setHit] = useState<number | null>(null);
  const [fixed, setFixed] = useState(0);
  const [bench, setBench] = useState<{ ms: number; speed: number } | null>(null);
  const [trainedText, setTrainedText] = useState("");
  const [memory, setMemory] = useState<{
    remembered: number;
    total: number;
    note: string;
    lines: Array<{ fact: string; ok: boolean }>;
  } | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const textRef = useRef("");
  const runStarted = useRef(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const text = useMemo(() => corpusText(articles), [articles]);
  textRef.current = text;
  const stale = trainedText.length > 0 && trainedText !== text;

  useEffect(() => {
    let cancel = false;
    (async () => {
      const stored = (await readNotebook()) ?? readLocalNotebook();
      if (cancel) return;
      if (stored?.lang === "pt" || stored?.lang === "en") setLang(stored.lang);
      if (typeof stored?.prompt === "string") setPrompt(stored.prompt);
      if (typeof stored?.temperature === "number") setTemperature(stored.temperature);
      let next = keptArticles(stored?.articles);
      let version = stored?.pack === 1 ? 1 : 0;
      if (version !== 1) {
        try {
          const prefix = portIdPrefix(window.location.pathname) ?? "";
          const response = await fetch(`${prefix}/caderno/artigos.json`);
          if (!response.ok) throw new Error(String(response.status));
          const payload = (await response.json()) as { articles?: unknown[] };
          const incoming = keptArticles(payload.articles);
          next = mergeArticles(next, incoming);
          version = 1;
        } catch {
          if (!cancel) setNotice("Não consegui abrir o caderno completo. Tente de novo.");
        }
      }
      if (cancel) return;
      setArticles(next);
      setPack(version);
      setHydrated(true);
    })();
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const payload = { lang, articles, prompt, temperature, pack };
    void (async () => {
      const saved = await writeNotebook(payload);
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(saved ? { lang, prompt, temperature, pack } : payload),
        );
      } catch {
        if (!saved) setNotice("O navegador recusou guardar este caderno. O texto segue só nesta sessão.");
      }
    })();
  }, [hydrated, lang, articles, prompt, temperature, pack]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  useEffect(() => {
    if (status !== "running") return;
    const id = window.setInterval(() => setElapsed(Date.now() - runStarted.current), 250);
    return () => window.clearInterval(id);
  }, [status]);

  function applyModelMeta(msg: { params: number; vocab: number }) {
    setParams(msg.params);
    setVocab(msg.vocab);
  }

type WorkerMsg =
  | { type: "ready"; step: number; params: number; vocab: number; chars: number }
  | ProgressMsg
  | { type: "tick"; step: number; loss: number; ppl: number }
  | { type: "bench"; ms: number; speed: number; step: number; loss: number; ppl: number; params: number; vocab: number }
  | { type: "score"; step: number; hit: number; words: number; fixed: number }
  | {
      type: "update";
      step: number;
      loss: number | null;
      remembered: number;
      total: number;
      note: string;
      lines: Array<{ fact: string; ok: boolean }>;
      file?: unknown;
    }
  | {
      type: "report";
      step: number;
      loss: number;
      ppl: number;
      history: Array<{ step: number; loss: number }>;
      sample?: string;
      params: number;
      vocab: number;
      hit?: number;
      words?: number;
      fixed?: number;
    }
  | { type: "imported"; step: number; loss: number | null; params: number; vocab: number; chars: number }
  | { type: "file"; file: ModelFile }
  | { type: "sample"; text: string; step: number }
  | { type: "done"; step: number }
  | { type: "reset" }
  | { type: "error"; message: string };

  function onWorkerMessage(event: MessageEvent) {
    const msg = event.data as WorkerMsg;
    if (msg.type === "ready") {
      applyModelMeta(msg);
      return;
    }
    if (msg.type === "progress") {
      setStep(msg.step);
      setLoss(msg.loss);
      setPpl(msg.ppl);
      applyModelMeta(msg);
      setHistory((prev) => {
        const next =
          prev[prev.length - 1]?.step === msg.step ? prev : [...prev, { step: msg.step, loss: msg.loss }];
        return next.length > 120 ? next.slice(next.length - 120) : next;
      });
      if (msg.sample) setSample(msg.sample);
      return;
    }
    if (msg.type === "tick") {
      setStep(msg.step);
      setLoss(msg.loss);
      setPpl(msg.ppl);
      return;
    }
    if (msg.type === "bench") {
      setStep(msg.step);
      setLoss(msg.loss);
      setPpl(msg.ppl);
      applyModelMeta(msg);
      setSpeed(msg.speed);
      setBench({ ms: msg.ms, speed: msg.speed });
      return;
    }
    if (msg.type === "score") {
      setHit(msg.hit);
      setFixed(msg.fixed);
      return;
    }
    if (msg.type === "update") {
      setStep(msg.step);
      if (typeof msg.loss === "number") setLoss(msg.loss);
      setMemory({ remembered: msg.remembered, total: msg.total, note: msg.note, lines: msg.lines });
      void saveAdvance({
        data: {
          step: msg.step,
          loss: msg.loss,
          remembered: msg.remembered,
          total: msg.total,
          note: msg.note,
          lines: msg.lines,
          file: msg.file,
        },
      }).catch(() => undefined);
      return;
    }
    if (msg.type === "report") {
      setStep(msg.step);
      setLoss(msg.loss);
      setPpl(msg.ppl);
      applyModelMeta(msg);
      setHistory(msg.history);
      if (msg.sample) setSample(msg.sample);
      if (typeof msg.hit === "number") setHit(msg.hit);
      if (typeof msg.fixed === "number") setFixed(msg.fixed);
      return;
    }
    if (msg.type === "sample") {
      setSample(msg.text);
      return;
    }
    if (msg.type === "file") {
      downloadJson(`folio-modelo-passo-${msg.file.step}.json`, msg.file);
      return;
    }
    if (msg.type === "imported") {
      setStep(msg.step);
      setLoss(msg.loss);
      setPpl(msg.loss === null ? null : Math.exp(Math.min(msg.loss, 20)));
      applyModelMeta(msg);
      setTrainedText(textRef.current);
      setNotice("Modelo aberto. Os pesos voltaram para este caderno.");
      return;
    }
    if (msg.type === "done") {
      setStatus((current) => (current === "running" ? "paused" : current));
      return;
    }
    if (msg.type === "reset") {
      setStatus("idle");
      return;
    }
    if (msg.type === "error") {
      setStatus("error");
      setNotice(msg.message ?? "O treino parou.");
    }
  }

  function getWorker() {
    if (!workerRef.current) {
      const worker = new Worker(new URL("../lib/trainer/worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = onWorkerMessage;
      workerRef.current = worker;
    }
    return workerRef.current;
  }

  async function onSearch(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setSearching(true);
    try {
      const result = await researchWiki({ data: { q: query, lang } });
      if (!result.ok) {
        setGroups([]);
        setNotice(result.error);
        return;
      }
      setGroups(result.groups);
      setOpenSubject(result.groups[0]?.category || result.groups[0]?.subject || null);
      setShown(30);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "A busca falhou. Tente de novo.");
    } finally {
      setSearching(false);
    }
  }

  async function addTitle(title: string, articleLang: WikiLang = lang): Promise<"added" | "have" | "fail"> {
    setNotice(null);
    setAdding(title);
    try {
      const result = await fetchArticle({ data: { title, lang: articleLang } });
      if (!result.ok) {
        setNotice(result.error);
        return "fail";
      }
      let outcome: "added" | "have" = "have";
      setArticles((prev) => {
        if (prev.some((row) => row.lang === result.article.lang && row.pageid === result.article.pageid)) {
          outcome = "have";
          return prev;
        }
        outcome = "added";
        return [...prev, result.article];
      });
      return outcome;
    } catch {
      setNotice("Não consegui abrir o artigo.");
      return "fail";
    } finally {
      setAdding(null);
    }
  }

  async function loadExample() {
    setSeeding(true);
    setNotice(null);
    for (const title of SEEDS[lang]) {
      const outcome = await addTitle(title, lang);
      if (outcome === "fail") break;
    }
    setSeeding(false);
  }

  async function openGroup(group: WikiGroup): Promise<WikiGroup["articles"] | null> {
    const key = group.category || group.subject;
    setOpenSubject(key);
    setShown(30);
    if (group.loaded || !group.category) return group.articles;
    setAdding(group.category);
    try {
      const result = await loadGroup({ data: { category: group.category, lang } });
      if (!result.ok) {
        setNotice(result.error);
        return null;
      }
      setGroups((prev) =>
        prev.map((row) =>
          row.category === group.category
            ? {
                ...row,
                loaded: true,
                articles: result.group.articles,
                more: result.group.more,
                pages: Math.max(row.pages, result.group.pages),
              }
            : row,
        ),
      );
      return result.group.articles;
    } catch {
      setNotice("Não consegui abrir esse ramo.");
      return null;
    } finally {
      setAdding(null);
    }
  }

  async function fillGroup(group: WikiGroup) {
    const list = group.loaded ? group.articles : await openGroup(group);
    if (!list || list.length === 0) {
      setNotice("Esse ramo não tem artigos para o caderno.");
      return;
    }
    setSeeding(true);
    setNotice(null);
    const pending = list
      .filter(
        (hit) =>
          !articles.some(
            (row) => row.lang === lang && (row.pageid === hit.pageid || row.title === hit.title),
          ),
      )
      .slice(0, 24);
    try {
      for (let index = 0; index < pending.length; index += 12) {
        const chunk = pending.slice(index, index + 12);
        const result = await fetchArticles({ data: { titles: chunk.map((hit) => hit.title), lang } });
        if (!result.ok) {
          setNotice(result.error);
          break;
        }
        setArticles((prev) => {
          const seen = new Set(prev.map((row) => `${row.lang}:${row.pageid}`));
          const next = [...prev];
          for (const article of result.articles) {
            const key = `${article.lang}:${article.pageid}`;
            if (seen.has(key)) continue;
            seen.add(key);
            next.push(article);
          }
          return next;
        });
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não consegui encher o caderno.");
    } finally {
      setSeeding(false);
    }
  }

  function train() {
    const continuing = text === trainedText;
    if (!continuing) {
      setHistory([]);
      setStep(0);
      setLoss(null);
      setPpl(null);
      setSample("");
      setHit(null);
      setFixed(0);
      setMemory(null);
      setBench(null);
    }
    setTrainedText(text);
    setNotice(null);
    setStepTarget(vezes == null ? null : (continuing ? step : 0) + vezes);
    setElapsed(0);
    runStarted.current = Date.now();
    setStatus("running");
    getWorker().postMessage({
      type: "train",
      text,
      steps: vezes ?? 0,
      temperature,
      prompt,
      speed,
      durationMs: budgetMs,
      live,
    });
  }

  function pause() {
    workerRef.current?.postMessage({ type: "stop" });
    setStatus("paused");
  }

  function saveModel() {
    getWorker().postMessage({ type: "export" });
  }

  function savePlan() {
    downloadJson("folio-plano-m5.json", {
      machine: "Apple M5 Pro",
      ramBytes: 24 * 1024 ** 3,
      bandwidthGBps: 307,
      reserveBytes: 6 * 1024 ** 3,
      targetChars: TARGET_CHARS,
      englishWikipediaChars: EN_WIKI_CHARS,
      measured: false,
      plan: M5_PLAN,
    });
  }

  async function openModel(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as ModelFile;
      if (parsed.folio !== 1 || typeof parsed.weightsB64 !== "string") {
        setNotice("Esse arquivo não é um modelo do Folio.");
        return;
      }
      setNotice(null);
      getWorker().postMessage({ type: "import", text, file: parsed });
    } catch {
      setNotice("Não consegui ler o arquivo.");
    }
  }
  function resetModel() {
    workerRef.current?.postMessage({ type: "reset" });
    setStatus("idle");
    setStep(0);
    setLoss(null);
    setPpl(null);
    setParams(null);
    setVocab(null);
    setSample("");
    setHistory([]);
    setHit(null);
    setFixed(0);
    setMemory(null);
    setBench(null);
    setTrainedText("");
    setElapsed(0);
    setStepTarget(null);
  }

  if (!hydrated) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10">
        <p className="text-xs font-medium tracking-widest text-muted uppercase">Laboratório</p>
        <h1 className="mt-2 font-display text-5xl leading-none tracking-tight">Folio</h1>
        <p className="mt-3 text-sm text-muted">Abrindo o caderno…</p>
        <a
          href="/baixar/Folio-Programa.dmg"
          download="Folio-Programa.dmg"
          onClick={downloadProgram}
          className="mt-6 inline-flex h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
        >
          Baixar o programa
        </a>
      </main>
    );
  }

  const canTrain = status !== "running" && !seeding;

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="mx-auto flex max-w-6xl flex-col gap-4 px-4 pt-8 pb-5 md:flex-row md:items-end md:justify-between md:px-6">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Laboratório</p>
          <h1 className="mt-2 font-display text-5xl leading-none tracking-tight text-balance">Folio</h1>
          <nav className="mt-3 flex gap-4 text-sm">
            <span>Caderno</span>
            <Link to="/forja" className="text-muted">
              Forja
            </Link>
          </nav>
        </div>
        <div className="flex flex-col items-start gap-3 md:items-end">
          <UserButton />
          <p className="max-w-sm text-sm leading-relaxed text-pretty text-muted">
            Um modelo pequeno, treinado só com os artigos do caderno. O programa para Mac leva este texto junto.
          </p>
          <a
            href="/baixar/Folio-Programa.dmg"
            download="Folio-Programa.dmg"
            onClick={downloadProgram}
            className="inline-flex h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
          >
            Baixar o programa
          </a>
        </div>
      </header>

      <main className="mx-auto grid min-w-0 max-w-6xl gap-4 px-4 pb-16 md:grid-cols-2 md:px-6 [&>section]:min-w-0">
        <section className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="font-display text-2xl leading-none">Caderno</h2>
            <p className="text-sm text-muted tabular-nums">
              {articles.length} {articles.length === 1 ? "artigo" : "artigos"} · {formatNum(text.length)} caracteres
            </p>
          </div>

          <div className="mt-3 flex gap-2" role="group" aria-label="Língua da Wikipédia">
            {(
              [
                ["pt", "Português"],
                ["en", "Inglês"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={lang === id}
                onClick={() => setLang(id)}
                className={
                  lang === id
                    ? "h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
                    : "h-11 rounded-md border border-line bg-bg px-4 text-sm font-medium text-fg"
                }
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={onSearch} className="mt-3 flex gap-2">
            <label className="sr-only" htmlFor="wiki-query">
              Buscar na Wikipédia
            </label>
            <input
              id="wiki-query"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={lang === "pt" ? "Pesquisar um assunto" : "Research a subject"}
              className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm text-fg placeholder:text-subtle"
            />
            <button
              type="submit"
              disabled={searching || query.trim().length < 2}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50"
            >
              <Search className="size-4" aria-hidden="true" />
              {searching ? "Pesquisando" : "Pesquisar"}
            </button>
          </form>

          {groups.length > 0 && (
            <div className="mt-3 flex flex-col gap-2">
              <p className="px-1 text-sm text-muted">
                Cada ramo é um assunto. A lista traz os artigos da Wikipédia nele. O texto entra inteiro no caderno.
              </p>
              {groups.map((group) => {
                const key = group.category || group.subject;
                const open = openSubject === key;
                const rows = group.articles.slice(0, shown);
                return (
                  <section key={group.category || group.subject} className="rounded-md border border-line">
                    <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h3 className="text-sm font-medium">{group.subject}</h3>
                        <p className="mt-1 text-sm text-muted tabular-nums">
                          {group.loaded
                            ? `${formatNum(group.pages)} ${group.pages === 1 ? "artigo" : "artigos"}${group.more ? " · há mais na Wikipédia" : ""}`
                            : "Abra para ver os artigos deste ramo"}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void openGroup(group)}
                          className="inline-flex h-11 items-center rounded-md border border-line bg-bg px-3 text-sm font-medium"
                        >
                          {open ? "Aberto" : adding === group.category ? "Abrindo" : "Abrir"}
                        </button>
                        <button
                          type="button"
                          disabled={seeding || adding === group.category}
                          onClick={() => void fillGroup(group)}
                          className="inline-flex h-11 items-center rounded-md border border-line bg-surface-2 px-3 text-sm font-medium disabled:opacity-50"
                        >
                          {seeding ? "Enchendo…" : "Encher o caderno"}
                        </button>
                      </div>
                    </div>
                    {open && group.loaded && (
                      <div className="border-t border-line">
                        <ul className="max-h-72 overflow-auto">
                          {rows.map((hit) => {
                            const owned = articles.some(
                              (row) => row.lang === lang && (row.pageid === hit.pageid || row.title === hit.title),
                            );
                            return (
                              <li key={hit.pageid} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
                                <p className="min-w-0 flex-1 truncate text-sm">{hit.title}</p>
                                <button
                                  type="button"
                                  disabled={owned || adding === hit.title}
                                  onClick={() => void addTitle(hit.title)}
                                  className="inline-flex h-11 shrink-0 items-center rounded-md px-2 text-sm font-medium disabled:opacity-50"
                                >
                                  {owned ? "No caderno" : adding === hit.title ? "Abrindo" : "Adicionar"}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                        {shown < group.articles.length && (
                          <button
                            type="button"
                            onClick={() => setShown((value) => value + 30)}
                            className="h-11 w-full text-sm font-medium text-fg"
                          >
                            Mostrar mais
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          <div className="mt-3 flex flex-col gap-2 px-1 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-medium text-muted">Artigos escolhidos</h3>
            <button
              type="button"
              onClick={() => void loadExample()}
              disabled={seeding || status === "running"}
              className="h-11 rounded-md px-2 text-sm font-medium text-fg disabled:opacity-50"
            >
              {seeding ? "Abrindo exemplo…" : "Carregar um exemplo"}
            </button>
          </div>

          {articles.length === 0 ? (
            <p className="rounded-md border border-dashed border-line px-3 py-6 text-sm text-muted">
              O caderno está vazio. Pesquise um assunto ou carregue o exemplo para ter texto de treino.
            </p>
          ) : (
            <ul className="max-h-80 overflow-auto rounded-md border border-line">
              {articles.map((article) => (
                <li
                  key={`${article.lang}-${article.pageid}-${article.title}`}
                  className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{article.title}</p>
                    <p className="text-xs text-subtle tabular-nums">
                      {article.lang === "pt" ? "PT" : "EN"} · {formatNum(article.extract.length)} caracteres
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setArticles((prev) =>
                        prev.filter((row) => !(row.lang === article.lang && row.pageid === article.pageid)),
                      )
                    }
                    className="h-11 rounded-md px-2 text-sm text-muted"
                  >
                    Tirar
                  </button>
                </li>
              ))}
            </ul>
          )}

          {notice && (
            <p className="mt-3 px-1 text-sm text-danger" role="alert">
              {notice}
            </p>
          )}
        </section>

        <section className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="font-display text-2xl leading-none">Treino</h2>
            <p className="text-sm text-muted tabular-nums">
              {status === "running"
                ? `Em curso · ${formatClock(elapsed)}${budgetMs > 0 ? ` / ${formatClock(budgetMs)}` : ""}`
                : step > 0
                  ? "Pausado"
                  : "Parado"}
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat
              label="Passos"
              value={stepTarget && status === "running" ? `${formatNum(step)} / ${formatNum(stepTarget)}` : formatNum(step)}
            />
            <Stat label="Perda" value={loss === null ? "—" : formatNum(loss, 2)} />
            <Stat label="Perplexidade" value={ppl === null ? "—" : formatNum(ppl, 1)} />
            <Stat label="Tempo" value={formatClock(elapsed)} />
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Textos" value={formatNum(articles.length)} />
            <Stat label="Caracteres" value={formatNum(text.length)} />
            <Stat label="Acerto" value={hit === null ? "—" : `${formatNum(hit)}%`} />
            <Stat label="Nesta leva" value={hit === null ? "—" : formatNum(fixed)} />
          </div>
          <p className="mt-2 px-1 text-sm text-muted">
            Acerto é a porcentagem de palavras deste caderno que o modelo reescreve certo. Não é uma inteligência
            geral. No começo fica em zero, até a palavra inteira sair certa. Se erra, ele treina de novo nela.
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Stat label="Vocabulário" value={vocab === null ? "—" : formatNum(vocab)} />
            <Stat label="Parâmetros" value={params === null ? "—" : formatNum(params)} />
          </div>

          <div className="mt-3 h-28 rounded-md border border-line bg-bg px-2 py-2">
            {history.length > 1 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history}>
                  <Line
                    type="monotone"
                    dataKey="loss"
                    stroke="var(--color-fg)"
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="flex h-full items-center px-2 text-sm text-subtle">
                {status === "running" && !live
                  ? "O gráfico entra no final, ou quando você pedir para olhar."
                  : "A curva da perda aparece depois dos primeiros passos."}
              </p>
            )}
          </div>

          <div className="mt-4 px-1">
            <p className="text-sm font-medium">Vezes</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <label className="sr-only" htmlFor="vezes">
                Quantas vezes treinar
              </label>
              <input
                id="vezes"
                type="number"
                min={1}
                value={vezes ?? ""}
                placeholder="Sem limite"
                onChange={(event) => {
                  const raw = event.target.value.trim();
                  if (raw === "") {
                    setVezes(null);
                    return;
                  }
                  const next = Number(raw);
                  if (Number.isFinite(next) && next >= 1) setVezes(Math.round(next));
                }}
                className="h-11 w-32 rounded-md border border-line bg-bg px-3 text-sm tabular-nums placeholder:text-subtle"
              />
              <div className="flex min-w-0 flex-1 flex-wrap gap-2" role="group" aria-label="Atalhos de vezes">
                <button
                  type="button"
                  aria-pressed={vezes == null}
                  onClick={() => setVezes(null)}
                  className={
                    vezes == null
                      ? "h-11 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg"
                      : "h-11 rounded-md border border-line bg-bg px-3 text-sm font-medium"
                  }
                >
                  Sem limite
                </button>
                {VEZES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={vezes === value}
                    onClick={() => setVezes(value)}
                    className={
                      vezes === value
                        ? "h-11 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg tabular-nums"
                        : "h-11 rounded-md border border-line bg-bg px-3 text-sm font-medium tabular-nums"
                    }
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 px-1">
            <p className="text-sm font-medium">Velocidade</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <label className="sr-only" htmlFor="velocidade">
                Velocidade do treino
              </label>
              <input
                id="velocidade"
                type="number"
                min={1}
                value={speed}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next) && next >= 1) setSpeed(Math.round(next));
                }}
                className="h-11 w-24 rounded-md border border-line bg-bg px-3 text-sm tabular-nums"
              />
              <div className="flex min-w-0 flex-1 flex-wrap gap-2" role="group" aria-label="Atalhos de velocidade">
                {SPEEDS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={speed === value}
                    onClick={() => setSpeed(value)}
                    className={
                      speed === value
                        ? "h-11 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg tabular-nums"
                        : "h-11 rounded-md border border-line bg-bg px-3 text-sm font-medium tabular-nums"
                    }
                  >
                    {value}×
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-2 text-sm text-muted">
              {bench
                ? `Medido ${formatNum(bench.ms)} ms por passo. Ritmo ${bench.speed}×.`
                : "Antes de treinar, quatro passos medem a máquina e escolhem o ritmo."}
            </p>
          </div>

          <div className="mt-4 px-1">
            <p className="text-sm font-medium">Gráfico</p>
            <div className="mt-2 flex gap-2" role="group" aria-label="Quando o gráfico atualiza">
              <button
                type="button"
                aria-pressed={!live}
                onClick={() => setLive(false)}
                className={
                  !live
                    ? "h-11 flex-1 rounded-md bg-accent text-sm font-medium text-accent-fg"
                    : "h-11 flex-1 rounded-md border border-line bg-bg text-sm font-medium"
                }
              >
                No final
              </button>
              <button
                type="button"
                aria-pressed={live}
                onClick={() => setLive(true)}
                className={
                  live
                    ? "h-11 flex-1 rounded-md bg-accent text-sm font-medium text-accent-fg"
                    : "h-11 flex-1 rounded-md border border-line bg-bg text-sm font-medium"
                }
              >
                Ao vivo
              </button>
            </div>
            <p className="mt-2 text-sm text-muted">
              {live
                ? "A curva acompanha o treino."
                : "O treino segue quieto. O gráfico só aparece quando parar, ou se você olhar agora."}
            </p>
          </div>

          <div className="mt-4 px-1">
            <p className="text-sm font-medium">Tempo</p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Tempo máximo">
              {TIMES.map((option) => (
                <button
                  key={option.ms}
                  type="button"
                  aria-pressed={budgetMs === option.ms}
                  onClick={() => setBudgetMs(option.ms)}
                  className={
                    budgetMs === option.ms
                      ? "h-11 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg"
                      : "h-11 rounded-md border border-line bg-bg px-3 text-sm font-medium"
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-sm text-muted">
              {vezes == null
                ? budgetMs > 0
                  ? "Sem limite de vezes. Para no tempo, ou quando você pausar."
                  : "Sem limite de vezes. Para só quando você pausar."
                : "Para nas vezes ou no tempo, o que chegar primeiro."}
            </p>
          </div>

          <label className="mt-4 block px-1 text-sm font-medium" htmlFor="temperature">
            Temperatura{" "}
            <span className="text-muted tabular-nums">
              {temperature.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
            </span>
          </label>
          <input
            id="temperature"
            className="folio-range mt-3 w-full"
            type="range"
            min={0.2}
            max={1.2}
            step={0.1}
            value={temperature}
            onChange={(event) => setTemperature(Number(event.target.value))}
          />

          <label className="mt-4 block px-1 text-sm font-medium" htmlFor="prompt">
            Continuar a partir de
          </label>
          <input
            id="prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Vazio: um recorte aleatório do caderno"
            className="mt-2 h-11 w-full rounded-md border border-line bg-bg px-3 text-sm placeholder:text-subtle"
          />

          {stale && status !== "running" && (
            <p className="mt-3 px-1 text-sm text-muted">O caderno mudou. O próximo disparo recomeça o modelo.</p>
          )}
          {text.length < MIN_CORPUS && (
            <p className="mt-3 px-1 text-sm text-muted">
              O caderno ainda é curto. As lições de memória entram no treino mesmo assim.
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {status === "running" ? (
              <button
                type="button"
                onClick={pause}
                className="inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
              >
                <Pause className="size-4" aria-hidden="true" />
                Pausar
              </button>
            ) : (
              <button
                type="button"
                onClick={train}
                disabled={!canTrain}
                className="inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50"
              >
                <Play className="size-4" aria-hidden="true" />
                Treinar
              </button>
            )}
            <button
              type="button"
              onClick={resetModel}
              className="inline-flex h-11 items-center gap-2 rounded-md border border-line bg-surface-2 px-4 text-sm font-medium"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Reiniciar
            </button>
            {status === "running" && !live && (
              <button
                type="button"
                onClick={() => workerRef.current?.postMessage({ type: "peek" })}
                className="inline-flex h-11 items-center rounded-md border border-line bg-bg px-4 text-sm font-medium"
              >
                Olhar agora
              </button>
            )}
            {status !== "running" && step > 0 && trainedText === text && (
              <button
                type="button"
                onClick={() => workerRef.current?.postMessage({ type: "sample", prompt, temperature })}
                className="inline-flex h-11 items-center rounded-md border border-line bg-bg px-4 text-sm font-medium"
              >
                Amostrar de novo
              </button>
            )}
          </div>

          <h3 className="mt-5 px-1 text-sm font-medium">Amostra</h3>
          <pre
            className={
              sample
                ? "mt-2 max-h-64 min-h-28 overflow-auto whitespace-pre-wrap rounded-md bg-bg p-3 font-mono text-sm leading-relaxed text-fg"
                : "mt-2 max-h-64 min-h-28 overflow-auto whitespace-pre-wrap rounded-md bg-bg p-3 font-mono text-sm leading-relaxed text-subtle"
            }
          >
            {sample || "Aqui aparece texto amostrado do modelo, não o artigo original."}
          </pre>

          <details className="mt-3 rounded-md border border-line px-3 py-3 text-sm text-muted">
            <summary className="font-medium text-fg">Como o treino funciona</summary>
            <p className="mt-2 text-pretty leading-relaxed">
              Cada passo prevê o próximo caractere, mede o erro e ajusta um transformer causal pequeno.
              O modelo lê este caderno e seis lições sobre como uma LLM funciona. Não viu o resto da Wikipédia.
              Uma perda menor significa que ele ficou melhor em imitar esse texto — não que entenda o assunto.
            </p>
          </details>
        </section>

        <section className="rounded-xl border border-line bg-surface p-3 md:col-span-2">
          <div className="flex flex-col gap-2 px-1 sm:flex-row sm:items-end sm:justify-between">
            <h2 className="font-display text-2xl leading-none">Atualização</h2>
            <p className="text-sm text-muted tabular-nums">
              {memory ? `${formatNum(memory.remembered)} de ${formatNum(memory.total)} na memória` : "Ainda sem treino"}
            </p>
          </div>
          <p className="mt-2 max-w-2xl px-1 text-sm text-pretty text-muted">
            Seis frases sobre como uma LLM funciona. Cada uma cabe nos 64 caracteres de memória. Quando ele erra
            uma, treina de novo nela. O texto abaixo é o que ele escreveu. Esse avanço é gravado e vai para o GitHub.
          </p>
          <pre
            className={
              memory?.note
                ? "mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-bg p-3 font-mono text-sm leading-relaxed text-fg"
                : "mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-bg p-3 font-mono text-sm leading-relaxed text-subtle"
            }
          >
            {memory?.note || "A atualização aparece quando o treino passa pelas lições."}
          </pre>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {LESSONS.map((lesson) => {
              const line = memory?.lines.find((row) => row.fact === lesson.fact);
              const label = line ? (line.ok ? "Lembrada" : "Ainda não") : "Lição";
              return (
                <li key={lesson.fact} className="rounded-md border border-line px-3 py-2">
                  <p className="text-xs font-medium text-muted">{label}</p>
                  <p className="mt-1 text-sm text-pretty">{lesson.fact}</p>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="rounded-xl border border-line bg-surface p-3 md:col-span-2">
          <div className="flex flex-col gap-3 px-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-display text-2xl leading-none">Uso sério</h2>
              <p className="mt-2 max-w-xl text-sm text-pretty text-muted">
                O caderno guarda o texto inteiro dos artigos. O que segue é a conta do recorte de 1 bilhão e do
                treino que enche uma M5 Pro, não um treino que esta página executa.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={saveModel}
                disabled={step === 0 || status === "running"}
                className="inline-flex h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50"
              >
                Salvar modelo
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={status === "running"}
                className="inline-flex h-11 items-center rounded-md border border-line bg-bg px-4 text-sm font-medium disabled:opacity-50"
              >
                Abrir modelo
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void openModel(file);
                }}
              />
              <button
                type="button"
                onClick={savePlan}
                className="inline-flex h-11 items-center rounded-md border border-line bg-surface-2 px-4 text-sm font-medium"
              >
                Baixar plano
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-2 md:grid-cols-3">
            <div className="rounded-md bg-bg px-3 py-3">
              <p className="text-xs text-subtle">1 bilhão de caracteres</p>
              <p className="mt-2 text-sm text-pretty leading-relaxed">
                A Wikipédia em inglês, em 20 de dezembro de 2026, passa de 5,33 bilhões de palavras. Pela conta
                publicada na própria Wikipédia — 6 caracteres por palavra — são cerca de{" "}
                {formatNum(Math.round(EN_WIKI_CHARS / 1e9))} bilhões de caracteres. 1 bilhão é{" "}
                {wikiShare().toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 })} disso, não a
                enciclopédia. O enwik9 antigo tem 1 bilhão de bytes de XML de 2006, com marcação, e não é este texto.
              </p>
            </div>
            <div className="rounded-md bg-bg px-3 py-3">
              <p className="text-xs text-subtle">M5 Pro, 24 GB</p>
              <p className="mt-2 text-sm text-pretty leading-relaxed">
                Ficha da Apple: 24 GB unificados, 307 GB/s. Reservados 6 GB para o sistema. A maior forma desta conta
                que cabe nos 18 GB restantes usa {formatNum(M5_PLAN.params)} parâmetros, contexto {M5_PLAN.context},{" "}
                {M5_PLAN.layers} camadas, lote {M5_PLAN.batch}, e cerca de{" "}
                {formatNum(M5_PLAN.bytes / 1024 ** 3, 1)} GB. Uma passagem pelos 250 milhões de tokens do recorte leva{" "}
                {formatNum(M5_PLAN.stepsPerPass)} passos. Não medimos esse tempo nesta máquina.
              </p>
            </div>
            <div className="rounded-md bg-bg px-3 py-3">
              <p className="text-xs text-subtle">O arquivo</p>
              <p className="mt-2 text-sm text-pretty leading-relaxed">
                Salvar baixa os pesos, o alfabeto e o passo deste modelo pequeno. O texto da Wikipédia não vai no
                arquivo. Abrir só funciona no mesmo caderno. O plano é a conta da M5 Pro, em JSON, para conferir.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-bg px-3 py-2">
      <p className="text-xs text-subtle">{label}</p>
      <p className="mt-1 text-lg font-medium tabular-nums">{value}</p>
    </div>
  );
}
