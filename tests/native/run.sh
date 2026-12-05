#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
revision=0adc196d4bd52a2d91102b525b0aafc1e14a2386
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
if [[ $# == 0 ]]; then
  git clone --quiet --depth 1 --branch V11.2.0 https://github.com/FreeRTOS/FreeRTOS-Kernel.git "$build/kernel"
  kernel="$build/kernel"
else
  kernel="$(realpath "$1")"
fi
[[ "$(git -C "$kernel" rev-parse HEAD)" == "$revision" ]]
[[ -z "$(git -C "$kernel" status --porcelain)" ]]
port="$kernel/portable/ThirdParty/GCC/Posix"
compile() {
  local fixture="$1" output="$2"
  shift 2
  gcc -std=gnu11 -O2 -g -pthread "$@" \
    -I"$here" -I"$kernel/include" -I"$port" \
    "$here/$fixture.c" "$kernel/tasks.c" "$kernel/list.c" "$kernel/queue.c" "$kernel/event_groups.c" \
    "$kernel/portable/MemMang/heap_4.c" "$port/port.c" "$port/utils/wait_for_event.c" \
    -o "$build/$output"
}

# SIGTERM alone cannot guarantee termination: the POSIX port masks signals
# in a critical section. Escalate to SIGKILL after a one-second grace period.
run_bounded() {
  timeout --kill-after=1s "$@"
}

for value in 731 1937; do
  compile reference reference -DSENSOR_VALUE="$value"
  run_bounded 10s "$build/reference" | grep -Fx "PASS: native queue=$value; retained local=42; order=1,2,3,4,5,6,7,8"
done

for slicing in 0 1; do
  compile slicing slicing -DconfigUSE_TIME_SLICING="$slicing"
  run_bounded 10s "$build/slicing" | grep -Fx "PASS: slicing=$slicing; busy peers=$((1 + slicing)); high woke through busy loops"
done

compile lifecycle lifecycle -DLAB_NATIVE_LIFECYCLE_TRACE
run_bounded 10s "$build/lifecycle" | grep -Fx "PASS: lifecycle running/ready/blocked/suspended/ready; idle dispatch; create/delete; order=1,2,3,4,5,6,7,8"

for busy in 0 1; do
  compile waiting waiting -DUSE_BUSY_WAIT="$busy"
  run_bounded 10s "$build/waiting" | grep -Fx "PASS: waiting busy=$busy; lower progress during wait=$((1-busy)); lower resumes after high blocks"
done

# Independent host scheduling partial-order and real API checks. Do not
# compare numerical host ticks with the browser or physical Pico 2 timings.
for entry in '1 1 100 3' '1 0 100 1' '0 0 100 1' '1 1 200 1'; do
  read -r preemption slicing rate priority <<< "$entry"
  compile scheduling-time schedule -DconfigUSE_PREEMPTION="$preemption" \
    -DconfigUSE_TIME_SLICING="$slicing" -DconfigTICK_RATE_HZ="$rate" -DB_PRIORITY="$priority"
  run_bounded 10s "$build/schedule" | grep -Fx "PASS: native scheduling preemption=$preemption; priority B=$priority; high saw low done=$((1-preemption)); tick rate=$rate; ms 25/15/5=$((25*rate/1000))/$((15*rate/1000))/$((5*rate/1000)); absolute delay positive/past/equal verified"
done

# Real contexts and queue operations on independent native FreeRTOS.
for entry in '41 2' '173 1'; do
  read -r reading pool <<< "$entry"
  compile queue-context queue-context -DREADING_VALUE="$reading" -DPOOL_SIZE="$pool"
  run_bounded 10s "$build/queue-context" | grep -Fx "PASS: native queue/context value=$reading; FIFO copy, peek, capacity/drop, finite sender/receiver wake/timeout, nested locals, pool slots=$pool ownership verified"
done

# Independent semaphore/mutex and native scheduler-lock versus critical
# fixture with an explicitly enabled tick hook. Native C11 lock-free atomic
# bookkeeping is host-reference-only, not an asserted browser C capability.
for entry in '1 1' '2 2'; do
  read -r permits lock <<< "$entry"
  compile synchronization synchronization -DconfigUSE_TICK_HOOK=1 -DPERMITS="$permits" -DLOCK_MODE="$lock"
  run_bounded 10s "$build/synchronization" | grep -Fx "PASS: native binary signal/full/timeout, counting permits=$permits restored, mutex same-owner/timeout/wake invariant, lock mode=$lock exclusion and tick-hook distinction verified"
done

# Independent task-context priority inheritance, notification and event-group
# operations with the original pinned host port. Timing is generous only to
# establish event order/partial-order invariants, not compare numerical ticks.
for case in 0 1 2 3 4 5; do
  for edit in 0 1; do
    compile priority-events priority-events -DCASE="$case" -DEDIT="$edit"
    case "$case" in
      0) expected="PASS: native inversion lock=$edit base/effective=1/$((1+2*edit)) restored=1 medium-before-release=$((1-edit))" ;;
      1) expected="PASS: native notification count edit=$edit results=3,$((2*edit)),$edit,0" ;;
      2) expected="PASS: native notification bits edit=$edit mask=3 timeout=0 mask=$((1+2*edit))" ;;
      3) expected="PASS: native shared event bits edit=$edit first=1/1 second=$edit final=$edit" ;;
      4) expected="PASS: native all event bits edit=$edit returned=3 final=$((3*edit))" ;;
      5) expected="PASS: native event condition all=$edit returned=1 final=$edit" ;;
    esac
    run_bounded 10s "$build/priority-events" | grep -Fx "$expected"
  done
done

# Actual timer tick hook injection and real software-timer service checks.
# Native host tick values intentionally not compared to learner emulator ticks.
for case in 0 1; do
  for edit in 0 1; do
    compile isr-timers isr-timers -DCASE="$case" -DEDIT="$edit" -DconfigUSE_TICK_HOOK=1
    if [[ "$case" == 0 ]]; then expected="PASS: native tick notify worker=$((3-2*edit)) woken=$((1-edit)) background-before-worker=$edit"
    else expected="PASS: native tick queue capacity=$((2+edit)) accepted/received=$((2+edit)) FIFO/full and aggregate wake=1"; fi
    run_bounded 10s "$build/isr-timers" | grep -Fx "$expected"
  done
done
for case in 2 3 4; do
  for edit in 0 1; do
    prio=1
    if [[ "$case" == 3 && "$edit" == 1 ]]; then prio=3; fi
    compile isr-timers isr-timers -DCASE="$case" -DEDIT="$edit" -DconfigUSE_TIMERS=1 \
      -DconfigTIMER_TASK_PRIORITY="$prio" -DconfigTIMER_QUEUE_LENGTH=3 -DconfigTIMER_TASK_STACK_DEPTH=2048 "$kernel/timers.c"
    case "$case" in
      2) expected="PASS: native timer repeat=$edit one-shot once, callback daemon identity, repeat count predicate and processed inactivity" ;;
      3) expected="PASS: native timer load daemon=$prio callback after background=$((1-edit)) worker after background=1" ;;
      4) expected="PASS: native timer commands wait=$((2*edit)) accepted=$((3+2*edit)) actual unique callbacks and inactive" ;;
    esac
    run_bounded 10s "$build/isr-timers" | grep -Fx "$expected"
  done
done

# Bounded distinct-mutex recovery, finite retry and length-one snapshot
# copy/overwrite on the independent native POSIX kernel. Validate actual
# outcomes and phase ordering without assuming browser numerical ticks.
for edit in 0 1 2; do
  compile liveness-overload liveness-overload -DCASE=0 -DEDIT="$edit"
  a=$((edit!=0)); b=$((edit!=2))
  run_bounded 10s "$build/liveness-overload" | grep -Fx "PASS: native lock order edit=$edit; completed=$a/$b; checked same-owner rollback and both mutexes restored"
  compile liveness-overload liveness-overload -DCASE=1 -DEDIT="$edit"
  run_bounded 10s "$build/liveness-overload" | grep -Fx "PASS: native finite retry mode=$edit; producer before high completion=$((edit!=0)); final signal=$((edit==0))"
done
for edit in 0 1; do
  compile liveness-overload liveness-overload -DCASE=2 -DEDIT="$edit"
  run_bounded 10s "$build/liveness-overload" | grep -Fx "PASS: native length-one policy=$edit; accepted=$((3+2*edit)); copied received=1,$((2+2*edit)),5; missing=2"
done

# Explicitly enabled static allocation and returning malloc-failed hook for
# the memory fixture only. Host stack metrics are not an RV32 reference.
for static in 0 1; do
  for depth in 4 6; do
    compile memory-discipline memory-discipline -DUSE_STATIC="$static" -DDEPTH="$depth" \
      -DconfigSUPPORT_STATIC_ALLOCATION=1 -DconfigKERNEL_PROVIDED_STATIC_MEMORY=1 -DconfigUSE_MALLOC_FAILED_HOOK=1
    run_bounded 10s "$build/memory-discipline" | grep -Fx "PASS: native memory static=$static depth=$depth; copied queue/delete, heap delta/restore, bounded NULL/hook/recovery, low-water and actual heap stats"
  done
done

# Compile and independently check the actual authored C teaching models
# natively. These intentionally link no FreeRTOS kernel.
python3 "$here/../model/run.py"
# Ch16 independent actual POSIX kernel API/ownership/partial-order probe;
# host elapsed ticks are not the emulated or physical timing reference.
bash "$here/../runtime-probes/ch16/run-native.sh" "$kernel"
# Exact canonical learner C versus independent host-C recurrence/job oracle.
python3 "$here/../model/ch16.py"

# Deliberately wedge a real task while signals are masked. The same watchdog
# must terminate it, not let the test hang or exit as if execution succeeded.
compile wedged wedged
status=0
run_bounded 1s "$build/wedged" > "$build/wedged.log" || status=$?
test "$status" -eq 124 || test "$status" -eq 137
grep -Fx "WEDGED: entered critical section" "$build/wedged.log"
echo "PASS: watchdog terminated wedged task (status $status)"
