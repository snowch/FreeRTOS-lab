#!/usr/bin/env python3
"""Generate the portable project and common JSON kit used by the workbench."""
import argparse
import json
import sys
sys.dont_write_bytecode = True
from board_profiles import verify_arm_configs
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "firmware/pico2/FreeRTOSConfig.h", "firmware/pico2/pins.json",
    "firmware/pico2/THIRD_PARTY.md", "firmware/pico2/lesson/CMakeLists.txt",
    "firmware/pico2/lesson/FreeRTOSConfig.h", "firmware/pico2/lesson/memory/FreeRTOSConfig.h",
    "firmware/pico2/lesson/board.c",
    "firmware/pico2/lesson/README.md", "runtime/rv32/model/lab_model.h",
    "tools/prepare-pico2-build.sh", "tools/build-pico2-lesson.sh",
    "tools/pico2-lesson-build-env.sh", "tools/package-pico2-lesson.py", "tools/board_profiles.py",
    "tests/firmware/verify_lesson.py", "tests/firmware/verify_artifacts.py", "tests/firmware/verify_console_gate.py", "tests/firmware/verify_memory_profile.py",
)
PROFILES = {"actual-memory": "Actual FreeRTOS memory profile (physical execution unverified)",
            "actual": "Actual FreeRTOS kernel (physical execution unverified)",
            "model": "Standalone C conceptual model (physical execution unverified)"}
BUILD = """#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# -gt 2 ]]; then echo "Usage: bash build.sh [CACHE] [FRESH_OUTPUT]" >&2; exit 2; fi
bash tools/build-pico2-lesson.sh lesson.c "$(cat profile.txt)" "${1:-.pico2-cache}" "${2:-build}"
"""


def kit():
    files = {path: (ROOT / path).read_text() for path in FILES}
    files["README.md"] = files["firmware/pico2/lesson/README.md"]
    files["build.sh"] = BUILD
    return {"schema": 1, "files": files, "profiles": PROFILES, "profileConfigs": verify_arm_configs(ROOT), "consoleStartPolicy": "wait-for-usb-cdc-dtr"}


def write_project_zip(destination, source, profile):
    if profile not in PROFILES:
        raise ValueError("unknown profile")
    with ZipFile(destination, "w", ZIP_DEFLATED) as archive:
        for name, content in kit()["files"].items():
            archive.writestr(name, content)
        archive.writestr("lesson.c", source.read_bytes())
        archive.writestr("profile.txt", profile + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kit", type=Path, help="write common JSON kit")
    parser.add_argument("source", nargs="?", type=Path)
    parser.add_argument("profile", nargs="?", choices=PROFILES)
    parser.add_argument("output", nargs="?", type=Path)
    args = parser.parse_args()
    if args.kit and not any((args.source, args.profile, args.output)):
        args.kit.parent.mkdir(parents=True, exist_ok=True)
        args.kit.write_text(json.dumps(kit(), ensure_ascii=False) + "\n")
    elif args.source and args.profile and args.output and not args.kit:
        write_project_zip(args.output, args.source, args.profile)
    else:
        parser.error("supply --kit OUTPUT or SOURCE PROFILE OUTPUT")
