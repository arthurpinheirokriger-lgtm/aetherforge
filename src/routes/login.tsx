import { createFileRoute } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { SignInButtons } from "@/lib/auth/gates";

export const Route = createFileRoute("/login")({ component: Login });

function Login() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm place-items-center px-4">
      <div className="w-full">
        <p className="text-xs font-medium tracking-widest text-muted uppercase">Folio</p>
        <h1 className="mt-2 font-display text-5xl leading-none">Entrar</h1>
        <p className="mt-3 text-sm text-pretty text-muted">
          A mesa guarda a sua máquina e as versões que ela publica. O modelo aberto continua do mesmo tamanho.
        </p>
        <div className="mt-6">
          <SignInButtons />
        </div>
        <Link to="/" className="mt-6 inline-block text-sm text-muted">
          Voltar ao caderno
        </Link>
      </div>
    </main>
  );
}
