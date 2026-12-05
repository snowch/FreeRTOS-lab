# Separate Pico 2 RISC-V board-runtime preparation (build evidence)

This verifies the native ingredients for the browser-built Pico 2 firmware
path. It is **not** physical execution, USB transfer on Android, or evidence
of emulated/physical timing equivalence. The existing native Arm Secure
source ZIP is a separate optional route.

## Design

- Non-wireless Pico 2, `rp2350-riscv`, single Hazard3 core. Official SDK tools
  v2.3.1-0 RISC-V cross-toolchain archive SHA-256
  `fc36f1b37f99de54a358115443638023de34e15fe199e718e50cca4d212e7e9f`, GCC
  16.1.0 (`g40a0c160a`), SDK 2.3.1 `079c6f39023649b154152db30f1d781e884879bc`,
  TinyUSB `86ad6e56c1700e85f1c5678607a762cfe3aa2f47`. Actual board profile
  links FreeRTOS V11.2.0 `0adc196d4bd52a2d91102b525b0aafc1e14a2386`,
  community port `fa8a1ce2ef8b242eaf8fe0ea0915d94f88e4f3e8` subdir
  `GCC/RP2350_RISC-V`. Standalone model profile links no FreeRTOS.
- Real independent native CMake/Ninja build of the exact learner C using
  SDK startup, flash linker memory map, RP2350 image-definition metadata,
  runtime clocks, USB stdio, and the existing lab trace adapter. Only
  `main` is renamed via a compiler macro to call it from initialized SDK
  board startup. No change to learner algorithm.
- Extract fixed SDK/board/kernel objects and the actual GCC link line.
  Exclude the complete learner object before partial link. Preserve SDK
  `--wrap` symbols for the final link; flatten the actual SDK linker scripts.
  Require `lesson_main` unresolved and actual kernel symbols present only
  in the actual profile. Native preprocessing and compilation use the
  unmodified upstream SDK/kernel/port headers. TinyCC's application-facing
  header adapts the upstream port's inline SDK assembly into native forwarding
  functions, retaining the fixed RV32 ILP32 single-core types and configuration.
  The native shim asserts stack/base/tick size and 16-byte stack alignment.
- Common fixed board runtime source tree and its upstream sources, notices,
  toolchain base/newlib/release patch sources are supplied as **optional**
  static downloads. Large GCC source is split into 64-MiB parts of the exact
  verified release-input archive. See `sources/pico-rv32-PROVENANCE.md` on
  the generated site.

## Reproduce native evidence

```sh
PICO2_RV32_TOOL_OUT=/path/to/new-tools \
  bash tools/prepare-pico2-rv32-runtime.sh CACHE site/assets NEW_NATIVE_MATRIX_DIR
```

The optional native matrix directory includes exact baseline and named-edit
source, ELF/UF2, config hash, pins, per-artifact SHA-256, native readelf/nm,
and picotool metadata. Each named edit must alter the native UF2. All
artifacts identify `physical_execution_verified: false`. The tools directory
is optional; if set it must be a fresh path. The generated app profiles and
runtime assets are at `site/assets/pico2-rv32/{actual,model}`. Source archives
are under `site/sources` unless `PICO2_RV32_SOURCE_OUT` overrides it.

Observed local build evidence (2026-12-05, x86_64 Linux, pinned tools):
all **22** native SDK builds passed including 16 actual and six standalone
model builds (11 canonical lesson routes × baseline/one named edit).
Every named edit produced changed UF2 bytes. Native first-run actual image
metadata reports ELF32 little-endian RISC-V, RVC/soft-float ABI, ELF entry
`0x10000034`, binary start `0x10000000`, image definition RP2350/RISC-V,
boot metadata EP `0x10000036`, SP `0x20082000`, SDK version `2.3.1`,
`pico2` board, USB stdin/stdout. Concept model has same board and independent
boot metadata, no kernel/port symbols. The first-run native UF2 SHA-256
changed `52709a088585a12457c21e0f3aab92f714892036cfa9e9cb9de1ea42892027f2`
to `0b8f63642f6bfbf6b5ed72d5b97fefdf246486deb263a79fbb5c131852f89dec`
after editing `READING_BASE` 37→53. Model polling-superloop UF2 changed
`6310f92654f66908d7602200664eb097e9bd7ebf104f98e859a31f262cfe2f32`
to `62821a86271b10a6cc6e9845999e9f58f542555ae34b61a6421f460a416b5a54`
with `SENSOR_WAIT_STEPS` 5→7.

Two independent generation runs from distinct fresh build directories
produced byte-identical relocatable, header bundle, linker script and
profile descriptor in each mode. Observed SHA-256 of actual `runtime.o`:
`5bc8b8623ddefd812c32461ba560507e05d4e5cdab6fef1f15060fd2fc0a24d0`;
model `runtime.o`: `5006a4c3bd517e8659730fc1f1d77d5ae25c75c578f88910f93080199e6997b2`;
shared SDK linker script:
`f3e3438fa4998fce46996b6ce989ffe99a1f39bac2cd8eba68d04dad3d7611b2`.
Native GCC full ELF files may retain debug paths and use different
relaxation/optimization than browser-linked ELF; they are independent
structural and source-operation comparators, not claimed byte-identical
native/browser builds.

## Unverified behavior

The pinned RISC-V community port documents that Hazard3 IRQ preemption is
not currently supported even with single-core FreeRTOS. The board profile
has SDK timer service task and actual USB output, different from browser
emulation. The physical RP2350 boot ROM, flash, timing, USB serial behavior,
real BOOTSEL file copy and actual hardware execution remain **NOT TESTED**.
Board firmware ELF/UF2 structure and build success alone do not establish
that execution or Android transfer will work on a specific connected device.


## RP2350 RISC-V port repair (#31)

The board-specific native and browser-built RISC-V actual profile preserves
a pre-port-constructor SDK interrupt-enable snapshot and restores it using
the SDK API before `stdio_init_all`. It does not force MIE, alter FreeRTOS
critical-nesting state, or affect Arm or model builds. The actual community
port at the original pin discarded `xTaskIncrementTick`'s switch flag by
overwriting a0 with the saved IRQ state before the void helper
`callTaskExitCriticalFromISR`. In the exact single-core native build this
helper returns without modifying a0, and the saved status is always zero,
so the handler never switched on the tick decision. The isolated minimal
assembly patch preserves that decision in s1 across the helper and branches
on s1. The dispatcher already saves interrupted task registers and permits
this handler to clobber s0/s1.

The patched RISC-V community tree is materialized from the pristine pinned
checkout using `tools/prepare-pico2-rv32-port.py` (identical source for native
build, browser fixed relocatable and corresponding-port source archive);
the exact original/patch/patched SHA-256 identities are in the RISC-V
`pins.json`. No upstream kernel, SDK, Arm port or browser emulated CPU port
is changed. The native board artifact receipt and browser board manifest
identify the patched assembly SHA-256; the model contains no port.

Owner-observed evidence: the native RISC-V standalone USB diagnostic and Arm
actual FreeRTOS heartbeat worked physically; the original native RISC-V
actual heartbeat did not enumerate normal CDC. The minimal IRQ-state
diagnostic observed MIE before the port constructor=1, on main entry=0,
after restoration=1 and reached actual heartbeat count=1/tick=0. The
subsequent no-progress observation motivated the independently verified
assembly correction. The later owner report on the unchanged corrected
browser-built Lesson 1 with both #34 and the #37 startup gate includes
all expected lines through tick 16; see [exact physical validation and
public UF2 byte match](pico2-lesson1-physical-validation.md). The build
and disassembly evidence alone would not establish physical execution.
Hardware timing and full course compatibility remain unverified.

## Console attachment before finite lessons (#36)

The actual and model board targets use the shared console-lesson
start policy `wait-for-usb-cdc-dtr`. The fixed native adapter waits
for a CDC terminal before entering `lesson_main`, polls with the SDK
raw timer and rechecks DTR after a 50 ms settling interval. The previous
15-second boot deadline is removed; connecting before scheduler/model
start prevents a finite capture from expiring while the user is still
opening the terminal. Reconnecting after a completed run does not
replay the old report. An OS/terminal that does not assert DTR may
leave the board waiting indefinitely. The browser run remains
independent and does not wait for USB. See the firmware source README
for the same policy on the native Arm export. The startup gate is verified
statically against actual ELF machine code. The later identical-public-UF2
Lesson 1 owner run is [physical execution evidence](pico2-lesson1-physical-validation.md)
for the tested corrected RISC-V combination, not general USB behavior
or physical validation of arbitrary builds.
