import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Inspect the real GNU ld ELF bytes, not the text of a diagnostic. An
// independent direct build uses the same pinned toolchain and inputs; its
// SHA-256 must match the ELF actually loaded by the application worker.
const fixtures={
    'freertos-browser':'ch1-first-run',
    'freertos-noslice-100hz':'ch4-equal-priority-time-slicing',
    'freertos-cooperative-100hz':'ch4-preemption-at-a-release',
    'freertos-preemptive-200hz':'ch5-tick-quantization',
    'freertos-timers-daemon-1-100hz':'ch13-timer-command-queue',
    'freertos-timers-daemon-3-100hz':'ch13-one-shot-and-periodic-timers',
    'concept-model':'ch2-polling-superloop',
    'freertos-memory-100hz':'ch15-static-or-dynamic-queue'
};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function elfLoadSegments(elf){
    assert.equal(elf.readUInt32LE(0),0x464c457f);
    assert.equal(elf[4],1);assert.equal(elf[5],1);
    assert.equal(elf.readUInt16LE(16),2);assert.equal(elf.readUInt16LE(18),243);
    const entry=elf.readUInt32LE(24),offset=elf.readUInt32LE(28),size=elf.readUInt16LE(42),count=elf.readUInt16LE(44);
    assert.equal(entry,0x80000000);assert.equal(size,32);assert(offset+size*count<=elf.length);
    const loads=[];
    for(let n=0;n<count;n++){
        const p=offset+size*n;
        if(elf.readUInt32LE(p)!==1)continue;
        const [fileOffset,vaddr,paddr,fileBytes,memoryBytes,flags,alignment]=Array.from({length:7},(_,i)=>elf.readUInt32LE(p+4+4*i));
        assert.equal(vaddr,paddr);assert(fileOffset+fileBytes<=elf.length);assert(fileBytes<=memoryBytes);
        loads.push({fileOffset,vaddr,paddr,fileBytes,memoryBytes,flags,alignment});
    }
    return loads;
}

// Confirm the actual allocated sections are in the intended segments, not
// merely that two headers carry different permission flags.
function assertSectionCoverage(elf,code,data){
    const off=elf.readUInt32LE(32),size=elf.readUInt16LE(46),count=elf.readUInt16LE(48),strIndex=elf.readUInt16LE(50);
    assert.equal(size,40);assert(off+size*count<=elf.length&&strIndex<count);
    const str=off+size*strIndex,strOffset=elf.readUInt32LE(str+16),strSize=elf.readUInt32LE(str+20);
    assert(strOffset+strSize<=elf.length);
    const seen=new Set();
    for(let i=0;i<count;i++){
        const p=off+size*i,nameOffset=strOffset+elf.readUInt32LE(p),end=elf.indexOf(0,nameOffset);
        assert(nameOffset<strOffset+strSize&&end>=nameOffset&&end<strOffset+strSize);
        const name=elf.toString('ascii',nameOffset,end),type=elf.readUInt32LE(p+4),flags=elf.readUInt32LE(p+8),
            addr=elf.readUInt32LE(p+12),file=elf.readUInt32LE(p+16),bytes=elf.readUInt32LE(p+20);
        if(!(flags&2)||!bytes)continue; // nonempty SHF_ALLOC sections
        const segment=flags&1?data:code;
        assert(addr>=segment.vaddr&&addr+bytes<=segment.vaddr+segment.memoryBytes,name+' outside intended LOAD segment');
        if(type!==8){ // SHT_NOBITS occupies memory only
            assert.equal(file-segment.fileOffset,addr-segment.vaddr,name+' file/guest address mismatch');
            assert(file+bytes<=segment.fileOffset+segment.fileBytes);
        }
        seen.add(name);
    }
    for(const name of ['.text','.rodata','.data','.bss'])assert(seen.has(name),'Missing fixture section '+name);
}

export async function runElfSegmentsTests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block'});
    try{
        await page.goto(base.href);
        const manifestBytes=await (await page.request.get(new URL('assets/manifest.json',base).href)).body();
        const manifest=JSON.parse(manifestBytes),manifestHash=sha(manifestBytes);
        const cases=Object.entries(manifest.profiles).map(([profileId,profile])=>({profileId,profile,sourceOverride:null}));
        cases.push({profileId:'concept-model',profile:manifest.profiles['concept-model'],sourceOverride:'int main(void){return 0;}\n'});
        for(const {profileId,profile,sourceOverride} of cases){
            const scenario=fixtures[profileId];
            assert(manifest.scenarioProfiles[scenario]?.includes(profileId),'Missing ELF fixture for '+profileId);
            const result=await page.evaluate(async({profileId,scenario,profile,manifestHash,base,sourceOverride})=>{
                const root=new URL(base);
                const workerUrl=new URL('worker.js?v='+manifestHash,root);
                const manifest=await (await fetch(new URL('assets/manifest.json',root))).json();
                async function asset(name){
                    const response=await fetch(new URL('assets/'+name,root));
                    if(!response.ok)throw Error('Missing asset '+name);
                    const bytes=new Uint8Array(await response.arrayBuffer());
                    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
                    if(bytes.length!==manifest.assets[name].bytes||actual!==manifest.assets[name].sha256)throw Error('Asset mismatch '+name);
                    return bytes;
                }
                async function factory(name){
                    await asset(name);
                    return (await import(new URL('assets/'+name+'?v='+manifest.assets[name].sha256,root))).default;
                }
                const sources=JSON.parse(new TextDecoder().decode(await asset('sources.json')));
                const source=sourceOverride??sources['/'+scenario+'.c'];
                if(typeof source!=='string')throw Error('Missing source '+scenario);
                const diagnostics=[],options={noInitialRun:true,print:s=>diagnostics.push(String(s)),printErr:s=>diagnostics.push(String(s))};
                function write(FS,path,data){const dir=path.lastIndexOf('/');if(dir>0)FS.mkdirTree(path.slice(0,dir));FS.writeFile(path,data);}
                const tcc=await (await factory('tcc-rv32.mjs'))({...options,wasmBinary:await asset('tcc-rv32.wasm')});
                const actual=profile.modeToken==='freertos-browser',port='kernel112/portable/GCC/RISC-V';
                for(const [name,text] of Object.entries(sources)){
                    if(name.endsWith('.h')&&(name.startsWith('/headers/')||(actual&&name.startsWith('/kernel112/'))||(!actual&&name==='/model/lab_model.h')))write(tcc.FS,name,text);
                }
                if(actual)write(tcc.FS,'/FreeRTOSConfig.h',sources[profile.configPath]);
                write(tcc.FS,'/main.c',source);
                const include=actual?['-I/headers','-I/','-I/kernel112/include','-I/'+port]:['-I/headers','-I/model'];
                if(tcc.callMain(['-nostdinc',...include,'-c','/main.c','-o','/main.o']))throw Error('Compiler failed: '+diagnostics.join('\n'));
                const ld=await (await factory('ld.mjs'))({...options,wasmBinary:await asset('ld-new.wasm')});
                write(ld.FS,'/image.ld',sources['/image.ld']);
                for(const name of profile.objects)write(ld.FS,'/'+name,await asset(name));
                write(ld.FS,'/main.o',tcc.FS.readFile('/main.o'));
                if(ld.callMain(['-melf32lriscv','--no-relax','--require-defined=_start','--require-defined=main','-T','/image.ld','-o','/out.elf',...profile.objects.map(n=>'/'+n),'/main.o']))throw Error('Linker failed: '+diagnostics.join('\n'));
                const elf=Array.from(ld.FS.readFile('/out.elf'));
                const worker=await new Promise((resolve,reject)=>{
                    const w=new Worker(workerUrl,{type:'module'});
                    const timer=setTimeout(()=>{w.terminate();reject(Error('Worker timeout'));},30000);
                    w.onmessage=({data})=>{if(data.done){clearTimeout(timer);w.terminate();resolve(data);}};
                    w.onerror=event=>{clearTimeout(timer);w.terminate();reject(Error(event.message));};
                    w.postMessage({protocol:1,runId:1,scenario,mode:profile.modeToken,profileId,source,expectedManifestHash:manifestHash});
                });
                return {elf,worker,diagnostics};
            },{profileId,scenario,profile,manifestHash,base:base.href,sourceOverride});
            const elf=Buffer.from(result.elf),loads=elfLoadSegments(elf);
            assert.equal(result.worker.status,1,JSON.stringify(result.worker.diagnostics));
            assert.equal(result.worker.elfHash,sha(elf),'Raw inspected ELF differs from actual worker image');
            assert.deepEqual(loads.map(s=>s.flags),[5,6],profileId+' must have RX and RW PT_LOAD segments');
            assert.equal(loads[0].vaddr,0x80000000);
            assert(loads[0].memoryBytes>0,'Expected executable code');
            if(sourceOverride!==null){
                // Real code-only edited C: the declared writable segment may
                // be empty at address zero. Nothing may be loaded there.
                assert.equal(loads[1].fileBytes,0);assert.equal(loads[1].memoryBytes,0);
                assert.equal(result.worker.completionReason,'main-return');
                assert.equal(result.worker.exitCode,0);
                assert.equal(result.worker.stdout,'');assert.deepEqual(result.worker.events,[]);
            }else{
                assert(loads[0].vaddr+loads[0].memoryBytes<=loads[1].vaddr,'Guest LOAD segments overlap');
                assert(loads[1].memoryBytes>0,'Expected writable data/BSS');
                assertSectionCoverage(elf,loads[0],loads[1]);
            }
            assert(!result.diagnostics.some(s=>/LOAD segment with RWX permissions/i.test(s)));
            assert(!result.worker.diagnostics.some(s=>/LOAD segment with RWX permissions/i.test(s)));
            console.log('PASS actual browser-linked RX/RW ELF, same worker digest:',profileId,sourceOverride===null?'lesson fixture':'code-only main-return',sha(elf),loads.map(s=>s.flags));
        }
    }finally{await page.close();}
}
