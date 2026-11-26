{
  description = "Clears your Google Classroom lab backlog: draft, run, verify, typeset, approve, submit";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      each = f: nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (s: f nixpkgs.legacyPackages.${s});
      tools = pkgs: with pkgs; [ bun typst git unzip docker-client ];
    in {
      packages = each (pkgs: rec {
        node_modules = pkgs.stdenvNoCC.mkDerivation {
          name = "classroom-agent-node_modules";
          src = pkgs.lib.fileset.toSource { root = ./.; fileset = pkgs.lib.fileset.unions [ ./package.json ./bun.lock ]; };
          nativeBuildInputs = [ pkgs.bun pkgs.cacert ];
          buildPhase = "HOME=$TMPDIR bun install --frozen-lockfile --production --ignore-scripts --no-progress";
          installPhase = "mv node_modules $out";
          dontFixup = true;
          outputHashMode = "recursive";
          outputHash = "sha256-p9v9nluvkTCFklEwE5IUu53CVKzCRbtCrxb3Ij7xe/c=";
        };
        default = pkgs.writeShellApplication {
          name = "classroom-agent";
          runtimeInputs = tools pkgs;
          text = ''
            app=$(mktemp -d)
            trap 'rm -rf "$app"' EXIT
            cp -r --no-preserve=mode ${./src} "$app/src"
            cp -r --no-preserve=mode ${./runners} "$app/runners"
            ln -s ${node_modules} "$app/node_modules"
            export TYPST_FONT_PATHS=${pkgs.liberation_ttf}/share/fonts
            bun "$app/src/''${1:-serve}.ts" "''${@:2}"
          '';
        };
      });
      devShells = each (pkgs: { default = pkgs.mkShell { packages = tools pkgs ++ [ pkgs.liberation_ttf ]; }; });
    };
}
