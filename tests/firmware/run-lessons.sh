#!/usr/bin/env bash
# Actual per-lesson Pico 2 cross-build matrix; never flashes a board.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cache="$(realpath -m "${1:-$root/firmware/pico2/.cache}")"
out="$(realpath -m "${2:-$root/firmware/pico2/build-lessons}")"
if [[ $# -gt 2 || -e "$out" ]]; then
  echo "Usage: $0 [CACHE] [FRESH_ARTIFACT_DIRECTORY]; refusing to overwrite output" >&2
  exit 2
fi
mkdir -p "$cache" "$out"
work="$(mktemp -d "$cache/.matrix.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
python3 "$root/tests/firmware/prepare-lesson-matrix.py" "$root/content/chapters" "$work/sources" > "$work/matrix.txt"
"$root/tools/prepare-pico2-build.sh" "$cache" "$work/tools"
. "$root/tools/pico2-lesson-build-env.sh"
setup_lesson_environment "$root" "$cache" "$work/tools"
# Reuse SDK/kernel compiled object files for each profile. A single fixed
# source path for each profile avoids changes to unrelated object paths.
mkdir -p "$work/input/actual" "$work/input/model" "$work/input/actual-memory"
while read -r lesson profile; do
  for variant in baseline edited; do
    source="$work/input/$profile/lesson.c"
    cp "$work/sources/$lesson/$variant/lesson.c" "$source"
    build_lesson "$profile" "$source" "$work/build-$profile" "$out/$lesson/$variant"
    cmp "$work/sources/$lesson/$variant/lesson.c" "$out/$lesson/$variant/lesson.c"
    (cd "$out/$lesson/$variant" && sha256sum -c SHA256SUMS >/dev/null)
  done
  if cmp -s "$out/$lesson/baseline/pico2_lesson.uf2" "$out/$lesson/edited/pico2_lesson.uf2"; then
    echo "Named edit did not change firmware for $lesson" >&2; exit 1
  fi
  python3 - "$root/tests/firmware/verify_artifacts.py" "$out/$lesson" <<'PYTEST'
from pathlib import Path
import runpy
import sys
verify = runpy.run_path(sys.argv[1])["verify_uf2_matches_elf"]
out = Path(sys.argv[2])
try:
    verify((out / "edited/pico2_lesson.uf2").read_bytes(),
           (out / "baseline/pico2_lesson.elf").read_bytes())
except RuntimeError as error:
    if "load byte mismatch" not in str(error):
        raise
else:
    raise RuntimeError("accepted edited UF2 against baseline ELF")
PYTEST
done < "$work/matrix.txt"
cp "$root/tests/firmware/lesson-matrix.json" "$out"
echo "PASS: all listed lesson starter/edit builds for Pico 2; physical execution UNVERIFIED."
