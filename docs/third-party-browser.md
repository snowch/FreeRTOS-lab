# Browser compiler and linker provenance

The experimental browser compiler and linker are distinct WebAssembly programs, not code linked into the original course material. No remote compilation, system installation or external asset fetch is required by a learner. The release process copies exact verified binaries and accompanying source into the same site. The relative download links below resolve in the generated site’s `sources/THIRD-PARTY.md`; the source archives and generated wrappers are deliberately not committed to Git.

## TinyCC RV32

- [TinyCC RV32 port](https://github.com/sellicott/tcc-riscv32/tree/de6f179e17d804541d6984bb9f3237c7ec9a6b78), commit `de6f179e17d804541d6984bb9f3237c7ec9a6b78` (LGPL 2.1; individual source files retain their licensing notices).
- Exact patched WebAssembly and module assets reused from [Pico Embedded Lab](https://github.com/snowch/pico-embedded-lab/tree/3204390144a83b2b142367d231aa943b90c448bf), with its documented correctness patch and Emscripten SDK 4.0.21 build recipe. Emscripten release commit `d6f42310010ddec0753a69bab01a4b33aae255b7`, [source](https://github.com/emscripten-core/emscripten/tree/d6f42310010ddec0753a69bab01a4b33aae255b7); Emscripten MIT/NCSA licence and authors are supplied.
- [Complete source archive](./tcc-rv32-source.tar.gz), [correctness patch](./tcc-rv32-correctness.patch), [build script](./build-rv32-compiler.sh), [LGPL licence](./COPYING-TCC), [Emscripten licence](./Emscripten-LICENSE), [authors](./Emscripten-AUTHORS).

The TinyCC binary is a separate standalone compiler invoked via its filesystem and command-line API. It compiles compatible freestanding integer C to RV32 ELF objects. This qualification does **not** claim complete C/libc support, arbitrary inline assembly support, arbitrary compiler flags, or a native SDK build. The actual kernel and RISC-V context switch/ISR assembly are compiled separately by the native cross toolchain for the fixed profile; the browser compiles the learner C and links the resulting object against that real kernel.

## GNU linker

- [GNU binutils 2.46.0.20260210 toolchain](https://github.com/snowch/riscv-assembly-lab/tree/8e2877d5c5b91df478caf90541fe6faf018663e1), exact GNU linker WASM and JS originally from [riscv-online-asm](https://github.com/racerxdl/riscv-online-asm/tree/0bc309eb8da8c2573e8f122067c52b815f13090c) at the pinned commit. GNU binutils GPL-3.0-or-later, wrapper MIT notice.
- [Complete corresponding GNU source](./binutils-2.46.0.tar.xz), [upstream build script](./build-binutils.sh), [GPL licence](./COPYING3), [MIT wrapper licence](./LICENSE-riscv-online-asm), [original JS glue](./riscv64-linux-gnu-ld.js).
- The distributed module wrapper `ld.mjs` differs from original generated JS only by removal of its executable shebang and addition of `export default Module;`. No WASM binary is modified.
- The supplied build recipe uses Emscripten, but does not record the exact Emscripten version used for the inherited GNU linker binary. We pin the exact binary, source, script and original glue by SHA-256; a byte-identical independent rebuild of that inherited binutils asset is **not** yet established. The complete corresponding source and build recipe are shipped, not merely a link to an upstream moving branch.

## Reproducing the release inputs

Run `tools/prepare-browser-compiler.sh site/assets site/sources .cache/browser-compiler` from the repository. It fetches exact pinned revision paths, checks all binary/source/recipe checksums and fails if a checksum differs. It generates the GNU wrapper locally by the documented transformation and supplies source archives, licence texts and recipes as downloadable files. The 28 MB GNU source archive is a download for readers/rebuilders, **not** a resource fetched during ordinary compile/run.

The supplied TinyCC recipe expects a checkout at the pinned TinyCC Git revision and the correction patch under `tools/patches/` relative to a copy of the recipe under `tools/`. Follow the recipe with Emscripten SDK 4.0.21 activated; the original source archive is available above. For GNU binutils, unpack the supplied source archive beside the supplied build script and execute it with an Emscripten build environment. These scripts are inherited verbatim and preserve upstream provenance; the GNU Emscripten-version gap is explicit above.

Do not treat these licences as granting a new licence over the repository's original course material. The FreeRTOS kernel, emulator and native cross-build provenance are documented separately with the runtime.
