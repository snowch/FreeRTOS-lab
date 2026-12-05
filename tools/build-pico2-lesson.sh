#!/usr/bin/env bash
# Build one exact local C file; never flashes hardware.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ $# -lt 2 || $# -gt 4 || ! -f "$1" || ( "$2" != actual && "$2" != model && "$2" != actual-memory ) ]]; then
  echo "Usage: $0 SOURCE.c [actual|model|actual-memory] [CACHE] [EMPTY_ARTIFACT_DIRECTORY]" >&2; exit 2
fi
source="$(realpath "$1")"
profile="$2"
cache="$(realpath -m "${3:-$root/.pico2-cache}")"
out="$(realpath -m "${4:-$root/build}")"
if [[ -e "$out" ]]; then
  echo "Refusing to overwrite output: $out" >&2; exit 2
fi
mkdir -p "$cache"
work="$(mktemp -d "$cache/.lesson.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
bash "$root/tools/prepare-pico2-build.sh" "$cache" "$work/tools"
# Common build function shared by CI and exported project.
. "$root/tools/pico2-lesson-build-env.sh"
setup_lesson_environment "$root" "$cache" "$work/tools"
mkdir -p "$work/source"
cp "$source" "$work/source/lesson.c"
build_lesson "$profile" "$work/source/lesson.c" "$work/build" "$out"
echo "Build complete: $out/pico2_lesson.uf2. Physical execution UNVERIFIED."
