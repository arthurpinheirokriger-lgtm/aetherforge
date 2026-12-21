export type Skill = "soma" | "subtracao" | "paridade" | "leitura" | "codigo" | "inversao" | "audio" | "visao";

export type Modality = "raciocinio" | "leitura" | "codigo" | "texto" | "audio" | "visao";

export type Media = { kind: "audio" | "visao"; label: string };

export type ExamItem = {
  id: string;
  skill: Skill;
  modality: Modality;
  prompt: string;
  answer: string;
  holdout: boolean;
  media?: Media;
};

export type Policy = {
  version: number;
  skills: Skill[];
  prompt: string;
};

export type Grade = {
  hit: number;
  total: number;
  score: number;
  failures: ExamItem[];
};

export const SKILL_ORDER: Skill[] = ["soma", "subtracao", "paridade", "leitura", "codigo", "inversao", "audio", "visao"];

export const SKILL_LESSON: Record<Skill, string> = {
  soma: "Soma: escreva a frase com o total.",
  subtracao: "Diferença: escreva a frase com o que resta.",
  paridade: "Paridade: escreva se o número é par ou ímpar.",
  leitura: "Leitura: escreva a frase com a última palavra.",
  codigo: "Código: escreva a frase com a soma da função.",
  inversao: "Inversão: escreva a palavra de trás para frente.",
  audio: "Áudio: escreva a frase com a palavra ouvida.",
  visao: "Visão: escreva a frase com a quantidade de círculos.",
};

export const SKILL_MODALITY: Record<Skill, Modality> = {
  soma: "raciocinio",
  subtracao: "raciocinio",
  paridade: "raciocinio",
  leitura: "leitura",
  codigo: "codigo",
  inversao: "texto",
  audio: "audio",
  visao: "visao",
};

const WORDS = ["marte", "atlas", "nexo", "bruma", "cifra", "delta", "orbe", "vela"];
const LINES = [
  "céu limpo hoje",
  "mar alto sem vento",
  "pedra firme na margem",
  "livro aberto na mesa",
  "luz baixa no cais",
  "campo seco ao norte",
  "rua quieta de noite",
  "mapa antigo da costa",
];

export function policyPrompt(skills: readonly Skill[]): string {
  const lines = ["Explique a resposta numa frase correta."];
  for (const skill of SKILL_ORDER) {
    if (skills.includes(skill)) lines.push(SKILL_LESSON[skill]);
  }
  return lines.join("\n");
}

export function emptyPolicy(): Policy {
  return { version: 0, skills: [], prompt: policyPrompt([]) };
}

export function apply(skills: readonly Skill[] | null | undefined, prompt: string | null | undefined): string {
  if (typeof prompt !== "string") return "não sei";
  const known = new Set(skills ?? []);
  const sum = prompt.match(/^Soma de (\d+) e (\d+)\?$/);
  if (sum && known.has("soma")) {
    const a = Number(sum[1]);
    const b = Number(sum[2]);
    return `A soma de ${a} e ${b} é ${a + b}.`;
  }
  const sub = prompt.match(/^Diferença de (\d+) e (\d+)\?$/);
  if (sub && known.has("subtracao")) {
    const a = Number(sub[1]);
    const b = Number(sub[2]);
    return `A diferença de ${a} e ${b} é ${a - b}.`;
  }
  const par = prompt.match(/^Paridade de (\d+)\?$/);
  if (par && known.has("paridade")) {
    const n = Number(par[1]);
    return `${n} é ${n % 2 === 0 ? "par" : "ímpar"}.`;
  }
  const read = prompt.match(/^Última palavra: (.+)$/);
  if (read && known.has("leitura")) {
    const parts = read[1].trim().split(/\s+/);
    const word = parts[parts.length - 1];
    return word ? `A última palavra é ${word}.` : "não sei";
  }
  const code = prompt.match(/^Saída de add\((\d+), (\d+)\)\?$/);
  if (code && known.has("codigo")) {
    const a = Number(code[1]);
    const b = Number(code[2]);
    return `A função add soma ${a + b}.`;
  }
  const rev = prompt.match(/^Inverta: ([a-z]+)\.$/);
  if (rev && known.has("inversao")) return `${rev[1]} ao contrário é ${[...rev[1]].reverse().join("")}.`;
  const heard = prompt.match(/^Ouviu: "([a-z]+)"\?$/);
  if (heard && known.has("audio")) return `A palavra ouvida é ${heard[1]}.`;
  const seen = prompt.match(/^Viu: (\d+) círculos\?$/);
  if (seen && known.has("visao")) {
    const n = Number(seen[1]);
    return n === 1 ? "A figura mostra 1 círculo." : `A figura mostra ${n} círculos.`;
  }
  return "não sei";
}

function promptFor(skill: Skill, n: number): string {
  const a = 3 + ((n * 5) % 40);
  const b = 1 + ((n * 3) % 17);
  if (skill === "soma") return `Soma de ${a} e ${b}?`;
  if (skill === "subtracao") return `Diferença de ${a + b} e ${b}?`;
  if (skill === "paridade") return `Paridade de ${a + n}?`;
  if (skill === "leitura") return `Última palavra: ${LINES[n % LINES.length]}`;
  if (skill === "codigo") return `Saída de add(${a}, ${b})?`;
  if (skill === "audio") return `Ouviu: "${WORDS[n % WORDS.length]}"?`;
  if (skill === "visao") return `Viu: ${1 + (n % 6)} círculos?`;
  return `Inverta: ${WORDS[n % WORDS.length]}.`;
}

export function makeItem(skill: Skill, n: number, holdout: boolean): ExamItem {
  const prompt = promptFor(skill, n);
  const answer = apply([skill], prompt);
  if (answer === "não sei") throw new Error(`Exame inválido: ${skill}`);
  const media: Media | undefined =
    skill === "audio"
      ? { kind: "audio", label: "fala curta, uma palavra" }
      : skill === "visao"
        ? { kind: "visao", label: "figura com círculos" }
        : undefined;
  return {
    id: `${skill}-${holdout ? "h" : "t"}-${n}`,
    skill,
    modality: SKILL_MODALITY[skill],
    prompt,
    answer,
    holdout,
    media,
  };
}

export function examBank(): ExamItem[] {
  const items: ExamItem[] = [];
  for (const skill of SKILL_ORDER) {
    for (let n = 0; n < 3; n++) items.push(makeItem(skill, n, false));
    for (let n = 3; n < 5; n++) items.push(makeItem(skill, n, true));
  }
  return items;
}

export function freshItems(skill: Skill, count: number, salt: number): ExamItem[] {
  return Array.from({ length: count }, (_, index) => makeItem(skill, 20 + salt * 8 + index, true));
}

export function grade(skills: readonly Skill[] | null | undefined, items: readonly ExamItem[] | null | undefined): Grade {
  const list = Array.isArray(items) ? items : [];
  const failures: ExamItem[] = [];
  let hit = 0;
  for (const item of list) {
    if (!item || typeof item.prompt !== "string") continue;
    if (apply(skills, item.prompt) === item.answer) hit += 1;
    else failures.push(item);
  }
  return { hit, total: list.length, score: list.length === 0 ? 0 : hit / list.length, failures };
}

export function acceptChange(before: number, after: number): boolean {
  return after > before + 1e-9;
}

export type SplitScore = {
  retainedBefore: number;
  retainedAfter: number;
  novelBefore: number;
  novelAfter: number;
  overallBefore: number;
  overallAfter: number;
};

/** A versão entra se a nota geral sobe e nenhum dos dois conjuntos piora. */
export function acceptSplit(split: SplitScore): boolean {
  const keeps = split.retainedAfter + 1e-9 >= split.retainedBefore;
  const learns = split.novelAfter + 1e-9 >= split.novelBefore;
  const rises = split.overallAfter > split.overallBefore + 1e-9;
  return keeps && learns && rises;
}

export type Step = {
  accepted: boolean;
  skill: Skill | null;
  before: number;
  after: number;
  retainedBefore: number;
  retainedAfter: number;
  novelBefore: number;
  novelAfter: number;
  policy: Policy;
  added: ExamItem[];
  note: string;
};

function refusalNote(skill: Skill, split: SplitScore): string {
  if (split.retainedAfter + 1e-9 < split.retainedBefore) {
    return `A lição de ${skill} piorou os itens antigos. Versão recusada.`;
  }
  if (split.novelAfter + 1e-9 < split.novelBefore) {
    return `A lição de ${skill} piorou os itens novos. Versão recusada.`;
  }
  return `A lição de ${skill} não subiu o exame. Versão recusada.`;
}

export function improve(policy: Policy, items: ExamItem[] | null | undefined): Step {
  const bank = Array.isArray(items) ? items.filter((item) => item && typeof item.prompt === "string") : [];
  const known = Array.isArray(policy?.skills) ? policy.skills : [];
  const score = grade(known, bank).score;
  const missing = SKILL_ORDER.find((skill) => !known.includes(skill));
  if (!missing) {
    return {
      accepted: false,
      skill: null,
      before: score,
      after: score,
      retainedBefore: score,
      retainedAfter: score,
      novelBefore: 0,
      novelAfter: 0,
      policy,
      added: [],
      note: "O exame não achou falha nova. O ciclo para.",
    };
  }
  const version = Number.isFinite(policy?.version) ? policy.version : 0;
  const added = freshItems(missing, 2, version + 1);
  const skills = [...known, missing];
  const probe = [...bank, ...added];
  const split: SplitScore = {
    retainedBefore: grade(known, bank).score,
    retainedAfter: grade(skills, bank).score,
    novelBefore: grade(known, added).score,
    novelAfter: grade(skills, added).score,
    overallBefore: grade(known, probe).score,
    overallAfter: grade(skills, probe).score,
  };
  if (!acceptSplit(split)) {
    return {
      accepted: false,
      skill: missing,
      before: split.overallBefore,
      after: split.overallAfter,
      retainedBefore: split.retainedBefore,
      retainedAfter: split.retainedAfter,
      novelBefore: split.novelBefore,
      novelAfter: split.novelAfter,
      policy,
      added,
      note: refusalNote(missing, split),
    };
  }
  const next: Policy = { version: version + 1, skills, prompt: policyPrompt(skills) };
  return {
    accepted: true,
    skill: missing,
    before: split.overallBefore,
    after: split.overallAfter,
    retainedBefore: split.retainedBefore,
    retainedAfter: split.retainedAfter,
    novelBefore: split.novelBefore,
    novelAfter: split.novelAfter,
    policy: next,
    added,
    note: `Versão ${next.version} aceita. Lição nova: ${SKILL_LESSON[missing]}`,
  };
}
