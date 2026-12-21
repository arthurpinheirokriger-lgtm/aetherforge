import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SignInGate, UserButton } from "@/lib/auth/gates";
import { connectMachine, listDesk, publishVersion, searchForgeModels } from "@/lib/forge/server";
import type { ForgeModel, MachineRow, VersionRow } from "@/lib/forge/types";
import { saveAdvance } from "@/lib/advances";

type Quote = { cloud: number; fee: number; saved: number };

function money(value: number) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "USD" });
}

function sizeLabel(params: number | null) {
  if (!params) return "tamanho não publicado";
  if (params >= 1_000_000_000) return `${(params / 1_000_000_000).toFixed(2)}B`;
  if (params >= 1_000_000) return `${Math.round(params / 1_000_000)}M`;
  return params.toLocaleString("pt-BR");
}

export function ForjaApp() {
  return (
    <SignInGate fallback={<SignedOut />}>
      <Desk />
    </SignInGate>
  );
}

function SignedOut() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-xs font-medium tracking-widest text-muted uppercase">Forja</p>
      <h1 className="mt-2 font-display text-5xl leading-none">A mesa pede uma conta</h1>
      <p className="mt-3 max-w-md text-sm text-muted">Entre para ligar esta máquina a um modelo aberto.</p>
      <Link to="/login" className="mt-6 inline-flex h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg">
        Entrar
      </Link>
    </main>
  );
}

function Desk() {
  const [query, setQuery] = useState("smollm");
  const [models, setModels] = useState<ForgeModel[]>([]);
  const [picked, setPicked] = useState<ForgeModel | null>(null);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [quote, setQuote] = useState<Quote>({ cloud: 0, fee: 0, saved: 0 });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);

  async function refresh() {
    const desk = await listDesk();
    setMachines(desk.machines);
    setVersions(desk.versions);
    setQuote(desk.quote);
  }

  useEffect(() => {
    void refresh().catch(() => setNotice("Não abri a mesa."));
    void runSearch("smollm");
  }, []);

  async function runSearch(q: string) {
    setSearching(true);
    setNotice(null);
    try {
      const result = await searchForgeModels({ data: { q } });
      if (!result.ok) {
        setNotice(result.error);
        return;
      }
      setModels(result.models);
      setPicked((current) => current ?? result.models.find((model) => model.params) ?? result.models[0] ?? null);
    } catch {
      setNotice("O Hugging Face não respondeu.");
    } finally {
      setSearching(false);
    }
  }

  function prove() {
    if (!picked?.params || busy) return;
    setBusy(true);
    setNotice("Medindo esta máquina nas lições. O modelo do Hugging Face não é baixado aqui.");
    const worker = new Worker(new URL("../lib/trainer/worker.ts", import.meta.url), { type: "module" });
    let published = false;
    const finish = () => {
      worker.terminate();
      setBusy(false);
    };
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as {
        type: string;
        ms?: number;
        step?: number;
        loss?: number | null;
        remembered?: number;
        total?: number;
        note?: string;
        lines?: Array<{ fact: string; ok: boolean }>;
        file?: unknown;
        message?: string;
      };
      if (msg.type === "error") {
        setNotice(msg.message || "A prova falhou.");
        finish();
        return;
      }
      if (msg.type === "bench" && msg.ms && msg.ms > 0) {
        const stepsPerSec = 1000 / msg.ms;
        void connectMachine({ data: { name: "Esta máquina", stepsPerSec } })
          .then((result) => {
            if (!result.ok) setNotice(result.error);
            return refresh();
          })
          .catch(() => setNotice("Não liguei a máquina."));
      }
      if (msg.type === "update" && !published && picked.params) {
        published = true;
        void saveAdvance({
          data: {
            step: msg.step ?? 0,
            loss: msg.loss ?? null,
            remembered: msg.remembered ?? 0,
            total: msg.total ?? 6,
            note: msg.note ?? "",
            lines: msg.lines ?? [],
            file: msg.file,
          },
        }).catch(() => undefined);
        void publishVersion({
          data: {
            baseId: picked.id,
            baseParams: picked.params,
            remembered: msg.remembered ?? 0,
            total: msg.total ?? 6,
            steps: msg.step ?? 0,
          },
        })
          .then(async (result) => {
            if (!result.ok) setNotice(result.error);
            else setNotice(`${result.name} publicada. O tamanho continua ${sizeLabel(picked.params)}.`);
            await refresh();
          })
          .catch(() => setNotice("Não publiquei a versão."))
          .finally(finish);
      }
    };
    worker.postMessage({
      type: "train",
      text: "",
      steps: 8,
      temperature: 0.3,
      prompt: "Uma LLM",
      speed: 1,
      durationMs: 20000,
      live: false,
    });
  }

  const machine = machines[0];

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="mx-auto flex max-w-6xl flex-col gap-4 px-4 pt-8 pb-5 md:flex-row md:items-end md:justify-between md:px-6">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Forja</p>
          <h1 className="mt-2 font-display text-5xl leading-none tracking-tight">Mesmo tamanho</h1>
          <nav className="mt-3 flex gap-4 text-sm">
            <Link to="/" className="text-muted">
              Caderno
            </Link>
            <span className="text-fg">Forja</span>
          </nav>
        </div>
        <div className="flex flex-col items-start gap-3 md:items-end">
          <UserButton />
          <p className="max-w-sm text-sm leading-relaxed text-pretty text-muted">
            Um modelo aberto do Hugging Face. A versão nova não ganha parâmetros. Quem entra trabalha com a própria máquina.
          </p>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-4 px-4 pb-16 md:grid-cols-2 md:px-6 [&>section]:min-w-0">
        <section className="rounded-xl border border-line bg-surface p-3 md:col-span-2">
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              void runSearch(query);
            }}
          >
            <label className="sr-only" htmlFor="hf">
              Buscar no Hugging Face
            </label>
            <input
              id="hf"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
              placeholder="smollm, qwen, tinyllama"
            />
            <button
              type="submit"
              disabled={searching}
              className="h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50"
            >
              {searching ? "Buscando" : "Hugging Face"}
            </button>
          </form>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {models.map((model) => {
              const on = picked?.id === model.id;
              return (
                <li key={model.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(model)}
                    className={
                      on
                        ? "w-full rounded-md border border-accent bg-surface-2 px-3 py-3 text-left"
                        : "w-full rounded-md border border-line px-3 py-3 text-left"
                    }
                  >
                    <p className="text-sm font-medium">{model.id}</p>
                    <p className="mt-1 text-xs text-muted">
                      {sizeLabel(model.params)} · {model.license} · {model.downloads.toLocaleString("pt-BR")} downloads
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="rounded-xl border border-line bg-surface p-3">
          <h2 className="px-1 font-display text-2xl leading-none">Esta máquina</h2>
          <p className="mt-2 px-1 text-sm text-pretty text-muted">
            {machine
              ? `${machine.name} · ${machine.stepsPerSec.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} passos do Folio por segundo.`
              : "Ainda não ligada. A prova mede passos reais nas lições, sem baixar os pesos do modelo grande."}
          </p>
          <button
            type="button"
            onClick={prove}
            disabled={!picked?.params || busy}
            className="mt-4 h-11 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50"
          >
            {busy ? "Trabalhando" : "Ligar e publicar versão"}
          </button>
          {picked && (
            <p className="mt-3 px-1 text-sm text-muted">
              Alvo {picked.id}. A versão fica com {sizeLabel(picked.params)} parâmetros, nem um a mais.
            </p>
          )}
          {notice && <p className="mt-3 px-1 text-sm text-danger">{notice}</p>}
        </section>

        <section className="rounded-xl border border-line bg-surface p-3">
          <h2 className="px-1 font-display text-2xl leading-none">A conta da marca</h2>
          <p className="mt-2 px-1 text-sm text-pretty text-muted">
            Uma hora no preço estimado de uma GPU A10, contra a máquina de quem entrou. Não é uma cobrança.
          </p>
          <dl className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-md bg-bg px-3 py-3">
              <dt className="text-xs text-muted">Nuvem</dt>
              <dd className="mt-1 text-sm font-medium tabular-nums">{money(quote.cloud)}</dd>
            </div>
            <div className="rounded-md bg-bg px-3 py-3">
              <dt className="text-xs text-muted">Folio fica</dt>
              <dd className="mt-1 text-sm font-medium tabular-nums">{money(quote.fee)}</dd>
            </div>
            <div className="rounded-md bg-bg px-3 py-3">
              <dt className="text-xs text-muted">Marca poupa</dt>
              <dd className="mt-1 text-sm font-medium tabular-nums">{money(quote.saved)}</dd>
            </div>
          </dl>
        </section>

        <section className="rounded-xl border border-line bg-surface p-3 md:col-span-2">
          <h2 className="px-1 font-display text-2xl leading-none">Versões</h2>
          {versions.length === 0 ? (
            <p className="mt-3 px-1 text-sm text-muted">Nenhuma versão ainda. A primeira nasce quando esta máquina termina a prova.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {versions.map((version) => (
                <li key={version.id} className="rounded-md border border-line px-3 py-3">
                  <p className="text-sm font-medium">{version.name}</p>
                  <p className="mt-1 text-xs text-muted">
                    {version.baseId} · {sizeLabel(version.baseParams)} · {version.remembered} de {version.total} lições na prova · {version.steps} passos
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
