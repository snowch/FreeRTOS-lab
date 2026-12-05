#!/usr/bin/env bash
# Recompile exact already-probed C sources with pinned native RV32 GCC and
# native GNU ld; run actual kernel ELF in the same selected CPU emulator.
set -euo pipefail
if [[ $# != 3 ]]; then echo "Usage: $0 PRIVATE_PROFILE SOURCE_RECEIPTS FRESH_OUTPUT" >&2;exit 2;fi
root="$(cd "$(dirname "$0")/../../.." && pwd)"
p="$(realpath "$1")"; evidence="$(realpath "$2")"; out="$(realpath -m "$3")"
[[ ! -e "$out" ]]||{ echo "Choose fresh output" >&2;exit 2; };mkdir -p "$out"
runtime="$root/runtime/rv32";kernel="$p/kernel";port="$kernel/portable/GCC/RISC-V"
prefix="$p/native/usr/bin/riscv64-unknown-elf-";o="$p/site/assets/profiles/freertos-memory-100hz"
for f in "$evidence"/*.c;do
 name="$(basename "$f" .c)"
 "${prefix}gcc" -march=rv32im_zicsr_zifencei -mabi=ilp32 -mno-relax -msmall-data-limit=0 -ffreestanding -fno-builtin -fno-stack-protector -nostdinc -O2 \
   -I"$p/config" -I"$runtime/headers" -I"$kernel/include" -I"$port" -I"$port/chip_specific_extensions/RISCV_MTIME_CLINT_no_extensions" -c "$f" -o "$out/$name.o"
 "${prefix}ld" -melf32lriscv --no-relax --require-defined=_start --require-defined=main -T "$runtime/image.ld" "$o"/{start,support,tasks,queue,event_groups,list,heap_4,port,portASM}.o "$p/site/assets/console.o" "$out/$name.o" -o "$out/$name.elf"
 node "$root/tests/runtime-probes/ch15/run-elf.mjs" "$p/site/assets/emulator.wasm" "$out/$name.elf" >"$out/$name.json"
done
python3 - "$out" "$evidence" <<'PY'
import json,sys
from pathlib import Path
out,evidence=map(Path,sys.argv[1:3])
assert len(list(out.glob('*.json')))==12
samples={}
for path in sorted(out.glob('*.json')):
 r=json.loads(path.read_text());b=json.loads((evidence/path.name).read_text())
 if not path.stem.startswith('stack-'):
  # Heap and queue accounting use same actual configuration/kernel build;
  # console payloads independent of application compiler frame layout.
  assert r['stdout']==b['stdout'],path
 else:
  s=[e for e in r['events'] if e[0]==235]
  before,after=s[0][3],s[1][3];words,local=map(int,path.stem.split('-')[1:])
  assert 200<=after<=before<=words and [e[3] for e in r['events'] if e[0]==234]==[local*(local+1)//2]
  samples[(words,local)]=after
 print(path.stem,r['steps'],r['stdout'].strip().replace('\n',' | '))
assert samples[(512,64)]<samples[(512,16)] and samples[(384,64)]<samples[(384,16)]
print('PASS 12 independent native GCC/ld RV32 ELFs on actual emulator (no physical measurements)')
PY
