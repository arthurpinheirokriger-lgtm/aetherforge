import { DEFAULT_SPEC, TinyGpt, type ModelFile } from "./gpt";
import { LESSONS, withLessons } from "./lessons";

type TrainMsg = {
  type: "train";
  text: string;
  steps: number;
  temperature: number;
  prompt: string;
  speed: number;
  durationMs: number;
  live: boolean;
};

type InMsg =
  | TrainMsg
  | { type: "stop" }
  | { type: "reset" }
  | { type: "sample"; prompt: string; temperature: number }
  | { type: "peek" }
  | { type: "export" }
  | { type: "import"; text: string; file: ModelFile };

type WorkerScope = {
  onmessage: ((event: MessageEvent<InMsg>) => void) | null;
  postMessage: (message: unknown) => void;
};

const scope = globalThis as unknown as WorkerScope;

let model: TinyGpt | null = null;
let data: Int32Array | null = null;
let corpus = "";
let running = false;
let step = 0;
let queued: TrainMsg | null = null;
let live = false;
let temperature = 0.8;
let promptText = "";
let lastLoss = 0;
let lastMs = 0;
let lastTick = 0;
let stride = 1;
let trace: Array<{ step: number; loss: number }> = [];

function post(message: Record<string, unknown>) {
  scope.postMessage(message);
}

function fail(message: string) {
  running = false;
  queued = null;
  post({ type: "error", message });
}

function ensure(text: string): boolean {
  const full = withLessons(text);
  if (model && corpus === full) return true;
  try {
    model = TinyGpt.fromText(full, { ...DEFAULT_SPEC });
    data = model.encode(model.text);
    corpus = full;
    step = 0;
    stride = 1;
    trace = [];
    return true;
  } catch (error) {
    model = null;
    data = null;
    corpus = "";
    step = 0;
    stride = 1;
    trace = [];
    fail(error instanceof Error ? error.message : "Não foi possível montar o modelo.");
    return false;
  }
}

function noteLoss(loss: number) {
  if (stride > 1 && step % stride !== 0) return;
  trace.push({ step, loss });
  if (trace.length <= 160) return;
  stride *= 2;
  const kept: Array<{ step: number; loss: number }> = [];
  for (let i = 0; i < trace.length; i += 2) kept.push(trace[i]);
  trace = kept;
}

function report(withSample: boolean) {
  if (!model || !data) return;
  const score = model.practice(data);
  post({
    type: "report",
    step,
    loss: lastLoss,
    ppl: Math.exp(Math.min(lastLoss, 20)),
    ms: lastMs,
    history: trace,
    sample: withSample ? model.generate(promptText, 100, temperature) : undefined,
    params: model.paramCount,
    vocab: model.vocab,
    chars: model.chars,
    hit: Math.round(score.pct * 100),
    words: score.words,
    fixed: score.fixed,
  });
  review();
}

function review() {
  if (!model || !data) return;
  const memory = model.drill(data, LESSONS);
  post({
    type: "update",
    step,
    loss: Number.isFinite(lastLoss) ? lastLoss : null,
    remembered: memory.remembered,
    total: LESSONS.length,
    lines: memory.lines,
    note: model.generate(LESSONS[0].cue, 72, 0.3),
    file: model.exportFile(step, Number.isFinite(lastLoss) ? lastLoss : null),
  });
}

function finishBurst() {
  running = false;
  if (!live) report(true);
  post({ type: "done", step });
  const next = queued;
  queued = null;
  if (next) start(next);
}

function runBurst(total: number, speed: number, deadline: number, left?: number) {
  if (!model || !data) return;
  if (!running) {
    finishBurst();
    return;
  }
  const timedOut = deadline > 0 && performance.now() >= deadline;
  if (step >= total || timedOut) {
    finishBurst();
    return;
  }
  let loss = 0;
  let ms = 0;
  let ran = 0;
  const budget = left ?? speed;
  const slice = Math.min(16, budget);
  for (let i = 0; i < slice; i++) {
    if (step >= total) break;
    if (deadline > 0 && performance.now() >= deadline) break;
    const t0 = performance.now();
    try {
      loss = model.trainStep(data);
    } catch (error) {
      fail(error instanceof Error ? error.message : "O passo de treino falhou.");
      return;
    }
    ms = performance.now() - t0;
    if (!Number.isFinite(loss)) {
      model = null;
      data = null;
      corpus = "";
      fail("O treino divergiu. Reinicie o modelo.");
      return;
    }
    step += 1;
    ran += 1;
    lastLoss = loss;
    lastMs = ms;
    noteLoss(loss);
  }
  if (ran === 0) {
    finishBurst();
    return;
  }
  const done = step >= total || (deadline > 0 && performance.now() >= deadline);
  const remain = budget - ran;
  if (!done && remain > 0) {
    const now = performance.now();
    if (!live && now - lastTick > 800) {
      lastTick = now;
      post({ type: "tick", step, loss, ppl: Math.exp(Math.min(loss, 20)) });
    }
    setTimeout(() => runBurst(total, speed, deadline, remain), 0);
    return;
  }
  if (live) {
    let sample: string | undefined;
    if (done || step % 10 === 0) {
      sample = model.generate(promptText, 100, temperature);
    }
    post({
      type: "progress",
      step,
      loss,
      ppl: Math.exp(Math.min(loss, 20)),
      ms,
      sample,
      params: model.paramCount,
      vocab: model.vocab,
      chars: model.chars,
    });
  } else {
    const now = performance.now();
    if (now - lastTick > 800) {
      lastTick = now;
      post({
        type: "tick",
        step,
        loss,
        ppl: Math.exp(Math.min(loss, 20)),
      });
    }
  }
  if (done) {
    finishBurst();
    return;
  }
  if (step % 40 === 0 && model && data) {
    const score = model.practice(data);
    lastLoss = Number.isFinite(lastLoss) ? lastLoss : 0;
    post({
      type: "score",
      step,
      hit: Math.round(score.pct * 100),
      words: score.words,
      fixed: score.fixed,
    });
    review();
  }
  setTimeout(() => runBurst(total, speed, deadline), 0);
}

function start(msg: TrainMsg) {
  if (!ensure(msg.text) || !model) return;
  running = true;
  live = msg.live === true;
  temperature = msg.temperature;
  promptText = msg.prompt;
  lastTick = 0;
  const measured = measure();
  if (!measured || !model) return;
  const pace = measured.speed;
  const durationMs = Math.max(0, Math.min(30 * 60 * 1000, msg.durationMs | 0));
  const rawSteps = Number(msg.steps);
  const total = rawSteps > 0 && Number.isFinite(rawSteps) ? step + Math.floor(rawSteps) : Number.POSITIVE_INFINITY;
  const deadline = durationMs > 0 ? performance.now() + durationMs : 0;
  post({
    type: "bench",
    ms: measured.ms,
    speed: pace,
    step,
    loss: lastLoss,
    ppl: Math.exp(Math.min(lastLoss, 20)),
    params: model.paramCount,
    vocab: model.vocab,
    chars: model.chars,
  });
  if (data) {
    const score = model.practice(data);
    post({
      type: "score",
      step,
      hit: Math.round(score.pct * 100),
      words: score.words,
      fixed: score.fixed,
    });
    review();
  }
  runBurst(total, pace, deadline);
}

function measure(): { ms: number; speed: number } | null {
  if (!model || !data) return { ms: 0, speed: 1 };
  const times: number[] = [];
  for (let i = 0; i < 4; i++) {
    const t0 = performance.now();
    let loss = 0;
    try {
      loss = model.trainStep(data);
    } catch (error) {
      fail(error instanceof Error ? error.message : "O passo de treino falhou.");
      return null;
    }
    const ms = performance.now() - t0;
    if (!Number.isFinite(loss)) {
      model = null;
      data = null;
      corpus = "";
      fail("O treino divergiu. Reinicie o modelo.");
      return null;
    }
    lastLoss = loss;
    lastMs = ms;
    step += 1;
    noteLoss(loss);
    times.push(ms);
  }
  times.sort((a, b) => a - b);
  const ms = times[1] ?? times[0] ?? 1;
  const speed = Math.max(1, Math.min(64, Math.round(80 / Math.max(ms, 1))));
  return { ms, speed };
}

scope.onmessage = (event: MessageEvent<InMsg>) => {
  const msg = event.data;
  if (msg.type === "stop") {
    running = false;
    queued = null;
    return;
  }
  if (msg.type === "reset") {
    running = false;
    queued = null;
    model = null;
    data = null;
    corpus = "";
    step = 0;
    stride = 1;
    trace = [];
    post({ type: "reset" });
    return;
  }
  if (msg.type === "sample") {
    if (!model) return;
    temperature = msg.temperature;
    promptText = msg.prompt;
    post({ type: "sample", text: model.generate(promptText, 100, temperature), step });
    return;
  }
  if (msg.type === "peek") {
    report(true);
    return;
  }
  if (msg.type === "export") {
    if (!model) {
      post({ type: "error", message: "Ainda não há modelo para salvar." });
      return;
    }
    post({ type: "file", file: model.exportFile(step, step > 0 ? lastLoss : null) });
    return;
  }
  if (msg.type === "import") {
    const full = withLessons(msg.text);
    if (model && corpus !== full) {
      post({ type: "error", message: "O caderno mudou. Abra o arquivo no mesmo texto em que o modelo foi salvo." });
      return;
    }
    if (!ensure(msg.text) || !model) return;
    try {
      model.restore(msg.file);
    } catch (error) {
      fail(error instanceof Error ? error.message : "Não consegui abrir o modelo.");
      return;
    }
    step = msg.file.step;
    lastLoss = msg.file.loss ?? 0;
    post({
      type: "imported",
      step,
      loss: msg.file.loss,
      params: model.paramCount,
      vocab: model.vocab,
      chars: model.chars,
    });
    return;
  }
  if (running) {
    queued = msg;
    running = false;
    return;
  }
  start(msg);
};
