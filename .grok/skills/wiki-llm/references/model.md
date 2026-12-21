# Tiny causal transformer

Character-level decoder. One symbol = one Unicode code point after rare-character
collapse. No BPE in the browser lab (tokenizers hide the learning signal on a
tiny corpus).

## Shape (defaults)

| | |
| --- | --- |
| dim | 32 |
| heads | 4 (head dim 8) |
| layers | 2 |
| context | 32 |
| mlp | 4 × dim, GELU tanh approximation |
| microbatch | 2 independent crops per AdamW step |
| lr | 4e-3 |
| betas | 0.9, 0.95 |
| weight decay | 0.01 on matrices and embeddings, 0 on layer-norm and bias |
| grad clip | global norm 1 |
| init | Normal(0, 0.02); residual projections `0.02 / sqrt(2 * layers)` |

Norm is pre-norm, ε = 1e-5, mean over the feature axis (not Bessel-corrected).
Attention is causal. Scores are scaled by `1 / sqrt(head_dim)`. The output head
is tied to the token embedding (`logits = h @ Eᵀ`).

## Step

1. Concatenate articles as `title\nextract`, separated by a blank line.
2. Sample a crop of length `context + 1`. Inputs are `crop[:-1]`, targets `crop[1:]`.
3. Mean token cross-entropy. Softmax-fused gradient: `probs - one_hot`, averaged
   over tokens and then over the microbatch.
4. Positions are 0..T-1 inside the crop, both in training and when generating
   from a sliding window.

## Sampling

Temperature on logits, then top-k (default 30). Temperature near 0 is argmax.
The seed is the user’s prompt, or a short random slice of the corpus if the
prompt is empty. Return seed + continuation so the prompt is visible.

## What not to do

- Do not train on HTML, wikitext markup, or search snippets.
- Do not ship an untested backward pass. A loop on `"abracadabra "` must cut
  loss by a clear fraction in under 40 steps at a smaller spec if needed.
- Do not raise dim/layers until a step is still comfortable on a laptop
  (well under half a second). Responsiveness beats a deeper net that looks frozen.
