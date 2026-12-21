"""Baixa um caderno grande da Wikipédia em português para o programa."""

import json
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

UA = "Folio/1.0 (https://github.com/arthurpinheirokriger-lgtm/folio; educational trainer)"
HOST = "https://pt.wikipedia.org/w/api.php"
OUT = Path("/workspace/public/caderno/artigos.json")
TEXT = Path("/tmp/folio-caderno.txt")
MAX_ARTICLES = 120
QUERIES = [
    "Brasil",
    "ciência",
    "história do Brasil",
    "matemática",
    "física",
    "biologia",
    "geografia",
    "astronomia",
    "química",
    "literatura brasileira",
    "música",
    "filosofia",
    "computação",
    "língua portuguesa",
    "Terra",
    "Sol",
    "Lua",
    "água",
    "energia",
    "Amazônia",
    "Oceano Atlântico",
    "aprendizado de máquina",
    "democracia",
    "clima",
]
CATEGORIES = [
    "Categoria:Ciências",
    "Categoria:História do Brasil",
    "Categoria:Geografia do Brasil",
    "Categoria:Matemática",
    "Categoria:Astronomia",
    "Categoria:Física",
    "Categoria:Biologia",
]


def get(params: dict) -> dict:
    url = HOST + "?" + urllib.parse.urlencode({**params, "format": "json", "utf8": "1"})
    last = "falha"
    for attempt in range(4):
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Api-User-Agent": UA, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                body = res.read()
        except Exception as error:
            last = str(error)
            time.sleep(0.4 * (attempt + 1))
            continue
        text = body.decode("utf-8", "replace")
        if text.startswith("You are making too many") or "maxlag" in text[:80]:
            time.sleep(0.6 * (attempt + 1))
            last = "pausa"
            continue
        return json.loads(text)
    raise RuntimeError(last)


def clean(value: str) -> str:
    return " ".join(value.replace("\xa0", " ").split()) if False else value.replace("\xa0", " ").replace("\r", "").strip()


def titles_from_search(query: str) -> list[str]:
    data = get({"action": "query", "list": "search", "srsearch": query, "srlimit": "8", "srprop": "size"})
    return [hit["title"] for hit in data.get("query", {}).get("search", [])]


def titles_from_category(title: str) -> list[str]:
    data = get(
        {
            "action": "query",
            "list": "categorymembers",
            "cmtitle": title,
            "cmnamespace": "0",
            "cmtype": "page",
            "cmlimit": "12",
        }
    )
    return [hit["title"] for hit in data.get("query", {}).get("categorymembers", [])]


def fetch_article(title: str) -> dict | None:
    data = get(
        {
            "action": "query",
            "prop": "extracts",
            "explaintext": "1",
            "redirects": "1",
            "titles": title,
        }
    )
    pages = data.get("query", {}).get("pages", {})
    page = next(iter(pages.values()), None)
    if not page or page.get("missing") or not page.get("extract"):
        return None
    extract = clean(page["extract"])
    if len(extract) < 400:
        return None
    return {"title": page.get("title") or title, "pageid": int(page.get("pageid") or 0), "extract": extract, "lang": "pt"}


def main() -> None:
    seen: list[str] = []
    used: set[str] = set()
    jobs = [("s", q) for q in QUERIES] + [("c", c) for c in CATEGORIES]
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {pool.submit(titles_from_search if kind == "s" else titles_from_category, name): name for kind, name in jobs}
        for fut in as_completed(futs):
            try:
                found = fut.result()
            except Exception as error:
                print("lista", futs[fut], error)
                continue
            for title in found:
                key = title.casefold()
                if key in used:
                    continue
                used.add(key)
                seen.append(title)
    print("titulos", len(seen))
    articles: list[dict] = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(fetch_article, title) for title in seen]
        for fut in as_completed(futs):
            if len(articles) >= MAX_ARTICLES:
                break
            try:
                article = fut.result()
            except Exception as error:
                print("artigo", error)
                continue
            if article:
                articles.append(article)
    articles.sort(key=lambda row: row["title"].casefold())
    articles = articles[:MAX_ARTICLES]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {"version": 1, "articles": articles}
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    chunks = [f"{row['title']}\n{row['extract'].strip()}" for row in articles]
    TEXT.write_text("\n\n".join(chunks) + "\n", encoding="utf-8")
    chars = sum(len(row["extract"]) for row in articles)
    print("artigos", len(articles), "caracteres", chars, "json", OUT.stat().st_size)


if __name__ == "__main__":
    main()
