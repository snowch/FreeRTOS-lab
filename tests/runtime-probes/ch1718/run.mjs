// Original independent logical models on the already-qualified standalone
// target. No actual tickless/SMP capability, power or hardware execution.
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
if(!base.pathname.endsWith('/'))base.pathname+='/';
const evidence=process.env.PROBE_SOURCE_EVIDENCE;
const work=await mkdtemp(join(tmpdir(),'ch1718-ref-'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const model='concept-model',scenario='ch2-polling-superloop';
const edit=(source,keys,values)=>keys.reduce((s,key,i)=>{
    const p=new RegExp('^#define '+key+' [0-9]+$','m');assert.match(s,p);
    return s.replace(p,'#define '+key+' '+values[i]);
},source);
const fixtures=[];
const cases=(name,keys,defaults,variants)=>fixtures.push({name,keys,defaults,variants});
let v=[];
for(const mode of [0,1])for(let period=1;period<=4;period++)
    v.push(['m'+mode+'-p'+period,{SERVICE_MODE:mode,POLL_PERIOD:period},mode===0||period===2]);
for(const mode of [0,1])v.push(['wake8-m'+mode,{SERVICE_MODE:mode,WAKE_COST:8},true]);
v.push(['wake-heavy-poll',{POLL_PERIOD:1,ACTIVE_COST:1,SLEEP_COST:1,WAKE_COST:20},true],
       ['wake-heavy-event',{SERVICE_MODE:1,ACTIVE_COST:1,SLEEP_COST:1,WAKE_COST:20},true],
       ['zero-cost',{ACTIVE_COST:0,SLEEP_COST:0,WAKE_COST:0},false],
       ['max-cost',{ACTIVE_COST:20,SLEEP_COST:20,WAKE_COST:20},false],
       ['invalid-mode',{SERVICE_MODE:2},false],['invalid-period',{POLL_PERIOD:0},false],
       ['invalid-active',{ACTIVE_COST:-1},false],['invalid-sleep',{SLEEP_COST:21},false],
       ['invalid-wake',{WAKE_COST:-1},false]);
cases('polling-energy',['SERVICE_MODE','POLL_PERIOD','ACTIVE_COST','SLEEP_COST','WAKE_COST'],[0,2,10,1,3],v);
v=[];
for(let period=5;period<=10;period++){
    v.push(['m0-p'+period,{PERIOD_TICKS:period},period===8]);
    for(const threshold of [1,3,4,7,8,20])
        v.push(['m1-p'+period+'-t'+threshold,{SUPPRESS_IDLE_TICKS:1,PERIOD_TICKS:period,MIN_IDLE_TICKS:threshold},
            (period===8&&[3,4,8].includes(threshold))||(period===5&&threshold===4)||(period===10&&threshold===4)]);
}
v.push(['zero-cost',{SUPPRESS_IDLE_TICKS:1,ACTIVE_COST:0,SLEEP_COST:0,IDLE_TICK_COST:0,WAKE_COST:0},false],
       ['invalid-mode',{SUPPRESS_IDLE_TICKS:2},false],['invalid-period',{PERIOD_TICKS:0},false],
       ['invalid-threshold',{MIN_IDLE_TICKS:0},false],['invalid-threshold-high',{MIN_IDLE_TICKS:21},false],
       ['invalid-cost',{IDLE_TICK_COST:-1},false],['invalid-wake',{WAKE_COST:21},false]);
cases('tick-suppression',['SUPPRESS_IDLE_TICKS','PERIOD_TICKS','MIN_IDLE_TICKS','ACTIVE_COST','SLEEP_COST','IDLE_TICK_COST','WAKE_COST'],
    [0,8,4,10,1,2,3],v);
v=[];
for(const cores of [1,2])for(let h=1;h<=3;h++)for(let l=1;l<=3;l++)
    v.push(['c'+cores+'-h'+h+'-l'+l,{CORE_COUNT:cores,HIGH_AFFINITY:h,LOW_AFFINITY:l},
       (cores===1&&h===1&&l===3)||(cores===2&&((h===1&&[1,3].includes(l))||((h===2||h===3)&&l===1)))]);
v.push(['deadline-equality',{CORE_COUNT:2,DEADLINE:4},true],
       ['max-demand',{HIGH_DEMAND:6,LOW_DEMAND:6,DEADLINE:12},true],
       ['censored-private',{HORIZON:3},false],['overdue-private',{HORIZON:5},false],
       ['invalid-core',{CORE_COUNT:0},false],['invalid-mask',{HIGH_AFFINITY:0},false],
       ['invalid-mask-high',{LOW_AFFINITY:4},false],['invalid-demand',{HIGH_DEMAND:7},false],
       ['invalid-deadline',{DEADLINE:0},false]);
cases('affinity',['CORE_COUNT','HIGH_AFFINITY','LOW_AFFINITY','HIGH_DEMAND','LOW_DEMAND','DEADLINE','HORIZON'],[1,1,3,4,4,5,12],v);
v=[];
for(const depth of [1,2,3])for(const mode of [0,1])for(const start of [1,2,3])
    v.push(['d'+depth+'-a'+mode+'-s'+start,{MAILBOX_DEPTH:depth,ARBITRATION:mode,RECEIVER_START:start},
       (depth===2&&start===1)||(depth===3&&mode===0&&start===1)||(depth===2&&mode===1&&start===2)||(depth===1&&start===1)]);
v.push(['invalid-depth',{MAILBOX_DEPTH:0},false],['invalid-depth-high',{MAILBOX_DEPTH:4},false],
       ['invalid-mode',{ARBITRATION:2},false],['invalid-mode-negative',{ARBITRATION:-1},false],
       ['invalid-start',{RECEIVER_START:0},false],['invalid-start-high',{RECEIVER_START:4},false]);
cases('mailbox',['MAILBOX_DEPTH','ARBITRATION','RECEIVER_START'],[2,0,1],v);
const cc=spawnSync('gcc',['-std=c11','-O2','-Wall','-Wextra','-Werror',fileURLToPath(new URL('model-reference.c',import.meta.url)),'-o',join(work,'oracle')],{encoding:'utf8'});
assert.equal(cc.status,0,cc.stderr);
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE||undefined,args:['--no-sandbox']});
try{
    const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
    await page.goto(base.href);
    const response=await context.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());
    const bytes=await response.body(),manifest=JSON.parse(bytes),manifestHash=sha(bytes);
    assert.deepEqual(manifest.scenarioProfiles[scenario],[model]);assert.equal(manifest.pico2.scenarioProfiles[scenario],'model');
    assert.deepEqual(manifest.profiles[model].objects,['model_start.o','model_support.o','console.o']);
    let runs=0,valid=0,invalid=0,boards=0;
    const boardHashes=new Set(),validHashes=new Set();
    async function invoke(source,board=false){
        const req={protocol:1,runId:1,scenario,mode:model,profileId:model,profile:'model',source,expectedManifestHash:manifestHash,baseUrl:base.href};
        const r=await page.evaluate(async({url,req,board})=>await new Promise((resolve,reject)=>{
            const w=new Worker(url,{type:'module'}),timer=setTimeout(()=>{w.terminate();reject(Error('timeout'));},60000);
            w.onmessage=e=>{if(!e.data.done)return;clearTimeout(timer);w.terminate();let value=e.data;
                if(board&&value.elf){value.elf=Array.from(value.elf);value.uf2=Array.from(value.uf2);}resolve(value);};
            w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message));};w.postMessage(req);
        }),{url:new URL((board?'pico2-worker.js':'worker.js')+'?v='+manifestHash,base).href,req,board});
        const common={sourceHash:sha(source),manifestHash},identity=board?
            {protocol:1,target:'rp2350-riscv',scenario,mode:model,profile:'model',...common,configHash:manifest.pico2.profiles.model.configSha256}:
            {protocol:1,scenario,mode:model,profileId:model,...common,configHash:manifest.profiles[model].configSha256};
        assert.deepEqual(r.identity,identity,JSON.stringify({error:r.error,diagnostics:r.diagnostics}));assert.equal(r.buildHash,sha(JSON.stringify(identity)));
        assert.equal(r.kernelLinked,false);return r;
    }
    for(const f of fixtures){
        const template=await readFile(new URL(f.name+'.c',import.meta.url),'utf8');
        for(const [suffix,edits,board] of f.variants){
            const values=f.keys.map((key,i)=>edits[key]??f.defaults[i]),name=f.name+'-'+suffix;
            const source=edit(template,f.keys,values);
            const host=spawnSync(join(work,'oracle'),[f.name,...values.map(String)],{encoding:'utf8'});
            assert(host.status===0||host.status===1,host.stderr);
            const expected=host.status===0?host.stdout.trim().split('\n').map(row=>row.split(' ').map(Number)):[];
            const r=await invoke(source,false);
            assert.equal(r.stdout,host.stdout,name);assert.deepEqual(r.events,expected,name);
            assert.deepEqual(r.linkedObjects,manifest.profiles[model].objects);assert.equal(r.kernelRevision,null);
            assert.equal(r.profileId,model);assert.equal(r.stdoutBytes,Buffer.byteLength(r.stdout));
            assert.equal(r.truncated,false);assert.equal(r.stdoutTruncated,false);
            assert(r.stepCount>0&&r.stepCount<r.stepLimit);runs++;
            if(host.status===0){
                assert.equal(r.status,1);assert.equal(r.error,0);assert.equal(r.completionReason,'capture-terminal');
                assert.equal(r.events.at(-1)[0],100);assert(!r.events.some(e=>[1,41,42].includes(e[0])));
                valid++;validHashes.add(r.elfHash);
            }else{
                assert.equal(r.status,2);assert.equal(r.error,8);assert.equal(r.completionReason,'main-return');assert.equal(r.exitCode,1);invalid++;
            }
            if(evidence){await mkdir(evidence,{recursive:true});await writeFile(join(evidence,name+'.c'),source);await writeFile(join(evidence,name+'.json'),JSON.stringify(r,null,2));}
            if(board){
                assert.equal(host.status,0);
                const b=await invoke(source,true);
                assert.equal(b.physicalExecutionVerified,false);assert.equal(b.consoleStartPolicy,'wait-for-usb-cdc-dtr');
                const elf=Buffer.from(b.elf),uf2=Buffer.from(b.uf2);
                assert.equal(sha(elf),b.elfSha256);assert.equal(sha(uf2),b.uf2Sha256);assert.equal(elf.readUInt16LE(18),243);
                if(evidence){
                    const d=join(evidence,'board',name);await mkdir(d,{recursive:true});
                    await writeFile(join(d,'lesson.c'),source);await writeFile(join(d,'firmware.elf'),elf);await writeFile(join(d,'firmware.uf2'),uf2);
                    delete b.elf;delete b.uf2;await writeFile(join(d,'receipt.json'),JSON.stringify(b,null,2));
                }
                boards++;boardHashes.add(b.uf2Sha256);
            }
            const summary=expected.filter(e=>e[0]===100||[274,275,276,280,281,286,287,295,296,297].includes(e[0]));
            console.log(host.status===0?'MODEL':'INVALID',name,JSON.stringify(summary),board?'board built':'',r.elfHash);
        }
    }
    assert.equal(runs,fixtures.reduce((n,f)=>n+f.variants.length,0));
    assert.equal(runs,119);assert.equal(valid,92);assert.equal(invalid,27);
    assert.equal(boards,28);assert.equal(boardHashes.size,28);assert(validHashes.size>=50);
    console.log('PASS',runs,'real compiled model variants;',valid,'valid',invalid,'invalid;',boards,'genuine browser board builds;',boardHashes.size,'different UF2; physical power/SMP unverified');
}finally{await browser.close();await rm(work,{recursive:true,force:true});}
