import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const [wasm,path]=process.argv.slice(2);
const bytes=await readFile(path),v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
assert.equal(v.getUint32(0,true),0x464c457f);assert.equal(v.getUint16(18,true),243);assert.equal(v.getUint32(24,true),0x80000000);
const {instance}=await WebAssembly.instantiate(await readFile(wasm),{}),e=instance.exports;
e.emulator_init();const ram=new Uint8Array(e.memory.buffer,e.memory_ptr(),1048576);ram.fill(0);
const phoff=v.getUint32(28,true),phsize=v.getUint16(42,true),phnum=v.getUint16(44,true);
assert.equal(phsize,32);
for(let i=0;i<phnum;i++){
 const p=phoff+i*phsize;if(v.getUint32(p,true)!==1)continue;
 const off=v.getUint32(p+4,true),addr=v.getUint32(p+8,true)-0x80000000,filesz=v.getUint32(p+16,true),memsz=v.getUint32(p+20,true);
 assert(addr>=0&&addr+memsz<=ram.length&&off+filesz<=bytes.length&&filesz<=memsz);
 ram.set(bytes.subarray(off,off+filesz),addr);
}
let status=0;
for(let i=0;i<100&&!status;i++)status=e.emulator_run(10000);
const stdout=Buffer.from(e.memory.buffer,e.stdout_ptr(),e.stdout_size()).toString('utf8');
const rows=new Uint32Array(e.memory.buffer,e.events_ptr(),e.events_count()*4),events=Array.from({length:e.events_count()},(_,i)=>Array.from(rows.slice(4*i,4*i+4)));
console.log(JSON.stringify({status,error:e.emulator_error(),steps:e.emulator_steps(),stdout,events}));
assert.equal(status,1);assert.equal(e.emulator_error(),0);assert.equal(events.at(-1)[0],100);
