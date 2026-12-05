# Ch17/18 model capability prequalification

Independent, private feasibility against the unchanged Ch15/#39
generated stage at source `4aca70142a65965f38ce5cf134e2197fbfec6629`,
pinned FreeRTOS V11.2.0 revision
`0adc196d4bd52a2d91102b525b0aafc1e14a2386`.
Scoped for #43/#44, **not** authored lesson content, a public release,
or a new execution profile. The original independent C probes and
host-C oracle in `tests/runtime-probes/ch1718/` exercise only the
already-qualified kernel-free `concept-model` target. They compile
and execute genuine edited C in the current browser, not synthetic
FreeRTOS results. Existing manifest/scenario and board mode authorizations
remain unchanged; the probe submits drafts to an existing standalone
model scenario. Board builds select its existing standalone `model`
token, not either actual kernel token.

## Actual tickless/SMP support boundary

The selected browser runtime is one emulated RV32 processor, not
two physical cores. The fixed browser config does not override
`configNUMBER_OF_CORES` or `configUSE_TICKLESS_IDLE`; the exact
pinned `include/FreeRTOS.h` provides single-core default one
(around lines 88–90) and tickless default zero (around 2717).
Its default `portSUPPRESS_TICKS_AND_SLEEP(xExpectedIdleTime)` macro
is empty (2705–2706). No implemented suppression/sleep hook was
found in the selected upstream `portable/GCC/RISC-V/port.c`,
`portmacro.h` or `portASM.S`. This does not qualify an actual
tickless wake/reprogram/elapsed-time mechanism by setting a flag.

Current native Pico 2 common Arm config, RISC-V actual and separate
RISC-V actual-memory config explicitly declare
`configNUMBER_OF_CORES=1`, `configUSE_TICKLESS_IDLE=0`;
the Arm memory wrapper inherits its unchanged common header.
No actual dual-core execution, cross-core memory/interrupt/cache
behavior, actual tick suppression, low-power wake pattern or
energy/current/voltage measurement is established. Any optional
actual extension requires separate supported-port, configuration,
clock/hardware/correctness and independent measurement qualification.
Do not infer physical sleep from Idle task selection, host elapsed
time, emulator instruction count, or a model lane.

## Ch17 logical energy probes

The independent host-C oracle derives delivery slots analytically
rather than running the guest's explicit pending-record queue. For
suppression it scans an active bitmap rather than advance the guest's
idle-window intervals. The genuine compiled model console and every
emitted record match the independent oracle exactly.

### Polling versus event-driven model

Fixed 12 logical slots, arrivals 1,5,9; same offered values and
arrival-before-service order. Model each active slot as handling all
pending readings, each waking transition as sleep→active (initially
asleep), no hidden interrupt/sensor/circuit cost. The following
numbers are **arbitrary integrated model energy units** over the
logical capture, not joules or measurements.

| Policy / edit | Active slots | Sleep slots | Wakes | Handled / pending | Max handled delay (logical slots) | Active + sleep + wake = total |
|---|---:|---:|---:|---|---:|---|
| Poll period 2 starter | 6 | 6 | 6 | 3 / 0 | 1 | 60 + 6 + 18 = 84 |
| Event mode | 3 | 9 | 3 | 3 / 0 | 0 | 30 + 9 + 9 = 48 |
| Poll period 3 | 4 | 8 | 4 | 3 / 0 | 2 | 40 + 8 + 12 = 60 |
| Poll period 1 | 12 | 0 | 1 | 3 / 0 | 0 | 120 + 0 + 3 = 123 |
| Poll period 4 | 3 | 9 | 3 | 2 / 1 | 3 | 30 + 9 + 9 = 48 |
| Period 2, wake cost 8 | 6 | 6 | 6 | 3 / 0 | 1 | 60 + 6 + 48 = 114 |
| Event mode, wake cost 8 | 3 | 9 | 3 | 3 / 0 | 0 | 30 + 9 + 24 = 63 |

Poll period 4 leaves record3 (arrival9) pending/right-censored at
horizon; max delay over its two handled records cannot imply an
all-record bound or fabricated third delivery. Poll period1 versus
period2 meets the maximum one-slot requirement for **all three known
offered records**; in the default assumed costs period2 uses less
model energy. Event mode is independent of its unused polling period
under these explicit rules.

Counterexample to universal event-mode savings: equal state costs
active=1/sleep=1, transition cost=20, poll period1 has one wake and
energy32; event mode has three wakes and energy72, both deliver all
three with modeled zero delay. This deliberately different cost model
illustrates assumption dependence, not a measured battery budget.

All eight policy/period pairs, named and cost-transfer variants,
zero/max costs and invalid mode/period/cost bounds were checked.
Energy accumulated over the interval is distinct from duty fraction
(active slots/horizon), and from average energy per slot. Actual
power/energy needs a defined physical time/rate/current/voltage and
instrumentation, not these arbitrary costs.

### Idle tick-suppression model

Fixed horizon20, releases at multiples of period, exactly one active
application slot per release, initially active slot0 (no initial
transition charge). Both policies preserve those releases **by
model construction**. Idle maintenance cost is an incremental cost
within an idle slot, not another measured active period or application
wake. A final truncated idle window is included; capture end is
not another wake.

| Variant | Active / idle | App wakes | Idle maintenance / suppressed | Total model energy |
|---|---|---:|---|---:|
| Period8 ordinary starter | 3 / 17 | 2 | 17 / 0 | 87 |
| Period8 suppression threshold4 | 3 / 17 | 2 | 3 / 14 | 59 |
| Period8 threshold8 | 3 / 17 | 2 | 17 / 0 | 87 |
| Period5 threshold4 | 4 / 16 | 3 | 0 / 16 | 65 |
| Period8 threshold3 (edge) | 3 / 17 | 2 | 0 / 17 | 53 |

Starter idle windows [1,8), [9,16), [17,20), lengths7,7,3.
Threshold4 suppresses first two, maintains final three; threshold3
also suppresses exactly-equal final window. Period5 gives four
length4 windows including the horizon end. Both modeled suppression
options report identical application active/sleep counts and wake
transitions for a fixed period. No async early wake, actual timer
programming, hardware latency, physical sleep or current is simulated.

Checked all six period values5..10 for ordinary policy and for
suppression thresholds1,3,4,7,8,20, zero cost and invalid inputs.
An actual port must predict safe idle duration, handle asynchronous
wake/clock/timer correction and races. The fixed course actual port
does not establish this.

## Ch18 sequential logical multicore probes

The guest model assigns jobs in priority order to the lowest free
allowed core. The independent host oracle enumerates all feasible
placements, rejects duplicate jobs, and ranks H presence/lowest
core first, then L presence/lowest core, demonstrating the documented
greedy **priority** rule, not a maximum-occupancy alternative.
The mailbox guest uses an explicit ring with complete copied values;
host oracle uses a shifted FIFO and ordered request-selection list.
Every genuine emitted row matches the independent host C.

### Count and affinity

Both jobs release0, H prioritized, both demands4, due5 unless edited.
Service unit one per selected job per slot; completion at slot ending
boundary. Two lanes are only logical concurrent service, no real
threads or SMP scheduling.

| Cores | H mask | L mask | Completion H / L | Outcome |
|---:|---:|---:|---|---|
| 1 | 1 | 3 | 4 / 8 | L late |
| 2 | 1 | 3 | 4 / 4 | both on time |
| 2 | 1 | 1 | 4 / 8 | spare core cannot serve constrained L |
| 2 | 3 | 1 | 4 / 8 | greedy H uses core0, alternate placement could help |
| 2 | 2 | 1 | 4 / 4 | separate pinned placement, both on time |

All 18 combinations of core count1/2 and H/L masks1..3 checked,
including invalid no-active-core intersections. Additional exact
deadline4 equality, max demands6/6 deadline12, explicit invalid
core/mask/demand/deadline. A private probe-only horizon3 example
shows both unfinished censored (remaining H1/L4, due5 later);
horizon5 shows H completes4 and L overdue unfinished3, not a
completed miss. The canonical proposed horizon remains fixed12.
No duplicate same-job assignment and complete per-core logical
selection/remaining/completion rows checked; two completions at
the same logical boundary need not have an implied physical order.

A single-core response-time recurrence or local IRQ mask cannot
be assumed to generalize to real multicore placement or shared
resource/memory-ordering behavior. Existing current board configs
are single-core; no actual SMP extension qualified.

### Copied bounded mailbox with shared-port arbitration

Fixed three sequence/value records, one shared-port grant per logical
slot, requests decided from **pre-service** occupancy. Denied
requester waits for later grant; a granted producer offer to full
mailbox is a rejected/dropped record under this explicit model
policy. Receiver accesses only actual copied stored fields.

| Depth / arbitration / receiver start | Attempted / accepted / received / rejected | Producer / receiver deferrals | Accepted send→receive delays |
|---|---|---|---|
| 2 / producer-first / 1 | 3 / 2 / 2 / 1 | 0 / 2 | 3,3 (seq1,seq2) |
| 2 / receiver-first / 1 | 3 / 3 / 3 / 0 | 2 / 0 | 1,1,1 |
| 3 / producer-first / 1 | 3 / 3 / 3 / 0 | 0 / 2 | 3,3,3 |
| 2 / receiver-first / 2 | 3 / 3 / 3 / 0 | 2 / 0 | 2,2,1 |
| 1 / producer-first / 1 | 3 / 1 / 1 / 2 | 0 / 2 | 3 (seq1) |
| 1 / receiver-first / 1 | 3 / 3 / 3 / 0 | 2 / 0 | 1,1,1 |

All 18 valid depth1..3, arbitration0/1, receiver start1..3
combinations checked for exact requests/grants/denials, attempted vs
accepted/drop, FIFO sequence/value copy, latency, finite final mailbox
and producer pending counts. Under these fixed horizon/rates all
finite offers complete/drop and retained records drain, no invented
delivery for dropped records. Capacity one case essential; queue
full and arbitration wait are distinct processes, not real FreeRTOS
API calls or actual shared-bus latency. Invalid depth/mode/start
diagnostic returns nonzero.

**Compiler seam:** initial whole-struct compound assignment in a
probe genuinely failed to link with undefined `memmove` under the
selected standalone guest libc/compiler. Use explicit field copy
for complete records (validated seq/value/arrival/write-slot and read
copy), not an unimplemented function or modified runtime. This is
a tested C-subset limitation, not a change in model ownership or fake
result.

## Test evidence and reproduction

119 genuine browser compiled model variants passed: 92 valid,
27 invalid (actual status2/error8/main-return1 with diagnostic and
no successful records). Every valid row of source-executed stdout
and every emitted record agrees exactly with independently compiled
host-C output. Source/mode/profile/config/manifest/build identities,
bounded steps, actual status, terminal, no linked kernel objects or
kernel hooks. Semantically inert variants need not force output
differences. All 28 selected documented/edge valid source variants
produced distinct genuine standalone browser board UF2 files.

The independent native verifier checks each corresponding browser
ELF/UF2 with pinned picotool byte equality, model ISA/kernel exclusion
and corrected DTR startup, plus native SDK Arm/RISC-V builds of the
exact same sources. All 28 independent browser and 56 native board
build checks passed. No firmware is flashed or executed. Evidence
`/tmp/ch1718-evidence`, `/tmp/ch1718-probe.log`,
`/tmp/ch1718-native-board`, `/tmp/ch1718-native-board.log`.

Use the existing exact generated unchanged course artifact, installed
locked Playwright/Chromium and verified read-only pinned board
cache/toolchains prepared by existing scripts. No new runtime pins,
actual profiles or required external learner resources.

```sh
python3 -m http.server 8398 --bind 127.0.0.1 --directory GENERATED_STAGE
# In another shell:
PROBE_SOURCE_EVIDENCE=/tmp/ch1718-receipts node tests/runtime-probes/ch1718/run.mjs http://127.0.0.1:8398/
bash tests/runtime-probes/ch1718/run-board-native.sh /tmp/ch1718-receipts VERIFIED_CACHE PREPARED_ARM_TOOLCHAIN PREPARED_RV32_TOOLS /tmp/ch1718-native
```

Stop the local server afterward. These independent probes are not
canonical authored lesson content or complete UX/QA/publication gates.
Recheck exact selected port/config after dependencies merge. Each
authored batch requires original pedagogy, validated observation schema,
meaningful edits, separate native/board source export and full saved
offline qualification at exact head, plus independent technical,
learner and QA reviews, CI and live deployment. Physical power, sleep,
timer wake, SMP and multicore communications remain unqualified.
