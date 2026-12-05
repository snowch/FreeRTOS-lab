"""Independent linked-binary identity checks for optional fixed memory profile."""
from pathlib import Path
import re
import struct
import tempfile
from verify_console_gate import file_offset

MEMORY_ONLY_SYMBOLS = {
    'vApplicationMallocFailedHook', 'xQueueGenericCreateStatic',
    'uxTaskGetStackHighWaterMark', 'vApplicationGetIdleTaskMemory',
    'vApplicationGetTimerTaskMemory', 'xEventGroupCreateStatic',
}
STORAGE_NAMES = ('uxIdleTaskStack', 'xIdleTaskTCB', 'uxTimerTaskStack',
                 'xTimerTaskTCB', 'xStaticEventGroup')



def malloc_hook_call(elf: Path, prefix, command, require, expected):
    """Check an actual call instruction in linked heap_4, not just a symbol.

    The pinned GCC/native and browser-link profiles retain pvPortMalloc;
    its returning failure callback must be the learner's linked hook.
    An old actual profile must not contain the call.
    """
    dis = command(prefix + 'objdump', '-d', '--disassemble=pvPortMalloc', elf)
    calls = []
    for line in dis.splitlines():
        match = re.match(r'^\s*([0-9a-f]+):\s+((?:[0-9a-f]{4,8}\s+)+)(\S+)\s+(.*?)\s*$', line)
        if match:
            address, encoded, opcode, operands = match.groups()
            if opcode in {'bl', 'blx', 'jal', 'jalr', 'call'} and '<vApplicationMallocFailedHook>' in operands:
                calls.append((int(address, 16), sum(len(word) // 2 for word in encoded.split())))
    require(len(calls) == (1 if expected else 0),
            'Memory profile pvPortMalloc must call the actual learner malloc-failed hook'
            if expected else 'Non-memory pvPortMalloc must not call the malloc-failed hook')
    return calls[0] if expected else None


def negative_malloc_hook_probe(elf: Path, prefix, command, require, call):
    # Remove only the actual call machine instruction (preserving its
    # width, final ELF symbol table and every other byte). A verifier that
    # merely accepts the linked hook name would miss this regression.
    address, size = call
    bad = bytearray(elf.read_bytes())
    architecture = struct.unpack_from('<H', bad, 18)[0]
    offset = file_offset(bad, address, size)
    if architecture == 40:
        require(size == 4, 'Expected 32-bit Thumb call to malloc hook')
        bad[offset:offset + size] = struct.pack('<HH', 0xbf00, 0xbf00)
    elif architecture == 243:
        require(size in (2, 4), 'Expected RISC-V compressed or 32-bit hook call')
        bad[offset:offset + size] = struct.pack('<H' if size == 2 else '<I', 1 if size == 2 else 0x13)
    else:
        require(False, 'Unexpected target architecture for malloc hook')
    with tempfile.TemporaryDirectory() as directory:
        altered = Path(directory) / 'removed-hook-call.elf'
        altered.write_bytes(bad)
        try:
            malloc_hook_call(altered, prefix, command, require, True)
        except (ValueError, RuntimeError) as failure:
            require('pvPortMalloc must call the actual learner' in str(failure),
                    'Wrong hook-call corruption rejection: ' + str(failure))
        else:
            require(False, 'Memory verifier accepted removed malloc-failure call')

def verify_memory_profile(elf: Path, prefix, command, require, profile):
    output = command(prefix + 'nm', '-S', elf)
    rows = [line.split() for line in output.splitlines()]
    defined = {(row[-2], row[-1]) for row in rows if len(row) in (3, 4)}
    names = {name for kind, name in defined if kind in 'Tt'}
    if profile != 'actual-memory':
        require(not names & MEMORY_ONLY_SYMBOLS,
                f'Non-memory kernel/profile linked memory-only APIs: {names & MEMORY_ONLY_SYMBOLS}')
        if profile == 'actual':
            malloc_hook_call(elf, prefix, command, require, False)
        return
    # Idle provider can be inlined by GCC; actual backing storage must
    # survive, and the timer provider (called from separate timers.c) is
    # a real linked function. Not all application API references survive
    # the linker's GC: static/dynamic queue variants are intentionally
    # constant-folded differently. All available APIs are checked in the
    # fixed learner-free relocatable before linking any lesson.
    required = {'vApplicationMallocFailedHook', 'vApplicationGetTimerTaskMemory',
                'xEventGroupCreateStatic'}
    require(required <= names, f'Memory profile final ELF missing symbols: {required-names}')
    hook_call = malloc_hook_call(elf, prefix, command, require, True)
    negative_malloc_hook_probe(elf, prefix, command, require, hook_call)
    for base in STORAGE_NAMES:
        matched = [name for kind, name in defined
                   if kind in 'bB' and (name == base or name.startswith(base + '.'))]
        require(len(matched) == 1, 'Missing/duplicate static backing storage: ' + base)
    constructor = command(prefix + 'objdump', '-d', '--disassemble=prvRuntimeInitializer', elf)
    require('<xEventGroupCreateStatic>' in constructor and '<xEventGroupCreate>' not in constructor,
            'SDK constructor lacks actual static event group call')
    for base in ('uxIdleTaskStack', 'uxTimerTaskStack'):
        words = [row for row in rows if len(row) == 4 and row[-2] in 'bB'
                 and (row[-1] == base or row[-1].startswith(base + '.'))]
        require(len(words) == 1 and int(words[0][1], 16) == 256 * 4,
                'Static idle/timer stack does not match selected board config')
