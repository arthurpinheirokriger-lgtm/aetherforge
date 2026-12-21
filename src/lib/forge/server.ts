import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { deskQuote } from "@/lib/forge/economy";
import { listModelFiles, searchModels, weightUrl } from "@/lib/forge/hf";
import type { ForgeModel, MachineRow, ModelFile, VersionRow } from "@/lib/forge/types";

export const searchForgeModels = createServerFn({ method: "GET" })
  .validator((data: { q?: string }) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }): Promise<{ ok: true; models: ForgeModel[] } | { ok: false; error: string }> => {
    try {
      const models = await searchModels(String(data?.q ?? ""));
      return { ok: true, models };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Falha no Hugging Face." };
    }
  });

export const listDesk = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const machines = await sql<MachineRow>`
      select id, name, steps_per_sec as "stepsPerSec"
      from machines
      where user_id = ${context.userId}
      order by created_at desc
      limit 3
    `;
    const versions = await sql<VersionRow>`
      select id, base_id as "baseId", base_params as "baseParams", name,
             remembered, total, steps
      from versions
      where user_id = ${context.userId}
      order by created_at desc
      limit 8
    `;
    const pace = machines[0]?.stepsPerSec ?? 0;
    const hours = pace > 0 ? 1 : 0;
    return { machines, versions, quote: deskQuote(hours) };
  });

export const connectMachine = createServerFn({ method: "POST" })
  .validator((data: { name: string; stepsPerSec: number }) => data)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const name = String(data?.name ?? "").trim().slice(0, 40) || "Esta máquina";
    const stepsPerSec = Number(data?.stepsPerSec);
    if (!Number.isFinite(stepsPerSec) || stepsPerSec <= 0) {
      return { ok: false as const, error: "A máquina ainda não mediu um passo." };
    }
    const sql = await getSql();
    const id = crypto.randomUUID();
    await sql`
      insert into machines (id, user_id, name, steps_per_sec)
      values (${id}, ${context.userId}, ${name}, ${stepsPerSec})
    `;
    return { ok: true as const, id };
  });

export const listModelDownloads = createServerFn({ method: "GET" })
  .validator((data: { id?: string }) => data)
  .middleware([authMiddleware])
  .handler(async ({ data }): Promise<{ ok: true; files: ModelFile[] } | { ok: false; error: string }> => {
    const id = String(data?.id ?? "").trim();
    try {
      const files = await listModelFiles(id);
      return {
        ok: true,
        files: files.map((file) => ({ ...file, url: weightUrl(id, file.name) })),
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Não listei os arquivos." };
    }
  });

export const publishVersion = createServerFn({ method: "POST" })
  .validator(
    (data: { baseId: string; baseParams: number; remembered: number; total: number; steps: number }) => data,
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const baseId = String(data?.baseId ?? "").trim().slice(0, 160);
    const baseParams = Number(data?.baseParams);
    if (!baseId || !baseId.includes("/") || !Number.isFinite(baseParams) || baseParams <= 0) {
      return { ok: false as const, error: "Escolha um modelo do Hugging Face com o tamanho publicado." };
    }
    const remembered = Math.max(0, Math.min(12, Math.floor(Number(data?.remembered) || 0)));
    const total = Math.max(1, Math.min(12, Math.floor(Number(data?.total) || 6)));
    const steps = Math.max(0, Math.floor(Number(data?.steps) || 0));
    const slug = baseId.split("/")[1] || baseId;
    const name = `${slug} · mesmo tamanho`;
    const sql = await getSql();
    const id = crypto.randomUUID();
    await sql`
      insert into versions (id, user_id, base_id, base_params, name, method, remembered, total, steps)
      values (
        ${id},
        ${context.userId},
        ${baseId},
        ${baseParams},
        ${name},
        ${"SFT no mesmo número de parâmetros. A prova desta máquina corre nas lições do Folio."},
        ${remembered},
        ${total},
        ${steps}
      )
    `;
    return { ok: true as const, id, name };
  });
