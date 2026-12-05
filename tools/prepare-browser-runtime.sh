#!/usr/bin/env bash
# Generate pinned RV32 emulation, immutable kernel objects and browser assets.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
cache="$root/.cache/browser"
assets="$root/site/assets"
sources="$root/site/sources"
mkdir -p "$cache" "$assets" "$sources"
build=$(mktemp -d "$cache/.build.XXXXXXXX")
trap 'rm -rf "$build"' EXIT
fetch() {
  local url=$1 destination=$2 digest=$3
  if [[ ! -f "$destination" ]]; then
    curl --fail --silent --show-error --location --retry 2 "$url" -o "$destination.tmp"
    mv "$destination.tmp" "$destination"
  fi
  printf '%s  %s\n' "$digest" "$destination" | sha256sum --check
}
checkout() {
  local url=$1 path=$2 revision=$3
  if [[ ! -d "$path/.git" ]]; then
    git init --quiet "$path"
    git -C "$path" remote add origin "$url"
    git -C "$path" fetch --depth=1 origin "$revision"
    git -C "$path" checkout --quiet --detach FETCH_HEAD
  fi
  test "$(git -C "$path" rev-parse HEAD)" = "$revision"
  test -z "$(git -C "$path" status --porcelain --untracked-files=all --ignored)"
}
kernel_revision=0adc196d4bd52a2d91102b525b0aafc1e14a2386
emulator_revision=84858f58cb41899705e2ff2d6ee3b2d5c0795bfe
checkout https://github.com/FreeRTOS/FreeRTOS-Kernel.git "$cache/kernel" "$kernel_revision"
checkout https://github.com/cnlohr/mini-rv32ima.git "$cache/emulator" "$emulator_revision"

# Native cross GCC used at site generation only, not redistributed. Debian
# trixie packages require glibc >=2.38 and shared libisl, libmpc, libmpfr, libgmp.
# Ubuntu 24.04 uses glibc 2.39; package extraction needs no privilege.
fetch https://deb.debian.org/debian/pool/main/g/gcc-riscv64-unknown-elf/gcc-riscv64-unknown-elf_14.2.0+19_amd64.deb "$cache/gcc.deb" c5637d336d9bb18dcba60c6cdee40a61a55eb45f7a5637bce00ecdc47b8295dc
fetch https://deb.debian.org/debian/pool/main/b/binutils-riscv64-unknown-elf/binutils-riscv64-unknown-elf_2.44-3+7+b1_amd64.deb "$cache/binutils.deb" 5e2d6b9fd803b475be267917ce543e79d3894026132aba91488736e6b17144a3
# Always extract from verified archives; cached executable directories
# cannot silently substitute a different binary during a repeat build.
mkdir -p "$build/native"
dpkg-deb -x "$cache/gcc.deb" "$build/native"
dpkg-deb -x "$cache/binutils.deb" "$build/native"
CC="$build/native/usr/bin/riscv64-unknown-elf-gcc"
"$CC" --version | head -n1
# Explicit WASI SDK version to build emulator; not a runtime dependency.
fetch https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-25/wasi-sdk-25.0-x86_64-linux.tar.gz "$cache/wasi-sdk.tar.gz" 52640dde13599bf127a95499e61d6d640256119456d1af8897ab6725bcf3d89c
tar -xzf "$cache/wasi-sdk.tar.gz" -C "$build"
WASI_CC="$build/wasi-sdk-25.0-x86_64-linux/bin/clang"
"$WASI_CC" --version | head -n1
runtime="$root/runtime/rv32"
# Build only freshly exported files from the exact pinned Git trees.
kernel="$build/kernel"
emulator="$build/emulator"
mkdir -p "$kernel" "$emulator"
git -C "$cache/kernel" archive "$kernel_revision" | tar -xf - -C "$kernel"
git -C "$cache/emulator" archive "$emulator_revision" | tar -xf - -C "$emulator"
port="$kernel/portable/GCC/RISC-V"
common=(-march=rv32im_zicsr_zifencei -mabi=ilp32 -mno-relax -msmall-data-limit=0 -ffreestanding -fno-builtin -fno-stack-protector -nostdinc -O2 -I"$runtime/headers" -I"$kernel/include" -I"$port" -I"$port/chip_specific_extensions/RISCV_MTIME_CLINT_no_extensions")
# A profile is an immutable actual kernel build, not a learner preprocessor
# switch applied to a common object. Compile kernel, startup and port for
# every selected fixed config. The compiler consumes the exact header
# later bundled as read-only learner setup by prepare-browser-sources.py.
configs="$build/configs"
python3 tools/browser_profiles.py "$runtime/FreeRTOSConfig.h" "$configs"
for config_dir in "$configs"/*; do
  profile_id="$(basename "$config_dir")"
  output_dir="$assets"
  if [[ "$profile_id" != freertos-browser ]]; then
    output_dir="$assets/profiles/$profile_id"
  fi
  mkdir -p "$output_dir"
  for source in "$runtime/start.S" "$runtime/support.c" "$kernel/tasks.c" "$kernel/queue.c" "$kernel/event_groups.c" "$kernel/list.c" "$kernel/portable/MemMang/heap_4.c" "$port/port.c" "$port/portASM.S"; do
    "$CC" -I"$config_dir" "${common[@]}" -c "$source" -o "$output_dir/$(basename "${source%.*}").o"
  done
  if grep -Fxq '#define configUSE_TIMERS 1' "$config_dir/FreeRTOSConfig.h"; then
    "$CC" -I"$config_dir" "${common[@]}" -c "$kernel/timers.c" -o "$output_dir/timers.o"
  else
    test ! -e "$output_dir/timers.o"
  fi
done
# The standalone model links only these two objects. Do not give its
# support build any FreeRTOS include paths, kernel sources, or port objects.
model_flags=(-march=rv32im_zicsr_zifencei -mabi=ilp32 -mno-relax -msmall-data-limit=0 -ffreestanding -fno-builtin -fno-stack-protector -nostdinc -O2 -I"$runtime/headers" -I"$runtime/model")
"$CC" "${model_flags[@]}" -c "$runtime/model/start.S" -o "$assets/model_start.o"
"$CC" "${model_flags[@]}" -c "$runtime/model/support.c" -o "$assets/model_support.o"
# Console has no kernel dependencies and is identical in both profiles.
"$CC" "${model_flags[@]}" -c "$runtime/console.c" -o "$assets/console.o"
"$WASI_CC" -I"$emulator/mini-rv32ima" -O2 -ffreestanding -fno-builtin -nostdlib -Wl,--no-entry \
  -Wl,--export=memory_ptr -Wl,--export=events_ptr -Wl,--export=events_count \
  -Wl,--export=stdout_ptr -Wl,--export=stdout_size -Wl,--export=stdout_was_truncated \
  -Wl,--export=emulator_completion_reason -Wl,--export=emulator_exit_code \
  -Wl,--export=emulator_init -Wl,--export=emulator_run -Wl,--export=emulator_error \
  -Wl,--export=emulator_pc -Wl,--export=emulator_mcause -Wl,--export=emulator_steps \
  -Wl,--max-memory=2097152 "$runtime/emulator.c" -o "$assets/emulator.wasm"

bash tools/prepare-browser-compiler.sh "$assets" "$sources" "$cache/compiler"
# Build the separate board-target SDK/port relocatables, never the emulator
# image. CI also retains an independent GCC C/ELF/UF2 lesson matrix.
if [[ -n "${PICO2_NATIVE_MATRIX_OUT:-}" ]]; then
  bash tools/prepare-pico2-rv32-runtime.sh "$cache/pico2-rv32" "$assets" "$PICO2_NATIVE_MATRIX_OUT"
else
  bash tools/prepare-pico2-rv32-runtime.sh "$cache/pico2-rv32" "$assets"
fi
cp "$kernel/LICENSE.md" "$sources/FreeRTOS-Kernel-LICENSE.md"
git -C "$cache/kernel" archive "$kernel_revision" | gzip -n > "$sources/FreeRTOS-Kernel-source.tar.gz"
cp "$emulator/LICENSE" "$sources/mini-rv32ima-LICENSE"
git -C "$cache/emulator" archive "$emulator_revision" mini-rv32ima/mini-rv32ima.h LICENSE | gzip -n > "$sources/mini-rv32ima-source.tar.gz"
tar --sort=name --mtime="@0" --owner=0 --group=0 --numeric-owner -cf - -C "$root" \
  runtime/rv32 content/chapters tools/prepare-browser-runtime.sh tools/prepare-browser-sources.py tools/browser_profiles.py tools/prepare-browser-compiler.sh tools/build-offline.mjs tools/verify-offline-graph.mjs tools/retain-offline-releases.mjs \
  tools/generate-course.py tools/templates tools/check-site.py docs/browser-rv32-runtime.md docs/third-party-browser.md docs/authoring.md docs/architecture/browser-pico2-uf2-gate.md docs/architecture/ch15-board-prequalification.md docs/architecture/pico2-rv32-native-preparation.md docs/architecture/pico2-lesson1-physical-validation.md docs/architecture/offline-style-gate.md docs/architecture/offline-release-build.md docs/architecture/ch15-memory-prequalification.md docs/architecture/ch16-timing-prequalification.md \
  firmware/pico2/lesson firmware/pico2/browser-rv32 firmware/pico2/FreeRTOSConfig.h firmware/pico2/pins.json firmware/pico2/THIRD_PARTY.md \
  tools/board_profiles.py tools/package-pico2-lesson.py tools/build-pico2-lesson.sh tools/pico2-lesson-build-env.sh tools/prepare-pico2-build.sh tools/prepare-pico2-rv32-runtime.sh tools/prepare-pico2-rv32-assets.py tools/prepare-pico2-rv32-sources.sh tools/prepare-pico2-rv32-port.py \
  tests/firmware/verify_lesson.py tests/firmware/verify_artifacts.py tests/firmware/verify_console_gate.py tests/firmware/verify_memory_profile.py tests/firmware/verify_rv32.py tests/firmware/verify_rv32_port_repair.py tests/firmware/test_rv32_port_source.py tests/firmware/verify_rv32_matrix.py tests/firmware/prepare-lesson-matrix.py tests/firmware/lesson-matrix.json \
  site/pico2-worker.js site/pico2 site/worker.js site/workbench.js site/source-import.js site/observations.js site/zip.js site/theme.js site/workbench.css site/fonts site/icons site/offline.js site/offline.css site/offline-worker.js package.json package-lock.json tests/browser tests/runtime-probes/ch89 tests/runtime-probes/ch1011 tests/runtime-probes/ch1213 tests/runtime-probes/ch14 tests/runtime-probes/ch15 tests/runtime-probes/ch16 tests/native tests/model tests/content \
  | gzip -n > "$sources/lab-rv32-runtime-source.tar.gz"
cp docs/browser-rv32-runtime.md "$sources/RUNTIME-PROVENANCE.md"
python3 tools/package-pico2-lesson.py --kit "$assets/pico2-kit.json"
python3 tools/prepare-browser-sources.py "$kernel" "$assets" "$kernel_revision" "$emulator_revision" "$configs"
python3 tools/generate-course.py
python3 tools/generate-course.py --check --kernel-source "$kernel" --kernel-revision "$kernel_revision"
python3 -B tests/content/check-generator.py
node --test tests/content/source-import.test.mjs
python3 tools/check-site.py
