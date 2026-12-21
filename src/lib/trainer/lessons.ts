export type Lesson = {
  cue: string;
  fact: string;
};

/** Each fact fits in the model context, so one window can see the whole sentence. */
export const LESSONS: Lesson[] = [
  { cue: "Uma LLM", fact: "Uma LLM prevê o próximo caractere." },
  { cue: "O erro dessa", fact: "O erro dessa previsão ajusta os pesos." },
  { cue: "Atenção olha", fact: "Atenção olha os caracteres anteriores." },
  { cue: "A memória cabe", fact: "A memória cabe no contexto de caracteres." },
  { cue: "Repetir a frase", fact: "Repetir a frase grava ela nos pesos." },
  { cue: "Ele imita", fact: "Ele imita o texto. Não sabe o que não leu." },
];

export function lessonBlock(): string {
  return LESSONS.map((lesson) => lesson.fact).join("\n");
}

export function withLessons(text: string): string {
  const block = lessonBlock();
  const trimmed = text.trim();
  if (!trimmed) return block;
  if (trimmed.includes(block)) return trimmed;
  return `${trimmed}\n\n${block}`;
}
