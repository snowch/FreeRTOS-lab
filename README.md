# FreeRTOS Lab

An original browser-first course in active development, using the actual FreeRTOS kernel and an optional Raspberry Pi Pico 2 hardware track.

**Status:** active development. [FreeRTOS Lab course](https://snowch.github.io/FreeRTOS-lab/) includes Chapters 1–16 in this release: fifty-four focused lessons on first execution, real-time deadlines, superloops, task lifecycles, scheduling, periodic work, execution contexts and kernel selection, queue copying/capacity/timeouts, backpressure, pointer ownership, shared-data protection and single-owner updates, binary and counting semaphores, mutex ownership, priority inversion and inheritance, direct task notifications, shared event groups, actual tick-interrupt deferred processing, software timers, bounded liveness and overload recovery, and static/dynamic allocation, heap failure, logical fragmentation, stack high-water marks, actual bounded response observations and conditional timing-analysis models. The scheduling/time milestone combines profile and source changes. The scoped browser runtime was qualified on the public [feasibility experiment](https://snowch.github.io/FreeRTOS-lab/experiment/) ([qualification evidence](https://github.com/snowch/FreeRTOS-lab/issues/2)). Remaining chapters are tracked in the epic; completion depends on independent review and public deployment. The owner physically ran the exact unchanged browser-built Lesson 1 UF2 on a reported Pico 2 with Android USB serial ([exact artifact and output evidence](docs/architecture/pico2-lesson1-physical-validation.md), [#31](https://github.com/snowch/FreeRTOS-lab/issues/31)). No physical lesson timing, memory, arbitrary edited firmware or other board/host results are claimed. See [epic #1](https://github.com/snowch/FreeRTOS-lab/issues/1) and [qualification #2](https://github.com/snowch/FreeRTOS-lab/issues/2) for the current deployment and acceptance record.

## Architecture and course plan

- [ADR: browser execution target](docs/architecture/adr-001-browser-target.md)
- [Console-first course-family design gate](docs/architecture/console-design-gate.md)
- [Goal-first layout and verified Offline release](docs/architecture/offline-style-gate.md)
- [Browser-built Pico 2 UF2 qualification](docs/architecture/browser-pico2-uf2-gate.md)
- [Chapter 16 timing qualification](docs/architecture/ch16-timing-prequalification.md)
- [Chapter 15 browser memory capability](docs/architecture/ch15-memory-prequalification.md) and [separate board memory profile](docs/architecture/ch15-board-prequalification.md)
- [Execution modes and supported-feature matrix](docs/architecture/scope-matrix.md)
- [Course authoring and verification guide](docs/authoring.md)
- [Reference lab findings, staged curriculum and authoring criteria](docs/architecture/reference-and-delivery-plan.md)
- [Selected RV32 runtime, trace schema and reproducibility](docs/browser-rv32-runtime.md)
- [Browser compiler/linker third-party provenance](docs/third-party-browser.md)
- [Optional Pico 2 native build candidate (physical unverified)](docs/architecture/pico2-feasibility.md)
- [Independent native tests and limitations](docs/architecture/native-reference.md)
- [Alternative direct WASM investigation (source-only)](research/direct-wasm/README.md)

## Reproduce and test

From the repository root on x86_64 Ubuntu 24.04 or compatible Linux with Git, GCC, Bash, GNU coreutils, curl, Python 3, dpkg-deb, Node 22, npm and the tool dependencies documented in the runtime guide:

```sh
tests/native/run.sh
npm ci
bash tools/prepare-browser-runtime.sh
python3 tools/generate-course.py --check
python3 tools/check-site.py
npx playwright install chromium
node tests/browser/spike.mjs
```

Internet access is needed to fetch pinned build inputs. The optional argument to `tests/native/run.sh` allows using an existing pristine pinned kernel checkout. The browser build installs no remote compiler or service for the learner. Static generated assets and corresponding source are under `site/`. To stage and test the same immutable release that includes verified Offline support:

```sh
printf '{"commit":"%s"}\n' "$(git rev-parse HEAD)" > site/build-info.json
node tools/build-offline.mjs site .build/site --commit "$(git rev-parse HEAD)"
node tools/build-offline.mjs --verify .build/site
SITE_DIR=.build/site node tests/browser/offline-graph.mjs
SITE_DIR=.build/site node tests/browser/spike.mjs
SITE_DIR=.build/site node tests/browser/offline.mjs
```

The offline regression installs the release explicitly in a fresh browser profile, disables network access and the origin itself, and runs every published lesson’s starter and named edit under each supported profile. Each applicable lesson also builds and downloads both real board-target firmware variants offline; CI independently compares the ELF/UF2 against pinned native tools. New routes must extend the exact offline matrix.

The published **Offline** header control explicitly saves one verified course release while online. After it is ready, all included lessons (including unvisited routes), playground, runtime experiment, C compilers, actual FreeRTOS profiles, models, assessments, local draft/progress features, source/config and trace exports, and Pico 2 RISC-V UF2 builds work in that browser without internet, a remote compiler or separate toolchain. Optional large source-compliance archives and upstream links still need internet; browser storage may be evicted. Native Arm source-project ZIP exports are available offline on lesson pages, but the optional separate native build fetches its toolchain/dependencies on first use unless already cached. To serve the ordinary development tree locally:

```sh
python3 -m http.server 3000 --directory site
```

Use a lesson or the independent playground to edit `main.c`, compile and link it locally in a disposable worker, and inspect the program’s actual standard output in the Console. The optional trace, timeline and metrics show recorded evidence, not simulated console text. Open **Editor tools → Import local C file** to preview a local UTF-8 `.c` file (up to 65,536 bytes, including any BOM), then explicitly replace the selected draft. Leading BOM removal and LF line-ending normalization are shown before replacement. Importing never runs source; an accepted replacement invalidates previous results and UF2, and Restore prior draft can undo it in the current page. Actual-kernel activities link pinned FreeRTOS and use emulated RV32, **not Pico 2**; standalone conceptual C models link no FreeRTOS kernel and use explicit logical slots. Each activity declares its mode and fixed visible setup. Browser elapsed time, model slots, kernel ticks, emulator steps and hardware measurements are different domains.

## Licensing

Original course licence is not yet selected. Pinned MIT-licensed FreeRTOS Kernel and mini-rv32ima notices and source, the applicable TinyCC and GNU binutils corresponding source and licences, and original build recipes are included in generated site downloads. See [provenance](docs/third-party-browser.md).

The optional Pico 2 track includes a separate local browser firmware build for RP2350 RISC-V, using the current edited C and pinned Pico SDK/FreeRTOS port (or standalone conceptual-model firmware), plus an advanced source project ZIP with pinned native Arm Secure adapter. Download UF2 only after a successful current board-target build; copy via BOOTSEL on a USB-host-capable computer/phone that mounts the boot volume. Then open the separate USB CDC serial device with DTR enabled; current console lessons wait for attachment before starting, with no timeout. Reset/reconnect without BOOTSEL for a new run; reconnecting after a finite report does not replay it. Neither the browser emulation nor a firmware build verifies physical execution or Android USB transfer. On the supported x86_64 Linux host, run `tests/firmware/run.sh` for the qualification candidate and `tests/firmware/run-lessons.sh CACHE OUTPUT` for the lesson starter and meaningful-edit build matrix (see [firmware setup and validation](firmware/pico2/README.md)). The matrix verifies exact source, target/profile linkage and ELF/UF2 consistency. An exported arbitrary edit is not automatically firmware-validated; compiling firmware is not proof that it ran on a board.
