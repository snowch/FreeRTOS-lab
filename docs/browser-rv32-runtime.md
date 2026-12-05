# Browser RV32 runtime — execution contract and provenance

The shared browser runtime has two explicitly different execution modes. **FreeRTOS
(browser)** executes edited learner C against the actual upstream pinned
FreeRTOS kernel and architectural context switching. **Concept model**
executes edited original freestanding C that defines its own logical
model rules; it links no FreeRTOS kernel, port, or other RTOS
implementation. The actual-kernel mode has separately built, fixed scheduler/tick-rate profiles. Neither mode is physical Pico 2 firmware.

Both modes compile locally and execute actual RV32 instructions on an
upstream CPU interpreter compiled to WebAssembly inside an isolated
browser worker. The fixed guest is one RV32IM machine-mode hart with
1 MiB RAM at `0x80000000`. Each actual-kernel profile configures the
machine timer at `0x1100bff8` (time) and `0x11004000` (compare), and
uses the real upstream context save/restore, ECALL and MRET. The model
profile does not configure the kernel or its timer.

The relative source-download links below resolve in the generated site’s
`sources/RUNTIME-PROVENANCE.md`. Direct corresponding-source downloads
are also available on the main experiment page.

## Exact runtime inputs

- [FreeRTOS Kernel 11.2.0](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386),
  MIT: [license](FreeRTOS-Kernel-LICENSE.md), [source archive](FreeRTOS-Kernel-source.tar.gz).
  `tasks.c`, `queue.c`, `list.c`, `heap_4.c` and the original portable
  GCC/RISC-V `port.c` / `portASM.S` with the original MTIME/CLINT no-extension
  header are compiled for RV32IM_Zicsr_Zifencei, ILP32, O2, with relaxation
  and small-data disabled. The learner's just-compiled C object is linked
  against these exact, immutable real kernel objects in the actual-kernel
  profile only.
- [mini-rv32ima CPU interpreter](https://github.com/cnlohr/mini-rv32ima/tree/84858f58cb41899705e2ff2d6ee3b2d5c0795bfe):
  [MIT license](mini-rv32ima-LICENSE), [unmodified header/source](mini-rv32ima-source.tar.gz).
  The surrounding adapter is original and uses the upstream memory-bus and
  MMIO callback interfaces. It supplies bounded memory, selected machine
  timer registers, hart ID 0, event-record, stdout and exit MMIO and explicit failure for
  unsupported MMIO/CSR accesses, non-word MMIO loads/stores, and detected synchronous traps other than M-mode ECALL.
- Browser application compiler: [TinyCC RV32 and GNU linker notices and source](THIRD-PARTY.md).
  The compiler and linker run locally in WebAssembly; the native toolchain
  below is only used to generate reproducible kernel objects and the emulator,
  and is not redistributed by the site.
- Kernel cross compiler: Debian trixie
  `gcc-riscv64-unknown-elf_14.2.0+19_amd64.deb`, SHA-256
  `c5637d336d9bb18dcba60c6cdee40a61a55eb45f7a5637bce00ecdc47b8295dc`,
  plus `binutils-riscv64-unknown-elf_2.44-3+7+b1_amd64.deb`, SHA-256
  `5e2d6b9fd803b475be267917ce543e79d3894026132aba91488736e6b17144a3`.
  [GCC package](https://packages.debian.org/trixie/gcc-riscv64-unknown-elf)
  and [binutils package](https://packages.debian.org/trixie/binutils-riscv64-unknown-elf).
  Only compiler-generated objects of the MIT kernel and original source
  are distributed; no native compiler, libgcc, or native C library is linked.
- Emulator build: [WASI SDK 25.0](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-25)
  (`clang 19.1.5-wasi-sdk`, LLVM commit
  `ab4b5a2db582958af1ee308a790cfdb42bd24720`); archive sha256
  `52640dde13599bf127a95499e61d6d640256119456d1af8897ab6725bcf3d89c`.
  The emulator compiles using the SDK as a compiler only, with
  `-nostdlib -ffreestanding -fno-builtin`; no WASI/libc binary imports or
  runtime libraries. Its sole third-party implementation source is the
  MIT header above.
- [Lab runtime integration source and build recipe](lab-rv32-runtime-source.tar.gz).
  The site provides the exact fixed profile, startup, linker script and support
  C in the read-only setup disclosure. The browser also exposes the compiled
  input source as `assets/sources.json`.

TinyCC's inline assembly is narrower than GCC's (CSR operations are not
accepted). The source generator changes five macros in the *learner-facing*
copy of `portmacro.h`: yield, interrupt enable/disable, NOP and memory
barrier become calls to the corresponding native GCC-compiled helpers in
`support.c`. These helpers emit the actual instructions; the upstream
kernel and port are built using the unchanged header. The learner can call
the supported API macros but not modify the kernel configuration or write
arbitrary inline assembly in this spike. Other TCC constraints include the
freestanding integer subset and unsupported floating-point / hosted C
libraries. The compiler's ELF RVC flag does not qualify compressed instructions;
the tested code uses 32-bit instructions. The interpreter detects some
unsupported encodings and traps; it is not a complete ISA conformance or
malformed-instruction validation engine. Unsupported instructions are not
qualified for course activities.

## Time and evidence

The emulator increments its modeled timer once per CPU step (including
exception boundary steps); the 100 Hz fixed profiles use 10,000 modeled
increments per tick; the 200 Hz profile uses 5,000 increments per tick. The upstream timer comparator triggers after exceeding
the match value, not on exact equality. These are deterministic *virtual*
ticks and a functional model of interrupts, not cycle-accurate behavior,
browser milliseconds or actual RP2350 microseconds. Timer, ECALL and MRET
operate on the emulated RISC-V architectural state. The preemptive profiles can
preempt arbitrary supported RV32 busy loops at emulated machine-timer
boundaries when MIE/MTIE is set, not only API-call boundaries.

The timer hook in `busy.c` reads actual MCAUSE and calls
`vTaskNotifyGiveFromISR`. The kernel's timer handler sees the yield-pending
state and dispatches the unblocked higher-priority task. No implication of
external peripheral IRQ support. One core only; no compressed, floating-point,
SMP, real hardware timing, privilege transition, general IRQ controller,
Pico boot or peripheral support.

The actual-kernel trace comes from executing C and three upstream hooks:
`traceTASK_SWITCHED_IN`, `traceTASK_CREATE` and `traceTASK_DELETE`, whose
implementation is part of immutable support.o. The recorded task ID is
the TCB RAM address, distinguishing concurrently existing tasks during
their lifetimes. An address may be reused after deletion and is not
stable across builds; the creation record's sequence can distinguish
separate lifetimes with the same address. The creation hook occurs before
the new TCB is inserted into the ready list; deletion hook records the
kernel's deletion operation, not the time at which TCB memory is freed.
A self-deleted task's storage may be reclaimed later by idle. Never query
or reuse a deleted task handle. Effective priority is the actual field
at each kernel hook. For each record the guest passes an
array address to a single MMIO word store. The host reads all four fields in
that emulation step, preventing interleaving between records. Some event
kinds are authored application markers, so arbitrary edited code can change
their meaning. Both profiles' public application event helper reserves
kinds 1, 41 and 42 to actual immutable kernel hooks and kind 90 to the
explicit capture seal helper. The model worker
additionally rejects raw model traces containing any reserved kernel-hook
kind. The actual guest can still address raw MMIO, so actual raw traces
are not security attestation or proof from arbitrary self-reported markers.
Switch records alone cannot reconstruct every task's full state; missing
ticks and end-of-capture are explicit.

Trace schema v1: each record is a tuple of four unsigned 32-bit integers
`[kind, idOrValue, valueA, valueB]`; array order is observed capture order.
Kind 1 = kernel switch-in (TCB address, tick, effective priority);
kind 41 = actual kernel task deletion hook (TCB address, tick, effective
priority); kind 42 = actual kernel task creation hook (same fields);
kind 2/3 = application receive / send-attempt (application task tag, count,
value); kind 10 = application checkpoint (tag, ordinal, tick);
kind 11 = timer-hook (tag, tick, actual MCAUSE);
kind 12 = notification checkpoint (tag, higher-priority-woken, reserved);
kind 90 = capture seal (zero, captured tick or slot, zero);
kind 99 = assertion (tag,line/code,extra); kind 100 = application
completion (value A,value B,tick or logical slot, according to the
selected mode). Build identity hashes the selected scenario, its mode
token, explicit fixed profile ID, submitted C bytes, selected fixed profile config digest and the
manifest of all runtime/binary inputs. The separate ELF digest is the hash of linked
machine-code artifact. The read-only Editor tools setup displays the exact
fixed TinyCC and GNU ld argument arrays for the selected browser profile,
and separately for the qualified Pico 2 RISC-V board profile. The release
generator reads the JSON-compatible command templates used by the actual
worker/builder and combines them with verified linked objects or board
include/wrap settings. The manifest records these complete arrays; the
workers reject metadata mismatches and invoke only their own fixed
arguments. Paths are the private WASM compiler filesystems, not shell
commands. No extra learner-editable flags, board execution claim, or
native Arm argv claim is introduced. The manifest contains the exact asset hashes and
kernel, compiler, port, emulator identities. The editor checks the manifest
and its source/config receipt; the worker checks the editor manifest and
all fetched input receipts. It verifies fetched compiler glue receipts and imports these modules via
versioned URLs, and uses a manifest-versioned worker URL. Separate browser
module import/cache behavior means this is not proof of executing JS bytes. This guards accidental
corruption and mixed versions on the controlled same-origin publication;
it is not a signature/authentication scheme against a compromised origin.

Each run has a fresh worker and emulator state with a 1,000,000-step hard
cap, 4,096-record cap, 1 MiB emulated RAM, 512 KiB executable ELF cap (with top 128 KiB guest RAM reserved for the startup stack),
65,536-byte source cap, browser timeout and immediate worker termination. Compiler WASM memory
is capped at 64 MiB; linker WASM memory is fixed at 319 pages (20,905,984
bytes); emulator WASM memory is capped at 2 MiB.
Status 0 denotes step-limit partial capture, 1 successful termination
(application marker or zero main return), 2 emulator error; compiler/linker
errors return diagnostics without guest trace or stdout.
A worker is disposed after completion, cancellation, timeout or editing.
No physical measurements, mobile hardware performance or runtime safety
certification are claimed.

## Fixed browser configurations (#17)

These are actual independent compilations of the same pinned 11.2.0
kernel and upstream port, not an editable kernel macro or an application-
side simulation of different scheduling policies. The site generator
creates deterministic exact `FreeRTOSConfig.h` variants via
`tools/browser_profiles.py`. GCC compiles all eight startup, support,
kernel and port objects separately against each generated header; the
manifest records each object and exact configuration digest. The same
GCC console object is shared because it has no kernel dependency.

| Fixed profile ID | Preemption | Equal-priority time slicing | Tick rate | Modeled increments/tick |
| --- | --- | --- | --- | --- |
| `freertos-browser` | on | on | 100 Hz | 10,000 |
| `freertos-noslice-100hz` | on | off | 100 Hz | 10,000 |
| `freertos-cooperative-100hz` | off | off | 100 Hz | 10,000 |
| `freertos-preemptive-200hz` | on | on | 200 Hz | 5,000 |

`concept-model` is the separate standalone C mode with null scheduler
and tick-rate configuration fields, not another actual FreeRTOS profile.
Every canonical scenario has a mode (`manifest.scenarios`) and a distinct
ordered allowlist of fixed configuration IDs (`manifest.scenarioProfiles`),
default first. Older scenarios default to their original mode ID; alternate
profiles cannot be arbitrarily selected for unrelated lessons. The worker
checks mode, scenario, profile ID, exact supported object list, config path,
preemption, slicing and tick rate fields. It verifies all object and source
bundle hashes, validates the selected config digest and installs only that
header at `/FreeRTOSConfig.h` for TinyCC. The selected configuration ID and
its digest are included in build identity separately from execution mode;
all fields remain bound to the generated manifest. The exposed setup paths
refer to the exact selected header (alternates under `/profiles/<id>/`).

`INCLUDE_xTaskDelayUntil` is enabled. We qualified the real upstream API
and the unmodified upstream `pdMS_TO_TICKS` macro for the bounded integer
constant requests **25, 15, and 5 ms**. The macro uses 64-bit arithmetic;
TinyCC constant-folds these specific conversion expressions. A dynamic
`volatile unsigned request=25; pdMS_TO_TICKS(request)` is **not supported**
by this compiler (actual diagnostic `implement me: gen_opil(<86>)`). Do not
replace the actual macro with fabricated conversion output or imply arbitrary
64-bit operations are qualified. Zero converted ticks is not a positive sleep.
`xTaskDelayUntil` returns `pdFALSE` when the next target is already equal to
or past the call-time tick; this alone does not prove a missed deadline.

Local direct Chromium Worker qualification used the exact generated profile
assets (a temporary isolated scenario allowlist for the probe only; old
canonical learner scenario allowlists remain unchanged). The same edited C
with a task using the actual APIs gave:

| Profile | `pdMS_TO_TICKS(25/15/5)` | Actual tick before/after positive delay/end | Returns positive/equal/late |
| --- | --- | --- | --- |
| default 100 Hz | 2/1/0 | 0/2/2 | 1/0/0 |
| no slicing 100 Hz | 2/1/0 | 0/2/2 | 1/0/0 |
| cooperative 100 Hz | 2/1/0 | 0/2/2 | 1/0/0 |
| preemptive 200 Hz | 5/3/1 | 0/2/2 | 1/0/0 |

All completed with status 1, distinct config/build hashes; the 100 Hz
probe executed 26,365 steps (default) versus 16,365 at 200 Hz for the
same two-tick wait plus reporting. These observed emulated steps are not
physical time. Equal-priority peers busy until tick 4, followed by a
reporter at tick 5, produced first execution ticks 0/1 and loop counts
719/724 on the default; on the no-slice build one peer ran in the busy
window (0/-1, counts 1451/0). Which peer wins initially is not promised.
A separately compiled high-priority task delayed one tick while a lower
priority task stayed ready until tick 3: high task logged its start at
tick 1 on the default, tick 3 on cooperative. These are actual observed
kernel outcomes from the bounded programs, not scheduler rules inferred
from a synthetic visualizer. Canonical chapter-specific named source/profile variants and independent
native references passed the exact integrated and public #17 qualification
on main `be3ada259825c5ed9ccb19b4ee1af2aedbc57da8`
([CI 47529982922](https://github.com/snowch/FreeRTOS-lab/actions/runs/47529982922)).

The optional Pico 2 RP2350 RISC-V browser firmware build and native Arm
fallback use their separately fixed **100 Hz preemptive/slicing** board
configurations, independent of the selected emulated profile. The same
constant conversion/periodic API probe compiled and linked to actual
board-target RISC-V ELF/UF2; no physical test was performed. The SDK port
and board timer-service task, target clock and interrupt setup differ.
A board build is not evidence for the browser's alternate scheduler
settings, emulated tick outcomes, or physical transfer/timing.

## Guest console and capture boundaries

Both profiles link the identical original freestanding `console.o`
and expose `<stdio.h>`. `printf` supports only `%u` (unsigned int),
`%d` (int), `%x` (lowercase unsigned hex), `%s` (NUL-terminated
string), `%c` (int converted to a byte), and `%%`. All integer
arguments are 32-bit. Width, precision, flags, length modifiers, floats,
and other conversions are unsupported; their use (including a trailing
percent sign) or a null format/string pointer produces assertion 1004,
retaining the bytes already written. Supply the correct argument types
and count, as in ordinary C; mismatched/missing arguments or invalid
string pointers are not validated. `puts` writes text and a newline;
`putchar` sends one byte. Successful `printf` and `puts` return the
number of bytes written; `putchar` returns the written unsigned byte.
There is no stdin, hosted libc, filesystem, or physical UART.

The guest's GCC-built console object performs actual RV32 formatting and
emits each byte as a word store to the emulated stdout sink at
`0x10000004`; no JavaScript formats trace records into stdout. The
adapter captures up to 16,384 bytes in execution order. Exactly that
many bytes are valid; an attempt to exceed the cap fails with error 6
and retains all 16,384 captured bytes. The worker returns `stdout`
(UTF-8 decoding, replacement characters on invalid byte sequences),
`stdoutBytes` (exact count before decoding), `stdoutLimit` and
`stdoutTruncated` (true only on attempted overflow). An empty string
means no bytes were emitted. Partial output from assertion, trap, and
step-limit runs is retained. Compiler/linker diagnostics are separate.
Output is byte-granular and may interleave if multiple tasks print
concurrently; it is not an atomic line transport or a timing-neutral
operation. It executes additional instructions and can change when
virtual interrupts arrive.

For a timing-sensitive experiment, first take the measurements and store
their results, then explicitly call `lab_trace_seal(horizon)` with the
last captured virtual tick (or logical slot). This emits
`[90,0,horizon,0]` exactly once. Subsequent trace records from kernel
hooks and application markers are discarded except assertions (99) and
the capture terminal (100). Print the saved values after sealing, then
emit terminal 100 with the same horizon in its last field. An attempted
second seal or mismatched terminal horizon fails with error 7. Sealing
does not stop guest instructions, the timer, or the scheduler; it merely
closes the observation window. Use an appropriate critical section if
sampling and sealing must occur atomically. Legacy captures without a
seal remain valid; their console work is part of the observed interval.

The two fixed startup routines pass the real return value from `main`
via a separate MMIO word store at `0x10000008`. Worker
`completionReason` is `main-return` with signed `exitCode` for a main
return; status 1 for zero, status 2/error 8 otherwise. Return after a seal
without a terminal capture is error 7. Completion via kind 100 is
`capture-terminal` with null exit code. Other incomplete/faulted runs
have neither reason nor exit code. A return from main in the actual
kernel profile does not itself establish that the scheduler ever ran.

### Console qualification (local Chromium)

The generated Worker ran the following edited C in the model profile,
with the native GCC-built console object receiving the TCC-generated
variadic call (including arguments past the eight RV32 argument registers):

```c
#include <stdio.h>

int main(void) {
    int n = printf("%u %d %x %s %c %% | %u %d %x %s %c\n",
        4294967295u, (-2147483647-1), 0xabcdu, "hello", 65,
        42u, -7, 0u, "bye", 90);
    printf("count=%d\n", n);
    puts("line");
    putchar(33);
    return 0;
}
```

Observed stdout (69 bytes, zero exit):

```text
4294967295 -2147483648 abcd hello A % | 42 -7 0 bye Z
count=54
line
!
```

A separate actual-kernel program delayed a task for two ticks, saved and
sealed its tick, printed the saved tick, delayed another two ticks,
printed the current tick, and emitted kind 100 with the saved horizon.
Observed stdout was `tick=2\nlater=4\n` and the last two captured
records were `[90,0,2,0]` and `[100,0,0,2]`. Editing the first delay to
three produced `tick=3\nlater=5\n` and horizon 3. The intermediate
post-seal kernel switches did not enter the trace. Local browser probes
also observed the exact stdout cap, overflow with partial bytes,
unsupported conversion and nonzero main-return failures. This evidence
is not hardware measurement or a general qualification of all C
variadic argument types.

## Measured local browser baseline

For the original public-runtime feasibility baseline, a local Chromium
on an x64 desktop-class cloud machine with a 375×800 viewport ran the
actual generated site at /FreeRTOS-lab/. The original ordinary
runtime assets total approximately 6.2 MiB uncompressed (TinyCC WASM
414 KiB, GNU linker WASM 4.8 MiB, emulator WASM about 5 KiB, source
bundle 817 KiB, plus glue, kernel objects and manifest). Separately
downloadable source/provenance packages total about 31 MiB; they are
not loaded to run C. A representative local browser run of the starter
recorded about 35 ms receipt loading, 63 ms compile/link and 9 ms
execution; a repeated edited reference had about 37 ms receipt loading,
139 ms build, and 2.4 ms execution in that run. Browser elapsed numbers
are wall-clock observations on this test environment, not guaranteed
network cold start or target timing. The test server deliberately disables
HTTP cache; warm indicates subsequent run in the same browser, not a
separate cache-performance qualification. Real phone download, memory and
performance measurements remain unverified.

## Reproduction

On Ubuntu 24.04 x64 with git, curl, Python 3, dpkg-deb and native GCC
tool dependencies (`libisl23 libmpc3 libmpfr6 libgmp10`) run:

```sh
bash tools/prepare-browser-runtime.sh
# static server, no remote compile API:
python3 -m http.server 3000 --directory site
```

The asset generator verifies exact downloads, pinned Git commit and clean
checkout, extracts verified tool archives and pinned source into a fresh
temporary directory for every build, compiles both fixed profile object
sets and the emulator, generates a profile/scenario manifest, copies
compiler provenance, and exposes source downloads. Generated assets are untracked.
The native GCC pointer-width warning in upstream `port.c` is from the
portable 64-bit compare address cast on RV32; the fixed address fits RV32.
The browser guest linker script defines separate read/execute code and
read/write data LOAD segments, preserving the guest entry point and section
addresses without adding alignment padding. This removes the former RWX LOAD
segment warning for valid lesson builds by correcting the ELF flags, not by
suppressing any diagnostics.
The bare-metal emulator still uses flat guest RAM; ELF flags do not enforce
write/execute protection or represent hardware memory protection. Pico 2
firmware uses a separate SDK linker script and is unaffected.

The ELF regression in `tests/browser/elf-segments.mjs` independently invokes
the pinned browser TinyCC and GNU ld for a real lesson in every fixed profile.
It compares the emitted ELF digest to the application worker's digest and
checks the actual program-header flags and allocated section coverage.
Qualification compared the old and new linked images with native
`readelf`: the seven existing profiles retained allocated section virtual
addresses, contents/sizes and symbol tables, and returned identical actual
guest step counts, stdout and event records. The image hash necessarily
changes because the ELF program headers change. Code-only standalone C
can have an empty declared writable segment at address zero; the loader
ignores only segments with both file and memory size zero and retains the
entry-point and nonempty guest address checks. Compiler/linker error
diagnostics remain available verbatim even for unsuccessful links.

Qualifying tests must run from a Pages-compatible subpath and actual public
deployment before qualification is claimed. Neither local browser results
nor compile success prove a physical hardware result.

### Chapter 1 application event conventions

The same runtime and event transport run original Chapter 1 source.
The following additional application-defined schema uses the same four
unsigned fields and capture-sequence order. It does not add a new kernel
hook or claim task-state reconstruction.

| Kind | Fields after kind | Origin/meaning |
| --- | --- | --- |
| 20 | ordinal, tick, synthetic reading | application sensor checkpoint |
| 21 | ordinal, tick, indicator value | application status checkpoint |
| 40 | actual task handle address, application tag, reserved | application registration (tag 1 sensor, 2 status); associates recorded kernel TCB addresses with observed task names by convention |
| 30 | job ID, release tick, due tick | application job released |
| 31 | job ID, start tick, reserved | application begins work |
| 32 | job ID, completion tick, reserved | application finishes work |
| 100 | scenario-specific count/value, value, horizon tick | application bounded capture marker, not assurance of arbitrary C correctness |

A kernel switch-in (kind 1) still comes from the actual kernel's immutable
switch hook. The timeline shows discrete observed markers, not a claim
of continuously measured task state or CPU occupancy between them. For
periodic lessons, sensor/status observations and recorded ticks are
taken from the current result. For deadlines, the viewer matches complete
job records by ID in capture order, then computes response = completion
minus release and miss iff completion > due. Completion equal to due
is on time by the exercise rule. An interrupted, truncated, malformed
or inconsistent capture must be identified as incomplete rather than a
successful throughput observation. Completed observed jobs may still be
counted; missing completions do not imply success. The throughput
definition for a valid complete capture is observed completed jobs /
declared observed horizon ticks. Neither this modeled timer domain nor
browser elapsed times are Pico 2 timings.

## Chapters 2–3 profile and lifecycle extension (epic #1, #10)

The pinned browser toolchain, linker script, emulator, worker protocol and
resource bounds are shared. Mode selection is deliberate, not inferred
from a learner's C text or toggled when compilation fails. The asset
manifest is version 2 with a `scenarios` mapping from each registered
scenario to its mode and a `profiles` mapping with exact allowed
objects, configuration path and digest, time domain and visible setup
paths. The worker validates scenario against the requested mode before
compiling, validates the selected profile's fixed configuration and asset
receipts, and returns mode token, linked fixed-object names, kernel-linked
flag, scenario/build identities and explicitly different time domains.
The actual-mode config and object aliases remain in the manifest for
inspection, but the worker uses only the selected profile.

| Mode token | Fixed configuration / public support | Fixed linked objects | Time domain |
| --- | --- | --- | --- |
| `freertos-browser` | `/FreeRTOSConfig.h`, actual kernel headers, startup, support and shared console | `start.o support.o tasks.o queue.o list.o heap_4.o port.o portASM.o console.o` | virtual FreeRTOS ticks (emulator steps separately describe the resource bound) |
| `concept-model` | `/model/lab_model.h`, standalone startup/support, shared console and freestanding headers; no FreeRTOS headers | `model_start.o model_support.o console.o` | logical model slots (not emulator steps or kernel ticks) |

Both profiles compile the exact submitted learner C to its own object
then link it with only the selected fixed objects. The model startup
sets a stack and unexpected-trap handler and calls learner `main`. A
program may stop at a terminal application marker, or return from main.
Its support object provides freestanding memory helpers and the bounded
event sink; the shared console object provides guest stdout. No kernel API, task dispatcher,
tick configuration, context switch, or other scheduler implementation
is included in the profile. Original C defines the simulated wait,
polling, state transition or cooperative dispatch rules and explicitly
advances logical slots. The model's machine instruction execution is
real; the model assumptions are not observations of physical timing
or operating-system scheduling. The model's result has
`kernelLinked:false` and `kernelRevision:null`. A FreeRTOS header is
absent from its compiler filesystem, and a direct reference to actual
kernel APIs fails at link time.

The actual config extension enables
`INCLUDE_eTaskGetState`, `INCLUDE_vTaskDelete`,
`INCLUDE_xTaskGetIdleTaskHandle` and explicitly
`INCLUDE_xTaskGetCurrentTaskHandle`, keeping the prior configuration
and pinned upstream source. Additional immutable creation/deletion hooks
change instrumentation overhead, object identities and some busy-loop
counts. These are a new fixed profile revision requiring requalification
of the earlier named scenarios, not a claim that any previously
unsupported API or configuration has automatically become qualified.
In particular, no stack high-water, allocator reclamation timing,
hardware interrupt, or continuous state-duration claim.

| Kind | Fields after kind | Evidence |
| --- | --- | --- |
| 50 | application activity/tag, logical slot or kernel tick, declared work/wait | application conversion requested |
| 51 | activity/tag, slot or tick, reserved | application conversion complete |
| 52 | input tag, slot or tick, reserved | application synthetic input becomes pending (actual tick-hook input in actual waiting task example) |
| 53 | input tag, slot or tick, reserved | application observes input |
| 54 | activity tag, logical slot, declared duration | model poll / cooperative dispatch marker |
| 55 | activity tag, logical slot, model-specific state | explicit C model state change; not a FreeRTOS task state |
| 40 | TCB address, application tag, reserved | actual app handle mapping by convention (tag 0 may identify actual idle handle) |
| 60 | application task tag, kernel tick, accumulator value | actual app checkpoint, persistent local state |
| 61 | TCB address, kernel tick, eTaskState integer | app sample of actual `eTaskGetState` return, not a continuous state timeline |
| 62 | TCB address, kernel tick, action (1 suspend, 2 resume, 3 self-delete request) | application intent marker, not a kernel state transition hook |
| 63 | application task tag, kernel tick, phase | actual app checkpoint |
| 41,42 | TCB address, kernel tick, effective priority | actual immutable delete/create hooks; generation determined by creation record sequence |

`eTaskState` values in the pinned API are 0 running (self-query),
1 ready, 2 blocked, 3 suspended, 4 deleted, 5 invalid. Some internal
infinite waits may also be represented on the suspended list; only
the stated actual state-sampling scenarios are qualified. There is no
query of a dangling handle or inference of actual memory release from
kind 41. App mapping and state samples should be interpreted with
capture order and TCB lifetime, not names or address arithmetic alone.

### Local mode and lifecycle qualification

A Chromium 375×812 viewport on the local static prototype (new profile,
pending exact integrated CI/public deployment) exercised the independent
original probes `runtime/rv32/model/probe.c` and
`runtime/rv32/programs/lifecycle_probe.c`. The model linked a 644-byte
guest image, produced a logical observation at slot 3, and an actual
learner edit to WAIT_SLOTS=7 moved it to slot 7 with a different ELF and
build hash. Repeating the edit produced the same events and identities.
A model attempt to include FreeRTOS.h failed its real compilation; a
direct unresolved kernel call failed its real link. Unknown/mismatched
mode, attempted reserved kernel-hook helper call, and raw model trace
containing a reserved event were rejected. All model output remained
labelled conceptual, never as a kernel result.

The actual lifecycle probe created worker/controller/idle TCBs and
recorded actual `eTaskGetState` returns running 0, ready 1, blocked 2,
suspended 3, resumed-ready 1 at ticks 0,0,1,1,1. A volatile local
accumulator retained 17→18 across blocking and suspension/resumption.
The self-delete request preceded an actual kind 41 delete hook at tick 1;
the controller completed at tick 2 with no dangling-handle query.
Earlier actual reference (checkpoints 1–8 and inheritance), busy-loop
timer IRQ, starter, Chapter 1 reading and deadline scenarios ran
successfully on this local revised configuration. The additional trace
instrumentation changed busy-loop counts (1937/975 in that run); only
the actual priority/interrupt boundaries and nonzero counters, not
exact instruction counts, are relevant qualified expectations.

This is local evidence from actual browser compile/link/execute.
Qualification for the new chapter batch additionally requires independent
reviews, complete regression and native/model comparison tests, exact
public deployment and corresponding source notices. No hardware
verification is implied.


## Chapters 6–7 queue and context qualification (#19)

No new privileged instrumentation or kernel modification is required for
the bounded context and queue examples. The actual default profile remains
single-core, preemptive, time-sliced at 100 Hz. In a local Chromium worker
using the exact generated #17 runtime assets (main
`be3ada259825c5ed9ccb19b4ee1af2aedbc57da8`), the following independent
edited-C probes used the real pinned kernel and upstream queue functions,
not a hand-modeled queue. The editor scenario is simply an editable C
entry point. The table contains the **observed emulated ticks and actual
guest results**, not hardware-timing predictions.

| Probe and edit | Actual observation |
| --- | --- |
| Two nested task helpers call `vTaskDelay` (A base 10 delays 3, B base 100 delays 1) | A volatile helper local 30→30, result 46 at tick 3; B 210→210, result 316 at tick 1. Editing B base to 40 yielded 90→90, result 136, same resume tick. |
| Two-field `Reading` struct, queue depth 2 | In this compiler/ABI the struct occupied 8 bytes. Overwriting the source after the first send did not change the queued copy. Peek observed ID 1/value 10, count stayed 1. Three zero-wait sends returned 1/1/0, occupancy samples were 1/2/2, drain returned IDs 1/2 in order with values 10/20. Empty zero-wait receive and peek both returned failure 0. Checked `uxQueueMessagesWaiting(q)+uxQueueSpacesAvailable(q)==DEPTH` after each sequential send. |
| Edit queue depth 2→3 and third value 30→71 | Three successful sends, occupancy samples 1/2/3, FIFO IDs 1/2/3, values 10/20/71. |
| One-slot queue, finite receive/send waits | Receiver sampled Blocked at tick 1 (occupancy 0); sender sampled Blocked at tick 3 (occupancy 1). First receive call/return 0→2, success value 10. Third send call/return 2→6, success value 30. Receiver also received 20 then 30 at tick 6. |
| Edit third send wait 5→2 | Third send call/return 2→4, failure; receiver got 20 at tick 6, then last receive timed out at tick 8 with no usable item. Editing last receive wait 2→1 returned failure at tick 7 instead. |
| Static packet pool of 2; two queues hold `sizeof(struct Packet *)` entries, count 4, service delay 3 | The compiled pointer size was 4 bytes; actual acquired slot IDs 0/1/0/1, values 17/27/37/47. Producer acquisitions 0/1/3/6, consumer acquisitions 0/3/6/9, returns to free 3/6/9/12. All packets returned and final free/ready counts 2/0. Each owned payload stayed unchanged across the service delay. |
| Edit pool size 2→1 | Same FIFO values, all slot 0; producer acquisitions and consumer acquisitions 0/3/6/9; final free/ready counts 1/0. With pool 2 and service delay 3→4, producer acquisitions 0/1/4/8, consumer 0/4/8/12, free returns 4/8/12/16. |

Every listed valid run terminated with real application completion status
1 and printed the observed fields after a capture seal. The meaningful
edits changed actual linked guest ELF hashes. The copy, wait, pool and
nested source starters and edits also compiled and linked separately
against the actual RP2350 RISC-V board SDK/FreeRTOS runtime into distinct
UF2 artifacts. Those build results are not measurements of physical
execution.

**Compiler boundary:** in the static-pool probe the index check
`p == &pool[i]` succeeded for the second correctly owned packet, but an
additional check `(unsigned)(p - pool) == found` failed in compiled
TinyCC code for the nonzero slot (assertion status 2/error 99). Removing
the pointer subtraction and retaining the checked equality scan produced
the exact valid results above. Use the checked slot-ID scan; do not
present arbitrary pointer arithmetic/pointer subtraction as a supported
compiler feature. Two-field struct member reads/writes and SDK/kernel
queue copies qualify this ABI scenario, not arbitrary aggregate
assignment (which may require unavailable C library routines).

**Trace boundary:** the immutable kernel switch-in, create and delete
kinds remain 1/42/41. Explicit application records include actual
`eTaskGetState` samples (kind 61) and task checkpoints; any queue call,
return and occupancy records represent the application observation point
only. A successful send can wake and preempt into a higher-priority
receiver before the sender returns; the queue count sampled after return
may already have changed. Do not derive continuous state intervals,
private ready-list membership, register values, internal queue bytes or
atomic occupancy-at-operation from these records. Record order can matter
within one tick. No claims about ISR queue functions, physical throughput,
general pointer lifetime safety, arbitrary queue types or alternate
emulated scheduling configurations follow from the above qualification.
The chapter sources and independent native/browser/firmware tests in #19
supply the canonical reproducible qualification matrix; integrated and
public qualification passed on exact main `a2ee52680f4eb5a298768a0481f61d5e6b70271a`
(CI [47532428802](https://github.com/snowch/FreeRTOS-lab/actions/runs/47532428802)).
The subsequent shared Offline/style gate #22 at `1e54f0b1f8124e51c5794160654a93d73c2c386c`
(CI [47535685788](https://github.com/snowch/FreeRTOS-lab/actions/runs/47535685788))
retained those 26 lessons and exact firmware source-edit regressions.

## Chapters 8–9 protection and synchronization qualification (#23)

No kernel/configuration/header/worker changes or additional immutable kernel
hooks are needed for the bounded actual examples. These local qualification
results use the exact generated runtime of public #22
`1e54f0b1f8124e51c5794160654a93d73c2c386c` with the actual single-core RV32
default 100 Hz preemptive/time-sliced profile, not a simulation of the
FreeRTOS APIs. Separate original independent probe sources and runner are
stored in `tests/runtime-probes/ch89/` (not canonical lesson programs):

```sh
bash tools/prepare-browser-runtime.sh
python3 -m http.server 8000 --directory site
# In another terminal, with the repository's pinned Playwright installed:
PLAYWRIGHT_EXECUTABLE=/usr/bin/chromium node tests/runtime-probes/ch89/run.mjs http://127.0.0.1:8000/
```

The runner compiled and linked the actual source with the pinned compiler/
kernel worker, checked each observed order and API result, verified the
submitted source hash and default actual profile, and independently invoked
the real board-target compiler for nine variants. All **21 actual worker
runs and nine distinct UF2 build-only variants passed**; the new native
reference also passed. This is local #23 capability evidence, not a
substitute for integrated exact-head independent reviews, native/browser/
firmware regressions and public deployment.

### Bounded diagnostic critical region and scheduler suspension

The independent protection source delays High (p3) for one emulated tick
before it accesses the counter; Low (p2) begins at tick 0 and executes
a finite, fixed local loop between separate shared unsigned load/store
operations. Reporter p4 waits until tick 20 and emits actual values only
after both tasks finish and the capture is sealed. It records bounded
application checkpoints around real operations using the existing
nonblocking `lab_event` helper: GCC-built bounded stack record plus single
MMIO commit in the browser (no kernel call); the separate Pico 2 adapter
records in its bounded buffer without USB I/O. The helper is not evidence
of arbitrary guest or physical interrupt state.

The calibrated loop is precisely:

```c
volatile unsigned work = 0;
for (unsigned i = 0; i < WORK_ITERATIONS; ++i) work = work + 1;
```

The tested allowed work range is 10 through 6000 iterations; 3000 is the
default diagnostic window. Bounds enforce a positive release delay of
1 and capture delay20 for this independent probe. The following are **observed
emulated results**, not a mapping from loop work to ticks or measured
CPU time. Protection mode numbers here identify the independent probe
(0 none, 1 critical, 2 suspend scheduler), not any lesson's UI values.

| Work count | No protection (final count / hook delta inside) | Critical (final / hook delta) | Scheduler suspended (final / hook delta) |
| --- | --- | --- | --- |
| 10 | 2 / 0 | 2 / 0 | 2 / 0 |
| 1000 | 1 / 1 | 2 / 0 | 2 / 1 |
| 2000 | 1 / 2 | 2 / 0 | 2 / 2 |
| 3000 | 1 / 4 | 2 / 0 | 2 / 4 |
| 6000 | 1 / 8 | 2 / 0 | 2 / 8 |

At the default work length without protection, Low actually read 0,
High preempted and read 0 then stored 1, and Low resumed to store 1.
With critical protection Low read 0, stored 1 before leaving the region,
and High then read 1/stored 2. Suspension also prevents High selecting
inside the low region although the actual timer hook was invoked four
times there. The critical run's inside-hook delta was zero; pending
timer delivery could occur at exit, and High's outside checkpoint was
observed at tick4. The suspended run's outside sample also reached tick4.
Do not claim equal interrupt behavior from equal outside samples. The
transfer to only ten iterations avoided the lost update even without
protection; a single favorable schedule does not establish exclusion.
All tested runs sealed at the intended bounded horizon and completed well
under the 1,000,000 emulated step cap. No task waits on a tick inside either
protected region and the short deliberately enlarged diagnostic should
not be copied as a production hold time.

The actual C hook only increments a bounded, naturally aligned global
`static volatile unsigned hook_calls` (positive bound 10000) and the
reader samples it using a single unsigned load before and after local
work, both *inside* the region. The independent probe checks the
32-bit unsigned size and natural alignment of this known static object.
This qualifies the selected single-writer hook and aligned task-load
observation in this RV32 scenario, not a general atomicity, lock-free C,
read/modify/write, multicore, memory-ordering or inline CSR capability.
Volatile alone does not provide any of those guarantees. The canonical
lesson protects both participating updates where required; this independent
mechanism probe deliberately examines Low's region only, with no other
counter writers beyond its one preempting High task.

Pinned source explains the mechanism:

- [RV32 portmacro.h lines 110–138](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/portable/GCC/RISC-V/portmacro.h#L110-L138):
  enter masks machine interrupt acceptance and increments critical
  nesting; exit restores acceptance only at outermost exit. The
  application compiler uses the existing qualified GCC-built port
  adapter for CSR operations; upstream kernel/port compile unchanged.
- [tasks.c lines 3837–3944](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L3837-L3944)
  and [4956–4969](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L4956-L4969):
  suspending scheduler decisions does not itself stop timer interrupt
  service. The suspended tick branch increments pended ticks and calls the
  configured application tick hook.
- [tasks.c lines 4088–4145](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L4088-L4145):
  resume consumes pended ticks and can request a switch before the caller
  returns. It is not a count of deferred switches. A request-to-resume marker
  therefore precedes a possible higher-priority task checkpoint, and a
  later low return observation does not imply the switch occurred inside
  the still-suspended region.

This is the selected emulated RV32 behavior. No inference of all interrupt
sources, physical IRQ latency, timer frequency accuracy, absolute cycle
count, dropped interrupts or SMP memory behavior is justified.

### Actual binary/counting semaphore and ordinary mutex API combinations

The independent semaphore probe records actual initial/final counts,
an observed Blocked waiter sample, API results and observed return ticks.
The meaningful wait edit is separately compiled (real changed ELF/UF2).
No arbitrary mutex ownership inspection or payload reconstruction is used.
A timeout is a real zero return, not an assertion pretending to be a failed
take; the failed taker neither touches protected data nor gives.

| Independent probe | Actual default-profile result | Actual edited longer wait / later signal |
| --- | --- | --- |
| Binary initial count 0, first/second successful give at ticks 2/3, last give 4 | Immediate empty take failed by real API; receiver sampled Blocked at1/count0; successes take@2 and6, timeout@8; last give failed full at4; final0 | Last give at7 while third take waiting: actual three successful give/take, third take@7, final0 |
| Counting initial count/capacity 2 | Immediate full give failed without count change; A/B took at0, gave at4/6; C sampled Blocked at1/count0, timeout@3 and no give; final2 | C wait5 instead of3: take@4, give@6, final2 |
| Ordinary mutex initial available count1 | A acquired0, released4, B began at1, sampled Blocked at2/count0 then timeout@3; actual protected record2/4; final count1 | B wait5 instead of2: take@4, own give@4, protected record5/10, final available count1 |

Relevant pinned definitions in
[semphr.h](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/include/semphr.h)
are creation macros at lines167,735,1025, take/give at298/460 and count at1177.
They invoke actual queue primitives, with the binary's zero-sized one-item
queue initially empty, counting capacity and initial count validated and
initialized in [queue.c 905–936](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/queue.c#L905-L936).
[Mutex initialization 617–661](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/queue.c#L617-L661)
introduces holder bookkeeping and an initial give; [semaphore take
1690–1726](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/queue.c#L1690-L1726)
observes/decrements the token count and records a mutex holder where
applicable. A successful give can wake a receiver before the giver
returns; an app count sample after the return may already have changed.
These are sampled counts and actual call/return evidence plus source
protocol, not a reconstruction of private wait lists or holder state.

### Independent native synchronization reference

`tests/native/synchronization.c` runs genuine FreeRTOS at the pinned POSIX
port, compiled by `tests/native/run.sh` with two bounded variants:
permit capacity1 + critical, permit capacity2 + scheduler lock. It checks
binary initially empty, zero-wait empty take/full give failure, actual
finite Blocked state/wake and timeout; counting capacity/permits and
restoration, timeout without over-release; ordinary mutex initially
available, failed waiter doesn't give, actual acquiring controller and
then worker each give their own mutex, record invariant after contention.
Completion flags and state samples are synchronized using native-only
C11 lock-free atomics to avoid a POSIX host-language data race. No claim
of learner compiler or RP2350/SMP atomic RMW support is made.

Only this independent native fixture enables the tick hook. It uses a
single-writer bounded hook counter accessed as a lock-free C11 atomic
in the host signal handler, and a separate fixed 200,000,000-iteration
local diagnostic loop. Under critical exclusion the observed inside
hook delta is zero; under scheduler lock it is at least two and High
does not run until Low's end-of-region/release request. No numerical
native ticks or native-loop duration are compared with the browser,
and no masked tick wait, blocking kernel call, yield, printf or allocation
occurs inside the region. The existing native watchdog remains enforced.
Full previous native suite plus both new cases passed locally.

The canonical seven lessons and exact integrated PR #24 passed independent
technical/learner/QA reviews and all required checks. Public main
`2bbd0a0999546b36aae7878738d17705ee4e2882` passed all six production CI
jobs ([run 47538658636](https://github.com/snowch/FreeRTOS-lab/actions/runs/47538658636)).
A separate public offline run of new edited protection and counting lessons
observed 29 → 31 and three permits served/returned with final availability
3; the matching same-source board UF2 independently matched pinned native
picotool. This is genuine browser and build-only board evidence.

All separate board-target compiler/link outputs remain build-only
qualification. No physical Pico 2 board run, Android transfer, serial
behavior or interrupt/timing measurement was observed. The #23 probes
do not expand ISR semaphore APIs, recursive mutexes, optional
`xSemaphoreGetMutexHolder`, general atomics, multicore or other unqualified
features. Priority inversion/inheritance analysis remains the next
chapter's separate experiment.

## Chapters 10–11 priority / task notifications / event groups qualification (#27)

The pinned FreeRTOS Kernel V11.2.0 revision remains
`0adc196d4bd52a2d91102b525b0aafc1e14a2386`. This local qualification
extends observed API combinations, not the emulator's hardware model.
The lesson profile remains single-core, preemptive, slicing on, nominal
100 Hz; the other fixed browser profiles are rebuilt and checked. All
actual configs explicitly enable mutexes, counting semaphores, event
groups and task notifications, with **one notification array slot**.
The upstream event group header was already bundled; now the pinned
`event_groups.c` is compiled by the same native RV32 GCC build and
`event_groups.o` is in every actual browser profile's manifest/worker
allowlist. The standalone C model still contains only model startup and
support plus console. No browser timer service is introduced; the separate
SDK board runtime retains its existing timer service for SDK integration.

Pinned implementation provenance:
[base/effective queries](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L2638-L2739),
[semaphore and mutex operations](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/queue.c#L1655-L1867),
[inheritance and disinheritance](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L6639-L6826),
[notification take/wait/set](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L7691-L8027),
[event group conditions and collective clear](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/event_groups.c).
The application calls the public APIs, and immutable switch hooks record
effective priority. There is no inferred hidden TCB contents or ready-list
occupancy. The SDK's native actual board object already exports these APIs;
the generated board runtime now fails closed when required symbols are
absent in actual or present in the standalone model.

Reproduce the independent probe (not the published lesson program) from the
repository root, using the same generated site and actual local workers:

```sh
bash tools/prepare-browser-runtime.sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory site
# separate terminal, optional PLAYWRIGHT_EXECUTABLE set for local Chromium:
PROBE_BOARD_EVIDENCE=/tmp/lab-ch1011-board node tests/runtime-probes/ch1011/run.mjs http://127.0.0.1:8000/
tests/native/run.sh
```

The runner checks exact submitted-source/manifest/build/config identities,
actual linked profile objects, real ELF hash, actual returned stdout and
seal/marker, bounded steps, and distinct edited binaries. It invokes the
separate board worker on the exact same C bytes and verifies real
RP2350 RISC-V receipt, ELF/UF2 bytes/hash and target markers. If board
evidence is exported, each `/tmp/lab-ch1011-board/<hash>/` contains
`lesson.c`, `firmware.elf`, `firmware.uf2`; use
`tests/firmware/verify_rv32.py ... actual --source lesson.c
--expected-source-hash <sha256> --prefix <pinned RISC-V tool prefix>
--picotool <pinned picotool>` to independently compare ELF load bytes and
native picotool conversion. No board is flashed.

Local qualification before chapter integration produced **24 genuine
browser executions** (24 distinct ELF hashes, 43,325–89,612 steps,
all below the 1,000,000 limit), with these independently calculated
expected outcomes:

- Seven inversion/private preparation variants. With no lock, High enters
  at 1 while Low's intended interval persists to 6; there is no shared
  mutable protected payload in this run. Binary gate starts available
  (checked initial give); Low stays base/effective 1/1 while blocked and
  eligible, Medium delays its release to 6, High enters at 6. With one
  ordinary mutex Low's real base remains 1 and effective becomes 3,
  including while blocked; when eligible at 3 it is selected with
  inherited priority and gives, High enters at 3. After same-owner
  release effective returns to 1. Shorten Middle's end to 5, extend Low
  hold to 4, or prepare independently outside ownership: the Low
  blocked interval does not disappear with inheritance; outside prep
  allows High immediate entry at 1, even though Low may finish later.
  Protected record in mutex runs remains 5/10. Query and switch
  evidence are discrete actual observations, not a continuous owner trace.
- Seven task-context notification variants. `xTaskNotifyGive` plus
  `ulTaskNotifyTake(pdTRUE,...)` burst three returns 3,0,0,0; decrement
  mode returns 3,2,1,0, each successful result is the pending count
  **before** consumption. Bursts of one/four also observed. In distinct
  bit-mode runs `xTaskNotify(eSetBits)` + `xTaskNotifyWait(0,mask,...)`
  receives 3 then no new notification on timeout, then 1 if both bits
  cleared or 3 if status bit retained. Clearing no bits and varying
  duplicated offers preserves this distinction. No new value is claimed
  when the wait reports false.
- Seven event group variants using real `xEventGroupCreate`, `xEventGroupSetBits`,
  `xEventGroupWaitBits` and `xEventGroupGetBits` (upstream macro
  `xEventGroupClearBits(group,0)`). AND wait matches 3 at tick 4;
  clear leaves final 0, no-clear leaves 3. OR returns 1 at tick 2;
  repeated/later sets persist to final 3. A short AND wait expires at 3
  with partial mask 1, failing the required condition; final 3.
  Two existing waiters both receive 1 at tick 2 from **one** set;
  collective clear leaves 0, second High wait times out at 5.
  No-clear gives another success at 3 without another set (final 1);
  a genuine second set at 4 with clear wakes the second wait.
  Offer mask, API return snapshot and later sampled bits are separate.
- The shared clear case actually linked and ran on all three alternate
  actual configurations, including cooperative, with matching
  observations. This establishes compatibility of the new object across
  all four affected profiles, not additional lesson-selectable modes.

The generated pre-chapter asset manifest SHA-256 was
`1e7465dad67563151a38d57d0c0ec5fb3c1b26ca82532c877d8fa62a593c65d3`;
all four event-group objects had SHA-256
`42424cffab59c88d337c0c71e314e4f495a85e3d6f9a6dcc92d6dd206679a211`.
The independently generated default, no-slice, cooperative and 200 Hz
config SHA-256s were respectively
`2c61ddb8282eebeeba589f0cfe0e94225e5d09a73e4c5bff8fff1a816057a18b`,
`b8ffa6089cad54c1c9939ae06d55f8577e036d6307b1297787720990831b5744`,
`a0af3d112319841d7703e17d6572adf9a205d10b5b573a53e6a7d980896a6b90`,
`feeae69a14343960a3a60693f20ea16543cbf5b0b4d43b1e51caa2f1953d2b0a`.
The final integrated course manifest will also include new lesson sources.

All 21 separate edited board builds yielded distinct UF2 hashes; each
passed the independent pinned native picotool ELF/UF2 load-byte conversion
and corruption probes. In addition the three independent default C
probe sources were compiled with the native pinned RP2350 RISC-V GCC
SDK and the separate native Arm SDK build/verify recipe, all passed.
**Physical execution, Android USB, serial behavior and timing unverified.**

The separate native POSIX `tests/native/priority-events.c` independently
checks real basic inversion (1/1 vs 1/3, priority restored to 1,
medium completion before vs after release), notification counts and
bits, shared and AND event flags, both clear behaviors, OR match versus
unmet AND timeout with a partial snapshot. All twelve new native variants and previous suite including watchdog passed.
Native delays establish ordering and invariants only; numerical ticks
are not compared across host/emulator/board.

Scope limitations: only bounded task-context APIs, one slot 0, count and
bits modes used in separate experiments, masks 1/2/3 below reserved
control bits. No arbitrary multi-index notifications, overwrite modes,
notification/bit FIFO, guaranteed event occurrence tracking, wrong-owner
or nested mutex operations, software timers, ISR notification/group
operations, multicore, hardware interrupt or deadline guarantees.
No physical timing inference from zero virtual elapsed ticks. Source edits
outside the qualified TinyCC subset may compile incorrectly or fail
truthfully; the lesson must not simulate missing kernel behavior.
This is local runtime qualification pending exact chapter integration,
independent review, CI and public/offline verification.

### Chapters 10–11 public acceptance and observed compiler limitation

The exact merged public tree for #27 / PR #28 is
`d0cbcb29beb6595b78030ecc209a085a22e34371` (production run
[47544477493](https://github.com/snowch/FreeRTOS-lab/actions/runs/47544477493)).
An independent public Offline save and four fresh unvisited edited
priority, notification and shared-event lessons executed against the actual
kernel with no external dependency or successful network response after
browser offline. Matching four browser-built physical-target UF2s passed
independent pinned picotool conversion. No physical board data.

A narrow TinyCC code-generation limitation was observed during the Ch10
lesson's development: the false branch of
`if (tag == 1 && !WORK_INSIDE_LOCK)` with fixed macro
`WORK_INSIDE_LOCK=1` emitted zero illegal instruction words
(at update_job+0x48 in that investigated ELF), actual emulator error 2
(illegal instruction, not a kernel assertion). The equivalent separate
nested conditions in the reviewed starter were compiled and executed
successfully. This is an observed limitation of that specific constant
condition/code arrangement, **not** proof that logical conjunction in
general is unsupported. Do not claim arbitrary C compiler conformance;
check source changes with actual build/run and expose failures honestly.

## Chapters 12–13 actual tick-hook and software timer qualification (#29)

This local qualification retains the exact kernel V11.2.0 revision
`0adc196d4bd52a2d91102b525b0aafc1e14a2386`. It does not emulate an
RP2350 GPIO edge or other external device. Actual browser timer interrupt
context is established in the pinned
[RISC-V trap handler](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/portable/GCC/RISC-V/portASM.S#L350-L366):
machine timer trap 0x80000007 advances the compare value, calls
xTaskIncrementTick, and switches only when its return requests it.
[tasks.c](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L4880-L4920)
invokes vApplicationTickHook before checking the pending yield.
The actual [notify FromISR implementation](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L8209-L8333)
and [queue send FromISR implementation](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/queue.c#L1160-L1327)
set that decision when they unblock a higher-priority task. No second
yield/context switch is called from this tick hook; a generic external
ISR must follow its own port-specific yield contract.

All previous actual profiles still have configUSE_TIMERS=0. The exact
configuration SHA-256 and every linked object descriptor/hash for those
four profiles, and the standalone model, were independently compared
against the previous generated publication and are unchanged. The two
new immutable, separately compiled actual profiles are
`freertos-timers-daemon-1-100hz` and
`freertos-timers-daemon-3-100hz`: same preemptive, time-slicing 100 Hz,
single-core target with configUSE_TIMERS=1, daemon priority 1 or 3,
command queue length 3, timer task stack 256 words. Each compiles the
real pinned [timers.c](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/timers.c)
as timers.o and a matching set including tasks.o (which creates the
actual daemon). The previous profiles do not link timers.o; model remains
kernel-free. The new timer profile config SHA-256s before chapter
integration are respectively
`40c10fd9d3c0255e9dea38b1f9d9132eb762211be87046b9c7c0db7b7775238f`,
`bc3fe19d4fe11e8981b026049f04ecd1c77a989bc809afe7443c49599baa88a4`.
The matching timers.o SHA-256s are
`6e5ea1eac4d93052abc90391887eac3135c201c35712056fd2b2f707545fbbb5`,
`7b8a43658b1816c928cad6660cdcbd384c8be56a8ab0a4c35f02ad873e85235b`.
The generated pre-chapter manifest SHA-256 was
`b275924014bdfa95443b355bb3f5b15fe512fea58381ff3b3e673c25da863b86`;
the integrated manifest will also bind new lesson sources. The mode token
remains freertos-browser, while the first allowed fixed preset is the
lesson default (timer lessons never silently fall back to the timer-off
configuration). Worker, workbench, source bundle, generator and offline
graph validate exact scenario/profile mapping independently. The internal
timer_probe is a qualification scenario, not a learner route.

Reproduce independent actual probes, separate from authored lessons:

```sh
bash tools/prepare-browser-runtime.sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory site
# In a separate terminal (optionally set PLAYWRIGHT_EXECUTABLE):
PROBE_BOARD_EVIDENCE=/tmp/lab-ch1213-board node tests/runtime-probes/ch1213/run.mjs http://127.0.0.1:8000/
tests/native/run.sh
```

The actual worker runner verifies exact source, manifest, config, build
and separate ELF identities, real console and application/kernel records,
bounded step count, and independently expected outcomes. Local proof
includes **21 genuine browser executions with 21 distinct ELF hashes**,
all below the step limit (98,471–188,864 steps), plus rejected invalid
timer-profile selections. Observed default IRQ transitions:
- One authored input request at actual tick-hook tick2 notifies the
  p3 waiting task while p2 background is running: real higher-priority
  wake flag1 and actual worker switch and return at2. With p1 worker
  same notification returns at6 after p2 background finishes, wake flag0.
  Moving injection to4 or background finish to4 changes actual return.
  Neither hook checkpoint nor Ready is an invented continuous IRQ trace.
- Single hook bounded by-value queue burst: depths1/2/3 and burst2/3
  produce actual full failures and matching ordered received payloads
  with genuine finite receive waits. First wait budget3 when injection
  is at2 yields actual wake flag1 from blocked worker. **Equality
  boundary:** when first budget2 ends at injection tick2, pinned tick
  processing has already made the waiter eligible before the hook;
  actual wake flag0 but it still receives the queued value at2. This
  is precisely why status and actual wake-request flag are not equated.
  The lesson uses budget3 first, subsequent waits2; a single hook offers
  all messages before task processing, no retry/block/printf in hook.
- Real timer daemon priority3: one-shot period3 callback at3, periodic
  period2 callbacks2/4/6; second timer as one-shot only callback2.
  Period3 tie returns two callbacks at3 and repeating6; no universal
  ordering assumed. Callback actual current task equals actual queried
  daemon handle. Stop enqueue at7 followed by separately sampled
  inactive state after service. No blocking, printf or lengthy job in
  callback; actual callback invocation distinct from nominal expiry.
- Under same-source background p2 load ending6/4/2, daemon1 delays
  actual callback to6/4/3 respectively; daemon3 invokes at3 for all.
  Separate p1 notification worker processes at6/4/3 in both presets.
  Timer service selection, callback, and deferred task processing are
  separate actual observations.
- Five distinct one-shot starts while p3 producer remains runnable
  under daemon1 depth3: zero-wait first3 accepted, final2 fail, actual
  callbacks for only accepted IDs. Positive wait2 accepts all5 and
  all5 actual callbacks; nominal call/return may share a tick, not proof
  of no blocking. Two starts with zero wait both accepted; unstarted
  timers inactive. Actual API status is not an inferred queue length.

The separate board runtime actual profile remains fixed 100 Hz,
preemptive/slicing, timer daemon4, queue8, stack256. Both board native
ports already include timers and the ISR-safe APIs. The board extractor
now requires actual symbols for the new APIs and rejects their presence
in the standalone model. Same-source learner C must report actual
accepted outcomes, callback/selection ticks, and active state; it
must not assert browser daemon1/3 or queue3 behavior on the board.
All 18 distinct same-source physical-target ELF/UF2 outputs from the
probe passed independent pinned native picotool conversion and corruption
probes; same C across browser daemon profiles yields the same separate
fixed-board binary. Three representative C probe sources also compiled
and passed pinned native RP2350 RISC-V SDK and separate Arm builds.
Board artifacts and all timings remain build-only; no flashes, Android
USB runs or serial measurements.

The preliminary immutable graph with all six actual presets and model
passed the exact-byte/closure/negative checks (163 core files, 11,537,450
bytes). Independently, after explicit Save offline, shutting down the
local origin and setting Chromium offline, the actual immutable worker
compiled the same load-end4 C with both new profiles: daemon1 callback4
and worker4, daemon3 callback3 and worker4; zero origin requests after
shutdown. This pre-chapter probe verifies cached executable dependencies,
not complete authored route coverage; all new learner routes and
selectable profiles must also pass the #25 exhaustive matrix.

Ten independent new native POSIX variants in tests/native/isr-timers.c
exercise actual tick-hook notify/queue wake, full/FIFO status, real timer
daemon handle and one-shot/repeat processed inactive, relative ordering
under background interference, timer command queue acceptance/callback
correspondence. Native test-local timer configs and C11 lock-free host
atomics are not learner compiler/hardware capability claims. Full native
prior/model suite and watchdog passed. Numerical tick values are not
compared across host, browser or board.

Boundaries: only the demonstrated timer-hook input fixture and bounded
ISR-safe task-notify/queue APIs; no arbitrary external IRQ, GPIO edge,
nested preemption, arbitrary ISR priorities/masks, timers FromISR, or
timer-deferred event-group calls. No I/O/locking/allocation/blocking inside
hook, no duplicate yield in this selected tick handler. No timer
callback deadline/physical latency or guaranteed count under arbitrary
overload. Timer command acceptance is not execution. All statements
remain local qualification pending integrated exact chapter, CI, whole
course Offline and publicly verified deployment.

## Chapter 14 bounded liveness and overload qualification (#32)

Independent probes in `tests/runtime-probes/ch14/` execute the unchanged
pinned V11.2.0 kernel (`0adc196d4bd52a2d91102b525b0aafc1e14a2386`)
on the existing default single-core RV32 preemptive/time-slicing profile.
No new runtime or board configuration is introduced. This is a finite
experiment, not a proof of liveness for arbitrary scheduling or a physical
Pico 2 timing guarantee. The probes are independent complete C applications,
not the published lesson sources.

Pinned semantics: ordinary
[semaphore/mutex take](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/queue.c#L1655-L1867),
[single-kernel inheritance/disinherit implementation](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/tasks.c#L6639-L6826),
and [length-one overwrite contract](https://github.com/FreeRTOS/FreeRTOS-Kernel/blob/0adc196d4bd52a2d91102b525b0aafc1e14a2386/include/queue.h#L519-L597).
Only two distinct ordinary mutexes, checked same-owner releases and finite
waits are exercised; no recursive/repeated take, wrong-owner give,
permanent deadlock or general nested-priority-inheritance algorithm is
demonstrated. The first-lock holding delay is diagnostic.

With the actual generated asset manifest SHA-256
`c0bff735876164294ff93b78ede9c53968b4bfa4100e24d2ed2bfdc73efde94e`,
the standalone probe runner passed **16 actual browser executions**, each
with a distinct ELF hash, 98,058–181,032 emulator steps, below the
1,000,000-step bound, actual stdout/checkpoints and exact submitted source,
config, manifest, build identity and linked-object list:

- Opposite first-lock order produces actual overlapping first holds and
  second requests. A requests R2 at 2 with wait 3, B requests R1 at 2
  with wait 5; A fails at 5, releases its R1, B succeeds at 5 and gives
  both. With B's wait 2, B fails at 4 and returns R2, A succeeds at 4.
  With a common R1-before-R2 order, B requests R1 at 1 without holding
  anything, A takes R2 at 2 and releases both, B obtains R1/R2 and both
  complete. Both mutexes end available in every case. Observer's two
  Blocked samples at tick 3 require the acquisition brackets to explain
  the cycle; parked tasks can also be Blocked after a successful run.
  Equal second budgets 2/2 and 4/4 both yield A's timeout and B's success
  at tick 4 or 6 respectively in this specific fixed profile; raw record
  order establishes this boundary case, not a universal same-tick rule.
- In the bounded tight zero-wait retry, High remains eligible and sees no
  signal, ends at tick 6, and Low first runs and gives at 6. The final
  signal count is 1. The count of unsuccessful attempts is an observed
  compiler/application-specific count, not a CPU-demand prediction.
  Actual delayed retry at gap 1 permits Low to give at 2 and High obtains
  at 3; gap 2 obtains at 4. A single positive wait obtains at 2.
  Successful modes consume the token with final count 0. This finite
  capture shows a missed opportunity for Low, not indefinite starvation
  or a guarantee of progress after timeout.
- On a real length-one queue, zero-wait drop-newest at producer gap 1
  accepts 1,2,5 and rejects 3,4; consumer receives 1,2,5. Overwrite accepts
  all five calls yet consumer receives 1,4,5. Gap 2 yields drop 1,2,3,5
  (4 rejected) vs overwrite 1,2,4,5 (all accepted). At aligned gap 3,
  producer runs before consumer at each equal-tick service boundary in
  this fixture; both policies deliver all five. Actual full payloads
  remain copied despite modifying the sender's original buffer; zero-wait
  failures do not supply data. The finite known five offers allow leading,
  internal and trailing gap checks. A live unknown-length stream cannot
  generally detect trailing omissions, and an accepted overwrite is not
  an observation of which prior item was replaced. Absolute snapshots
  permit resynchronization; do not apply a missing delta or silently
  replace must-deliver commands.

Reproduce using built actual assets (not synthesized results):

```sh
bash tools/prepare-browser-runtime.sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory site
# separate terminal, optional PLAYWRIGHT_EXECUTABLE for local Chromium
PROBE_BOARD_EVIDENCE=/tmp/ch14-board node tests/runtime-probes/ch14/run.mjs http://127.0.0.1:8000/
tests/native/run.sh
```

Every actual probe separately compiles the exact edited C to an RP2350
RISC-V ELF/UF2 using the existing fixed qualified board build assets.
All 16 distinct UF2 files were independently checked against the exact
ELF load segments, pinned native picotool conversion and negative
corruption probes. For each exported evidence directory, use
`tests/firmware/verify_rv32.py firmware.elf firmware.uf2 actual
--source lesson.c --expected-source-hash <sha256> --prefix <pinned
RISC-V tools prefix> --picotool <pinned picotool>`. Independently
compiled native SDK GCC RISC-V and Arm secure baseline/edited probe
applications also passed (six variants each, twelve builds); the six
native RISC-V ELFs independently matched native UF2 conversion. The
native Arm source-project build uses `tools/build-pico2-lesson.sh`;
the independent RISC-V SDK build uses `firmware/pico2/browser-rv32`
with the same pinned SDK, kernel, community port, toolchain and exact
`LAB_SOURCE` CMake input. Board configuration and timing differ; no
physical execution/USB/Android or measured rate claim is established by
these artifacts.

The independent native POSIX suite adds eight actual kernel cases,
checking finite two-lock rollback both directions, common order,
bounded retry/yield/direct wait, binary token conservation, and
length-one drop/overwrite on copied complete records with observed
sender-buffer mutation and coordinated bursts. Test-local lock-free
C11 atomics are host reference bookkeeping only. The full native
suite, prior teaching models and watchdog test passed. Host tick values
are not asserted equal to browser or hardware times.

A draft probe using `id && LOCK_ORDER == 0` with the constant-false
right branch reproduced the known TinyCC constant-fold short-circuit
code-generation trap. The equivalent nested conditions in the
published probe pass all variants; no compiler patch or general ban
on logical conjunction is asserted. All Chapter 14 evidence here is
local qualification pending independently reviewed exact authored
lesson integration, Offline regression, CI and public verification.

### Chapter 15 memory capability (fixed browser profile)

The selected actual memory lessons use the independent fixed
`freertos-memory-100hz` kernel/port build. It preserves single-core
preemption, time slicing, 100 Hz ticks and the 64 KiB heap_4 configuration,
with software timers disabled. It enables static and dynamic allocation,
kernel-provided static idle-task memory, a required application-supplied
malloc-failed hook, and `uxTaskGetStackHighWaterMark`. These additions
are not enabled on previous fixed profiles. A complete original C
program supplies the bounded returning hook; missing hook is a genuine
link error. The kernel-free fragmentation model uses none of these APIs.

Its exact generated header SHA256 is
`eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5`.
Only the three designated Ch15 actual lesson scenarios and internal
`memory_probe` are allowed to use it. The complete separate object set,
configuration, source export, typed capability metadata and scenario
binding are checked by the worker, content/graph generation and offline
closure tests. All preceding kernel/profile objects remain
byte-identical when compiled from the same pinned inputs.

Independent probes and a native host fixture are recorded in
`docs/architecture/ch15-memory-prequalification.md`.
From a generated canonical site, `bash tests/runtime-probes/ch15/run-production.sh`
verifies exact copied production assets, independently rebuilds and
compares the memory objects, runs 12 actual WASM C/linker/kernel
experiments with exact source receipts, then runs native GCC/ld builds
of the same C in the selected CPU emulator. It checks actual copied
queue behavior, allocation/pointer ownership, failure/recovery, and
safe calibrated stack watermarks. Numeric stack high-water readings can
differ across compilers; they are scanned unused words, not exact
current free bytes or proven worst-case headroom. Physical board memory
and stack behavior are not implied by emulated execution.

### Chapter 16 timing-analysis feasibility (#40)

Chapter 16 adds no new kernel, profile, runtime object, or board
configuration. The actual ordinary mutex/finite delay fixture uses
only the existing default `freertos-browser` emulator profile. Actual
API call/return brackets, sampled base/effective priority and task
selection/state evidence distinguish planned release, observed release,
lock blocking, and nominal versus actual response. The cap on the
synthetic elapsed-tick loop is independent of its time target; an
exhausted cap is an incomplete observation, not a completed response.
No iteration count or elapsed tick window establishes C or WCET.

The other two programs are kernel-free bounded C models using exact
integer arithmetic and logical service units. The first separates
utilization, fixed-priority response-time analysis and a finite FIFO
job schedule; late completion, overdue unfinished and right-censored
jobs are distinct outcomes. The second separates blocking allowance,
higher-priority jitter and nominal deadline comparison. A per-task
arithmetic result outside the assumed workload premises does not
certify the system, and a failed conservative test is not necessarily
a witnessed miss. See [independent prequalification evidence and
reproduction](architecture/ch16-timing-prequalification.md). Actual
native POSIX kernel order/API checks and independent board ELF/UF2
build verification are separate evidence domains. The authored
Chapter 16 public qualification remains subject to exact-head review,
CI and deployed verification.
