import assert from "node:assert/strict";
import { DEFAULT_SPEC, TinyGpt } from "./gpt.ts";
import { LESSONS } from "./lessons.ts";

for (const lesson of LESSONS) {
  assert.equal(lesson.fact.startsWith(lesson.cue), true, lesson.fact);
  assert.ok(lesson.cue.length >= 4, lesson.cue);
  assert.ok(lesson.fact.length <= DEFAULT_SPEC.context, `${lesson.fact} não cabe na memória`);
}

const lesson = { cue: "O gato", fact: "O gato mia hoje." };
const text = `${lesson.fact}\n`.repeat(40);
const model = TinyGpt.fromText(text, { ...DEFAULT_SPEC, context: 16, microbatch: 1, lr: 0.02 });
const data = model.encode(model.text);
let remembered = 0;
for (let i = 0; i < 60 && remembered === 0; i++) {
  model.trainStep(data);
  remembered = model.drill(data, [lesson]).remembered;
}
assert.equal(remembered, 1);
console.log(JSON.stringify({ remembered, steps: "ok" }));
