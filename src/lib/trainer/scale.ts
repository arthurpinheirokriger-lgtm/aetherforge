/** English Wikipedia, 20 Dec 2026: "over 5.33 billion words". */
export const EN_WIKI_WORDS = 5.33e9;
/** Wikipedia's own rule of thumb on the size page: five letters plus a space. */
export const CHARS_PER_WORD = 6;
export const EN_WIKI_CHARS = EN_WIKI_WORDS * CHARS_PER_WORD;
export const TARGET_CHARS = 1_000_000_000;
/** Rough BPE yield used only to count steps over the 1e9-character slice. */
export const CHARS_PER_TOKEN = 4;

export const M5_PRO = {
  name: "Apple M5 Pro",
  ramBytes: 24 * 1024 ** 3,
  bandwidthGBps: 307,
  reserveBytes: 6 * 1024 ** 3,
};

export type BigSpec = {
  dim: number;
  heads: number;
  layers: number;
  context: number;
  batch: number;
  vocab: number;
};

export type BigPlan = BigSpec & {
  params: number;
  bytes: number;
  budgetBytes: number;
  tokens: number;
  stepsPerPass: number;
};

export function countParams(spec: Pick<BigSpec, "dim" | "layers" | "context" | "vocab">): number {
  const { dim, layers, context, vocab } = spec;
  const embed = vocab * dim + context * dim + 2 * dim;
  const perLayer = 12 * dim * dim + 9 * dim;
  return embed + layers * perLayer;
}

/** fp32 weight, grad, Adam m and Adam v, plus a resident batch of attention tables. */
export function memoryBytes(spec: BigSpec, params = countParams(spec)): number {
  const { dim, heads, layers, context, batch, vocab } = spec;
  const state = params * 16;
  const perLayer = 32 * context * dim + 2 * heads * context * context;
  const acts = batch * layers * perLayer * 4;
  const logits = batch * context * vocab * 8;
  return state + acts + logits;
}

export function fitM5(): BigPlan {
  const budgetBytes = M5_PRO.ramBytes - M5_PRO.reserveBytes;
  let best: BigPlan | null = null;
  const vocab = 32768;
  for (const dim of [768, 1024, 1280, 1536]) {
    const heads = 16;
    if (dim % heads !== 0) continue;
    for (const layers of [8, 12, 16, 24, 32]) {
      for (const context of [256, 512, 1024]) {
        for (const batch of [1, 2, 4, 8, 12, 16, 24, 32]) {
          const spec = { dim, heads, layers, context, batch, vocab };
          const params = countParams(spec);
          const bytes = memoryBytes(spec, params);
          if (bytes > budgetBytes) continue;
          if (!best || bytes > best.bytes) {
            const tokens = Math.floor(TARGET_CHARS / CHARS_PER_TOKEN);
            best = {
              ...spec,
              params,
              bytes,
              budgetBytes,
              tokens,
              stepsPerPass: Math.ceil(tokens / (batch * context)),
            };
          }
        }
      }
    }
  }
  if (!best) throw new Error("Nenhuma forma cabe na M5 Pro.");
  return best;
}

export const M5_PLAN = fitM5();

export function wikiShare(): number {
  return TARGET_CHARS / EN_WIKI_CHARS;
}
