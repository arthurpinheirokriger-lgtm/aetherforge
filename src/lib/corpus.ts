import type { WikiArticle } from "@/lib/wiki";

export const MIN_CORPUS = 80;

export function corpusText(articles: WikiArticle[]): string {
  return articles.map((article) => `${article.title}\n${article.extract.trim()}`).join("\n\n");
}

export function isArticle(value: unknown): value is WikiArticle {
  if (!value || typeof value !== "object") return false;
  const row = value as WikiArticle;
  return (
    (row.lang === "pt" || row.lang === "en") &&
    typeof row.title === "string" &&
    typeof row.extract === "string" &&
    typeof row.pageid === "number" &&
    row.title.length > 0 &&
    row.extract.length > 0
  );
}
