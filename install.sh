#!/bin/sh
# Installs Evoker, or updates it:   curl -fsSL https://evoker.run/install.sh | sh
# It needs no root, and puts two files in ~/.local. EVOKER_VERSION=v0.1.0 picks a version,
# EVOKER_PREFIX another place than ~/.local, and EVOKER_FROM another address or folder to take it from.
set -eu

main() {
  case "$(uname -s)" in
    Linux) system=linux ;;
    Darwin) system=macos ;;
    *) stop "there is no Evoker for $(uname -s). On Windows, use it inside WSL 2" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) kind=x86_64 ;;
    aarch64 | arm64) kind=aarch64 ;;
    *) stop "there is no Evoker for this kind of processor ($(uname -m))" ;;
  esac
  # A shell that runs as if on an Intel Mac says so on every Mac.
  if [ "$system" = macos ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then kind=aarch64; fi

  prefix=${EVOKER_PREFIX:-$HOME/.local}
  version=${EVOKER_VERSION:-latest}
  if [ "$version" = latest ]; then where=latest/download; else where=download/$version; fi
  from=${EVOKER_FROM:-https://github.com/georgef-dev/evoker/releases/$where}
  file=evoker-$system-$kind.tar.gz

  made=$(mktemp -d)
  trap 'rm -rf "$made"' EXIT
  say "Getting Evoker for $system on $kind"
  get "$from/$file" "$made/$file"
  get "$from/SHA256SUMS" "$made/SHA256SUMS"
  is_whole "$made" "$file" || stop "what came is not what was released. Nothing was installed"
  tar -xzf "$made/$file" -C "$made"

  mkdir -p "$prefix/bin" "$prefix/share/evoker"
  chmod 700 "$prefix/share/evoker"
  # Moved into place, so that one that runs keeps running until it is started again.
  for one in LICENSE NOTICES tla2tools.jar; do put "$made/evoker/$one" "$prefix/share/evoker/$one" 644; done
  put "$made/evoker/evoker" "$prefix/bin/evoker" 755
  say "Installed $("$prefix/bin/evoker" --version) in $prefix/bin"

  case ":$PATH:" in
    *":$prefix/bin:"*) call=evoker ;;
    *)
      call=$prefix/bin/evoker
      say "$prefix/bin is not on your PATH. Until it is, write $call"
      ;;
  esac
  printf '\n'
  if "$prefix/bin/evoker" check; then
    printf '\nStart it, now and with this computer:   %s service\nOr only now, in this window:            %s\n' "$call" "$call"
  else
    printf '\nThen look again with:   %s check\n' "$call"
  fi
}

say() { printf '%s\n' "$*"; }
stop() { printf 'Evoker was not installed: %s.\n' "$*" >&2; exit 1; }

get() {
  case $1 in
    http://* | https://*)
      if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 2 -o "$2" "$1" || stop "$1 did not come"
      elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1" || stop "$1 did not come"
      else stop "it needs curl or wget"; fi
      ;;
    *) cp "$1" "$2" || stop "$1 is not there" ;;
  esac
}

is_whole() {
  want=$(awk -v file="$2" '$2 == file { print $1 }' "$1/SHA256SUMS")
  if command -v sha256sum >/dev/null 2>&1; then have=$(sha256sum "$1/$2"); else have=$(shasum -a 256 "$1/$2"); fi
  [ -n "$want" ] && [ "$want" = "${have%% *}" ]
}

put() {
  cp "$1" "$2.new"
  chmod "$3" "$2.new"
  mv -f "$2.new" "$2"
}

# Last, so that half of this file does nothing.
main
