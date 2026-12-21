import assert from "node:assert/strict";
import { acceptChange, acceptSplit, apply, emptyPolicy, examBank, grade, improve, makeItem, SKILL_ORDER } from "./engine.ts";

const bank = examBank();
assert.equal(apply(null, null), "não sei");
assert.equal(apply(["soma"], "Soma de 8 e 5?"), "A soma de 8 e 5 é 13.");
assert.equal(apply(["visao"], "Viu: 1 círculos?"), "A figura mostra 1 círculo.");
assert.equal(apply(["leitura"], "Última palavra: luz baixa no cais"), "A última palavra é cais.");
assert.equal(grade(null, null).score, 0);

const heard = makeItem("audio", 0, true);
assert.equal(heard.media?.kind, "audio");
assert.equal(apply([], heard.prompt), "não sei");
assert.equal(apply(["soma"], heard.prompt), "não sei");
assert.equal(apply(["audio"], heard.prompt), heard.answer);

const seen = makeItem("visao", 2, false);
assert.equal(seen.media?.kind, "visao");
assert.equal(apply(["visao"], seen.prompt), seen.answer);
assert.notEqual(apply(["leitura"], seen.prompt), seen.answer);

let policy = emptyPolicy();
let items = bank;
const learned = new Set<string>();
for (let step = 0; step < SKILL_ORDER.length; step++) {
  const result = improve(policy, items);
  assert.equal(result.accepted, true, result.note);
  assert.ok(result.after > result.before);
  assert.ok(result.retainedAfter + 1e-9 >= result.retainedBefore);
  assert.ok(result.novelAfter + 1e-9 >= result.novelBefore);
  policy = result.policy;
  items = [...items, ...result.added];
  assert.ok(!learned.has(result.skill ?? ""));
  learned.add(result.skill ?? "");
}

assert.equal(policy.skills.length, SKILL_ORDER.length);
assert.equal(grade(policy.skills, items).score, 1);
const done = improve(policy, items);
assert.equal(done.accepted, false);
assert.equal(done.skill, null);
assert.equal(acceptChange(0.5, 0.5), false);
assert.equal(acceptChange(0.4, 0.5), true);

assert.equal(
  acceptSplit({
    retainedBefore: 0.8,
    retainedAfter: 0.7,
    novelBefore: 0,
    novelAfter: 1,
    overallBefore: 0.5,
    overallAfter: 0.9,
  }),
  false,
);
assert.equal(
  acceptSplit({
    retainedBefore: 0.5,
    retainedAfter: 0.5,
    novelBefore: 0,
    novelAfter: 1,
    overallBefore: 0.4,
    overallAfter: 0.7,
  }),
  true,
);
assert.equal(
  acceptSplit({
    retainedBefore: 0.5,
    retainedAfter: 0.5,
    novelBefore: 0,
    novelAfter: 0,
    overallBefore: 0.5,
    overallAfter: 0.5,
  }),
  false,
);
