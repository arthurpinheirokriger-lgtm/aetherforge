# Wikipedia plaintext

Hosts: `https://pt.wikipedia.org` and `https://en.wikipedia.org`.

User-Agent (required by Wikimedia):

```text
FolioWikiTrainer/1.0 (educational mini-LM lab)
```

## Search

A research query opens subject groups, not a flat list of eight hits.

- Search categories (`srnamespace=14`) for the query.
- Split the hub into branches. Prefer an outline category such as “Áreas da …”
  or “Fields of …” when it exists.
- Keep up to six branches, largest first. Skip maintenance categories.
- Load article titles for the first branch immediately, up to 1000, walking
  subcategories with a hard cap of eight API calls. Other branches load when
  the user opens them.
- If there is no category, fall back to twenty article hits in one group.

The notebook stores the full plaintext of each added article. A group list is
titles. Adding a whole group fetches those articles one by one.

## Article

`GET /w/api.php`

- `action=query`
- `prop=extracts`
- `explaintext=1`
- `exchars=5000`
- `redirects=1`
- `titles` = exact title from search

Read `query.pages`, skip `missing` or empty extracts. Normalize NBSP, collapse
repeated spaces and blank lines, trim. Keep the full plaintext. The notebook
does not cut the stored text.

Timeouts around 12 seconds. Surface a short error. Do not retry in a loop.

## Notebook row

```ts
type Article = {
  title: string;
  pageid: number;
  extract: string;
  lang: "pt" | "en";
};
```

De-duplicate on `(lang, pageid)`.
