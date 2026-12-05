#!/usr/bin/env python3
"""Extract an SDK-linked, learner-free Pico 2 RISC-V relocatable and headers.

The full SDK/port compilation is native only. This preparation mirrors the
sister RISC-V Assembly Lab's documented partial-link approach; the actual
learner C object is deliberately excluded from the fixed assets.
"""
from pathlib import Path
import hashlib
import json
import re
import shlex
import subprocess
import sys

root, cache, build, out, source = map(Path, sys.argv[1:6])
sys.dont_write_bytecode = True
from board_profiles import TOKENS, MEMORY, MODEL, MEMORY_CAPABILITIES, verify_rv32_profile, verify_prior_assets
profile, ninja = sys.argv[6:8]
if profile not in TOKENS:
    raise ValueError('Unknown board profile')
out.mkdir(parents=True, exist_ok=True)


def run(args, **kwargs):
    return subprocess.run(args, cwd=build, check=True, capture_output=True, text=True, **kwargs).stdout


# Recover the actual SDK CMake/Ninja link command, not a manually maintained
# list of SDK objects that could accidentally omit startup or metadata.
command = shlex.split(run([ninja, '-t', 'commands', 'pico2_lesson.elf']).splitlines()[-1])
if command[:2] != [':', '&&']:
    raise ValueError('Unrecognized Pico SDK Ninja link command')
driver, *options = command[2:command.index('&&', 2)]
if not driver.endswith('/riscv32-pico-elf-g++'):
    raise ValueError('Expected pinned RISC-V toolchain')
trace = subprocess.run([driver, '-###', *options], cwd=build,
                       check=True, capture_output=True, text=True).stderr
link = shlex.split(next(line for line in trace.splitlines() if '/collect2 ' in line))
if '-melf32lriscv' not in link:
    raise ValueError('Expected RP2350 RV32 link')
objects = [x for x in link if x.endswith('.o')]
excluded = [x for x in objects if x.endswith(str(source) + '.o')]
if len(excluded) != 1:
    raise ValueError('Expected exactly one separately compiled learner object')
objects = [x for x in objects if x not in excluded]
wrappers = [x for x in link if x.startswith('--wrap=')]
expected_wrappers = ('__ctzdi2', 'malloc', 'calloc', 'realloc', 'free', 'sprintf',
                     'snprintf', 'vsnprintf', 'printf', 'vprintf', 'puts', 'putchar', 'getchar')
wrap_symbols = [x.removeprefix('--wrap=') for x in wrappers]
if tuple(wrap_symbols) != expected_wrappers:
    raise ValueError('SDK wrapper set changed')
search = [build / x[2:] for x in link if x.startswith('-L')]
libraries = link[link.index('-lstdc++'):link.index('-T')]
ld = run([driver, '-print-prog-name=ld']).strip()
subprocess.run([ld, '-melf32lriscv', '-r', '--strip-debug',
                *[f'-L{s}' for s in search], *wrappers, *objects, *libraries,
                '-o', out / 'runtime.o'], cwd=build, check=True)


def flatten(path, ancestry=()):
    path = path.resolve(strict=True)
    if path in ancestry:
        raise ValueError(f'Cyclic SDK linker include: {path}')

    def include(match):
        name = match[1]
        child = next((p / name for p in search if (p / name).is_file()), None)
        if child is None:
            raise ValueError(f'Missing SDK linker include {name}')
        return flatten(child, (*ancestry, path))

    return re.sub(r'^\s*INCLUDE\s+"?([^"\s]+)"?[^\S\n]*$', include,
                  path.read_text(), flags=re.MULTILINE)


memory = next(x.split('=', 1)[1] for x in link if x.startswith('--script='))
layout = link[link.index('-T') + 1]
(out / 'runtime.ld').write_text('\n'.join(flatten(build / x) for x in (memory, layout)))
nm = driver.removesuffix('g++') + 'nm'
symbols = run([nm, out / 'runtime.o'])
required = ('main', '__wrap_printf', '__wrap_puts', '__wrap_putchar', 'lab_event', 'lab_assert')
for symbol in required:
    if not re.search(r'^[0-9a-f]+ [Tt] ' + re.escape(symbol) + r'$', symbols, re.MULTILINE):
        raise ValueError(f'Missing required SDK/board symbol {symbol}')
if not re.search(r'^\s+U lesson_main$', symbols, re.MULTILINE):
    raise ValueError('The fixed runtime must not include a learner entry point')
for symbol in ('vTaskStartScheduler', 'xTaskCreate', 'xTaskGetTickCount', 'xPortStartScheduler',
               'uxTaskPriorityGet', 'uxTaskBasePriorityGet', 'ulTaskGenericNotifyTake',
               'xTaskGenericNotifyWait', 'xTaskGenericNotify', 'xEventGroupCreate',
               'xEventGroupWaitBits', 'xEventGroupSetBits', 'xEventGroupClearBits',
               'xTaskGetTickCountFromISR', 'vTaskGenericNotifyGiveFromISR', 'xQueueGenericSendFromISR',
               'xTimerCreate', 'xTimerGenericCommandFromTask', 'xTimerIsTimerActive',
               'pvTimerGetTimerID', 'xTimerGetTimerDaemonTaskHandle'):
    present = bool(re.search(r'^[0-9a-f]+ [Tt] ' + symbol + r'$', symbols, re.MULTILINE))
    if present != (profile != MODEL):
        raise ValueError(f'Wrong kernel/profile identity: {symbol}')

# Memory-specific native symbols must exist in this exact learner-free
# relocatable, nowhere in the other fixed actual/model artifacts.
for symbol in ('xQueueGenericCreateStatic', 'uxTaskGetStackHighWaterMark',
               'vApplicationGetIdleTaskMemory', 'vApplicationGetTimerTaskMemory',
               'xEventGroupCreateStatic'):
    present = bool(re.search(r'^[0-9a-f]+ [Tt] ' + symbol + r'$', symbols, re.MULTILINE))
    if present != (profile == MEMORY):
        raise ValueError(f'Wrong memory capability: {symbol}')
hook = re.search(r'^\s+U vApplicationMallocFailedHook$', symbols, re.MULTILINE)
if bool(hook) != (profile == MEMORY):
    raise ValueError('Memory malloc-failure callback must be supplied by learner source')

port_patch = json.loads((root/'firmware/pico2/browser-rv32/pins.json').read_text())['portPatch']
port_assembly = build/'patched-community-port/GCC/RP2350_RISC-V/portASM.S'
if profile != MODEL:
    port_assembly_sha = hashlib.sha256(port_assembly.read_bytes()).hexdigest()
    if port_assembly_sha != port_patch['patchedSha256']:
        raise ValueError('Compiled board port source identity mismatch')
    if sum('/patched-community-port/GCC/RP2350_RISC-V/portASM.S.o' in x for x in objects) != 1:
        raise ValueError('Expected exactly one patched port assembly object in SDK link')
else:
    port_assembly_sha = None
    if port_assembly.exists() or any('/patched-community-port/' in x for x in objects):
        raise ValueError('Model must not link the community port')
headers = {}
for p in sorted((root / 'runtime/rv32/headers').glob('*.h')):
    headers['/headers/' + p.name] = p.read_text()
headers['/headers/stdio.h'] = headers['/headers/stdio.h'].replace(
    'Bounded freestanding browser console; no files, input or hosted libc.\n * printf supports only %u %d %x %s %c %% without modifiers.',
    'Pico SDK USB console; the course uses the portable %u %d %x %s %c %% subset.\n * Files, input and arbitrary hosted libc services are not qualified.')
if profile != MODEL:
    for p in sorted((cache / 'kernel/include').glob('*.h')):
        headers['/FreeRTOS/include/' + p.name] = p.read_text()
    config = '/FreeRTOSConfig.h'
    config_name = 'memory/FreeRTOSConfig.h' if profile == MEMORY else 'FreeRTOSConfig.h'
    headers[config] = (root / 'firmware/pico2/browser-rv32' / config_name).read_text()
    # Preserve the upstream actual board port ABI/types, including TickType_t,
    # priority and stack alignment; only application-facing unsupported SDK
    # inline assembly is forwarded to the same native port compiled above.
    s = (build / 'patched-community-port/GCC/RP2350_RISC-V/include/portmacro.h').read_text()
    original = '#include "pico.h"\n#include "hardware/sync.h"'
    if s.count(original) != 1:
        raise ValueError('Board port include seam changed')
    s = s.replace(original, '''/* TinyCC app interface: the fixed SDK and kernel use upstream Pico
 * headers. Native forwarding functions preserve their semantics. */
#include <stdint.h>
#include <stddef.h>
int lab_pico_port_in_isr(void);
void lab_pico_port_yield(void);
uint32_t lab_pico_port_save_interrupts(void);
void lab_pico_port_restore_interrupts(uint32_t state);
void lab_pico_port_disable_interrupts(void);
void lab_pico_port_enable_interrupts(void);
void lab_pico_port_nop(void);
void lab_pico_port_memory_barrier(void);
unsigned lab_pico_port_clz(unsigned bits);''')

    def replace(pattern, text):
        global s
        s, count = re.subn(pattern, lambda _: text, s, flags=re.DOTALL)
        if count != 1:
            raise ValueError(f'Board port seam changed: {pattern}')

    replace(r'#define portCHECK_IF_IN_ISR\(\).*?(?=\n\nvoid vYieldCore)',
            '#define portCHECK_IF_IN_ISR() lab_pico_port_in_isr()')
    replace(r'#if \( configSUPPORT_PICO_SYNC_INTEROP == 1 \).*?#endif /\* configSUPPORT_PICO_SYNC_INTEROP \*/',
            '#define portYIELD() lab_pico_port_yield()')
    for original, adapted in [
        ('save_and_disable_interrupts()', 'lab_pico_port_save_interrupts()'),
        ('restore_interrupts( state )', 'lab_pico_port_restore_interrupts(state)'),
        ('restore_interrupts( RVCSR_MIE_MSIE_BITS )', 'lab_pico_port_enable_interrupts()'),
        ('__builtin_clz( uxReadyPriorities )', 'lab_pico_port_clz(uxReadyPriorities)'),
        ('__asm volatile ( " nop " )', 'lab_pico_port_nop()'),
        ('__asm volatile ( "" ::: "memory" )', 'lab_pico_port_memory_barrier()'),
    ]:
        if original not in s:
            raise ValueError(f'Board port seam changed: {original}')
        s = s.replace(original, adapted)
    replace(r'#define portDISABLE_INTERRUPTS\(\).*?\n',
            '#define portDISABLE_INTERRUPTS() lab_pico_port_disable_interrupts()\n')
    replace(r'/\* Note this is a single method .*?(?=\n#if \( configNUMBER_OF_CORES == 1 \)\n    #define portGET_ISR_LOCK)',
            '/* SMP private lock helper omitted: this is a fixed single core. */\n')
    headers['/port/portmacro.h'] = s
    headers['/headers/picotls.h'] = '''/* App declarations only. The fixed SDK provides actual TLS support. */
#ifndef LAB_PICOTLS_H
#define LAB_PICOTLS_H
#include <stddef.h>
size_t lab_pico_tls_size(void);
#define _tls_size() lab_pico_tls_size()
void _init_tls(void *tls);
void _set_tls(void *tls);
#endif
'''
    includes = ['/headers', '/FreeRTOS/include', '/port', '/']
else:
    config = '/model/lab_model.h'
    headers[config] = (root / 'runtime/rv32/model/lab_model.h').read_text()
    includes = ['/headers', '/model']
(out / 'headers.json').write_text(json.dumps(headers, sort_keys=True, separators=(',', ':')) + '\n')
prefix = 'pico2-rv32/' + profile + '/'
meta = {'headers': prefix + 'headers.json', 'runtime': prefix + 'runtime.o',
        'script': prefix + 'runtime.ld', 'includePaths': includes, 'wrapSymbols': wrap_symbols,
        'configPath': config, 'configSha256': hashlib.sha256(headers[config].encode()).hexdigest(),
        'kernelLinked': profile != MODEL, 'portAssemblySha256': port_assembly_sha,
        'consoleStartPolicy': 'wait-for-usb-cdc-dtr'}
if profile == MEMORY:
    meta.update(MEMORY_CAPABILITIES)
verify_rv32_profile(meta, profile, headers[config], port_patch['patchedSha256'])
(out / 'profile.json').write_text(json.dumps(meta, indent=2) + '\n')
verify_prior_assets(out, profile)
print(f'PASS: {profile} board-only relocatable: {len(objects)} objects, ' +
      f'{(out / "runtime.o").stat().st_size} bytes; excludes learner object')
