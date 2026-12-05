#!/usr/bin/env python3
"""Inspect exact linked Pico 2 console startup flow (native and browser ELF).

These are machine-code checks of the fixed startup policy, not simulated
attachment or evidence of USB/board execution. The same check applies to
actual FreeRTOS and kernel-free model, before the learner entry is called.
"""
from collections import Counter
from pathlib import Path
import re
import struct
import tempfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def instructions(data):
    rows = []
    for line in data.splitlines():
        match = re.match(r"^\s*([0-9a-f]+):\s+(?:[0-9a-f]{4,8}\s+)+(\S+)\s*(.*?)\s*$", line)
        if match:
            address, op, operands = match.groups()
            rows.append((int(address, 16), op, operands))
    require(rows, "missing console startup disassembly")
    return rows


def target_symbol(row):
    match = re.search(r"<([A-Za-z_][\w.]*)>", row[2])
    return match[1] if match else None


def check_gate(main, connected, cdc, architecture):
    rows = instructions(main)
    connected_rows = instructions(connected)
    cdc_rows = instructions(cdc)
    arg = "r0" if architecture == "arm" else "a0"
    call_ops = {"bl", "blx"} if architecture == "arm" else {"jal", "jalr", "call"}
    calls = [(i, target_symbol(row)) for i, row in enumerate(rows) if row[1] in call_ops]
    require(Counter(name for _, name in calls) ==
            Counter({"stdio_init_all": 1, "stdio_usb_connected": 2, "busy_wait_ms": 2,
                     "lesson_main": 1, "stdio_flush": 1}),
            "console startup has unexpected calls or old timeout fallback")
    init = next(i for i, n in calls if n == "stdio_init_all")
    lesson = next(i for i, n in calls if n == "lesson_main")
    checks = [i for i, n in calls if n == "stdio_usb_connected"]
    require(init < checks[0] < checks[1] < lesson,
            "USB attachment checks do not precede the learner entry")
    # Native SDK stdio connection predicate must target CDC interface zero
    # (DTR-sensitive), not merely device enumeration/tud_ready.
    require(any(target_symbol(row) == "tud_cdc_n_connected" for row in connected_rows),
            "stdio connection check does not test CDC DTR")
    require(not any(target_symbol(row) in {"tud_ready", "tud_mounted"} for row in connected_rows),
            "stdio connection wrongly bypasses CDC DTR")
    require(any(row[1] in {"movs", "li"} and
                re.fullmatch(arg + r",\s*#?0(?:\s.*)?", row[2]) for row in connected_rows),
            "stdio connection check does not select CDC interface zero")
    require({"tud_mounted", "tud_suspended"} <=
            {target_symbol(row) for row in cdc_rows if row[1] in call_ops},
            "CDC predicate does not include ready-device checks")
    require(any(row[1] in {"and.w", "andi"} and
                re.fullmatch(arg + r",\s*" + arg + r",\s*#?1(?:\s.*)?", row[2]) for row in cdc_rows),
            "CDC predicate does not check the DTR bit")
    index_by_address = {row[0]: i for i, row in enumerate(rows)}

    def target(row):
        match = re.search(r"([0-9a-f]+)\s+<main(?:\+0x[0-9a-f]+)?>", row[2])
        require(match and int(match[1], 16) in index_by_address, "invalid console startup branch")
        return index_by_address[int(match[1], 16)]

    # Execute only the small straight-line/branch portion of this pinned
    # compiler's disassembly between genuine machine call boundaries. A
    # USB predicate result is chosen for each control-flow path rather than
    # pretending we ran a device. Unknown operations fail closed.
    def path(start, registers=None):
        values = dict(registers or {})
        seen = set()
        cursor = start
        zero = None
        branches = []
        while True:
            require(cursor < len(rows) and cursor not in seen and len(seen) < 30,
                    "console gate escaped/looped between expected calls")
            seen.add(cursor)
            row = rows[cursor]
            address, op, operands = row
            if op in call_ops:
                return cursor, target_symbol(row), values.get(arg), branches
            code = operands.split("@", 1)[0].split(" # ", 1)[0].strip()
            fields = [part.strip() for part in code.split(",")]
            if op in {"li", "movs", "mov"} and len(fields) == 2 and re.fullmatch(r"#?\d+", fields[1]):
                values[fields[0]] = int(fields[1].lstrip("#"))
            elif op in {"mv", "mov"} and len(fields) == 2:
                values[fields[0]] = values.get(fields[1])
            elif op == "cmp" and len(fields) == 2 and fields[1] == "#0":
                require(values.get(fields[0]) is not None, "console gate compares unknown predicate")
                zero = values[fields[0]] == 0
            elif op in {"cbz", "cbnz", "beqz", "bnez"}:
                require(values.get(fields[0]) is not None, "console gate branches on unknown predicate")
                is_zero = values[fields[0]] == 0
                branches.append(address)
                if is_zero == (op in {"cbz", "beqz"}):
                    cursor = target(row)
                    continue
            elif op in {"beq.n", "bne.n", "beq.w", "bne.w"}:
                require(zero is not None, "console gate branches on unverified comparison")
                branches.append(address)
                if zero == op.startswith("beq"):
                    cursor = target(row)
                    continue
            elif op in {"j", "b.n", "b.w"}:
                cursor = target(row)
                continue
            elif op == "auipc" and fields[0] == "ra":
                # Optional AUIPC + JALR veneer at a non-relaxed browser link.
                # Never treat an arbitrary instruction as a call.
                require(rows[cursor + 1][1] == "jalr", "unexpected call veneer in console gate")
            else:
                raise ValueError(f"unexpected console startup instruction {op} {operands}")
            cursor += 1

    first = path(init + 1)
    require(first[:2] == (checks[0], "stdio_usb_connected"), "console gate bypasses first DTR check")
    disconnected = path(checks[0] + 1, {arg: 0})
    require(disconnected[1:3] == ("busy_wait_ms", 20), "disconnected board did not wait raw 20 ms")
    require(path(disconnected[0] + 1)[:2] == (checks[0], "stdio_usb_connected"),
            "disconnected board did not retry attachment")
    attached = path(checks[0] + 1, {arg: 1})
    require(attached[1:3] == ("busy_wait_ms", 50), "attached board did not give raw 50 ms settling grace")
    require(path(attached[0] + 1)[:2] == (checks[1], "stdio_usb_connected"),
            "board did not recheck DTR after settling")
    detached_again = path(checks[1] + 1, {arg: 0})
    require(detached_again[:2] == (checks[0], "stdio_usb_connected"),
            "board can start without DTR after the settling recheck")
    still_attached = path(checks[1] + 1, {arg: 1})
    require(still_attached[:2] == (lesson, "lesson_main"),
            "attached board cannot start learner entry after recheck")
    require(len(still_attached[3]) == 1 and still_attached[3] == detached_again[3],
            "final gate is not one verified DTR-dependent decision")
    # The existing actual RISC-V verifier separately proves both IRQ
    # restoration paths reach SDK stdio initialization. All other builds'
    # straight-line prologue must not bypass initialization.
    if architecture == "arm" or not any(row[1] in {"csrsi", "csrci"} for row in rows[:init]):
        require(not any(row[1] in {"j", "b.n", "b.w", "cbz", "cbnz", "beqz", "bnez",
                                  "beq.n", "bne.n", "beq.w", "bne.w"} for row in rows[:init]),
                "console gate can bypass SDK initialization")
    return still_attached[3][0]


def file_offset(elf, address, size):
    """ELF32 file-backed virtual address, not physical UF2 load address."""
    headers = struct.unpack_from("<I", elf, 28)[0]
    count = struct.unpack_from("<H", elf, 44)[0]
    offsets = []
    for i in range(count):
        kind, offset, virtual, _, backed, *_ = struct.unpack_from("<8I", elf, headers + i * 32)
        if kind == 1 and virtual <= address <= address + size <= virtual + backed:
            offsets.append(offset + address - virtual)
    require(len(offsets) == 1 and offsets[0] + size <= len(elf),
            "invalid console gate file-backed instruction")
    return offsets[0]


def verify_console_gate(path, prefix, command, architecture):
    def dis(name, target=path):
        return command(prefix + "objdump", "-d", "--disassemble=" + name, target)
    address = check_gate(dis("main"), dis("stdio_usb_connected"), dis("tud_cdc_n_connected"), architecture)
    # Independent regression: flip the actual final branch in the ELF
    # so a detached terminal proceeds after the grace period. The same
    # verifier must reject the mutated executable even though symbol
    # names, source, link identity and all other bytes remain the same.
    mutated = bytearray(path.read_bytes())
    offset = file_offset(mutated, address, 2)
    word = struct.unpack_from("<H", mutated, offset)[0]
    if architecture == "arm":
        require(word & 0xfe00 == 0xd000, "expected pinned Thumb BEQ/BNE recheck branch")
        struct.pack_into("<H", mutated, offset, word ^ 0x100)
    elif word & 3 != 3:
        require(word >> 13 in {0b110, 0b111}, "expected RV32C condition at recheck")
        struct.pack_into("<H", mutated, offset, word ^ (1 << 13))
    else:
        word = struct.unpack_from("<I", mutated, offset)[0]
        require(word & 0x7f == 0x63 and (word >> 12) & 7 in {0, 1},
                "expected RV32 branch at recheck")
        struct.pack_into("<I", mutated, offset, word ^ (1 << 12))
    with tempfile.TemporaryDirectory() as directory:
        bad = Path(directory) / "detached-start.elf"
        bad.write_bytes(mutated)
        try:
            check_gate(dis("main", bad), dis("stdio_usb_connected", bad),
                       dis("tud_cdc_n_connected", bad), architecture)
        except ValueError as error:
            require("without DTR" in str(error), f"wrong console gate corruption rejection: {error}")
        else:
            raise ValueError("console gate verifier accepted detached-start bypass")
    return {"policy": "wait-for-usb-cdc-dtr", "dtr_required": True, "timeout_bypass": False,
            "poll_ms": 20, "settle_ms": 50, "rechecked_before_lesson": True, "negative_probe": True}
