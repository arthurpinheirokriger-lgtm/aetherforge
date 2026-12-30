import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { Download, Pause, Play, RotateCcw, Undo2 } from "lucide-react";
import {
  SKILL_LESSON,
  LESSON_ORDER,
  curriculumDone,
  emptyPolicy,
  examBank,
  grade,
  improve,
  apply,
  seriousPaper,
  type ExamItem,
  type Policy,
  type Skill,
} from "@/lib/aether/engine";
import {
  TRAIN_STEPS,
  isBundle,
  draftQuestion,
  recite,
  trainLessonLive,
  trainerSeed,
  type CheckpointBundle,
  type ExamStamp,
} from "@/lib/aether/checkpoint";
import { decideJob, type ProviderId } from "@/lib/aether/gpu";
import { TinyGpt, type ModelFile } from "@/lib/trainer/gpt";
import { portIdPrefix } from "@/lib/preview-path-prefix";

const STORAGE_KEY = "aetherforge-v1";
let brokenNoted = false;

type Tab = "painel" | "chat" | "treino" | "evolucao" | "checkpoints" | "dados" | "servidores" | "rota";

type Point = { ciclo: number; nivel: number; retido?: number; novo?: number };

type Stamp = {
  version: number;
  previousVersion: number;
  at: string;
  retained: number;
  novel: number;
  before: number;
  after: number;
  delta: number;
  loss: number | null;
  trainerStep: number;
};

type LogLine = { id: number; text: string };

type ChatWho = "pergunta" | "exame" | "modelo" | "nota";

type ChatLine = { id: number; who: ChatWho; text: string };

type ProvaRow = { skill: string; prompt: string; answer: string; said: string; ok: boolean };

type GpuJob = {
  id: string;
  method: string;
  status: "fila" | "recusado";
  note: string;
};

type Remote = {
  id: string;
  provider: ProviderId;
  name: string;
  endpoint: string;
  verified: boolean;
  detail: string;
  checkedAt: string | null;
};

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "painel", label: "Painel" },
  { id: "chat", label: "Chat" },
  { id: "treino", label: "Treino" },
  { id: "evolucao", label: "Evolução" },
  { id: "checkpoints", label: "Checkpoints" },
  { id: "dados", label: "Dados" },
  { id: "servidores", label: "Servidores" },
  { id: "rota", label: "Rota" },
];

const METHODS = [
  { id: "LoRA", note: "Ajusta poucas matrizes. Pede GPU." },
  { id: "QLoRA", note: "O mesmo, com o peso em 4 bits." },
  { id: "Completo", note: "Mexe em todos os pesos. Pede muita memória." },
  { id: "Pré-treino", note: "Continua no texto, sem apagar o que já cabe." },
  { id: "DPO", note: "Prefere a melhor de duas respostas." },
];

const HOSTS: Array<{ id: ProviderId; name: string }> = [
  { id: "runpod", name: "RunPod" },
  { id: "lambda", name: "Lambda" },
  { id: "vast", name: "Vast.ai" },
  { id: "together", name: "Together" },
  { id: "ssh", name: "Servidor próprio" },
];

type CheckpointView = { step: number; loss: number | null; params: number };

function openCheckpointDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("aether-checkpoint", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("state")) request.result.createObjectStore("state");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexedDB"));
  });
}

async function readStore(): Promise<{ bundles: CheckpointBundle[]; gen: number; intent: number; legacy: ModelFile | null }> {
  try {
    const db = await openCheckpointDb();
    const saved = await new Promise<{ bundles: CheckpointBundle[]; gen: number; intent: number; legacy: ModelFile | null }>(
      (resolve, reject) => {
        const tx = db.transaction("state", "readonly");
        const store = tx.objectStore("state");
        const historyReq = store.get("history");
        const genReq = store.get("gen");
        const intentReq = store.get("intent");
        const legacyReq = store.get("latest");
        tx.oncomplete = () => {
          const raw = Array.isArray(historyReq.result) ? historyReq.result : [];
          const legacy = legacyReq.result as ModelFile | undefined;
          resolve({
            bundles: raw.filter(isBundle),
            gen: typeof genReq.result === "number" ? genReq.result : 0,
            intent: typeof intentReq.result === "number" ? intentReq.result : 0,
            legacy: legacy?.folio === 1 ? legacy : null,
          });
        };
        tx.onerror = () => reject(tx.error);
      },
    );
    db.close();
    return saved;
  } catch {
    return { bundles: [], gen: 0, intent: 0, legacy: null };
  }
}

async function writeHistory(bundles: CheckpointBundle[], gen: number, intent: number): Promise<"ok" | "stale" | "fail"> {
  try {
    const db = await openCheckpointDb();
    const stored = await new Promise<"ok" | "stale">((resolve, reject) => {
      const tx = db.transaction("state", "readwrite");
      const store = tx.objectStore("state");
      let accepted = false;
      let pending = 2;
      let genValue = 0;
      let intentValue = 0;
      const consider = () => {
        pending -= 1;
        if (pending > 0) return;
        if (genValue !== gen || intentValue > intent) return;
        accepted = true;
        store.put(intent, "intent");
        store.put(bundles, "history");
      };
      const genReq = store.get("gen");
      const intentReq = store.get("intent");
      genReq.onsuccess = () => {
        genValue = typeof genReq.result === "number" ? genReq.result : 0;
        consider();
      };
      intentReq.onsuccess = () => {
        intentValue = typeof intentReq.result === "number" ? intentReq.result : 0;
        consider();
      };
      tx.oncomplete = () => resolve(accepted ? "ok" : "stale");
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return stored;
  } catch {
    return "fail";
  }
}

async function resetStore(gen: number, intent: number): Promise<void> {
  try {
    const db = await openCheckpointDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("state", "readwrite");
      const store = tx.objectStore("state");
      store.put(gen, "gen");
      store.put(intent, "intent");
      store.delete("history");
      store.delete("latest");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* a memória já foi zerada */
  }
}

function spokenAnswer(text: string): string {
  if (text === "não sei") return "Ainda não aprendi a explicar isso.";
  return text;
}

const EASY_LANE: Skill[] = ["soma", "subtracao", "historia", "maior", "depois"];
const HARD_LANE: Skill[] = ["soma3", "dobro", "faltam"];

function StoryCard({ prompt }: { prompt: string }) {
  const found = prompt.match(/^Trecho: (.+?)\. (.+?)\. (Quem\?|Onde\?|Escreva o que houve\.)$/);
  if (!found) return null;
  return (
    <blockquote className="mt-2 border-l-2 border-line pl-3">
      <p>{found[1]}.</p>
      <p>{found[2]}.</p>
      <p className="mt-1 text-muted">{found[3].replace(/\.$/, "")}</p>
    </blockquote>
  );
}

function SumDiagram({ prompt }: { prompt: string }) {
  const found = prompt.match(/^Diagrama: (\d+) \+ (\d+)\?$/);
  if (!found) return null;
  const a = found[1];
  const b = found[2];
  return (
    <svg viewBox="0 0 228 64" className="mt-2 h-16 w-56 text-fg" role="img" aria-label={`Diagrama de ${a} mais ${b}`}>
      <rect x="4" y="12" width="52" height="40" rx="8" fill="none" stroke="currentColor" />
      <text x="30" y="38" textAnchor="middle" fill="currentColor" fontSize="16">
        {a}
      </text>
      <text x="74" y="38" textAnchor="middle" fill="currentColor" fontSize="18">
        +
      </text>
      <rect x="92" y="12" width="52" height="40" rx="8" fill="none" stroke="currentColor" />
      <text x="118" y="38" textAnchor="middle" fill="currentColor" fontSize="16">
        {b}
      </text>
      <text x="162" y="38" textAnchor="middle" fill="currentColor" fontSize="18">
        =
      </text>
      <rect x="176" y="12" width="48" height="40" rx="8" fill="none" stroke="currentColor" />
      <text x="200" y="38" textAnchor="middle" fill="currentColor" fontSize="16">
        ?
      </text>
    </svg>
  );
}

function LessonMap({ skills }: { skills: readonly Skill[] }) {
  const lanes = [
    { title: "Fácil", items: EASY_LANE },
    { title: "Figura", items: ["diagrama"] as Skill[] },
    { title: "Difícil", items: HARD_LANE },
  ];
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-3">
      {lanes.map((lane) => (
        <div key={lane.title} className="rounded-md border border-line px-3 py-3">
          <p className="text-xs tracking-wide text-muted uppercase">{lane.title}</p>
          <ol className="mt-2">
            {lane.items.map((skill, index) => {
              const known = skills.includes(skill);
              return (
                <li key={skill} className="flex items-center gap-2 py-1 text-sm">
                  <span className={known ? "size-2 rounded-full bg-accent" : "size-2 rounded-full border border-line"} />
                  <span className={known ? "" : "text-muted"}>
                    {index > 0 ? "→ " : ""}
                    {SKILL_LESSON[skill].split(":")[0]}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}

function readLog(value: unknown): LogLine | null {
  if (!value || typeof value !== "object") return null;
  const line = value as LogLine;
  if (typeof line.id !== "number" || typeof line.text !== "string") return null;
  return { id: line.id, text: line.text.slice(0, 400) };
}

function cleanPolicy(value: unknown): Policy | null {
  if (!value || typeof value !== "object") return null;
  const policy = value as Policy;
  if (typeof policy.prompt !== "string" || !Array.isArray(policy.skills)) return null;
  const skills = policy.skills.filter((skill): skill is Skill => (LESSON_ORDER as readonly string[]).includes(skill));
  const version = Number.isFinite(policy.version) ? policy.version : skills.length;
  return { version, skills, prompt: policy.prompt };
}

function cleanItem(value: unknown): ExamItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as ExamItem;
  if (typeof item.id !== "string" || typeof item.prompt !== "string" || typeof item.answer !== "string") return null;
  if (!(LESSON_ORDER as readonly string[]).includes(item.skill)) return null;
  return item;
}

function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function readChat(value: unknown): ChatLine | null {
  if (!value || typeof value !== "object") return null;
  const line = value as ChatLine;
  if (typeof line.id !== "number" || typeof line.text !== "string") return null;
  if (line.who !== "pergunta" && line.who !== "exame" && line.who !== "modelo" && line.who !== "nota") return null;
  return { id: line.id, who: line.who, text: line.text.slice(0, 240) };
}

function lossLabel(loss: number) {
  if (typeof loss !== "number" || !Number.isFinite(loss)) return "—";
  return loss.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function pct(value: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 0 });
}

function signedPct(value: number) {
  const text = pct(value);
  return value > 0 ? `+${text}` : text;
}

function when(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stampView(exam: ExamStamp): Stamp {
  const before = finite(exam.before);
  const after = finite(exam.after);
  const delta = finite(exam.delta) ?? (before !== null && after !== null ? after - before : 0);
  return {
    version: finite(exam.version) ?? 0,
    previousVersion: finite(exam.previousVersion) ?? 0,
    at: typeof exam.at === "string" ? exam.at : "",
    retained: finite(exam.retained) ?? 0,
    novel: finite(exam.novel) ?? 0,
    before: before ?? 0,
    after: after ?? 0,
    delta,
    loss: finite(exam.loss),
    trainerStep: finite(exam.trainerStep) ?? 0,
  };
}

function pointFromStamp(exam: ExamStamp): Point {
  return {
    ciclo: finite(exam.version) ?? 0,
    nivel: Math.round((finite(exam.after) ?? 0) * 100),
    retido: Math.round((finite(exam.retained) ?? 0) * 100),
    novo: Math.round((finite(exam.novel) ?? 0) * 100),
  };
}

function readPoint(value: unknown): Point | null {
  if (!value || typeof value !== "object") return null;
  const point = value as Point;
  if (typeof point.ciclo !== "number" || typeof point.nivel !== "number") return null;
  return {
    ciclo: point.ciclo,
    nivel: point.nivel,
    retido: typeof point.retido === "number" ? point.retido : undefined,
    novo: typeof point.novo === "number" ? point.novo : undefined,
  };
}

function readRemote(value: unknown): Remote | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<Remote>;
  if (typeof row.id !== "string" || typeof row.name !== "string" || typeof row.endpoint !== "string") return null;
  const provider = HOSTS.some((host) => host.id === row.provider) ? (row.provider as ProviderId) : "ssh";
  return {
    id: row.id,
    provider,
    name: row.name,
    endpoint: row.endpoint,
    verified: row.verified === true,
    detail: typeof row.detail === "string" ? row.detail : "não verificado",
    checkedAt: typeof row.checkedAt === "string" ? row.checkedAt : null,
  };
}

async function publishBundle(
  bundle: CheckpointBundle,
  bundles: CheckpointBundle[],
  gen: number,
  intent: number,
  done: (disk: boolean, stored: boolean) => void,
) {
  const stored = await writeHistory(bundles, gen, intent);
  if (stored === "stale") return;
  if (stored === "fail") {
    done(false, false);
    return;
  }
  const prefix = portIdPrefix(window.location.pathname) ?? "";
  let disk = false;
  try {
    const response = await fetch(`${prefix}/api/aether`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bundle),
    });
    disk = response.ok;
  } catch {
    disk = false;
  }
  done(disk, true);
}

export function AetherApp() {
  const [tab, setTab] = useState<Tab>("painel");
  const [ready, setReady] = useState(false);
  const [policy, setPolicy] = useState<Policy>(emptyPolicy);
  const [items, setItems] = useState<ExamItem[]>(() => examBank());
  const [points, setPoints] = useState<Point[]>([]);
  const [stamps, setStamps] = useState<Stamp[]>([]);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [asked, setAsked] = useState("");
  const [running, setRunning] = useState(false);
  const [halt, setHalt] = useState<string | null>(null);
  const [proving, setProving] = useState(false);
  const [prova, setProva] = useState<{ hit: number; total: number; rows: ProvaRow[] } | null>(null);
  const [jobs, setJobs] = useState<GpuJob[]>([]);
  const [remotes, setRemotes] = useState<Remote[]>([]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState("https://");
  const [secret, setSecret] = useState("");
  const [host, setHost] = useState<ProviderId>(HOSTS[0].id);
  const [testing, setTesting] = useState<string | null>(null);
  const [hostNote, setHostNote] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [checkpoint, setCheckpoint] = useState<CheckpointView | null>(null);
  const applied = useRef(0);
  const modelRef = useRef<TinyGpt | null>(null);
  const fileRef = useRef<ModelFile | null>(null);
  const historyRef = useRef<CheckpointBundle[]>([]);
  const saveGen = useRef(0);
  const intentRef = useRef(0);
  const logSeq = useRef(1);
  const chatSeq = useRef(1);
  const stepping = useRef(false);
  const provingRef = useRef(false);
  const touched = useRef(false);
  const runningRef = useRef(false);

  function pushChat(lines: Array<{ who: ChatWho; text: string }>) {
    if (lines.length === 0) return;
    setChat((prev) => {
      const next = [...prev];
      for (const line of lines) next.push({ id: chatSeq.current++, who: line.who, text: line.text });
      return next.slice(-40);
    });
  }

  function addLog(text: string) {
    const id = logSeq.current++;
    setLogs((prev) => [{ id, text }, ...prev].slice(0, 16));
  }

  function claimIntent() {
    intentRef.current += 1;
    return intentRef.current;
  }

  function rememberModel(model: TinyGpt, file: ModelFile) {
    modelRef.current = model;
    fileRef.current = file;
    setCheckpoint({
      step: finite(file.step) ?? 0,
      loss: finite(file.loss),
      params: finite(model.paramCount) ?? 0,
    });
  }

  function restoreBundle(chosen: CheckpointBundle) {
    try {
      const model = modelRef.current ?? TinyGpt.fromText(trainerSeed());
      model.restore(chosen.model);
      rememberModel(model, chosen.model);
      return true;
    } catch {
      modelRef.current = null;
      fileRef.current = null;
      setCheckpoint(null);
      return false;
    }
  }

  useEffect(() => {
    let cancel = false;
    const savedPolicy = { version: 0 };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as {
          policy?: Policy;
          items?: ExamItem[];
          points?: unknown[];
          logs?: LogLine[];
          chat?: unknown[];
          halt?: string | null;
          jobs?: GpuJob[];
          remotes?: unknown[];
          keys?: Record<string, string>;
        };
        const policy = cleanPolicy(saved.policy);
        if (policy) {
          setPolicy(policy);
          savedPolicy.version = policy.version;
        }
        const nextItems = Array.isArray(saved.items) ? saved.items.map(cleanItem).filter((item): item is ExamItem => item !== null) : [];
        if (nextItems.length > 0) setItems(nextItems);
        if (Array.isArray(saved.points)) {
          setPoints(saved.points.map(readPoint).filter((point): point is Point => point !== null));
        }
        if (Array.isArray(saved.logs)) {
          const lines = saved.logs.map(readLog).filter((line): line is LogLine => line !== null);
          setLogs(lines);
          logSeq.current = lines.reduce((max, line) => Math.max(max, line.id), 0) + 1;
        }
        if (Array.isArray(saved.chat)) {
          const lines = saved.chat.map(readChat).filter((line): line is ChatLine => line !== null).slice(-40);
          setChat(lines);
          chatSeq.current = lines.reduce((max, line) => Math.max(max, line.id), 0) + 1;
        }
        if (typeof saved.halt === "string" && !saved.halt.includes("já acabou") && !saved.halt.includes("já criou")) setHalt(saved.halt);
        if (Array.isArray(saved.jobs)) {
          setJobs(
            saved.jobs.filter(
              (job): job is GpuJob =>
                !!job && typeof job.id === "string" && typeof job.method === "string" && typeof job.note === "string" && (job.status === "fila" || job.status === "recusado"),
            ),
          );
        }
        if (Array.isArray(saved.remotes)) setRemotes(saved.remotes.map(readRemote).filter((row): row is Remote => row !== null));
        if (saved.keys && typeof saved.keys === "object") {
          const kept: Record<string, string> = {};
          for (const [id, key] of Object.entries(saved.keys)) {
            if (typeof key === "string" && key.length > 0) kept[id] = key;
          }
          setKeys(kept);
        }
        if (saved.policy && !policy && !brokenNoted) {
          brokenNoted = true;
          addLog("O exame guardado estava quebrado. Comecei de um exame válido.");
        }
      }
    } catch {
      /* começa do zero */
    }
    setReady(true);
    const emptyStore = { bundles: [] as CheckpointBundle[], gen: 0, intent: 0, legacy: null as ModelFile | null };
    void withTimeout(readStore(), 1500, emptyStore).then((saved) => {
      if (cancel || touched.current) return;
      saveGen.current = saved.gen;
      intentRef.current = saved.intent;
      const bundles = saved.bundles.flatMap((bundle) => {
        const policy = cleanPolicy(bundle.exam.policy);
        const nextItems = bundle.exam.items.map(cleanItem).filter((item): item is ExamItem => item !== null);
        if (!policy || nextItems.length === 0) return [];
        return [{ ...bundle, exam: { ...bundle.exam, policy, items: nextItems } }];
      });
      if (bundles.length > 0) {
        const active = bundles[bundles.length - 1];
        historyRef.current = bundles;
        setPolicy(active.exam.policy);
        setItems(active.exam.items);
        setStamps(bundles.map((bundle) => stampView(bundle.exam)));
        setPoints(bundles.map((bundle) => pointFromStamp(bundle.exam)));
        setHalt(null);
        if (!restoreBundle(active)) {
          addLog("O checkpoint guardado não casou com o alfabeto deste exame. Zere para gravar de novo.");
        }
      } else if (saved.legacy) {
        try {
          const model = TinyGpt.fromText(trainerSeed());
          model.restore(saved.legacy);
          rememberModel(model, saved.legacy);
        } catch {
          if (savedPolicy.version > 0) {
            addLog("Esta versão foi aceita antes do treinador. Zere o exame para gravar um checkpoint a cada nota que sobe.");
          }
        }
      } else if (savedPolicy.version > 0) {
        addLog("Esta versão foi aceita antes do treinador. Zere o exame para gravar um checkpoint a cada nota que sobe.");
      }
    });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ policy, items, points, logs, chat, halt, jobs, remotes, keys }));
    } catch {
      /* a sessão segue sem gravar */
    }
  }, [ready, policy, items, points, logs, chat, halt, jobs, remotes, keys]);

  useEffect(() => {
    if (!running) return;
    const id = window.setTimeout(() => setTick((value) => value + 1), 700);
    return () => window.clearTimeout(id);
  }, [running, tick]);

  async function performStep() {
    if (stepping.current || provingRef.current) return;
    stepping.current = true;
    const token = intentRef.current;
    const alive = () => runningRef.current && token === intentRef.current;
    try {
      const drafted =
        modelRef.current && curriculumDone(policy.skills) ? draftQuestion(modelRef.current) : "";
      const step = improve(policy, items, drafted);
      const question = step.added[0]?.prompt ?? null;
      const lines: Array<{ who: ChatWho; text: string }> = [];
      if (question) lines.push({ who: "pergunta", text: question });
      let note = step.note;
      if (step.skill) note = `${step.note} Antigos ${pct(step.retainedAfter)}, novos ${pct(step.novelAfter)}.`;
      if (!(step.accepted && question)) {
        runningRef.current = false;
        setRunning(false);
        const stop = step.note;
        setHalt(stop);
        lines.push({
          who: "nota",
          text: step.skill === null ? stop : "Não ficou. A resposta anterior continua.",
        });
        pushChat(lines);
        addLog(note);
        return;
      }
      const nextItems = [...items, ...step.added];
      const answer = apply(step.policy.skills, question);
      setItems(nextItems);
      setPolicy(step.policy);
      setHalt(null);
      setPoints((prev) => [
        ...prev,
        {
          ciclo: step.policy.version,
          nivel: Math.round(step.after * 100),
          retido: Math.round(step.retainedAfter * 100),
          novo: Math.round(step.novelAfter * 100),
        },
      ]);
      lines.push({ who: "exame", text: answer });
      pushChat(lines);
      addLog(`${note} Escrevendo a frase…`);
      try {
        const trained = await trainLessonLive(modelRef.current, step.policy, nextItems, { prompt: question, answer }, fileRef.current?.step ?? 0, alive);
        if (!alive()) return;
        const bundle: CheckpointBundle = {
          aether: 1,
          exam: {
            version: step.policy.version,
            previousVersion: policy.version,
            at: new Date().toISOString(),
            policy: step.policy,
            items: nextItems,
            retained: step.retainedAfter,
            novel: step.novelAfter,
            before: step.before,
            after: step.after,
            delta: step.after - step.before,
            loss: trained.loss,
            trainerStep: trained.file.step,
          },
          model: trained.file,
        };
        const bundles = [...historyRef.current.filter((row) => row.exam.version < bundle.exam.version), bundle];
        historyRef.current = bundles;
        setStamps(bundles.map((row) => stampView(row.exam)));
        rememberModel(trained.model, trained.file);
        const said = trained.said?.trim() ?? "";
        pushChat([{ who: "modelo", text: said.length > 0 ? said : "Ele não escreveu a frase." }]);
        addLog(
          trained.ok
            ? `Versão ${bundle.exam.version}: ele escreveu a frase certa. Perda ${lossLabel(trained.loss)}, passo ${trained.file.step}.`
            : `Versão ${bundle.exam.version}: ele escreveu "${said.length > 0 ? said : "nada"}". O exame pedia outra frase. Perda ${lossLabel(trained.loss)}, passo ${trained.file.step}.`,
        );
        const gen = saveGen.current;
        const intent = claimIntent();
        void publishBundle(bundle, bundles, gen, intent, (disk, stored) => {
          if (gen !== saveGen.current || intent !== intentRef.current) return;
          const extra = !stored
            ? "Não deu para gravar o checkpoint no navegador."
            : disk
              ? `Checkpoint da versão ${bundle.exam.version} gravado no navegador e no servidor.`
              : `Checkpoint da versão ${bundle.exam.version} gravado no navegador. A cópia no servidor não ficou.`;
          addLog(extra);
        });
      } catch {
        if (!alive()) return;
        addLog(`${step.note} O treinador não deu o passo. A versão do exame ficou, sem checkpoint novo.`);
        pushChat([{ who: "nota", text: "A frase entrou no exame, mas o peso não foi gravado." }]);
      }
    } catch {
      if (token !== intentRef.current) return;
      runningRef.current = false;
      setRunning(false);
      addLog("Esse passo falhou. O exame anterior continua. Se nada mudar, aperte Zerar.");
    } finally {
      stepping.current = false;
    }
  }

  useEffect(() => {
    if (!running || tick === 0 || applied.current === tick) return;
    applied.current = tick;
    void performStep();
  }, [running, tick, policy, items]);

  const report = useMemo(() => grade(policy.skills, items), [policy.skills, items]);
  const active = stamps[stamps.length - 1];
  const splitChart = points.length > 1 && points.every((point) => typeof point.retido === "number" && typeof point.novo === "number");

  function onEvolve() {
    touched.current = true;
    if (provingRef.current) return;
    const next = !runningRef.current;
    runningRef.current = next;
    setRunning(next);
    if (next) {
      addLog("Ciclo ligado.");
      setTick((value) => value + 1);
    } else {
      claimIntent();
      addLog("Ciclo pausado.");
    }
  }

  function reset() {
    touched.current = true;
    provingRef.current = false;
    setProving(false);
    runningRef.current = false;
    setRunning(false);
    setPolicy(emptyPolicy());
    setItems(examBank());
    setPoints([]);
    setStamps([]);
    setChat([]);
    setHalt(null);
    setTick(0);
    setCheckpoint(null);
    applied.current = 0;
    modelRef.current = null;
    fileRef.current = null;
    historyRef.current = [];
    saveGen.current += 1;
    const intent = claimIntent();
    void resetStore(saveGen.current, intent);
    addLog("Exame zerado. Nenhuma lição no prompt.");
    setProva(null);
  }

  async function rollback(version: number) {
    touched.current = true;
    const next = historyRef.current.filter((bundle) => bundle.exam.version <= version);
    const chosen = next[next.length - 1];
    if (!chosen || next.length === historyRef.current.length) return;
    runningRef.current = false;
    setRunning(false);
    const gen = saveGen.current;
    const intent = claimIntent();
    const stored = await writeHistory(next, gen, intent);
    if (gen !== saveGen.current || intent !== intentRef.current) return;
    if (stored !== "ok") {
      addLog("Não deu para gravar a volta. A versão atual ficou.");
      return;
    }
    historyRef.current = next;
    setPolicy(chosen.exam.policy);
    setItems(chosen.exam.items);
    setStamps(next.map((bundle) => stampView(bundle.exam)));
    setPoints(next.map((bundle) => pointFromStamp(bundle.exam)));
    setTick(0);
    applied.current = 0;
    setHalt(null);
    const restored = restoreBundle(chosen);
    addLog(
      restored
        ? `Voltou para a versão ${chosen.exam.version}. As mais novas saíram.`
        : `Voltou para a versão ${chosen.exam.version}, sem o peso antigo. As mais novas saíram.`,
    );
    pushChat([{ who: "nota", text: `Voltou para a versão ${chosen.exam.version}.` }]);
  }

  function downloadCheckpoint() {
    const bundle = historyRef.current[historyRef.current.length - 1];
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `aether-v${bundle.exam.version}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function runSeriousTest() {
    if (provingRef.current) return;
    touched.current = true;
    if (policy.skills.length === 0) {
      addLog("A prova espera ao menos uma lição. Aperte Evoluir.");
      return;
    }
    if (!modelRef.current) {
      addLog("A prova precisa de um peso. Espere uma versão terminar de escrever.");
      setProva({ hit: 0, total: 0, rows: [] });
      return;
    }
    runningRef.current = false;
    setRunning(false);
    claimIntent();
    provingRef.current = true;
    setProving(true);
    const paper = seriousPaper(policy.skills, new Set(items.map((item) => item.prompt)));
    const rows: ProvaRow[] = [];
    let hit = 0;
    setProva({ hit: 0, total: paper.length, rows: [] });
    try {
      for (const item of paper) {
        if (!provingRef.current || !modelRef.current) return;
        await new Promise((resolve) => setTimeout(resolve, 0));
        const said = recite(modelRef.current, item.prompt, item.answer).trim();
        const ok = said === item.answer;
        if (ok) hit += 1;
        rows.push({
          skill: SKILL_LESSON[item.skill].split(":")[0],
          prompt: item.prompt,
          answer: item.answer,
          said,
          ok,
        });
        setProva({ hit, total: paper.length, rows: [...rows] });
      }
      addLog(`Prova séria: ${hit} de ${paper.length}. Frases novas, sem treinar na hora.`);
    } finally {
      provingRef.current = false;
      setProving(false);
    }
  }

  function askTyped() {
    const prompt = asked.trim();
    if (!prompt) return;
    const answer = apply(policy.skills, prompt);
    const lines: Array<{ who: ChatWho; text: string }> = [
      { who: "pergunta", text: prompt },
      { who: "exame", text: spokenAnswer(answer) },
    ];
    pushChat(lines);
    setAsked("");
  }

  function enqueue(method: string) {
    const decision = decideJob(remotes.some((remote) => remote.verified));
    setJobs((prev) => [{ id: `${method}-${Date.now()}`, method, status: decision.status, note: decision.note }, ...prev].slice(0, 8));
  }

  function saveRemote() {
    const endpoint = draft.trim();
    const bare = endpoint.replace(/^https?:\/\//i, "").trim();
    if (bare.length < 3) {
      setHostNote("Escreva o endereço antes de guardar.");
      return;
    }
    setHostNote(null);
    const name = HOSTS.find((row) => row.id === host)?.name ?? "Servidor";
    const id = `${host}-${Date.now()}`;
    const key = secret.trim();
    setRemotes((prev) =>
      [{ id, provider: host, name, endpoint, verified: false, detail: "não verificado", checkedAt: null }, ...prev].slice(0, 6),
    );
    if (key) setKeys((prev) => ({ ...prev, [id]: key }));
    setDraft("https://");
    setSecret("");
  }

  async function testRemote(remote: Remote) {
    setTesting(remote.id);
    const prefix = portIdPrefix(window.location.pathname) ?? "";
    try {
      const response = await fetch(`${prefix}/api/conexao`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: remote.provider, endpoint: remote.endpoint, key: keys[remote.id] ?? "" }),
        signal: AbortSignal.timeout(12000),
      });
      const body = (await response.json()) as { verified?: boolean; detail?: string };
      const verified = body.verified === true;
      const detail = typeof body.detail === "string" ? body.detail : "O teste não respondeu.";
      setRemotes((prev) =>
        prev.map((row) => (row.id === remote.id ? { ...row, verified, detail, checkedAt: new Date().toISOString() } : row)),
      );
    } catch {
      setRemotes((prev) =>
        prev.map((row) =>
          row.id === remote.id ? { ...row, verified: false, detail: "O teste não alcançou.", checkedAt: new Date().toISOString() } : row,
        ),
      );
    } finally {
      setTesting(null);
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="mx-auto flex max-w-6xl flex-col gap-4 px-4 pt-8 pb-4 md:px-6">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-medium tracking-widest text-muted uppercase">Núcleo</p>
            <h1 className="mt-2 font-display text-5xl leading-none tracking-tight">AetherForge</h1>
            <Link
              to="/folio"
              className="mt-4 inline-flex h-12 items-center gap-2 rounded-md bg-accent px-5 text-sm font-medium text-accent-fg"
            >
              <Play className="size-4" aria-hidden="true" />
              Abrir Folio
            </Link>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            A versão só entra se a nota sobe e os itens antigos não pioram. O treinador pequeno grava o checkpoint. Sem chave aceita, a GPU é recusada.
          </p>
        </div>
        <div className="flex gap-2 overflow-x-auto">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={tab === item.id}
              onClick={() => setTab(item.id)}
              className={
                tab === item.id
                  ? "h-11 shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
                  : "h-11 shrink-0 rounded-md border border-line bg-surface px-4 text-sm font-medium"
              }
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-4 px-4 pb-16 md:px-6">
        {tab === "painel" && (
          <>
            <section className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <Stat label="Nível" value={pct(report.score)} />
              <Stat label="Versão" value={String(policy.version)} />
              <Stat label="Anterior" value={active ? String(active.previousVersion) : "—"} />
              <Stat label="Delta" value={active ? signedPct(active.delta) : "—"} />
            </section>
            <section className="rounded-xl border border-line bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2 px-1">
                <h2 className="font-display text-2xl leading-none">Ciclo</h2>
                <button
                  type="button"
                  onClick={onEvolve}
                  className="inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
                >
                  {running ? <Pause className="size-4" /> : <Play className="size-4" />}
                  {running ? "Pausar" : "Evoluir"}
                </button>
                <button
                  type="button"
                  disabled={stamps.length < 2 || running}
                  onClick={() => void rollback(stamps[stamps.length - 2].version)}
                  className="inline-flex h-11 items-center gap-2 rounded-md border border-line px-4 text-sm font-medium disabled:opacity-50"
                >
                  <Undo2 className="size-4" />
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={reset}
                  className={
                    halt?.includes("já criou")
                      ? "inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
                      : "inline-flex h-11 items-center gap-2 rounded-md border border-line px-4 text-sm font-medium"
                  }
                >
                  <RotateCcw className="size-4" />
                  Zerar
                </button>
                <button
                  type="button"
                  disabled={proving || policy.skills.length === 0}
                  onClick={() => void runSeriousTest()}
                  className="inline-flex h-11 items-center rounded-md border border-line px-4 text-sm font-medium disabled:opacity-50"
                >
                  {proving ? "Provando…" : "Prova séria"}
                </button>
                <button
                  type="button"
                  disabled={!active}
                  onClick={downloadCheckpoint}
                  className="inline-flex h-11 items-center gap-2 rounded-md border border-line px-4 text-sm font-medium disabled:opacity-50"
                >
                  <Download className="size-4" />
                  Baixar checkpoint
                </button>
              </div>
              {halt && <p className="mt-2 px-1 text-sm text-muted">{halt}</p>}
              {!halt && policy.skills.includes("soma") && policy.skills.includes("subtracao") && !curriculumDone(policy.skills) && (
                <p className="mt-2 px-1 text-sm text-muted">O começo foi fácil. Agora ele escreve sobre trechos de história, vê o diagrama e segue com perguntas difíceis e fáceis.</p>
              )}
              {!halt && curriculumDone(policy.skills) && (
                <p className="mt-2 px-1 text-sm text-muted">Ele cria perguntas difíceis e fáceis.</p>
              )}
              {prova && (
                <div className="mt-3 border-t border-line px-1 pt-3">
                  <p className="text-sm">
                    Prova do peso: {prova.hit} de {prova.total || "—"}
                  </p>
                  <p className="mt-1 text-sm text-muted">Frases novas, uma por lição já aprendida. Durante a prova ele não treina. A nota acima continua sendo a regra.</p>
                  <ul className="mt-2 max-h-64 overflow-auto">
                    {prova.rows.map((row) => (
                      <li key={row.prompt} className="border-t border-line py-2 text-sm">
                        <p>
                          {row.skill} · {row.ok ? "certo" : "errou"}
                        </p>
                        <p className="mt-1 text-muted">Pediu: {row.answer}</p>
                        <p className="text-muted">Escreveu: {row.said.length > 0 ? row.said : "nada"}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {running && <p className="mt-2 px-1 text-sm text-muted">O ciclo está andando. A primeira resposta leva um instante.</p>}
              {checkpoint && (
                <p className="mt-2 px-1 text-sm text-muted">
                  Versão {policy.version} · passo {checkpoint.step.toLocaleString("pt-BR")} · perda{" "}
                  {checkpoint.loss === null ? "—" : lossLabel(checkpoint.loss)} · {checkpoint.params.toLocaleString("pt-BR")} pesos
                </p>
              )}
              <div className="mt-3 h-36">
                {points.length > 1 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={points}>
                      <Line type="monotone" dataKey="nivel" stroke="var(--color-fg)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="flex h-full items-center px-1 text-sm text-subtle">A curva aparece depois de duas versões aceitas.</p>
                )}
              </div>
            </section>
            <LogList logs={logs} />
          </>
        )}

        {tab === "chat" && (
          <section className="rounded-xl border border-line bg-surface p-3">
            <div className="flex flex-wrap items-center gap-2 px-1">
              <h2 className="font-display text-2xl leading-none">Conversa</h2>
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  touched.current = true;
                  performStep();
                }}
                className="h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50"
              >
                Próxima pergunta
              </button>
              <button
                type="button"
                onClick={onEvolve}
                className="h-11 rounded-md border border-line px-4 text-sm font-medium"
              >
                {running ? "Parar" : "Conversar"}
              </button>
            </div>
            <p className="mt-2 px-1 text-sm text-muted">
              Ele pergunta uma falha e, se a nota sobe, o treino escreve a frase que explica a resposta. Não é um chat grande.
            </p>
            <ul className="mt-3 max-h-[28rem] overflow-auto">
              {chat.length === 0 ? (
                <li className="px-1 text-sm text-subtle">Aperte Próxima pergunta. A resposta entra como uma frase, não como “não sei”.</li>
              ) : (
                chat.map((line) => (
                  <li key={line.id} className="border-t border-line px-1 py-3 text-sm">
                    <p className="text-xs tracking-wide text-muted uppercase">
                      {line.who === "pergunta" ? "Pergunta" : line.who === "exame" ? "Exame" : line.who === "modelo" ? "Frase" : "Prova"}
                    </p>
                    {line.who === "pergunta" && line.text.startsWith("Trecho:") ? (
                      <StoryCard prompt={line.text} />
                    ) : (
                      <p className={line.who === "nota" ? "mt-1 text-muted" : "mt-1"}>{line.text}</p>
                    )}
                    {line.who === "pergunta" ? <SumDiagram prompt={line.text} /> : null}
                  </li>
                ))
              )}
            </ul>
            <form
              className="mt-3 flex flex-col gap-2 sm:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                askTyped();
              }}
            >
              <label className="sr-only" htmlFor="asked">
                Sua pergunta
              </label>
              <input
                id="asked"
                value={asked}
                onChange={(event) => setAsked(event.target.value)}
                className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
                placeholder="Ou pergunte você, sem treinar"
              />
              <button type="submit" className="h-11 rounded-md border border-line px-4 text-sm font-medium">
                Perguntar
              </button>
            </form>
          </section>
        )}

        {tab === "treino" && (
          <section className="rounded-xl border border-line bg-surface p-3">
            <h2 className="px-1 font-display text-2xl leading-none">Métodos</h2>
            <p className="mt-2 px-1 text-sm text-muted">
              Quando o exame aceita uma versão, o treinador dá {TRAIN_STEPS} passos nas frases recentes e mais uma passagem na frase nova. Se a nota não sobe, nada disso é gravado.
            </p>
            {checkpoint ? (
              <p className="mt-2 px-1 text-sm text-muted">
                Último checkpoint: passo {checkpoint.step.toLocaleString("pt-BR")}, perda{" "}
                {checkpoint.loss === null ? "—" : lossLabel(checkpoint.loss)}.
              </p>
            ) : (
              <p className="mt-2 px-1 text-sm text-subtle">Ainda sem checkpoint. Ele nasce quando a nota sobe.</p>
            )}
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              {METHODS.map((method) => (
                <button
                  key={method.id}
                  type="button"
                  onClick={() => enqueue(method.id)}
                  className="flex h-auto min-h-11 flex-col items-start rounded-md border border-line px-3 py-3 text-left"
                >
                  <span className="text-sm font-medium">{method.id}</span>
                  <span className="mt-1 text-sm text-muted">{method.note}</span>
                </button>
              ))}
            </div>
            <ul className="mt-3">
              {jobs.length === 0 ? (
                <li className="px-1 text-sm text-subtle">Nenhum pedido de GPU.</li>
              ) : (
                jobs.map((job) => (
                  <li key={job.id} className="border-t border-line px-1 py-3 text-sm">
                    <span className="font-medium">{job.method}</span>
                    <span className="text-muted"> · {job.note}</span>
                  </li>
                ))
              )}
            </ul>
          </section>
        )}

        {tab === "evolucao" && (
          <section className="rounded-xl border border-line bg-surface p-3">
            <h2 className="px-1 font-display text-2xl leading-none">Prompt da versão {policy.version}</h2>
            <LessonMap skills={policy.skills} />
            {halt && <p className="mt-2 px-1 text-sm text-muted">{halt}</p>}
            <div className="mt-3 h-36">
              {splitChart ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={points}>
                    <Line type="monotone" dataKey="retido" stroke="var(--color-fg)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="novo" stroke="var(--color-danger)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center px-1 text-sm text-subtle">A curva de antigo e novo aparece depois de duas versões aceitas.</p>
              )}
            </div>
            {splitChart && (
              <p className="px-1 text-sm text-muted">
                <span className="text-fg">Antigos</span>
                <span> · </span>
                <span className="text-danger">Novos</span>
              </p>
            )}
            <pre className="mt-3 overflow-auto rounded-md border border-line bg-bg p-3 text-sm leading-relaxed whitespace-pre-wrap">{policy.prompt}</pre>
            <ul className="mt-3">
              {LESSON_ORDER.map((skill) => (
                <li key={skill} className="flex items-start justify-between gap-3 border-t border-line px-1 py-3 text-sm">
                  <span>{SKILL_LESSON[skill]}</span>
                  <span className="shrink-0 text-muted">{policy.skills.includes(skill) ? "na versão" : "ainda falha"}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === "checkpoints" && (
          <section className="rounded-xl border border-line bg-surface p-3">
            <h2 className="px-1 font-display text-2xl leading-none">Versões aceitas</h2>
            <p className="mt-2 px-1 text-sm text-muted">Cada linha é um exame que subiu e um peso gravado. Voltar descarta as versões mais novas.</p>
            {stamps.length === 0 ? (
              <p className="mt-3 px-1 text-sm text-subtle">Nenhum checkpoint. Ele aparece quando uma versão é aceita.</p>
            ) : (
              <ul>
                {[...stamps].reverse().map((stamp) => (
                  <li key={stamp.version} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-1 py-3 text-sm">
                    <div>
                      <p className="font-medium">Versão {stamp.version}</p>
                      <p className="mt-1 text-muted">
                        {when(stamp.at)} · nota {pct(stamp.after)} · delta {signedPct(stamp.delta)}
                        {stamp.loss === null ? "" : ` · perda ${lossLabel(stamp.loss)}`}
                      </p>
                    </div>
                    {stamp.version === active?.version ? (
                      <span className="text-muted">ativa</span>
                    ) : (
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => void rollback(stamp.version)}
                        className="h-11 rounded-md border border-line px-4 text-sm font-medium disabled:opacity-50"
                      >
                        Voltar
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {tab === "dados" && (
          <DataPane
            items={items}
            failures={report.failures}
            onDedupe={() =>
              setItems((prev) => {
                const seen = new Set<string>();
                return prev.filter((item) => (seen.has(item.prompt) ? false : (seen.add(item.prompt), true)));
              })
            }
          />
        )}

        {tab === "servidores" && (
          <section className="rounded-xl border border-line bg-surface p-3">
            <h2 className="px-1 font-display text-2xl leading-none">Máquinas</h2>
            <p className="mt-2 px-1 text-sm text-muted">
              Local ativo, sem GPU, custo zero. A chave fica neste navegador e só é enviada à API oficial do provedor. O endereço digitado é testado sem a chave. Sem resposta de sucesso, o job não entra na fila.
            </p>
            <div className="mt-3 rounded-md border border-line px-3 py-3 text-sm">
              <p className="font-medium">Esta máquina</p>
              <p className="mt-1 text-muted">GPU nenhuma · VRAM — · $0/h · ciclo no painel</p>
            </div>
            <form
              className="mt-3 grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                saveRemote();
              }}
            >
              <div className="flex flex-col gap-2 sm:flex-row">
                <label className="sr-only" htmlFor="host">
                  Provedor
                </label>
                <select
                  id="host"
                  value={host}
                  onChange={(event) => setHost(event.target.value as ProviderId)}
                  className="h-11 rounded-md border border-line bg-bg px-3 text-sm"
                >
                  {HOSTS.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
                  placeholder="Endereço ou identificador"
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
                  placeholder="Chave da API, se houver"
                />
                <button type="submit" className="h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg">
                  Guardar
                </button>
              </div>
              {hostNote && <p className="px-1 text-sm text-muted">{hostNote}</p>}
            </form>
            <ul>
              {remotes.map((remote) => (
                <li key={remote.id} className="border-t border-line px-1 py-3 text-sm">
                  <p>
                    <span className="font-medium">{remote.name}</span>
                    <span className="text-muted">
                      {" "}
                      · {remote.verified ? "chave aceita" : "não verificado"} · {keys[remote.id] ? "com chave" : "sem chave"} · {remote.endpoint}
                    </span>
                  </p>
                  <p className="mt-1 text-muted">
                    {remote.detail}
                    {remote.checkedAt ? ` · última tentativa ${when(remote.checkedAt)}` : ""}
                  </p>
                  <button
                    type="button"
                    disabled={testing === remote.id}
                    onClick={() => void testRemote(remote)}
                    className="mt-2 h-11 rounded-md border border-line px-4 text-sm font-medium disabled:opacity-50"
                  >
                    {testing === remote.id ? "Testando…" : "Testar conexão"}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === "rota" && <Roadmap />}
      </main>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-3">
      <p className="text-xs tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-2 font-display text-3xl leading-none tabular-nums">{value}</p>
    </div>
  );
}

function LogList({ logs }: { logs: LogLine[] }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-3">
      <h2 className="px-1 font-display text-2xl leading-none">Registro</h2>
      {logs.length === 0 ? (
        <p className="mt-3 px-1 text-sm text-subtle">Aperte Evoluir. Cada passo tenta uma lição e só a guarda se o exame sobe nos dois conjuntos.</p>
      ) : (
        <ul>
          {logs.map((line) => (
            <li key={line.id} className="border-t border-line px-1 py-3 text-sm text-muted">
              {line.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DataPane({ items, failures, onDedupe }: { items: ExamItem[]; failures: ExamItem[]; onDedupe: () => void }) {
  const modalities = ["raciocinio", "leitura", "codigo", "texto", "audio", "visao"] as const;
  const unique = new Set(items.map((item) => item.prompt)).size;
  return (
    <section className="rounded-xl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="font-display text-2xl leading-none">Curadoria</h2>
        <button type="button" onClick={onDedupe} className="h-11 rounded-md border border-line px-4 text-sm font-medium">
          Tirar repetidos
        </button>
      </div>
      <p className="mt-2 px-1 text-sm text-muted">
        {items.length} itens, {unique} enunciados únicos, {failures.length} ainda errados. O dado novo nasce da falha, não de um pacote gigante. Áudio e visão aqui são a descrição da mídia, não o arquivo.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3">
        {modalities.map((modality) => (
          <Stat key={modality} label={modality} value={String(items.filter((item) => item.modality === modality).length)} />
        ))}
      </div>
      <ul className="mt-3 max-h-80 overflow-auto">
        {failures.slice(0, 8).map((item) => (
          <li key={item.id} className="border-t border-line px-1 py-3 text-sm">
            <p>{item.prompt}</p>
            <p className="mt-1 text-muted">
              {item.media ? `${item.media.kind}: ${item.media.label}. ` : ""}
              Resposta esperada: {item.answer}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Roadmap() {
  const phases = [
    ["Fase 1", "Painel, exame e a regra de só aceitar o que melhora."],
    ["Fase 2", "Exame antigo e novo, treinador pequeno, checkpoint com volta, áudio e visão como descrição, teste real de chave. É o que está rodando."],
    ["Fase 3", "Uma chave que o teste aceitou dispara LoRA de verdade e devolve o peso. Sem isso a fila não treina e não mostra perda."],
    ["Fase 4", "Áudio e visão deixam de ser texto e passam a arquivo, no mesmo exame e na mesma regra."],
  ];
  return (
    <section className="rounded-xl border border-line bg-surface p-3">
      <h2 className="px-1 font-display text-2xl leading-none">Arquitetura e rota</h2>
      <p className="mt-2 px-1 text-sm leading-relaxed text-muted">
        O painel é o controle. O núcleo mede retenção e item novo. O treinador pequeno só corre se a versão entra. A fila de GPU não inventa perda.
      </p>
      <ol className="mt-3">
        {phases.map(([title, text]) => (
          <li key={title} className="border-t border-line px-1 py-3">
            <p className="text-sm font-medium">{title}</p>
            <p className="mt-1 text-sm text-muted">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
