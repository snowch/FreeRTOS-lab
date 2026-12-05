# Native reference — feasibility investigation (#2)

**Mode:** independent Linux/POSIX FreeRTOS reference, not a web runtime, not a timing calibration and not Pico hardware.

## Reproduce
On an x86_64 Linux host with Git, GCC, Bash and GNU coreutils:

```sh
tests/native/run.sh
```

The script fetches upstream [FreeRTOS-Kernel V11.2.0](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386), checks that exact commit and clean working tree, and builds the unmodified kernel, heap_4 and [GCC/POSIX port](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386/portable/ThirdParty/GCC/Posix) together with our original C reference fixture and visible config. Upstream code is fetched separately, not checked into this repository; its MIT notices stay with the upstream checkout. The executable is temporary and not distributed here. An existing pristine checkout can be passed as the first argument.

Observed 2026-12-05, GCC 14.2.0 on x86_64 Linux, two separately compiled values:

```text
PASS: native queue=731; retained local=42; order=1,2,3,4,5,6,7,8
PASS: native queue=1937; retained local=42; order=1,2,3,4,5,6,7,8
```

These lines are emitted only after the kernel/API assertions and actual event-order checks succeed. Six paired executions passed on the initial fixture. The reviewed fixture includes a notification handshake to avoid assuming host tasks finish before a specific wall-clock deadline. Each normal fixture has a 10-second watchdog; it sends SIGTERM first and escalates to SIGKILL after a one-second grace period. The POSIX port masks signals (including SIGTERM) inside critical sections, so SIGTERM alone cannot bound a wedged task.

## Independently predicted event order

All three application tasks start ready; high (3), medium (2), low (1).
A queue transfers readings between tasks, a mutex grants one task exclusive ownership, and priority inheritance temporarily raises the holder’s priority when a higher-priority task waits for that mutex.

| Record | Actual application checkpoint / required observation |
| --- | --- |
| 1 | High attempts an empty queue receive and has to wait before it can proceed. |
| 2 | Low owns mutex; queues a reading. Medium has already blocked on a notification. |
| 3 | High receives that reading (the changed compile-time value) and attempts mutex. |
| 4 | Low continues at inherited priority 3 and notifies medium, whose priority 2 is lower. |
| 5 | High acquires mutex on release, then releases it and delays. |
| 6 | Medium can now run, having received the notification. |
| 7 | Low continues at base priority 1 after releasing the mutex. |
| 8 | High resumes after at least three ticks and the low task’s notification, retaining both local variables. Low also verifies its local canary after disinheritance. |

Counting semaphore initial empty, give and take operations are also asserted. Event slots are fixed-size and records are serialized in a critical section. Only the high task prints at completion, avoiding concurrent stdio locks on the POSIX port.

## Equal priorities, time slicing and tick preemption

The separately compiled `slicing.c` fixture creates two ready tasks at priority 2 and a controller at priority 3. The controller runs first, verifies neither peer has executed, then calls `vTaskDelay(20)`. Each peer sets its own atomic progress flag and enters an infinite C loop with no RTOS calls. With time slicing disabled, only one peer can execute before the controller's delay expires; with slicing enabled, both can execute. In both builds the higher-priority controller must resume after at least 20 kernel ticks, despite the lower-priority busy loops. The invariant deliberately does not depend on which equal-priority task runs first.

Observed 2026-12-05, GCC 14.2.0 on x86_64 Linux:

```text
PASS: slicing=0; busy peers=1; high woke through busy loops
PASS: slicing=1; busy peers=2; high woke through busy loops
```

The configured tick rate is 100 Hz in this host port. This test asserts the actual scheduler's behavior on that port; its 20-tick observation window is not a browser scheduling guarantee, deterministic replay, or a physical latency measurement.

## Watchdog failure regression

`wedged.c` deliberately enters a permanent critical section, prints a one-line marker and makes no more RTOS calls. The test uses the same watchdog as the normal fixtures, with a shortened one-second deadline and one-second grace period. It requires both the marker and the watchdog's timeout exit status (124 if SIGTERM sufficed, or 137 if SIGKILL was necessary); a normal exit, crash, absent marker, or another failure is a test failure. Local output on 2026-12-05 confirmed signal escalation:

```text
WEDGED: entered critical section
PASS: watchdog terminated wedged task (status 137)
```

A shell diagnostic containing `Killed` is expected in the latter case. CI also retains an outer five-minute job limit. This fixture is a native harness regression and intentionally not a learner example.

## Limits


This is a reference invariant check, not the browser implementation or a completed qualification gate. POSIX uses pthreads and host-timed signals; the target browser port may use another tick domain, stack architecture and tie-break behavior. We compare event order and API effects rather than wall-time values. The native fixtures establish the tested POSIX tick-preemption and time-slicing invariants only; they do not qualify ISR behavior, arbitrary-instruction preemption or time-slicing policy in the browser target, stack high-water marks, deterministic browser replay or hardware timings. Those require separate tests. No chapter is qualified by these tests alone.
