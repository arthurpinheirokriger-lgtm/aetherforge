import type { ExamItem, Policy } from "./engine.ts";
import { TinyGpt, type ModelFile } from "../trainer/gpt.ts";
import { SKILL_ORDER, examBank, policyPrompt } from "./engine.ts";

export const TRAIN_STEPS = 4;

export type ExamStamp = {
  version: number;
  previousVersion: number;
  at: string;
  policy: Policy;
  items: ExamItem[];
  retained: number;
  novel: number;
  before: number;
  after: number;
  delta: number;
  loss: number | null;
  trainerStep: number;
};

export type CheckpointBundle = {
  aether: 1;
  exam: ExamStamp;
  model: ModelFile;
};

export function isBundle(value: unknown): value is CheckpointBundle {
  if (!value || typeof value !== "object") return false;
  const bundle = value as CheckpointBundle;
  return (
    bundle.aether === 1 &&
    bundle.model?.folio === 1 &&
    typeof bundle.model.weightsB64 === "string" &&
    bundle.model.weightsB64.length >= 32 &&
    typeof bundle.exam?.version === "number" &&
    Array.isArray(bundle.exam.items) &&
    typeof bundle.exam.policy?.prompt === "string"
  );
}

export function trainerSeed(): string {
  const bank = examBank();
  return [
    policyPrompt(SKILL_ORDER),
    "Pergunta:",
    "Resposta:",
    ...bank.flatMap((item) => [`Pergunta: ${item.prompt}`, `Resposta: ${item.answer}`]),
  ].join("\n");
}

export function curriculum(policy: Policy, items: readonly ExamItem[]): string {
  const known = new Set(policy.skills);
  const recent = items.filter((item) => known.has(item.skill) && item.holdout !== true).slice(-8);
  const lines = [policy.prompt];
  for (const item of recent) lines.push(`Pergunta: ${item.prompt}`, `Resposta: ${item.answer}`);
  const text = lines.join("\n");
  if (text.length >= 80) return text;
  return `${text}\nPergunta: Soma de 2 e 2?\nResposta: A soma de 2 e 2 é 4.`;
}

export function trainMore(
  model: TinyGpt | null,
  text: string,
  stepOffset = 0,
  steps = TRAIN_STEPS,
): { model: TinyGpt; loss: number; file: ModelFile } {
  const current = model ?? TinyGpt.fromText(trainerSeed());
  const data = current.encode(text);
  let loss = 0;
  for (let i = 0; i < steps; i++) loss = current.trainStep(data);
  const file = current.exportFile(stepOffset + steps, loss);
  return { model: current, loss, file };
}

export function answerCue(prompt: string): string {
  return `Pergunta: ${prompt}\nResposta: `;
}

function contextPrefix(cue: string, context: number): string {
  if (cue.length >= context) return cue.slice(cue.length - context);
  return `${" ".repeat(context - cue.length)}${cue}`;
}

/** What the small model writes after the cue, one line, no sampling. */
export function recite(model: TinyGpt, prompt: string, answer: string): string {
  const prefix = contextPrefix(answerCue(prompt), model.spec?.context ?? 64);
  try {
    const raw = model.generate(prefix, Math.max(answer.length, 8), 0);
    return raw.slice(prefix.length).split("\n")[0]?.trim() ?? "";
  } catch {
    return "";
  }
}

/** A short draft the model writes when it is its turn to invent a question. */
export function draftQuestion(model: TinyGpt): string {
  const prefix = contextPrefix("Pergunta: ", model.spec?.context ?? 64);
  try {
    const raw = model.generate(prefix, 16, 0);
    return raw.slice(prefix.length).split("\n")[0]?.trim() ?? "";
  } catch {
    return "";
  }
}

/** Practice the explanation for a few passes. The sentence itself comes from the exam. */
export function teachAnswer(
  model: TinyGpt,
  prompt: string,
  answer: string,
): { steps: number; loss: number; said: string; ok: boolean } {
  const prefix = contextPrefix(answerCue(prompt), model.spec.context);
  const previousLr = model.spec.lr;
  model.spec.lr = Math.max(previousLr, 0.01);
  let loss = 0;
  try {
    loss = model.drillAnswer(prefix, answer, 2);
  } finally {
    model.spec.lr = previousLr;
  }
  const said = recite(model, prompt, answer);
  return { steps: answer.length * 2, loss, said, ok: said === answer };
}

export function trainLesson(
  model: TinyGpt | null,
  policy: Policy,
  items: readonly ExamItem[],
  focus: { prompt: string; answer: string } | null,
  stepOffset = 0,
): { model: TinyGpt; loss: number; file: ModelFile; said: string | null; ok: boolean; steps: number } {
  const base = trainMore(model, curriculum(policy, items), stepOffset, TRAIN_STEPS);
  if (!focus) {
    return { model: base.model, loss: base.loss, file: base.file, said: null, ok: false, steps: TRAIN_STEPS };
  }
  const taught = teachAnswer(base.model, focus.prompt, focus.answer);
  const steps = TRAIN_STEPS + taught.steps;
  const loss = taught.steps > 0 ? taught.loss : base.loss;
  const file = base.model.exportFile(stepOffset + steps, loss);
  return { model: base.model, loss, file, said: taught.said, ok: taught.ok, steps };
}

function waitTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Same lesson as trainLesson, but it pauses between steps so the painel stays clickable. */
export async function trainLessonLive(
  model: TinyGpt | null,
  policy: Policy,
  items: readonly ExamItem[],
  focus: { prompt: string; answer: string } | null,
  stepOffset: number,
  alive: () => boolean,
): Promise<{ model: TinyGpt; loss: number; file: ModelFile; said: string | null; ok: boolean; steps: number; stopped: boolean }> {
  const current = model ?? TinyGpt.fromText(trainerSeed());
  const data = current.encode(curriculum(policy, items));
  let loss = 0;
  let steps = 0;
  for (let i = 0; i < TRAIN_STEPS; i++) {
    if (!alive()) {
      return { model: current, loss, file: current.exportFile(stepOffset + steps, loss), said: null, ok: false, steps, stopped: true };
    }
    loss = current.trainStep(data);
    steps += 1;
    await waitTurn();
  }
  if (!focus || !alive()) {
    return {
      model: current,
      loss,
      file: current.exportFile(stepOffset + steps, loss),
      said: null,
      ok: false,
      steps,
      stopped: !alive(),
    };
  }
  const previousLr = current.spec.lr;
  current.spec.lr = 0.01;
  const prefix = contextPrefix(answerCue(focus.prompt), current.spec.context);
  let said = "";
  const passes = 40;
  try {
    for (let round = 0; round < passes; round++) {
      if (!alive()) break;
      const drilled = await current.drillAnswerLive(prefix, focus.answer, 1, alive);
      if (drilled.steps > 0) loss = drilled.loss;
      steps += drilled.steps;
      if ((round + 1) % 8 === 0 || round + 1 === passes) {
        if (!alive()) break;
        said = recite(current, focus.prompt, focus.answer);
        if (said === focus.answer) break;
      }
    }
  } finally {
    current.spec.lr = previousLr;
  }
  const stopped = !alive();
  if (!stopped && said !== focus.answer) said = recite(current, focus.prompt, focus.answer);
  return {
    model: current,
    loss,
    file: current.exportFile(stepOffset + steps, loss),
    said: stopped ? "" : said,
    ok: said === focus.answer && !stopped,
    steps,
    stopped,
  };
}
