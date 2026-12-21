import assert from "node:assert/strict";
import { decideJob, interpretHttp, isPrivateHost, isPublicHttps, sshHost } from "./gpu.ts";

const refused = decideJob(false);
assert.equal(refused.status, "recusado");
assert.equal(refused.note, "Recusado — sem GPU/chave");

const queued = decideJob(true);
assert.equal(queued.status, "fila");
assert.equal(queued.note.includes("não há perda"), true);

assert.equal(interpretHttp(200).verified, true);
assert.equal(interpretHttp(401).verified, false);
assert.equal(interpretHttp(403).detail, "Chave recusada (403).");
assert.equal(interpretHttp(500).verified, false);

assert.equal(isPrivateHost("127.0.0.1"), true);
assert.equal(isPrivateHost("10.1.2.3"), true);
assert.equal(isPrivateHost("192.168.0.8"), true);
assert.equal(isPrivateHost("169.254.169.254"), true);
assert.equal(isPrivateHost("localhost"), true);
assert.equal(isPublicHttps("http://api.together.xyz/v1/models"), false);
assert.equal(isPublicHttps("https://127.0.0.1/secret"), false);
assert.equal(isPublicHttps("https://api.together.xyz/v1/models"), true);
assert.equal(sshHost("ssh://trainer@gpu.example.com"), "gpu.example.com");
assert.equal(sshHost("root@10.0.0.4"), "10.0.0.4");
