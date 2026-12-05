#!/usr/bin/env bash
# Actual ARM firmware builds, linker/UF2 artifact checks and edit-variant check.
# This never flashes any board.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cache="$(realpath -m "${1:-$root/firmware/pico2/.cache}")"
out="$(realpath -m "${2:-$root/firmware/pico2/build}")"
if [[ $# -gt 2 || ( -d "$out" && -n "$(ls -A "$out")" ) ]]; then
  echo "Usage: $0 [CACHE] [EMPTY_ARTIFACT_DIRECTORY]; refusing to overwrite output" >&2
  exit 2
fi
mkdir -p "$cache" "$out"
work="$(mktemp -d "$cache/.build.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
"$root/tools/prepare-pico2-build.sh" "$cache" "$work/tools"
tools="$work/tools"
export PATH="$tools/python/cmake/data/bin:$tools/python/bin:$PATH"
export PICO_SDK_PATH="$cache/sdk" FREERTOS_KERNEL_PATH="$cache/kernel" COMMUNITY_PORT_PATH="$cache/community"
export SOURCE_DATE_EPOCH
SOURCE_DATE_EPOCH="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["source_date_epoch"])' "$root/firmware/pico2/pins.json")"
export LC_ALL=C
build_variant() {
  local profile="$1" value="$2" label="$3" build="$work/$3"
  cmake -S "$root/firmware/pico2" -B "$build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DPICO_BOARD=pico2 -DPICO_PLATFORM=rp2350-arm-s \
    -DPICO_TOOLCHAIN_PATH="$tools/arm" -Dpicotool_DIR="$tools/picotool/picotool" \
    -DLAB_PORT="$profile" -DLAB_INITIAL_READING="$value"
  cmake --build "$build" --parallel 4
  python3 "$root/tests/firmware/verify_artifacts.py" "$build" "$out/$label" \
    "$tools/arm/bin/arm-none-eabi-" "$tools/picotool/picotool/picotool" "$profile" "$value"
}
build_variant community 37 community
build_variant community 1937 community-edited
build_variant generic 37 generic-comparator
# An actual edited source constant is present in the ELF, and the physical
# binary changes; this does not constitute observed board behaviour.
if cmp -s "$out/community/pico2_two_task.uf2" "$out/community-edited/pico2_two_task.uf2"; then
  echo "Edited firmware did not change the UF2" >&2
  exit 1
fi
# Reject a stale/mismatched UF2 even though it is a separately valid image.
python3 - "$root/tests/firmware/verify_artifacts.py" "$out" <<'PYTEST'
from pathlib import Path
import runpy
import sys
verify = runpy.run_path(sys.argv[1])["verify_uf2_matches_elf"]
root = Path(sys.argv[2])
baseline = (root / "community/pico2_two_task.elf").read_bytes()
edited = (root / "community-edited/pico2_two_task.uf2").read_bytes()
try:
    verify(edited, baseline)
except RuntimeError as error:
    if "load byte mismatch" not in str(error):
        raise
else:
    raise RuntimeError("accepted edited UF2 against stale baseline ELF")
print("PASS: mismatched ELF/UF2 rejected")
PYTEST
for label in community community-edited generic-comparator; do
  (cd "$out/$label" && sha256sum --check SHA256SUMS)
done
echo "PASS: all three Pico 2 firmware build candidates; physical execution UNVERIFIED."
