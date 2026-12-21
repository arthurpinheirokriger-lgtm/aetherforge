import type { ForgeModel } from "@/lib/forge/types";

const UA = "FolioForja/1.0 (educational model desk)";

type ListRow = {
  id?: string;
  downloads?: number;
  likes?: number;
  tags?: string[];
};

type Info = {
  safetensors?: { total?: number };
  tags?: string[];
};

export function licenseOf(tags: string[] | undefined): string {
  const tag = (tags ?? []).find((item) => item.startsWith("license:"));
  return tag ? tag.slice("license:".length) : "não informada";
}

export type WeightFile = { name: string; bytes: number };

const FILE_OK = /\.(safetensors|bin|gguf|json|txt|md)$/i;

export async function listModelFiles(id: string): Promise<WeightFile[]> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(id)) throw new Error("Modelo inválido.");
  const response = await fetch(`https://huggingface.co/api/models/${id}/tree/main`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`O Hugging Face não listou os arquivos (${response.status}).`);
  const rows = (await response.json()) as Array<{ type?: string; path?: string; size?: number }>;
  return rows
    .filter((row) => row.type === "file" && row.path && FILE_OK.test(row.path) && !row.path.includes(".."))
    .map((row) => ({ name: row.path as string, bytes: row.size ?? 0 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 8);
}

export function weightUrl(id: string, name: string): string {
  const file = name.split("/").map(encodeURIComponent).join("/");
  return `https://huggingface.co/${id}/resolve/main/${file}?download=1`;
}

export function paramsOf(info: Info): number | null {
  const total = info.safetensors?.total;
  return typeof total === "number" && total > 0 ? total : null;
}

export async function searchModels(query: string): Promise<ForgeModel[]> {
  const q = query.trim().slice(0, 80) || "smollm";
  const url = new URL("https://huggingface.co/api/models");
  url.searchParams.set("search", q);
  url.searchParams.set("filter", "text-generation");
  url.searchParams.set("sort", "downloads");
  url.searchParams.set("direction", "-1");
  url.searchParams.set("limit", "12");
  const response = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`O Hugging Face não respondeu (${response.status}).`);
  const rows = (await response.json()) as ListRow[];
  const picked = rows
    .filter((row) => row.id && !/gguf|awq|gptq/i.test(row.id))
    .slice(0, 4);
  const models = await Promise.all(
    picked.map(async (row): Promise<ForgeModel> => {
      const id = row.id as string;
      let params: number | null = null;
      let tags = row.tags;
      try {
        const infoResponse = await fetch(`https://huggingface.co/api/models/${id}`, {
          headers: { "User-Agent": UA, Accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        });
        if (infoResponse.ok) {
          const info = (await infoResponse.json()) as Info;
          params = paramsOf(info);
          tags = info.tags ?? tags;
        }
      } catch {
        params = null;
      }
      return {
        id,
        downloads: row.downloads ?? 0,
        likes: row.likes ?? 0,
        license: licenseOf(tags),
        params,
      };
    }),
  );
  return models.sort((a, b) => (a.params ?? Number.MAX_SAFE_INTEGER) - (b.params ?? Number.MAX_SAFE_INTEGER));
}
