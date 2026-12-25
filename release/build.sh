#!/usr/bin/env bash
# Builds what people download, for every computer there is a release for, into release/out.
#   nix develop .#release --command release/build.sh [target ...]
set -euo pipefail
cd "$(dirname "$0")/.."
out=$PWD/release/out
targets=("$@")
[ ${#targets[@]} -gt 0 ] || targets=(x86_64-unknown-linux-musl aarch64-unknown-linux-musl aarch64-apple-darwin x86_64-apple-darwin)
mkdir -p "$out"

(cd core/client && npm ci --silent --no-audit --no-fund && npx tsc && npx vite build --logLevel warn)
touch core/src/web.rs
node release/notices.mjs > "$out/NOTICES"

# So that nothing of the computer that builds is in it.
unset EVOKER_TLC
export RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$PWD=/evoker"
version=$(sed -n 's/^version = "\(.*\)"/\1/p' core/Cargo.toml | head -1)

for target in "${targets[@]}"; do
  case $target in
    x86_64-*linux*) name=linux-x86_64 ;;
    aarch64-*linux*) name=linux-aarch64 ;;
    aarch64-apple*) name=macos-aarch64 ;;
    x86_64-apple*) name=macos-x86_64 ;;
    *) echo "no release for $target" >&2; exit 1 ;;
  esac
  (cd core && cargo zigbuild --quiet --release --locked --target "$target" --target-dir target/release-for)
  made=$(mktemp -d)
  mkdir "$made/evoker"
  cp "core/target/release-for/$target/release/evoker" "$made/evoker/"
  # Macs only start what is signed. This signs it as nobody's.
  case $target in *apple*) rcodesign sign "$made/evoker/evoker" >/dev/null 2>&1 ;; esac
  cp LICENSE "$out/NOTICES" "$made/evoker/"
  install -m 644 "$TLA_TOOLS" "$made/evoker/tla2tools.jar"
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$made" -czf "$out/evoker-$name.tar.gz" evoker
  rm -r "$made"
  echo "evoker $version for $name"
done
(cd "$out" && sha256sum evoker-*.tar.gz > SHA256SUMS)
