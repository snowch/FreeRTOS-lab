# Sourced by the local build/export and CI matrix scripts.
setup_lesson_environment() {
  root="$1"; cache="$2"; tools="$3"
  export PATH="$tools/python/cmake/data/bin:$tools/python/bin:$PATH"
  export PICO_SDK_PATH="$cache/sdk" FREERTOS_KERNEL_PATH="$cache/kernel" COMMUNITY_PORT_PATH="$cache/community"
  export SOURCE_DATE_EPOCH
  SOURCE_DATE_EPOCH="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["source_date_epoch"])' "$root/firmware/pico2/pins.json")"
  export LC_ALL=C
  export PYTHONDONTWRITEBYTECODE=1
}
build_lesson() {
  local profile="$1" source="$2" build="$3" out="$4"
  cmake -S "$root/firmware/pico2/lesson" -B "$build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DPICO_BOARD=pico2 -DPICO_PLATFORM=rp2350-arm-s \
    -DPICO_TOOLCHAIN_PATH="$tools/arm" -Dpicotool_DIR="$tools/picotool/picotool" \
    -DLAB_PROFILE="$profile" -DLAB_SOURCE="$source"
  cmake --build "$build" --parallel 4
  python3 "$root/tests/firmware/verify_lesson.py" "$build" "$out" \
    "$tools/arm/bin/arm-none-eabi-" "$tools/picotool/picotool/picotool" "$profile" "$source"
}
