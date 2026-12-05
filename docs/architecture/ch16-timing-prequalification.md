# Ch16 timing-analysis capability prequalification

Private independent fixture against the unchanged #39/Ch15 candidate
stage at source commit `57d6e08815904d8d48bdc5383ed9b4a1103a232e`,
pinned FreeRTOS V11.2.0 kernel
`0adc196d4bd52a2d91102b525b0aafc1e14a2386`. This is supporting
qualification for #40, not authored chapter content, its public acceptance,
or physical measurements. An independent rerun against Ch15 final
reviewed stage `4aca70142a65965f38ce5cf134e2197fbfec6629` (immutable
release `614e99a6941d0dc953037ed231196576d2ffe5ff73bffe966baeeb9a03ae21f2`)
used the identical runtime manifest SHA256
`e2a37a4748b3e23fdb751b1cb11062cb3888aba79d39d5483158132dda6715fc`. No new execution profile, kernel flags,
board mapping, linker/compiler, emulator or production route.

The actual probe selects the existing default `freertos-browser`
profile only: one emulated RV32 CPU, 100 Hz, preemption and time slicing.
The separate C models select the existing `concept-model` profile only
(no kernel objects or task hooks). Qualification uses already authorized
canonical actual/model scenarios in the generated artifact, passing
independently edited C as learners can do. It does not modify or spoof
their manifests. The integrated probe defaults to the three new canonical
Chapter 16 scenarios and checks each exact mode, only allowed browser
profile and board profile. The explicit `--historical-baseline` option
reproduces prequalification on the pre-Ch16 stage; missing new routes
otherwise fail closed, without a silent fallback. Board builds use their existing distinct actual/model
tokens, actual port repair and wait-for-USB-CDC-DTR startup. No board
executed or flashed.

## Actual response/checkpoint fixture

Reporter priority 4 anchors origin, samples both tasks at tick 2 and
reports at tick 9. Low p1 acquires an ordinary mutex at offset 0 and
deliberately delays while holding it until the planned absolute offset
`HOLD_END_TICK`. High p3 plans a single release at 1, records the actual
release and finite take call/return, releases only its acquired mutex,
then runs one finite synthetic elapsed-tick demonstration. The work loop
checks an absolute end target and separate bounded iteration guard; an
actual observed target check before the iteration cap is required to
mark it complete. Even if the post-loop tick has advanced, a cap path
does not fabricate a completed interval. Both workers park before
Reporter reads the completed snapshots. These deliberate delays are
diagnostics, not recommended real resource design.

Independent browser-compiled actual C results (six distinct exact
source/ELF receipts; actual status1, capture seal/terminal, actual API
status and kernel selection records verified):

| Hold end | Work cap | Actual release / take return | Work start/end | Low state at sample 2 | Completion | Nominal response | Due | Outcome |
|---:|---:|---|---|---|---|---|---:|---|
|4|100000|1 / 4|4 / 5|Blocked|5|4|4|miss|
|2|100000|1 / 2|2 / 3|Ready|3|2|4|on time|
|3|100000|1 / 3|3 / 4|Blocked|4|3|4|equality, on time|
|5|100000|1 / 5|5 / 6|Blocked|6|5|4|miss|
|4|1|1 / 4|4 / 4|Blocked|not established|incomplete|4|guard|
|2|1|1 / 2|2 / 2|Ready|not established|incomplete|4|guard|

High sampled Blocked in all cases at offset2. Low base priority 1 and
effective 3 are actual bounded samples, not a claim about its entire
continuous schedule or mutex owner state. These are separate API samples,
not a simultaneous atomic snapshot. In all six captures the
actual call/return statuses are successful. Low's Give **call** is at
the planned hold end, but actual return occurs after High's selected
work/checkpoint and park (5, 3, 4, 6 for completed variants; same hold
tick for the guard variants). Do not conflate the Give-return marker
with the moment when High obtains the mutex.

High selected after Low Give call and before High successful Take-return;
the past kernel hooks retained actual task identities. The observed
release equals the planned release only in this calibrated fixture,
so nominal and actual response measures happen to coincide. A finite
actual start/end/iterations (e.g. 250 or 233 checked iterations) is
**not measured execution demand C, WCET, guarantee, or Pico 2 time**.
A separately stated conditional highest-priority-job model
`R <= C+B` with hypothetical C<=1, B<=3, zero jitter/interference/
overhead gives R<=4. Reducing the hypothetical B budget to <=1 gives
R<=2; these budgets are not inferred from one measured elapsed window.
Real deadline assurance requires workload/arrival assumptions and
worst-case resource/CPU/interrupt/port/hardware evidence.

Independent native POSIX actual FreeRTOS fixture
`native-observed.c` uses generous **host** relative release/hold and
sample windows, real checked API ownership, inheritance and restoration,
task state and release/call/return order, atomic host-reference
bookkeeping, bounded work-check outcomes and final lock usability.
Six variants passed. Host tick values are not compared numerically;
even a larger finite host iteration cap can exhaust without a tick
observed, which is a valid incomplete diagnostic. This does not
establish browser C11 atomics or physical timing support.

## Model A: periodic utilization and response

Original C model uses two separate periodic tasks with constrained
deadlines on an ideal unit-work preemptive logical core, fixed
rate-monotonic order (shorter period higher, ties excluded), zero
blocking/jitter/overhead. Independent host-C oracle computes higher
arrival counts by enumeration and uses separate per-task FIFOs plus
cumulative service, distinct from the probe's scanning/decrement
scheduler. Browser actual WASM-compiled model console rows and every
record agree byte-for-byte/event-for-event with independent native
oracle.

| Variant | Exact U | Low recurrence | Result | Logical horizon summary (jobs / complete / late complete / overdue unfinished / censored / idle slots) |
|---|---|---|---|---|
|H(5,2,5), L(7,4,7), HORIZON35|34/35|4,6,8|fails D7|12 / 12 / 1 / 0 / 0 / 1|
|L C3|29/35|3,5,5|passes D7|12 / 12 / 0 / 0 / 0 / 6|
|L C3 D5|29/35|3,5,5|equality on time|12 / 12 / 0 / 0 / 0 / 6|
|H T6, D5|38/42|4,6,6|passes D7|11 / 11 / 0 / 0 / 0 / 3|
|H C3, L C5|46/35|5,8|fails D7|12 / 9 / 2 / 3 / 0 / 0|
|Starter horizon7|34/35|4,6,8|fails D7|3 / 2 / 0 / 1 / 0 / 0|
|Starter horizon6|34/35|4,6,8|fails D7|3 / 1 / 0 / 0 / 2 / 0|
|H T2 C2 D2, horizon12|22/14|4,8|fails D7|8 / 6 / 0 / 1 / 1 / 0|
|H(4,2,3), L(9,4,8), horizon32 (independent unseen)|34/36|4,6,8,8|passes D8|12 / 11 / 0 / 0 / 1 / 1|

The recurrence stops at the first exceedance, or at stable within
deadline; failed analysis is not a measured response. Starter first
Low job release0 actually receives logical service slots2,3,4,7 then
completes8, after due7 (separate **model-observed** miss). Utilization
alone <1 is not sufficient for this priority/deadline choice. The
classic implicit-deadline RM sufficient threshold for n=2 (~0.828) is
sufficient, not necessary: named 29/35 exceeds it but response test
passes; it is not applicable unchanged to the constrained deadline
variants. No actual kernel job timing follows from either proof/model.
Backlog is retained as distinct jobs and FIFO within each task;
unfinished overdue and right-censored are separate, no double counting
with completed-late jobs. Invalid inputs (zero period or demand,
too-long horizon, zero deadline) produce diagnostic text, actual
nonzero main-return status, no successful model records.

## Model B: blocking and release jitter

Independent host-C arrival enumeration agrees exactly with genuine
browser C integer recurrence and all records. The input model assumes
bounded actual release offsets relative to nominal releases, logical
C/B demand budgets, fixed different priorities, no extra suspensions/
overheads/carry-in outside interference allowance. Use
`ceil((R+J_H)/T_H)` higher-priority arrival bound; R starts at C+B,
final comparison is R+own J <= D. A computed failure to certify does not
imply every realized release pattern misses. Model does not simulate
a physical resource holder or real queue. Both task requirements must
pass and the stated assumptions must hold to certify the two-task
workload; if H fails its nominal requirement, a passing L recurrence
may only establish the arithmetic of that recurrence, not a guarantee
for the workload.

| Input change | L candidates | Low nominal allowance / due | Conditional result |
|---|---|---|---|
|Starter H J1, L B1 J1|3,5,7|8 / 7|cannot certify|
|H J0|3,5,5|6 / 7|passes|
|L B0|2,4,4|5 / 7|passes|
|L J0|3,5,7,7|7 / 7|passes equality|
|H J2|3,5,7|8 / 7|cannot certify|
|L B5 D4|7 (initial allowance)|8 / 4|fails before recurrence|

Unseen H C4 D4 J1: H's nominal allowance5>4 fails, independent of L.
The independent additional valid-input edge H(T3,C2,D3,J2),
L(T7,C1,D7,J0,B0) gives H allowance4>3 (failed) and L recurrence
1,3,5,7,7 (arithmetic equality at 7). Since H C+J exceeds T here,
non-overlapping same-task jobs are not guaranteed. The lower result
**does not certify the workload**; production lesson output and tests
must preserve that distinction.
Invalid period, excessive high jitter, negative own jitter/blocking
return diagnostic without a successful result. Actual invalid receiver
status2/error8 is the existing emulator's real nonzero main-return
path (exit1), not a successful capture. None of these model numbers
are actual task or hardware execution measurements.

## Reproduction and boundaries

Files under `tests/runtime-probes/ch16/` are preliminary independent
probes, not learner content. Use the exact generated unchanged artifact
and installed locked Playwright/Chromium; all inputs are read-only.
Host GCC/ld cross-compiler SDK tools are the pinned prepared dependencies
from `tools/prepare-pico2-build.sh` (Arm or RISC-V); no new pin or
large archive duplication is required.

```sh
python3 -m http.server 8397 --bind 127.0.0.1 --directory GENERATED_STAGE
# In the checkout, in another shell:
PROBE_SOURCE_EVIDENCE=/tmp/ch16-receipts node tests/runtime-probes/ch16/run.mjs http://127.0.0.1:8397/
# Historical prequalification only: append --historical-baseline to the above.
bash tests/runtime-probes/ch16/run-native.sh VERIFIED_KERNEL_CHECKOUT
bash tests/runtime-probes/ch16/run-board-native.sh /tmp/ch16-receipts VERIFIED_BOARD_CACHE PREPARED_ARM_TOOLCHAIN PREPARED_RV32_TOOLS /tmp/ch16-native-board
```

The runtime probe compiles a separately original host oracle, then
checks 31 real browser C variants (6 actual, 25 model including eight
invalid), 31 distinct ELFs and 23 distinct same-source browser board
ELFs/UF2s, actual profile/source/manifest/config/build identities.
Original prequalification checked 29 variants, 21 same-source browser
board builds and 42 native Arm/RISC-V SDK builds. Independent exact
Ch15-stage rerun reproduced all original observations plus the two
unseen valid cases above, including all 23 independent browser-built
ELF/UF2 checks with pinned picotool, and six actual host kernel cases.
The integrated historical reproduction against the exact Ch15 stage
passed all 31 browser variants, 23 independent browser-board binary
checks and the complete extended matrix of 46 target-specific native
Arm/RISC-V SDK builds. The board verifier uses exact captured sources
and independent binary/UF2/port/console checks; these do not execute
the binaries.
No stage mutation or external learner resource. Stop the local server
after the tests.

Actual Ch16 authored programs, exact events, learner prose, workbench
renderer, whole-course saved offline and board/source export matrix
still require their normal independent reviews and exact-head gates
after Ch15 is publicly accepted. All physical execution, scheduling,
WCET, CPU/interrupt timing and USB observations are unqualified by
this preliminary probe.
