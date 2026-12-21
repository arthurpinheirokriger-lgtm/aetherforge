import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFileRoute } from "@tanstack/react-router";

type Weights = { folio?: number; step?: number; weightsB64?: string };
type Bundle = { aether?: number; exam?: { version?: number; policy?: { prompt?: string }; items?: unknown }; model?: Weights };

export const Route = createFileRoute("/api/aether")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        if (raw.length < 32 || raw.length > 8_000_000) {
          return new Response("Checkpoint inválido.", { status: 400 });
        }
        let body: Bundle & Weights;
        try {
          body = JSON.parse(raw) as Bundle & Weights;
        } catch {
          return new Response("Checkpoint inválido.", { status: 400 });
        }
        const bundled = body.aether === 1;
        const model = bundled ? body.model : body;
        if (!model || model.folio !== 1 || typeof model.weightsB64 !== "string" || model.weightsB64.length < 32) {
          return new Response("Checkpoint inválido.", { status: 400 });
        }
        const version = bundled ? Number(body.exam?.version) : Number(model.step);
        if (!Number.isInteger(version) || version < 1 || version > 10_000) {
          return new Response("Passo inválido.", { status: 400 });
        }
        if (bundled && (typeof body.exam?.policy?.prompt !== "string" || !Array.isArray(body.exam.items))) {
          return new Response("Exame ausente no checkpoint.", { status: 400 });
        }
        const dir = join(process.cwd(), "avancos", "aether");
        mkdirSync(dir, { recursive: true });
        const name = bundled ? `versao-${version}.json` : `v${version}.json`;
        writeFileSync(join(dir, name), JSON.stringify(body));
        return Response.json({ ok: true, version });
      },
    },
  },
});
