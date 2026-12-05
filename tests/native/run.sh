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
for value in 731 1937; do
  gcc -std=gnu11 -O2 -g -pthread -DSENSOR_VALUE="$value" \
    -I"$here" -I"$kernel/include" -I"$port" \
    "$here/reference.c" "$kernel/tasks.c" "$kernel/list.c" "$kernel/queue.c" \
    "$kernel/portable/MemMang/heap_4.c" "$port/port.c" "$port/utils/wait_for_event.c" \
    -o "$build/reference"
  # Bound failure cases (e.g. an unexpected block) outside the kernel.
  timeout 10 "$build/reference" | grep -Fx "PASS: native queue=$value; retained local=42; order=1,2,3,4,5,6,7,8"
done
