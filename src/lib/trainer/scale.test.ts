import assert from "node:assert/strict";
import { TinyGpt } from "./gpt.ts";
import { EN_WIKI_CHARS, M5_PLAN, M5_PRO, TARGET_CHARS, countParams, memoryBytes, wikiShare } from "./scale.ts";

const text = "abc ".repeat(40);
const model = TinyGpt.fromText(text);
assert.equal(
  countParams({ dim: 32, layers: 2, context: 32, vocab: model.vocab }),
  model.paramCount,
);

const budget = M5_PRO.ramBytes - M5_PRO.reserveBytes;
assert.ok(M5_PLAN.bytes <= budget);
assert.ok(M5_PLAN.bytes >= budget * 0.75);
assert.equal(memoryBytes(M5_PLAN, M5_PLAN.params), M5_PLAN.bytes);
assert.ok(TARGET_CHARS < EN_WIKI_CHARS);
assert.ok(wikiShare() > 0.02 && wikiShare() < 0.05);

const file = model.exportFile(3, 1.5);
const other = TinyGpt.fromText(text);
other.restore(file);
const again = other.exportFile(3, 1.5);
assert.equal(again.weightsB64, file.weightsB64);
assert.throws(() => TinyGpt.fromText("xyz ".repeat(40)).restore(file));

console.log(
  JSON.stringify({
    params: M5_PLAN.params,
    gib: M5_PLAN.bytes / 1024 ** 3,
    dim: M5_PLAN.dim,
    layers: M5_PLAN.layers,
    context: M5_PLAN.context,
    batch: M5_PLAN.batch,
    steps: M5_PLAN.stepsPerPass,
    share: wikiShare(),
  }),
);
