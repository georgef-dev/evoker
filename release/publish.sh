#!/usr/bin/env bash
# Puts what build.sh made on GitHub, as the release of the version in core/Cargo.toml.
set -euo pipefail
cd "$(dirname "$0")/.."
version=v$(sed -n 's/^version = "\(.*\)"/\1/p' core/Cargo.toml | head -1)
if [ -n "${GITHUB_REF_NAME:-}" ] && [ "$GITHUB_REF_NAME" != "$version" ]; then
  echo "the tag is $GITHUB_REF_NAME, but core/Cargo.toml says $version" >&2; exit 1
fi
# What is new, from CHANGELOG.md. Without a part for this version there is no release.
notes=$(node site/changelog.mjs "${version#v}")
(cd release/out && sha256sum --check --quiet SHA256SUMS)
for one in linux-x86_64 linux-aarch64 macos-aarch64 macos-x86_64; do
  [ -f "release/out/evoker-$one.tar.gz" ] || { echo "there is none for $one" >&2; exit 1; }
done
gh release create "$version" release/out/evoker-*.tar.gz release/out/SHA256SUMS --target "$(git rev-parse HEAD)" \
  --title "Evoker ${version#v}" --notes "$notes"
