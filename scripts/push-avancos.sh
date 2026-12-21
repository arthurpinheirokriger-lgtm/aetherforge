#!/bin/sh
# Commits the model's saved progress and pushes it. No-op when nothing changed.
cd /workspace || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
git remote get-url origin >/dev/null 2>&1 || exit 0
mkdir -p avancos
git add avancos
if git diff --cached --quiet; then
  exit 0
fi
git commit -m "Avanço do modelo" >/dev/null
git push origin HEAD >/dev/null
