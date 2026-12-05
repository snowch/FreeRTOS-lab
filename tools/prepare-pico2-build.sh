#!/usr/bin/env bash
# Fetch verified build inputs into a private cache. Extract host tools into a
# fresh directory on every invocation; they are never distributed by the lab.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
pins="$root/firmware/pico2/pins.json"
arch="${3:-arm}"
if [[ ( $# != 2 && $# != 3 ) || ( "$arch" != arm && "$arch" != riscv ) || "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo "Usage on x86_64 Linux: $0 CACHE FRESH_TOOL_DIRECTORY [arm|riscv]" >&2
  exit 2
fi
cache="$(realpath -m "$1")"
tools="$(realpath -m "$2")"
if [[ -e "$tools" ]]; then
  echo "Refusing to overwrite existing tool directory: $tools" >&2
  exit 2
fi
mkdir -p "$cache/downloads" "$tools"
pin() {
  local pinfile="$pins" property="$1"
  if [[ "$property" == riscv_gcc.* ]]; then
    pinfile="$root/firmware/pico2/browser-rv32/pins.json"
    property="compiler.${property#riscv_gcc.}"
  fi
  python3 - "$pinfile" "$property" <<'PY'
import json, sys
value = json.load(open(sys.argv[1]))
for key in sys.argv[2].split("."):
    value = value[key]
print(value)
PY
}
verify() { printf '%s  %s\n' "$1" "$2" | sha256sum --check -; }
fetch() {
  local key="$1" name digest temporary
  name="$(pin "$key.file")"
  digest="$(pin "$key.sha256")"
  if [[ ! -f "$cache/downloads/$name" ]]; then
    temporary="$(mktemp "$cache/downloads/.fetch.XXXXXXXX")"
    if ! curl -fsSL --retry 2 "$(pin "$key.url")" -o "$temporary" ||
       ! verify "$digest" "$temporary"; then
      rm -f "$temporary"
      return 1
    fi
    mv "$temporary" "$cache/downloads/$name"
  fi
  verify "$digest" "$cache/downloads/$name"
}
checkout() {
  local key="$1" destination="$cache/$1" revision url
  revision="$(pin "$key.commit")"
  url="$(pin "$key.url")"
  if [[ ! -d "$destination/.git" ]]; then
    if [[ -d "$destination" && -n "$(ls -A "$destination")" ]]; then
      echo "Refusing to initialise nonempty checkout directory: $destination" >&2
      return 1
    fi
    mkdir -p "$destination"
    git -C "$destination" init -q
    git -C "$destination" remote add origin "$url"
    git -C "$destination" fetch --depth=1 origin "$revision"
    git -C "$destination" checkout --detach FETCH_HEAD
  fi
  [[ "$(git -C "$destination" rev-parse HEAD)" == "$revision" ]]
  [[ -z "$(git -C "$destination" status --porcelain --ignored --untracked-files=all --ignore-submodules=all)" ]]
}
compiler=gcc
[[ "$arch" != riscv ]] || compiler=riscv_gcc
for input in "$compiler" picotool cmake ninja; do fetch "$input"; done
for repository in kernel sdk community; do checkout "$repository"; done
# Use the exact TinyUSB submodule revision specified by the SDK commit.
# Do not reset an existing dirty or mismatched checkout.
tinyusb="$cache/sdk/lib/tinyusb"
if [[ ! -e "$tinyusb/.git" ]]; then
  git -C "$cache/sdk" submodule update --init --depth=1 lib/tinyusb
fi
[[ "$(git -C "$tinyusb" rev-parse HEAD)" == "$(pin tinyusb.commit)" ]]
[[ -z "$(git -C "$tinyusb" status --porcelain --ignored --untracked-files=all)" ]]
[[ -z "$(git -C "$cache/sdk" status --porcelain --ignored --untracked-files=all)" ]]
# This non-wireless candidate uses only TinyUSB. Additional initialized
# submodules are not part of this closed profile, even when pinned/clean.
while IFS= read -r line; do
  if [[ "$line" != -* && "$line" != " $(pin tinyusb.commit) lib/tinyusb"* ]]; then
    echo "Unexpected or mismatched SDK submodule: $line" >&2
    exit 1
  fi
done < <(git -C "$cache/sdk" submodule status)
mkdir -p "$tools/$arch" "$tools/picotool"
if [[ "$arch" == arm ]]; then
  tar -xf "$cache/downloads/$(pin gcc.file)" -C "$tools/arm" --strip-components=1
else
  tar -xf "$cache/downloads/$(pin riscv_gcc.file)" -C "$tools/riscv"
fi
tar -xf "$cache/downloads/$(pin picotool.file)" -C "$tools/picotool"
python3 -m pip install --no-index --no-deps --target "$tools/python" \
  "$cache/downloads/$(pin cmake.file)" "$cache/downloads/$(pin ninja.file)"
if [[ "$arch" == arm ]]; then "$tools/arm/bin/arm-none-eabi-gcc" --version; else "$tools/riscv/bin/riscv32-pico-elf-gcc" --version; fi
"$tools/picotool/picotool/picotool" version
"$tools/python/cmake/data/bin/cmake" --version
"$tools/python/bin/ninja" --version
