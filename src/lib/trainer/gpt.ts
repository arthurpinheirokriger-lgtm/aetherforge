import type { Lesson } from "./lessons";

export type ModelSpec = {
  dim: number;
  heads: number;
  layers: number;
  context: number;
  microbatch: number;
  lr: number;
};

export const DEFAULT_SPEC: ModelSpec = {
  dim: 32,
  heads: 4,
  layers: 2,
  context: 64,
  microbatch: 1,
  lr: 0.004,
};

const GELU_K = 0.7978845608028654;
const LN_EPS = 1e-5;
const ADAM_B1 = 0.9;
const ADAM_B2 = 0.95;
const ADAM_EPS = 1e-8;
const CLIP = 1;
const DECAY = 0.01;
const TOP_K = 30;
const MAX_VOCAB = 256;

export type ModelFile = {
  folio: 1;
  step: number;
  loss: number | null;
  spec: ModelSpec;
  itos: string[];
  adamT: number;
  weightsB64: string;
};

function packFloats(parts: Float32Array[]): string {
  let bytes = 0;
  for (const part of parts) bytes += part.byteLength;
  const raw = new Uint8Array(bytes);
  let offset = 0;
  for (const part of parts) {
    raw.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), offset);
    offset += part.byteLength;
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < raw.length; i += chunk) {
    bin += String.fromCharCode(...raw.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function unpackFloats(b64: string): Float32Array {
  const bin = atob(b64);
  const raw = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
  return new Float32Array(raw.buffer);
}

function wordSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const re = /\p{L}{2,}/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) spans.push({ start: match.index, end: match.index + match[0].length });
  return spans;
}

export function gelu(x: number): number {
  const u = GELU_K * (x + 0.044715 * x * x * x);
  return 0.5 * x * (1 + Math.tanh(u));
}

export function geluPrime(x: number): number {
  const x2 = x * x;
  const u = GELU_K * (x + 0.044715 * x2 * x);
  const th = Math.tanh(u);
  const sech2 = 1 - th * th;
  return 0.5 * (1 + th) + 0.5 * x * sech2 * GELU_K * (1 + 3 * 0.044715 * x2);
}

class Param {
  w: Float32Array;
  g: Float32Array;
  m: Float32Array;
  v: Float32Array;
  decay: number;

  constructor(n: number, decay: number) {
    this.w = new Float32Array(n);
    this.g = new Float32Array(n);
    this.m = new Float32Array(n);
    this.v = new Float32Array(n);
    this.decay = decay;
  }
}

function randn(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function initNormal(p: Param, std: number) {
  for (let i = 0; i < p.w.length; i++) p.w[i] = randn() * std;
}

function layernorm(
  x: Float32Array,
  g: Float32Array,
  b: Float32Array,
  t: number,
  d: number,
  y: Float32Array,
  mean: Float32Array,
  rstd: Float32Array,
) {
  for (let n = 0; n < t; n++) {
    const base = n * d;
    let m = 0;
    for (let i = 0; i < d; i++) m += x[base + i];
    m /= d;
    let v = 0;
    for (let i = 0; i < d; i++) {
      const diff = x[base + i] - m;
      v += diff * diff;
    }
    const rs = 1 / Math.sqrt(v / d + LN_EPS);
    mean[n] = m;
    rstd[n] = rs;
    for (let i = 0; i < d; i++) {
      y[base + i] = g[i] * (x[base + i] - m) * rs + b[i];
    }
  }
}

function layernormBackward(
  dy: Float32Array,
  x: Float32Array,
  g: Float32Array,
  mean: Float32Array,
  rstd: Float32Array,
  t: number,
  d: number,
  dx: Float32Array,
  dg: Float32Array,
  db: Float32Array,
) {
  const invD = 1 / d;
  for (let n = 0; n < t; n++) {
    const base = n * d;
    const m = mean[n];
    const rs = rstd[n];
    let sumDxhat = 0;
    let sumDxhatXhat = 0;
    for (let i = 0; i < d; i++) {
      const xhat = (x[base + i] - m) * rs;
      const dxhat = dy[base + i] * g[i];
      dg[i] += dy[base + i] * xhat;
      db[i] += dy[base + i];
      sumDxhat += dxhat;
      sumDxhatXhat += dxhat * xhat;
    }
    for (let i = 0; i < d; i++) {
      const xhat = (x[base + i] - m) * rs;
      const dxhat = dy[base + i] * g[i];
      dx[base + i] = (dxhat - sumDxhat * invD - xhat * sumDxhatXhat * invD) * rs;
    }
  }
}

function matmul(
  x: Float32Array,
  w: Float32Array,
  t: number,
  din: number,
  dout: number,
  out: Float32Array,
) {
  out.fill(0);
  for (let n = 0; n < t; n++) {
    const xb = n * din;
    const ob = n * dout;
    for (let i = 0; i < din; i++) {
      const xv = x[xb + i];
      const wb = i * dout;
      for (let j = 0; j < dout; j++) out[ob + j] += xv * w[wb + j];
    }
  }
}

function matmulBackward(
  x: Float32Array,
  w: Float32Array,
  dy: Float32Array,
  t: number,
  din: number,
  dout: number,
  dx: Float32Array,
  dw: Float32Array,
) {
  for (let n = 0; n < t; n++) {
    const xb = n * din;
    const yb = n * dout;
    for (let i = 0; i < din; i++) {
      const xv = x[xb + i];
      const wb = i * dout;
      let acc = 0;
      for (let j = 0; j < dout; j++) {
        const g = dy[yb + j];
        dw[wb + j] += xv * g;
        acc += g * w[wb + j];
      }
      dx[xb + i] += acc;
    }
  }
}

function addBias(out: Float32Array, b: Float32Array, t: number, d: number) {
  for (let n = 0; n < t; n++) {
    const base = n * d;
    for (let j = 0; j < d; j++) out[base + j] += b[j];
  }
}

function biasBackward(dy: Float32Array, t: number, d: number, db: Float32Array) {
  for (let n = 0; n < t; n++) {
    const base = n * d;
    for (let j = 0; j < d; j++) db[j] += dy[base + j];
  }
}

type Layer = {
  ln1g: Param;
  ln1b: Param;
  wq: Param;
  wk: Param;
  wv: Param;
  wo: Param;
  ln2g: Param;
  ln2b: Param;
  w1: Param;
  b1: Param;
  w2: Param;
  b2: Param;
  x0: Float32Array;
  ln1: Float32Array;
  ln1Mean: Float32Array;
  ln1Rstd: Float32Array;
  q: Float32Array;
  k: Float32Array;
  v: Float32Array;
  scores: Float32Array;
  attn: Float32Array;
  concat: Float32Array;
  proj: Float32Array;
  x1: Float32Array;
  ln2: Float32Array;
  ln2Mean: Float32Array;
  ln2Rstd: Float32Array;
  pre: Float32Array;
  hidden: Float32Array;
  mlp: Float32Array;
  dLn: Float32Array;
  dq: Float32Array;
  dk: Float32Array;
  dv: Float32Array;
  dConcat: Float32Array;
  dMlp: Float32Array;
  dHidden: Float32Array;
  dPre: Float32Array;
  dX0: Float32Array;
};

function makeLayer(dim: number, hidden: number, t: number, heads: number): Layer {
  const std = 0.02;
  const layer = {
    ln1g: new Param(dim, 0),
    ln1b: new Param(dim, 0),
    wq: new Param(dim * dim, DECAY),
    wk: new Param(dim * dim, DECAY),
    wv: new Param(dim * dim, DECAY),
    wo: new Param(dim * dim, DECAY),
    ln2g: new Param(dim, 0),
    ln2b: new Param(dim, 0),
    w1: new Param(dim * hidden, DECAY),
    b1: new Param(hidden, 0),
    w2: new Param(hidden * dim, DECAY),
    b2: new Param(dim, 0),
    x0: new Float32Array(t * dim),
    ln1: new Float32Array(t * dim),
    ln1Mean: new Float32Array(t),
    ln1Rstd: new Float32Array(t),
    q: new Float32Array(t * dim),
    k: new Float32Array(t * dim),
    v: new Float32Array(t * dim),
    scores: new Float32Array(heads * t * t),
    attn: new Float32Array(heads * t * t),
    concat: new Float32Array(t * dim),
    proj: new Float32Array(t * dim),
    x1: new Float32Array(t * dim),
    ln2: new Float32Array(t * dim),
    ln2Mean: new Float32Array(t),
    ln2Rstd: new Float32Array(t),
    pre: new Float32Array(t * hidden),
    hidden: new Float32Array(t * hidden),
    mlp: new Float32Array(t * dim),
    dLn: new Float32Array(t * dim),
    dq: new Float32Array(t * dim),
    dk: new Float32Array(t * dim),
    dv: new Float32Array(t * dim),
    dConcat: new Float32Array(t * dim),
    dMlp: new Float32Array(t * dim),
    dHidden: new Float32Array(t * hidden),
    dPre: new Float32Array(t * hidden),
    dX0: new Float32Array(t * dim),
  };
  layer.ln1g.w.fill(1);
  layer.ln2g.w.fill(1);
  initNormal(layer.wq, std);
  initNormal(layer.wk, std);
  initNormal(layer.wv, std);
  initNormal(layer.w1, std);
  return layer;
}

export function prepareCorpus(raw: string): { text: string; replaced: number } {
  const text = raw.replace(/\u0000/g, "");
  const freq = new Map<string, number>();
  for (const ch of text) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  if (freq.size <= MAX_VOCAB) return { text, replaced: 0 };
  const ranked = [...freq.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const drop = new Set<string>();
  let size = freq.size;
  for (const [ch] of ranked) {
    if (size <= MAX_VOCAB) break;
    if (ch === " ") continue;
    drop.add(ch);
    size--;
  }
  let replaced = 0;
  let out = "";
  for (const ch of text) {
    if (drop.has(ch)) {
      out += "□";
      replaced++;
    } else out += ch;
  }
  return { text: out, replaced };
}

export function buildAlphabet(text: string): string[] {
  const set = new Set<string>();
  for (const ch of text) set.add(ch);
  return [...set].sort();
}

export class TinyGpt {
  readonly spec: ModelSpec;
  readonly itos: string[];
  readonly stoi: Map<string, number>;
  readonly text: string;
  readonly vocab: number;
  readonly paramCount: number;
  readonly chars: number;

  private E: Param;
  private pos: Param;
  private lng: Param;
  private lnb: Param;
  private layers: Layer[];
  private params: Param[];
  private stream: Float32Array;
  private h: Float32Array;
  private hMean: Float32Array;
  private hRstd: Float32Array;
  private logits: Float32Array;
  private dLogits: Float32Array;
  private dH: Float32Array;
  private dStream: Float32Array;
  private adamT = 0;

  private constructor(text: string, itos: string[], spec: ModelSpec) {
    if (spec.dim % spec.heads !== 0) throw new Error("dim deve ser divisível pelo número de cabeças");
    this.spec = spec;
    this.text = text;
    this.itos = itos;
    this.vocab = itos.length;
    this.chars = text.length;
    this.stoi = new Map(itos.map((ch, i) => [ch, i]));
    const { dim, context, layers, heads } = spec;
    const hidden = dim * 4;
    const t = context;
    this.E = new Param(this.vocab * dim, DECAY);
    this.pos = new Param(context * dim, 0);
    this.lng = new Param(dim, 0);
    this.lnb = new Param(dim, 0);
    initNormal(this.E, 0.02);
    initNormal(this.pos, 0.02);
    this.lng.w.fill(1);
    const outStd = 0.02 / Math.sqrt(2 * layers);
    this.layers = [];
    for (let i = 0; i < layers; i++) {
      const layer = makeLayer(dim, hidden, t, heads);
      initNormal(layer.wo, outStd);
      initNormal(layer.w2, outStd);
      this.layers.push(layer);
    }
    this.params = [this.E, this.pos, this.lng, this.lnb];
    for (const layer of this.layers) {
      this.params.push(
        layer.ln1g,
        layer.ln1b,
        layer.wq,
        layer.wk,
        layer.wv,
        layer.wo,
        layer.ln2g,
        layer.ln2b,
        layer.w1,
        layer.b1,
        layer.w2,
        layer.b2,
      );
    }
    let count = 0;
    for (const p of this.params) count += p.w.length;
    this.paramCount = count;
    this.stream = new Float32Array(t * dim);
    this.h = new Float32Array(t * dim);
    this.hMean = new Float32Array(t);
    this.hRstd = new Float32Array(t);
    this.logits = new Float32Array(t * this.vocab);
    this.dLogits = new Float32Array(t * this.vocab);
    this.dH = new Float32Array(t * dim);
    this.dStream = new Float32Array(t * dim);
  }

  static fromText(raw: string, spec: ModelSpec = DEFAULT_SPEC): TinyGpt {
    const { text } = prepareCorpus(raw);
    if (text.length < spec.context + 2) {
      throw new Error("Texto curto demais para o contexto do modelo.");
    }
    return new TinyGpt(text, buildAlphabet(text), spec);
  }

  setLr(lr: number) {
    this.spec.lr = lr;
  }

  exportFile(step: number, loss: number | null): ModelFile {
    const parts: Float32Array[] = [];
    for (const p of this.params) parts.push(p.w, p.m, p.v);
    return {
      folio: 1,
      step,
      loss,
      spec: { ...this.spec },
      itos: [...this.itos],
      adamT: this.adamT,
      weightsB64: packFloats(parts),
    };
  }

  restore(file: ModelFile) {
    if (file.folio !== 1) throw new Error("Arquivo de modelo desconhecido.");
    if (file.itos.length !== this.itos.length || file.itos.some((ch, i) => ch !== this.itos[i])) {
      throw new Error("O alfabeto do arquivo não é o deste caderno.");
    }
    const { dim, layers, context, heads } = this.spec;
    if (file.spec.dim !== dim || file.spec.layers !== layers || file.spec.context !== context || file.spec.heads !== heads) {
      throw new Error("A forma do arquivo não é a deste modelo.");
    }
    const floats = unpackFloats(file.weightsB64);
    const need = this.params.reduce((sum, p) => sum + p.w.length * 3, 0);
    if (floats.length !== need) throw new Error("Arquivo de modelo incompleto.");
    let offset = 0;
    for (const p of this.params) {
      p.w.set(floats.subarray(offset, offset + p.w.length));
      offset += p.w.length;
      p.m.set(floats.subarray(offset, offset + p.m.length));
      offset += p.m.length;
      p.v.set(floats.subarray(offset, offset + p.v.length));
      offset += p.v.length;
    }
    this.adamT = file.adamT;
    this.spec.lr = file.spec.lr;
    this.spec.microbatch = file.spec.microbatch;
  }

  encode(text: string): Int32Array {
    const out = new Int32Array(text.length);
    const unk = this.stoi.get("□") ?? 0;
    for (let i = 0; i < text.length; i++) out[i] = this.stoi.get(text[i]) ?? unk;
    return out;
  }

  trainStep(data: Int32Array): number {
    const { context, microbatch } = this.spec;
    if (data.length < context + 1) throw new Error("Corpus menor que o contexto.");
    const starts: number[] = [];
    for (let b = 0; b < microbatch; b++) starts.push(Math.floor(Math.random() * (data.length - context)));
    return this.learn(data, starts);
  }

  /** Windows aligned with generate: each letter is predicted from the 64 chars before it. */
  private drillStarts(prefix: string, answer: string): { starts: number[]; data: Int32Array } {
    const packed = prefix + answer;
    const data = this.encode(packed);
    const context = this.spec.context;
    if (prefix.length < context || data.length < context + 1) throw new Error("Corpus menor que o contexto.");
    const starts: number[] = [];
    for (let k = 0; k < answer.length; k++) {
      const start = prefix.length + k - context;
      if (start >= 0) starts.push(start);
    }
    if (starts.length === 0) throw new Error("Corpus menor que o contexto.");
    return { starts, data };
  }

  /** Learn only the characters of `answer`, which starts right after `prefix`. */
  drillAnswer(prefix: string, answer: string, rounds: number): number {
    const { starts, data } = this.drillStarts(prefix, answer);
    const predictFrom = this.spec.context - 1;
    let loss = 0;
    const turns = Math.max(1, rounds);
    for (let round = 0; round < turns; round++) loss = this.learn(data, starts, predictFrom);
    return loss;
  }

  /** Same drill, but yields between passes so clicks still land. */
  async drillAnswerLive(
    prefix: string,
    answer: string,
    rounds: number,
    alive: () => boolean,
  ): Promise<{ loss: number; steps: number }> {
    const { starts, data } = this.drillStarts(prefix, answer);
    const predictFrom = this.spec.context - 1;
    let loss = 0;
    let seen = 0;
    const turns = Math.max(1, rounds);
    for (let round = 0; round < turns; round++) {
      if (!alive()) return { loss, steps: seen };
      loss = this.learn(data, starts, predictFrom);
      seen += 1;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { loss, steps: seen };
  }

  /** Extra steps on a missed word. Stops early if the word is now right. Capped. */
  practice(data: Int32Array): { words: number; hits: number; pct: number; fixed: number } {
    const spans = wordSpans(this.text);
    const usable = spans.filter((span) => span.start > 0 && span.end < data.length);
    if (usable.length === 0) return { words: 0, hits: 0, pct: 0, fixed: 0 };
    const n = Math.min(8, usable.length);
    const picked: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < n; i++) picked.push(usable[Math.floor((i * usable.length) / n)]);
    let hits = 0;
    const missed: Array<{ start: number; end: number }> = [];
    for (const span of picked) {
      if (this.wordOk(span.start, span.end)) hits += 1;
      else missed.push(span);
    }
    let fixed = 0;
    for (const span of missed.slice(0, 2)) {
      const at = Math.max(0, Math.min(span.start - 1, data.length - this.spec.context - 1));
      let ok = false;
      for (let tryN = 0; tryN < 2; tryN++) {
        this.learn(data, [at]);
        if (this.wordOk(span.start, span.end)) {
          ok = true;
          break;
        }
      }
      if (ok) fixed += 1;
    }
    const pct = n === 0 ? 0 : (hits + fixed) / n;
    return { words: n, hits: hits + fixed, pct, fixed };
  }

  /** One extra step on each lesson the model still misses. Then recheck the fact. */
  drill(data: Int32Array, lessons: Lesson[]): { remembered: number; lines: Array<{ fact: string; ok: boolean }> } {
    const lines: Array<{ fact: string; ok: boolean }> = [];
    for (const lesson of lessons) {
      const at = this.text.indexOf(lesson.fact);
      const from = at + lesson.cue.length;
      const to = at + lesson.fact.length;
      if (at < 0 || from >= to) {
        lines.push({ fact: lesson.fact, ok: false });
        continue;
      }
      let ok = this.wordOk(from, to);
      if (!ok && data.length > this.spec.context + 1) {
        const start = Math.max(0, Math.min(at, data.length - this.spec.context - 1));
        this.learn(data, [start]);
        ok = this.wordOk(from, to);
      }
      lines.push({ fact: lesson.fact, ok });
    }
    return { remembered: lines.filter((line) => line.ok).length, lines };
  }

  private wordOk(start: number, end: number): boolean {
    const ctx = this.spec.context;
    const from = Math.max(0, end - ctx);
    if (end - from < 2 || start >= end) return false;
    const ids: number[] = [];
    for (let c = from; c < end; c++) ids.push(this.stoi.get(this.text[c]) ?? 0);
    this.forward(ids, ids.length);
    const vocab = this.vocab;
    for (let i = Math.max(start, from + 1); i < end; i++) {
      const row = (i - from - 1) * vocab;
      let best = 0;
      for (let v = 1; v < vocab; v++) if (this.logits[row + v] > this.logits[row + best]) best = v;
      if (best !== (this.stoi.get(this.text[i]) ?? -1)) return false;
    }
    return true;
  }

  private learn(data: Int32Array, starts: number[], predictFrom = 0): number {
    const { context } = this.spec;
    for (const p of this.params) p.g.fill(0);
    let loss = 0;
    for (const start of starts) {
      const tokens = data.subarray(start, start + context);
      const targets = data.subarray(start + 1, start + 1 + context);
      loss += this.forwardBackward(tokens, targets, predictFrom);
    }
    loss /= starts.length;
    const inv = 1 / starts.length;
    let normSq = 0;
    for (const p of this.params) {
      const g = p.g;
      for (let i = 0; i < g.length; i++) {
        g[i] *= inv;
        normSq += g[i] * g[i];
      }
    }
    const norm = Math.sqrt(normSq);
    const scale = norm > CLIP ? CLIP / norm : 1;
    this.adamT += 1;
    const b1c = 1 - ADAM_B1 ** this.adamT;
    const b2c = 1 - ADAM_B2 ** this.adamT;
    const lr = this.spec.lr;
    for (const p of this.params) {
      const { w, g, m, v, decay } = p;
      for (let i = 0; i < w.length; i++) {
        const gi = g[i] * scale;
        m[i] = ADAM_B1 * m[i] + (1 - ADAM_B1) * gi;
        v[i] = ADAM_B2 * v[i] + (1 - ADAM_B2) * gi * gi;
        const mh = m[i] / b1c;
        const vh = v[i] / b2c;
        w[i] -= lr * (mh / (Math.sqrt(vh) + ADAM_EPS) + decay * w[i]);
      }
    }
    return loss;
  }

  generate(prompt: string, n: number, temperature: number): string {
    const { context } = this.spec;
    let seed = prompt;
    if (!seed) {
      const start = Math.floor(Math.random() * Math.max(1, this.text.length - 12));
      seed = this.text.slice(start, start + 12);
    }
    const ids: number[] = [];
    const unk = this.stoi.get("□") ?? 0;
    for (const ch of seed) ids.push(this.stoi.get(ch) ?? unk);
    if (ids.length === 0) ids.push(0);
    let extra = "";
    for (let s = 0; s < n; s++) {
      const window = ids.slice(-context);
      const next = this.sampleNext(window, temperature);
      ids.push(next);
      extra += this.itos[next] ?? "";
    }
    return seed + extra;
  }

  private sampleNext(window: number[], temperature: number): number {
    const t = window.length;
    const vocab = this.vocab;
    this.forward(window, t);
    const last = (t - 1) * vocab;
    const row = this.logits.subarray(last, last + vocab);
    if (temperature < 0.05) {
      let best = 0;
      for (let i = 1; i < vocab; i++) if (row[i] > row[best]) best = i;
      return best;
    }
    const idx = new Array<number>(vocab);
    for (let i = 0; i < vocab; i++) idx[i] = i;
    idx.sort((a, b) => row[b] - row[a]);
    const k = Math.min(TOP_K, vocab);
    const limit = row[idx[k - 1]];
    let max = -Infinity;
    for (let i = 0; i < k; i++) {
      const value = row[idx[i]];
      if (value > max) max = value;
    }
    const temp = Math.max(temperature, 0.05);
    let sum = 0;
    const probs = new Float32Array(vocab);
    for (let i = 0; i < vocab; i++) {
      if (row[i] < limit && i !== idx[0]) continue;
      const e = Math.exp((row[i] - max) / temp);
      probs[i] = e;
      sum += e;
    }
    let r = Math.random() * sum;
    for (let i = 0; i < vocab; i++) {
      r -= probs[i];
      if (r <= 0) return i;
    }
    return idx[0];
  }

  private forward(tokens: ArrayLike<number>, t: number) {
    const { dim, heads } = this.spec;
    const dh = dim / heads;
    const scale = 1 / Math.sqrt(dh);
    const x = this.stream;
    for (let n = 0; n < t; n++) {
      const id = tokens[n];
      const eb = id * dim;
      const xb = n * dim;
      const pb = n * dim;
      for (let i = 0; i < dim; i++) x[xb + i] = this.E.w[eb + i] + this.pos.w[pb + i];
    }
    for (const layer of this.layers) {
      layer.x0.set(x.subarray(0, t * dim));
      layernorm(layer.x0, layer.ln1g.w, layer.ln1b.w, t, dim, layer.ln1, layer.ln1Mean, layer.ln1Rstd);
      matmul(layer.ln1, layer.wq.w, t, dim, dim, layer.q);
      matmul(layer.ln1, layer.wk.w, t, dim, dim, layer.k);
      matmul(layer.ln1, layer.wv.w, t, dim, dim, layer.v);
      for (let h = 0; h < heads; h++) {
        const hoff = h * dh;
        const sbase = h * t * t;
        for (let n = 0; n < t; n++) {
          let max = -1e30;
          for (let s = 0; s <= n; s++) {
            let dot = 0;
            const qb = n * dim + hoff;
            const kb = s * dim + hoff;
            for (let i = 0; i < dh; i++) dot += layer.q[qb + i] * layer.k[kb + i];
            const sc = dot * scale;
            layer.scores[sbase + n * t + s] = sc;
            if (sc > max) max = sc;
          }
          let sum = 0;
          for (let s = 0; s <= n; s++) {
            const e = Math.exp(layer.scores[sbase + n * t + s] - max);
            layer.attn[sbase + n * t + s] = e;
            sum += e;
          }
          const inv = sum === 0 ? 0 : 1 / sum;
          for (let s = 0; s <= n; s++) layer.attn[sbase + n * t + s] *= inv;
          for (let s = n + 1; s < t; s++) layer.attn[sbase + n * t + s] = 0;
          const ob = n * dim + hoff;
          for (let i = 0; i < dh; i++) {
            let acc = 0;
            for (let s = 0; s <= n; s++) acc += layer.attn[sbase + n * t + s] * layer.v[s * dim + hoff + i];
            layer.concat[ob + i] = acc;
          }
        }
      }
      matmul(layer.concat, layer.wo.w, t, dim, dim, layer.proj);
      for (let i = 0; i < t * dim; i++) layer.x1[i] = layer.x0[i] + layer.proj[i];
      layernorm(layer.x1, layer.ln2g.w, layer.ln2b.w, t, dim, layer.ln2, layer.ln2Mean, layer.ln2Rstd);
      matmul(layer.ln2, layer.w1.w, t, dim, dim * 4, layer.pre);
      addBias(layer.pre, layer.b1.w, t, dim * 4);
      for (let i = 0; i < t * dim * 4; i++) layer.hidden[i] = gelu(layer.pre[i]);
      matmul(layer.hidden, layer.w2.w, t, dim * 4, dim, layer.mlp);
      addBias(layer.mlp, layer.b2.w, t, dim);
      for (let i = 0; i < t * dim; i++) x[i] = layer.x1[i] + layer.mlp[i];
    }
    layernorm(x, this.lng.w, this.lnb.w, t, dim, this.h, this.hMean, this.hRstd);
    const V = this.vocab;
    const logits = this.logits;
    for (let n = 0; n < t; n++) {
      const hb = n * dim;
      const lb = n * V;
      for (let v = 0; v < V; v++) {
        const eb = v * dim;
        let dot = 0;
        const ew = this.E.w;
        for (let i = 0; i < dim; i++) dot += this.h[hb + i] * ew[eb + i];
        logits[lb + v] = dot;
      }
    }
  }

  private forwardBackward(tokens: ArrayLike<number>, targets: ArrayLike<number>, predictFrom = 0): number {
    const t = this.spec.context;
    const { dim } = this.spec;
    const V = this.vocab;
    const from = Math.max(0, Math.min(predictFrom, t - 1));
    const count = t - from;
    this.forward(tokens, t);
    const logits = this.logits;
    const dLogits = this.dLogits;
    dLogits.fill(0);
    let loss = 0;
    for (let n = from; n < t; n++) {
      const lb = n * V;
      let max = -Infinity;
      for (let v = 0; v < V; v++) if (logits[lb + v] > max) max = logits[lb + v];
      let sum = 0;
      for (let v = 0; v < V; v++) {
        const e = Math.exp(logits[lb + v] - max);
        dLogits[lb + v] = e;
        sum += e;
      }
      const inv = 1 / sum;
      const target = targets[n];
      const pStar = dLogits[lb + target] * inv;
      loss += -Math.log(Math.max(pStar, 1e-8));
      const invT = 1 / count;
      for (let v = 0; v < V; v++) {
        const p = dLogits[lb + v] * inv;
        dLogits[lb + v] = (p - (v === target ? 1 : 0)) * invT;
      }
    }
    loss /= count;

    const dH = this.dH;
    dH.fill(0);
    const ew = this.E.w;
    const eg = this.E.g;
    for (let n = 0; n < t; n++) {
      const hb = n * dim;
      const lb = n * V;
      for (let v = 0; v < V; v++) {
        const g = dLogits[lb + v];
        const eb = v * dim;
        for (let i = 0; i < dim; i++) {
          dH[hb + i] += g * ew[eb + i];
          eg[eb + i] += g * this.h[hb + i];
        }
      }
    }

    const dx = this.dStream;
    layernormBackward(dH, this.stream, this.lng.w, this.hMean, this.hRstd, t, dim, dx, this.lng.g, this.lnb.g);

    for (let li = this.layers.length - 1; li >= 0; li--) {
      const layer = this.layers[li];
      const hidden = dim * 4;
      layer.dMlp.set(dx);
      layer.dHidden.fill(0);
      matmulBackward(layer.hidden, layer.w2.w, layer.dMlp, t, hidden, dim, layer.dHidden, layer.w2.g);
      biasBackward(layer.dMlp, t, dim, layer.b2.g);
      for (let i = 0; i < t * hidden; i++) layer.dPre[i] = layer.dHidden[i] * geluPrime(layer.pre[i]);
      layer.dLn.fill(0);
      matmulBackward(layer.ln2, layer.w1.w, layer.dPre, t, dim, hidden, layer.dLn, layer.w1.g);
      biasBackward(layer.dPre, t, hidden, layer.b1.g);
      const dX1 = layer.dX0;
      layernormBackward(layer.dLn, layer.x1, layer.ln2g.w, layer.ln2Mean, layer.ln2Rstd, t, dim, dX1, layer.ln2g.g, layer.ln2b.g);
      for (let i = 0; i < t * dim; i++) dX1[i] += layer.dMlp[i];

      layer.dConcat.fill(0);
      matmulBackward(layer.concat, layer.wo.w, dX1, t, dim, dim, layer.dConcat, layer.wo.g);

      const heads = this.spec.heads;
      const dh = dim / heads;
      const scale = 1 / Math.sqrt(dh);
      layer.dq.fill(0);
      layer.dk.fill(0);
      layer.dv.fill(0);
      for (let h = 0; h < heads; h++) {
        const hoff = h * dh;
        const sbase = h * t * t;
        const dScore = layer.scores;
        for (let n = 0; n < t; n++) {
          for (let s = 0; s <= n; s++) {
            let dAttn = 0;
            const a = layer.attn[sbase + n * t + s];
            for (let i = 0; i < dh; i++) {
              dAttn += layer.dConcat[n * dim + hoff + i] * layer.v[s * dim + hoff + i];
              layer.dv[s * dim + hoff + i] += a * layer.dConcat[n * dim + hoff + i];
            }
            dScore[n * t + s] = dAttn;
          }
        }
        for (let n = 0; n < t; n++) {
          let dot = 0;
          for (let s = 0; s <= n; s++) dot += dScore[n * t + s] * layer.attn[sbase + n * t + s];
          for (let s = 0; s <= n; s++) {
            const a = layer.attn[sbase + n * t + s];
            const ds = a * (dScore[n * t + s] - dot) * scale;
            for (let i = 0; i < dh; i++) {
              layer.dq[n * dim + hoff + i] += ds * layer.k[s * dim + hoff + i];
              layer.dk[s * dim + hoff + i] += ds * layer.q[n * dim + hoff + i];
            }
          }
        }
      }
      layer.dLn.fill(0);
      matmulBackward(layer.ln1, layer.wq.w, layer.dq, t, dim, dim, layer.dLn, layer.wq.g);
      matmulBackward(layer.ln1, layer.wk.w, layer.dk, t, dim, dim, layer.dLn, layer.wk.g);
      matmulBackward(layer.ln1, layer.wv.w, layer.dv, t, dim, dim, layer.dLn, layer.wv.g);
      layernormBackward(
        layer.dLn,
        layer.x0,
        layer.ln1g.w,
        layer.ln1Mean,
        layer.ln1Rstd,
        t,
        dim,
        dx,
        layer.ln1g.g,
        layer.ln1b.g,
      );
      for (let i = 0; i < t * dim; i++) dx[i] += dX1[i];
    }

    const pg = this.pos.g;
    for (let n = 0; n < t; n++) {
      const id = tokens[n];
      const eb = id * dim;
      const xb = n * dim;
      for (let i = 0; i < dim; i++) {
        eg[eb + i] += dx[xb + i];
        pg[xb + i] += dx[xb + i];
      }
    }
    return loss;
  }
}
