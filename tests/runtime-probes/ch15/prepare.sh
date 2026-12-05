#!/usr/bin/env bash
# Local-only capability candidate. Never publish this generated directory.
# Uses a verified read-only browser cache and an already generated base site.
set -euo pipefail
if [[ $# != 3 ]]; then echo "Usage: $0 BASE_SITE VERIFIED_BROWSER_CACHE FRESH_OUTPUT" >&2; exit 2; fi
root="$(cd "$(dirname "$0")/../../.." && pwd)"
base="$(realpath "$1")"; cache="$(realpath "$2")"; out="$(realpath -m "$3")"
[[ ! -e "$out" && "$out" != "$base/"* && "$out" != "$cache/"* ]] || { echo "Choose isolated fresh output" >&2; exit 2; }
revision=0adc196d4bd52a2d91102b525b0aafc1e14a2386
[[ "$(git -C "$cache/kernel" rev-parse HEAD)" == "$revision" ]]
[[ -z "$(git -C "$cache/kernel" status --porcelain --ignored --untracked-files=all)" ]]
printf '%s  %s\n' c5637d336d9bb18dcba60c6cdee40a61a55eb45f7a5637bce00ecdc47b8295dc "$cache/gcc.deb" | sha256sum -c -
printf '%s  %s\n' 5e2d6b9fd803b475be267917ce543e79d3894026132aba91488736e6b17144a3 "$cache/binutils.deb" | sha256sum -c -
mkdir -p "$out"/{native,kernel,config,site}
dpkg-deb -x "$cache/gcc.deb" "$out/native"
dpkg-deb -x "$cache/binutils.deb" "$out/native"
git -C "$cache/kernel" archive "$revision" | tar -xf - -C "$out/kernel"
python3 "$root/tests/runtime-probes/ch15/private-profile.py" config "$root/runtime/rv32/FreeRTOSConfig.h" "$out/config/FreeRTOSConfig.h"
# A private site contains no published lesson routes/Offline worker/archives.
cp -a "$base/assets" "$out/site/"
cp "$base/worker.js" "$out/site/"
printf 'Local independent memory profile qualification (not a release)\n' > "$out/site/index.html"
cc="$out/native/usr/bin/riscv64-unknown-elf-gcc"; runtime="$root/runtime/rv32"; kernel="$out/kernel"
port="$kernel/portable/GCC/RISC-V"
objects="$out/site/assets/profiles/freertos-memory-100hz"
production=0
if python3 -c 'import json,sys;sys.exit("freertos-memory-100hz" not in json.load(open(sys.argv[1]))["profiles"])' "$out/site/assets/manifest.json"; then
  # A generated production site already has the exact profile; independently
  # compile pinned objects and compare, never edit its manifest or worker.
  production=1
  compiled="$out/independent-objects"
else
  compiled="$objects"
fi
mkdir -p "$compiled"
common=(-march=rv32im_zicsr_zifencei -mabi=ilp32 -mno-relax -msmall-data-limit=0 -ffreestanding -fno-builtin -fno-stack-protector -nostdinc -O2
  -I"$runtime/headers" -I"$kernel/include" -I"$port" -I"$port/chip_specific_extensions/RISCV_MTIME_CLINT_no_extensions")
for file in "$runtime/start.S" "$runtime/support.c" "$kernel/tasks.c" "$kernel/queue.c" "$kernel/event_groups.c" "$kernel/list.c" "$kernel/portable/MemMang/heap_4.c" "$port/port.c" "$port/portASM.S"; do
  "$cc" -I"$out/config" "${common[@]}" -c "$file" -o "$compiled/$(basename "${file%.*}").o"
done
if [[ "$production" == 1 ]]; then
  python3 "$root/tests/runtime-probes/ch15/private-profile.py" verify "$out/site" "$out/config/FreeRTOSConfig.h"
  for object in "$compiled"/*.o; do cmp "$object" "$objects/$(basename "$object")"; done
  echo "PASS independent memory objects match production byte-for-byte"
else
  python3 "$root/tests/runtime-probes/ch15/private-profile.py" bind "$out/site" "$out/config/FreeRTOSConfig.h"
fi
