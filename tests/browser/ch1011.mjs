import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools} from './console.mjs';

const ACTUAL='freertos-browser';
const ch10=['priority-inversion-comparison','shorten-mutex-hold'];
const ch11=['notification-burst-count','notification-bit-flags','event-group-any-or-all','event-group-shared-flags'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const sc=(ch,id)=>`ch${ch}-${id}`;
const editDefines=(src,edits)=>Object.entries(edits).reduce((s,[key,value])=>{const expr=new RegExp('^#define '+key+' [0-9]+$','gm');assert.equal([...s.matchAll(expr)].length,1,key);return s.replace(expr,'#define '+key+' '+value);},src);
const line=(r,s)=>assert(r.stdout.split('\n').includes(s),`Missing actual Console line: ${s}\n${r.stdout}`);
const handle=(r,tag)=>{const found=rows(r,40).filter(e=>e[2]===tag);assert.equal(found.length,1);return found[0][1];};
const at=(r,row)=>{const i=r.events.indexOf(row);assert(i>=0);return i;};
const select=(r,tag,tick)=>rows(r,1).find(e=>e[1]===handle(r,tag)&&e[2]===tick);

// Independent bounded schedule: use only application checkpoint ticks and
// actual base/effective-priority samples, never infer a continuous state.
function priorityCheck(r,lesson,mode,delay,medium,lowEntry,lowExit,highEntry,highExit,inherited){
    assert.deepEqual(rows(r,120),[[120,lesson,mode,delay]]);
    assert.deepEqual(rows(r,121),[[121,0,medium,10]]);
    const phases=rows(r,122);
    const get=(tag,phase)=>{const f=phases.filter(e=>e[1]===tag&&e[3]===phase);assert.equal(f.length,1);return f[0];};
    const low=[1,2,3,4].map(p=>get(1,p)),high=[1,2,3,4].map(p=>get(2,p)),med=[1,3].map(p=>get(3,p));
    assert.equal(phases.length,10);assert.deepEqual(low.map(e=>e[2]),[lowEntry,lowEntry,lowExit,medium]);
    assert.deepEqual(high.map(e=>e[2]),[1,highEntry,highExit,highExit]);
    assert.deepEqual(med.map(e=>e[2]),[2,medium]);
    for(const group of [low,high,med])assert(group.every((e,i)=>!i||at(r,group[i-1])<at(r,e)));
    if(highEntry>1){assert(at(r,low[1])<at(r,high[0])&&at(r,high[0])<at(r,low[2])&&at(r,low[2])<at(r,high[1]));}
    if(lesson===0&&mode===0)assert(at(r,low[1])<at(r,high[1])&&at(r,high[3])<at(r,low[2]));
    const samples=rows(r,123),state=rows(r,61).filter(e=>e[1]===handle(r,1));assert.equal(samples.length,4);assert.equal(state.length,4);
    assert.deepEqual(samples.map(e=>e[1]),state.map(e=>e[2]));assert.deepEqual(samples.slice(0,3).map(e=>e[1]),[0,2,3]);
    assert(samples.at(-1)[1]>medium&&samples.at(-1)[1]<=10);assert(samples.every(e=>e[2]===1));assert.equal(samples[0][3],1);assert.equal(samples[3][3],1);
    assert.deepEqual(samples.map(e=>e[3]),[1,inherited?3:1,inherited&&delay>=3?3:1,1]);
    assert.deepEqual(state.map(e=>e[3]),[1,delay<=2?1:2,delay<=3?1:2,2]);
    const lowSwitch=select(r,1,lowExit),highSwitch=select(r,2,highEntry);
    assert(lowSwitch&&highSwitch,'Actual Low release/commit and High entry kernel selections');
    assert.equal(lowSwitch[3],inherited?3:1,'Immutable kernel switch-in records inherited effective priority, not inferred from timing');
    assert.equal(highSwitch[3],3);assert(at(r,lowSwitch)<at(r,low[2]));assert(at(r,highSwitch)<at(r,high[1]));
    if(inherited)assert(at(r,high[0])<at(r,lowSwitch)&&at(r,low[2])<at(r,highSwitch));
    assert.equal(r.events.at(-1)[1],highEntry-1);assert.equal(r.events.at(-1)[3],10);
    return {low,high,med,samples,state};
}
const sampleText=r=>rows(r,123).map((e,i)=>`Observer tick ${e[1]}: Low ${['Running','Ready','Blocked','Suspended'][rows(r,61).filter(x=>x[1]===handle(r,1))[i][3]]}; base ${e[2]}; effective ${e[3]}`);
export function inversionOracle(mode,hold,medium){return r=>{
    const lowExit=mode===2?hold:medium,highEntry=mode===0?1:lowExit;
    priorityCheck(r,0,mode,hold,medium,0,lowExit,highEntry,highEntry,mode===2);
    assert.deepEqual(r.events.at(-1),[100,highEntry-1,mode,10]);
    const names=['no lock','binary gate','mutex'];
    const out=[`Mode: ${names[mode]}; Low delay: ${hold} ticks`,...sampleText(r),
        `Low: request 0; enter 0; leave ${lowExit}; finish ${medium}; wait 0`,
        `High: request 1; enter ${highEntry}; leave ${highEntry}; finish ${highEntry}; wait ${highEntry-1}`,
        `Medium: start 2; end ${medium}`,`High observed wait: ${highEntry-1} ticks`];
    if(mode===0)out.push('High entry inside Low interval: yes (no shared payload)');
    assert.equal(r.stdout,out.join('\n')+'\n');
};}
export function holdOracle(inside,prepare){return r=>{
    const highEntry=inside?prepare:1,lowEntry=inside?0:6,lowExit=inside?prepare:6;
    const info=priorityCheck(r,1,inside,prepare,6,lowEntry,lowExit,highEntry,highEntry,!!inside);
    const prep=rows(r,124).filter(e=>e[1]===1&&e[3]!==3);
    assert.deepEqual(prep,[[124,1,0,1],[124,1,inside?prepare:6,2]]);
    const commits=rows(r,124).filter(e=>e[3]===3);
    const order=inside?[1,2]:[2,1];
    assert.deepEqual(commits,order.map(tag=>[124,tag,tag===1?lowExit:highEntry,3]));
    const records=rows(r,127);const first=inside?2:3;
    assert.deepEqual(records,[[127,order[0],first,first*2],[127,order[1],5,10],[127,0,5,10]]);
    for(const [tag,bracket] of [[1,info.low],[2,info.high]]){const commit=commits.find(e=>e[1]===tag);assert(at(r,bracket[1])<at(r,commit)&&at(r,commit)<at(r,bracket[2]));}
    assert.deepEqual(rows(r,125),[[125,2,1,3]]);assert.deepEqual(rows(r,126),[[126,2,highEntry,Number(highEntry<=3)]]);
    assert.deepEqual(r.events.at(-1),[100,highEntry-1,5,10]);
    const out=[`Preparation: ${inside?'inside':'before'} mutex; delay ${prepare} ticks`,`Low preparation: start 0; finish ${inside?prepare:6}`,...sampleText(r),
        `Low: request ${lowEntry}; enter ${lowEntry}; commit ${lowExit}; leave ${lowExit}; finish 6`,
        `Low: wait 0; observed hold ${lowExit-lowEntry}; record count ${inside?2:5}; checksum ${inside?4:10}`,
        `High: request 1; enter ${highEntry}; commit ${highEntry}; leave ${highEntry}; finish ${highEntry}`,
        `High: wait ${highEntry-1}; observed hold 0; record count ${inside?5:3}; checksum ${inside?10:6}`,
        'Medium: start 2; end 6',`High planned release 1; due 3; complete at ${highEntry}; ${highEntry<=3?'on time':'missed'}`,'Final record: count 5; checksum 10'];
    assert.equal(r.stdout,out.join('\n')+'\n');
};}

// Require actual call, return and policy records (no reconstructed pending
// notification count or event-group state). A successful bit notification
// gets its own payload record; a timeout does not get one.
function operationRecords(r,wanted,policy,payload=[]){
    const calls=rows(r,111),rets=rows(r,112),pols=rows(r,113),values=rows(r,114);
    const byId=x=>x.slice().sort((a,b)=>a[1]-b[1]);
    assert.deepEqual(byId(calls),wanted.map(([id,start,kind])=>[111,id,start,kind]));
    assert.deepEqual(byId(rets),wanted.map(([id,,,end,result])=>[112,id,end,result]));
    assert.deepEqual(byId(pols),policy.map(([id,mask,mode])=>[113,id,mask,mode]));
    assert.deepEqual(byId(values),payload.map(([id,tick,value])=>[114,id,tick,value]));
    for(const c of calls){const ret=rets.find(e=>e[1]===c[1]),p=pols.find(e=>e[1]===c[1]),v=values.find(e=>e[1]===c[1]);assert(at(r,c)<at(r,ret));if(p)assert(at(r,p)<at(r,c));if(v)assert(at(r,ret)<at(r,v));}
}
export function countNotifyOracle(burst,clear){return r=>{
    let tick=3,pending=burst,success=0;const wanted=[],policy=[];
    let out=`Burst: ${burst} gives; clear count on exit: ${clear}\nObserver tick 2: Receiver Blocked\n`;
    for(let i=0;i<burst;i++)out+=`Give ${i+1}: call 1, return 1; success\n`;
    for(let i=0;i<4;i++){
        const id=101+i,start=tick,value=pending;
        if(pending){success++;pending=clear?0:pending-1;}else tick++;
        wanted.push([id,start,301,tick,value]);policy.push([id,0,clear]);
        out+=`Take ${i+1}: call ${start}, return ${tick}; returned count ${value}\n`;
    }
    for(let i=0;i<burst;i++)wanted.push([201+i,1,100,1,1]);
    operationRecords(r,wanted,policy);
    assert.deepEqual(rows(r,61),[[61,handle(r,1),2,2]]);
    assert.deepEqual(r.events.at(-1),[100,burst+4,success,8]);
    out+=`Successful takes: ${success} / 4; zero returns: ${4-success}\nCapture ended at tick 8\n`;assert.equal(r.stdout,out);
};}
export function bitNotifyOracle(mask,repeat){return r=>{
    const wanted=[[101,3,402,3,1],[102,3,402,5,0],[103,5,402,6,1]];
    const policy=[[101,mask,0],[102,mask,0],[103,mask,0]],last=(3&~mask)|1;
    let out=`Clear-on-exit mask: ${mask}; early SAMPLE sets: ${repeat}\nObserver tick 2: Receiver Blocked\nObserver tick 4: Receiver Blocked\n`;
    for(let i=0;i<repeat+2;i++){
        const bit=i===repeat?2:1,tick=i===repeat+1?6:1,id=201+i;
        wanted.push([id,tick,200,tick,1]);policy.push([id,bit,0]);
        out+=`Set ${i+1}: call ${tick}, return ${tick}; offered mask ${bit}; success\n`;
    }
    operationRecords(r,wanted,policy,[[101,3,3],[103,6,last]]);
    assert.deepEqual(rows(r,61),[2,4].map(t=>[61,handle(r,1),t,2]));
    assert(select(r,1,6),'Receiver actually selected on the new sample');
    out+=`Wait 1: call 3, return 3; received mask 3; SAMPLE 1, STATUS 1\nWait 2: call 3, return 5; no new notification (timeout)\nWait 3: call 5, return 6; received mask ${last}; SAMPLE 1, STATUS ${(last>>1)&1}\nSuccessful waits: 2 / 3; set calls: ${repeat+2}\nCapture ended at tick 8\n`;
    assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,repeat+5,2,8]);
};}

// For bounded inputs, evaluate the wait predicate separately from the
// returned setter snapshot and actual GetBits sample. At equality the
// higher-priority waiter checks the timeout before the setter at tick 4.
export function eventAnyOracle(all,clear,wait){return r=>{
    const matched=all?wait>4:wait>2;
    const ret=matched?(all?4:2):wait,mask=matched?(all?3:1):wait>2?1:0;
    const wanted=[[101,0,400+wait,ret,mask]],policy=[[101,3,clear+2*all]];
    const samples=[[115,0,0,0],[115,0,1,0]];
    let bits=0,out=`Wait for ${all?'ALL':'ANY'} of mask 3; clear on exit: ${clear}; wait budget: ${wait} ticks\nInitial group bits: 0\nObserver tick 1: Waiter Blocked; group bits 0\n`;
    let sets='';
    for(const [i,offered] of [1,1,2].entries()){
        const id=201+i,tick=2+i;bits|=offered;if(matched&&ret===tick&&clear)bits=0;
        wanted.push([id,tick,200,tick,bits]);policy.push([id,offered,0]);samples.push([115,id,tick,bits]);
        sets+=`Set ${i+1}: call ${tick}, return ${tick}; offered mask ${offered}; returned mask ${bits}; sampled group bits ${bits}\n`;
    }
    samples.push([115,0,6,bits]);operationRecords(r,wanted,policy);assert.deepEqual(rows(r,115),samples);
    assert.deepEqual(rows(r,61),[1,6].map(t=>[61,handle(r,1),t,2]));
    const wr=rows(r,112).find(e=>e[1]===101);assert(select(r,1,ret));
    if(matched){const id=201+ret-2,c=rows(r,111).find(e=>e[1]===id),rr=rows(r,112).find(e=>e[1]===id);assert(at(r,c)<at(r,wr)&&at(r,wr)<at(r,rr));}
    if(!matched&&ret===4)assert(at(r,wr)<at(r,rows(r,111).find(e=>e[1]===203)));
    out+=`Observer tick 6: Waiter Blocked; group bits ${bits}\n`+sets+`Wait: call 0, return ${ret}; returned mask ${mask}; condition ${matched?'met':'not met'}\nFinal group bits: ${bits}\nCapture ended at tick 6\n`;
    assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,4,Number(matched),6]);
};}
export function sharedFlagsOracle(clear,second){return r=>{
    const two=Boolean(second),last=!clear||two,ret=!clear?3:two?second:5,bits=1-clear;
    const wanted=[[101,0,405,2,1],[102,3,402,ret,Number(last)],[201,0,405,2,1],[301,2,200,2,bits]];
    const policy=[[101,1,clear],[102,1,clear],[201,1,clear],[301,1,0]];
    const samples=[[115,0,0,0],[115,0,1,0],[115,301,2,bits]];
    let out=`Shared SAMPLE bit; clear on exit: ${clear}; second set tick: ${second} (0 = off)\nInitial group bits: 0\nObserver tick 1: High Blocked, Low Blocked; group bits 0\nSet 1: call 2, return 2; offered mask 1; returned mask ${bits}; sampled group bits ${bits}\n`;
    if(two){wanted.push([302,second,200,second,bits]);policy.push([302,1,0]);samples.push([115,302,second,bits]);out+=`Set 2: call ${second}, return ${second}; offered mask 1; returned mask ${bits}; sampled group bits ${bits}\n`;}
    samples.push([115,0,7,bits]);operationRecords(r,wanted,policy);assert.deepEqual(rows(r,115),samples);
    assert.deepEqual(rows(r,61),[1,2].map(tag=>[61,handle(r,tag),1,2]));
    const calls=rows(r,111),returns=rows(r,112),setcall=calls.find(e=>e[1]===301),setret=returns.find(e=>e[1]===301);
    for(const id of [101,201]){const waiter=returns.find(e=>e[1]===id);assert(at(r,setcall)<at(r,waiter)&&at(r,waiter)<at(r,setret));assert(select(r,Math.floor(id/100),2));}
    out+=`High Wait 1: call 0, return 2; returned mask 1; condition met\nLow Wait 1: call 0, return 2; returned mask 1; condition met\nHigh Wait 2: call 3, return ${ret}; returned mask ${Number(last)}; condition ${last?'met':'not met'}\nSetter calls: ${1+Number(two)}; matching waits: ${2+Number(last)} / 3\nFinal group bits: ${bits}\nCapture ended at tick 7\n`;
    assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,4+Number(two),2+Number(last),7]);
};}

export async function runCh1011Tests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});page.on('pageerror',e=>errors.push(String(e)));
    const editor=page.locator('#code'),profile=page.locator('#profile-select');
    const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());const mb=await response.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(new URL('assets/sources.json',base).href);assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    const baseline=(ch,id)=>sources['/'+sc(ch,id)+'.c'];
    let currentCh,currentId,summary,source;
    async function open(ch,id,view){currentCh=ch;currentId=id;summary=view;source=baseline(ch,id);await page.goto(new URL(`chapters/${String(ch).padStart(2,'0')}/${id}/`,base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#scenario').inputValue(),sc(ch,id));assert.deepEqual(manifest.scenarioProfiles[sc(ch,id)],[ACTUAL]);assert.equal(await profile.inputValue(),ACTUAL);assert(!await page.locator('#profile-field').isVisible());assert.equal(await editor.inputValue(),source);}
    function identity(r,src){const p=manifest.profiles[ACTUAL],expected={protocol:1,scenario:sc(currentCh,currentId),mode:ACTUAL,profileId:ACTUAL,sourceHash:sha(src),manifestHash:mhash,configHash:sha(sources[p.configPath])};assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,ACTUAL);assert.equal(r.profileId,ACTUAL);assert.equal(r.kernelLinked,true);assert.equal(r.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');assert.deepEqual(r.linkedObjects,p.objects);assert(p.objects.includes('event_groups.o'));assert.match(r.elfHash,/^[0-9a-f]{64}$/);}
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function tableRows(id){const table=page.locator('#'+id);assert(await table.isVisible(),id);assert((await table.locator('caption').innerText()).length>0);const scroll=table.locator('xpath=..');assert.equal(await scroll.getAttribute('tabindex'),'0');assert((await scroll.getAttribute('aria-label'))?.length>0);return table.locator('tbody tr').evaluateAll(es=>es.map(e=>({...e.dataset}))); }
    async function viewMatches(r){
        const view=page.locator('#'+summary);
        if(summary==='priority-inversion-summary'){
            assert.equal(Number(await view.getAttribute('data-mode')),rows(r,120)[0][2]);assert.equal(Number(await view.getAttribute('data-high-wait')),r.events.at(-1)[1]);
            const samples=await tableRows('priority-sample-table'),points=await tableRows('priority-resource-table');
            assert.deepEqual(samples.map(e=>[123,+e.tick,+e.basePriority,+e.effectivePriority]),rows(r,123));
            assert.deepEqual(samples.map(e=>+e.stateCode),rows(r,61).map(e=>e[3]));
            assert.deepEqual(points.map(e=>[122,+e.taskTag,+e.tick,+e.phase]),rows(r,122));
            if(currentId===ch10[1]){
                const work=await tableRows('priority-work-table'),records=await tableRows('priority-record-table');
                assert.deepEqual(work.map(e=>[124,+e.taskTag,+e.tick,+e.phase]),rows(r,124));assert.deepEqual(records.map(e=>[127,+e.taskTag,+e.count,+e.checksum]),rows(r,127));
                assert.equal(+await view.getAttribute('data-high-completion'),rows(r,126)[0][2]);assert.equal(await view.getAttribute('data-on-time'),String(Boolean(rows(r,126)[0][3])));
            }
        }else{
            const group=summary==='event-group-summary',ops=await tableRows(group?'event-group-table':'notifications-table');
            const calls=rows(r,111),ret=rows(r,112),pol=rows(r,113),payload=rows(r,114);
            assert.deepEqual(ops.map(e=>[111,+e.operationId,+e.callTick,100*(+e.operation)+(+e.requestedWait)]),calls);
            for(const op of ops){const id=+op.operationId,returned=ret.find(e=>e[1]===id),policy=pol.find(e=>e[1]===id),p=payload.find(e=>e[1]===id);
                assert.deepEqual([+op.returnTick,+op.result],returned.slice(2));assert.equal(+op.taskTag,Math.floor(id/100));
                if(policy)assert.deepEqual([+op.mask,+op.policy],policy.slice(2));else {assert.equal(op.mask,'');assert.equal(op.policy,'');}
                if(p)assert.equal(+op.payload,p[3]);else assert.equal(op.payload,'');
            }
            if(group){const samples=await tableRows('event-bits-sample-table');assert.deepEqual(samples.map(e=>[115,+e.operationId,+e.tick,+e.bits]),rows(r,115));}
            const states=await tableRows('notification-state-table');assert.deepEqual(states.map(e=>[+e.tick,+e.stateCode]),rows(r,61).map(e=>e.slice(2)));
            assert.equal(+await view.getAttribute('data-operation-count'),calls.length);assert.equal(+await view.getAttribute('data-success-count'),r.events.at(-1)[2]);
        }
    }
    async function check(edits,oracle,transform=x=>x){const src=transform(editDefines(source,edits));await set(src);const r=await run();assert.equal(r.status,1,JSON.stringify({id:currentId,edits,error:r.error,stdout:r.stdout}));assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assert.equal(r.events.at(-1)[0],100);assertSealedOutput(r);identity(r,src);oracle(r);assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');await viewMatches(r);assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);return r;}
    async function variants(cases,make){const observed=[];for(const [edits,...args] of cases)observed.push(await check(edits,make(...args)));assert.notEqual(observed[0].buildHash,observed[1].buildHash);assert.notEqual(observed[0].elfHash,observed[1].elfHash);return observed;}
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function incomplete(src,{assertion=false,sealFault=false}={}){assert.notEqual(src,source);await set(src);const r=await run();if(assertion||sealFault){assert.equal(r.status,2);assert.equal(r.error,sealFault?7:99);assert(!rows(r,100).length);}else{assert.equal(r.status,1);assert(rows(r,100).length===1);}assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'false');if(!assertion&&!sealFault)assert.match(await page.locator('#status').innerText(),/incomplete/i);return r;}
    try{
        await open(10,ch10[0],'priority-inversion-summary');
        await variants([[{},1,3,6],[{LOCK_MODE:2},2,3,6],[{LOCK_MODE:0},0,3,6],[{MEDIUM_END_TICK:5},1,3,5],[{LOCK_MODE:2,MEDIUM_END_TICK:5},2,3,5],[{LOCK_MODE:2,HOLD_TICKS:4},2,4,6],[{LOCK_MODE:2,HOLD_TICKS:2},2,2,6],[{LOCK_MODE:1,HOLD_TICKS:4,MEDIUM_END_TICK:7},1,4,7]],inversionOracle);
        await incomplete(editDefines(source,{LOCK_MODE:3}),{assertion:true});
        // Actual code records inconsistent evidence; do not change the kernel action.
        await incomplete(source.replace('lab_event(123, s->tick, s->base, s->effective);','lab_event(123, s->tick, s->base + 8, s->effective);'));
        await incomplete(editDefines(source,{LOCK_MODE:2}).replace('lab_event(123, s->tick, s->base, s->effective);','lab_event(123, s->tick, s->base, s->tick == 2 ? 1 : s->effective);'));
        await open(10,ch10[1],'priority-inversion-summary');
        await variants([[{},1,4],[{WORK_INSIDE_LOCK:0},0,4],[{PREPARE_TICKS:2},1,2],[{PREPARE_TICKS:5},1,5],[{PREPARE_TICKS:5,WORK_INSIDE_LOCK:0},0,5],[{PREPARE_TICKS:3,WORK_INSIDE_LOCK:0},0,3]],holdOracle);
        await incomplete(source.replace('lab_event(127, 0, final.count, final.checksum);','lab_event(127, 0, final.count, final.checksum + 1);'));
        await incomplete(source.replace('lab_event(124, 1, tick, phase);','lab_event(124, 1, phase == 2 ? tick + 20 : tick, phase);'));
        await incomplete(source.replace('lab_event(126, 2, complete, jobs[1].acquired && complete <= origin + 3);','lab_event(126, 2, complete + 1, jobs[1].acquired && complete <= origin + 3);'));
        await check({},holdOracle(1,4));await widths();
        console.log('PASS Chapter 10 actual binary/mutex/no-lock interference, priority inheritance/disinherit samples, delayed Give return, and protected record/hold/deadline variants');
        await open(11,ch11[0],'notifications-summary');
        const counts=[[{},3,1],[{CLEAR_COUNT_ON_EXIT:0},3,0],[{BURST_COUNT:1},1,1],[{BURST_COUNT:1,CLEAR_COUNT_ON_EXIT:0},1,0],[{BURST_COUNT:4},4,1],[{BURST_COUNT:4,CLEAR_COUNT_ON_EXIT:0},4,0],[{BURST_COUNT:2,CLEAR_COUNT_ON_EXIT:0},2,0]];
        await variants(counts,countNotifyOracle);
        await incomplete(editDefines(source,{BURST_COUNT:5}),{assertion:true});
        await incomplete(source.replace('lab_event(112, id, op->returned, op->value);','lab_event(112, id, op->returned, id == 101 ? 99 : op->value);'));
        await open(11,ch11[1],'notifications-summary');
        await variants([[{},3,2],[{CLEAR_MASK:1},1,2],[{CLEAR_MASK:0},0,2],[{SAMPLE_REPEAT:1},3,1],[{CLEAR_MASK:1,SAMPLE_REPEAT:1},1,1],[{CLEAR_MASK:2},2,2]],bitNotifyOracle);
        await incomplete(source.replace('lab_event(114, id, op->returned, op->mask);','if (id != 103) lab_event(114, id, op->returned, op->mask);'));
        await widths();
        await incomplete(source.replace('lab_event(112, id, op->returned, op->success);','lab_event(112, id, id == 102 ? op->returned - 1 : op->returned, op->success);'));
        await open(11,ch11[2],'event-group-summary');
        await variants([[{},1,1,5],[{WAIT_ALL:0},0,1,5],[{WAIT_TICKS:3},1,1,3],[{WAIT_TICKS:4},1,1,4],[{CLEAR_ON_EXIT:0},1,0,5],[{WAIT_ALL:0,CLEAR_ON_EXIT:0},0,0,5]],eventAnyOracle);
        await incomplete(source.replace('lab_event(115, id, r->sampled_tick, r->sampled);','lab_event(115, id, r->sampled_tick, r->sampled + 16);'));
        await incomplete(source.replace('lab_event(100, 4, wait_report.matched, horizon);','lab_event(100, 4, wait_report.matched, horizon + 1);'),{sealFault:true});
        await open(11,ch11[3],'event-group-summary');
        await variants([[{},1,0],[{CLEAR_ON_EXIT:0},0,0],[{SECOND_SET_TICK:4},1,4],[{SECOND_SET_TICK:4,CLEAR_ON_EXIT:0},0,4]],sharedFlagsOracle);
        await incomplete(source.replace('lab_event(112, id, r->returned, snapshot);','if (id != 201) lab_event(112, id, r->returned, snapshot);'));
        await set(source+'\n#error ch1011_intentional_compile_failure\n');
        await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});
        const syntax=await page.evaluate(()=>window.output);assert.equal(typeof syntax.error,'string');assert(syntax.diagnostics.some(d=>d.includes('ch1011_intentional_compile_failure')));await assertConsoleCleared(page);assert(await page.locator('#compiler-diagnostics').isVisible());
        await incomplete(source.replace('lab_event(112, id, r->returned, snapshot);','lab_event(112, id, id == 201 ? 5 : r->returned, id == 201 ? 0 : snapshot);').replace('lab_event(100, set_count + 3, matched, horizon);','lab_event(100, set_count + 3, matched - 1, horizon);'));
        const unknown=source.replace('lab_event(112, id, r->returned, snapshot);','lab_event(112, id, r->returned, snapshot); lab_event(199, id, r->returned, snapshot);');
        await incomplete(unknown);
        // A unique actual C stdout edit is not one of the authored exercises;
        // verify complete current bytes and return to real kernel observation.
        const original=await check({CLEAR_ON_EXIT:0},sharedFlagsOracle(0,0));
        const edited=await check({CLEAR_ON_EXIT:0},r=>{line(r,'Independent test: shared flags observed');sharedFlagsOracle(0,0)({...r,stdout:r.stdout.replace('Independent test: shared flags observed\n','')});},s=>s.replace('printf("Initial group bits: %u\\n", initial);','puts("Independent test: shared flags observed"); printf("Initial group bits: %u\\n", initial);'));
        assert.notEqual(original.elfHash,edited.elfHash);
        await widths();
        // Hold a real pinned event_groups.o request, then cancel/recover.
        await set(source);const pattern='**/assets/'+manifest.profiles[ACTUAL].objects.find(n=>n.endsWith('event_groups.o'));let release,reached;const held=new Promise(resolve=>release=resolve),seen=new Promise(resolve=>reached=resolve);
        await page.route(pattern,async route=>{reached();await held;try{await route.continue();}catch{}});
        try{await page.click('#run');let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Actual pinned event group object request not observed')),15000);})]);}finally{clearTimeout(timer);}await page.click('#stop');assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}finally{release();await page.unroute(pattern);}
        await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);
        await check({CLEAR_ON_EXIT:0},sharedFlagsOracle(0,0));
        await editorTools(page);const [d]=await Promise.all([page.waitForEvent('download'),page.locator('#download-bundle').click()]);assert.equal(await d.failure(),null);const zip=readZip(await readFile(await d.path()));assert.equal(zip.get('main.c'),await editor.inputValue());assert.equal(zip.get('FreeRTOSConfig.h'),sources[manifest.profiles[ACTUAL].configPath]);
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
        console.log('PASS Chapter 11 actual notification counts/bits and waits, event groups any/all/timeout/collective matching, guarded malformed/unknown evidence, exact C edit, Stop/recovery and source export');
    }finally{await page.close();}
}
