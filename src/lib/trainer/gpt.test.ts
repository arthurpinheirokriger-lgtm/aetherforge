import assert from "node:assert/strict";
import { gelu, geluPrime, TinyGpt } from "./gpt.ts";

const x = 0.7;
const eps = 1e-3;
const fd = (gelu(x + eps) - gelu(x - eps)) / (2 * eps);
assert.ok(Math.abs(fd - geluPrime(x)) < 1e-3, `gelu prime ${fd} vs ${geluPrime(x)}`);

const raw = "abracadabra ".repeat(80);
const model = TinyGpt.fromText(raw, {
  dim: 32,
  heads: 4,
  layers: 2,
  context: 16,
  microbatch: 4,
  lr: 0.01,
});
const data = model.encode(model.text);
let first = 0;
let last = 0;
const t0 = Date.now();
for (let i = 0; i < 40; i++) {
  last = model.trainStep(data);
  if (i === 0) first = last;
  assert.ok(Number.isFinite(last), `loss not finite at ${i}: ${last}`);
}
const ms = Date.now() - t0;
const sample = model.generate("abra", 24, 0.1);
console.log(JSON.stringify({ first, last, ms, sample, params: model.paramCount, vocab: model.vocab }));
assert.ok(last < first * 0.75, `loss did not drop enough ${first} -> ${last}`);
assert.equal(sample.startsWith("abra"), true);
assert.equal(sample.length, "abra".length + 24);
