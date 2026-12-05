# Execution-mode and scope matrix

This is an evidence ledger, not a promise that every FreeRTOS feature works in every execution domain. Update it with the exact test or deployment evidence before promoting any capability. The selected runtime is initially a limited **RV32 single-core machine emulation** using the upstream RISC-V port, not an RP2350 board emulator.

| Mode | Meaning | Current status |
| --- | --- | --- |
| Concept model | Original teaching rule set, not FreeRTOS; explicit assumptions | Planned; no model chapter implemented |
| FreeRTOS (browser) | Actual edited learner C compiled and linked locally; pinned actual kernel/port executed by a WASM CPU emulator | Local feasibility proof; public qualification pending |
| FreeRTOS (Pico 2) | Actual RP2350 firmware for an identified board/ISA/SDK | Planned; physical measurements not performed |
| Recorded hardware trace | Imported external measurements with raw provenance | Planned; no hardware trace data supplied |
| Native reference | Independent actual POSIX FreeRTOS target for comparing API effects/order | Automated checks merged (#3/#4); not a learner mode or timing calibration |

## Selected browser target, initial profile

The matrix describes the initial emulated target being qualified. “Local proof” means an observed actual local run, not a public release or a universal API compatibility claim. “Deferred” requires additional implementation and tests.

| Capability | Evidence / status |
| --- | --- |
| Edited freestanding C, RV32 ELF compile/link | Local proof: TinyCC app object + GNU linker WASM + prebuilt kernel runtime. Actual edited reading observed. |
| Task entry, separate task contexts, retained C locals across blocking | Local proof: two-task starter, queue reference and native counterpart. |
| Highest-ready-priority preemption, tick-driven equal-priority time slicing | Local proof: real upstream context-switch assembly and emulated machine timer; two lower-priority busy loops, tick 3 wake of high-priority task. |
| Queue create/send/receive and empty queue wakeup | Local proof: real API return values and app checkpoints; not full queue capacity/timeout matrix. |
| Dynamic allocation, counting semaphore give/take, mutex ownership/inheritance/disinheritance | Local proof: reference assertions and switch hook. No exhaustion or fragmentation claims. |
| Direct-to-task notification | Local proof: receiver wakeup via `xTaskNotifyGive` and tick-hook `vTaskNotifyGiveFromISR`; not all notification modes. |
| Critical section / M-mode interrupt boundary | Local proof in the actual RISC-V port, not a full device interrupt controller; qualify additional critical-section scenarios before lesson claims. |
| Real machine timer trap | Local proof: actual `mcause=0x80000007` and notification wake flag in tick hook; timer advances in emulated step domain, not guaranteed cycle fidelity. |
| Compiler diagnostics, fresh builds, trace capture and stop/reset | Local proof; public exact-head qualification pending. |
| Editable kernel configuration | **Not supported initially**. `FreeRTOSConfig.h` is visible and fixed; port/kernel compiled in build step. Future configurations must be independently built and tested. |
| Arbitrary C/standard library, learner inline CSR assembly | **Not supported.** TinyCC freestanding integer C subset; narrow GCC-built adapter for CSR/port operations. |
| Software timers, event groups, stack high-water mark, tick wrap, allocation failures | Deferred; must be qualified before teaching as observed real kernel behavior. |
| Physical GPIO/peripheral interrupts, tickless, multicore | Deferred; no Pico 2 emulation or hardware equivalence claim. |
| Hardware times, guarantees, energy, cycle accuracy | **Not claimed**. No physical test data; host elapsed time only describes the browser workload. |

The native reference tests and direct-port experimental evidence are linked in [the architecture decision](adr-001-browser-target.md); they do not uplift an unsupported browser feature.
