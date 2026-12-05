#!/usr/bin/env bash
# Corresponding source and licensing for the separately native board runtime.
# Generated source archives are optional downloads, never runtime dependencies.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ $# != 2 ]]; then echo "Usage: $0 VERIFIED_CACHE SOURCE_OUTPUT" >&2; exit 2; fi
cache="$(realpath "$1")"; out="$(realpath -m "$2")"
pins="$root/firmware/pico2/browser-rv32/pins.json"
common="$root/firmware/pico2/pins.json"
mkdir -p "$out" "$cache/downloads"
pin() {
  python3 - "$1" "$2" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]))
for key in sys.argv[2].split('.'): v=v[key]
print(v)
PY
}
archive() {
  local checkout="$1" revision="$2" name="$3"
  shift 3
  [[ "$(git -C "$checkout" rev-parse HEAD)" == "$revision" ]] || return 1
  git -C "$checkout" archive "$revision" "$@" | gzip -n > "$out/$name"
}
archive "$cache/kernel" "$(pin "$common" kernel.commit)" FreeRTOS-Kernel-source.tar.gz
cp "$cache/kernel/LICENSE.md" "$out/FreeRTOS-Kernel-LICENSE.md"
# Corresponding source must contain the same patched assembly as both
# separately built native and learner-free browser board firmware.
port_source="$(mktemp -d)"
trap 'rm -rf "$port_source"' EXIT
python3 "$root/tools/prepare-pico2-rv32-port.py" "$cache/community" "$port_source/tree"
tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner --mode='u+rwX,go+rX,go-w' \
  -cf - -C "$port_source/tree" GCC LICENSE.md LICENSE_NOTICE.md "$(pin "$pins" portPatch.file)" \
  | gzip -n > "$out/pico-rv32-port-source.tar.gz"
archive "$cache/sdk" "$(pin "$common" sdk.commit)" pico-rv32-sdk-source.tar.gz
archive "$cache/sdk/lib/tinyusb" "$(pin "$common" tinyusb.commit)" pico-rv32-tinyusb-source.tar.gz
cp "$cache/sdk/LICENSE.TXT" "$out/pico-rv32-sdk-LICENSE.TXT"
cp "$cache/sdk/lib/tinyusb/LICENSE" "$out/pico-rv32-tinyusb-LICENSE"
cp "$cache/community/GCC/RP2350_RISC-V/LICENSE.md" "$out/pico-rv32-port-LICENSE.md"
for key in gcc newlib recipe; do
  name="$(pin "$pins" sourceArchives.$key.name)"
  digest="$(pin "$pins" sourceArchives.$key.sha256)"
  if [[ ! -f "$cache/downloads/$name" ]]; then
    temporary="$(mktemp "$cache/downloads/.fetch.XXXXXXXX")"
    if ! curl -fsSL --retry 2 "$(pin "$pins" sourceArchives.$key.url)" -o "$temporary" ||
       ! printf '%s  %s\n' "$digest" "$temporary" | sha256sum -c -; then
      rm -f "$temporary"; exit 1
    fi
    mv "$temporary" "$cache/downloads/$name"
  fi
  printf '%s  %s\n' "$digest" "$cache/downloads/$name" | sha256sum -c -
  if [[ "$key" == gcc ]]; then
    # Keep every published file below 64 MiB. Split the exact verified source
    # archive, not a recompressed/modified substitute. The provenance lists
    # ordered parts and the complete archive hash after reassembly.
    [[ ! -e "$out/$name" ]] || { echo "Use a fresh source output directory" >&2; exit 1; }
    split -b 64M -d -a 2 "$cache/downloads/$name" "$out/$name.part"
    test -f "$out/$name.part00" -a -f "$out/$name.part01" -a -f "$out/$name.part02"
    cat "$out/$name.part00" "$out/$name.part01" "$out/$name.part02" | sha256sum | grep -Fx "$digest  -"
  else
    cp "$cache/downloads/$name" "$out/$name"
  fi
done
gcc="gcc-$(pin "$pins" gccBase)"
newlib="newlib-cygwin-$(pin "$pins" newlib)"
tar -xOf "$cache/downloads/pico-rv32-gcc-base-source.tar.gz" "$gcc/COPYING3" > "$out/pico-rv32-gcc-COPYING3"
tar -xOf "$cache/downloads/pico-rv32-gcc-base-source.tar.gz" "$gcc/COPYING.RUNTIME" > "$out/pico-rv32-gcc-COPYING.RUNTIME"
tar -xOf "$out/pico-rv32-newlib-source.tar.gz" "$newlib/COPYING.NEWLIB" > "$out/pico-rv32-newlib-COPYING.NEWLIB"
tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -cf - -C "$root" \
  firmware/pico2/browser-rv32 firmware/pico2/lesson/board.c firmware/pico2/pins.json runtime/rv32/headers runtime/rv32/model/lab_model.h \
  tools/prepare-pico2-build.sh tools/prepare-pico2-rv32-runtime.sh tools/prepare-pico2-rv32-assets.py tools/prepare-pico2-rv32-sources.sh tools/prepare-pico2-rv32-port.py \
  tests/firmware/prepare-lesson-matrix.py tests/firmware/lesson-matrix.json content/chapters | gzip -n > "$out/pico-rv32-lab-runtime-source.tar.gz"
cp "$root/firmware/pico2/browser-rv32/THIRD_PARTY.md" "$out/pico-rv32-PROVENANCE.md"
(cd "$out" && find . -maxdepth 1 -type f \( -name 'pico-rv32-*' -o -name 'FreeRTOS-Kernel-*' \) ! -name 'pico-rv32-SHA256SUMS*' -print0 | sort -z | xargs -0 sha256sum > pico-rv32-SHA256SUMS.tmp && mv pico-rv32-SHA256SUMS.tmp pico-rv32-SHA256SUMS)
