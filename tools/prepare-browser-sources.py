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
objects=['start.o','support.o','tasks.o','queue.o','list.o','heap_4.o','port.o','portASM.o']
names=['tcc-rv32.mjs','tcc-rv32.wasm','ld.mjs','ld-new.wasm','sources.json','emulator.wasm',*objects]
manifest = {
    'version':1,
    'kernelRevision':revision,
    'emulatorRevision':emulator,
    'kernelCompiler':'Debian GCC 14.2.0+19, GNU binutils 2.44-3+7+b1',
    'learnerCompiler':'TinyCC RV32 de6f179e17d804541d6984bb9f3237c7ec9a6b78 + Pico Embedded Lab patch',
    'linker':'GNU binutils 2.46.0.20260210 wasm linker from RISC-V Assembly Lab',
    'configSha256': digest(runtime/'FreeRTOSConfig.h'),
    'workerSha256':digest(Path('site/worker.js')),
    'objects':objects,
    'assets':{name:{'sha256':digest(assets/name),'bytes':(assets/name).stat().st_size} for name in names},
}
(assets/'manifest.json').write_text(json.dumps(manifest,sort_keys=True,indent=2)+'\n')
