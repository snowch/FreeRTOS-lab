// Independent manual qualification; no lesson-specific runner or results.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {chromium} from 'playwright';
const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
if(!base.pathname.endsWith('/'))base.pathname+='/';
const digest=b=>createHash('sha256').update(b).digest('hex');
const source=async(file,edits)=>{
    let c=await readFile(new URL(file,import.meta.url),'utf8');
    for(const [name,value] of Object.entries(edits)){
        const re=new RegExp('^#define '+name+' [0-9]+$','m');assert.match(c,re);
        c=c.replace(re,'#define '+name+' '+value);
    }return c;
};
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE||undefined,args:['--no-sandbox']});
const actual='freertos-browser'; const evidence=process.env.PROBE_BOARD_EVIDENCE;
try {
    const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();
    const response=await context.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());
    const bytes=await response.body(),manifest=JSON.parse(bytes),expectedManifestHash=digest(bytes);
    await page.goto(base.href);
    const elfs=new Set(),uf2s=new Set();let runs=0;
    async function invoke(code,profile=actual,board=false) {
        const scenario=board?'ch1-first-run':Object.keys(manifest.scenarioProfiles).find(k=>manifest.scenarioProfiles[k].includes(profile));
        assert(scenario);
        const req={protocol:1,runId:1,scenario,mode:actual,profileId:profile,source:code,expectedManifestHash,baseUrl:base.href};
        const result=await page.evaluate(async({url,req,board})=>await new Promise((resolve,reject)=>{
            const w=new Worker(url,{type:'module'});const timer=setTimeout(()=>{w.terminate();reject(Error('Probe timed out'));},30000);
            w.onmessage=e=>{const r=e.data;if(!r.done)return;clearTimeout(timer);w.terminate();
                if(board&&r.elf){r.elf=Array.from(r.elf);r.uf2=Array.from(r.uf2);}resolve(r);};
            w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message));};w.postMessage(req);
        }),{url:new URL((board?'pico2-worker.js':'worker.js')+'?v='+expectedManifestHash,base).href,req,board});
        const common={sourceHash:digest(code),manifestHash:expectedManifestHash};
        const identity=board?{protocol:1,target:'rp2350-riscv',scenario,mode:actual,profile:'actual',...common,
            configHash:manifest.pico2.profiles.actual.configSha256}:
            {protocol:1,scenario,mode:actual,profileId:profile,...common,configHash:manifest.profiles[profile].configSha256};
        assert.deepEqual(result.identity,identity,JSON.stringify(result.error||result.diagnostics));
        assert.equal(result.buildHash,digest(JSON.stringify(identity)));
        if(board){
            assert.equal(result.target,'rp2350-riscv');assert.equal(result.kernelLinked,true);assert.equal(result.physicalExecutionVerified,false);
            const elf=Buffer.from(result.elf),uf2=Buffer.from(result.uf2);
            assert.equal(digest(elf),result.elfSha256);assert.equal(digest(uf2),result.uf2Sha256);
            assert.equal(elf.readUInt16LE(18),243);assert.equal(uf2.readUInt32LE(540),0xe48bff5a);
            if(evidence){const dir=join(evidence,result.uf2Sha256.slice(0,20));await mkdir(dir,{recursive:true});
                await writeFile(join(dir,'lesson.c'),code);await writeFile(join(dir,'firmware.elf'),elf);await writeFile(join(dir,'firmware.uf2'),uf2);}
            uf2s.add(result.uf2Sha256);
        }else {
            assert.equal(result.status,1,JSON.stringify(result));assert.equal(result.error,0);
            assert.equal(result.kernelLinked,true);assert.equal(result.profileId,profile);assert.equal(result.truncated,false);
            assert.equal(result.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');
            assert.deepEqual(result.linkedObjects,manifest.profiles[profile].objects);
            assert(result.linkedObjects.some(o=>o.endsWith('event_groups.o')));assert.equal(result.configHash,manifest.profiles[profile].configSha256);
            assert(result.stepCount>0&&result.stepCount<result.stepLimit);assert.equal(result.events.at(-2)[0],90);assert.equal(result.events.at(-1)[0],100);
            elfs.add(result.elfHash);runs++;
        }return result;
    }
    const has=(r,expected)=>{for(const line of expected)assert(r.stdout.split('\n').includes(line),r.stdout+'\nExpected '+line);};
    for(const [mode,hold,medium,outside] of [[0,3,6,0],[1,3,6,0],[2,3,6,0],[1,3,5,0],[2,4,6,0],[2,4,6,1],[2,3,5,0]]){
        const code=await source('priority.c',{LOCK_MODE:mode,HOLD_TICKS:hold,MEDIUM_END:medium,PREPARE_OUTSIDE:outside});
        const r=await invoke(code);const boost=mode===2&&!outside,lowEnd=boost?hold:medium,high=mode&&!outside?lowEnd:1;
        has(r,['sample 0 base=1 effective='+(boost?3:1)+' state=2',
            'sample 1 base=1 effective='+(boost?3:1)+' state=1','sample 2 base=1 effective=1 state=2',
            'low='+(outside?medium:0)+'..'+lowEnd+' high='+high+'..'+high+' record='+(mode===2?'5/10':'0/0')]);
        const low=r.events.find(e=>e[0]===40&&e[2]===1)[1];
        assert.equal(r.events.some(e=>e[0]===1&&e[1]===low&&e[3]===3),boost);
        assert(r.events.some(e=>e[0]===1&&e[1]===low&&e[2]===lowEnd&&e[3]===(boost?3:1)));
        await invoke(code,actual,true);console.log('PASS inversion',mode,hold,medium,outside,r.elfHash,r.stepCount);
    }
    for(const [bits,clear,burst] of [[0,1,3],[0,0,3],[0,0,4],[0,1,1],[1,3,2],[1,1,2],[1,0,1]]){
        const code=await source('notifications.c',{BITS_MODE:bits,CLEAR:clear,BURST:burst});
        const r=await invoke(code),lines=['offers='+(bits?burst+2:burst)];
        if(bits)lines.push('take 0=1/3@3','take 1=0/0@5','take 2=1/'+(clear===3?1:3)+'@6');
        else {let available=burst,t=3;for(let i=0;i<4;i++){
            if(available){lines.push('take '+i+'=1/'+available+'@'+t);available=clear?0:available-1;}
            else lines.push('take '+i+'=0/0@'+(++t));
        }}
        has(r,lines);await invoke(code,actual,true);console.log('PASS notification',bits,clear,burst,r.elfHash,r.stepCount);
    }
    for(const [shared,all,clear,wait,second] of [[0,1,1,5,0],[0,0,1,5,0],[0,1,0,5,0],[0,1,1,3,0],[1,1,1,5,0],[1,1,0,5,0],[1,1,1,5,1]]){
        const code=await source('event-groups.c',{SHARED:shared,WAIT_ALL:all,CLEAR:clear,WAIT_TICKS:wait,SECOND_SET:second});
        const r=await invoke(code);
        const matched=all&&wait>=4,firstTick=shared?2:all?(matched?4:wait):2;
        const mask=shared?1:matched?3:1,final=shared?(clear?0:1):matched&&clear?0:3;
        has(r,['sets='+(shared?1+second:3)+' final='+final,'H='+mask+'@'+firstTick]);
        if(shared)has(r,['L=1@2 H2='+(clear?(second?'1@4':'0@5'):'1@3')]);
        await invoke(code,actual,true);console.log('PASS event group',shared,all,clear,wait,second,r.elfHash,r.stepCount);
    }
    // All affected actual profile variants genuinely link/run the new group
    // object. These tasks block/park; no preemptive-only assumption here.
    for(const profile of Object.keys(manifest.profiles).filter(p=>p!==actual&&manifest.profiles[p].modeToken===actual)){
        const code=await source('event-groups.c',{SHARED:1,CLEAR:1});
        const r=await invoke(code,profile);has(r,['sets=1 final=0','H=1@2','L=1@2 H2=0@5']);
        console.log('PASS event groups on affected alternate profile',profile,r.elfHash,r.stepCount);
    }
    assert.equal(runs,24);assert.equal(uf2s.size,21);assert.equal(elfs.size,24);
    console.log('PASS 24 genuine linked browser executions, 21 distinct board-target builds; physical execution not tested');
}finally{await browser.close();}
