import { lookup } from "node:dns/promises";
import { connect } from "node:net";
import { interpretHttp, isPrivateHost, isPublicHttps, sshHost, type ProbeResult, type ProviderId } from "./gpu.ts";

const OFFICIAL: Record<Exclude<ProviderId, "ssh">, string> = {
  runpod: "https://api.runpod.io/v2/pods",
  lambda: "https://cloud.lambda.ai/api/v1/instances",
  vast: "https://console.vast.ai/api/v0/users/current/",
  together: "https://api.together.xyz/v1/models",
};

async function hostIsPublic(host: string): Promise<boolean> {
  if (isPrivateHost(host)) return false;
  try {
    const found = await lookup(host);
    return !isPrivateHost(found.address);
  } catch {
    return false;
  }
}

async function probeAddress(endpoint: string): Promise<string> {
  if (!isPublicHttps(endpoint)) return "Endereço guardado não foi chamado (só https público).";
  const url = new URL(endpoint);
  if (!(await hostIsPublic(url.hostname))) return "Endereço guardado não foi chamado (rede local).";
  try {
    const response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(4000) });
    return `Endereço guardado respondeu ${response.status}.`;
  } catch {
    return "Endereço guardado não alcançou.";
  }
}

function probeSsh(endpoint: string): Promise<string> {
  const host = sshHost(endpoint);
  if (!host || isPrivateHost(host)) return Promise.resolve("Endereço SSH recusado.");
  return hostIsPublic(host).then(
    (ok) =>
      new Promise((resolve) => {
        if (!ok) {
          resolve("Endereço SSH recusado.");
          return;
        }
        const socket = connect({ host, port: 22, timeout: 4000 });
        const finish = (detail: string) => {
          socket.destroy();
          resolve(detail);
        };
        socket.once("connect", () => finish("A porta 22 abriu. GPU não confirmada."));
        socket.once("timeout", () => finish("A porta 22 não respondeu."));
        socket.once("error", () => finish("Não alcançou a porta 22."));
      }),
  );
}

async function probeOfficial(provider: Exclude<ProviderId, "ssh">, key: string): Promise<ProbeResult> {
  try {
    const response = await fetch(OFFICIAL[provider], {
      method: "GET",
      headers: { authorization: `Bearer ${key}` },
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
    });
    return interpretHttp(response.status);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Não alcançou o provedor.";
    return { verified: false, detail: message };
  }
}

export async function probeConnection(input: { provider: ProviderId; endpoint: string; key: string }): Promise<ProbeResult> {
  const address = await probeAddress(input.endpoint);
  if (input.provider === "ssh") {
    const ssh = await probeSsh(input.endpoint);
    return { verified: false, detail: `${ssh} ${address}`.trim() };
  }
  if (input.key.trim().length < 8) {
    return { verified: false, detail: `Recusado — sem chave. ${address}`.trim() };
  }
  const auth = await probeOfficial(input.provider, input.key.trim());
  return { verified: auth.verified, detail: `${auth.detail} ${address}`.trim() };
}
