const PROTOCOL=1;
const RAM_BASE=0x80000000;
const RAM_BYTES=1048576;
const STEP_LIMIT=1000000;
const STDOUT_LIMIT=16384;
// Fixed command templates are the actual invocation source of truth. The
// asset generator parses this JSON object for the read-only setup display;
// the worker never accepts caller/manifest-supplied flags for execution.
const BROWSER_BUILD_ARGV=Object.freeze({
    "actualCompile":["-nostdinc","-I/headers","-I/","-I/kernel112/include","-I/kernel112/portable/GCC/RISC-V","-c","/main.c","-o","/main.o"],
    "modelCompile":["-nostdinc","-I/headers","-I/model","-c","/main.c","-o","/main.o"],
    "linkPrefix":["-melf32lriscv","--no-relax","--require-defined=_start","--require-defined=main","-T","/image.ld","-o","/out.elf"],
    "linkSuffix":["/main.o"]
});
function browserBuildCommands(profile,kernelLinked){
    return {compile:[...BROWSER_BUILD_ARGV[kernelLinked?'actualCompile':'modelCompile']],
        link:[...BROWSER_BUILD_ARGV.linkPrefix,...profile.objects.map(name=>'/'+name),...BROWSER_BUILD_ARGV.linkSuffix]};
}
// Independent worker allowlist: alternate IDs are fixed full kernel builds,
// not a request to override arbitrary FreeRTOSConfig.h definitions.
const DEFAULT='freertos-browser';
const MODEL='concept-model';
const BASE_OBJECTS=['start.o','support.o','tasks.o','queue.o','event_groups.o','list.o','heap_4.o','port.o','portASM.o'];
const actualProfiles={
    [DEFAULT]:[true,true,100],
    'freertos-noslice-100hz':[true,false,100],
    'freertos-cooperative-100hz':[false,false,100],
    'freertos-preemptive-200hz':[true,true,200],
    'freertos-timers-daemon-1-100hz':[true,true,100],
    'freertos-timers-daemon-3-100hz':[true,true,100],
    'freertos-memory-100hz':[true,true,100],
};
const TIMER_PROFILES=Object.freeze({'freertos-timers-daemon-1-100hz':1,'freertos-timers-daemon-3-100hz':3});
const TIMER_SCENARIOS=Object.freeze({
    timer_probe:Object.keys(TIMER_PROFILES),
    'ch13-one-shot-and-periodic-timers':['freertos-timers-daemon-3-100hz'],
    'ch13-timer-callback-under-load':Object.keys(TIMER_PROFILES),
    'ch13-timer-command-queue':['freertos-timers-daemon-1-100hz']
});
const MEMORY='freertos-memory-100hz';
const MEMORY_SCENARIOS=Object.freeze({
    memory_probe:[MEMORY],
    'ch15-static-or-dynamic-queue':[MEMORY],
    'ch15-bounded-heap-allocation-failure':[MEMORY],
    'ch15-stack-headroom-and-watermark':[MEMORY],
});
const MEMORY_CAPABILITIES=Object.freeze({staticAllocation:true,kernelProvidedStaticMemory:true,mallocFailedHook:true,stackWatermark:true});
const PROFILES=Object.freeze({
    ...Object.fromEntries(Object.entries(actualProfiles).map(([id,[preemption,timeSlicing,tickRateHz]])=>{
        const prefix=id===DEFAULT?'':`profiles/${id}/`;
        const configPath='/'+prefix+'FreeRTOSConfig.h';
        const timer=TIMER_PROFILES[id]??null;
        const objects=timer===null?BASE_OBJECTS:[...BASE_OBJECTS.slice(0,5),'timers.o',...BASE_OBJECTS.slice(5)];
        return [id,{
            mode:'FreeRTOS (browser)', modeToken:DEFAULT,
            timeDomain:'virtual FreeRTOS ticks / emulated steps',
            configPath, objects:[...objects.map(name=>prefix+name),'console.o'],
            setupPaths:[configPath,'/start.S','/support.c','/image.ld','/console.c'],
            preemption,timeSlicing,tickRateHz,timerIncrementsPerTick:1000000/tickRateHz,
            timersEnabled:timer!==null,timerDaemonPriority:timer,timerQueueLength:timer===null?null:3,timerStackDepthWords:timer===null?null:256,
            ...(id===MEMORY?MEMORY_CAPABILITIES:{}),
        }];
    })),
    [MODEL]:{
        mode:'Concept model', modeToken:MODEL,
        timeDomain:'logical model slots (not emulator steps or kernel ticks)',
        configPath:'/model/lab_model.h',
        objects:['model_start.o','model_support.o','console.o'],
        setupPaths:['/model/lab_model.h','/model/start.S','/model/support.c','/image.ld','/console.c'],
        preemption:null,timeSlicing:null,tickRateHz:null,timerIncrementsPerTick:null,
        timersEnabled:null,timerDaemonPriority:null,timerQueueLength:null,timerStackDepthWords:null,
    }
});
function selectProfile(manifest,data) {
    // Older callers may omit mode/profileId and get the original default;
    // the scenario remains separately bound to its execution domain.
    const modeToken=data.mode===undefined?DEFAULT:data.mode;
    if(modeToken!==DEFAULT&&modeToken!==MODEL)throw Error('Unsupported execution mode');
    const scenario=typeof data.scenario==='string'?data.scenario:'';
    if(!Object.hasOwn(manifest.scenarios||{},scenario)||manifest.scenarios[scenario]!==modeToken)
        throw Error('Scenario/mode mismatch: select a scenario in the requested execution mode');
    const allowed=manifest.scenarioProfiles?.[scenario];
    const fixedChoices=Object.hasOwn(TIMER_SCENARIOS,scenario)?TIMER_SCENARIOS[scenario]:
        Object.hasOwn(MEMORY_SCENARIOS,scenario)?MEMORY_SCENARIOS[scenario]:null;
    if(!Array.isArray(allowed)||!allowed.length||new Set(allowed).size!==allowed.length||
        allowed.some(id=>typeof id!=='string'||!Object.hasOwn(PROFILES,id)||PROFILES[id].modeToken!==modeToken)||
        (fixedChoices?modeToken!==DEFAULT||JSON.stringify(allowed)!==JSON.stringify(fixedChoices):
            allowed[0]!==modeToken||allowed.some(id=>Object.hasOwn(TIMER_PROFILES,id)||id===MEMORY)))
        throw Error('Invalid fixed-profile availability in asset manifest');
    // The first scenario profile is its fixed default; mode remains separate.
    const profileId=data.profileId===undefined?allowed[0]:data.profileId;
    if(typeof profileId!=='string'||!allowed.includes(profileId))
        throw Error('Scenario/profile mismatch: select an allowed fixed configuration');
    const profile=manifest.profiles?.[profileId];
    const expected=PROFILES[profileId];
    if(!profile||!/^[a-f0-9]{64}$/.test(profile.configSha256)||
        Object.entries(expected).some(([key,value])=>JSON.stringify(profile[key])!==JSON.stringify(value))||
        (profileId!==MEMORY&&Object.keys(MEMORY_CAPABILITIES).some(key=>Object.hasOwn(profile,key))))
        throw Error('Invalid or unsupported profile in asset manifest');
    return {modeToken,scenario,profileId,profile};
}
const diagnostics=[];
function log(line) {
    if(diagnostics.length<300)diagnostics.push(String(line).slice(0,1000));
}
async function sha256(bytes) {
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
async function fetchBytes(path) {
    const response=await fetch(path);
    if(!response.ok)throw new Error(`Could not load ${path} (HTTP ${response.status})`);
    return new Uint8Array(await response.arrayBuffer());
}
async function checkedAsset(manifest,name) {
    const expected=manifest.assets[name];
    if(!expected)throw new Error('Unlisted asset '+name);
    const bytes=await fetchBytes('assets/'+name);
    if(bytes.byteLength!==expected.bytes||await sha256(bytes)!==expected.sha256)
        throw new Error('Asset integrity failure: '+name);
    return bytes;
}
// Emscripten's generated factory requires a normal script URL to resolve
// its directory. Bind the module URL to the receipt, and independently
// verify fetched bytes; this is mixed-cache protection, not attestation.
async function importFactory(manifest,name) {
    const path='assets/'+name+'?v='+manifest.assets[name].sha256;
    const expected=manifest.assets[name];
    const bytes=await fetchBytes(path);
    if(bytes.byteLength!==expected.bytes||await sha256(bytes)!==expected.sha256)
        throw Error('Asset integrity failure: '+name);
    const module=await import(new URL(path,self.location.href).href);
    if(typeof module.default!=='function')throw Error('Missing compiler factory');
    return module.default;
}
function write(FS,path,data) {
    const slash=path.lastIndexOf('/');
    if(slash>0)FS.mkdirTree(path.slice(0,slash));
    FS.writeFile(path,data);
}

/** Load only ELF32 little-endian executable RISC-V PT_LOAD segments.
 * All guest addresses must fit guest RAM; BSS starts zero. */
function loadElf(elf,memory) {
    if(elf.byteLength<52 || elf.byteLength>524288)throw Error('Invalid ELF size');
    const d=new DataView(elf.buffer,elf.byteOffset,elf.byteLength);
    if(d.getUint32(0,true)!==0x464c457f || elf[4]!==1 || elf[5]!==1 ||
       d.getUint16(16,true)!==2 || d.getUint16(18,true)!==243 ||
       d.getUint32(24,true)!==RAM_BASE)throw Error('Unexpected RV32 executable ELF header');
    const off=d.getUint32(28,true),size=d.getUint16(42,true),count=d.getUint16(44,true);
    if(size!==32 || count>64 || off+size*count>elf.length)throw Error('Invalid ELF program header table');
    let loaded=0, entryCovered=false;
    const ranges=[];
    for(let n=0;n<count;n++){
        const p=off+n*size;
        if(d.getUint32(p,true)!==1)continue;
        const fileOff=d.getUint32(p+4,true),vaddr=d.getUint32(p+8,true),paddr=d.getUint32(p+12,true);
        const fileSize=d.getUint32(p+16,true),memorySize=d.getUint32(p+20,true);
        // GNU ld can emit an explicit empty data PT_LOAD at address zero
        // when a standalone C model has no data or BSS. It loads no bytes;
        // all nonempty segments still require valid guest addresses/ranges.
        if(fileSize===0&&memorySize===0)continue;
        const offset=vaddr-RAM_BASE;
        if(vaddr!==paddr||offset<0||memorySize<fileSize||offset+memorySize>RAM_BYTES-131072||
           fileOff+fileSize>elf.length||ranges.some(([a,b])=>offset<b&&offset+memorySize>a))
            throw Error('ELF segment is invalid or outside guest RAM');
        ranges.push([offset,offset+memorySize]);
        if(offset===0&&fileSize>=4)entryCovered=true;
        memory.set(elf.subarray(fileOff,fileOff+fileSize),offset);
        loaded+=fileSize;
    }
    if(!entryCovered)throw Error('ELF does not contain the entry point');
    return loaded;
}

self.onmessage=async({data})=>{
    let sequence=0;
    const send=message=>self.postMessage({protocol:PROTOCOL,runId:data.runId,sequence:sequence++,...message});
    try{
        const start=performance.now();
        if(data.protocol!==PROTOCOL)throw Error("Unsupported worker protocol");
        if(typeof data.source!=='string'||new TextEncoder().encode(data.source).length>65536)
            throw Error('Enter at most 65536 UTF-8 bytes of C.');
        const manifestBytes=await fetchBytes('assets/manifest.json');
        const manifestHash=await sha256(manifestBytes);
        if(data.expectedManifestHash!==manifestHash) {
            send({done:true,error:'Asset manifest changed since editor load; retry loading.',errorCode:'MANIFEST_MISMATCH',diagnostics});
            return;
        }
        const manifest=JSON.parse(new TextDecoder().decode(manifestBytes));
        if(manifest.version!==2)throw Error('Unsupported asset manifest');
        const {modeToken,scenario,profileId,profile}=selectProfile(manifest,data);
        const kernelLinked=modeToken==='freertos-browser';
        const commands=browserBuildCommands(profile,kernelLinked);
        if(JSON.stringify(manifest.buildCommands?.browser?.[profileId])!==JSON.stringify(commands))
            throw Error('Browser build argument metadata mismatch');
        const [sourcesBytes,compilerBytes,linkerBytes,emulatorBytes,...objects]=await Promise.all(
            ['sources.json','tcc-rv32.wasm','ld-new.wasm','emulator.wasm',...profile.objects]
                .map(n=>checkedAsset(manifest,n))
        );
        const [createTcc,createLd]=await Promise.all(
            ['tcc-rv32.mjs','ld.mjs'].map(n=>importFactory(manifest,n))
        );
        if(await sha256(await fetchBytes('worker.js?v='+manifestHash))!==manifest.workerSha256)
            throw Error('Worker version does not match the generated manifest');
        const sources=JSON.parse(new TextDecoder().decode(sourcesBytes));
        if(typeof sources[profile.configPath]!=='string'||
            await sha256(new TextEncoder().encode(sources[profile.configPath]))!==profile.configSha256)
            throw Error('Fixed execution profile configuration integrity failure');
        if(profileId===MEMORY&&profile.configSha256!=='eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5')
            throw Error('Unsupported fixed memory profile configuration');
        const sourceHash=await sha256(new TextEncoder().encode(data.source));
        // Full identity includes exact source, immutable config, and all generated
        // compiler, port, kernel, emulator and runtime identities. ELF hash is
        // separate because equivalent source may produce the same machine code.
        const identity={protocol:PROTOCOL,scenario,mode:modeToken,profileId,sourceHash,manifestHash,configHash:profile.configSha256};
        const buildHash=await sha256(new TextEncoder().encode(JSON.stringify(identity)));
        const loaded=performance.now();
        const toolOptions={noInitialRun:true,print:log,printErr:log};
        const compiler=await createTcc({...toolOptions,wasmBinary:compilerBytes});
        for(const [name,text] of Object.entries(sources)) {
            // A conceptual model is not an alternate fake FreeRTOS port:
            // the actual kernel API/config headers are absent from its FS.
            const shared=name.startsWith('/headers/');
            const actual=kernelLinked&&name.startsWith('/kernel112/');
            const model=!kernelLinked&&name==='/model/lab_model.h';
            if(name.endsWith('.h')&&(shared||actual||model))write(compiler.FS,name,text);
        }
        // Install only the selected kernel header at the canonical C include
        // path. Other profiles are not visible to this compiler instance.
        if(kernelLinked)write(compiler.FS,'/FreeRTOSConfig.h',sources[profile.configPath]);
        write(compiler.FS,'/main.c',data.source);
        let status=compiler.callMain(commands.compile);
        if(status)throw Error('Compiler exited '+status);
        const object=Uint8Array.from(compiler.FS.readFile('/main.o'));
        const od=new DataView(object.buffer,object.byteOffset,object.byteLength);
        if(object.length<52||od.getUint32(0,true)!==0x464c457f||object[4]!==1||
           object[5]!==1||od.getUint16(16,true)!==1||od.getUint16(18,true)!==243)
            throw Error('Compiler did not emit a relocatable RISC-V ELF32 object');
        send({progress:'main.c'});
        const linker=await createLd({...toolOptions,wasmBinary:linkerBytes});
        write(linker.FS,'/image.ld',sources['/image.ld']);
        profile.objects.forEach((name,i)=>write(linker.FS,'/'+name,objects[i]));
        write(linker.FS,'/main.o',object);
        status=linker.callMain(commands.link);
        if(status)throw Error('Linker exited '+status);
        const elf=Uint8Array.from(linker.FS.readFile('/out.elf'));
        const elfHash=await sha256(elf);
        send({progress:'linked ELF'});
        const compiled=performance.now();
        const {instance}=await WebAssembly.instantiate(emulatorBytes,{});
        const e=instance.exports;
        e.emulator_init();
        const machineRAM=new Uint8Array(e.memory.buffer,e.memory_ptr(),RAM_BYTES);
        const binaryBytes=loadElf(elf,machineRAM);
        let result=0;
        for(let i=0;i<STEP_LIMIT/10000&&!result;i++)result=e.emulator_run(10000);
        const events=new Uint32Array(e.memory.buffer,e.events_ptr(),e.events_count()*4);
        const rows=[];
        for(let i=0;i<events.length;i+=4)rows.push(Array.from(events.slice(i,i+4)));
        const stdoutBytes=e.stdout_size();
        if(!Number.isInteger(stdoutBytes)||stdoutBytes<0||stdoutBytes>STDOUT_LIMIT)
            throw Error('Invalid guest stdout byte count');
        const stdout=new TextDecoder("utf-8",{ignoreBOM:true}).decode(new Uint8Array(e.memory.buffer,e.stdout_ptr(),stdoutBytes));
        const stdoutTruncated=Boolean(e.stdout_was_truncated());
        const reason=e.emulator_completion_reason();
        const completionReason=reason===1?'capture-terminal':reason===2?'main-return':null;
        const exitCode=reason===2?e.emulator_exit_code()|0:null;
        if(!kernelLinked&&rows.some(row=>[1,41,42].includes(row[0])))
            throw Error('Concept model emitted a reserved kernel hook kind; no valid model trace is available');
        send({
            done:true, buildHash,elfHash,identity,sourceHash,configHash:profile.configSha256,
            mode:profile.mode, modeToken, profileId, timeDomain:profile.timeDomain,
            kernelLinked, linkedObjects:profile.objects,
            kernelRevision:kernelLinked?manifest.kernelRevision:null,emulatorRevision:manifest.emulatorRevision,
            traceSchemaVersion:1, events:rows, status:result,error:e.emulator_error(),
            stdout,stdoutBytes,stdoutTruncated,stdoutLimit:STDOUT_LIMIT,completionReason,exitCode,
            stepCount:e.emulator_steps(),stepLimit:STEP_LIMIT,eventLimit:4096,
            truncated:e.emulator_error()===3, cause:e.emulator_mcause()>>>0,
            stats:{assetMs:loaded-start,compileMs:compiled-loaded,runMs:performance.now()-compiled,binaryBytes},
            diagnostics
        });
    }catch(error){
        send({done:true,error:String(error),diagnostics});
    }
};
