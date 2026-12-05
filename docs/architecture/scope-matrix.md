# Execution-mode and scope matrix

This is an evidence ledger, not a promise that every FreeRTOS feature works in every execution domain. Update it with the exact test or deployment evidence before promoting any capability. The selected runtime is initially a limited **RV32 single-core machine emulation** using the upstream RISC-V port, not an RP2350 board emulator.

| Mode | Meaning | Current status |
| --- | --- | --- |
| Concept model | Original teaching rule set, not FreeRTOS; explicit assumptions | Standalone C models and genuine C console, exact public main `be3ada2` (CI 47529982922); logical slots/other explicitly defined model indices only |
| FreeRTOS (browser) | Actual edited learner C compiled and linked locally; pinned actual kernel/port executed by a WASM CPU emulator | Actual browser runtime, lifecycle, console and four selected fixed configurations verified on public main `be3ada259825c5ed9ccb19b4ee1af2aedbc57da8` (CI 47529982922; #17); #19 queue/context subset locally qualified, integrated chapter/public evidence pending |
| FreeRTOS (Pico 2) | Actual RP2350 firmware for an identified board/ISA/SDK | Browser-built separate RP2350 RISC-V SDK/FreeRTOS UF2 and native Arm build-only fallback; public `be3ada2`, CI 47529982922 (#17, all 19 lesson routes and named edits). Physical Android/board/serial/timing not tested |
| Recorded hardware trace | Imported external measurements with raw provenance | Planned; no hardware trace data supplied |
| Native reference | Independent actual POSIX FreeRTOS target for comparing API effects/order | Automated checks merged (#3/#4); not a learner mode or timing calibration |

## Selected browser target and fixed configurations

The matrix describes the selected emulated target and exact fixed scheduler configurations. “Qualified scenario” means an observed actual named browser run on the reviewed and publicly verified profile, not universal API compatibility. “Deferred” requires additional implementation and tests.

| Capability | Evidence / status |
| --- | --- |
| Edited freestanding C, RV32 ELF compile/link | Qualified scenario: TinyCC app object + GNU linker WASM + prebuilt kernel runtime. Actual edited reading observed. |
| Task entry, separate task contexts, retained C locals across blocking | Qualified scenario: two-task starter, queue reference and native counterpart. #19 local actual nested helper probe before/after delay retained 30/210 and returned 46/316; B edit 100→40 retained 90, returned 136. This supports source-level continuation only, not exact live register values or stack frame layout. |
| Highest-ready-priority preemption, tick-driven equal-priority time slicing | Qualified scenario: real upstream context-switch assembly and emulated machine timer; two lower-priority busy loops, tick 3 wake of high-priority task. |
| Task creation/deletion hooks, explicit state samples, suspension/resumption and idle/current handles | Actual lifecycle and console public qualification at `3ac2d9a`, CI 47527795846; no stale handle or physical memory-reclamation timing claim. |
| Separate conceptual C poll/state-machine/cooperative model | Standalone model public qualification at `3ac2d9a`, CI 47527795846; two model support/startup objects plus shared console, no FreeRTOS API/header/link, edit and deterministic replay. Logical slots only. |
| Queue create/send/receive and empty queue wakeup | Qualified initial reference scenario. #19 local default-profile actual C qualification: by-value two-field struct copy, zero-wait send/receive, peek, capacity 2→3, FIFO, messages waiting/spaces available; finite send/receive wait success/timeout and sampled Blocked states. Pointer-item static-pool ownership with equality-checked slot index and unchanged owned data; no raw queue memory or arbitrary pointer arithmetic. Canonical integrated/native/public qualification pending. See [runtime evidence](../browser-rv32-runtime.md#chapters-67-queue-and-context-qualification-19). |
| Dynamic allocation, counting semaphore give/take, mutex ownership/inheritance/disinheritance | Qualified scenario: reference assertions and switch hook. No exhaustion or fragmentation claims. |
| Direct-to-task notification | Qualified scenario: receiver wakeup via `xTaskNotifyGive` and tick-hook `vTaskNotifyGiveFromISR`; not all notification modes. |
| Critical section / M-mode interrupt boundary | Tested scenarios in the actual RISC-V port, not a full device interrupt controller; qualify additional critical-section scenarios before lesson claims. |
| Real machine timer trap | Qualified scenario: actual `mcause=0x80000007` and notification wake flag in tick hook; timer advances in emulated step domain, not guaranteed cycle fidelity. |
| Compiler diagnostics, fresh builds, trace capture and stop/reset | Qualified in exact public browser tests. |
| Editable kernel configuration | Arbitrary config edits **not supported**. #17 independently compiled fixed actual profiles: default 100 Hz preemptive/slicing, 100 Hz no slice, 100 Hz cooperative, 200 Hz preemptive/slicing. Local actual Chromium probes: equal busy peers observed first 0/1 vs 0/-1; high task wake tick 1 vs 3 preemptive/cooperative; selected config digest and profile identity bind separate kernel/port objects. Exact integrated/public #17 qualification passed at `be3ada2`, CI 47529982922. |
| Actual periodic delay and tick quantization | #17 real `xTaskDelayUntil` returns 1/0/0 at positive/equal/late; actual `pdMS_TO_TICKS(25/15/5)` constants 2/1/0 at 100 Hz, 5/3/1 at 200 Hz in local Chromium. Dynamic 64-bit conversion fails compiler; no general 64-bit claim. Exact integrated/public #17 qualification passed at `be3ada2`, CI 47529982922. |
| Actual C console | #12/#15 public build `3ac2d9a` (CI 47527795846): genuine guest stdout, separate diagnostics, timing-sensitive capture sealed before print. Limited supported stdio subset. |
| Arbitrary C/standard library, learner inline CSR assembly | **Not supported.** TinyCC freestanding integer C subset; narrow GCC-built adapter for CSR/port operations. #19 actual probe revealed an incorrect compiled pointer-subtraction result for a nonzero slot in a static array; use equality with &pool[i] and bounds check to identify a slot. Do not claim general pointer-difference or arbitrary struct assignment support. |
| Software timers, event groups, stack high-water mark, tick wrap, allocation failures | Deferred; must be qualified before teaching as observed real kernel behavior. |
| Physical GPIO/peripheral interrupts, tickless, multicore | Deferred; no Pico 2 emulation or hardware equivalence claim. |
| Hardware times, guarantees, energy, cycle accuracy | **Not claimed**. No physical test data; host elapsed time only describes the browser workload. |

The native reference tests and direct-port experimental evidence are linked in [the architecture decision](adr-001-browser-target.md); they do not uplift an unsupported browser feature.

For optional hardware build-only evidence and board validation limitations, see [Pico 2 browser UF2 qualification](browser-pico2-uf2-gate.md), [native RISC-V preparation](pico2-rv32-native-preparation.md) and [Pico 2 feasibility](pico2-feasibility.md). Board builds remain their independently fixed 100 Hz preemptive/slicing configuration, not the selected emulated profile. Physical Android USB transfer, board execution/serial/timing are not tested. Browser and physical domains are never interchangeable.
