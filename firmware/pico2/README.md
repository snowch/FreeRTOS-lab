# Pico 2 hardware build candidate — physical execution UNVERIFIED

This is an isolated feasibility build, **not a released chapter or a board measurement**. Target: non-wireless Raspberry Pi Pico 2 (RP2350), Arm Cortex-M33 secure-only configuration, single kernel core (0). Previewing the course never requires a board.

The original C example contains two application tasks. The producer sends an increasing synthetic reading into a FreeRTOS queue at a nominal 500 ms period (500 ticks in this 1 kHz configuration); the higher-priority consumer waits for queue entries, toggles the board's on-board LED and prints the received reading and current tick over USB serial. There is also the kernel idle task and software-timer service task. No external sensors, wiring or power supply are required. The values are synthetic, not measurements. The assertion hook stores the failing source line in `lab_assert_line` for a debugger and halts rather than continuing with invalid state.

## Reproduce on a Linux x86_64 host

From the repository root, with Git, curl, Bash, GNU coreutils, tar, Python 3 and pip:

```sh
tests/firmware/run.sh
```

The script builds three real firmware variants, validates ELF/map/UF2 and writes each to `firmware/pico2/build/`:

- `community/` — selected [RP2350 community port](https://github.com/FreeRTOS/FreeRTOS-Kernel-Community-Supported-Ports/tree/fa8a1ce2ef8b242eaf8fe0ea0915d94f88e4f3e8/GCC/RP2350_ARM_NTZ) candidate, initial value 37.
- `community-edited/` — same real kernel and port, recompiled starting value 1937; verified from the compiled ELF data and different UF2 bytes, **not** observed board output.
- `generic-comparator/` — kernel's generic ARM_CM33_NTZ, direct Pico SDK exception vectors; compile-only comparison, not the selected SDK synchronization integration.

A downloaded CI artifact also contains a repository-shaped `source/` directory with this candidate and its build/check recipes. Enter that directory to run the same test; a rebuilt artifact outside Git records a null source commit and hashes the actual bundled sources. The original manifest records the build commit.

Use an alternate cache and empty artifact directory by passing both paths, e.g. `tests/firmware/run.sh /tmp/pico2-cache /tmp/pico2-results`. Setup fetches Git checkouts and ~300 MB of pinned build tools; these are host dependencies, not learner browser downloads. No system installation, sudo, remotely generated firmware or attached board is needed. Existing dirty or mismatched source checkout and occupied artifact directories are rejected instead of overwritten.

Each artifact bundle contains actual `.elf`, `.elf.map`, `.uf2`, independently inspected picotool/ELF metadata, original source/config files, licence notices and pinned third-party source archives, `manifest.json` with toolchain/commit/file identities and size, and `SHA256SUMS`. To verify an artifact inside its own directory, run `sha256sum -c SHA256SUMS`. The test checks the actual kernel and port are linked, every file-backed ELF load byte matches the Arm Secure UF2 payload, and the edited initial reading is present in the ELF. Native builds use the pinned SDK/compiler/ports and `SOURCE_DATE_EPOCH` for stable build-date metadata; host absolute debug paths and linker maps are not promised byte-identical across hosts. Only builds on the same declared profile are comparable.

See [pins.json](pins.json), [third-party provenance](THIRD_PARTY.md) and [architecture feasibility notes](../../docs/architecture/pico2-feasibility.md).

## Optional physical validation (not performed)

Do not treat a successful build as a successful board test. If a learner or owner has a non-wireless Pico 2, a data-capable USB cable and a supported host, the selected `community` UF2 is the candidate to validate; ensure any existing firmware/data can be replaced before flashing:

1. Disconnect the board, hold BOOTSEL while connecting its USB data cable, then release once its boot volume appears. Copy the verified **Pico 2 Arm Secure** `pico2_two_task.uf2` to that volume. It should restart out of BOOTSEL; do not use another board's firmware.
2. Identify the resulting serial device in the host OS, open its USB CDC serial port with a local terminal, and record the raw output and any errors. USB buffering and attachment delay make serial arrival time unsuitable as an interrupt- or scheduler-latency measurement.
3. Note whether the on-board LED changes state and whether received readings increment as expected. Rebuild/flash the edited variant only after preserving the baseline record, then repeat. An observed initial line may be later than the first generated reading due to serial attachment.
4. Record board/revision, host OS, exact source and firmware SHA-256, raw logs, debugger assertion line if applicable, observer/date, output/LED pass/fail/unverified and any instrumentation. Tick differences are not automatically physical latency; use later qualified measurement procedures.
5. If no serial or LED behaviour is observed, record failure rather than assume successful execution. BOOTSEL recovery is the same as step 1. Disconnect power before any physical wiring. This board-only example requires none.

Physical status for both ports and the edited variant: **NOT TESTED**. Tickless idle, dual-core/SMP, TrustZone-secure/nonsecure split, MPU and physical timing are outside this candidate's tested scope.

## Portable per-lesson projects

The separate `lesson/` adapter cross-builds the **same source C file** as the browser lesson; standard C program output is sent to USB CDC. It is independent of the feasibility candidate above and uses the 100 Hz nominal lesson profile. Standalone C concept models intentionally link no kernel. See [the lesson project README](lesson/README.md) for the exported ZIP workflow, local build and optional unverified board attempt.

```sh
tests/firmware/run-lessons.sh
```

This matrix checks every current lesson route (including routes sharing one canonical C file) and its named first edit. It reuses SDK/kernel objects by profile, archives exact application sources and recipes, and verifies real Arm ELF/map/UF2 artifacts, kernel presence or absence, changed firmware after an edit, and SHA-256 checksums. CI publishes these under `lessons/<route-id>/{baseline,edited}` in the Pico 2 build artifact. The manifest lists actual pin and source identities and explicitly records that physical execution is **not verified**. This is a build test, not a board run, latency measurement, or a guarantee of identical timing across the browser's RV32 and physical RP2350 Arm targets.
