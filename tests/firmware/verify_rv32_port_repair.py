#!/usr/bin/env python3
"""Independent inspection of the final native/browser RP2350 ELF startup and tick handler.

Do not treat these static checks as proof of physical execution. ELF symbols,
pointer array bytes and disassembly independently demonstrate that the local
repair reached the final artifact (not just a source patch/manifest).
"""
import re
import struct
import tempfile
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def symbols_from_nm(nm):
    symbols = {}
    for line in nm.splitlines():
        fields = line.split()
        if len(fields) == 3 and re.fullmatch(r"[0-9a-fA-F]+", fields[0]):
            name = fields[2]
            # Required names must resolve to one address, not whichever
            # symbol with a colliding name happened to appear last.
            address = int(fields[0], 16)
            symbols.setdefault(name, set()).add(address)
    return symbols


def symbol(symbols, name):
    addresses = symbols.get(name, ())
    require(len(addresses) == 1, f"missing/ambiguous final ELF symbol {name}")
    return next(iter(addresses))


def file_offset(elf, address, size):
    """Map a file-backed *virtual* range (handler lives in a RAM PT_LOAD)."""
    headers = struct.unpack_from("<I", elf, 28)[0]
    count = struct.unpack_from("<H", elf, 44)[0]
    offsets = []
    for index in range(count):
        kind, offset, virtual, _, backed, *_ = struct.unpack_from(
            "<8I", elf, headers + index * 32)
        if kind == 1 and virtual <= address <= address + size <= virtual + backed:
            offsets.append(offset + address - virtual)
    require(len(offsets) == 1 and offsets[0] + size <= len(elf),
            f"missing/ambiguous file-backed range {address:#x}")
    return offsets[0]


def check_startup_arrays(elf, symbols):
    def array(start_name, end_name):
        start, end = symbol(symbols, start_name), symbol(symbols, end_name)
        require(start % 4 == 0 and 0 < end - start <= 4096 and (end - start) % 4 == 0,
                f"invalid final ELF constructor array {start_name}")
        offset = file_offset(elf, start, end - start)
        return start, tuple(struct.unpack_from(f"<{(end - start) // 4}I", elf, offset))

    pre_start, pre = array("__preinit_array_start", "__preinit_array_end")
    init_start, init = array("__init_array_start", "__init_array_end")
    require(pre_start + 4 * len(pre) <= init_start, "preinit must finish before C constructors")
    h3 = symbol(symbols, "runtime_init_per_core_h3_irq_registers")
    early = symbol(symbols, "lab_capture_initial_irq")
    port = symbol(symbols, "prvRuntimeInitializer")
    require(pre.count(h3) == 1, "SDK Hazard3 interrupt initializer missing or duplicated")
    require(early not in pre and init.count(early) == init.count(port) == 1
            and init.index(early) < init.index(port),
            "IRQ capture constructor must execute before community port constructor")
    # Return address of capture entry for independent mutation test.
    return init_start + 4 * init.index(early)


def instructions(disassembly):
    result = []
    for line in disassembly.splitlines():
        row = re.match(r"^\s*([0-9a-f]+):\s+(?:[0-9a-f]{4,8}\s+)+(\S+)\s*(.*?)\s*$", line)
        if row:
            address, opcode, operands = row.groups()
            result.append((int(address, 16), opcode, operands))
    require(result, "empty final ELF disassembly")
    return result


def instruction_text(instruction):
    return instruction[1] + " " + instruction[2].split("#", 1)[0].strip()


def locate_call(rows, name, start=0):
    indexes = [i for i in range(start, len(rows))
               if rows[i][1] in {"jal", "jalr", "call"}
               and f"<{name}>" in rows[i][2]]
    require(len(indexes) == 1, f"missing/ambiguous final ELF call to {name}")
    return indexes[0]


def check_tick_handler(disassembly):
    rows = instructions(disassembly)
    enter = locate_call(rows, "callTaskEnterCriticalFromISR")
    increment = locate_call(rows, "xTaskIncrementTick", enter + 1)
    leave = locate_call(rows, "callTaskExitCriticalFromISR", increment + 1)
    choose = locate_call(rows, "vTaskSwitchContext", leave + 1)
    # Pinned assembly has no other operation between the two calls except
    # the audited register movements and the call's optional AUIPC veneer.
    require(instruction_text(rows[enter + 1]) == "mv s1,a0",
            "tick handler did not preserve critical-section token")
    between = [instruction_text(r) for r in rows[increment + 1:leave]]
    if between and between[-1].startswith("auipc ra,"):
        between.pop()
    require(between == ["mv t0,a0", "mv a0,s1", "mv s1,t0"],
            "tick handler did not preserve xTaskIncrementTick result across critical exit")
    branch = rows[leave + 1]
    require(leave + 1 < choose and branch[1] == "beqz"
            and branch[2].startswith("s1,")
            and "<exit_without_context_switch>" in branch[2],
            "tick handler branches on clobbered result instead of saved tick decision")
    return branch[0]


def check_irq_startup_disassembly(capture, main):
    early, entry = instructions(capture), instructions(main)

    def register_operand(row):
        return row[2].split(",", 1)[0]

    def check_restore(rows, function, source_index, source_reg, terminal_index=None):
        # Pinned compiler tests the MIE bit of the actual captured value.
        # Identify that exact data dependency, then follow each possible
        # outcome rather than trusting text order or presence of CSR ops.
        masks = [(i, row) for i, row in enumerate(rows[source_index + 1:], source_index + 1)
                 if ((row[1] == "andi" and re.fullmatch(r"\w+," + source_reg + r",8", row[2]))
                     or (row[1] == "bexti" and re.fullmatch(r"\w+," + source_reg + r",(?:0x)?3", row[2])))]
        require(masks, f"{function} does not test saved MIE bit")
        index, mask = masks[0]
        reg = register_operand(mask)
        branch = rows[index + 1]
        require(branch[1] in {"beqz", "bnez"} and register_operand(branch) == reg,
                f"{function} must branch on the masked captured MIE bit")
        # All prior instructions are straight-line startup; no hidden call
        # or branch may bypass capture/load and the MIE selection.
        require(not any(row[1] in {"ret", "jr", "jal", "jalr", "call", "j", "beqz", "bnez",
                                   "beq", "bne"} for row in rows[:index + 1]),
                f"{function} bypasses captured MIE selection")
        by_addr = {row[0]: i for i, row in enumerate(rows)}

        def branch_target(row):
            target = re.search(r"([0-9a-f]+)\s+<" + function + r"(?:\+0x[0-9a-f]+)?>", row[2])
            require(target and int(target[1], 16) in by_addr, f"{function} has invalid restore branch target")
            return by_addr[int(target[1], 16)]

        for enabled in (False, True):
            take = (branch[1] == "bnez") == enabled
            cursor = branch_target(branch) if take else index + 2
            restored = []
            traversed = set()
            while True:
                require(cursor < len(rows) and cursor not in traversed and len(traversed) < 20,
                        f"{function} did not terminate restore path")
                traversed.add(cursor)
                row = rows[cursor]
                op, operands = row[1], row[2]
                if (terminal_index is not None and cursor == terminal_index) or (terminal_index is None and op == "ret"):
                    break
                if op in {"csrsi", "csrci"}:
                    require(operands == "mstatus,8", f"{function} changed unexpected CSR fields")
                    restored.append(op)
                else:
                    require(op not in {"ret", "jr", "jal", "jalr", "call", "beqz", "bnez", "beq", "bne"},
                            f"{function} has unexpected control flow before interrupt restoration")
                cursor = branch_target(row) if op == "j" else cursor + 1
            require(restored == ["csrsi" if enabled else "csrci"],
                    f"{function} does not restore exact captured MIE bit")
        return branch[0]

    save = [(i, row) for i, row in enumerate(early)
            if row[1] == "csrrci" and re.fullmatch(r"\w+,mstatus,8", row[2])]
    require(len(save) == 1, "startup constructor did not capture actual IRQ state")
    save_index, saved = save[0]
    reg = register_operand(saved)
    stores = [(i, row) for i, row in enumerate(early)
              if row[1] == "sw" and register_operand(row) == reg
              and "<lab_initial_irq_state>" in row[2]]
    require(len(stores) == 1 and save_index < stores[0][0],
            "startup constructor did not persist actual captured IRQ state")
    check_restore(early, "lab_capture_initial_irq", save_index, reg)
    usb = locate_call(entry, "stdio_init_all")
    loads = [(i, row) for i, row in enumerate(entry[:usb])
             if row[1] == "lw" and "<lab_initial_irq_state>" in row[2]]
    require(len(loads) == 1, "main did not load exact captured IRQ state before USB initialization")
    return check_restore(entry, "main", loads[0][0], register_operand(loads[0][1]), usb)


def check_actual_port_repair(elf_path, prefix, command, *, negatives=True):
    elf = elf_path.read_bytes()
    symbols = symbols_from_nm(command(prefix + "nm", "-n", elf_path))
    capture_address = check_startup_arrays(elf, symbols)
    def dis(name, path=elf_path):
        return command(prefix + "objdump", "-d", "--disassemble=" + name, path)
    irq_branch_address = check_irq_startup_disassembly(dis("lab_capture_initial_irq"), dis("main"))
    branch_address = check_tick_handler(dis("freertos_risc_v_mtimer_interrupt_handler"))
    if negatives:
        # Exact prior bug: replace s1 (x9) with a0 (x10) in the final
        # branch, preserving branch target, code size and all other bytes.
        branch_offset = file_offset(elf, branch_address, 2)
        mutated = bytearray(elf)
        word = struct.unpack_from("<H", mutated, branch_offset)[0]
        if word & 3 != 3:
            require(word >> 13 == 0b110 and (word >> 7) & 7 == 1,
                    "expected RV32C BEQZ on s1")
            struct.pack_into("<H", mutated, branch_offset, (word & ~(7 << 7)) | (2 << 7))
        else:
            word = struct.unpack_from("<I", mutated, branch_offset)[0]
            require((word & 0x7f) == 0x63 and (word >> 15) & 31 == 9,
                    "expected RV32 BEQ on s1")
            struct.pack_into("<I", mutated, branch_offset, (word & ~(31 << 15)) | (10 << 15))
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "regressed.elf"
            path.write_bytes(mutated)
            try:
                check_tick_handler(dis("freertos_risc_v_mtimer_interrupt_handler", path))
            except ValueError as error:
                require("branches on clobbered" in str(error), f"wrong tick corruption rejection: {error}")
            else:
                raise ValueError("tick verifier accepted prior clobbered-register branch")
        # Flip main's captured-bit conditional branch. This produces
        # a real executable which restores the opposite MIE state.
        irq_offset = file_offset(elf, irq_branch_address, 2)
        mutated = bytearray(elf)
        word = struct.unpack_from("<H", mutated, irq_offset)[0]
        if word & 3 != 3:
            require(word >> 13 in {0b110, 0b111}, "expected RV32C conditional branch")
            struct.pack_into("<H", mutated, irq_offset, word ^ (1 << 13))
        else:
            word = struct.unpack_from("<I", mutated, irq_offset)[0]
            require(word & 0x7f == 0x63 and (word >> 12) & 7 in {0, 1},
                    "expected RV32 BEQ/BNE")
            struct.pack_into("<I", mutated, irq_offset, word ^ (1 << 12))
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "wrong-irq.elf"
            path.write_bytes(mutated)
            try:
                check_irq_startup_disassembly(dis("lab_capture_initial_irq", path), dis("main", path))
            except ValueError as error:
                require("restore exact captured" in str(error), f"wrong IRQ branch rejection: {error}")
            else:
                raise ValueError("startup verifier accepted reversed saved interrupt-state restore")

        # Independently change the capture array entry to the port
        # constructor address (no source/manifest changes).
        mutated = bytearray(elf)
        struct.pack_into("<I", mutated, file_offset(elf, capture_address, 4),
                         symbol(symbols, "prvRuntimeInitializer"))
        try:
            check_startup_arrays(mutated, symbols)
        except ValueError as error:
            require("before community port" in str(error), f"wrong ctor corruption rejection: {error}")
        else:
            raise ValueError("startup verifier accepted missing early IRQ constructor")
    return {"startup_array_order": True, "irq_save_restore_before_usb": True,
            "tick_switch_decision_preserved": True, "negative_probes": negatives}
