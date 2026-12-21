import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/modelo")({
  server: {
    handlers: {
      GET: async () => {
        const file = join(process.cwd(), "avancos", "programa", "modelo.pt");
        if (!existsSync(file)) {
          return new Response("Ainda não há modelo do programa.", { status: 404 });
        }
        const bytes = readFileSync(file);
        return new Response(bytes, {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Disposition": "attachment; filename=\"forja-modelo.pt\"",
          },
        });
      },
    },
  },
});
