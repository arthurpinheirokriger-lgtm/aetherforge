import assert from "node:assert/strict";
import { TinyGpt } from "../trainer/gpt.ts";
import { emptyPolicy, examBank, improve } from "./engine.ts";
import { curriculum, trainMore, trainerSeed } from "./checkpoint.ts";

const seed = trainerSeed();
assert.ok(seed.length > 80);

let policy = emptyPolicy();
let items = examBank();
const first = improve(policy, items);
assert.equal(first.accepted, true);
policy = first.policy;
items = [...items, ...first.added];

const started = Date.now();
const trained = trainMore(null, curriculum(policy, items), 0, 4);
const ms = Date.now() - started;
assert.ok(Number.isFinite(trained.loss));
assert.equal(trained.file.folio, 1);
assert.equal(trained.file.step, 4);
assert.ok(trained.file.weightsB64.length > 100);
assert.ok(trained.model.paramCount > 1000);

const again = trainMore(trained.model, curriculum(policy, items), trained.file.step, 4);
assert.equal(again.file.step, 8);
assert.ok(ms < 5000, `treino lento: ${ms}ms`);

const restored = TinyGpt.fromText(trainerSeed());
restored.restore(again.file);
const continued = trainMore(restored, curriculum(policy, items), again.file.step, 4);
assert.equal(continued.file.step, 12);
assert.ok(Number.isFinite(continued.loss));
