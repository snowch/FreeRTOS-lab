#!/usr/bin/env python3
"""Generate browser input files / digests; do not hand-edit the output."""
from pathlib import Path
import hashlib
import json
import re
import sys

kernel, assets = map(Path, sys.argv[1:3])
revision, emulator = sys.argv[3:]
runtime = Path('runtime/rv32')
port = kernel / 'portable/GCC/RISC-V'
browser_port = 'kernel112/portable/GCC/RISC-V'
sources = {}
scenario_modes = {}
allowed_modes = {"freertos-browser", "concept-model"}

def insert_tree(directory, prefix):
    for p in sorted(directory.rglob('*.h')):
        sources['/' + prefix + '/' + p.relative_to(directory).as_posix()] = p.read_text()

insert_tree(kernel/'include', 'kernel112/include')
insert_tree(port,browser_port)
insert_tree(runtime/'headers','headers')
for p in sorted(runtime.glob('*')):
    if p.is_file():
        sources['/'+p.name]=p.read_text()
for p in sorted((runtime/'programs').glob('*.c')):
    sources['/'+p.name]=p.read_text()
    scenario_modes[p.stem] = 'freertos-browser'
for p in sorted((runtime/'model').glob('*')):
    if p.is_file():
        sources['/model/'+p.name] = p.read_text(encoding='utf-8')
# A private qualification scenario in the standalone model profile.
sources['/model_probe.c'] = sources['/model/probe.c']
scenario_modes['model_probe'] = 'concept-model'
# Include each canonical runnable lesson under its stable workbench
# scenario key. A shared source file can intentionally seed two independent
# lesson drafts; no learner starts from a hidden or separately copied program.
# The course generator validates the wider manifest schema. Enforce the
# subset that affects the executable bundle here too, so bad paths or
# duplicate scenario identities fail the build rather than silently overwrite.
chapters_dir = Path('content/chapters')
for chapter_manifest in sorted(chapters_dir.glob('*/manifest.json')):
    chapter_data = json.loads(chapter_manifest.read_text(encoding='utf-8'))
    chapter_number = chapter_data['chapter']
    if type(chapter_number) is not int or chapter_number < 1:
        raise ValueError(f'Invalid chapter in {chapter_manifest}')
    chapter_dir = chapter_manifest.parent.resolve()
    for lesson in chapter_data['lessons']:
        mode = lesson['mode']
        if mode not in allowed_modes:
            raise ValueError(f'Unsupported browser lesson mode in {chapter_manifest}: {mode}')
        lesson_id = lesson['id']
        scenario = lesson['scenario']
        if (not isinstance(lesson_id, str)
                or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', lesson_id)
                or scenario != f'ch{chapter_number}-{lesson_id}'):
            raise ValueError(f'Invalid browser scenario in {chapter_manifest}: {scenario}')
        relative_source = Path(lesson['source'])
        if relative_source.is_absolute() or '..' in relative_source.parts or relative_source.suffix != '.c':
            raise ValueError(f'Invalid lesson source path: {relative_source}')
        source = (chapter_dir / relative_source).resolve(strict=True)
        if not source.is_relative_to(chapter_dir) or not source.is_file():
            raise ValueError(f'Lesson source is not a file within {chapter_dir}: {relative_source}')
        program = source.read_text(encoding='utf-8')
        if not program.strip() or len(program.encode('utf-8')) > 65536:
            raise ValueError(f'Empty or oversized browser lesson source: {source}')
        key = f'/{scenario}.c'
        if key in sources:
            raise ValueError(f'Duplicate browser scenario source key: {key}')
        sources[key] = program
        if scenario in scenario_modes:
            raise ValueError(f'Duplicate browser scenario: {scenario}')
        scenario_modes[scenario] = mode
# For the application only: TinyCC does not support the port's GCC inline
# assembly CSR syntax. Keep the actual upstream headers unchanged in source
# packages and compile the kernel against them unchanged. The application-
# facing replacements call GCC-compiled functions in support.c.
port_header = '/'+browser_port+'/portmacro.h'
s = sources[port_header]
for macro, function in [
    ('portYIELD','lab_port_yield'),
    ('portDISABLE_INTERRUPTS','lab_port_disable_interrupts'),
    ('portENABLE_INTERRUPTS','lab_port_enable_interrupts'),
    ('portNOP','lab_port_nop'),
    ('portMEMORY_BARRIER','lab_port_memory_barrier'),
]:
    s,n = re.subn(r'^#define '+macro+r'\(\).*$',f'extern void {function}(void);\n#define {macro}() {function}()',s,flags=re.M)
    if n!=1:
        raise ValueError(f'Expected exactly one definition of {macro}, got {n}')
sources[port_header]=s
def digest(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()
(assets/'sources.json').write_text(json.dumps(sources,sort_keys=True,separators=(',',':')))
objects=['start.o','support.o','tasks.o','queue.o','list.o','heap_4.o','port.o','portASM.o','console.o']
model_objects=['model_start.o','model_support.o','console.o']
names=['tcc-rv32.mjs','tcc-rv32.wasm','ld.mjs','ld-new.wasm','sources.json','pico2-kit.json','emulator.wasm',*dict.fromkeys(objects+model_objects)]
profiles={
    'freertos-browser': {
        'mode':'FreeRTOS (browser)',
        'timeDomain':'virtual FreeRTOS ticks / emulated steps',
        'configPath':'/FreeRTOSConfig.h',
        'configSha256':digest(runtime/'FreeRTOSConfig.h'),
        'objects':objects,
        'setupPaths':['/FreeRTOSConfig.h','/start.S','/support.c','/image.ld','/console.c'],
    },
    'concept-model': {
        'mode':'Concept model',
        'timeDomain':'logical model slots (not emulator steps or kernel ticks)',
        'configPath':'/model/lab_model.h',
        'configSha256':digest(runtime/'model/lab_model.h'),
        'objects':model_objects,
        'setupPaths':['/model/lab_model.h','/model/start.S','/model/support.c','/image.ld','/console.c'],
    },
}
manifest = {
    'version':2,
    'kernelRevision':revision,
    'emulatorRevision':emulator,
    'kernelCompiler':'Debian GCC 14.2.0+19, GNU binutils 2.44-3+7+b1',
    'learnerCompiler':'TinyCC RV32 de6f179e17d804541d6984bb9f3237c7ec9a6b78 + Pico Embedded Lab patch',
    'linker':'GNU binutils 2.46.0.20260210 wasm linker from RISC-V Assembly Lab',
    # Legacy actual-mode aliases for inspecting the manifest; the worker
    # always uses the selected profile rather than these aliases.
    'configSha256': profiles['freertos-browser']['configSha256'],
    'profiles':profiles,
    'scenarios':scenario_modes,
    'workerSha256':digest(Path('site/worker.js')),
    'objects':objects,
    'assets':{name:{'sha256':digest(assets/name),'bytes':(assets/name).stat().st_size} for name in names},
}
(assets/'manifest.json').write_text(json.dumps(manifest,sort_keys=True,indent=2)+'\n')
