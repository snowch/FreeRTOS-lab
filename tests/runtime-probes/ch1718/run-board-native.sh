#!/usr/bin/env bash
# Verify the exact browser-captured C and board ELF/UF2, with previously
# prepared pinned native toolchain and SDK inputs. No duplicate archives/flash.
set -euo pipefail
[[ $# == 5 ]]||{ echo "Usage: $0 EVIDENCE CACHE ARM_TOOLCHAIN RV32_TOOLS FRESH_OUT" >&2;exit 2; }
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
evidence="$(realpath "$1")";cache="$(realpath "$2")";arm="$(realpath "$3")";tools="$(realpath "$4")";out="$(realpath -m "$5")"
[[ ! -e "$out" ]]
mkdir -p "$out"
export PATH="$tools/python/cmake/data/bin:$tools/python/bin:$PATH"
export PICO_SDK_PATH="$cache/sdk" FREERTOS_KERNEL_PATH="$cache/kernel" COMMUNITY_PORT_PATH="$cache/community"
export SOURCE_DATE_EPOCH="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["source_date_epoch"])' "$root/firmware/pico2/pins.json")"
export LC_ALL=C PYTHONDONTWRITEBYTECODE=1
python3 - "$cache" "$root" <<'PY'
from pathlib import Path
import subprocess,json,sys
cache,root=map(Path,sys.argv[1:])
pins=json.loads((root/'firmware/pico2/pins.json').read_text())
for repo,path in [('kernel',cache/'kernel'),('community',cache/'community'),('sdk',cache/'sdk'),('tinyusb',cache/'sdk/lib/tinyusb')]:
    assert subprocess.check_output(['git','-C',path,'rev-parse','HEAD'],text=True).strip()==pins[repo]['commit']
    assert not subprocess.check_output(['git','-C',path,'status','--porcelain','--ignored','--untracked-files=all'],text=True)
PY
picotool="$tools/picotool/picotool/picotool"
rp="$tools/riscv/bin/riscv32-pico-elf-";ap="$arm/bin/arm-none-eabi-"
[[ "$(find "$evidence/board" -mindepth 1 -maxdepth 1 -type d|wc -l)" == 28 ]]
for d in "$evidence"/board/*; do
  name="$(basename "$d")"
  source_hash="$(sha256sum "$d/lesson.c"|cut -d' ' -f1)"
  python3 - "$d" "$source_hash" <<'PY'
import json,sys
from pathlib import Path
d=Path(sys.argv[1]);r=json.loads((d/'receipt.json').read_text())
assert r['profile']=='model' and r['kernelLinked'] is False and r['sourceHash']==sys.argv[2]
assert r['physicalExecutionVerified'] is False
PY
  python3 "$root/tests/firmware/verify_rv32.py" "$d/firmware.elf" "$d/firmware.uf2" model \
    --prefix "$rp" --picotool "$picotool" --source "$d/lesson.c" --expected-source-hash "$source_hash" >"$out/browser-$name.log"
  echo "PASS independent browser board model $name"
  for arch in arm riscv; do
    if [[ "$arch" == arm ]];then
      platform=rp2350-arm-s;tc="$arm";project="$root/firmware/pico2/lesson"
    else
      platform=rp2350-riscv;tc="$tools/riscv";project="$root/firmware/pico2/browser-rv32"
    fi
    fixed="$out/$arch";src="$fixed/input/lesson.c";build="$fixed/build";target="$fixed/variants/$name"
    mkdir -p "$fixed/input" "$target"
    cp "$d/lesson.c" "$src"
    if [[ ! -e "$build/CMakeCache.txt" ]];then
      cmake -S "$project" -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DPICO_BOARD=pico2 \
        -DPICO_PLATFORM="$platform" -DPICO_TOOLCHAIN_PATH="$tc" -Dpicotool_DIR="$tools/picotool/picotool" \
        -DLAB_PROFILE=model -DLAB_SOURCE="$src" >"$target/configure.log" 2>&1
    fi
    cmake --build "$build" --parallel 3 >"$target/build.log" 2>&1
    cp "$build"/pico2_lesson.{elf,uf2} "$target/"
    cp "$d/lesson.c" "$target/lesson.c";cmp "$src" "$target/lesson.c"
    if [[ "$arch" == arm ]];then
      python3 "$here/verify-arm.py" "$build" "$target" "$src" "$ap" "$picotool"
    else
      python3 "$root/tests/firmware/verify_rv32.py" "$target/pico2_lesson.elf" "$target/pico2_lesson.uf2" model \
        --prefix "$rp" --picotool "$picotool" --source "$target/lesson.c" --expected-source-hash "$source_hash" >"$target/verify.log"
      echo "PASS independent native RISC-V model $name"
    fi
  done
done
echo "PASS 28 standalone browser model +56 native Arm/RISC-V model board builds; hardware unverified"
