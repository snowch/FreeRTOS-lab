#!/usr/bin/env bash
# Prepare exact standalone browser compiler/linker binaries and their
# corresponding source at the same distribution location. No remote compiler.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
assets="$(realpath -m "${1:-$root/site/assets}")"
sources="$(realpath -m "${2:-$root/site/sources}")"
cache="$(realpath -m "${3:-$root/.cache/browser-compiler}")"
mkdir -p "$assets" "$sources" "$cache"
pico=https://raw.githubusercontent.com/snowch/pico-embedded-lab/3204390144a83b2b142367d231aa943b90c448bf
riscv=https://raw.githubusercontent.com/snowch/riscv-assembly-lab/8e2877d5c5b91df478caf90541fe6faf018663e1
emscripten=https://raw.githubusercontent.com/emscripten-core/emscripten/d6f42310010ddec0753a69bab01a4b33aae255b7
revision=de6f179e17d804541d6984bb9f3237c7ec9a6b78
verify() {
  printf '%s  %s\n' "$1" "$2" | sha256sum --check -
}
fetch() {
  local url="$1" digest="$2" name="$3" destination="$4"
  if [[ ! -f "$cache/$name" ]]; then
    local temporary
    temporary="$(mktemp "$cache/.download.XXXXXXXX")"
    if ! curl -fSL --retry 2 "$url" -o "$temporary" || ! verify "$digest" "$temporary"; then
      rm -f "$temporary"
      return 1
    fi
    mv "$temporary" "$cache/$name"
  fi
  verify "$digest" "$cache/$name"
  cp "$cache/$name" "$destination"
}
# Exact Pico Embedded Lab TinyCC RV32 binary assets, build recipe and patch.
fetch "$pico/tools/compiler-assets/tcc-rv32.mjs" 34d13f79c8898b411fc9715309d091c8f29687d4fb3cf8b9e5f61e78b4f01d36 tcc-rv32.mjs "$assets/"
fetch "$pico/tools/compiler-assets/tcc-rv32.wasm" ebe42a3f1eded37e86ffd1a8b3f35ed4820d97769bf225a5af0c2cceb5c1821e tcc-rv32.wasm "$assets/"
fetch "$pico/tools/build-rv32-compiler.sh" dec02b3f1b18cd04efc4ce728b92d392b722dee52dcc1ef1c7e5267b22e1cda8 build-rv32-compiler.sh "$sources/"
fetch "$pico/tools/patches/tcc-rv32-correctness.patch" f245d4b90b57bb54bce8f6d3451a6e77c939cb877113f98f2ffa7a9bc131121f tcc-rv32-correctness.patch "$sources/"
# Generate the exact source archive from the upstream pinned Git tree, or use
# the previously verified archive. This includes all original licence notices.
if [[ ! -f "$cache/tcc-rv32-source.tar.gz" ]]; then
  checkout="$(mktemp -d "$cache/.tcc-source.XXXXXXXX")"
  trap 'rm -rf "$checkout"' EXIT
  git init -q "$checkout"
  git -C "$checkout" fetch --depth=1 https://github.com/sellicott/tcc-riscv32.git "$revision"
  [[ "$(git -C "$checkout" rev-parse FETCH_HEAD)" == "$revision" ]]
  git -C "$checkout" archive "$revision" | gzip -n > "$checkout/source.tar.gz"
  verify 77450cf1e9f787c9c2dcb97a83452e5e7f0f2e2b1c500d4e40d7c9f390590707 "$checkout/source.tar.gz"
  mv "$checkout/source.tar.gz" "$cache/tcc-rv32-source.tar.gz"
  rm -rf "$checkout"
  trap - EXIT
fi
verify 77450cf1e9f787c9c2dcb97a83452e5e7f0f2e2b1c500d4e40d7c9f390590707 "$cache/tcc-rv32-source.tar.gz"
cp "$cache/tcc-rv32-source.tar.gz" "$sources/"
tar -xOzf "$cache/tcc-rv32-source.tar.gz" COPYING > "$sources/COPYING-TCC"
verify 512d2d21b6b3384ba64781abb0208a1b87740bc31e2df48e2b206ddb7e4d5779 "$sources/COPYING-TCC"

# Exact GNU linker imported by Pico from its RISC-V Assembly Lab sibling.
# No assembler or other browser tool is needed: runtime/port assembly is
# prebuilt using the native cross compiler separately.
fetch "$riscv/site/vendor/binutils/ld-new.wasm" 6f6931033fdbb4d4c19274e138d88fa7b89a3f65f5febd9e4597037385dc20fc ld-new.wasm "$assets/"
fetch "$riscv/site/vendor/binutils/riscv64-linux-gnu-ld.js" d7f070c408969f00e5ea2627c75cfc80942b6a74050737e69da2542795217e9f riscv64-linux-gnu-ld.js "$sources/"
fetch "$riscv/site/vendor/binutils/COPYING3" 3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986 COPYING3 "$sources/"
fetch "$riscv/site/vendor/binutils/LICENSE-riscv-online-asm" cdb0dfebeaec18c75390cfe4d44a45988d9f42c9e69cdcdde1fe6915d16df90d LICENSE-riscv-online-asm "$sources/"
fetch "$riscv/site/sources/binutils-2.46.0.tar.xz" d75a94f4d73e7a4086f7513e67e439e8fcdcbb726ffe63f4661744e6256b2cf2 binutils-2.46.0.tar.xz "$sources/"
fetch "$riscv/site/sources/build-binutils.sh" a1c0e63c70ed7820b76bc77b34b8a52f49869d0b6437857f440418ff4594023c build-binutils.sh "$sources/"
# Emscripten runtime glue notices (TCC build uses 4.0.21).
fetch "$emscripten/LICENSE" 620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86 Emscripten-LICENSE "$sources/"
fetch "$emscripten/AUTHORS" 8585fa1b981f576f52806833481323007ccac5c00f31a873215e31c0f42820f0 Emscripten-AUTHORS "$sources/"

# Minimal documented module adaptation: remove Node's executable shebang;
# make the existing standalone factory importable by the module worker.
# The input is retained byte-for-byte in sources for inspection.
sed '1{/^#!/d;}' "$sources/riscv64-linux-gnu-ld.js" > "$assets/ld.mjs"
printf '\nexport default Module;\n' >> "$assets/ld.mjs"
verify 6644f507807504b8b7da56d59def3b0a02e83c8eedd5c7dffab6c43e682b46a6 "$assets/ld.mjs"
cp "$root/docs/third-party-browser.md" "$sources/THIRD-PARTY.md"
