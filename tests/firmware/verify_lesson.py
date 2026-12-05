#!/usr/bin/env python3
"""Inspect real lesson firmware. Never execute or flash it."""
import json
import os
from pathlib import Path
from verify_console_gate import verify_console_gate
from verify_memory_profile import verify_memory_profile
import shutil
import sys
from verify_artifacts import (ROOT, archived_sources, command, digest, require, source_git_identity,
                              verify_uf2_matches_elf)
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'tools'))
from board_profiles import TOKENS, verify_arm_configs


def verify(build, out, prefix, picotool, profile, source):
    require(profile in TOKENS, "unknown lesson profile")
    config_hashes = verify_arm_configs(ROOT)[profile]
    cmake_cache = (build / 'CMakeCache.txt').read_text()
    require(f'LAB_PROFILE:STRING={profile}\n' in cmake_cache,
            "CMake did not select exact fixed Arm profile")
    if profile != "model":
        wrapper = next(path for path in config_hashes if '/lesson/' in path)
        require('-I' + str((ROOT / wrapper).parent) in (build / 'build.ninja').read_text(),
                "Selected Arm wrapper include path absent from build graph")
    else:
        require('-I' + str((ROOT / 'runtime/rv32/model').resolve()) in (build / 'build.ninja').read_text(),
                "Selected Arm model include path absent from build graph")
    names = ("pico2_lesson.elf", "pico2_lesson.elf.map", "pico2_lesson.uf2")
    elf, mapfile, uf2 = (build / name for name in names)
    for f in (elf, mapfile, uf2):
        require(f.is_file() and f.stat().st_size > 0, f"missing/empty artifact: {f}")
    info = command(prefix + "readelf", "-hA", str(elf))
    for fragment in ("ELF32", "ARM", "v8-M.mainline", "Microcontroller", "Tag_THUMB_ISA_use: Yes"):
        require(fragment in info, f"ELF target missing {fragment}")
    nm = command(prefix + "nm", "-n", str(elf))
    symbols = {line.split()[-1] for line in nm.splitlines() if len(line.split()) == 3}
    require({"lesson_main", "lab_event", "lab_trace", "lab_assert_line", "stdio_init_all", "__vectors"} <= symbols,
            "missing actual application/adapter symbols")
    require(not {"lab_capture_initial_irq", "lab_initial_irq_state"} & symbols,
            "Arm source-project profile unexpectedly linked RISC-V-only startup repair")
    # SDK default printf implementation may expose a wrapped alias; all
    # currently supported lesson programs explicitly issue printf/puts.
    require(any("printf" in s or "puts" in s for s in symbols), "missing C text output symbols")
    linker_map = mapfile.read_text()
    # CMake renames only main at compile time. Check the file-backed C
    # object is linked, not an unrelated canned firmware.
    require("lesson.c.o" in linker_map, "map lacks exact learner C object")
    require(str(source) in (build / "build.ninja").read_text(), "build graph lacks submitted source")
    kernel_symbols = {"xTaskCreate", "vTaskStartScheduler", "vTaskSwitchContext", "xPortStartScheduler",
                      "pxCurrentTCB", "SVC_Handler", "PendSV_Handler", "SysTick_Handler"}
    kernel_objects = ("GCC/RP2350_ARM_NTZ/non_secure/port.c.o", "portable/MemMang/heap_4.c.o", "/tasks.c.o")
    if profile != "model":
        require(kernel_symbols <= symbols, f"missing kernel/port symbols: {kernel_symbols-symbols}")
        for fragment in kernel_objects:
            require(fragment in linker_map, f"map lacks real kernel/port object: {fragment}")
        require("lab_trace_seal" in symbols, "timed example lacks capture seal")
    else:
        require(not (kernel_symbols & symbols), "standalone model unexpectedly linked FreeRTOS symbols")
        require(not any(fragment in linker_map for fragment in kernel_objects), "model linked kernel objects")
    require(not ({"pxCurrentTCBs", "multicore_launch_core1", "multicore_launch_core1_raw"} & symbols),
            "unexpected SMP/core-launch symbols")
    console_gate = verify_console_gate(elf, prefix, command, "arm")
    verify_memory_profile(elf, prefix, command, require, profile)
    loaded_bytes = verify_uf2_matches_elf(uf2.read_bytes(), elf.read_bytes())
    board_info = command(picotool, "info", "-a", str(uf2))
    # Picotool wraps long metadata lines at a display width depending on
    # the temporary absolute pathname. Normalize only whitespace for checks;
    # the actual UF2 family ID was independently checked byte-for-byte above.
    normalized_info = " ".join(board_info.split())
    description = ("FreeRTOS Lab actual single-core kernel lesson" if profile != "model"
                   else "FreeRTOS Lab standalone C conceptual model")
    for fragment in ("family ID 'rp2350-arm-s'", "target chip: RP2350", "image type: ARM Secure",
                     "pico_board: pico2", "sdk version: 2.3.1", "USB stdin / stdout", description):
        require(fragment in normalized_info, f"missing picotool metadata: {fragment}\n{board_info}")
    sizes = command(prefix + "size", str(elf))
    text, data, bss = map(int, sizes.splitlines()[-1].split()[:3])
    out.mkdir(parents=True, exist_ok=False)
    for f in (elf, mapfile, uf2):
        shutil.copy2(f, out / f.name)
    shutil.copy2(source, out / "lesson.c")
    (out / "profile.txt").write_text(profile + "\n")
    (out / "picotool-info.txt").write_text(board_info)
    (out / "elf-info.txt").write_text(info + "\n" + sizes)
    # A self-contained source project, with exact lesson source, pinned
    # recipe, linker/board config and third-party provenance.
    from importlib import util
    spec = util.spec_from_file_location("package_pico2", ROOT / "tools/package-pico2-lesson.py")
    package = util.module_from_spec(spec)
    spec.loader.exec_module(package)
    package.write_project_zip(out / "source.zip", source, profile)
    from zipfile import ZipFile
    with ZipFile(out / "source.zip") as archive:
        require(archive.read("lesson.c") == source.read_bytes(), "ZIP source mismatch")
        require(archive.read("profile.txt") == (profile + "\n").encode(), "ZIP profile mismatch")
        for path, content in package.kit()["files"].items():
            require(archive.read(path) == content.encode(), f"ZIP kit file mismatch: {path}")
    # Keep the actual linked components' licence notices with every binary
    # distribution. The archive recipes and exact source pins are in source.zip.
    licenses = out / "licenses"
    licenses.mkdir()
    sdk = Path(os.environ["PICO_SDK_PATH"])
    kernel = Path(os.environ["FREERTOS_KERNEL_PATH"])
    community = Path(os.environ["COMMUNITY_PORT_PATH"])
    files = {
        "Pico-SDK-LICENSE.TXT": sdk / "LICENSE.TXT",
        "Pico-printf-LICENSE": sdk / "src/rp2_common/pico_printf/LICENSE",
        "TinyUSB-LICENSE": sdk / "lib/tinyusb/LICENSE",
    }
    if profile != "model":
        files["FreeRTOS-Kernel-LICENSE.md"] = kernel / "LICENSE.md"
        port = community / "GCC/RP2350_ARM_NTZ"
        files["RP2350-Community-Port-LICENSE.md"] = port / "LICENSE.md"
        shutil.copytree(port, licenses / "port-source")
    for name, path in files.items():
        shutil.copy2(path, licenses / name)
    arm_root = Path(prefix).parent.parent
    for lib in ("gcc-14.2.1", "newlib-4.4.0"):
        shutil.copytree(arm_root / "distro-info/licenses" / lib, licenses / lib)
    # Third-party source archives include the linked source files and original
    # notices. Across the matrix duplicate bytes are expected, not simulated.
    sources = out / "third-party-sources"
    sources.mkdir()
    archived_sources(sdk, sources / "pico-sdk-src.tar.gz", "src", "LICENSE.TXT")
    archived_sources(sdk / "lib/tinyusb", sources / "tinyusb-src.tar.gz", "src", "LICENSE")
    if profile != "model":
        archived_sources(kernel, sources / "freertos-kernel-src.tar.gz",
                         "include", "tasks.c", "queue.c", "list.c", "timers.c", "event_groups.c",
                         "croutine.c", "stream_buffer.c", "portable/MemMang/heap_4.c", "LICENSE.md")
    commit, dirty = source_git_identity()
    manifest = {
        "schema": 1, "board": "pico2", "platform": "rp2350-arm-s",
        "profile": profile, "config_sha256": config_hashes, "console_start_policy": console_gate["policy"], "console_start_verification": console_gate,
        "physical_execution_verified": False, "physical_measurements": [],
        "mode": "actual FreeRTOS kernel" if profile != "model" else "standalone C conceptual model",
        "nominal_tick_hz": 100 if profile != "model" else None,
        "source_sha256": digest(source), "source_commit": commit, "source_tree_dirty": dirty,
        "pins": json.loads((ROOT / "firmware/pico2/pins.json").read_text()),
        "compiler_version": command(prefix + "gcc", "--version").splitlines()[0],
        "cmake_version": command("cmake", "--version").splitlines()[0],
        "ninja_version": command("ninja", "--version").strip(),
        "elf_load_bytes_matched_to_uf2": loaded_bytes,
        "picotool_version": command(picotool, "version").strip(),
        "size_bytes": {"text": text, "data": data, "bss": bss},
        "files": {str(p.relative_to(out)): {"sha256": digest(p), "bytes": p.stat().st_size}
                  for p in sorted(out.rglob("*")) if p.is_file()},
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    with (out / "SHA256SUMS").open("w") as checksum:
        for p in sorted(out.rglob("*")):
            if p.is_file() and p.name != "SHA256SUMS":
                checksum.write(f"{digest(p)}  {p.relative_to(out)}\n")
    print(f"PASS: {out.name} {profile} real ARM Cortex-M33 build, matched {loaded_bytes} load bytes; board UNVERIFIED")


if __name__ == "__main__":
    require(len(sys.argv) == 7, "usage: verify_lesson BUILD OUT ARM_PREFIX PICOTOOL PROFILE SOURCE")
    verify(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:6], Path(sys.argv[6]))
