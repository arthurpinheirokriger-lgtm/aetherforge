import { createFileRoute } from "@tanstack/react-router";
import { isProvider } from "@/lib/aether/gpu";

export const Route = createFileRoute("/api/conexao")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: { provider?: unknown; endpoint?: unknown; key?: unknown };
        try {
          body = (await request.json()) as { provider?: unknown; endpoint?: unknown; key?: unknown };
        } catch {
          return new Response("Pedido inválido.", { status: 400 });
        }
        if (!isProvider(body.provider) || typeof body.endpoint !== "string") {
          return new Response("Pedido inválido.", { status: 400 });
        }
        const { probeConnection } = await import("@/lib/aether/probe");
        const result = await probeConnection({
          provider: body.provider,
          endpoint: body.endpoint.slice(0, 300),
          key: typeof body.key === "string" ? body.key.slice(0, 400) : "",
        });
        return Response.json(result);
      },
    },
  },
});
