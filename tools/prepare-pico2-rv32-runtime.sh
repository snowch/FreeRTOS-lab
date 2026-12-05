#!/usr/bin/env bash
# Generate separate physical RP2350 RISC-V SDK/runtime assets; never flash.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo "Usage: $0 CACHE ASSETS [FRESH_NATIVE_MATRIX_OUTPUT]" >&2; exit 2
fi
cache="$(realpath -m "$1")"
assets="$(realpath -m "$2")"
sources="$(realpath -m "${PICO2_RV32_SOURCE_OUT:-$(dirname "$assets")/sources}")"
out="${3:-${PICO2_NATIVE_MATRIX_OUT:-}}"
if [[ -n "$out" ]]; then
  out="$(realpath -m "$out")"
  [[ ! -e "$out" ]] || { echo "Refusing to overwrite native matrix: $out" >&2; exit 2; }
fi
mkdir -p "$cache" "$assets/pico2-rv32" "$sources"
work="$(mktemp -d "$cache/.rv32-board.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
tools="$(realpath -m "${PICO2_RV32_TOOL_OUT:-$work/tools}")"
"$root/tools/prepare-pico2-build.sh" "$cache" "$tools" riscv
export PATH="$tools/python/cmake/data/bin:$tools/python/bin:$PATH"
export PICO_SDK_PATH="$cache/sdk" FREERTOS_KERNEL_PATH="$cache/kernel" COMMUNITY_PORT_PATH="$cache/community"
export SOURCE_DATE_EPOCH
SOURCE_DATE_EPOCH="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["source_date_epoch"])' "$root/firmware/pico2/pins.json")"
export LC_ALL=C PYTHONDONTWRITEBYTECODE=1
prefix="$tools/riscv/bin/riscv32-pico-elf-"
picotool="$tools/picotool/picotool/picotool"
mkdir -p "$work/input/actual" "$work/input/model" "$work/input/actual-memory"
configure() {
  local profile="$1" source="$2"
  cmake -S "$root/firmware/pico2/browser-rv32" -B "$work/build-$profile" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DPICO_BOARD=pico2 -DPICO_PLATFORM=rp2350-riscv \
    -DPICO_TOOLCHAIN_PATH="$tools/riscv" -Dpicotool_DIR="$tools/picotool/picotool" \
    -DLAB_PROFILE="$profile" -DLAB_SOURCE="$source"
}
# Build the independently compiled native starter for each mode first. The
# asset extractor removes the entire learner object before partial linking.
cp "$root/content/chapters/01/periodic.c" "$work/input/actual/lesson.c"
cp "$root/content/chapters/02/polling.c" "$work/input/model/lesson.c"
cp "$root/content/chapters/15/static-or-dynamic-queue.c" "$work/input/actual-memory/lesson.c"
for profile in actual model actual-memory; do
  source="$work/input/$profile/lesson.c"
  configure "$profile" "$source"
  cmake --build "$work/build-$profile" --parallel 4
  python3 "$root/tools/prepare-pico2-rv32-assets.py" "$root" "$cache" \
    "$work/build-$profile" "$assets/pico2-rv32/$profile" "$source" "$profile" "$tools/python/bin/ninja"
done
if [[ -n "$out" ]]; then
  mkdir -p "$out"
  python3 "$root/tests/firmware/prepare-lesson-matrix.py" "$root/content/chapters" "$work/sources" > "$work/matrix.txt"
  while read -r lesson profile; do
    for variant in baseline edited; do
      source="$work/input/$profile/lesson.c"
      cp "$work/sources/$lesson/$variant/lesson.c" "$source"
      cmake --build "$work/build-$profile" --parallel 4
      target="$out/$lesson/$variant"
      mkdir -p "$target"
      cp "$source" "$target/lesson.c"
      cp "$work/build-$profile/pico2_lesson.elf" "$work/build-$profile/pico2_lesson.uf2" "$target/"
      cp "$assets/pico2-rv32/$profile/profile.json" "$target/profile.json"
      "${prefix}readelf" -hA -l "$target/pico2_lesson.elf" > "$target/readelf.txt"
      "${prefix}nm" "$target/pico2_lesson.elf" > "$target/nm.txt"
      "$picotool" info -a "$target/pico2_lesson.elf" > "$target/picotool.txt"
      python3 - "$root" "$profile" "$target" <<'PY'
import hashlib,json,sys
from pathlib import Path
root,profile,target=Path(sys.argv[1]),sys.argv[2],Path(sys.argv[3])
pins=json.loads((root/'firmware/pico2/pins.json').read_text())
rv=json.loads((root/'firmware/pico2/browser-rv32/pins.json').read_text())
fixed=json.loads((target/'profile.json').read_text())
manifest={'profile':profile,'configSha256':fixed['configSha256'],'target':'rp2350-riscv','consoleStartPolicy':'wait-for-usb-cdc-dtr','sourceSha256':hashlib.sha256((target/'lesson.c').read_bytes()).hexdigest(),
          'physical_execution_verified':False,'kernelRevision':pins['kernel']['commit'] if profile!='model' else None,
          'communityPortRevision':pins['community']['commit'] if profile!='model' else None,
          'portAssemblySha256':rv['portPatch']['patchedSha256'] if profile!='model' else None,
          'sdkRevision':pins['sdk']['commit'],'tinyusbRevision':pins['tinyusb']['commit'],'compiler':rv['compiler']}
(target/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
PY
      (cd "$target" && sha256sum lesson.c pico2_lesson.elf pico2_lesson.uf2 profile.json manifest.json readelf.txt nm.txt picotool.txt > SHA256SUMS)
    done
    if cmp -s "$out/$lesson/baseline/pico2_lesson.uf2" "$out/$lesson/edited/pico2_lesson.uf2"; then
      echo "Named edit did not change native RISC-V firmware: $lesson" >&2; exit 1
    fi
    echo "PASS: independent native RISC-V $lesson (baseline + edited; hardware unverified)"
  done < "$work/matrix.txt"
  cp "$root/tests/firmware/lesson-matrix.json" "$out/"
fi
# Source and license archives are not browser runtime dependencies. Only the
# small relocatables, linker script, app headers and manifest are fetched to build.
bash "$root/tools/prepare-pico2-rv32-sources.sh" "$cache" "$sources"
echo "PASS: separately prepared Pico 2 RISC-V actual/model/actual-memory runtime assets (build-only)."
