{
  description = "Evoker";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Rust for every computer a release is for.
    rust-overlay = { url = "github:oxalica/rust-overlay"; inputs.nixpkgs.follows = "nixpkgs"; };
  };

  outputs = { self, nixpkgs, rust-overlay }: let
    forAllSystems = nixpkgs.lib.genAttrs [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ];
  in {
    devShells = forAllSystems (system: let
      pkgs = nixpkgs.legacyPackages.${system};
    in {
      default = pkgs.mkShell {
        name = "evoker";
        packages = with pkgs; [ cargo rustc clippy rustfmt nodejs git gitleaks tlaplus ]
          ++ lib.optional stdenv.hostPlatform.isLinux bubblewrap;
        # Evoker checks formal models with this. A build keeps where it is.
        EVOKER_TLC = "${pkgs.tlaplus}/bin/tlc";
        # The commit hook keeps secrets out.
        shellHook = ''
          if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
            git config core.hooksPath .githooks
          fi
        '';
      };
      # Builds the programs people download (`release/build.sh`), from Linux for all of them.
      release = let
        rust = (rust-overlay.lib.mkRustBin { } pkgs).stable.latest.minimal.override {
          targets = [ "x86_64-unknown-linux-musl" "aarch64-unknown-linux-musl" "aarch64-apple-darwin" "x86_64-apple-darwin" ];
        };
      in pkgs.mkShell {
        name = "evoker-release";
        packages = with pkgs; [ rust cargo-zigbuild zig nodejs rcodesign file ];
        TLA_TOOLS = "${pkgs.tlaplus}/share/java/tla2tools.jar";
      };
    });
  };
}
