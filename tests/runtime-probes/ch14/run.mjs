// Independent actual bounded liveness/overload probes, not lesson applications.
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
const actual='freertos-browser';
const evidence=process.env.PROBE_BOARD_EVIDENCE;
try {
    const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();
    const response=await context.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());
    const bytes=await response.body(),manifest=JSON.parse(bytes),expectedManifestHash=digest(bytes);
    await page.goto(base.href);
    const elfs=new Set(),uf2s=new Set();let runs=0;
    async function invoke(code,board=false) {
        const scenario='ch1-first-run',profile=actual;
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
            assert.equal(result.status,1,JSON.stringify(result));assert.equal(result.error,0);assert.equal(result.kernelLinked,true);
            assert.equal(result.profileId,profile);assert.equal(result.truncated,false);
            assert.equal(result.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');
            assert.deepEqual(result.linkedObjects,manifest.profiles[profile].objects);
            assert.equal(result.linkedObjects.some(o=>o.endsWith('timers.o')),false);
            assert(result.stepCount>0&&result.stepCount<result.stepLimit);assert.deepEqual(result.events.at(-2),[90,0,result.events.at(-1)[3],0]);assert.equal(result.events.at(-1)[0],100);assert.equal(result.stdoutBytes,Buffer.byteLength(result.stdout));
            elfs.add(result.elfHash);runs++;
        }return result;
    }
    const has=(r,expected)=>{for(const line of expected)assert(r.stdout.split('\n').includes(line),r.stdout+'\nExpected '+line);};
    const rows=(r,kind)=>r.events.filter(e=>e[0]===kind);
    const at=(r,e)=>r.events.indexOf(e);
    const handle=(r,tag)=>rows(r,40).find(e=>e[2]===tag)[1];
    const lockCases=[[0,3,5],[1,3,5],[0,3,2],[1,3,2],[0,2,2],[0,4,4]];
    for(const [order,aWait,bWait] of lockCases){
        const code=await source('lock-order.c',{LOCK_ORDER:order,A_SECOND_WAIT:aWait,B_SECOND_WAIT:bWait});
        const r=await invoke(code),ops=new Map();
        for(const e of rows(r,200)){const [,id,resource,packed]=e;ops.set(id,{resource,give:Math.floor(packed/100),wait:packed%100,args:e});}
        for(const e of rows(r,201))ops.get(e[1]).call=e;
        for(const e of rows(r,202))ops.get(e[1]).ret=e;
        const aSuccess=Number(order===1||bWait<aWait),bSuccess=Number(order===1||bWait>=aWait),end=order?2:2+Math.min(aWait,bWait);
        assert.deepEqual(r.events.at(-1),[100,aSuccess,bSuccess,12]);
        assert.equal(ops.size,6+aSuccess+bSuccess);
        for(const [tag,first,success,wait] of [[1,1,aSuccess,aWait],[2,order?1:2,bSuccess,bWait]]){
            const second=3-first,ordered=[...ops.values()].filter(o=>Math.floor(o.args[1]/100)===tag);
            assert.deepEqual(ordered.map(o=>[o.resource,o.give,o.ret[3]]),[[first,0,1],[second,0,success],...(success?[[second,1,1]]:[]),[first,1,1]]);
            assert.deepEqual([ordered[0].wait,ordered[1].wait],[8,wait]);
            assert.equal(ordered[0].call[2],tag===1?0:1);
            assert.equal(ordered[0].ret[2],tag===1?0:order?2:1);
            assert.equal(ordered[1].call[2],2);assert.equal(ordered[1].ret[2],end);
            assert(ordered.every(o=>at(r,o.args)<at(r,o.call)&&at(r,o.call)<at(r,o.ret)));
            assert(ordered.slice(1).every((o,i)=>at(r,ordered[i].ret)<at(r,o.call)));
        }
        assert.deepEqual(rows(r,61),[1,2].map(tag=>[61,handle(r,tag),3,2]));
        // For opposite-order starts both first take returns precede the
        // other's second call. These brackets prove the bounded wait cycle,
        // not the kernel's hidden ownership transition instant.
        if(!order){
            assert(at(r,ops.get(101).ret)<at(r,ops.get(202).call));
            assert(at(r,ops.get(201).ret)<at(r,ops.get(102).call));
            const failed=ops.get(aSuccess?202:102),recovery=ops.get(aSuccess?102:202),give=ops.get(aSuccess?203:103);
            assert(at(r,failed.ret)<at(r,give.call)&&at(r,give.call)<at(r,recovery.ret));
        }else assert(at(r,ops.get(104).call)<at(r,ops.get(201).ret));
        has(r,[`completed A=${aSuccess} B=${bSuccess} total=${aSuccess+bSuccess} final=1/1`]);
        await invoke(code,true);console.log('PASS lock',order,aWait,bWait,r.elfHash,r.stepCount);
    }
    for(const [mode,gap] of [[0,1],[1,1],[2,1],[1,2]]){
        const code=await source('retry.c',{RETRY_MODE:mode,RETRY_GAP:gap});
        const r=await invoke(code),success=Number(mode!==0),highEnd=mode===0?6:mode===2?2:gap===1?3:4;
        const first=rows(r,210).find(e=>e[1]===1),low=rows(r,210).find(e=>e[1]===2);
        assert.deepEqual(first,[210,1,0,mode]);assert.deepEqual(low,[210,2,mode===0?6:0,0]);
        assert.deepEqual(rows(r,211),[[211,1,highEnd,success]]);
        const attempt=rows(r,212)[0];assert(attempt[2]>0&&attempt[2]<=100000);
        if(mode!==0)assert.deepEqual(attempt,[212,1,mode===2?1:gap===1?4:3,mode===2?0:highEnd]);
        else assert.equal(attempt[3],5);
        assert.deepEqual(rows(r,213),[[213,2,mode===0?6:2,0]]);
        assert.deepEqual(rows(r,214),[[214,2,mode===0?6:2,1]]);
        assert.deepEqual(r.events.at(-1),[100,success,1-success,9]);
        if(mode===0){
            assert.deepEqual(rows(r,61),[1,3].map(t=>[61,handle(r,2),t,1]));
            assert(at(r,rows(r,211)[0])<at(r,low));
        }else assert(at(r,rows(r,213)[0])<at(r,rows(r,211)[0]));
        has(r,[`mode=${mode} attempts=${attempt[2]} first=0 last=${attempt[3]} high-end=${highEnd} success=${success}`,
            `low-start=${mode===0?6:0} give-call=${mode===0?6:2} give-return=${mode===0?6:2} accepted=1 final=${1-success}`]);
        await invoke(code,true);console.log('PASS retry',mode,gap,r.elfHash,r.stepCount);
    }
    for(const [policy,gap,expected,accepted] of [
        [0,1,[1,2,5],[1,1,0,0,1]],[1,1,[1,4,5],[1,1,1,1,1]],
        [0,2,[1,2,3,5],[1,1,1,0,1]],[1,2,[1,2,4,5],[1,1,1,1,1]],
        [0,3,[1,2,3,4,5],[1,1,1,1,1]],[1,3,[1,2,3,4,5],[1,1,1,1,1]]
    ]){
        const code=await source('latest.c',{OVERLOAD_POLICY:policy,PRODUCER_GAP:gap}),r=await invoke(code);
        const n=accepted.reduce((a,b)=>a+b,0);
        assert.deepEqual(rows(r,220),accepted.map((_,i)=>[220,i+1,i*gap,101+i]));
        assert.deepEqual(rows(r,221),accepted.map((value,i)=>[221,i+1,i*gap,value]));
        assert.deepEqual(rows(r,222),accepted.map((_,i)=>[222,i+1,0,999]));
        assert.deepEqual(rows(r,223),Array.from({length:6},(_,i)=>[223,i+1,i*3,Number(i<expected.length)]));
        assert.deepEqual(rows(r,224),expected.map((seq,i)=>[224,i+1,seq,100+seq]));
        for(const e of rows(r,224)){
            const offered=rows(r,220).find(o=>o[1]===e[2]),returned=rows(r,221).find(o=>o[1]===e[2]);
            assert(at(r,offered)<at(r,returned)&&at(r,returned)<at(r,e)&&returned[3]===1);
        }
        assert.deepEqual(r.events.at(-1),[100,n,expected.length,17]);
        has(r,[`accepted=${n} received=${expected.length} missing=${5-expected.length} final=0`]);
        for(const [i,seq] of expected.entries())has(r,[`receive${seq} tick=${i*3} value=${100+seq}`]);
        await invoke(code,true);console.log('PASS snapshot',policy,gap,r.elfHash,r.stepCount);
    }
    assert.equal(runs,16);assert.equal(elfs.size,16);assert.equal(uf2s.size,16);
    console.log('PASS 16 actual browser runs and 16 distinct same-source board builds; physical execution not tested');
}finally{await browser.close();}
