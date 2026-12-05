# Feasibility alternative: direct WebAssembly FreeRTOS port

**Status: experimentally viable, not selected/production-qualified.** This investigates epic #1 §2.2's first candidate. All results below were observed on 2026-12-05 from the real upstream FreeRTOS kernel in Chromium, compiled/linked in the browser. This is **local static HTTP evidence**, not a successful public GitHub Pages deployment, a complete workbench, physical hardware, or arbitrary-instruction preemption. Neither this exploratory source nor the alternative compiler results alone satisfy the epic's publication gate.

## Architecture and why it matters

The pinned kernel's own `tasks.c`, `queue.c`, `list.c` and `portable/MemMang/heap_4.c` are compiled unchanged with the edited application's C and a small original browser-specific port. A browser-native Clang and LLD (themselves WASM) compile each translation unit, link a standalone Wasm executable, and Binaryen performs the **Asyncify** transformation. No prebuilt learner answers and no JavaScript RTOS scheduler.

- The kernel chooses the highest ready task in `vTaskSwitchContext()`; a host-import boundary unwinds the outgoing Wasm call stack with Asyncify. The host restores the incoming task's saved linear-memory shadow C stack pointer and rewinds its Asyncify stack or starts its entry function if new. It never selects by modeled priorities. Both stacks occupy disjoint portions of the actual task's FreeRTOS stack allocation; an experimental generation counter distinguishes reused storage.
- A port-level mask and critical-section nesting counter defer dispatch until the outermost exit; a virtual interrupt runs with dispatch deferred until exit. A scheduled, single, nonnested virtual callback can invoke real FreeRTOS `FromISR` APIs. No claim is made about actual device register/interrupt priorities.
- **Timing is explicitly virtual.** The Idle hook or a learner's `lab_tick()` call advances a tick with the real `xTaskIncrementTick()`. It does not interrupt arbitrary C instructions, emulate cycles, model instruction execution cost, or measure hardware microseconds. A non-yielding loop can prevent another task from running and even stop virtual time from advancing.
- Each build/run uses a fresh disposable Web Worker. It delivers a run ID, sequence, phase and either result or error; the parent terminates it on Stop or timeout. Heartbeat/step within a non-yielding Wasm call is not promised. Fixed 2 MiB guest memory, 512 KiB kernel heap, bounded 64 KiB source, 1024 trace records, 4096 actual context swaps, 24 virtual ticks, 30-second controller timeout default. Threshold violation yields an error, not fabricated results.
- Trace kind 0 is actual kernel `traceTASK_SWITCHED_IN` (scheduler selection, including possible same-task selection), 3/4 actual `traceTASK_PRIORITY_INHERIT/DISINHERIT`, 5/6 virtual ISR entry/exit, kinds >=100 application observations. Same-tick order is sequence order. The test schema uses opaque TCB addresses as identity within a run, not learner-facing names or IDs stable across builds. Source/config/kernel/compiler/runtime version hashes are present; production should hash the actual runtime JS artifacts too.

Technical references: [kernel V11.2.0 exact revision](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386), [Emscripten fibers API (separate C and Asyncify stack concepts)](https://emscripten.org/docs/api_reference/fiber.h.html), [Asyncify docs](https://emscripten.org/docs/porting/asyncify.html), [Emscripten threading constraints](https://emscripten.org/docs/porting/pthreads.html). An independent, unrelated [Zephyr Wasm port at 02724f8…](https://github.com/beriberikix/zephyr-wasm-soc/tree/02724f8e1175d426cd7956de504bcf9a4bc15cce) provides a useful conceptual precedent for context switches and cooperative safepoints; its port source is not imported here.

## Reproduce the local investigation

Prerequisites: Bash, Git, Python 3, Node/npm and Chromium, Python Playwright. Observed test environment: Debian x86-64 Linux, Chromium 156.0.8078.79, Node v24.22.3, npm 11.19.1.

```sh
# from this directory
./prepare.sh
# terminal A: server on a static subpath; no response-header setup, no remote compiler
python3 -m http.server 8769 --bind 127.0.0.1
# terminal B, same directory:
python3 test-worker.py
python3 extras.py
python3 verify.py
```

Set `CHROMIUM_EXECUTABLE` if the executable is not named chromium; `SPIKE_URL` overrides the static test URL including /spike/worker-test.html. Headless browser tests use --no-sandbox in this isolated exploratory environment. The preparation script fetches an exact clean kernel revision, installs the committed npm lock, creates a local C source bundle from that kernel plus original demonstration sources, verifies compiler binary hashes, and builds the worker bundle. No third-party binary/source is checked into this source-only directory. **Do not deploy generated assets until the licensing audit is complete.** The test runners create `worker-results.json` and `extra-results.json`; the verifier asserts independent expected values and order, not just snapshot text. Captured original results can be inspected in `records/` and independently checked without rebuilding using `python3 verify.py --recorded`. The JSON bundle's insertion order can vary with filesystem order; replays of a given bundle have identical identity, but the build ID need not match the captured ID when rebuilt elsewhere.

## Observed results

Chromium loaded all assets from localhost and reported `crossOriginIsolated=false`; no SharedArrayBuffer or cross-origin isolation was required. Source changes were injected into the complete editable C source passed to a fresh in-browser compilation, not a parameter passed to a prerecorded guest. The tests did not simulate source changes through a finished UI because no course workbench exists here.

| Case | Independent expectation | Actual browser evidence |
|---|---|---|
| Two tasks: sensor priority 2, reader priority 3 | Initial source reading 7, +3 each iteration, delay 4; reader waits on empty queue then preempts sender and retains cumulative local | Reader on ticks 0,4,8,12,16,20: 107,117,130,146,165,187; kernel switch hook selects priority 3 immediately after each send checkpoint |
| Change literal 7→13 in complete C | New arithmetic sum and distinct build ID | 113,129,148,170,195,223; build SHA prefix changed from 55c874b838c4 to 1d08e14f1ab4 |
| Replay | Same source/config, fresh worker, identical trace | Exact build SHA and event array equality |
| Equal priorities, time slicing on | A/B alternate at explicit tick boundaries | B,A,B,A,B,A at ticks 0..5, each preserves loop local 0,1,2; initial dispatch order is configuration/creation dependent |
| Time slicing off | First runs until it suspends | B,B,B,A,A,A at ticks 0..5 |
| Mutex inversion | Inherit high priority, finish low hold before medium, then disinherit | Actual inherit priority 3 at tick 2, disinherit to 1 at tick 5; high takes at t5, medium begins t5 |
| Binary semaphore instead | No inheritance, medium delays low | No inherit/disinherit event; medium starts t3, high acquires t9 |
| Critical section | Receiver is ready but cannot preempt until outer exit | Sender checkpoints 1,2, receiver 42, sender 3, all tick 0 |
| Virtual interrupt | ISR at t3, wakes blocked high via `xQueueSendFromISR` after simulated ISR boundary | Actual callback asserts higher priority woken; entry, exit, receiver got 99 at tick 3 |
| Invalid C | Real compiler diagnostic, no success result | `lab/app.c:18:22: error: expected expression`; typed error without trace |
| Non-yielding loop in main before scheduler | Stop terminates worker | `stopped` after execution phase; loop has no virtual tick boundary; this is not a scheduled-task preemption test |
| Native-reference equivalent, value 731 | Same 8-checkpoint order/API assertions as independent POSIX fixture | Order 1..8, receiver 731, retained local 42 |
| Native-reference equivalent, unseen edit to 1937 | Changed compiled value; same order and retained local | Order 1..8, receiver 1937, retained local 42, changed build ID |
| Excessive evidence | Terminate with actual diagnostic | `Trace event limit exceeded` on >1024 application records |

The browser native-equivalent fixture was adapted from the separately authored FreeRTOS Lab native C test: stdio/exit were replaced by explicit evidence checkpoints and task suspension; the kernel API/ordering/canary assertions remain. It also checks counting semaphore give/take and task notification behavior. This is independent comparison of partial order and API effects, **not equality of timing domains**. Native-equivalent and excess-event tests ran at a 375×812 emulated mobile viewport with 4× CDP CPU throttling requested. This is evidence of browser test feasibility, not validation on a physical phone or a measured 4× worker slowdown.

`verify.py` passed all 11 dedicated worker scenarios and the 3 extra scenarios. Guest Wasm sizes ranged 9,993–21,375 bytes. Dedicated-worker build+instrument time, measured inside the worker after initialization, ranged 2.67–6.07 s; execution took 3.6–28.6 ms. In the throttled emulated-mobile native-order cases build times were 4.26/3.38 s, guest 21,375 bytes. These wall times describe this environment, not MCU performance. Initial exploratory (non-worker) alternative compiler run took ~4.75 s cold, ~1.93 s repeat, but used a different compiler distribution.

The four compressed compiler/sysroot assets total 28,999,896 bytes. Original worker bundle built via esbuild totaled 15,833,063 bytes raw, ~2.84 MB gzip, source bundle 1,336,767 bytes raw. Worker readiness/import startup before timing is not included; browser cache and machine factors affect perceived launch time. No device memory profiling or physical mobile benchmarking yet.

## Provenance and redistribution

- **FreeRTOS:** V11.2.0 commit `0adc196d4bd52a2d91102b525b0aafc1e14a2386`, MIT. Source fetched pristine, no upstream kernel modifications; preserve upstream MIT notices.
- First exploratory proof used [msorvig/llvm-wasi dist at 631b681f…](https://github.com/msorvig/llvm-wasi/tree/631b681f49ffcb254e25adfd7738c299fe045435) (source main at `4fa545e95978faef927439b48955281463431e92`; 58 MiB wasm + 23 MiB sysroot). No clear wrapper-level license was found, so **no code from it or its assets is included in this reproduction**. It is not a redistributable selection.
- Actual recorded dedicated-worker tests used [@live-codes/clang-wasm 0.3.0](https://www.npmjs.com/package/@live-codes/clang-wasm/v/0.3.0), MIT, Clang/LLD 22.1.8 (LLVM revision `ca7933e47d3a3451d81e72ac174dcb5aa28b59d1`, Apache-2.0 with LLVM exception). Its documentation supplies exact asset hashes, binary notices, WASI SDK 33.0 headers/source notices, and modifications to memfs. `prepare.sh` verifies the four actual hashes. **Open license concern:** package THIRD-PARTY-NOTICES specifically recommends confirming memfs source license terms with its upstream author because that file lacks a per-file header; the containing repositories have Apache licenses. Do not assume this concern is resolved.
- [Binaryen](https://github.com/WebAssembly/binaryen) npm 132.0.0, Apache-2.0. Bundled transitive dependencies pinned in lock: @wasm-idle/llvm-core 1.4.0 MIT AND Apache-2.0 WITH LLVM-exception; @wasm-idle/core 1.4.0 MIT; @bjorn3/browser_wasi_shim 0.4.2 MIT OR Apache-2.0; fflate 0.8.3 MIT. Build-time esbuild 0.25.12. Full distribution would retain all applicable license and notice files and asset provenance/build recipes; no redistribution is attempted here.
- Port, JS orchestration and teaching fixtures are project-authored experimental sources. The native-equivalent fixture derives from this project's own native reference, not an external course. Original project-content license remains owner-controlled.

## Recommendation and outstanding feasibility work

Direct Wasm is a credible fallback and has a smaller guest and a virtual, deterministic clock. It is **less faithful than a qualified CPU emulator** for lessons involving arbitrary-instruction preemption, nested interrupts, architecture-specific context registers, or actual interrupt masks. A true CPU emulator executing an upstream target port can preserve those semantics if the browser compiler/linker and emulator are reproducibly licensed and qualified.

This experimental direct port is not an upstream port and needs independent verification for general C, stack alignment/bounds on every path (current overflow checks are at swap boundaries; user memory errors can corrupt guest state), alias-safe TCB-prefix access, scheduler-suspend interactions, deferred tick semantics, dynamic task deletion/reuse, broader queue timeouts/timers/notifications/event groups, cooperative scheduling flags, C-library and TLS support, interrupt nesting, stack high-water marks, tick wrap and overflow. High-water marks are unqualified because the C and Asyncify stacks share an allocated task buffer. The single synthetic interrupt and task APIs tested must not be extrapolated beyond the named cases. Worker timeout exists but the captured runaway test uses Stop; no exhaustive worker-crash/memory/fetch failure tests yet. No editor/first chapter, public Pages, production trace schema, accessibility audit, or physical hardware claim.

Independent QA reproduced all 14 live Chromium scenarios from a fresh cloned/pinned kernel and locked compiler setup, verified all four compiler binary hashes, and validated the captured records. A separate compiled test used a high-priority task delayed by one tick and a lower-priority non-yielding task: the virtual clock did not advance through the busy loop, the high task did not resume, and Stop terminated the worker. This is direct evidence of the explicit-boundary limitation, not a failed expected hardware interrupt.
