"""Independent linked-binary identity checks for optional fixed memory profile."""
from pathlib import Path
import re

MEMORY_ONLY_SYMBOLS = {
    'vApplicationMallocFailedHook', 'xQueueGenericCreateStatic',
    'uxTaskGetStackHighWaterMark', 'vApplicationGetIdleTaskMemory',
    'vApplicationGetTimerTaskMemory', 'xEventGroupCreateStatic',
}
STORAGE_NAMES = ('uxIdleTaskStack', 'xIdleTaskTCB', 'uxTimerTaskStack',
                 'xTimerTaskTCB', 'xStaticEventGroup')


def verify_memory_profile(elf: Path, prefix, command, require, profile):
    output = command(prefix + 'nm', '-S', elf)
    rows = [line.split() for line in output.splitlines()]
    defined = {(row[-2], row[-1]) for row in rows if len(row) in (3, 4)}
    names = {name for kind, name in defined if kind in 'Tt'}
    if profile != 'actual-memory':
        require(not names & MEMORY_ONLY_SYMBOLS,
                f'Non-memory kernel/profile linked memory-only APIs: {names & MEMORY_ONLY_SYMBOLS}')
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
