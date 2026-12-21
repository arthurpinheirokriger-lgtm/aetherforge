"""Treina um modelo de verdade nesta máquina, fora do navegador."""

import argparse
import json
import os
import time
from pathlib import Path

import torch
import torch.nn as nn
import torch.nn.functional as F

CONTEXT = 64
DIM = 256
LAYERS = 4
HEADS = 4


def write_status(path: Path, payload: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload), encoding="utf-8")
    tmp.replace(path)


class Attention(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.heads = HEADS
        self.head = DIM // HEADS
        self.qkv = nn.Linear(DIM, 3 * DIM)
        self.proj = nn.Linear(DIM, DIM)
        self.register_buffer("mask", torch.tril(torch.ones(CONTEXT, CONTEXT)).view(1, 1, CONTEXT, CONTEXT))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b, t, _ = x.shape
        qkv = self.qkv(x).reshape(b, t, 3, self.heads, self.head).permute(2, 0, 3, 1, 4)
        q, k, v = qkv[0], qkv[1], qkv[2]
        att = (q @ k.transpose(-2, -1)) * (self.head**-0.5)
        att = att.masked_fill(self.mask[:, :, :t, :t] == 0, float("-inf"))
        y = torch.softmax(att, dim=-1) @ v
        y = y.transpose(1, 2).reshape(b, t, DIM)
        return self.proj(y)


class Block(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.norm1 = nn.LayerNorm(DIM)
        self.attn = Attention()
        self.norm2 = nn.LayerNorm(DIM)
        self.mlp = nn.Sequential(nn.Linear(DIM, 4 * DIM), nn.GELU(), nn.Linear(4 * DIM, DIM))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = x + self.attn(self.norm1(x))
        return x + self.mlp(self.norm2(x))


class ForjaModel(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.embed = nn.Embedding(256, DIM)
        self.blocks = nn.ModuleList(Block() for _ in range(LAYERS))
        self.norm = nn.LayerNorm(DIM)
        self.head = nn.Linear(DIM, 256, bias=False)

    def forward(self, ids: torch.Tensor) -> torch.Tensor:
        x = self.embed(ids)
        for block in self.blocks:
            x = block(x)
        return self.head(self.norm(x))


def batches(data: torch.Tensor, steps: int):
    need = len(data) - CONTEXT - 1
    if need < 1:
        raise SystemExit("Texto curto demais para o programa.")
    for _ in range(steps):
        starts = torch.randint(0, need, (8,))
        x = torch.stack([data[s : s + CONTEXT] for s in starts])
        y = torch.stack([data[s + 1 : s + CONTEXT + 1] for s in starts])
        yield x, y


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--text", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--steps", type=int, default=30)
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    status = out / "estado.json"
    raw = Path(args.text).read_text(encoding="utf-8")
    raw = (raw.strip() + "\n") * 4
    data = torch.tensor([b for b in raw.encode("utf-8")], dtype=torch.long)
    model = ForjaModel()
    params = sum(p.numel() for p in model.parameters())
    opt = torch.optim.AdamW(model.parameters(), lr=3e-4)
    steps = max(1, min(args.steps, 200))
    write_status(status, {"state": "running", "step": 0, "steps": steps, "loss": None, "params": params})
    last = None
    first = None
    model.train()
    started = time.time()
    for step, (x, y) in enumerate(batches(data, steps), start=1):
        logits = model(x)
        loss = F.cross_entropy(logits.reshape(-1, 256), y.reshape(-1))
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        last = float(loss.item())
        if first is None:
            first = last
        if step == 1 or step == steps or step % 2 == 0:
            write_status(
                status,
                {
                    "state": "running",
                    "step": step,
                    "steps": steps,
                    "loss": round(last, 4),
                    "first": round(first, 4),
                    "params": params,
                    "seconds": round(time.time() - started, 1),
                },
            )
    torch.save(
        {"forja": 1, "dim": DIM, "layers": LAYERS, "heads": HEADS, "context": CONTEXT, "state": model.state_dict()},
        out / "modelo.pt",
    )
    write_status(
        status,
        {
            "state": "done",
            "step": steps,
            "steps": steps,
            "loss": None if last is None else round(last, 4),
            "first": None if first is None else round(first, 4),
            "params": params,
            "seconds": round(time.time() - started, 1),
            "file": "modelo.pt",
        },
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        out = os.environ.get("FORJA_STATUS")
        message = str(error)
        if out:
            write_status(Path(out), {"state": "error", "step": 0, "steps": 0, "loss": None, "params": 0, "error": message})
        raise
