{
  description = "Evoker";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Rust for every computer a release is for.
    rust-overlay = { url = "github:oxalica/rust-overlay"; inputs.nixpkgs.follows = "nixpkgs"; };
  };

  outputs = { self, nixpkgs, rust-overlay }: let
    forAllSystems = nixpkgs.lib.genAttrs [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ];
    # What checks formal models. It comes with an old Java, and is faster with this one.
    tools = pkgs: pkgs.tlaplus.override { jre8 = pkgs.jre_headless; };
  in {
    # `nix run` starts Evoker.
    packages = forAllSystems (system: let
      pkgs = nixpkgs.legacyPackages.${system};
      inherit (pkgs) lib stdenv;
      version = (lib.importTOML ./core/Cargo.toml).package.version;
      client = pkgs.buildNpmPackage {
        pname = "evoker-client";
        inherit version;
        src = ./core/client;
        npmDeps = pkgs.importNpmLock { npmRoot = ./core/client; };
        npmConfigHook = pkgs.importNpmLock.npmConfigHook;
        buildPhase = "npx tsc && npx vite build";
        installPhase = "cp -r dist $out";
      };
    in {
      default = pkgs.rustPlatform.buildRustPackage {
        pname = "evoker";
        inherit version;
        src = lib.fileset.toSource {
          root = ./.;
          fileset = lib.fileset.unions [ ./core/Cargo.toml ./core/Cargo.lock ./core/src ./core/client ./core/tests ./core/tla ./docs ];
        };
        sourceRoot = "source/core";
        cargoLock.lockFile = ./core/Cargo.lock;
        # Its crypto library and SQLite are built from source, as everywhere else.
        preBuild = "unset AWS_LC_SYS_USE_SYSTEM LIBSQLITE3_SYS_USE_PKG_CONFIG; cp -r ${client} client/dist";
        EVOKER_TLC = "${tools pkgs}/bin/tlc";
        nativeBuildInputs = [ pkgs.makeWrapper ];
        # They need a sandbox in the sandbox. `cargo test` runs them.
        doCheck = false;
        postInstall = ''
          wrapProgram $out/bin/evoker --suffix PATH : ${lib.makeBinPath ([ pkgs.git pkgs.nodejs ] ++ lib.optional stdenv.hostPlatform.isLinux pkgs.bubblewrap)}
        '';
        meta = { description = "Say what you want, and agents build it"; license = lib.licenses.asl20; mainProgram = "evoker"; };
      };
    });
    devShells = forAllSystems (system: let
      pkgs = nixpkgs.legacyPackages.${system};
      tlaplus = tools pkgs;
    in {
      default = pkgs.mkShell {
        name = "evoker";
        packages = with pkgs; [ cargo rustc clippy rustfmt nodejs git gitleaks ] ++ [ tlaplus ]
          ++ lib.optional stdenv.hostPlatform.isLinux bubblewrap;
        # Evoker checks formal models with this. A build keeps where it is.
        EVOKER_TLC = "${tlaplus}/bin/tlc";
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
