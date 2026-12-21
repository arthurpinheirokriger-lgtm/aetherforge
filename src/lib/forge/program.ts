import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

const DIR = join(process.cwd(), "avancos", "programa");
const STATUS = join(DIR, "estado.json");
const PID = join(DIR, "pid");

export type ProgramState = {
  state: "idle" | "running" | "done" | "error";
  step: number;
  steps: number;
  loss: number | null;
  first: number | null;
  params: number;
  seconds: number | null;
  error: string | null;
};

function readState(): ProgramState {
  const empty: ProgramState = {
    state: "idle",
    step: 0,
    steps: 0,
    loss: null,
    first: null,
    params: 0,
    seconds: null,
    error: null,
  };
  if (!existsSync(STATUS)) return empty;
  try {
    const data = JSON.parse(readFileSync(STATUS, "utf8")) as Partial<ProgramState>;
    return {
      state: data.state === "running" || data.state === "done" || data.state === "error" ? data.state : "idle",
      step: Number(data.step) || 0,
      steps: Number(data.steps) || 0,
      loss: typeof data.loss === "number" ? data.loss : null,
      first: typeof data.first === "number" ? data.first : null,
      params: Number(data.params) || 0,
      seconds: typeof data.seconds === "number" ? data.seconds : null,
      error: typeof data.error === "string" ? data.error : null,
    };
  } catch {
    return empty;
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export const programStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => readState());

export const startProgram = createServerFn({ method: "POST" })
  .validator((data: { text?: string; steps?: number }) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }) => {
    const current = readState();
    const pid = existsSync(PID) ? Number(readFileSync(PID, "utf8")) : 0;
    if (current.state === "running" && pid > 0 && alive(pid)) {
      return { ok: false as const, error: "O programa já está treinando." };
    }
    const text = String(data?.text ?? "").trim().slice(0, 20000);
    if (text.length < 40) return { ok: false as const, error: "O texto precisa de pelo menos 40 caracteres." };
    const steps = Math.max(8, Math.min(120, Math.floor(Number(data?.steps) || 40)));
    mkdirSync(DIR, { recursive: true });
    const textPath = join(DIR, "texto.txt");
    writeFileSync(textPath, text);
    writeFileSync(
      STATUS,
      JSON.stringify({ state: "running", step: 0, steps, loss: null, first: null, params: 0, seconds: 0 }),
    );
    const child = spawn(
      "python3",
      [join(process.cwd(), "programa", "forja.py"), "--text", textPath, "--out", DIR, "--steps", String(steps)],
      {
        cwd: process.cwd(),
        detached: true,
        stdio: "ignore",
        env: { ...process.env, FORJA_STATUS: STATUS },
      },
    );
    child.unref();
    if (!child.pid) return { ok: false as const, error: "O programa não arrancou." };
    writeFileSync(PID, String(child.pid));
    return { ok: true as const };
  });
