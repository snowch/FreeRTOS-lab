#!/usr/bin/env python3
"""Independent, non-flashing RP2350 RISC-V ELF/UF2 qualification checks.

Do not use the browser converter as its own verifier. Inspect the ELF and
UF2 formats separately, then compare the complete UF2 with pinned picotool's
conversion of that exact ELF. This proves packaging, not physical execution.
"""
import argparse
import hashlib
import json
from pathlib import Path
from verify_rv32_port_repair import check_actual_port_repair
from verify_memory_profile import verify_memory_profile
from verify_console_gate import verify_console_gate
import re
import struct
import subprocess
import tempfile

FLASH_START, FLASH_END = 0x10000000, 0x10400000  # Pico 2 onboard 4 MiB flash
RAM_START, RAM_END = 0x20000000, 0x20082000      # RP2350 SRAM
FAMILY_RISCV, FAMILY_ABSOLUTE = 0xE48BFF5A, 0xE48BFF57
PAGE_BYTES, BLOCK_BYTES = 256, 512
KERNEL_SYMBOLS = {
    "xTaskCreate", "vTaskStartScheduler", "xPortStartScheduler",
    "xPortStartFirstTask", "pxPortInitialiseStack", "vTaskSwitchContext",
    "pxCurrentTCB", "freertos_risc_v_trap_handler",
    "freertos_risc_v_mtimer_interrupt_handler", "vPortSetupTimerInterrupt",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def command(*args):
    return subprocess.run([str(arg) for arg in args], check=True, capture_output=True, text=True).stdout


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect_elf(data):
    """Validate complete load ranges and return file-backed physical segments."""
    require(len(data) >= 52 and data[:7] == b"\x7fELF\x01\x01\x01", "wrong ELF identity")
    (file_type, arch, version, entry, headers, _, flags, header_size,
     phsize, count, *_) = struct.unpack_from("<HHIIIIIHHHHHH", data, 16)
    require((file_type, arch, version, header_size, phsize) == (2, 243, 1, 52, 32),
            "not an ELF32 RISC-V executable")
    require(flags == 1, "expected RVC and soft-float standard ABI")
    require(count >= 1 and 52 <= headers and headers + count * 32 <= len(data),
            "invalid program header table")
    backed, virtual_ranges, executable_ranges, load_info = [], [], [], []
    for index in range(count):
        kind, offset, virtual, physical, size, memory, permissions, _ = struct.unpack_from(
            "<8I", data, headers + index * 32)
        if kind != 1:  # PT_LOAD only
            continue
        require(size <= memory and offset + size <= len(data), "malformed PT_LOAD")
        if not memory:
            continue
        require((FLASH_START <= virtual < virtual + memory <= FLASH_END) or
                (RAM_START <= virtual < virtual + memory <= RAM_END),
                "PT_LOAD virtual range outside XIP/SRAM")
        virtual_ranges.append((virtual, virtual + memory))
        load_info.append({"virtual": hex(virtual), "physical": hex(physical),
                          "bytes": size, "memory_bytes": memory, "permissions": permissions})
        if size:
            # Initialized variables in RAM also have physical flash addresses.
            require(FLASH_START <= physical < physical + size <= FLASH_END,
                    "file-backed PT_LOAD physical range outside flash")
            backed.append((physical, physical + size, data[offset:offset + size]))
            if permissions & 1 and virtual == physical:
                executable_ranges.append((virtual, virtual + size))
    require(backed and executable_ranges and any(a <= entry < b for a, b in executable_ranges),
            "entry outside flash executable code")
    require(min(a for a, _, _ in backed) == FLASH_START,
            "first flash segment does not start at XIP base")
    for ranges in (sorted(virtual_ranges), sorted((a, b) for a, b, _ in backed)):
        require(all(left[1] <= right[0] for left, right in zip(ranges, ranges[1:])),
                "overlapping load segments")
    return entry, backed, executable_ranges, load_info


def inspect_uf2(data, backed):
    """Compare every file-backed ELF byte and all UF2 fields independently."""
    require(len(data) >= 2 * BLOCK_BYTES and len(data) % BLOCK_BYTES == 0, "bad UF2 size")
    pages = {}
    normal_count = len(data) // BLOCK_BYTES - 1
    for index in range(normal_count + 1):
        raw = data[index * BLOCK_BYTES:(index + 1) * BLOCK_BYTES]
        magic1, magic2, flags, address, size, seq, count, family = struct.unpack_from("<8I", raw)
        require((magic1, magic2, struct.unpack_from("<I", raw, 508)[0]) ==
                (0x0A324655, 0x9E5D5157, 0x0AB16F30), "UF2 block magic")
        if index == 0:
            # RP2350-E10 absolute block and ignore-block tag are metadata,
            # not a load page of the RISC-V image.
            require((flags, address, size, seq, count, family) ==
                    (0xA000, 0x10FFFF00, 256, 0, 2, FAMILY_ABSOLUTE), "E10 absolute block metadata")
            require(raw[32:288] == b"\xEF" * 256 and
                    struct.unpack_from("<I", raw, 288)[0] == 0x9957E304 and
                    raw[292:508] == b"\0" * 216, "E10 ignore extension/zero padding")
            continue
        require((flags, size, seq, count, family) ==
                (0x2000, PAGE_BYTES, index - 1, normal_count, FAMILY_RISCV),
                "normal RISC-V family/sequence metadata")
        require(FLASH_START <= address < address + PAGE_BYTES <= FLASH_END and
                address % PAGE_BYTES == 0 and address not in pages, "normal UF2 page address")
        require(raw[288:508] == b"\0" * 220, "nonzero unused UF2 bytes")
        pages[address] = raw[32:288]
    require(list(pages) == sorted(pages), "UF2 pages out of address order")
    represented = {}
    for start, _, payload in backed:
        for offset, value in enumerate(payload):
            position = start + offset
            base = position & ~(PAGE_BYTES - 1)
            require(base in pages and pages[base][position & (PAGE_BYTES - 1)] == value,
                    f"ELF/UF2 mismatch at {position:#x}")
            represented[position] = value
    require(all(value == represented.get(address + offset, 0)
                for address, page in pages.items() for offset, value in enumerate(page)),
            "nonzero padding or unexpected data in UF2")
    return len(represented), len(pages)


def negative_probes(elf, uf2, backed):
    """Prove the validator detects representative corruptions in memory only."""
    def rejected(function, data, message):
        try:
            function(data)
        except ValueError as error:
            require(message in str(error), f"wrong rejection reason: {error}; expected {message}")
        else:
            raise RuntimeError(f"validator accepted corrupted data: {message}")

    def changed(data, offset, word):
        result = bytearray(data)
        struct.pack_into("<I", result, offset, word)
        return bytes(result)

    rejected(inspect_elf, changed(elf, 16, 40 << 16 | 2), "not an ELF32 RISC-V")
    rejected(inspect_elf, changed(elf, 24, 0x80000000), "entry outside flash")
    headers = struct.unpack_from("<I", elf, 28)[0]
    count = struct.unpack_from("<H", elf, 44)[0]
    first_flash_header = next(headers + index * 32 for index in range(count)
                              if struct.unpack_from("<I", elf, headers + index * 32)[0] == 1 and
                                 struct.unpack_from("<I", elf, headers + index * 32 + 16)[0] > 0)
    rejected(inspect_elf, changed(elf, first_flash_header + 12, 0x80000000),
             "file-backed PT_LOAD physical range outside flash")
    rejected(inspect_elf, changed(elf, first_flash_header + 16, 0xFFFFFFFF), "malformed PT_LOAD")
    check = lambda value: inspect_uf2(value, backed)
    rejected(check, changed(uf2, 288, 0), "E10 ignore extension")
    rejected(check, changed(uf2, BLOCK_BYTES + 28, 0xE48BFF59), "RISC-V family")
    rejected(check, changed(uf2, BLOCK_BYTES + 12, 0x80000000), "page address")
    # First flash segment begins at 0x10000000; modify its first actual byte.
    corrupted = bytearray(uf2)
    corrupted[BLOCK_BYTES + 32] ^= 1
    rejected(check, bytes(corrupted), "ELF/UF2 mismatch")


def verify(elf, uf2, profile, prefix, picotool, source=None, expected_source_hash=None):
    elf_bytes, uf2_bytes = elf.read_bytes(), uf2.read_bytes()
    entry, backed, executable_ranges, load_info = inspect_elf(elf_bytes)
    matched, pages = inspect_uf2(uf2_bytes, backed)
    negative_probes(elf_bytes, uf2_bytes, backed)
    tool_version = command(picotool, "version").strip()
    require("picotool v2.3.1 " in tool_version, "wrong pinned picotool version")
    with tempfile.TemporaryDirectory() as path:
        converted = Path(path) / "independent-picotool.uf2"
        command(picotool, "uf2", "convert", elf, converted,
                "--family", hex(FAMILY_RISCV), "--platform", "rp2350", "--abs-block")
        require(converted.read_bytes() == uf2_bytes,
                "provided UF2 differs from independent picotool byte stream")
    metadata = command(picotool, "info", "-a", uf2)
    normalized = " ".join(metadata.split())
    for fragment in ("family ID 'rp2350-riscv'", "target chip: RP2350", "image type: RISC-V",
                     "sdk version: 2.3.1", "pico_board: pico2", "block type: image def"):
        require(fragment in normalized, f"picotool lacks {fragment}")
    boot = re.search(r"entry point: EP (0x[0-9a-f]+), SP (0x[0-9a-f]+)", normalized)
    require(boot, "missing boot ROM image definition entry/stack")
    boot_entry, stack = (int(part, 16) for part in boot.groups())
    require(any(a <= boot_entry < b for a, b in executable_ranges),
            "boot EP outside executable flash")
    require(RAM_START < stack <= RAM_END and stack % 16 == 0, "boot SP outside/unaligned SRAM")
    # ELF entry may name the SDK entry veneer, not the boot ROM image EP.
    abi = command(prefix + "readelf", "-hA", "-l", elf)
    require('Tag_RISCV_arch: "rv32' in abi and "RVC, soft-float ABI" in abi and
            "Tag_RISCV_stack_align: 16-bytes" in abi, "RISC-V ISA/ABI attributes absent")
    nm = command(prefix + "nm", "-n", elf)
    symbols = {line.split()[-1] for line in nm.splitlines() if len(line.split()) == 3}
    required = {"lesson_main", "lab_event", "lab_trace", "lab_assert_line", "stdio_init_all"}
    if profile != "reference":
        require(required <= symbols, f"board/application symbols absent: {required - symbols}")
        description = ("FreeRTOS Lab actual single-core kernel lesson" if profile in ("actual", "actual-memory")
                       else "FreeRTOS Lab standalone C conceptual model")
        require("USB stdin / stdout" in normalized and description in normalized,
                "USB stdio/profile metadata absent")
        require(any(name.endswith("printf") or name.endswith("puts") for name in symbols),
                "real program text output symbol absent")
        require(not {"pxCurrentTCBs", "multicore_launch_core1", "multicore_launch_core1_raw"} & symbols,
                "unexpected SMP/core-launch symbol")
        if profile in ("actual", "actual-memory"):
            require(KERNEL_SYMBOLS | {"lab_trace_seal"} <= symbols,
                    f"actual kernel/port symbols absent: {KERNEL_SYMBOLS - symbols}")
        elif profile == "model":
            require(not KERNEL_SYMBOLS & symbols, f"model linked kernel symbols: {KERNEL_SYMBOLS & symbols}")
    port_repair = None
    if profile in ("actual", "actual-memory"):
        port_repair = check_actual_port_repair(elf, prefix, command)
    elif profile == "model":
        require(not {"lab_capture_initial_irq", "lab_initial_irq_state", "prvRuntimeInitializer"} & symbols,
                "standalone model unexpectedly linked actual-only startup repair")
    if profile != "reference":
        verify_memory_profile(elf, prefix, command, require, profile)
    console_gate = verify_console_gate(elf, prefix, command, "riscv") if profile != "reference" else None
    source_hash = digest(source.read_bytes()) if source is not None else None
    if expected_source_hash is not None:
        require(source_hash == expected_source_hash, "submitted source hash differs from build request")
    return {"profile": profile, "source_sha256": source_hash, "elf_sha256": digest(elf_bytes),
            "uf2_sha256": digest(uf2_bytes), "elf_entry": hex(entry), "boot_entry": hex(boot_entry),
            "boot_sp": hex(stack), "load_segments": load_info, "matched_elf_bytes": matched,
            "uf2_pages": pages, "picotool_version": tool_version, "exact_picotool_uf2": True,
            "negative_probes": True, "portRepair": port_repair, "consoleGate": console_gate,
            "physical_execution_verified": False,
            "physical_measurements": []}, metadata, abi


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("elf", type=Path)
    parser.add_argument("uf2", type=Path)
    parser.add_argument("profile", choices=("actual", "actual-memory", "model", "reference"))
    parser.add_argument("--picotool", required=True)
    parser.add_argument("--prefix", required=True, help="RISC-V tool executable path prefix")
    parser.add_argument("--source", type=Path, help="actual submitted learner C file")
    parser.add_argument("--expected-source-hash", help="receipt source SHA-256")
    args = parser.parse_args()
    report, metadata, abi = verify(args.elf, args.uf2, args.profile, args.prefix,
                                   args.picotool, args.source, args.expected_source_hash)
    print(json.dumps(report, indent=2))
    print(metadata, abi)
    print("PASS: independently verified ELF/UF2 payload, exact picotool conversion and corruption probes.")
    print("Physical execution: NOT TESTED")


if __name__ == "__main__":
    main()
