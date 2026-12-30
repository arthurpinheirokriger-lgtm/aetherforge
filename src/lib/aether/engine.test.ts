import assert from "node:assert/strict";
import { acceptChange, acceptSplit, apply, AUTHORED_CAP, emptyPolicy, examBank, grade, improve, LESSON_ORDER, makeItem, seriousPaper } from "./engine.ts";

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
for (const skill of LESSON_ORDER) {
  const result = improve(policy, items);
  assert.equal(result.accepted, true, result.note);
  assert.equal(result.skill, skill, result.note);
  assert.equal(result.added[0]?.holdout, false);
  assert.equal(result.added[1]?.holdout, true);
  assert.ok(result.after > result.before);
  assert.ok(result.retainedAfter + 1e-9 >= result.retainedBefore);
  assert.ok(result.novelAfter + 1e-9 >= result.novelBefore);
  policy = result.policy;
  items = [...items, ...result.added];
}

assert.equal(policy.skills.length, LESSON_ORDER.length);
assert.equal(grade(policy.skills, items).score, 1);
assert.equal(policy.skills[2], "historia");
assert.equal(policy.skills[3], "maior");
assert.equal(apply(["historia"], "Trecho: Lina foi no cais. Lina achou uma concha. Quem?"), "A história fala de Lina.");
assert.equal(apply(["historia"], "Trecho: Lina foi no cais. Lina achou uma concha. Onde?"), "A história acontece no cais.");
assert.equal(
  apply(["historia"], "Trecho: Lina foi no cais. Lina achou uma concha. Escreva o que houve."),
  "Lina achou uma concha no cais.",
);
assert.equal(apply(["soma"], "Trecho: Lina foi no cais. Lina achou uma concha. Quem?"), "não sei");
const paper = seriousPaper(["soma", "historia"], new Set(["Soma de 3 e 1?"]));
assert.equal(paper.length, 2);
assert.deepEqual(
  paper.map((item) => item.skill),
  ["soma", "historia"],
);
for (const item of paper) {
  assert.equal(item.holdout, true);
  assert.equal(apply(["soma", "historia"], item.prompt), item.answer);
  assert.equal(paper.filter((other) => other.prompt === item.prompt).length, 1);
}
assert.equal(seriousPaper([], new Set()).length, 0);
assert.equal(seriousPaper(["soma"], new Set(paper.map((item) => item.prompt))).every((item) => item.skill === "soma"), true);
assert.equal(apply(["soma3"], "Soma de 2, 3 e 4?"), "A soma de 2, 3 e 4 é 9.");
assert.equal(apply(["dobro"], "O dobro de 21?"), "O dobro de 21 é 42.");
assert.equal(apply(["faltam"], "Quanto falta de 8 para 20?"), "De 8 para 20 faltam 12.");
assert.equal(apply(["maior"], "Qual é maior, 4 ou 9?"), "O maior é 9.");
assert.equal(apply(["depois"], "O que vem depois de 7?"), "Depois de 7 vem 8.");
assert.equal(apply(["diagrama"], "Diagrama: 2 + 5?"), "O diagrama soma 2 e 5 e dá 7.");
assert.equal(apply(["soma"], "O dobro de 21?"), "não sei");
const fromBank = improve(
  { version: 11, skills: [...LESSON_ORDER], prompt: "Explique." },
  bank,
  "",
);
assert.equal(fromBank.accepted, true, fromBank.note);
assert.equal(apply(fromBank.policy.skills, fromBank.added[0].prompt), fromBank.added[0].answer);

for (let n = 0; n < AUTHORED_CAP; n++) {
  const authored = improve(policy, items, n % 2 === 0 ? "80 15 marte" : "Soma de 90 e 12?");
  assert.equal(authored.accepted, true, authored.note);
  assert.equal(authored.added.length, 1);
  if (n % 2 === 0) assert.match(authored.note, /fácil/);
  else assert.match(authored.note, /difícil/);
  assert.equal(apply(policy.skills, authored.added[0].prompt), authored.added[0].answer);
  assert.ok(!items.some((item) => item.prompt === authored.added[0].prompt));
  policy = authored.policy;
  items = [...items, ...authored.added];
}
const closed = improve(policy, items, "mais uma");
assert.equal(closed.accepted, false);
assert.equal(closed.skill, null);
assert.match(closed.note, /já criou/);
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
