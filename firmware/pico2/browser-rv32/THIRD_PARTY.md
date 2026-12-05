# Pico 2 browser-built RISC-V firmware: provenance

This is a separate RP2350 Hazard3 single-core board firmware **build** profile,
not the browser emulated RV32, not the native Arm Secure source ZIP, and not a
verified physical board run. The fixed relocatable is compiled with native
Raspberry Pi SDK tools; the learner's C object is not included in it. Browser
TinyCC RV32 and GNU ld WASM compile and link the current edited C source with
that fixed relocatable and the SDK linker script. Native compiler executable
files are never distributed by this application. Source/notice downloads are
separate from build assets; they are not required on the learner device.

## Pinned input trees and licenses

- [FreeRTOS Kernel V11.2.0](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386), MIT.
  [Complete source](FreeRTOS-Kernel-source.tar.gz) and [license](FreeRTOS-Kernel-LICENSE.md).
- [FreeRTOS community ports, GCC/RP2350_RISC-V](https://github.com/FreeRTOS/FreeRTOS-Kernel-Community-Supported-Ports/tree/fa8a1ce2ef8b242eaf8fe0ea0915d94f88e4f3e8/GCC/RP2350_RISC-V),
  MIT and BSD-3-Clause; [corresponding patched port source](pico-rv32-port-source.tar.gz), [license](pico-rv32-port-LICENSE.md).
  The pinned upstream source is materialized into a private build directory,
  not modified in the download cache. A minimal local assembly patch
  `preserve-tick-switch.patch` preserves the actual tick scheduling decision
  across the critical-exit helper call. Patch and before/after source SHA-256
  identities are pinned in `pins.json` and the actual built profile manifest.
  The corresponding source archive contains the exact patched assembly, patch
  and original notices; the lab runtime source archive contains the materializer,
  pin and reproducible build recipe. No kernel source is modified. The port's README explicitly
  notes that Hazard3 IRQ preemption is not supported, even on one core; this
  profile cannot promise emulated and physical timing or interrupt behaviour match.
- [Pico SDK 2.3.1](https://github.com/raspberrypi/pico-sdk/tree/079c6f39023649b154152db30f1d781e884879bc),
  BSD-3-Clause and file-specific notices; [SDK source](pico-rv32-sdk-source.tar.gz), [license](pico-rv32-sdk-LICENSE.TXT).
- [TinyUSB](https://github.com/hathach/tinyusb/tree/86ad6e56c1700e85f1c5678607a762cfe3aa2f47),
  MIT; [TinyUSB source](pico-rv32-tinyusb-source.tar.gz), [license](pico-rv32-tinyusb-LICENSE).
  This is the only SDK submodule initialized in this non-wireless profile.
- GCC runtime code (compiler helpers, libgcc) and the Newlib C library from
  official Raspberry Pi [SDK tools v2.3.1-0](https://github.com/raspberrypi/pico-sdk-tools/releases/tag/v2.3.1-0)
  archive `riscv-toolchain-16-x86_64-lin.tar.gz` (SHA-256 in `pins.json`, GCC
  16.1.0 `g40a0c160a`). Libgcc is GPLv3 with GCC Runtime Library Exception
  3.1; [GPLv3](pico-rv32-gcc-COPYING3), [exception](pico-rv32-gcc-COPYING.RUNTIME).
  Newlib uses assorted permissive licenses; [COPYING.NEWLIB](pico-rv32-newlib-COPYING.NEWLIB).
  The exact release build recipe clones the `load-packh` GCC fork (base
  [72df369](https://github.com/Wren6991/gcc/tree/72df3690ad153538c1934974f1c91a325248dd47))
  and applies its `packages/common/patches/gcc/0001-multilib-dirname-alias.patch`.
  It uses [GNU RISC-V toolchain 2026.08.27](https://github.com/riscv/riscv-gnu-toolchain/tree/d118e5335a33d4dc77fdc64e5a5223931ab422a0)
  with Newlib submodule `8ba4275b83ec27529f67e0d477611fa6d8d6e6bd` and
  [Hazard3 binutils fork](https://github.com/Wren6991/binutils-gdb/tree/c002e5a57f2bcc3c5e83c8fa18cbbd1eeb49ff27).
  For the actual distributed runtime library code, the full GCC base source
  ([part 00](pico-rv32-gcc-base-source.tar.gz.part00), [part 01](pico-rv32-gcc-base-source.tar.gz.part01), [part 02](pico-rv32-gcc-base-source.tar.gz.part02)),
  [Newlib source](pico-rv32-newlib-source.tar.gz), and [SDK tools release recipe including GCC patch](pico-rv32-toolchain-recipe-source.tar.gz)
  are provided at pinned digests. That recipe's generated git-am commit ID need
  not match a normal public upstream commit hash. The native host compiler,
  linker and picotool are build tools, not browser/Javascript runtime binaries.
- [RISC-V Assembly Lab partial-link preparation](https://github.com/snowch/riscv-assembly-lab/blob/8e2877d5c5b91df478caf90541fe6faf018663e1/tools/prepare-pico2-runtime.py)
  informed the approach of recovering the actual SDK link line and flattening
  the actual SDK scripts; the current generator implements the independent
  FreeRTOS profile, excludes the whole learner object, validates expected
  symbols, and derives TinyCC application headers from the actual board port.
- [Lab runtime source and recipes](pico-rv32-lab-runtime-source.tar.gz) includes
  config, SDK adapter, app-port wrappers, generation scripts, canonical lesson
  source and per-lesson native build matrix. Exact browser compiler and GNU
  linker source notices are the separate shared browser tool downloads on the
  experiment page. [Source checksums](pico-rv32-SHA256SUMS).

### Reassemble the full GCC source archive

Download all three numbered parts to the same directory. They are pieces of
one original complete source archive, split to keep published file sizes
below hosting limits (not independently extractable). On a host with `cat`
and `sha256sum`:

```sh
cat pico-rv32-gcc-base-source.tar.gz.part00 pico-rv32-gcc-base-source.tar.gz.part01 pico-rv32-gcc-base-source.tar.gz.part02 > pico-rv32-gcc-base-source.tar.gz
printf '%s  %s\n' 5bdc9b96d438eb35a9e3f1284d1a4563375fd91aa2985fed3f954ddfc3cb736b pico-rv32-gcc-base-source.tar.gz | sha256sum -c -
```

The vendor release recipe archive includes the GCC patch. For notes on the
actual browser C compiler and GNU linker source, see the separate browser
runtime provenance. Individual source/notice files here have SHA-256 checksums.

All original external notices are retained in the archives. The app shim retains
upstream port notices, and explicitly forwards unsupported SDK inline assembly
to native GCC-compiled functions using the same board port. It omits private
SMP locks only for this pinned single-core profile. Actual kernel and port
objects are compiled against their unmodified upstream header tree; only the
port assembly described above is patched. The standalone
model relocatable has no FreeRTOS code, port or scheduler symbols.

## Reproduce on the project CI/build host (not learner device)

```sh
bash tools/prepare-pico2-rv32-runtime.sh CACHE site/assets FRESH_NATIVE_MATRIX_DIR
```

On supported x86_64 Linux, this prepares verified SDK/FreeRTOS/TinyUSB trees,
pinned compiler and SDK tools, generates each board relocatable from the
actual CMake link, and builds every native lesson starter and named edit if
an output directory is given. `PICO2_RV32_TOOL_OUT=/path/to/fresh/tools` retains
the verified host tools for native comparisons; otherwise temporary host tools
are removed. `PICO2_RV32_SOURCE_OUT` can override the source output directory
(default `site/sources`). Existing nonempty native output/tool paths are
rejected. No board connection is made and no flashing occurs.
