import { createRouter } from "@tanstack/react-router";
import { AppErrorComponent } from "@/lib/error-component";
import { portIdPrefix, previewPathRewrite } from "@/lib/preview-path-prefix";
import { routeTree } from "./routeTree.gen";

function MissingPage() {
  const prefix = typeof window === "undefined" ? "" : (portIdPrefix(window.location.pathname) ?? "");
  return (
    <main className="mx-auto max-w-lg px-4 py-16">
      <p className="text-xs font-medium tracking-widest text-muted uppercase">Folio</p>
      <h1 className="mt-2 font-display text-4xl leading-none">Essa página não está aqui</h1>
      <p className="mt-3 text-sm text-muted">O caderno continua no começo.</p>
      <a
        href={`${prefix}/`}
        className="mt-6 inline-flex h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
      >
        Abrir o caderno
      </a>
    </main>
  );
}

export function getRouter() {
  return createRouter({
    routeTree,
    rewrite: previewPathRewrite(),
    defaultErrorComponent: AppErrorComponent,
    defaultNotFoundComponent: MissingPage,
  });
}
