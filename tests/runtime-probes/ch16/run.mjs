// Independent real browser/runtime and same-source board compiler qualification.
// Uses an already generated unchanged course stage, never a fabricated manifest.
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
if(!base.pathname.endsWith('/'))base.pathname+='/';
const evidence=process.env.PROBE_SOURCE_EVIDENCE;
// Historical prequalification did not yet have Chapter 16 lesson routes.
// Reproduce it only by explicit option; current candidates must expose the
// correct canonical routes rather than silently falling back.
const historical=process.argv[3]==='--historical-baseline';
if(process.argv.length>4||(process.argv[3]&&!historical))
    throw Error('usage: node run.mjs STAGE_URL [--historical-baseline]');
const work=await mkdtemp(join(tmpdir(),'ch16-reference-'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const edit=(source,edits)=>Object.entries(edits).reduce((s,[name,value])=>{
    const p=new RegExp('^#define '+name+' [0-9]+$','m');assert.match(s,p);return s.replace(p,'#define '+name+' '+value);
},source);
const actual='freertos-browser',model='concept-model';
const fixtures={
    utilization:{file:'utilization.c',keys:['HIGH_PERIOD','HIGH_DEMAND','HIGH_DEADLINE','LOW_PERIOD','LOW_DEMAND','LOW_DEADLINE','HORIZON'],defaults:[5,2,5,7,4,7,35],cases:[
        ['baseline',{}],['named',{LOW_DEMAND:3}],['equality',{LOW_DEMAND:3,LOW_DEADLINE:5}],
        ['period-transfer',{HIGH_PERIOD:6}],['overload',{HIGH_DEMAND:3,LOW_DEMAND:5}],
        ['due-unfinished',{HORIZON:7}],['right-censored',{HORIZON:6}],
        ['high-saturates',{HIGH_PERIOD:2,HIGH_DEMAND:2,HIGH_DEADLINE:2,HORIZON:12}],
        ['unseen-unequal-constrained',{HIGH_PERIOD:4,HIGH_DEMAND:2,HIGH_DEADLINE:3,LOW_PERIOD:9,LOW_DEMAND:4,LOW_DEADLINE:8,HORIZON:32}],
        ['invalid-period',{HIGH_PERIOD:0}],['invalid-demand',{HIGH_DEMAND:0}],
        ['invalid-horizon',{HORIZON:61}],['invalid-deadline',{LOW_DEADLINE:0}]
    ]},
    jitter:{file:'jitter.c',keys:['HIGH_PERIOD','HIGH_DEMAND','HIGH_DEADLINE','HIGH_JITTER','LOW_PERIOD','LOW_DEMAND','LOW_DEADLINE','LOW_JITTER','LOW_BLOCKING'],defaults:[5,2,5,1,8,2,7,1,1],cases:[
        ['baseline',{}],['named',{HIGH_JITTER:0}],['no-blocking',{LOW_BLOCKING:0}],['no-own-jitter',{LOW_JITTER:0}],
        ['higher-jitter',{HIGH_JITTER:2}],['early-budget-fail',{LOW_BLOCKING:5,LOW_DEADLINE:4}],
        ['high-budget-fail',{HIGH_DEMAND:4,HIGH_DEADLINE:4}],
        // The lower recurrence can pass arithmetically despite H violating
        // its nominal budget and non-overlapping-job premise. Do not
        // interpret these two per-recurrence results as system certification.
        ['unseen-overlap-premise',{HIGH_PERIOD:3,HIGH_DEMAND:2,HIGH_DEADLINE:3,HIGH_JITTER:2,LOW_PERIOD:7,LOW_DEMAND:1,LOW_DEADLINE:7,LOW_JITTER:0,LOW_BLOCKING:0}],
        ['invalid-period',{HIGH_PERIOD:0}],['invalid-high-jitter',{HIGH_JITTER:5}],
        ['invalid-own-jitter',{LOW_JITTER:-1}],['invalid-blocking',{LOW_BLOCKING:-1}]
    ]}
};
const cc=spawnSync('gcc',['-std=c11','-O2','-Wall','-Wextra','-Werror',fileURLToPath(new URL('model-reference.c',import.meta.url)),'-o',join(work,'oracle')],{encoding:'utf8'});
assert.equal(cc.status,0,cc.stderr);
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE||undefined,args:['--no-sandbox']});
let runs=0,boardRuns=0;
const elfs=new Set(),boardElfs=new Set();
try{
    const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
    await page.goto(base.href);
    const resp=await context.request.get(new URL('assets/manifest.json',base).href);assert(resp.ok());
    const bytes=await resp.body(),manifest=JSON.parse(bytes),manifestHash=sha(bytes);
    const scenarios=historical?{
        observed:'ch1-first-run',utilization:'ch2-polling-superloop',jitter:'ch2-polling-superloop',
    }:{
        observed:'ch16-observed-response-and-blocking',
        utilization:'ch16-utilization-and-response-calculator',
        jitter:'ch16-blocking-and-release-jitter-calculator',
    };
    for(const [kind,scenario] of Object.entries(scenarios)){
        const mode=kind==='observed'?actual:model, boardProfile=mode===actual?'actual':'model';
        assert.equal(manifest.scenarios[scenario],mode);
        assert.deepEqual(manifest.scenarioProfiles[scenario],[mode]);
        assert.equal(manifest.pico2.scenarios[scenario],mode);
        assert.equal(manifest.pico2.scenarioProfiles[scenario],boardProfile);
    }
    assert.equal(manifest.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');
    async function run(kind,name,source,mode,board=false,invalid=false){
        const scenario=scenarios[kind],token=mode===actual?'actual':'model';
        const req={protocol:1,runId:1,scenario,mode,profileId:mode,profile:token,source,expectedManifestHash:manifestHash,baseUrl:base.href};
        const r=await page.evaluate(async({url,req,board})=>await new Promise((resolve,reject)=>{
            const w=new Worker(url,{type:'module'}),timer=setTimeout(()=>{w.terminate();reject(Error('timeout'));},60000);
            w.onmessage=e=>{if(!e.data.done)return;clearTimeout(timer);w.terminate();let value=e.data;
                if(board&&value.elf){value.elf=Array.from(value.elf);value.uf2=Array.from(value.uf2);}resolve(value);};
            w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message));};w.postMessage(req);
        }),{url:new URL((board?'pico2-worker.js':'worker.js')+'?v='+manifestHash,base).href,req,board});
        const common={sourceHash:sha(source),manifestHash},identity=board?
            {protocol:1,target:'rp2350-riscv',scenario,mode,profile:token,...common,configHash:manifest.pico2.profiles[token].configSha256}:
            {protocol:1,scenario,mode,profileId:mode,...common,configHash:manifest.profiles[mode].configSha256};
        assert.deepEqual(r.identity,identity,JSON.stringify(r.error||r.diagnostics));
        assert.equal(r.buildHash,sha(JSON.stringify(identity)));
        assert.equal(r.kernelLinked,mode===actual);
        if(board){
            assert.equal(r.physicalExecutionVerified,false);assert.equal(r.consoleStartPolicy,'wait-for-usb-cdc-dtr');
            const elf=Buffer.from(r.elf),uf2=Buffer.from(r.uf2);
            assert.equal(sha(elf),r.elfSha256);assert.equal(sha(uf2),r.uf2Sha256);
            assert.equal(elf.readUInt16LE(18),243);
            if(evidence){
                const dir=join(evidence,'board',name);await mkdir(dir,{recursive:true});
                await writeFile(join(dir,'lesson.c'),source);await writeFile(join(dir,'firmware.elf'),elf);await writeFile(join(dir,'firmware.uf2'),uf2);
                delete r.elf;delete r.uf2;await writeFile(join(dir,'receipt.json'),JSON.stringify(r,null,2));
            }
            boardElfs.add(r.elfSha256);boardRuns++;
        }else{
            assert.equal(r.status,invalid?2:1,JSON.stringify(r));assert.equal(r.error,invalid?8:0);
            assert.equal(r.profileId,mode);assert.equal(r.stdoutBytes,Buffer.byteLength(r.stdout));
            assert.equal(r.truncated,false);assert.equal(r.stdoutTruncated,false);
            assert(r.stepCount>0&&r.stepCount<r.stepLimit);
            assert.deepEqual(r.linkedObjects,manifest.profiles[mode].objects);
            if(mode===actual)assert.equal(r.kernelRevision,manifest.kernelRevision);
            else assert(!r.events.some(e=>[1,41,42].includes(e[0])));
            if(evidence){await mkdir(evidence,{recursive:true});await writeFile(join(evidence,name+'.c'),source);await writeFile(join(evidence,name+'.json'),JSON.stringify(r,null,2));}
            elfs.add(r.elfHash);runs++;
        }
        return r;
    }
    const src=await readFile(new URL('observed.c',import.meta.url),'utf8');
    for(const [hold,limit] of [[4,100000],[2,100000],[3,100000],[5,100000],[4,1],[2,1]]){
        const name='hold-'+hold+'-'+limit,source=edit(src,{HOLD_END_TICK:hold,WORK_LIMIT:limit});
        const r=await run('observed',name,source,actual);
        const reached=limit===1?0:1,end=hold+reached,due=4;
        const rows=k=>r.events.filter(e=>e[0]===k),idx=e=>r.events.indexOf(e);
        assert.deepEqual(rows(254),[[254,2,1,1]]);
        assert.deepEqual(rows(251),[[251,1,0,1],[251,2,1,1],[251,1,hold,2],[251,2,hold,2]]);
        assert.deepEqual(rows(252),[[252,1,0,1],[252,2,hold,1]]);
        assert.deepEqual(rows(253),[[253,2,hold,1],[253,1,end,1]]);
        assert.deepEqual(rows(258),[[258,1,2,1]]);
        assert.deepEqual(rows(259),[[259,1,3,hold===2?1:2],[259,2,2,0]]);
        assert.deepEqual(rows(255),[[255,1,hold,limit],[255,2,end,reached]]);
        assert.equal(rows(256).length,1);assert.equal(rows(256)[0][3],reached);
        const n=rows(256)[0][2];assert(reached?n<limit&&n>0:n===limit);
        const origin=rows(257)[0][2];
        const high=rows(42).find(e=>e[3]===3)[1],low=rows(42).find(e=>e[3]===1)[1];
        assert(rows(1).some(e=>e[1]===low&&e[2]===origin));
        const highSelect=rows(1).find(e=>e[1]===high&&e[2]===origin+hold&&idx(e)>idx(rows(251)[2]));
        assert(highSelect&&idx(highSelect)<idx(rows(252)[1]));
        assert.deepEqual(r.events.at(-2),[90,0,origin+9,0]);
        assert.deepEqual(r.events.at(-1),[100,reached,end,origin+9]);
        if(reached)assert(r.stdout.includes('completion='+end+' response nominal='+(end-1)+' actual='+(end-1)+' miss='+Number(end>due)));
        else {assert(r.stdout.includes('guard exhausted; response incomplete'));assert(!r.stdout.includes('completion='));}
        console.log('ACTUAL',name,r.elfHash,r.stdout.trim().replaceAll('\n',' | '));
        await run('observed',name,source,actual,true);
    }
    for(const [kind,f] of Object.entries(fixtures)){
        const template=await readFile(new URL(f.file,import.meta.url),'utf8');
        for(const [key,edits] of f.cases){
            const values=f.keys.map((k,i)=>edits[k]??f.defaults[i]),name=kind+'-'+key,source=edit(template,edits);
            const host=spawnSync(join(work,'oracle'),[kind,...values.map(String)],{encoding:'utf8'});
            assert.equal(host.status,key.startsWith('invalid')?1:0,host.stderr);
            const r=await run(kind,name,source,model,false,host.status===1);
            assert.equal(r.stdout,host.stdout,name);
            const expect=[];let step=0;
            for(const line of host.stdout.trim().split('\n')){
                const [op,...raw]=line.split(' '),v=raw.map(Number);
                if(kind==='utilization'){
                    if(op==='R')expect.push([260,v[0],v[1],v[3]]);
                    else if(op==='J')expect.push([261,v[0],v[1],v[2]]);
                    else if(op==='S')expect.push([262,...v]);
                    else if(op==='C')expect.push([263,...v]);
                    else if(op==='F')expect.push([264,...v]);
                    else if(op==='SUM')expect.push([100,v[1],v[2],values[6]]);
                }else{
                    if(op==='R')expect.push([267,step++,v[1],v[3]]);
                    else if(op==='R-final')expect.push([268,v[0],v[2],v[4]]);
                }
            }
            if(kind==='jitter'&&host.status===0)expect.push([100,0,0,0]);
            assert.deepEqual(r.events,expect,name);
            if(host.status===1){assert.equal(r.completionReason,'main-return');assert.equal(r.exitCode,1);}
            else assert.equal(r.completionReason,'capture-terminal');
            console.log('MODEL',name,r.elfHash,r.stdout.trim().split('\n').filter(s=>s.startsWith('U ')||s.startsWith('R-final')||s.startsWith('SUM')||s.startsWith('INVALID')).join(' | '));
            if(host.status===0)await run(kind,name,source,model,true);
        }
    }
    assert.equal(runs,31);assert.equal(boardRuns,23);
    assert.equal(elfs.size,runs);assert.equal(boardElfs.size,boardRuns);
    console.log('PASS',runs,'genuine runtime C variants (6 actual, 25 model incl invalid),',boardRuns,'same-source board builds; physical unverified');
}finally{await browser.close();await rm(work,{recursive:true,force:true});}
