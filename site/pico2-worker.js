/* Disposable local board compiler. The browser execution worker is separate:
 * this build must never instantiate an emulator or package its ELF. */
const PROTOCOL=1;
const TARGET='rp2350-riscv';
const BOARD_MEMORY_SCENARIOS=new Set(['ch15-static-or-dynamic-queue','ch15-bounded-heap-allocation-failure','ch15-stack-headroom-and-watermark']);
function expectedBoardProfile(scenario,mode,profiles) {
  if (!Array.isArray(profiles) || !profiles.length) return null;
  if (BOARD_MEMORY_SCENARIOS.has(scenario))
    return mode==='freertos-browser' && profiles.length===1 && profiles[0]==='freertos-memory-100hz' ? 'actual-memory' : null;
  if (profiles.includes('freertos-memory-100hz')) return null;
  return mode==='freertos-browser' ? 'actual' :
    mode==='concept-model' && profiles.length===1 && profiles[0]==='concept-model' ? 'model' : null;
}

const diagnostics=[];
const encoder=new TextEncoder();
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
function log(line){if(diagnostics.length<300)diagnostics.push(String(line).slice(0,1000));}
let baseUrl;
function resolveBase(requested) {
    const script=new URL(self.location.href);
    // A Blob URL cannot resolve relative files. The verified worker launched
    // by the editor carries the original same-origin project directory.
    if(requested===undefined && script.protocol==='blob:')throw Error('Pico 2 Blob worker requires a project base URL');
    if(requested!==undefined && typeof requested!=='string')throw Error('Invalid Pico 2 project base URL');
    const base=requested===undefined?new URL('.',script):new URL(requested);
    if(!['https:','http:'].includes(base.protocol)||base.origin!==script.origin||base.username||base.password||
        base.search||base.hash||!base.pathname.endsWith('/'))throw Error('Invalid Pico 2 project base URL');
    return base;
}
async function fetchBytes(path,maxBytes) {
    const url=new URL(path,baseUrl);
    if(url.origin!==baseUrl.origin||!url.pathname.startsWith(baseUrl.pathname))throw Error('Asset path outside Pico 2 project');
    const response=await fetch(url,{redirect:'error'});
    if(!response.ok)throw Error(`Could not load ${path} (HTTP ${response.status})`);
    // Bound received assets even when Content-Length is absent or describes
    // compressed transport bytes rather than decoded asset length.
    const reader=response.body?.getReader();
    if(!reader)throw Error('Missing asset response body '+path);
    const chunks=[];
    let total=0;
    try {
        for(;;){
            const {value,done}=await reader.read();
            if(done)break;
            if((total+=value.byteLength)>maxBytes)throw Error('Oversized asset '+path);
            chunks.push(value);
        }
    }catch(error){await reader.cancel().catch(()=>{});throw error;}
    const bytes=new Uint8Array(total);
    let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return bytes;
}
async function checkedAsset(manifest,name,maxBytes) {
    const expected=manifest.assets?.[name];
    if(!expected||!Number.isSafeInteger(expected.bytes)||expected.bytes<1||expected.bytes>maxBytes||!/^[a-f0-9]{64}$/.test(expected.sha256))
        throw Error('Missing or invalid asset '+name);
    const bytes=await fetchBytes('assets/'+name,expected.bytes);
    if(bytes.length!==expected.bytes||await digest(bytes)!==expected.sha256)throw Error('Asset integrity failure: '+name);
    return bytes;
}
async function checkedModule(path,sha256,maxBytes,expectedSize=null) {
    if(!/^[a-f0-9]{64}$/.test(sha256))throw Error('Missing module identity '+path);
    const url=path+'?v='+sha256;
    const bytes=await fetchBytes(url,maxBytes);
    if((expectedSize!==null&&bytes.byteLength!==expectedSize)||await digest(bytes)!==sha256)
        throw Error('Asset integrity failure: '+path);
    // Import exactly the verified bytes, not a second request that might
    // obtain another deployment. Tool factories receive checked wasmBinary
    // and an explicit locateFile, so no relative network load is needed.
    const objectUrl=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
    try{return await import(objectUrl);}finally{URL.revokeObjectURL(objectUrl);}
}
async function factory(manifest,name) {
    const expected=manifest.assets?.[name];
    if(!expected||!Number.isSafeInteger(expected.bytes)||expected.bytes<1||expected.bytes>262144)throw Error('Invalid compiler factory '+name);
    const module=await checkedModule('assets/'+name,expected.sha256,expected.bytes,expected.bytes);
    if(typeof module.default!=='function')throw Error('Missing compiler factory '+name);
    return module.default;
}
let started=false;
self.onmessage=async({data})=>{
    if(started)return; // one request per worker
    started=true;
    let sequence=0;
    const send=(message,transfer=[])=>self.postMessage({protocol:PROTOCOL,runId:data?.runId,sequence:sequence++,...message},transfer);
    try {
        if(data?.protocol!==PROTOCOL)throw Error('Unsupported Pico 2 worker protocol');
        baseUrl=resolveBase(data.baseUrl);
        if(typeof data.source!=='string'||!data.source.trim()||encoder.encode(data.source).length>65536)
            throw Error('Enter 1 to 65536 UTF-8 bytes of editable C.');
        const manifestBytes=await fetchBytes('assets/manifest.json',262144);
        const manifestHash=await digest(manifestBytes);
        if(data.expectedManifestHash!==manifestHash){
            send({done:true,error:'Asset manifest changed since editor load; retry loading.',errorCode:'MANIFEST_MISMATCH',diagnostics});return;
        }
        const manifest=JSON.parse(new TextDecoder().decode(manifestBytes));
        const board=manifest.pico2;
        if(manifest.version!==2||board?.target!==TARGET)throw Error('Pico 2 board build profile unavailable');
        const scenario=data.scenario,mode=data.mode;
        if(typeof scenario!=='string'||!/^ch[1-9][0-9]*-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scenario)||
            !Object.hasOwn(board.scenarios||{},scenario)||board.scenarios[scenario]!==mode||manifest.scenarios?.[scenario]!==mode||
            !['freertos-browser','concept-model'].includes(mode))throw Error('Unqualified Pico 2 lesson or mode mismatch');
        const token=board.scenarioProfiles?.[scenario];
        const expected=expectedBoardProfile(scenario,mode,manifest.scenarioProfiles?.[scenario]);
        if(!expected||token!==expected||(data.profile!==undefined&&data.profile!==token)||
            Object.keys(board.scenarioProfiles||{}).length!==Object.keys(board.scenarios).length||
            Object.entries(board.scenarios).some(([s,m])=>manifest.scenarios?.[s]!==m||
                !expectedBoardProfile(s,m,manifest.scenarioProfiles?.[s])||
                board.scenarioProfiles?.[s]!==expectedBoardProfile(s,m,manifest.scenarioProfiles?.[s])))
            throw Error('Unqualified Pico 2 scenario/profile mapping');
        const profile=board.profiles?.[token];
        if(await digest(await fetchBytes('pico2-worker.js?v='+manifestHash,131072))!==board.workerSha256)
            throw Error('Pico 2 worker version does not match the generated manifest');
        const [{validateProfile,buildBoardFirmware,boardBuildCommands},{pico2Uf2}]=await Promise.all([
            checkedModule('pico2/build.js',board.builderSha256,131072),
            checkedModule('pico2/uf2.js',board.converterSha256,131072)
        ]);
        validateProfile(profile,token);
        if(JSON.stringify(manifest.buildCommands?.pico2?.[token])!==JSON.stringify(boardBuildCommands(profile)))
            throw Error('Pico 2 build argument metadata mismatch');
        if(board.consoleStartPolicy!==profile.consoleStartPolicy)throw Error('Pico 2 console start policy mismatch');
        const portPatch=board.pins?.portPatch;
        if(portPatch?.file!=='preserve-tick-switch.patch'||!['sha256','originalSha256','patchedSha256'].every(key=>/^[a-f0-9]{64}$/.test(portPatch[key]))||
            (token!=='model'&&profile.portAssemblySha256!==portPatch.patchedSha256))
            throw Error('Pico 2 pinned port source identity mismatch');
        const [headers,runtime,script,compiler,linker,createTcc,createLd]=await Promise.all([
            checkedAsset(manifest,profile.headers,4194304),checkedAsset(manifest,profile.runtime,4194304),
            checkedAsset(manifest,profile.script,1048576),checkedAsset(manifest,'tcc-rv32.wasm',4194304),
            checkedAsset(manifest,'ld-new.wasm',16777216),factory(manifest,'tcc-rv32.mjs'),factory(manifest,'ld.mjs')
        ]);
        const headerText=JSON.parse(new TextDecoder().decode(headers))[profile.configPath];
        if(typeof headerText!=='string'||await digest(encoder.encode(headerText))!==profile.configSha256)
            throw Error('Pico 2 fixed build configuration integrity failure');
        const sourceHash=await digest(encoder.encode(data.source));
        const configHash=profile.configSha256;
        const identity={protocol:PROTOCOL,target:TARGET,scenario,mode,profile:token,sourceHash,manifestHash,configHash};
        const buildHash=await digest(encoder.encode(JSON.stringify(identity)));
        const {elf,uf2,entry,loadedBytes}=await buildBoardFirmware({source:data.source,profile,token,
            bytes:{headers,runtime,script,compiler,linker},createTcc,createLd,convert:pico2Uf2,log,
            progress:progress=>send({progress})});
        const [elfSha256,uf2Sha256]=await Promise.all([digest(elf),digest(uf2)]);
        send({done:true,target:TARGET,profile:token,kernelLinked:token!=='model',consoleStartPolicy:profile.consoleStartPolicy,sourceHash,configHash,manifestHash,
            identity,buildHash,elfSha256,uf2Sha256,elf,uf2,entry,loadedBytes,diagnostics,physicalExecutionVerified:false},
            [elf.buffer,uf2.buffer]);
    }catch(error){send({done:true,error:String(error),diagnostics});}
};
