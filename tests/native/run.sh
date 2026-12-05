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
    "$here/$fixture.c" "$kernel/tasks.c" "$kernel/list.c" "$kernel/queue.c" \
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

# Compile and independently check the actual authored C teaching models
# natively. These intentionally link no FreeRTOS kernel.
python3 "$here/../model/run.py"

# Deliberately wedge a real task while signals are masked. The same watchdog
# must terminate it, not let the test hang or exit as if execution succeeded.
compile wedged wedged
status=0
run_bounded 1s "$build/wedged" > "$build/wedged.log" || status=$?
test "$status" -eq 124 || test "$status" -eq 137
grep -Fx "WEDGED: entered critical section" "$build/wedged.log"
echo "PASS: watchdog terminated wedged task (status $status)"
