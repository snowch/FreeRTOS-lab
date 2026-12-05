#!/usr/bin/env python3
"""Independent native Arm board build qualification without duplicate archives."""
import sys
from pathlib import Path
root = Path(__file__).resolve().parents[3]
sys.path.insert(0,str(root/'tests/firmware'))
from verify_artifacts import command, require, verify_uf2_matches_elf
from verify_console_gate import verify_console_gate
from verify_memory_profile import verify_memory_profile
from verify_lesson import check_arm_includes
import os
import hashlib
import json

build,out,source=map(Path,sys.argv[1:4])
prefix,picotool,profile=sys.argv[4:]
elf,uf2=(out/name for name in ('pico2_lesson.elf','pico2_lesson.uf2'))
info=command(prefix+'readelf','-hA',elf)
require(all(x in info for x in ('ELF32','ARM','v8-M.mainline','Microcontroller','Tag_THUMB_ISA_use: Yes')),
        'Bad Arm ISA/ABI')
check_arm_includes(build,source,profile,Path(os.environ['FREERTOS_KERNEL_PATH']),Path(os.environ['COMMUNITY_PORT_PATH']))
nm=command(prefix+'nm','-n',elf)
symbols={line.split()[-1] for line in nm.splitlines() if len(line.split())==3}
require({'lesson_main','lab_event','lab_assert_line','stdio_init_all'}<=symbols,'Missing adapter symbols')
kernel={'xTaskCreate','vTaskStartScheduler','xPortStartScheduler','pxCurrentTCB'}
require(kernel<=symbols if profile=='actual' else not kernel&symbols,'Wrong actual/model kernel linkage')
require(not {'lab_capture_initial_irq','lab_initial_irq_state'}&symbols,'Wrong RISC-V startup code in Arm build')
verify_memory_profile(elf,prefix,command,require,profile)
console=verify_console_gate(elf,prefix,command,'arm')
matched=verify_uf2_matches_elf(uf2.read_bytes(),elf.read_bytes())
meta=command(picotool,'info','-a',uf2)
require("rp2350-arm-s" in meta and "USB stdin / stdout" in ' '.join(meta.split()),'Missing board metadata')
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
(out/'manifest.json').write_text(json.dumps(dict(source_sha256=sha(out/'lesson.c'),elf_sha256=sha(elf),
    uf2_sha256=sha(uf2),profile=profile,elf_load_bytes_matched_to_uf2=matched,
    physical_execution_verified=False,consoleGate=console),indent=2)+'\n')
print('PASS native Arm',out.name,profile,matched,'ELF-backed bytes; physical unverified')
