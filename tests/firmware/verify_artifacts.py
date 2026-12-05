#!/usr/bin/env python3
"""Check actual Cortex-M33 ELF, map and UF2; never execute or flash firmware."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "firmware" / "pico2"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def command(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def source_git_identity():
    result = subprocess.run(("git", "-C", str(ROOT), "rev-parse", "--show-toplevel"),
                            capture_output=True, text=True)
    if result.returncode != 0 or Path(result.stdout.strip()).resolve() != ROOT:
        return None, None  # extracted source bundle, not this repository checkout
    return (command("git", "-C", str(ROOT), "rev-parse", "HEAD").strip(),
            bool(command("git", "-C", str(ROOT), "status", "--porcelain")))


def archived_sources(directory, destination, *paths):
    """Keep exact third-party source notices with the firmware distribution."""
    with destination.open("wb") as output:
        subprocess.run(("git", "-C", str(directory), "archive", "--format=tar.gz",
                        "HEAD", *paths), stdout=output, check=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_segments(elf):
    """Yield validated file-backed and RAM-only ELF32 PT_LOAD segments."""
    require(elf[:7] == b"\x7fELF\x01\x01\x01", "not ELF32 little-endian")
    require(struct.unpack_from("<HH", elf, 16) == (2, 40), "not an ARM executable")
    phoff = struct.unpack_from("<I", elf, 28)[0]
    entsize, count = struct.unpack_from("<HH", elf, 42)
    require(entsize == 32 and phoff + entsize * count <= len(elf),
            "malformed ELF program header table")
    for index in range(count):
        typ, offset, virtual, physical, filesz, memsz, _, _ = struct.unpack_from(
            "<8I", elf, phoff + index * entsize)
        if typ == 1:
            require(filesz <= memsz and offset + filesz <= len(elf), "invalid PT_LOAD")
            yield offset, virtual, physical, filesz


def load_u32(elf, address):
    """Read a file-backed word at a virtual address."""
    for offset, virtual, _, filesz in load_segments(elf):
        if virtual <= address and address + 4 <= virtual + filesz:
            return struct.unpack_from("<I", elf, offset + address - virtual)[0]
    raise RuntimeError(f"no file-backed ELF word at {address:#x}")


def verify_uf2_matches_elf(uf2, elf):
    """Independently compare every ELF load byte with the ARM Secure UF2.

    Pico SDK includes one RP2350 E10 absolute-family marker block; this is
    metadata, not part of the ELF-backed ARM Secure image.
    """
    require(len(uf2) > 512 and len(uf2) % 512 == 0, "invalid UF2 length")
    flash, block_numbers = {}, set()
    normal_count = len(uf2) // 512 - 1
    for offset in range(0, len(uf2), 512):
        m1, m2, flags, addr, length, block, total, family = struct.unpack_from("<8I", uf2, offset)
        require((m1, m2) == (0x0A324655, 0x9E5D5157) and
                struct.unpack_from("<I", uf2, offset + 508)[0] == 0x0AB16F30,
                "invalid UF2 block magic")
        if offset == 0:
            require((family, flags, addr, length) == (0xE48BFF57, 0xA000, 0x10FFFF00, 256),
                    "missing expected RP2350 absolute-family marker")
            continue
        require((family, flags, length, total) == (0xE48BFF59, 0x2000, 256, normal_count),
                "unexpected ARM Secure UF2 family, flags, payload or block count")
        require(0 <= block < total and block not in block_numbers,
                "duplicate or out-of-range UF2 block number")
        block_numbers.add(block)
        # Non-wireless Pico 2 has 4 MiB of flash at the XIP address.
        require(0x10000000 <= addr < 0x10400000 and addr % 256 == 0,
                "unexpected UF2 flash address")
        for i, byte in enumerate(uf2[offset + 32:offset + 32 + length]):
            require(addr + i not in flash, "overlapping UF2 payload")
            flash[addr + i] = byte
    require(len(block_numbers) == normal_count, "missing ARM Secure UF2 blocks")
    covered = set()
    for offset, _, physical, filesz in load_segments(elf):
        for i, byte in enumerate(elf[offset:offset + filesz]):
            address = physical + i
            require(address in flash and flash[address] == byte,
                    f"ELF/UF2 file-backed load byte mismatch at {address:#x}")
            covered.add(address)
    require(covered, "no file-backed ELF load bytes compared")
    require(all(byte == 0 for addr, byte in flash.items() if addr not in covered),
            "unexpected nonzero UF2 payload outside ELF load segments")
    return len(covered)

def main():
    require(len(sys.argv) == 7, "usage: verify_artifacts BUILD OUT ARM_PREFIX PICOTOOL PORT VALUE")
    build, out = map(Path, sys.argv[1:3])
    prefix, picotool, profile, reading_text = sys.argv[3:]
    reading = int(reading_text)
    require(profile in {"community", "generic"}, "unknown port profile")
    names = ("pico2_two_task.elf", "pico2_two_task.elf.map", "pico2_two_task.uf2")
    elf, mapfile, uf2 = (build / name for name in names)
    for f in (elf, mapfile, uf2):
        require(f.is_file() and f.stat().st_size > 0, f"missing or empty artifact: {f}")
    info = command(prefix + "readelf", "-hA", str(elf))
    for fragment in ("ELF32", "ARM", "v8-M.mainline", "Microcontroller", "Tag_THUMB_ISA_use: Yes"):
        require(fragment in info, f"ELF target missing {fragment!r}")
    nm = command(prefix + "nm", "-n", str(elf))
    symbols = {}
    for line in nm.splitlines():
        fields = line.split()
        if len(fields) == 3 and all(c in "0123456789abcdefABCDEF" for c in fields[0]):
            symbols[fields[2]] = int(fields[0], 16)
    required = {"producer", "consumer", "first_reading", "xTaskCreate", "xQueueReceive",
                "xQueueGenericSend", "xTaskDelayUntil", "vTaskStartScheduler", "vTaskSwitchContext",
                "xPortStartScheduler", "__vectors", "lab_assert_line", "pxCurrentTCB"}
    if profile == "community":
        required |= {"SVC_Handler", "PendSV_Handler", "SysTick_Handler", "exception_set_exclusive_handler"}
        port_source = "GCC/RP2350_ARM_NTZ/non_secure/port.c.o"
    else:
        required |= {"isr_svcall", "isr_pendsv", "isr_systick"}
        port_source = "GCC/ARM_CM33_NTZ/non_secure/port.c.o"
    require(required <= symbols.keys(), f"missing firmware symbols: {required - symbols.keys()}")
    require(not ({"pxCurrentTCBs", "multicore_launch_core1", "multicore_launch_core1_raw"} & symbols.keys()),
            "single-core candidate unexpectedly contains SMP scheduler/core-launch symbols")
    linker_map = mapfile.read_text()
    for fragment in (port_source, "portable/MemMang/heap_4.c.o", "/tasks.c.o", "/queue.c.o"):
        require(fragment in linker_map, f"map lacks linked kernel/port object: {fragment}")
    image = elf.read_bytes()
    verified_load_bytes = verify_uf2_matches_elf(uf2.read_bytes(), image)
    require(load_u32(image, symbols["first_reading"]) == reading,
            "compiled ELF does not contain requested reading value")
    if profile == "generic":
        for vector, symbol in ((11, "isr_svcall"), (14, "isr_pendsv"), (15, "isr_systick")):
            require(load_u32(image, symbols["__vectors"] + 4 * vector) == (symbols[symbol] | 1),
                    f"ARM Thumb vector {vector} does not route directly to {symbol}")
    # The community port dynamically installs handlers; a link check is not
    # evidence those handlers actually ran after connecting a physical board.
    board_info = command(picotool, "info", "-a", str(uf2))
    for fragment in ("family ID 'rp2350-arm-s'", "target chip:         RP2350",
                     "image type:          ARM Secure", "pico_board:          pico2",
                     "sdk version:         2.3.1", "USB stdin / stdout", "25:                  On-board status LED"):
        require(fragment in board_info, f"picotool metadata missing {fragment!r}")
    sizes = command(prefix + "size", str(elf))
    text, data, bss = map(int, sizes.splitlines()[-1].split()[:3])
    out.mkdir(parents=True, exist_ok=False)
    for f in (elf, mapfile, uf2):
        shutil.copy2(f, out / f.name)
    (out / "picotool-info.txt").write_text(board_info)
    (out / "elf-info.txt").write_text(info + "\n" + sizes)
    source_root = out / "source"
    src = source_root / "firmware" / "pico2"
    src.mkdir(parents=True)
    source_files = ("main.c", "FreeRTOSConfig.h", "CMakeLists.txt", "pins.json", "README.md", "THIRD_PARTY.md", ".gitignore")
    for name in source_files:
        shutil.copy2(SOURCE / name, src / name)
    for recipe in ("tools/prepare-pico2-build.sh", "tests/firmware/run.sh",
                   "tests/firmware/verify_artifacts.py", "docs/architecture/pico2-feasibility.md"):
        destination = source_root / recipe
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / recipe, destination)
    licenses = out / "licenses"
    licenses.mkdir()
    kernel = Path(os.environ["FREERTOS_KERNEL_PATH"])
    sdk = Path(os.environ["PICO_SDK_PATH"])
    community = Path(os.environ["COMMUNITY_PORT_PATH"])
    license_files = {
        "FreeRTOS-Kernel-LICENSE.md": kernel / "LICENSE.md",
        "RP2350-Community-Port-LICENSE.md": community / "GCC/RP2350_ARM_NTZ/LICENSE.md",
        "Pico-SDK-LICENSE.TXT": sdk / "LICENSE.TXT",
        "Pico-printf-LICENSE": sdk / "src/rp2_common/pico_printf/LICENSE",
        "TinyUSB-LICENSE": sdk / "lib/tinyusb/LICENSE",
    }
    for filename, license_file in license_files.items():
        shutil.copy2(license_file, licenses / filename)
    third_party_sources = out / "third-party-sources"
    third_party_sources.mkdir()
    archived_sources(sdk, third_party_sources / "pico-sdk-src.tar.gz", "src", "LICENSE.TXT")
    archived_sources(sdk / "lib/tinyusb", third_party_sources / "tinyusb-src.tar.gz",
                     "src", "LICENSE")
    archived_sources(kernel, third_party_sources / "freertos-kernel-src.tar.gz",
                     "include", "tasks.c", "queue.c", "list.c", "timers.c", "event_groups.c",
                     "croutine.c", "stream_buffer.c", "portable/MemMang/heap_4.c", "LICENSE.md")
    arm_root = Path(prefix).parent.parent
    # Keep all file-level port copyright notices with the linked binary.
    # Source directories are small and complete; no host tools are shipped.
    port_root = (community / "GCC/RP2350_ARM_NTZ" if profile == "community"
                 else kernel / "portable/GCC/ARM_CM33_NTZ")
    shutil.copytree(port_root, licenses / "port-source")
    for lib in ("gcc-14.2.1", "newlib-4.4.0"):
        shutil.copytree(arm_root / "distro-info/licenses" / lib, licenses / lib)
    source_commit, source_tree_dirty = source_git_identity()
    manifest = {
        "schema": 1,
        "mode": "physical hardware build candidate",
        "physical_execution_verified": False,
        "physical_measurements": [],
        "board": "pico2",
        "platform": "rp2350-arm-s",
        "cpu": "Arm Cortex-M33",
        "requested_kernel_cores": 1,
        "port_profile": profile,
        "initial_reading_compile_only": reading,
        "source_commit": source_commit,
        "source_tree_dirty": source_tree_dirty,
        "pins": json.loads((src / "pins.json").read_text()),
        "compiler_version": command(prefix + "gcc", "--version").splitlines()[0],
        "cmake_version": command("cmake", "--version").splitlines()[0],
        "ninja_version": command("ninja", "--version").strip(),
        "elf_load_bytes_matched_to_uf2": verified_load_bytes,
        "picotool_version": command(picotool, "version").strip(),
        "size_bytes": {"text": text, "data": data, "bss": bss},
        "checks": ["ELF32 ARMv8-M Thumb", "actual kernel/heap/port link", "compiled reading constant",
                   "RP2350 Arm Secure Pico 2 UF2 metadata and LED pin", "single-core symbols",
                   "every file-backed ELF PT_LOAD byte matches UF2 payload",
                   "source, recipes and notices bundled"],
        "files": {str(p.relative_to(out)): {"sha256": digest(p), "bytes": p.stat().st_size}
                  for p in sorted(out.rglob("*")) if p.is_file()},
    }
    if profile == "generic":
        manifest["checks"].append("direct SVC, PendSV and SysTick vector entries")
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    with (out / "SHA256SUMS").open("w") as checksum:
        for p in sorted(out.rglob("*")):
            if p.is_file() and p.name != "SHA256SUMS":
                checksum.write(f"{digest(p)}  {p.relative_to(out)}\n")
    print(sizes, board_info)
    print(f"PASS: {profile} Cortex-M33 ELF/map/UF2, compiled initial reading {reading}; board UNVERIFIED")


if __name__ == "__main__":
    main()
