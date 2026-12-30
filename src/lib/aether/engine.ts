export type Skill =
  | "soma"
  | "subtracao"
  | "paridade"
  | "leitura"
  | "codigo"
  | "inversao"
  | "audio"
  | "visao"
  | "soma3"
  | "dobro"
  | "faltam"
  | "maior"
  | "depois"
  | "diagrama"
  | "historia";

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

export const HARD_ORDER: Skill[] = ["soma3", "dobro", "faltam"];

/** Easy start, then a diagram, then hard questions mixed with easy ones. */
export const LESSON_ORDER: Skill[] = [
  "soma",
  "subtracao",
  "historia",
  "maior",
  "diagrama",
  "soma3",
  "paridade",
  "dobro",
  "depois",
  "leitura",
  "faltam",
  "codigo",
  "inversao",
  "audio",
  "visao",
];

export const AUTHORED_CAP = 18;

export function curriculumDone(skills: readonly string[] | null | undefined): boolean {
  const known = new Set(skills ?? []);
  return LESSON_ORDER.every((skill) => known.has(skill));
}

export const SKILL_LESSON: Record<Skill, string> = {
  soma: "Soma: escreva a frase com o total.",
  subtracao: "Diferença: escreva a frase com o que resta.",
  paridade: "Paridade: escreva se o número é par ou ímpar.",
  leitura: "Leitura: escreva a frase com a última palavra.",
  codigo: "Código: escreva a frase com a soma da função.",
  inversao: "Inversão: escreva a palavra de trás para frente.",
  audio: "Áudio: escreva a frase com a palavra ouvida.",
  visao: "Visão: escreva a frase com a quantidade de círculos.",
  soma3: "Soma de três: escreva a frase com o total.",
  dobro: "Dobro: escreva a frase com o dobro.",
  faltam: "Falta: escreva a frase com o que falta.",
  maior: "Maior: escreva a frase com o número maior.",
  depois: "Depois: escreva a frase com o número seguinte.",
  diagrama: "Diagrama: escreva a frase com a soma da figura.",
  historia: "História: escreva uma frase sobre o trecho.",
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
  soma3: "raciocinio",
  dobro: "raciocinio",
  faltam: "raciocinio",
  maior: "raciocinio",
  depois: "raciocinio",
  diagrama: "raciocinio",
  historia: "leitura",
};

const TALES: Array<[string, string, string]> = [
  ["Lina", "achou uma concha", "no cais"],
  ["Nuno", "guardou a chave", "no bolso"],
  ["Vera", "abriu o mapa", "na mesa"],
  ["Caio", "acendeu o farol", "na ponta"],
  ["Bia", "fechou o livro", "na rede"],
  ["Teo", "soltou o barco", "na margem"],
  ["Ivo", "seguiu a trilha", "no bosque"],
  ["Rui", "apagou a vela", "na cabine"],
];

function talePrompt(n: number): string {
  const [who, did, where] = TALES[Math.abs(n) % TALES.length];
  const ask = ["Quem?", "Onde?", "Escreva o que houve."][Math.abs(n) % 3];
  return `Trecho: ${who} foi ${where}. ${who} ${did}. ${ask}`;
}

function aboutTale(prompt: string): string | null {
  const found = prompt.match(/^Trecho: ([A-Za-z]+) foi (no|na) ([a-z]+)\. ([A-Za-z]+) ([^.]+)\. (Quem\?|Onde\?|Escreva o que houve\.)$/);
  if (!found || found[1] !== found[4]) return null;
  const who = found[1];
  const prep = found[2];
  const place = found[3];
  const did = found[5];
  if (found[6] === "Quem?") return `A história fala de ${who}.`;
  if (found[6] === "Onde?") return `A história acontece ${prep} ${place}.`;
  return `${who} ${did} ${prep} ${place}.`;
}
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
  for (const skill of LESSON_ORDER) {
    if (skills.includes(skill)) lines.push(SKILL_LESSON[skill]);
  }
  if (HARD_ORDER.every((skill) => skills.includes(skill))) lines.push("Autoria: crie uma pergunta nova no formato do exame.");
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
  const sum3 = prompt.match(/^Soma de (\d+), (\d+) e (\d+)\?$/);
  if (sum3 && known.has("soma3")) {
    const a = Number(sum3[1]);
    const b = Number(sum3[2]);
    const c = Number(sum3[3]);
    return `A soma de ${a}, ${b} e ${c} é ${a + b + c}.`;
  }
  const doubled = prompt.match(/^O dobro de (\d+)\?$/);
  if (doubled && known.has("dobro")) {
    const n = Number(doubled[1]);
    return `O dobro de ${n} é ${n * 2}.`;
  }
  const gap = prompt.match(/^Quanto falta de (\d+) para (\d+)\?$/);
  if (gap && known.has("faltam")) {
    const a = Number(gap[1]);
    const b = Number(gap[2]);
    return `De ${a} para ${b} faltam ${b - a}.`;
  }
  const bigger = prompt.match(/^Qual é maior, (\d+) ou (\d+)\?$/);
  if (bigger && known.has("maior")) {
    const a = Number(bigger[1]);
    const b = Number(bigger[2]);
    return a === b ? "Os dois são iguais." : `O maior é ${Math.max(a, b)}.`;
  }
  const next = prompt.match(/^O que vem depois de (\d+)\?$/);
  if (next && known.has("depois")) {
    const n = Number(next[1]);
    return `Depois de ${n} vem ${n + 1}.`;
  }
  const diagram = prompt.match(/^Diagrama: (\d+) \+ (\d+)\?$/);
  if (diagram && known.has("diagrama")) {
    const a = Number(diagram[1]);
    const b = Number(diagram[2]);
    return `O diagrama soma ${a} e ${b} e dá ${a + b}.`;
  }
  const tale = aboutTale(prompt);
  if (tale && known.has("historia")) return tale;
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
  if (skill === "soma3") return `Soma de ${a + 40}, ${b + 25} e ${4 + (n % 18)}?`;
  if (skill === "dobro") return `O dobro de ${a + 50}?`;
  if (skill === "faltam") {
    const low = 20 + (n % 40);
    return `Quanto falta de ${low} para ${low + 30 + (n % 50)}?`;
  }
  if (skill === "maior") {
    const left = 2 + (n % 14);
    const right = left + 1 + (n % 6);
    return n % 2 === 0 ? `Qual é maior, ${left} ou ${right}?` : `Qual é maior, ${right} ou ${left}?`;
  }
  if (skill === "depois") return `O que vem depois de ${2 + (n % 20)}?`;
  if (skill === "diagrama") return `Diagrama: ${1 + (n % 9)} + ${1 + ((n * 3) % 9)}?`;
  if (skill === "historia") return talePrompt(n);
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

export function freshItems(skill: Skill, count: number, salt: number, holdout = true): ExamItem[] {
  return Array.from({ length: count }, (_, index) => makeItem(skill, 20 + salt * 8 + index, holdout));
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

function stalled(policy: Policy, score: number, note: string): Step {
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
    note,
  };
}

function learnSkill(policy: Policy, bank: ExamItem[], known: Skill[], skill: Skill): Step {
  const version = Number.isFinite(policy.version) ? policy.version : 0;
  const added = [...freshItems(skill, 1, version + 1, false), ...freshItems(skill, 1, version + 80, true)];
  const skills = [...known, skill];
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
      skill,
      before: split.overallBefore,
      after: split.overallAfter,
      retainedBefore: split.retainedBefore,
      retainedAfter: split.retainedAfter,
      novelBefore: split.novelBefore,
      novelAfter: split.novelAfter,
      policy,
      added,
      note: refusalNote(skill, split),
    };
  }
  const next: Policy = { version: version + 1, skills, prompt: policyPrompt(skills) };
  return {
    accepted: true,
    skill,
    before: split.overallBefore,
    after: split.overallAfter,
    retainedBefore: split.retainedBefore,
    retainedAfter: split.retainedAfter,
    novelBefore: split.novelBefore,
    novelAfter: split.novelAfter,
    policy: next,
    added,
    note: `Versão ${next.version} aceita. Lição nova: ${SKILL_LESSON[skill]}`,
  };
}

const AUTHORED_HARD: Skill[] = ["soma3", "dobro", "faltam", "diagrama"];
const AUTHORED_EASY: Skill[] = ["soma", "maior", "depois", "historia", "diagrama"];

function skillForPrompt(prompt: string): Skill | null {
  if (/^Soma de \d+, \d+ e \d+\?$/.test(prompt)) return "soma3";
  if (/^Soma de \d+ e \d+\?$/.test(prompt)) return "soma";
  if (/^Diferença de \d+ e \d+\?$/.test(prompt)) return "subtracao";
  if (/^O dobro de \d+\?$/.test(prompt)) return "dobro";
  if (/^Quanto falta de \d+ para \d+\?$/.test(prompt)) return "faltam";
  if (/^Qual é maior, \d+ ou \d+\?$/.test(prompt)) return "maior";
  if (/^O que vem depois de \d+\?$/.test(prompt)) return "depois";
  if (/^Diagrama: \d+ \+ \d+\?$/.test(prompt)) return "diagrama";
  if (/^Trecho: [A-Za-z]+ foi (no|na) [a-z]+\. [A-Za-z]+ .+\. (Quem\?|Onde\?|Escreva o que houve\.)$/.test(prompt)) return "historia";
  if (/^Paridade de \d+\?$/.test(prompt)) return "paridade";
  if (/^Inverta: [a-z]+\.$/.test(prompt)) return "inversao";
  return null;
}

function packAuthored(skill: Skill, prompt: string, salt: number): ExamItem {
  const answer = apply([skill], prompt);
  if (answer === "não sei") throw new Error(`Pergunta inválida: ${prompt}`);
  return {
    id: `auto-${salt}`,
    skill,
    modality: SKILL_MODALITY[skill],
    prompt,
    answer,
    holdout: true,
  };
}

function authoredPrompt(skill: Skill, n: number, nums: number[], word: string | undefined): string {
  const u = n >>> 0;
  const a = 40 + ((nums[0] ?? u) % 160);
  const b = 18 + ((nums[1] ?? (u >>> 3)) % 90);
  const c = 6 + ((nums[2] ?? (u >>> 6)) % 28);
  if (skill === "soma") return `Soma de ${a} e ${b}?`;
  if (skill === "soma3") return `Soma de ${a}, ${b} e ${c}?`;
  if (skill === "dobro") return `O dobro de ${a}?`;
  if (skill === "faltam") return `Quanto falta de ${b} para ${a + b}?`;
  if (skill === "paridade") return `Paridade de ${a}?`;
  if (skill === "diagrama") return `Diagrama: ${a} + ${b}?`;
  const piece = word && /^[a-z]{4,12}$/.test(word) ? word : `${WORDS[u % WORDS.length]}${WORDS[(u + 1) % WORDS.length]}`;
  return `Inverta: ${piece}.`;
}

function easyPrompt(skill: Skill, n: number): string {
  const u = n >>> 0;
  const a = 2 + (u % 8);
  const b = 1 + ((u >>> 3) % 7);
  if (skill === "subtracao") return `Diferença de ${a + b} e ${b}?`;
  if (skill === "paridade") return `Paridade de ${a + b}?`;
  if (skill === "inversao") return `Inverta: ${WORDS[u % WORDS.length]}.`;
  if (skill === "maior") return u % 2 === 0 ? `Qual é maior, ${a} ou ${a + b}?` : `Qual é maior, ${a + b} ou ${a}?`;
  if (skill === "depois") return `O que vem depois de ${a}?`;
  if (skill === "diagrama") return `Diagrama: ${a} + ${b}?`;
  if (skill === "historia") return talePrompt(n);
  return `Soma de ${a} e ${b}?`;
}

function hardQuestion(prompt: string): boolean {
  if (/^Soma de \d+, \d+ e \d+\?$/.test(prompt)) return true;
  const doubled = prompt.match(/^O dobro de (\d+)\?$/);
  if (doubled) return Number(doubled[1]) >= 30;
  const sum = prompt.match(/^Soma de (\d+) e (\d+)\?$/);
  if (sum) return Number(sum[1]) >= 30 || Number(sum[2]) >= 30;
  const gap = prompt.match(/^Quanto falta de (\d+) para (\d+)\?$/);
  if (gap) return Number(gap[2]) >= 40;
  const parity = prompt.match(/^Paridade de (\d+)\?$/);
  if (parity) return Number(parity[1]) >= 40;
  const diagram = prompt.match(/^Diagrama: (\d+) \+ (\d+)\?$/);
  if (diagram) return Number(diagram[1]) + Number(diagram[2]) >= 40;
  const bigger = prompt.match(/^Qual é maior, (\d+) ou (\d+)\?$/);
  if (bigger) return Number(bigger[1]) >= 30 || Number(bigger[2]) >= 30;
  return false;
}

/** A new exam question. After the start, easy and hard ones take turns. */
export function questionFromModel(raw: string, salt: number, taken: ReadonlySet<string>, easy = false): ExamItem {
  const inline = raw.match(
    /Trecho: [A-Za-z]+ foi (no|na) [a-z]+\. [A-Za-z]+ [^.]+. (Quem\?|Onde\?|Escreva o que houve\.)|Diagrama: \d+ \+ \d+\?|Soma de \d+, \d+ e \d+\?|Soma de \d+ e \d+\?|Diferença de \d+ e \d+\?|O dobro de \d+\?|Quanto falta de \d+ para \d+\?|Qual é maior, \d+ ou \d+\?|O que vem depois de \d+\?|Paridade de \d+\?|Inverta: [a-z]+\./,
  );
  if (inline && !taken.has(inline[0])) {
    const skill = skillForPrompt(inline[0]);
    if (skill && apply([skill], inline[0]) !== "não sei") return packAuthored(skill, inline[0], salt);
  }
  let hash = 2166136261;
  for (const ch of raw) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  const nums = [...raw.matchAll(/\d+/g)].map((match) => Number(match[0])).filter((n) => n > 0 && n < 500);
  const word = raw.toLowerCase().match(/[a-z]{4,12}/)?.[0];
  const pool = easy ? AUTHORED_EASY : AUTHORED_HARD;
  for (let i = 0; i < 12; i++) {
    const n = (hash + salt * 13 + i * 29) >>> 0;
    const skill = pool[n % pool.length];
    const prompt = easy ? easyPrompt(skill, n + salt) : authoredPrompt(skill, n, nums, word);
    if (!taken.has(prompt) && apply([skill], prompt) !== "não sei") return packAuthored(skill, prompt, salt + i);
  }
  const fallback = easy ? `Soma de ${2 + (salt % 6)} e ${3 + (salt % 5)}?` : `O dobro de ${80 + (salt % 40)}?`;
  const skill = easy ? "soma" : "dobro";
  return packAuthored(skill, fallback, salt);
}

function authorStep(policy: Policy, bank: ExamItem[], known: Skill[], drafted: string): Step {
  const version = Number.isFinite(policy.version) ? policy.version : known.length;
  const score = grade(known, bank).score;
  const made = bank.filter((item) => item.id.startsWith("auto-")).length;
  if (made >= AUTHORED_CAP) {
    return stalled(policy, score, "Ele já criou as perguntas novas. Aperte Zerar para começar de novo.");
  }
  const taken = new Set(bank.map((item) => item.prompt));
  const item = questionFromModel(drafted, version + 1, taken, made % 2 === 0);
  const retainedBefore = grade(known, bank).score;
  const retainedAfter = retainedBefore;
  const novelBefore = grade(known, [item]).score;
  const novelAfter = novelBefore;
  if (novelAfter < 1 || retainedAfter + 1e-9 < retainedBefore) {
    return stalled(policy, score, "A pergunta criada não entrou. O exame anterior continua.");
  }
  const next: Policy = { version: version + 1, skills: known, prompt: policyPrompt(known) };
  const kind = hardQuestion(item.prompt) ? "difícil" : "fácil";
  return {
    accepted: true,
    skill: item.skill,
    before: score,
    after: grade(known, [...bank, item]).score,
    retainedBefore,
    retainedAfter,
    novelBefore: 0,
    novelAfter,
    policy: next,
    added: [item],
    note: `Versão ${next.version} aceita. Ele criou uma pergunta ${kind}: ${item.prompt}`,
  };
}

export function improve(policy: Policy, items: ExamItem[] | null | undefined, drafted = ""): Step {
  const bank = Array.isArray(items) ? items.filter((item) => item && typeof item.prompt === "string") : [];
  const known = (Array.isArray(policy?.skills) ? policy.skills : []).filter((skill): skill is Skill =>
    (LESSON_ORDER as readonly string[]).includes(skill),
  );
  const missing = LESSON_ORDER.find((skill) => !known.includes(skill));
  if (missing) return learnSkill(policy, bank, known, missing);
  return authorStep(policy, bank, known, drafted);
}

/** One unseen item per lesson already in the version. Nothing here is for training. */
export function seriousPaper(skills: readonly Skill[] | null | undefined, taken: ReadonlySet<string>): ExamItem[] {
  const known = new Set(skills ?? []);
  const paper: ExamItem[] = [];
  let salt = 500;
  for (const skill of LESSON_ORDER) {
    if (!known.has(skill)) continue;
    let item: ExamItem | null = null;
    for (let i = 0; i < 8 && !item; i++) {
      const next = makeItem(skill, salt, true);
      salt += 1;
      if (!taken.has(next.prompt)) item = next;
    }
    if (item) paper.push(item);
  }
  return paper;
}
