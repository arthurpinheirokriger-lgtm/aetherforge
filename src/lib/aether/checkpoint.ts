import type { ExamItem, Policy } from "./engine.ts";
import { TinyGpt, type ModelFile } from "../trainer/gpt.ts";
import { SKILL_ORDER, examBank, policyPrompt } from "./engine.ts";

export const TRAIN_STEPS = 8;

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
  const lines = [policy.prompt];
  for (const item of items) {
    if (!known.has(item.skill)) continue;
    lines.push(`Pergunta: ${item.prompt}`, `Resposta: ${item.answer}`);
  }
  const text = lines.join("\n");
  return text.length >= 80 ? text : `${text}\n${trainerSeed()}`;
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
