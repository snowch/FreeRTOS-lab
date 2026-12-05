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

These lines are emitted only after the kernel/API assertions and actual event-order checks succeed. Six paired executions passed on the initial fixture. The reviewed fixture includes a notification handshake to avoid assuming host tasks finish before a specific wall-clock deadline. A 10 second outer timeout treats deadlock/hang as failure.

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

## Limits

This is a reference invariant check, not the browser implementation or a completed qualification gate. POSIX uses pthreads and host-timed signals; the target browser port may use another tick domain, stack architecture and tie-break behavior. We compare event order and API effects rather than wall-time values. This fixture does not establish ISR behavior, arbitrary-instruction preemption, stack high-water mark, time-slicing policy, deterministic browser replay or hardware timings. Those require separate tests. No chapter is qualified by these tests alone.
