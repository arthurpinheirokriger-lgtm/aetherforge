import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

const DIR = join(process.cwd(), "avancos");

type Advance = {
  step: number;
  loss: number | null;
  remembered: number;
  total: number;
  note: string;
  lines: Array<{ fact: string; ok: boolean }>;
  file?: unknown;
};

export const saveAdvance = createServerFn({ method: "POST" })
  .validator((data: Advance) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }) => {
    const step = Number(data?.step);
    if (!Number.isFinite(step) || step < 0) return { ok: false as const, error: "Passo inválido." };
    const row = {
      at: new Date().toISOString(),
      step,
      loss: typeof data.loss === "number" && Number.isFinite(data.loss) ? data.loss : null,
      remembered: Number(data.remembered) || 0,
      total: Number(data.total) || 0,
      note: String(data.note ?? "").slice(0, 500),
      lines: Array.isArray(data.lines)
        ? data.lines.slice(0, 12).map((line) => ({
            fact: String(line?.fact ?? "").slice(0, 120),
            ok: line?.ok === true,
          }))
        : [],
    };
    try {
      mkdirSync(DIR, { recursive: true });
      appendFileSync(join(DIR, "diario.jsonl"), `${JSON.stringify(row)}\n`);
      if (data.file && typeof data.file === "object") {
        writeFileSync(join(DIR, "modelo.json"), JSON.stringify(data.file));
      }
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : "Não gravei o avanço." };
    }
  });
