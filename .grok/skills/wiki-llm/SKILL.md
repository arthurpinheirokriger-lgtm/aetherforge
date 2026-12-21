---
name: wiki-llm
description: >
  Build or extend programs that train a small language model on Wikipedia text.
  Use whenever the user mentions training, finetuning, pretraining, or teaching
  an LLM, GPT, transformer, or language model on Wikipedia, Wikimedia, a wiki
  dump, or encyclopedia articles — including browser labs, tiny GPTs, next-token
  trainers, and corpus builders. Use it even if they only say "modelo com a
  Wikipédia", "train on wiki", or ask for training code without naming a skill.
---

# Wikipedia small-LM trainer

Ship a program that **really trains** (forward, cross-entropy, backward, optimizer)
on plaintext from Wikipedia. Do not call a hosted chat model and pretend that is
training. Do not download a full dump unless the user explicitly asks for an
offline pipeline and the environment can store it.

Read `references/model.md` before writing the net. Read `references/wikipedia.md`
before fetching pages.

## Choose the runtime

Default to an **interactive lab** the user can run immediately:

- Search and add Wikipedia articles (Portuguese and English).
- Train a character-level decoder-only transformer in a Web Worker so the page
  stays responsive.
- Show step, loss, perplexity, parameter count, and a generated sample.

Offer a later offline path (Wikimedia dumps, BPE, GPU) only as a documented
extension — do not block the first version on it. Say, in the product, that the
model has seen **only the articles in the notebook**, not Wikipedia at large.

## Data rules

- Fetch plaintext with the MediaWiki `query` API (`list=search`, `prop=extracts`,
  `explaintext=1`). Send a descriptive `User-Agent`. Cap each article and the
  whole corpus (see `references/wikipedia.md`).
- Proxy the fetch on the server when the app is a web product, so the browser
  does not depend on CORS.
- Keep extracts, titles, and the chosen language in local storage when there are
  no accounts. Do not add auth or a database just to remember a corpus.
- Collapse characters that appear once if the alphabet would exceed 256 symbols.
  Rebuild the model when the alphabet changes. Tell the user training restarts.

## Model rules

Use the contract in `references/model.md`: tied token embeddings, causal
multi-head attention, pre-norm residual blocks, GELU MLP, mean cross-entropy,
AdamW, global grad clip. The browser model uses context 64 and microbatch 1 so
one short fact fits in memory and a step stays interactive. Six written lessons
about how an LLM works are appended to every run, rehearsed when missed, and
shown in an update panel. That recall is not general understanding.

Generation is sampled from the model’s own logits (temperature, top-k). Never
fill the sample box with the source article or with text from another model.

## Product shape (when building a UI)

- Search is a subject research: up to six branches, each listing at most 1000
  article titles from that category tree. Say the real count. Do not pretend a
  short category has 1000 pages, and do not pretend the browser trained on a
  thousand full articles just because their titles are listed.
- Primary actions: search, add, train / pause, reset weights.
- Training run is limited by the user: an optional step count (**vezes**, uncapped;
  empty means until pause), a speed they type (steps per cycle, not a fixed 1×/2×/4×), and an
  optional time budget. Stop at the first limit reached. Default the loss chart
  to appear when the run stops (or when the user asks to look); live chart
  updates are opt-in, because sampling and redrawing slow the steps. Do not let
  the model pick new articles until the user asks.
- Let the user download the real weights (alphabet, step, Adam state). Do not put
  Wikipedia text in that file. A 1-billion-character slice and a 24 GB M5 Pro
  fit are calculated and labeled as estimates, never as a run this browser did.
- Before a run, time a few real steps and set the pace from that, so the machine
  stays busy without blocking pause. Show next-word accuracy on the notebook as
  a percentage. That number is not general intelligence. On a miss, take a few
  extra steps on that word (capped). Do not insert an error phrase into the
  corpus — the model would learn to emit it.
- Empty, loading, and error states for search and for a notebook that is too
  short to train.
- Plain language about scale. No claim that the model “knows Wikipedia”.
- UI copy in the user’s language. Technical identifiers stay short (`Folio` is
  the default product name if they did not name one).

## Acceptance

Before calling the work done:

1. A repeating synthetic string drops loss clearly within a few dozen steps
   (guard this with a test, not a screenshot).
2. A Wikipedia article can be added and a training step runs without freezing
   the page.
3. The sample contains only characters from the training alphabet and changes
   as steps increase.
4. Loss that becomes NaN stops the run and asks for a reset.

## Example

**Example 1:**

Input: "Cria um programa que treina um LLM com a Wikipédia."

Output: a lab that searches pt.wikipedia, adds article plaintext, trains the
tiny causal transformer in a worker, and plots loss. Scope note in the UI:
only the selected articles are in the corpus. No full-dump pretraining, no
hosted-chat imitation.

**Example 2:**

Input: "Continue training, but English articles too."

Output: a language switch on search. Existing notebook rows keep their language.
The next run rebuilds the vocabulary from the combined text.
