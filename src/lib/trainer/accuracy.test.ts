import assert from "node:assert/strict";
import { TinyGpt } from "./gpt.ts";

const text = "gato ".repeat(80);
const model = TinyGpt.fromText(text);
const data = model.encode(model.text);
const before = model.practice(data);
for (let i = 0; i < 30; i++) model.trainStep(data);
const after = model.practice(data);
assert.ok(after.pct > before.pct, `acerto nao subiu: ${before.pct} -> ${after.pct}`);
assert.ok(after.pct >= 0.5, `acerto baixo demais: ${after.pct}`);
console.log(JSON.stringify({ before: before.pct, after: after.pct, fixed: after.fixed, words: after.words }));
