# ADR 001 — Browser kernel execution target

**Status:** accepted for the scoped initial public browser profile; not a blanket compiler, ISA or hardware qualification.
**Parent:** [#2](https://github.com/snowch/FreeRTOS-lab/issues/2) / [epic #1](https://github.com/snowch/FreeRTOS-lab/issues/1).

## Decision drivers

The course must execute the learner's edited C against the actual pinned FreeRTOS kernel, without remote compilation, sign-in, cross-origin isolation, or custom headers. The browser is not a hard real-time host. The platform must have real resumable task contexts, delays, blocking, scheduler decisions, an honest interrupt boundary, bounded execution and meaningful traces; it must support public static distribution with third-party provenance.

The independent baseline is the actual upstream GCC/POSIX port, covered by [native-reference.md](native-reference.md). Native results compare API invariants and partial order, never elapsed wall time against emulator time.

## Candidate A — direct WASM port with stackful continuations

[Source-only alternative investigation and captured browser evidence](../../research/direct-wasm/README.md).

An original experimental port compiled the exact V11.2.0 kernel, learner C and adapter in Chromium using Clang/LLD plus Binaryen Asyncify. Each task has a separate linear-memory and continuation stack; explicit port yield, blocking API, idle advance and explicit injected tick boundaries permit real kernel scheduler selection and resumed task stacks.

Observed in local Chromium (cross-origin isolation false): two independent stackful tasks, empty queue receive and sender-triggered higher-priority preemption, retained local cumulative readings, unseen literal edits, deterministic rerun, slicing configuration at explicit virtual tick boundaries, mutex inheritance versus binary semaphore, nested critical/preemption boundary, synthetic ISR-like callback with FromISR wakeup, genuine compiler diagnostics and worker termination. This is promising evidence, not arbitrary-instruction preemption: uninstrumented busy loops cannot be interrupted by a virtual tick. A dedicated Worker can be terminated; it does not make these loops preemptible. The design would need maintenance of a project-specific port and compiler continuation transformation; published toolchain packaging also needs a resolved licence chain for all wrapper components.

## Candidate B — embedded RV32 firmware in a WASM CPU emulator

The first local prototype compiled C, unmodified FreeRTOS, its upstream GCC/RISC-V port/assembly, and a minimal runtime using GCC, assembler and linker running inside a dedicated browser Worker; mini-rv32ima compiled to WASM executes real RV32 machine instructions and machine timer traps. This provides independent native C task stack frames and actual interrupt entry/return at emulated instruction boundaries. No RP2350 board/peripheral emulation is claimed.

Actual observed example (Chromium, static local HTTP, 375px):

- Reference scenario: high priority receives from a queue, tries low-owned mutex; switch hook reports low effective priority 3 then 1, high receives 731 and retains local 42, checkpoints 1–8, final tick 3. Independently compiled unseen edit 9927 changes received value and ELF hash, repeat exact event sequence/hash.
- Busy loop fixture: two equal-priority tasks execute without task API calls; timer advances at emulated instruction boundaries, switches at ticks 1 and 2, machine timer interrupt `mcause=0x80000007` at tick 3, actual `vTaskNotifyGiveFromISR` wake flag 1, high priority resumes.
- Syntax error from actual compiler, deterministic rerun and cancellation during compilation observed. No browser deadline or physical measurement asserted.

The initial downloadable GCC WASM distribution is **not approved for redistribution**: exact corresponding source, toolchain build licence and pinned build provenance were not fully established. It was used only in the investigation. It must not be packaged into public artifacts.

A replacement has separately compiled learner C using the pinned freestanding TinyCC RV32 WASM, linked it with real upstream kernel and port objects built by pinned native GCC using locally bundled GNU linker WASM, and executed the result using the same emulator. This still compiles/links the user's complete C program in the browser. Kernel/target configuration is fixed and visible for this qualification; it is not claimed editable. Compiler limitations, particularly unsupported inline assembly and some C/ABI features, are qualification constraints, not grounds for replacing source with a mock or bypassing real kernel execution.

## Selected architecture

Select **Candidate B**, with TinyCC + GNU linker and pinned native kernel/runtime objects, to the public qualification gate. The actual upstream RTOS target port and instruction-boundary timer semantics are closer to the required teaching mechanisms than a new continuation-based virtual port. We avoid incorrectly marketing cooperative safepoints as arbitrary C preemption. Candidate A remains a documented alternative for direct WASM/portability work, not a fallback that silently changes execution mode.

The browser target is a small **emulated single-core RV32 machine profile**, not a Pico 2. The host toolchain can build the pinned upstream kernel and fixed configuration separately. Every browser run must compile the learner's current source, link it to the exact kernel/runtime objects and run a fresh emulator instance. Changing config is unavailable until a new actual-kernel configuration is built and separately qualified.

## Qualification evidence and gates

- Public project-subpath static deployment with all assets local, including applicable source archives/notices and reproducible asset checksums; no reliance on cross-origin isolation.
- Browser tests on exact generated artifact: unseen source edit, retained task stack/local state, real queue block and wake, highest-priority scheduling, equal-priority time slicing, actual mutex inheritance and semaphore, machine timer trap and ISR-safe notification, deterministic rerun, syntax failure, runaway limits and stop/reset, stale-message suppression.
- Independent comparable native assertions on queue, mutex, local preservation and busy-loop preemption, not a second visualization implementation.
- Kernel hook/event schema and explicit distinction between actual switch checkpoints, app-supplied records and any derived measures. Exact build and source identity, fixed visible configuration, resource bounds, time-domain labels.
- Pin exact asset sources/tool revisions, inspect redistribution requirements, ship complete corresponding source for copyleft toolchain assets; no initial GCC WASM binary.
- Desktop and narrow mobile checks, size and cold/warm measurements with host and caching conditions recorded, independent reviews on exact head and required green CI.

All applicable initial gates were met at public revision [dc51824](https://github.com/snowch/FreeRTOS-lab/commit/dc51824abde6f251d1b61502d602c8b286db93f8), verified on the [public project path](https://snowch.github.io/FreeRTOS-lab/) and recorded in [#2](https://github.com/snowch/FreeRTOS-lab/issues/2). [Main CI 47513693455](https://github.com/snowch/FreeRTOS-lab/actions/runs/47513693455) passed native reference, static browser, fail-closed aggregate, deployment and exact-version public browser verification. Public observed values: queue 37,38,39 → 53,54,55 after source edit; reference checkpoints 1–8 and effective priority 1→3→1, edited 9927 retained local 42, replay byte-identical event sequence and ELF; real timer trap MCAUSE 0x80000007 and ISR notification flag 1 at tick 3, both busy-loop counters nonzero. Public browser elapsed receipt/build/run were approximately 330/65/9 ms on the first test and 42/61/2 ms on a repeated reference test, not physical target timing. Full live syntax/link failures, bounds, cancellation, integrity/retry, mobile widths and source downloads passed. Independent lead public execution also confirmed actual edits and ISR; its local cloud Node route-fetch failure was an IPv6 transport issue, not a successful failure-injection test. The full public CI suite completed successfully.

The scoped initial profile is therefore qualified for Chapter 1 development. Kernel configuration is still fixed and visible. New APIs, profiles, instrumentation claims and additional C constructs must be tested before use in lessons. The inherited GNU linker exact historical Emscripten binary rebuild version remains documented as a provenance limitation. There is no physical hardware timing or broad phone benchmark claim. No lesson may label a conceptual model as actual FreeRTOS.
