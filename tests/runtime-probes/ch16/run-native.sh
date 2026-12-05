#!/usr/bin/env bash
# Independent host actual kernel, not timing-comparable to browser or board.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
kernel="$(realpath "$1")"
[[ "$(git -C "$kernel" rev-parse HEAD)" == 0adc196d4bd52a2d91102b525b0aafc1e14a2386 ]]
[[ -z "$(git -C "$kernel" status --porcelain --ignored --untracked-files=all)" ]]
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
port="$kernel/portable/ThirdParty/GCC/Posix"
for hold in 40 60 80; do
  for limit in 1000000 1; do
    gcc -std=gnu11 -O2 -g -pthread -DHOLD="$hold" -DLIMIT="$limit" \
      -I"$root/tests/native" -I"$kernel/include" -I"$port" "$here/native-observed.c" \
      "$kernel/tasks.c" "$kernel/list.c" "$kernel/queue.c" "$kernel/portable/MemMang/heap_4.c" \
      "$port/port.c" "$port/utils/wait_for_event.c" -o "$build/observed"
    timeout --kill-after=1s 10s "$build/observed" |
      grep -E "^PASS native checked mutex owner/block/release/return, sampled inheritance/restoration, bounded work status HOLD=$hold LIMIT=$limit reached=[01]$"
  done
done
