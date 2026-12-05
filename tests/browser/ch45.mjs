import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,openDisclosure,setTheme} from './console.mjs';

const ACTUAL='freertos-browser', MODEL='concept-model';
const COOP='freertos-cooperative-100hz', NOSLICE='freertos-noslice-100hz', FAST='freertos-preemptive-200hz';
const chapter4=['ready-priority-selection','preemption-at-a-release','equal-priority-time-slicing'];
const chapter5=['tick-quantization','relative-vs-periodic','late-periodic-job','wrap-safe-elapsed','scheduling-time-milestone'];
const profiles={
    [ACTUAL]:[true,true,100], [NOSLICE]:[true,false,100], [COOP]:[false,false,100], [FAST]:[true,true,200],
    [MODEL]:[null,null,null]
};
const allowed={
    [chapter4[0]]:[ACTUAL], [chapter4[1]]:[ACTUAL,COOP], [chapter4[2]]:[ACTUAL,NOSLICE],
    [chapter5[0]]:[ACTUAL,FAST], [chapter5[1]]:[ACTUAL], [chapter5[2]]:[ACTUAL],
    [chapter5[3]]:[MODEL], [chapter5[4]]:[ACTUAL,COOP]
};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const scenario=(ch,id)=>'ch'+ch+'-'+id;
const rows=(r,kind)=>r.events.filter(e=>e[0]===kind);
const range=n=>Array.from({length:n},(_,i)=>i);
const editDefines=(source,edits)=>Object.entries(edits).reduce((s,[name,value])=>{
    const pattern=new RegExp('^#define '+name+' [0-9]+$','gm');
    assert.equal([...s.matchAll(pattern)].length,1,'One exact edit '+name);
    return s.replace(pattern,'#define '+name+' '+value);
},source);
const label=(tag)=>tag===1?'A':'B';
const sortRows=(values)=>values.slice().sort((a,b)=>a[1]-b[1]||a[3]-b[3]||a[2]-b[2]);
const field=(r,kind,tag)=>rows(r,kind).filter(e=>e[1]===tag);
function mapping(r,tag) {
    const found=rows(r,40).filter(e=>e[2]===tag);
    assert.equal(found.length,1,'Exactly one application tag mapping '+tag);
    return found[0][1];
}
function switched(r,tag) {return rows(r,1).filter(e=>e[1]===mapping(r,tag));}
function complete(r) {
    assert.equal(r.status,1); assert.equal(r.error,0); assert.equal(r.truncated,false);
    assert(r.stepCount>0&&r.stepCount<r.stepLimit); assert(r.events.length>0&&r.events.length<r.eventLimit);
    assert.equal(r.events.at(-1)[0],100); assertSealedOutput(r);
}

export async function runCh45Tests(browser,base) {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];
    page.on('request',r=>{const u=new URL(r.url()); if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});
    page.on('pageerror',e=>errors.push(String(e)));
    const local=path=>new URL(path,base).href;
    const editor=page.locator('#code'), profile=page.locator('#profile-select');
    const manifestResponse=await page.request.get(local('assets/manifest.json'));
    assert(manifestResponse.ok());
    const mbytes=await manifestResponse.body(),manifest=JSON.parse(mbytes),mhash=sha(mbytes);
    const sourcesResponse=await page.request.get(local('assets/sources.json')); assert(sourcesResponse.ok());
    const sbytes=await sourcesResponse.body(),sources=JSON.parse(sbytes);
    assert.equal(sha(sbytes),manifest.assets['sources.json'].sha256);
    const baseline=(ch,id)=>{const s=sources['/'+scenario(ch,id)+'.c'];assert.equal(typeof s,'string');return s;};

    function identity(r,source,sc,id) {
        const p=manifest.profiles[id],mode=p.modeToken;
        const expected={protocol:1,scenario:sc,mode,profileId:id,sourceHash:sha(source),manifestHash:mhash,configHash:sha(sources[p.configPath])};
        assert.deepEqual(r.identity,expected); assert.equal(r.profileId,id);assert.equal(r.modeToken,mode);
        assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.buildHash,sha(JSON.stringify(expected)));
        assert.equal(r.kernelLinked,mode===ACTUAL);assert.equal(r.kernelRevision,mode===ACTUAL?'0adc196d4bd52a2d91102b525b0aafc1e14a2386':null);
        assert.equal(r.mode,p.mode);assert.equal(r.timeDomain,p.timeDomain);assert.deepEqual(r.linkedObjects,p.objects);
        assert.match(r.elfHash,/^[a-f0-9]{64}$/);
        if(mode===MODEL) assert(!r.events.some(row=>[1,41,42].includes(row[0])),'No kernel hooks in independent model');
    }
    async function ready(){await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');}
    async function open(ch,id,restore=false){
        await page.goto(local('chapters/'+String(ch).padStart(2,'0')+'/'+id+'/'));await ready();
        assert.equal(await page.locator('#scenario').inputValue(),scenario(ch,id));
        assert.deepEqual(manifest.scenarioProfiles[scenario(ch,id)],allowed[id]);
        assert.deepEqual(await profile.locator('option').evaluateAll(o=>o.map(e=>e.value)),allowed[id]);
        assert.equal(await profile.inputValue(),allowed[id][0]);
        assert.equal(await page.locator('#profile-field').isVisible(),allowed[id].length>1);
        if(restore){await editorTools(page);await page.click('#reset');}
        assert.equal(await editor.inputValue(),baseline(ch,id));
    }
    async function clear(){assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function select(id){
        const before=await editor.inputValue();if(await profile.inputValue()!==id){await profile.selectOption(id);await clear();}
        assert.equal(await profile.inputValue(),id);assert.equal(await editor.inputValue(),before,'Profile switch never overwrites learner draft');
    }
    async function set(source){await editor.fill(source);await clear();}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function check(ch,id,edits,pid,oracle,summary) {
        await select(pid);const src=editDefines(baseline(ch,id),edits);await set(src);
        const r=await run();complete(r);identity(r,src,scenario(ch,id),pid);oracle(r);
        assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');
        assert(await page.locator('#trace-table tbody tr').count()>=4);
        return r;
    }
    async function setup(id){await editorTools(page);const heading=page.locator('#setup-heading');if(!await heading.locator('xpath=..').evaluate(e=>e.open))await heading.click();const content=await page.locator('#config-files').textContent();const p=manifest.profiles[id];assert(content.includes(p.configSha256),'Current selected config digest visible');assert(content.includes(sources[p.configPath]),'Exact selected fixed config text visible');return content;}
    async function download(selector){const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());}
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}

    try {
        // Fixed profiles are separate actual pinned kernel builds, not merely
        // renamed labels. All config and linked asset digests are manifest-bound.
        for(const [id,[preemption,slicing,tickRateHz]] of Object.entries(profiles)) {
            const p=manifest.profiles[id];assert.equal(p.preemption,preemption);assert.equal(p.timeSlicing,slicing);assert.equal(p.tickRateHz,tickRateHz);
            assert.equal(p.modeToken,id===MODEL?MODEL:ACTUAL);assert.equal(p.configSha256,sha(sources[p.configPath]));
            assert(p.setupPaths.includes(p.configPath));
            for(const object of p.objects)assert.match(manifest.assets[object].sha256,/^[0-9a-f]{64}$/);
            if(id===MODEL){assert.equal(p.timerIncrementsPerTick,null);continue;}
            const text=sources[p.configPath];
            for(const [macro,value] of [['configUSE_PREEMPTION',Number(preemption)],['configUSE_TIME_SLICING',Number(slicing)],['configTICK_RATE_HZ',tickRateHz],['INCLUDE_xTaskDelayUntil',1]])
                assert.match(text,new RegExp('^#define\\s+'+macro+'\\s+\\(?'+value+'\\)?(?:\\s|$)','m'));
            assert.equal(p.timerIncrementsPerTick,1_000_000/tickRateHz);
        }
        for(const id of [NOSLICE,COOP,FAST]){
            assert.notEqual(manifest.profiles[id].configSha256,manifest.profiles[ACTUAL].configSha256);
            for(const object of manifest.profiles[id].objects.filter(n=>n!=='console.o'))assert(!manifest.profiles[ACTUAL].objects.includes(object),'Separate profile object paths');
        }
        const objectHash=(id,name)=>manifest.assets[manifest.profiles[id].objects.find(n=>n===name||n.endsWith('/'+name))].sha256;
        assert.equal(new Set([ACTUAL,NOSLICE,COOP].map(id=>objectHash(id,'tasks.o'))).size,3,'Actual scheduler object differs with scheduling policy');
        assert.notEqual(objectHash(ACTUAL,'port.o'),objectHash(FAST,'port.o'),'Fast timer uses separately built actual port');
        for(const sc of ['starter','ch1-first-run','ch2-polling-superloop','ch3-busy-wait-or-block']) assert.deepEqual(manifest.scenarioProfiles[sc],[manifest.scenarios[sc]]);

        // Ready states are sampled actual RTOS API values, not inferred from
        // a synthetic timeline; equal-priority first choice is not prescribed.
        await open(4,chapter4[0]);
        function readyOracle(ap,bp){return r=>{
            const samples=rows(r,61);assert.deepEqual(samples,[[61,mapping(r,1),0,1],[61,mapping(r,2),0,1]]);
            const order=rows(r,63).map(e=>e[1]);assert.deepEqual([...order].sort(),[1,2]);
            if(ap!==bp)assert.deepEqual(order,ap>bp?[1,2]:[2,1]);
            assert.deepEqual(rows(r,63),order.map(tag=>[63,tag,0,1]));
            assert.equal(r.stdout,`A priority ${ap}; sampled Ready at tick 0\nB priority ${bp}; sampled Ready at tick 0\nFirst checkpoint: ${label(order[0])} at tick 0\nSecond checkpoint: ${label(order[1])} at tick 0\n`);
            for(const tag of order){assert(switched(r,tag).some(e=>e[2]===0&&e[3]===(tag===1?ap:bp)));}
            assert.deepEqual(r.events.at(-1),[100,2,2,1]);
        };}
        let previous;
        for(const [edits,ap,bp] of [[{},2,1],[{B_PRIORITY:3},2,3],[{B_PRIORITY:2},2,2],[{A_PRIORITY:1,B_PRIORITY:3},1,3]]){
            const r=await check(4,chapter4[0],edits,ACTUAL,readyOracle(ap,bp),'scheduling-summary');
            if(previous)assert.notEqual(r.elfHash,previous.elfHash);previous=r;
        }

        await open(4,chapter4[1]);
        function releaseOracle(work,coop){return r=>{
            const low=range(3).map(i=>({release:i*4,start:i*4,finish:i*4+work}));
            const high=range(3).map(i=>{const release=2+i*4,start=coop?Math.max(release,low[i].finish):release;return {release,start,finish:start};});
            const expected=low.flatMap((j,i)=>[[63,1,j.start,10*(i+1)+1],[63,1,j.finish,10*(i+1)+2]])
                .concat(high.flatMap((j,i)=>[[63,2,j.start,10*(i+1)+1],[63,2,j.finish,10*(i+1)+2]]));
            assert.deepEqual(sortRows(rows(r,63)),sortRows(expected));
            assert.equal(r.stdout,'Capture origin tick 0; job times are offsets in ticks\n'+
                low.map((j,i)=>`Low job ${i+1}: release ${j.release}, start ${j.start}, finish ${j.finish}\n`).join('')+
                high.map((j,i)=>`High job ${i+1}: release ${j.release}, start ${j.start}, finish ${j.finish}, response ${j.finish-j.release} tick${j.finish-j.release===1?'':'s'}\n`).join(''));
            for(const j of high)assert(switched(r,2).some(e=>e[2]===j.start&&e[3]===3),'Actual high dispatch at observed start');
            assert.deepEqual(r.events.at(-1),[100,3,3,12]);
        };}
        const defaultRelease=await check(4,chapter4[1],{},ACTUAL,releaseOracle(3,false),'scheduling-summary');
        const coopRelease=await check(4,chapter4[1],{},COOP,releaseOracle(3,true),'scheduling-summary');
        assert.equal(coopRelease.sourceHash,defaultRelease.sourceHash);assert.notEqual(coopRelease.configHash,defaultRelease.configHash);assert.notEqual(coopRelease.buildHash,defaultRelease.buildHash);assert.notEqual(coopRelease.elfHash,defaultRelease.elfHash);
        for(const work of [1,2]) for(const pid of [ACTUAL,COOP]) await check(4,chapter4[1],{LOW_WORK_TICKS:work},pid,releaseOracle(work,pid===COOP),'scheduling-summary');
        const unseen=baseline(4,chapter4[1]).replace('response %u %s','observed response %u %s');assert.notEqual(unseen,baseline(4,chapter4[1]));
        await select(COOP);await set(unseen);const changed=await run();complete(changed);identity(changed,unseen,scenario(4,chapter4[1]),COOP);assert(changed.stdout.includes('observed response 1 tick'));assert.deepEqual(rows(changed,63),rows(coopRelease,63));

        await open(4,chapter4[2]);
        function sliceOracle(ap,bp,slicing){return r=>{
            const logs=[1,2].map(tag=>{
                const own=field(r,63,tag);const first=own.filter(e=>e[3]===0),finish=own.filter(e=>e[3]===2),ticks=own.filter(e=>e[3]===1).map(e=>e[2]);
                assert.equal(first.length,1);assert.equal(finish.length,1);assert.equal(finish[0][2],4);
                assert(ticks.every((t,i)=>t>=first[0][2]&&t<4&&(i===0||t>ticks[i-1])));
                assert(switched(r,tag).some(e=>e[2]===first[0][2]&&e[3]===(tag===1?ap:bp)));
                return {tag,first:first[0][2],finish:finish[0][2],ticks};
            });
            if(ap===bp&&slicing){assert(logs.every(log=>log.ticks.length>0));assert.deepEqual([...new Set(logs.flatMap(log=>log.ticks))].sort(),[0,1,2,3]);}
            else {const first=ap!==bp?(ap>bp?logs[0]:logs[1]):logs.find(log=>log.first===0);assert(first);const other=logs.find(log=>log!==first);assert.equal(first.first,0);assert.deepEqual(first.ticks,[0,1,2,3]);assert.equal(other.first,4);assert.deepEqual(other.ticks,[]);}
            assert.equal(r.stdout,'Capture origin tick 0; busy-loop times are offsets in ticks\n'+`A priority ${ap}; B priority ${bp}\n`+
                logs.map(log=>`${label(log.tag)} first tick ${log.first}\n`+log.ticks.map(t=>`${label(log.tag)} busy-loop checkpoint at tick ${t}\n`).join('')+`${label(log.tag)} finished at tick ${log.finish}\n`).join('')+
                `Busy-loop checkpoints: A ${logs[0].ticks.length}; B ${logs[1].ticks.length}\n`);
            assert.deepEqual(r.events.at(-1),[100,logs[0].ticks.length,logs[1].ticks.length,5]);
        };}
        for(const pid of [ACTUAL,NOSLICE])for(const [edits,ap,bp] of [[{},2,2],[{B_PRIORITY:3},2,3],[{A_PRIORITY:3},3,2],[{A_PRIORITY:1,B_PRIORITY:1},1,1]])await check(4,chapter4[2],edits,pid,sliceOracle(ap,bp,pid===ACTUAL),'scheduling-summary');
        await widths();console.log('PASS Chapter 4 actual ready priority, preemption and equal priority slicing profiles, named and independent source variants');

        // Real kernel macro conversion and actual delay checkpoint on both
        // qualified tick rates. The arithmetic oracle is independent C integer semantics.
        await open(5,chapter5[0]);
        function quantOracle(ms,rate){return r=>{
            const converted=Math.floor(ms*rate/1000),horizon=converted+1;
            assert.deepEqual(rows(r,70),[[70,ms,0,converted]]);
            assert.equal(r.stdout,`Tick rate: ${rate} Hz\nRequested delay: ${ms} ms -> ${converted} ticks\nWait start: 0, completion: ${converted}, elapsed: ${converted} ticks (${converted?'delay called':'zero ticks; no delay'})\nCapture ended at tick ${horizon}\n`);
            assert.deepEqual(r.events.at(-1),[100,1,converted,horizon]);
        };}
        for(const pid of [ACTUAL,FAST])for(const ms of [25,15,5,20,37])await check(5,chapter5[0],{REQUEST_MS:ms},pid,quantOracle(ms,pid===FAST?200:100),'timing-summary');

        // The remaining timing oracles calculate actual job arrivals,
        // independent nominal phase and positive/past/equality wait behavior.
        function sequentialJobs(work,period,absolute){
            let start=0;
            return work.map((duration,i)=>{
                const planned=i*period,completion=start+duration,target=absolute?planned+period:completion+period;
                const returned=Math.max(completion,target),code=absolute?Number(target>completion):2;
                const job={planned,start,completion,target,returned,code};start=returned;return job;
            });
        }
        function jobLine(prefix,j,i,dueOffset){
            if(dueOffset===null)return `${prefix} ${i+1}: planned ${j.planned}, start ${j.start}, completion ${j.completion}, lateness ${j.start-j.planned}\n`;
            const due=j.planned+dueOffset;
            return `${prefix} ${i+1}: planned ${j.planned}, due ${due}, start ${j.start}, completion ${j.completion}, response ${j.completion-j.planned}, lateness ${j.start-j.planned}, ${j.completion<=due?'on time':'late'}\n`;
        }
        function waitLine(prefix,j,i){return `${prefix} ${i+1}: call ${j.completion}, target ${j.target}, returned ${j.returned}, result ${j.code===2?'void':j.code?'pdTRUE':'pdFALSE'}\n`;}
        const interval=jobs=>jobs.slice(1).map((j,i)=>j.start-jobs[i].start).join(', ');
        function checkJobs(r,jobs,dueOffset){
            assert.deepEqual(rows(r,dueOffset===null?74:30),jobs.map((j,i)=>dueOffset===null?[74,i+1,j.planned,0]:[30,i+1,j.planned,j.planned+dueOffset]));
            assert.deepEqual(rows(r,31),jobs.map((j,i)=>[31,i+1,j.start,0]));
            assert.deepEqual(rows(r,32),jobs.map((j,i)=>[32,i+1,j.completion,0]));
            assert.deepEqual(rows(r,71),jobs.slice(0,-1).map((j,i)=>[71,i+1,j.completion,j.target]));
            assert.deepEqual(rows(r,72),jobs.slice(0,-1).map((j,i)=>[72,i+1,j.returned,j.code]));
        }
        await open(5,chapter5[1]);
        function relativeOracle(absolute,second){return r=>{
            const jobs=sequentialJobs([1,second,3,1],5,absolute),horizon=26;
            checkJobs(r,jobs,null);
            const expected=`Wait rule: ${absolute?'absolute xTaskDelayUntil':'relative vTaskDelay'}\n`+jobs.map((j,i)=>jobLine('Job',j,i,null)+(i===jobs.length-1?'':waitLine('Wait after job',j,i))).join('')+`Start intervals (ticks): ${interval(jobs)}\nCapture ended at tick ${horizon}\n`;
            assert.equal(r.stdout,expected);assert.deepEqual(r.events.at(-1),[100,4,0,horizon]);
        };}
        for(const absolute of [0,1])for(const second of [2,4,3])await check(5,chapter5[1],{USE_ABSOLUTE:absolute,SECOND_WORK:second},ACTUAL,relativeOracle(absolute,second),'timing-summary');

        await open(5,chapter5[2]);
        function lateOracle(second,dueOffset=3){return r=>{
            const jobs=sequentialJobs([1,second,2],4,true),horizon=14,misses=jobs.filter(j=>j.completion>j.planned+dueOffset).length;
            checkJobs(r,jobs,dueOffset);
            assert.equal(r.stdout,jobs.map((j,i)=>jobLine('Job',j,i,dueOffset)+(i===jobs.length-1?'':waitLine('Wait after job',j,i))).join('')+`Completed jobs: 3; misses: ${misses}; capture tick: ${horizon}\n`);
            assert.deepEqual(r.events.at(-1),[100,3,misses,horizon]);
        };}
        for(const second of [2,5,3,4,1,6])await check(5,chapter5[2],{SECOND_WORK:second},ACTUAL,lateOracle(second),'timing-summary');
        await check(5,chapter5[2],{SECOND_WORK:4,DEADLINE_TICKS:4},ACTUAL,lateOracle(4,4),'timing-summary');

        await open(5,chapter5[3]);
        function wrapOracle(start,wait){return r=>{
            const target=(start+wait)%256,logical=range(13).map(slot=>({slot,counter:(start+slot)%256}));
            const naiveFirst=logical.find(j=>j.counter>=target).slot;
            assert.deepEqual(rows(r,73),logical.map(j=>[73,Number(j.counter>=target)+2*Number(j.slot>=wait),j.slot,j.counter]));
            const expected=`Concept model (logical slots, not kernel ticks)\nStart counter: ${start}; wait: ${wait} slots; target: ${target}\n`+logical.map(j=>`Slot ${j.slot}: counter ${j.counter}, modular elapsed ${j.slot}, naive ${Number(j.counter>=target)}, safe ${Number(j.slot>=wait)}\n`).join('')+`First naive true: slot ${naiveFirst}; first safe true: slot ${wait}\n`;
            assert.equal(r.stdout,expected);assert.deepEqual(r.events.at(-1),[100,naiveFirst,wait,12]);
        };}
        for(const [start,wait] of [[250,8],[250,4],[254,8],[8,3],[253,4],[255,12]])await check(5,chapter5[3],{START_COUNTER:start,WAIT_STEPS:wait},MODEL,wrapOracle(start,wait),'wrap-summary');
        await set(editDefines(baseline(5,chapter5[3]),{HORIZON_SLOTS:256}));const invalidWrap=await run();assert.equal(invalidWrap.status,2);assert.equal(invalidWrap.error,99);assert.equal(rows(invalidWrap,100).length,0);assert.equal(await page.locator('#wrap-summary').getAttribute('data-successful-capture'),'false','Invalid full-modulus observation window must not appear successful');

        await open(5,chapter5[4]);
        function milestoneOracle(lowWork,highWork,coop){return r=>{
            // At an equal boundary the preempted Low task can observe its
            // elapsed-work target only after High finishes; its elapsed work
            // target and actual checkpoint completion are distinct.
            const lows=range(3).map(i=>({start:i*5,completion:i*5+(coop?lowWork:Math.max(lowWork,1+highWork))}));
            const jobs=range(3).map((i)=>{const planned=i*5+1,start=coop?Math.max(planned,lows[i].completion):planned,completion=start+highWork,target=planned+5,returned=coop&&i<2?Math.max(target,lows[i+1].completion):Math.max(target,completion);return {planned,start,completion,target,returned,code:Number(target>completion)};});
            assert.deepEqual(field(r,63,2),lows.flatMap(j=>[[63,2,j.start,1],[63,2,j.completion,2]]));
            checkJobs(r,jobs,1);
            const misses=jobs.filter(j=>j.completion>j.planned+1).length,horizon=16;
            assert.equal(r.stdout,lows.map((j,i)=>`Low job ${i+1}: start ${j.start}, completion ${j.completion}\n`).join('')+jobs.map((j,i)=>jobLine('High job',j,i,1)+(i===jobs.length-1?'':waitLine('Wait after high job',j,i))).join('')+`High start intervals (ticks): ${interval(jobs)}\nCompleted jobs: 3; misses: ${misses}; capture tick: ${horizon}\n`);
            assert.deepEqual(r.events.at(-1),[100,3,misses,horizon]);
        };}
        for(const pid of [ACTUAL,COOP])for(const work of [3,1,2])await check(5,chapter5[4],{LOW_WORK_TICKS:work},pid,milestoneOracle(work,1,pid===COOP),'timing-summary');
        await check(5,chapter5[4],{HIGH_WORK_TICKS:2},ACTUAL,milestoneOracle(3,2,false),'timing-summary');
        console.log('PASS Chapter 5 real tick conversion, relative/absolute waits, missed/equal target, modular model and scheduling milestone variants');

        // Exact selected profile/source identity in setup, source ZIP, and
        // captured trace. Selection must cancel an in-flight browser build,
        // clear results, preserve source and never change the fixed Pico 2 target.
        await open(5,chapter5[0],true);const quant=editDefines(baseline(5,chapter5[0]),{REQUEST_MS:37});await select(FAST);await set(quant);let r=await run();complete(r);identity(r,quant,scenario(5,chapter5[0]),FAST);quantOracle(37,200)(r);await setup(FAST);
        const trace=JSON.parse((await download('button:has-text("Export recorded trace")')).toString());
        assert.equal(trace.profileId,FAST);assert.equal(trace.profileConfigSHA256,r.configHash);assert.equal(trace.submittedSource,quant);assert.equal(trace.submittedSourceSha256,sha(quant));assert.deepEqual(trace.result,r);
        assert.deepEqual(Object.keys(trace.fixedSetup).sort(),manifest.profiles[FAST].setupPaths.slice().sort());for(const path of manifest.profiles[FAST].setupPaths)assert.equal(trace.fixedSetup[path],sources[path]);
        const zip=readZip(await download('#download-bundle'));assert.equal(zip.get('main.c'),quant);assert.equal(zip.get('FreeRTOSConfig.h'),sources[manifest.profiles[FAST].configPath]);assert.deepEqual(JSON.parse(zip.get('runtime-manifest.json')),manifest);assert(zip.get('README.txt').includes(FAST));
        assert(zip.has('selected-profile.json'));const selected=JSON.parse(zip.get('selected-profile.json'));assert(JSON.stringify(selected).includes(FAST));
        const firstBoard=async()=>{await openDisclosure(page,'hardware-tools');await page.locator('#build-pico2').click();await page.waitForFunction(()=>document.querySelector('#firmware-status')?.textContent.startsWith('Firmware built for the current draft.'),{},{timeout:65000});await openDisclosure(page,'firmware-artifacts');const fields=await page.locator('#firmware-identity > dt').evaluateAll(terms=>Object.fromEntries(terms.map(term=>[term.textContent,term.nextElementSibling.textContent])));assert.equal(fields['Board configuration SHA-256'],manifest.pico2.profiles.actual.configSha256);assert.equal(fields['Submitted C SHA-256'],sha(quant));return fields;};
        const board=await firstBoard();assert.equal(await page.locator('#stdout').textContent(),r.stdout);
        await select(ACTUAL);await clear();assert(await page.locator('#download-uf2').isEnabled(),'Same-source fixed-board firmware remains valid after browser-only profile switch');
        assert.equal(sha(await download('#download-uf2')),board['UF2 SHA-256']);
        const defaultBoard=await firstBoard();assert.equal(defaultBoard['UF2 SHA-256'],board['UF2 SHA-256']);assert.equal(defaultBoard['Build identity SHA-256'],board['Build identity SHA-256']);
        assert.match(await page.locator('#hardware-tools').textContent(),/100\s*Hz/i);
        r=await run();complete(r);identity(r,quant,scenario(5,chapter5[0]),ACTUAL);quantOracle(37,100)(r);
        assert.equal(await editor.inputValue(),quant);
        // Deliberately suspend an actual fetch. Switching profiles stops the
        // worker and invalidates a queued result without a simulated receipt.
        await select(FAST);let release;const held=new Promise(resolve=>{release=resolve;});let observed;const reached=new Promise(resolve=>{observed=resolve;});
        const holdPattern='**/assets/profiles/'+FAST+'/tasks.o';
        await page.route(holdPattern,async route=>{observed();await held;await route.abort().catch(()=>{});});
        try {
            await page.click('#run');
            await Promise.race([reached,new Promise((_,reject)=>setTimeout(()=>reject(Error('Selected profile object request was not reached')),10000))]);
            await select(ACTUAL);
        } finally {release();await page.unroute(holdPattern);}
        await clear();assert(await page.locator('#run').isEnabled());
        r=await run();complete(r);identity(r,quant,scenario(5,chapter5[0]),ACTUAL);quantOracle(37,100)(r);
        await select(FAST);
        await page.route(holdPattern,async route=>{const response=await route.fetch(),bytes=await response.body();bytes[bytes.length-1]^=1;await route.fulfill({response,body:bytes});});
        try {const corrupted=await run();assert.match(corrupted.error,/integrity/i);assert(!corrupted.events,'Altered selected kernel object must fail before execution');await assertConsoleCleared(page);}
        finally {await page.unroute(holdPattern);}
        r=await run();complete(r);identity(r,quant,scenario(5,chapter5[0]),FAST);quantOracle(37,200)(r);
        await widths();await setTheme(page,'dark');await widths();

        // Real malformed lesson capture, not mock output. A success marker
        // without all expected evidence must not fabricate derived metrics.
        await open(5,chapter5[2],true);const late=baseline(5,chapter5[2]);const malformed=late.replace('lab_event(100,','lab_event(101,');assert.notEqual(malformed,late);await set(malformed);r=await run();assert.notEqual(r.status,1);assert.equal(await page.locator('#timing-summary').getAttribute('data-successful-capture'),'false');
        assert.match(await page.locator('#timing-summary').textContent(),/incomplete|inconsistent/i);
        const inconsistent=late.replace('lab_event(30, i + 1, job->planned, job->due);','if (i != 1) lab_event(30, i + 1, job->planned, job->due);');assert.notEqual(inconsistent,late);await set(inconsistent);r=await run();assert.equal(r.status,1);assert.equal(rows(r,30).length,2);assert.equal(await page.locator('#timing-summary').getAttribute('data-successful-capture'),'false');assert.match(await page.locator('#timing-summary').textContent(),/incomplete|inconsistent/i);
        const reordered=late.replace(/(lab_event\(30, i \+ 1, job->planned, job->due\);[^\n]*)(\n\s*)(lab_event\(31, i \+ 1, job->start, 0\);)/,'$3$2$1');
        assert.notEqual(reordered,late);await set(reordered);r=await run();complete(r);assert.equal(rows(r,30).length,3);assert(r.events.findIndex(e=>e[0]===31)<r.events.findIndex(e=>e[0]===30),'Source edit really changed captured marker order');
        assert.equal(await page.locator('#timing-summary').getAttribute('data-successful-capture'),'false');assert.match(await page.locator('#timing-summary').textContent(),/incomplete|inconsistent/i);
        const earlyReturn=late.replace('lab_event(72, i + 1, job->returned, job->result);','lab_event(72, i + 1, job->target - 1, job->result);');
        assert.notEqual(earlyReturn,late);await set(earlyReturn);r=await run();complete(r);assert.equal(rows(r,72)[0][2],3);assert.equal(rows(r,71)[0][3],4);assert.equal(rows(r,72)[0][3],1);
        assert.equal(await page.locator('#timing-summary').getAttribute('data-successful-capture'),'false','Positive absolute wait cannot be shown successful with an early observed return marker');assert.match(await page.locator('#timing-summary').textContent(),/incomplete|inconsistent/i);


        // Direct worker verifies scenario-mode-profile compatibility, rejects
        // unregistered profiles and retains default behavior for old callers.
        await page.goto(local('experiment/'));await ready();
        async function direct(sc,mode,pid,source){return page.evaluate(({url,sc,mode,pid,source,mhash})=>new Promise((resolve,reject)=>{
            const worker=new Worker(url,{type:'module'}),timer=setTimeout(()=>{worker.terminate();reject(Error('Worker test timeout'));},30000);
            worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};
            worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};
            worker.postMessage({protocol:1,runId:712,scenario:sc,mode,profileId:pid,source,expectedManifestHash:mhash});
        }),{url:local('worker.js?v='+mhash),sc,mode,pid,source,mhash});}
        for(const [sc,mode,pid,source,reason] of [[scenario(5,chapter5[0]),ACTUAL,COOP,quant,/Scenario\/profile mismatch/i],[scenario(5,chapter5[0]),ACTUAL,'unknown-profile',quant,/Scenario\/profile mismatch/i],[scenario(5,chapter5[3]),MODEL,FAST,baseline(5,chapter5[3]),/Scenario\/profile mismatch/i],[scenario(5,chapter5[0]),MODEL,FAST,quant,/Scenario\/mode mismatch/i]]){
            const bad=await direct(sc,mode,pid,source);assert.match(bad.error,reason);assert(!bad.events,'Invalid request must not reach execution');
        }
        const wrap32='#include <stdint.h>\n#include <stdio.h>\n#include "lab_model.h"\nint main(void) { uint32_t start=0xfffffffdu, now=3u; printf("Modular elapsed: %u\\n", (unsigned)(uint32_t)(now-start)); lab_event(100,1,0,0); return 0; }';
        const modular=await direct(scenario(5,chapter5[3]),MODEL,MODEL,wrap32);complete(modular);identity(modular,wrap32,scenario(5,chapter5[3]),MODEL);assert.equal(modular.stdout,'Modular elapsed: 6\n');
        const fallback=await direct(scenario(5,chapter5[0]),ACTUAL,undefined,quant);complete(fallback);identity(fallback,quant,scenario(5,chapter5[0]),ACTUAL);quantOracle(37,100)(fallback);
        assert.deepEqual(errors,[],'No JS errors');assert.deepEqual(external,[],'No external compile/network asset requests');
        console.log('PASS selected profile config/ZIP/trace/source identity, stale/cancel, independent fixed board firmware, direct mismatch and incomplete evidence');
    } finally {await page.close();}
}
