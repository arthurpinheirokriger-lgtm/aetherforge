import { createFileRoute } from "@tanstack/react-router";
import { AetherApp } from "@/components/aether-app";
import { FolioApp } from "@/components/folio-app";
import { ForjaApp } from "@/components/forja-app";

export const Route = createFileRoute("/$")({
  component: function UnknownPath() {
    const { _splat } = Route.useParams();
    const path = String(_splat ?? "");
    if (/(^|\/)forja$/.test(path)) return <ForjaApp />;
    if (/(^|\/)folio$/.test(path)) return <FolioApp />;
    return <AetherApp />;
  },
});
