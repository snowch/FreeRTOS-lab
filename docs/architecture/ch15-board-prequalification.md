# Ch15 board memory-profile prequalification (private build-only spike)

**Proposed decision:** add an explicit, separate fixed `actual-memory`
board token. Do not enable static allocation, watermark APIs or malloc
failure hooks globally in existing board profiles: old lessons need not
supply the callback, and static SDK/idle/timer allocation changes heap
accounting. Neither profile name nor heap measurements are interchangeable
with the emulated browser profile.

Investigation baseline: #34 candidate
`ecdb8f723e32a6bbb2afe52956d17d5f53d2a2da`. This is not integration,
not a public release, and does not establish physical USB, boot,
interrupt timing, RAM/stack or scheduler behavior. The board port repair
must still pass its own gate. No board firmware was executed or flashed.

## Fixed configurations and dependency identities

Use the existing single-core preemptive 100 Hz board scheduling policy,
SDK time/synchronization interop, tick hook and timer daemon (priority 4,
queue length 8, stack 256 words); unlike the browser memory profile, board
timers remain **enabled**. Both native Arm Secure and physical RISC-V
source configurations add four features, dynamic allocation and the
64 KiB FreeRTOS heap_4 pool remain enabled:

- `configSUPPORT_STATIC_ALLOCATION=1`
- `configKERNEL_PROVIDED_STATIC_MEMORY=1`
- `configUSE_MALLOC_FAILED_HOOK=1`
- `INCLUDE_uxTaskGetStackHighWaterMark=1`

A separate `memory/FreeRTOSConfig.h` under each existing board CMake
project is explicit. For the Arm header, the existing common config is
included via its adjusted relative path; original Arm and RISC-V headers
stay byte-identical. For RISC-V, the memory header is materialized as the
complete header because the application-facing browser compiler receives
`/FreeRTOSConfig.h` in a virtual filesystem. CMake's
`LAB_PROFILE=actual-memory` selects only that directory for the kernel
config and makes the same directory precede default application includes.
Both actual tokens link the actual kernel and Heap4; only the standalone
model token omits the kernel and port. Existing RISC-V port patch and
startup wrapper are shared unchanged.

Pinned inputs:
- FreeRTOS V11.2.0 kernel `0adc196d4bd52a2d91102b525b0aafc1e14a2386`
- Community ports `fa8a1ce2ef8b242eaf8fe0ea0915d94f88e4f3e8`
- Pico SDK 2.3.1 `079c6f39023649b154152db30f1d781e884879bc`
- TinyUSB `86ad6e56c1700e85f1c5678607a762cfe3aa2f47`
- #34 materialized RISC-V port assembly SHA256
  `aa464c1790743ad0346cfd48c3ef2603abdd5545e0f7bd87e03ce583bef672c8`

Private measured configuration SHA256:
- Full RISC-V memory header
  `e9c3402af2785ed0bea9e8ac1c34bbb07d4f322f45bbc6b88bd2f1e54d4a4089`
- Arm memory wrapper header
  `b67db8a84a6251b0acf149915df83c9ff645da02531f5dcc5e6be74d28ac86d8`
- Arm included common header (unchanged)
  `ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40`

The distinct emulator config is
`eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5`
(see memory prequalification). The Arm ZIP should record both included
header identities, target and selected profile, not claim the
RISC-V browser board config hash applies to Arm.

## Native port static behavior and actual binary evidence

The pinned community port's SDK interop pre-main constructor
`prvRuntimeInitializer` initializes a striped spin lock and event group.
At RISC-V `GCC/RP2350_RISC-V/port.c:640` onward and Arm
`GCC/RP2350_ARM_NTZ/non_secure/port.c:2698` onward, enabling static
allocation selects `xEventGroupCreateStatic(&xStaticEventGroup)`
rather than `xEventGroupCreate()`. Thus it no longer performs the
constructor's dynamic heap allocation. No claim about physical interrupt
state follows from this compile-time branch; keep #34's reviewed
interrupt-state restoration and actual port patch.

Both native targets and browser-compiled board ELFs contain the static
SDK event group (28 bytes under these configs), real static queue creation,
and kernel-provided idle/timer memory. The native `tasks.c.o` and RISC-V
relocatable define `vApplicationGetIdleTaskMemory` and
`vApplicationGetTimerTaskMemory`. GCC can inline the idle provider and
discard its final callable symbol; the actual linked idle/timer static
TCB and stack arrays still exist (2 separate 1,024-byte stack arrays,
88-byte TCBs observed). In the static queue depth-four fixture the
native Arm, native RISC-V and TinyCC RISC-V ELFs each have 72-byte
`control` and 32-byte `storage` symbols. This is compile-time layout
evidence, not measured physical memory availability.

The memory relocatable retains actual `xQueueGenericCreateStatic`,
`uxTaskGetStackHighWaterMark`, `vPortGetHeapStats`, and other
kernel/SDK APIs. It leaves the learner's `vApplicationMallocFailedHook`
undefined. The exact source provides a returning bounded counter;
disassembly shows compare to 1,000/increment/return on both native and
browser applications, no callback USB or allocation. The browser linker
rejects source lacking it. Actual malloc failure and recovery were
executed on genuine emulated kernel in the earlier memory qualification;
the physical board binary was **not** executed. SDK services, TLS and
static daemon/idle memory alter board-specific accounting and stack use;
never assert the emulator's byte counts, stack margins or timing for
physical execution.

## Build evidence

All 12 exact receipt C variants from the emulator prequalification
(dynamic/static queue depths 4/6; 4,096/8,192/16,384-byte allocation
requests; five known-safe emulator stack variants) built:

- 12 native Arm Cortex-M33 Secure ELF/UF2 pairs.
- 12 native Hazard3 RISC-V ELF/UF2 pairs.
- 12 genuine browser WASM TinyCC + GNU ld Hazard3 RISC-V ELF/UF2 pairs
  against a separately extracted actual-memory SDK/kernel relocatable.
  Exact source, configuration, manifest, build, ELF and UF2 identities
  checked; 12 distinct UF2 digests.

Each ELF/UF2 pair was inspected against its ISA/target and matching
every file-backed ELF load byte, including independent pinned
picotool metadata. Converting each of the 12 browser ELFs with pinned
native picotool was **byte-identical** to the browser-generated UF2
(including RP2350 E10 marker). Independent symbol checks included the
actual kernel, static providers/backing arrays, the exact applicable
memory API and learner callback. Wrong default-profile compilation,
missing callback and wrong lesson/mode were rejected.

Memory RV32 SDK relocatable stripped debug, excludes learner object,
92 native objects, 631,224 bytes; required `lesson_main` and malloc hook
unresolved until actual learner link. SHA256
`c585ae2cefdb18a6c76398c3d3b0af23da458b6084ced1d5b63927c14894f330`.
Rebuilding with the explicit separate header CMake selection produced
all four memory asset files **byte-for-byte identical** to the initial
isolated header experiment. Rebuilding original actual and model with
the new private CMake selection logic also produced all their eight
profile assets byte-identical to the #34 candidate stage. Example
preserved existing relocatables:

| Token | Bytes | SHA256 |
|---|---:|---|
| actual | 617,460 | `f03ba639092799a6a9a76cea66b90b80153f75baeb624e2b938056d8a2175822` |
| model | 451,672 | `5006a4c3bd517e8659730fc1f1d77d5ae25c75c578f88910f93080199e6997b2` |

Model extraction still enforces absence of actual kernel symbols and
patched port; memory API symbols are absent from existing fixed assets
where disabled. The existing learner-free extraction and UF2 packaging
logic did not need to be replaced.

An explicit private native Arm source-project ZIP included the
unedited static-queue depth-four source (source SHA
`7b427ed7473c26cc385c0d43b4b7f02acf47c396cec82c9c2ff1cf46640f6fb8`),
`profile.txt=actual-memory`, the separate config and original pinned
build kit. Extracted project ran **its own `bash build.sh`** against
the verified cached dependency inputs. The real Cortex-M33 UF2 matched
40,952 ELF-backed load bytes, manifest carried the explicit token and
exact source hash, physical status false; emitted source ZIP and
`SHA256SUMS` passed. No upgrade or hidden fallback to the ordinary
actual config.

Local investigation evidence is in `/tmp/ch15-board-probe`:
exact source/ELF/UF2/readelf/nm/picotool outputs under
`native/{arm,riscv}` and `browser`; logs `native-arm.log`,
`native-riscv.log`, `browser.log`, `browser-verify.log`,
`picotool-browser.log`, `zip-native.log`; source project and emitted
artifacts under `zip-project` and `zip-native`. Local-only experimental
recipe `private-board.patch` and helper scripts there do not modify
the verified dependency cache or any public files. This is supporting
evidence, not production test tooling. Future integration must make its
real tests reproducible in CI.

## Scoped implementation issue checklist

Prerequisites: #34 reviewed/merged/deployed, standalone Ch14 reviewed
and published, Ch15 actual memory capability/probe acceptance. Separate
implementation issue/batch before broad memory lesson publication.

- [ ] Register a distinct fixed emulator `freertos-memory-100hz` and
  board `actual-memory`; canonical browser memory config has timers
  disabled, board memory config retains SDK-required timers. Preserve
  existing configs and profile artifact bytes; make prior profiles'
  exact identities and new profile flags/objects/configs testable.
- [ ] Explicitly map every supported board scenario to exactly one
  validated board token in the manifest (including concept model and
  legacy actual). Bind only actual memory lesson scenarios to
  `actual-memory` and the matching emulator capability. No default
  fallback for absent, wrong or unknown mapping. Standalone
  playground capability not implicitly expanded. Validate mapping on
  both UI and worker; independent exact review of expected lesson
  inventory, token, mode, source and config/port identities.
- [ ] Produce unique memory SDK RISC-V header/relocatable/script/profile
  paths with actual kernel/patch identity, static task providers and
  app callback unresolved. Require actual symbols for both actual
  tokens; model keeps no kernel/port or memory-kernel APIs. Update
  native Arm CMake/project/export kit to select explicit memory
  profile and include both header identities in build provenance.
  Exported `profile.txt` and selected source must be exact; invalid or
  missing required hook must fail closed. No global default hook.
- [ ] Extend runtime builders, manifest preparation, board worker,
  board module validator, build receipts, UI config description and
  source ZIP path. Current hard-coded actual/model assumptions in
  `tools/prepare-browser-sources.py`, `prepare-pico2-rv32-runtime.sh`,
  `prepare-pico2-rv32-assets.py`, `check-site.py`,
  `verify-offline-graph.mjs`, `site/pico2-worker.js`,
  `site/pico2/build.js`, `site/workbench.js`,
  native build/package/verifier and test matrix all require explicit
  review. Distinguish actual kernel property from profile string.
- [ ] Use new manifests and immutable release graph closure for all
  required runtime/config/header/ZIP/SDK resources; exact per-entry
  hashes; no external dependency at learner build time. Do not force
  today's profile vocabulary on retained old releases. Preserve
  corresponding complete pinned source/provenance for both actual
  board configurations and existing #34 patched source. Archive links
  optional/internet-only per #25.
- [ ] All original authored Ch15 starter and precise named edits each:
  actual emulated output if actual, clearly labelled kernel-free
  model if conceptual; same-source browser RISC-V UF2, independent
  native RISC-V ELFs and pinned picotool exact byte comparison; native
  Arm extracted project ZIP builds plus source/config/profile identity.
  Meaningful unseen variants, syntax/link failures, wrong token/mode,
  missing/wrong hook, tampered manifest/config/profile, stale/cancel
  and previous profile regression. Actual allocations bounded,
  NULL checked, cleanup; safe calibrated browser stack sizes only.
- [ ] Fresh offline browser with browser networking and origin denied:
  every lesson and edited variant + genuine board builds/ZIP export,
  previous profile regression and release save/update/repair/removal.
  Desktop/mobile content and accessibility, independent exact reviews,
  all required checks and live deployment verification. Prior board
  bytes preserved, old actual/model function unchanged, no fabricated
  physical memory, timing, USB or stack measurements.

## Production profile integration after the console-start repair

The exact #36 candidate source `ce463555bde4803c0916fe28e693fc49eb80e938`
adds a board-owned wait-for-USB-CDC-DTR console start gate. The distinct
memory profile retains that same policy and both RISC-V actual profile
port repairs. This changes the previous spike's board runtime object
(not its fixed header); post-console-gate memory relocatable SHA256:
`e2842b3505180b1f98acd780fa2f322ab96c59ed05ff80e980019a3ae824ddba`.
Its new fixed profile descriptor adds only the four actual memory
capability flags. The standard actual/model fixed board asset files
were independently rebuilt byte-for-byte against the exact #36
artifact (the subsequent candidate diff changed only browser tests).
Their eight identities are checked in `tools/board_profiles.py` as a
required build-time gate; genuine future runtime changes require explicit
requalification rather than silently changing prior lessons.

The post-console-gate private combined fixture used the production
manifest/source generators, actual worker/map, exact current C drafts
and actual compiler/linker SDK objects. All 17 authored qualification
variants (12 actual and 5 conceptual), plus 12 independent actual kernel
probe variants, compiled natively for Arm and RISC-V and with the genuine
browser board builder: 87 firmware builds. All 29 browser board ELFs
passed independent pinned picotool conversion byte equality along with
the appropriate repaired-port, memory/static provider and console-start
checks; native RISC-V builds passed the same verifier. Native Arm
matching ELF-backed bytes, ABI, memory/static symbols and console
gate all passed. Wrong explicit board tokens and missing hook failed
closed. Separate native Arm source ZIP build ran its own build script
with pinned cached dependencies, carrying the explicit actual-memory
token and exact header identities (41,680 matching ELF-backed bytes).
A mobile-width browser additionally built and downloaded the four
authored starters' mapped project ZIPs; each ZIP contained the exact
C draft, selected token and exact selected Arm header digests.

Local supporting evidence: `/tmp/ch15-board-production`, with
`browser-variants.log`, `browser-variants-verify.log`,
`native-variants-{arm,riscv}.log`, `zip-build.log`, `ui.log`, and
individual exact C/ELF/UF2/receipts. This was an isolated integration
fixture, not the eventual merged exact-head release. Whole-course
online/offline and CI/deployment gates must still run on that head.
No physical execution is implied.
