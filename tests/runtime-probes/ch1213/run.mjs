// Independent actual ISR/timer probes, not published lesson applications.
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
const actual='freertos-browser',low='freertos-timers-daemon-1-100hz',high='freertos-timers-daemon-3-100hz';
const evidence=process.env.PROBE_BOARD_EVIDENCE;
try {
    const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();
    const response=await context.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());
    const bytes=await response.body(),manifest=JSON.parse(bytes),expectedManifestHash=digest(bytes);
    await page.goto(base.href);
    const elfs=new Set(),uf2s=new Set();let runs=0;
    async function invoke(code,profile=actual,board=false,scenarioOverride=null) {
        const scenario=scenarioOverride??(board||profile===actual?'ch1-first-run':'timer_probe');
        const req={protocol:1,runId:1,scenario,mode:actual,profileId:profile,source:code,expectedManifestHash,baseUrl:base.href};
        const result=await page.evaluate(async({url,req,board})=>await new Promise((resolve,reject)=>{
            const w=new Worker(url,{type:'module'});const timer=setTimeout(()=>{w.terminate();reject(Error('Probe timed out'));},30000);
            w.onmessage=e=>{const r=e.data;if(!r.done)return;clearTimeout(timer);w.terminate();
                if(board&&r.elf){r.elf=Array.from(r.elf);r.uf2=Array.from(r.uf2);}resolve(r);};
            w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message));};w.postMessage(req);
        }),{url:new URL((board?'pico2-worker.js':'worker.js')+'?v='+expectedManifestHash,base).href,req,board});
        if(scenarioOverride)return result;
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
            assert.equal(result.status,1,JSON.stringify(result));assert.equal(result.error,0);assert.equal(result.kernelLinked,true);
            assert.equal(result.profileId,profile);assert.equal(result.truncated,false);
            assert.equal(result.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');
            assert.deepEqual(result.linkedObjects,manifest.profiles[profile].objects);
            assert.equal(result.linkedObjects.some(o=>o.endsWith('timers.o')),profile!==actual);
            assert(result.stepCount>0&&result.stepCount<result.stepLimit);assert.equal(result.events.at(-2)[0],90);assert.equal(result.events.at(-1)[0],100);
            elfs.add(result.elfHash);runs++;
        }return result;
    }
    const has=(r,expected)=>{for(const line of expected)assert(r.stdout.split('\n').includes(line),r.stdout+'\nExpected '+line);};
    for(const [queue,priority,event,end,depth,burst,first] of [[0,3,2,6,2,3,3],[0,1,2,6,2,3,3],[0,3,4,6,2,3,3],[0,1,2,4,2,3,3],[1,3,2,6,2,3,3],[1,3,2,6,3,3,3],[1,3,2,6,1,3,3],[1,3,2,6,2,2,3],[1,3,2,6,2,3,2]]){
        const code=await source('isr.c',{QUEUE_MODE:queue,WORKER_PRIORITY:priority,EVENT_TICK:event,BACKGROUND_END:end,QUEUE_DEPTH:depth,BURST:burst,FIRST_WAIT:first});
        const r=await invoke(code);const woken=priority===3&&(!queue||first>event)?1:0,workerTick=priority===3?event:end;
        const start=r.events.findIndex(e=>e[0]===91),hookEnd=r.events.findIndex(e=>e[0]===93);
        assert(start>=0&&hookEnd>start);assert.deepEqual(r.events[start],[91,0,event,0]);assert.deepEqual(r.events[hookEnd],[93,0,event,woken]);
        const tag=r.events.find(e=>e[0]===40&&e[2]===1)[1],switchAt=r.events.findIndex((e,i)=>i>hookEnd&&e[0]===1&&e[1]===tag);
        assert(switchAt>hookEnd);assert.equal(r.events[switchAt][2],workerTick);
        if(queue){const count=Math.min(depth,burst),expected=[];let tick=event;
            for(let i=0;i<3;i++)expected.push('receive '+i+'='+(i<count?'1/'+(110+10*i)+'@'+tick:'0/0@'+(tick+=2)));
            has(r,['accepted='+[0,1,2].map(i=>Number(i<count)).join('/')+' final=0',...expected]);
            assert.deepEqual(r.events.filter(e=>e[0]===92),Array.from({length:burst},(_,i)=>[92,i+1,10*(i+1),Number(i<count)]));
        }else has(r,['receive 0=1/0@'+workerTick]);
        assert(r.stdout.includes('hook='+event+' woken='+woken+' worker-start=0'));
        await invoke(code,actual,true);console.log('PASS bounded actual tick-hook',queue,priority,event,end,depth,burst,first,r.elfHash,r.stepCount);
    }
    const timerSource=await readFile(new URL('timers.c',import.meta.url),'utf8');
    for(const [reload,period] of [[1,2],[0,2],[1,3]]){
        const code=await source('timers.c',{AUTO_RELOAD:reload,PERIOD:period});
        const r=await invoke(code,high);const repeat=reload?(period===2?[2,4,6]:[3,6]):[period];
        has(r,['daemon priority=3 queue=3','timer 0 start=0 calls=1 inactive=1','callback 0/0 tick=3 daemon=1',
            'timer 1 start=0 calls='+repeat.length+' inactive=1',...repeat.map((t,i)=>'callback 1/'+i+' tick='+t+' daemon=1')]);
        await invoke(code,actual,true);console.log('PASS actual repeating/one-shot timers',reload,period,r.elfHash,r.stepCount);
    }
    for(const profile of [low,high])for(const end of [6,4,2]){
        const code=await source('timers.c',{LOAD_MODE:1,BACKGROUND_END:end});
        const r=await invoke(code,profile),tick=profile===low?Math.max(3,end):3,worker=Math.max(3,end);
        has(r,['daemon priority='+(profile===low?1:3)+' queue=3','timer 0 start=0 calls=1 inactive=1','callback 0/0 tick='+tick+' daemon=1','worker='+worker+' background='+end]);
        await invoke(code,actual,true);console.log('PASS actual timer callback/deferred worker under load',profile,end,r.elfHash,r.stepCount);
    }
    for(const [wait,count] of [[0,5],[2,5],[0,2]]){
        const code=await source('commands.c',{COMMAND_WAIT:wait,START_COUNT:count});
        const r=await invoke(code,low),accepted=wait?count:Math.min(count,3);
        has(r,['daemon priority=1 queue=3','accepted='+accepted+' callbacks='+accepted]);
        const callbackIds=r.events.filter(e=>e[0]===92).map(e=>e[1]).sort((a,b)=>a-b);
        assert.deepEqual(callbackIds,Array.from({length:accepted},(_,i)=>i));
        await invoke(code,actual,true);console.log('PASS actual timer queue acceptance',wait,count,r.elfHash,r.stepCount);
    }
    const wrong=await invoke(timerSource,actual,false,'timer_probe');assert.match(wrong.error,/Scenario\/profile mismatch/);
    const wrong2=await invoke(timerSource,high,false,'ch1-first-run');assert.match(wrong2.error,/Scenario\/profile mismatch/);
    assert.equal(runs,21);assert.equal(elfs.size,21);
    console.log('PASS '+runs+' actual browser runs and '+uf2s.size+' distinct same-source board builds; physical execution not tested');
}finally{await browser.close();}
