#!/usr/bin/env bash
# Puts the committed site/public on evoker.run: GitHub Pages serves the branch "pages".
set -euo pipefail
cd "$(dirname "$0")/.."
file() { printf '100644 blob %s\t%s\n' "$(git hash-object -w --stdin)" "$1"; }
tree=$({ git ls-tree HEAD:site/public; file .nojekyll </dev/null; echo evoker.run | file CNAME; } | git mktree)
commit=$(git commit-tree "$tree" -m "chore: the built website, from $(git rev-parse --short HEAD)")
git push --force origin "$commit:refs/heads/pages"
