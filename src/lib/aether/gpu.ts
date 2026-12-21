export type ProviderId = "runpod" | "lambda" | "vast" | "together" | "ssh";

export const PROVIDERS: ProviderId[] = ["runpod", "lambda", "vast", "together", "ssh"];

export type ProbeResult = { verified: boolean; detail: string };

export function isProvider(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDERS.includes(value as ProviderId);
}

export function decideJob(verifiedGpu: boolean): { status: "fila" | "recusado"; note: string } {
  if (!verifiedGpu) return { status: "recusado", note: "Recusado — sem GPU/chave" };
  return { status: "fila", note: "Na fila. Nenhum treino rodou daqui, então não há perda." };
}

export function interpretHttp(status: number): ProbeResult {
  if (status >= 200 && status < 300) return { verified: true, detail: `O provedor respondeu ${status}.` };
  if (status === 401 || status === 403) return { verified: false, detail: `Chave recusada (${status}).` };
  return { verified: false, detail: `O provedor respondeu ${status}.` };
}

export function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (name === "localhost" || name.endsWith(".local") || name.endsWith(".internal") || name === "0.0.0.0" || name === "::1") {
    return true;
  }
  const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(name);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isPublicHttps(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (!url.hostname || url.username || url.password) return false;
  return !isPrivateHost(url.hostname);
}

export function sshHost(endpoint: string): string | null {
  const trimmed = endpoint.trim().replace(/^ssh:\/\//, "");
  const afterUser = trimmed.includes("@") ? (trimmed.split("@").pop() ?? "") : trimmed;
  const host = afterUser.split(":")[0]?.split("/")[0]?.trim().toLowerCase() ?? "";
  if (!host || host.includes(" ") || host.includes("@")) return null;
  return host;
}
