{
  description = "Evoker";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }: let
    forAllSystems = nixpkgs.lib.genAttrs [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ];
  in {
    devShells = forAllSystems (system: let
      pkgs = nixpkgs.legacyPackages.${system};
    in {
      default = pkgs.mkShell {
        name = "evoker";
        packages = with pkgs; [ cargo rustc clippy rustfmt nodejs git gitleaks tlaplus ]
          ++ lib.optional stdenv.hostPlatform.isLinux bubblewrap;
        # The commit hook keeps secrets out.
        shellHook = ''
          if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
            git config core.hooksPath .githooks
          fi
        '';
      };
    });
  };
}
