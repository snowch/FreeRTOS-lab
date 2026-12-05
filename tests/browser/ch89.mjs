import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools} from './console.mjs';

const ACTUAL='freertos-browser',MODEL='concept-model';
const ch8=['lost-update-interleaving','protect-shared-update','scheduler-lock-vs-interrupts','single-owner-shared-total'];
const ch9=['binary-semaphore-signal','counting-semaphore-permits','mutex-ownership-and-timeout'];
const summaryFor=['interleaving-summary','shared-update-summary','protection-summary','single-owner-summary','synchronization-summary','synchronization-summary','synchronization-summary'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const sc=(ch,id)=>`ch${ch}-${id}`;
const modeFor=id=>id===ch8[0]?MODEL:ACTUAL;
const editDefines=(src,edits)=>Object.entries(edits).reduce((s,[key,value])=>{const expr=new RegExp('^#define '+key+' [0-9]+$','gm');assert.equal([...s.matchAll(expr)].length,1,key);return s.replace(expr,'#define '+key+' '+value);},src);
const eventAt=(r,row)=>{const i=r.events.indexOf(row);assert(i>=0);return i;};
const handle=(r,tag)=>{const found=rows(r,40).filter(e=>e[2]===tag);assert.equal(found.length,1);return found[0][1];};
const selected=(r,tag)=>rows(r,1).filter(e=>e[1]===handle(r,tag));

// Independently enumerate logical schedules and their integer arithmetic.
// The model never links a kernel or uses a host-thread data race.
export function logicalRows(start,mode){
    const schedules=[[[11,start,start],[21,start,start],[12,start+1,start],[22,start+1,start]],
        [[13,start+1,start+1],[23,start+2,start+2]],
        [[14,start,1],[24,start,1],[5,start+2,2]],
        [[11,start,start],[12,start+1,start],[21,start+1,start+1],[22,start+2,start+1]]];
    const schedule=schedules[mode];const final=start+(mode===0?1:2);
    return [[93,0,start,mode],...schedule.flatMap(([id,shared,local],i)=>[[91,id,i+1,shared],[92,id,i+1,local]]),[100,schedule.length,final,schedule.length]];
}

export function modelOracle(start,mode){return r=>{
    const expected=logicalRows(start,mode);assert.deepEqual(r.events,expected);
    const names=['Aggregator','A','B'],operation=['','read','store','indivisible model increment','private increment','aggregate'];
    let out=`Concept model (logical operations, not kernel ticks)\nInitial count: ${start}; mode ${mode}\n`;
    for(let i=1;i<expected.length-1;i+=2){const [,id,index,shared]=expected[i],local=expected[i+1][3];out+=`Step ${index}: ${names[Math.floor(id/10)]} ${operation[id%10]}; local ${local}; shared ${shared}\n`;}
    const final=start+(mode===0?1:2);out+=`Intended increments: 2; observed increase: ${final-start}\nFinal count: ${final}\n`;assert.equal(r.stdout,out);
};}
export function updateOracle(start,protect,work,release=1){return r=>{
    assert.deepEqual(rows(r,93),[[93,0,start,protect]]);assert.deepEqual(rows(r,94),[[94,0,work,release]]);
    const starts=rows(r,91),values=rows(r,92);assert.equal(starts.length,4);assert.equal(values.length,4);
    const read=(tag,phase)=>values.find(e=>e[1]===tag&&e[2]===phase),outside=(tag,phase)=>starts.find(e=>e[1]===tag&&e[3]===phase);
    const short=work===10;const lost=!protect&&!short;const final=start+(lost?1:2);
    assert.deepEqual(values,lost?[[92,1,1,start],[92,2,1,start],[92,2,2,start+1],[92,1,2,start+1]]:[[92,1,1,start],[92,1,2,start+1],[92,2,1,start+1],[92,2,2,start+2]]);
    const lowRead=eventAt(r,read(1,1)),lowStore=eventAt(r,read(1,2)),highRead=eventAt(r,read(2,1));
    const higher=selected(r,2).filter(e=>eventAt(r,e)>lowRead);assert(higher.length>0);const switchAt=eventAt(r,higher[0]);
    if(lost)assert(lowRead<switchAt&&switchAt<highRead&&highRead<lowStore);
    else assert(lowStore<switchAt&&switchAt<highRead,'High selected only after Low actual store');
    assert.equal(outside(1,1)[2],0);if(lost)assert.equal(outside(2,1)[2],release);if(short)assert.equal(outside(1,2)[2],0);
    // The application before/after tick samples are outside the region;
    // kernel switch record order, not its sampled tick, establishes ordering.
    for(const tag of [1,2]){assert(eventAt(r,outside(tag,1))<eventAt(r,read(tag,1)));assert(eventAt(r,read(tag,2))<eventAt(r,outside(tag,2)));assert(outside(tag,1)[2]<=outside(tag,2)[2]);}
    let out=`Initial count: ${start}; protect: ${protect}; local work iterations: ${work}\n`;
    for(const [tag,name] of [[1,'Low'],[2,'High']])out+=`${name}: before tick ${outside(tag,1)[2]}; after tick ${outside(tag,2)[2]}; read ${read(tag,1)[3]}; wrote ${read(tag,2)[3]}\n`;
    out+=`Intended increments: 2; observed increase: ${final-start}\nFinal count: ${final}\n`;
    out+=lost?'Lost update observed.\n':protect?'Both protected increments preserved.\n':'No lost update observed; this capture alone does not prove safety.\n';
    out+='Capture ended at tick 20\n';assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,2,final,20]);
};}
export function protectionOracle(mode,work,release=1){return r=>{
    assert.deepEqual(rows(r,93),[[93,0,work,mode]]);assert.deepEqual(rows(r,94),[[94,0,release,20]]);
    const snapshots=rows(r,92);assert.equal(snapshots.length,2);assert.deepEqual(snapshots.map(e=>e.slice(0,3)),[[92,1,1],[92,1,2]]);const [before,after]=snapshots.map(e=>e[3]);assert(after>=before&&after<10000);
    const delta=after-before;const phases=rows(r,91);assert.equal(phases.length,3);const lowBefore=phases.find(e=>e[1]===1&&e[3]===1),lowAfter=phases.find(e=>e[1]===1&&e[3]===2),high=phases.find(e=>e[1]===2&&e[3]===3);
    assert(eventAt(r,lowBefore)<eventAt(r,snapshots[0])&&eventAt(r,snapshots[0])<eventAt(r,snapshots[1])&&eventAt(r,snapshots[1])<eventAt(r,lowAfter));assert.equal(lowBefore[2],0);
    const highSwitch=selected(r,2).find(e=>eventAt(r,e)>eventAt(r,lowBefore));assert(highSwitch);
    if(mode===2&&work!==10){assert(delta>0&&eventAt(r,snapshots[0])<eventAt(r,highSwitch)&&eventAt(r,highSwitch)<eventAt(r,high)&&eventAt(r,high)<eventAt(r,snapshots[1]));assert.equal(high[2],release);}
    else {assert(eventAt(r,snapshots[1])<eventAt(r,highSwitch)&&eventAt(r,highSwitch)<eventAt(r,high));if(mode===0&&work!==10)assert(delta>0);else assert.equal(delta,0);}
    // Do not compare exact hook counts or convert the local loop into time.
    let out=`Mode: ${['scheduler suspended','critical region','neither'][mode]}; local work iterations: ${work}\nLow: outside before tick ${lowBefore[2]}; outside after tick ${lowAfter[2]}\nTick hook inside entry: ${before}; inside before exit: ${after}; delta: ${delta}\nHigh checkpoint tick: ${high[2]}\n`;
    out+=delta===0?'No hook calls observed between the samples.\nA zero delta alone does not establish a timer boundary occurred.\n':'Hook activity observed between the samples.\n';out+='Capture ended at tick 20\n';assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,2,delta,20]);
};}
export function ownerOracle(na,nb,a,b){return r=>{
    assert.deepEqual(rows(r,110),[[110,1,na,a],[110,2,nb,b]]);
    const sends=rows(r,91),returns=rows(r,92),receipts=rows(r,93),running=rows(r,94);assert.equal(sends.length,na+nb);assert.equal(returns.length,sends.length);assert.equal(receipts.length,sends.length);assert.equal(running.length,sends.length);
    const expected=[];let out='Queue depth: 2; send wait: 4 ticks; receive wait: 6 ticks\n';
    for(const [tag,name,n,inc,period] of [[1,'A',na,a,1],[2,'B',nb,b,2]]){for(let i=1;i<=n;i++){const id=tag*10+i,tick=(i-1)*period;expected.push({id,tick,inc,tag,i,name});const send=sends.find(e=>e[1]===id),ret=returns.find(e=>e[1]===id);assert.deepEqual(send,[91,id,tick,inc]);assert.deepEqual(ret,[92,id,tick,1]);assert(eventAt(r,send)<eventAt(r,ret));out+=`${name} sent ${i}: amount ${inc}; call ${tick}, return ${tick}\n`;}out+=`${name} private subtotal: ${n*inc}\n`;}
    expected.sort((x,y)=>x.tick-y.tick||x.tag-y.tag);let sum=0;
    for(const [i,{id,tick,inc,name,i:ordinal}] of expected.entries()){sum+=inc;assert.deepEqual(receipts[i],[93,id,tick,inc]);assert.deepEqual(running[i],[94,id,tick,sum]);assert(eventAt(r,sends.find(e=>e[1]===id))<eventAt(r,receipts[i]));assert(eventAt(r,receipts[i])<eventAt(r,running[i]));out+=`Owner receipt ${i+1}: ${name}${ordinal}, amount ${inc}; tick ${tick}, running total ${sum}\n`;}
    assert.equal(new Set(receipts.map(e=>e[1])).size,na+nb);const sub=rows(r,96).slice().sort((x,y)=>x[1]-y[1]);assert.deepEqual(sub,[[96,1,na,na*a],[96,2,nb,nb*b]]);assert.equal(sum,na*a+nb*b);assert.deepEqual(rows(r,97),[[97,0,0,0],[97,0,20,0]]);
    out+=`Received: ${na+nb}; final queue count: 0\nOwner total: ${sum}\nCapture ended at tick 20\n`;assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,na+nb,sum,20]);
};}

// Pair actual semaphore/mutex calls, returns, and count samples by unique
// operation ID. A receiver may be selected before a giver returns; never
// reconstruct continuous count or ownership from caller return records.
function synchronizationOps(r){
    const caps=rows(r,87);assert.equal(caps.length,1);assert.equal(caps[0][1],0);const capacity=caps[0][3];assert(capacity>0);
    const ops=new Map();for(const row of rows(r,82)){const [,id,call,packed]=row,verb=Math.floor(packed/100),wait=packed%100;assert(!ops.has(id)&&id%100>=1&&[1,2].includes(verb));assert(verb===2||wait===0);ops.set(id,{id,tag:Math.floor(id/100),verb,wait,call,callAt:eventAt(r,row)});}
    for(const kind of [83,85])for(const row of rows(r,kind)){const [,id,a,b]=row,op=ops.get(id);assert(op);const key=kind===83?'ret':'sample';assert(!(key in op));op[key]=[a,b];op[key+'At']=eventAt(r,row);}
    for(const op of ops.values()){
        assert(op.ret&&op.sample&&[0,1].includes(op.ret[1])&&op.ret[0]>=op.call&&op.sample[0]>=op.ret[0]&&op.sample[1]<=capacity);
        assert(op.callAt<op.retAt&&op.retAt<op.sampleAt);
        if(op.verb===2&&op.ret[1]===0)assert.equal(op.ret[0]-op.call,op.wait,'Observed finite wait expired');
        if(op.verb===1)assert.equal(op.ret[0],op.call,'No blocking Give');
    }
    for(const tag of new Set([...ops.values()].map(o=>o.tag))){const per=[...ops.values()].filter(o=>o.tag===tag);assert.deepEqual(per.map(o=>o.id%100),per.map((_,i)=>i+1));assert(per.every((o,i)=>!i||per[i-1].sampleAt<o.callAt));}
    const observed=rows(r,88);assert(observed.length>=2);assert(observed.every(e=>e[1]===0&&e[3]<=capacity));
    const marker=r.events.at(-1);assert.equal(marker[1],ops.size);assert.equal(marker[2],[...ops.values()].filter(o=>o.ret[1]).length);assert.equal(observed.at(-1)[2],marker[3]);
    return {ops,observed,capacity};
}
const call=(o)=>[o.call,o.ret[0],o.ret[1]];
const statusName=n=>({0:'Running',1:'Ready',2:'Blocked',3:'Suspended'})[n]||'Other';
const operationLine=(name,o,label='count')=>`${name}: call ${o.call}, return ${o.ret[0]}; elapsed ${o.ret[0]-o.call}; ${o.ret[1]?'success':'failure'}; sampled ${label} ${o.sample[1]}\n`;
export function binaryOracle(last,wait){return r=>{
    const {ops,capacity,observed}=synchronizationOps(r);assert.equal(capacity,1);assert.equal(ops.size,6);
    // At the exact expiry tick Receiver is higher priority than Signaller:
    // the pending take can fail before the later give is accepted.
    const giveAccepted=last>=6,received=giveAccepted&&last<6+wait;
    const gives=giveAccepted?3:2,takes=received?3:2,final=gives-takes;const finish=received?last:6+wait;
    assert.deepEqual([...ops.keys()].sort((a,b)=>a-b),[101,102,103,201,202,203]);
    assert.deepEqual([101,102,103,201,202,203].map(id=>call(ops.get(id))),[[0,2,1],[6,6,1],[6,finish,Number(received)],[2,2,1],[3,3,1],[last,last,Number(giveAccepted)]]);
    assert.deepEqual([101,102,103].map(id=>ops.get(id).wait),[4,0,wait]);
    assert(ops.get(101).retAt<ops.get(201).retAt);if(giveAccepted)assert(ops.get(103).retAt<ops.get(203).retAt);
    assert(selected(r,1).some(e=>e[2]===2));assert(selected(r,2).some(e=>e[2]===last));
    assert.deepEqual(observed.map(e=>[e[2],e[3]]),[[0,0],[1,0],[5,1],[7,0],[10,final]]);
    const samples=rows(r,61);assert.deepEqual(samples.map(e=>e.slice(1,3)),[1,5,7].map(t=>[handle(r,1),t]));
    assert.deepEqual(samples.slice(0,2).map(e=>e[3]),[2,2]);if(!received)assert.equal(samples[2][3],wait===1?1:2);
    let out='Initial binary count: 0\n';samples.forEach((e,i)=>{out+=`Observer tick ${e[2]}: Receiver ${statusName(e[3])}; count ${observed[i+1][3]}\n`;});
    for(const [base,name] of [[201,'Give'],[101,'Take']])for(let i=0;i<3;i++)out+=operationLine(`${name} ${i+1}`,ops.get(base+i));
    out+=`Gives accepted: ${gives} / 3; Takes successful: ${takes} / 3\nRejected gives: ${3-gives}; Failed takes: ${3-takes}\nFinal binary count: ${final}\n`;
    assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,6,gives+takes,10]);
};}
export function countingOracle(cap,wait,a,b,c){return r=>{
    const {ops,capacity,observed}=synchronizationOps(r);assert.equal(capacity,cap);
    const cAcquired=cap===3||wait>=a; // At equality A has higher priority and gives first.
    const cStart=cap===3?0:a;const served=cAcquired?3:2;
    assert.deepEqual([101,102,201,202,301].map(id=>call(ops.get(id))),[[0,0,1],[a,a,1],[0,0,1],[b,b,1],[0,cAcquired?cStart:wait,Number(cAcquired)]]);
    assert.equal(ops.has(302),cAcquired);if(cAcquired)assert.deepEqual(call(ops.get(302)),[cStart+c,cStart+c,1]);
    assert.deepEqual([101,201,301].map(id=>ops.get(id).wait),[wait,wait,wait]);
    assert.equal(ops.size,3+served);assert.equal(observed[0][3],cap);assert.equal(observed.at(-1)[3],cap);assert.deepEqual(observed.map(e=>e[2]),[0,1,5,12]);
    const samples=rows(r,61);assert.deepEqual(samples.map(e=>e.slice(1,3)),[1,5].map(t=>[handle(r,3),t]));
    // Observer has priority 4, so for these bounded cases it sees operations
    // completed strictly before its sampled tick. No reconstructed continuous state.
    const countBefore=t=>cap+[...ops.values()].filter(o=>o.ret[1]&&o.ret[0]<t).reduce((n,o)=>n+(o.verb===1?1:-1),0);
    assert.deepEqual(observed.slice(1,-1).map(e=>e[3]),[countBefore(1),countBefore(5)]);
    assert.equal(samples[0][3],cAcquired&&cStart===0&&c===1?1:2);
    if(!cAcquired)assert(!ops.has(302),'A failed take has no Give');
    if(cap===2&&cAcquired){assert(ops.get(102).callAt<ops.get(301).retAt);assert(selected(r,3).some(e=>e[2]===cStart));}
    let out=`Permit capacity: ${cap}; initial available: ${cap}\n`;samples.forEach((e,i)=>{out+=`Observer tick ${e[2]}: C ${statusName(e[3])}; available ${observed[i+1][3]}\n`;});
    for(const [tag,name] of [[1,'A'],[2,'B'],[3,'C']]){out+=operationLine(`${name} Take`,ops.get(tag*100+1));if(ops.has(tag*100+2))out+=operationLine(`${name} Give`,ops.get(tag*100+2));else out+=`${name} did not acquire a permit; no Give attempted\n`;}
    out+=`Workers served: ${served} / 3; permits returned: ${served}\nFinal available permits: ${cap}\n`;assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,3+served,2*served,12]);
};}
export function mutexOracle(hold,wait,a,b){return r=>{
    const {ops,capacity,observed}=synchronizationOps(r);assert.equal(capacity,1);const success=1+wait>=hold; // In these fixed browser tasks, A runs first at equality.
    const acquired=success?2:1;const total=a+(success?b:0);
    assert.deepEqual([101,102,201].map(id=>call(ops.get(id))),[[0,0,1],[hold,hold,1],[1,success?hold:1+wait,Number(success)]]);assert.equal(ops.has(202),success);if(success)assert.deepEqual(call(ops.get(202)),[hold,hold,1]);
    assert.deepEqual(observed,[[88,0,0,1],[88,0,2,0],[88,0,10,1]]);const samples=rows(r,61);assert.deepEqual(samples,[[61,handle(r,2),2,wait===1?1:2]]);
    const recs=rows(r,95);const wanted=[[95,101,0,0],[95,102,a,2*a],...(success?[[95,201,a,2*a],[95,202,total,2*total]]:[]),[95,0,total,2*total]];assert.deepEqual(recs,wanted);
    // Verify the application's same-task ownership protocol by call/return
    // order and invariant checkpoints, not an inferred kernel holder ID.
    for(const tag of (success?[1,2]:[1])){const take=ops.get(tag*100+1),give=ops.get(tag*100+2);const before=recs.find(e=>e[1]===take.id),after=recs.find(e=>e[1]===give.id);assert(take.retAt<eventAt(r,before)&&eventAt(r,before)<eventAt(r,after)&&eventAt(r,after)<give.callAt);}
    if(success){assert(ops.get(102).callAt<ops.get(201).retAt);assert(selected(r,2).some(e=>e[2]===hold));}
    let out=`Initial mutex availability: 1\nObserver tick 2: B ${statusName(samples[0][3])}; availability 0\n`;
    for(const [tag,name] of [[1,'A'],[2,'B']]){out+=operationLine(`${name} Take`,ops.get(tag*100+1),'availability');if(ops.has(tag*100+2)){for(const [id,desc] of [[tag*100+1,'before'],[tag*100+2,'before release']]){const row=recs.find(e=>e[1]===id);out+=`${name} owned ${desc}: count ${row[2]}; checksum ${row[3]}\n`;}out+=operationLine(`${name} Give`,ops.get(tag*100+2),'availability');}else out+=`${name} did not acquire the mutex; no protected access or Give\n`;}
    out+=`Successful acquisitions: ${acquired} / 2; same-task releases: ${acquired}\nFinal record: count ${total}; checksum ${2*total}\nFinal mutex availability: 1\n`;
    assert.equal(r.stdout,out);assert.deepEqual(r.events.at(-1),[100,2+acquired,2*acquired,10]);
};}

export async function runCh89Tests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});page.on('pageerror',e=>errors.push(String(e)));
    const editor=page.locator('#code'),profile=page.locator('#profile-select');
    const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());const mb=await response.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(new URL('assets/sources.json',base).href);assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    const baseline=(ch,id)=>sources['/'+sc(ch,id)+'.c'];
    async function open(ch,id){await page.goto(new URL(`chapters/${String(ch).padStart(2,'0')}/${id}/`,base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');const mode=modeFor(id);assert.equal(await page.locator('#scenario').inputValue(),sc(ch,id));assert.deepEqual(manifest.scenarioProfiles[sc(ch,id)],[mode]);assert.equal(await profile.inputValue(),mode);assert(!await page.locator('#profile-field').isVisible());assert.equal(await editor.inputValue(),baseline(ch,id));}
    function identity(r,src,ch,id){const mode=modeFor(id),p=manifest.profiles[mode],expected={protocol:1,scenario:sc(ch,id),mode,profileId:mode,sourceHash:sha(src),manifestHash:mhash,configHash:sha(sources[p.configPath])};assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,mode);assert.equal(r.profileId,mode);assert.equal(r.kernelLinked,mode===ACTUAL);assert.equal(r.kernelRevision,mode===ACTUAL?'0adc196d4bd52a2d91102b525b0aafc1e14a2386':null);assert.deepEqual(r.linkedObjects,p.objects);if(mode===MODEL)assert(!r.events.some(e=>[1,41,42].includes(e[0])));}
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function check(ch,id,edits,oracle,summary){const src=editDefines(baseline(ch,id),edits);await set(src);const r=await run();assert.equal(r.status,1);assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assert.equal(r.events.at(-1)[0],100);assertSealedOutput(r);identity(r,src,ch,id);oracle(r);assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');assert(await page.locator('#trace-table tbody tr').count()>=4);return r;}
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function incomplete(src,summary,{assertion=false}={}){await set(src);const r=await run();if(assertion){assert.equal(r.status,2);assert.equal(r.error,99);assert(!rows(r,100).length);}else{assert.equal(r.status,1);assert(rows(r,100).length===1);}assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'false');if(!assertion)assert.match(await page.locator('#status').innerText(),/incomplete/i);return r;}
    try{
        await open(8,ch8[0]);
        const modelCases=[[{},0,0],[{UPDATE_MODE:1},0,1],[{UPDATE_MODE:2},0,2],[{UPDATE_MODE:3},0,3],[{START_COUNT:7},7,0],[{START_COUNT:7,UPDATE_MODE:1},7,1],[{START_COUNT:7,UPDATE_MODE:2},7,2],[{START_COUNT:19,UPDATE_MODE:2},19,2],[{START_COUNT:31,UPDATE_MODE:3},31,3]];
        const modelResults=[];for(const [edits,start,mode] of modelCases)modelResults.push(await check(8,ch8[0],edits,modelOracle(start,mode),'interleaving-summary'));assert.notEqual(modelResults[0].elfHash,modelResults[1].elfHash);
        const model=baseline(8,ch8[0]);await incomplete(editDefines(model,{UPDATE_MODE:4}),'interleaving-summary',{assertion:true});
        const badModel=model.replace('lab_event(92, id, step_count, value);','lab_event(92, id, step_count, value + 1);');assert.notEqual(badModel,model);await incomplete(badModel,'interleaving-summary');
        await open(8,ch8[1]);
        const updates=[[{},0,0,3000],[{PROTECT_UPDATE:1},0,1,3000],[{START_COUNT:7},7,0,3000],[{START_COUNT:7,PROTECT_UPDATE:1},7,1,3000],[{WORK_ITERATIONS:10},0,0,10],[{WORK_ITERATIONS:6000},0,0,6000],[{START_COUNT:37,WORK_ITERATIONS:4000,PROTECT_UPDATE:1},37,1,4000]];
        const updateResults=[];for(const [edits,start,protect,work] of updates)updateResults.push(await check(8,ch8[1],edits,updateOracle(start,protect,work),'shared-update-summary'));assert.notEqual(updateResults[0].elfHash,updateResults[1].elfHash);
        const update=baseline(8,ch8[1]);await incomplete(editDefines(update,{WORK_ITERATIONS:6001}),'shared-update-summary',{assertion:true});
        const absentStore=update.replace('lab_event(92, tag, 2, next);','if (tag != 1) lab_event(92, tag, 2, next);');assert.notEqual(absentStore,update);await incomplete(absentStore,'shared-update-summary');
        const wrongReads=update.replace('lab_event(92, tag, 1, local);','lab_event(92, tag, 1, local + 1);');assert.notEqual(wrongReads,update);await incomplete(wrongReads,'shared-update-summary');
        const wrongFinal=update.replace('lab_event(100, 2, final_count, horizon);','lab_event(100, 2, final_count + 1, horizon);');assert.notEqual(wrongFinal,update);await incomplete(wrongFinal,'shared-update-summary');
        const wrongWork=update.replace('lab_event(94, 0, WORK_ITERATIONS, RELEASE_TICKS);','lab_event(94, 0, WORK_ITERATIONS + 6000, RELEASE_TICKS);');assert.notEqual(wrongWork,update);await incomplete(wrongWork,'shared-update-summary');
        await open(8,ch8[2]);
        const regions=[[{},0,3000],[{PROTECTION_MODE:1},1,3000],[{PROTECTION_MODE:2},2,3000],[{WORK_ITERATIONS:10},0,10],[{WORK_ITERATIONS:10,PROTECTION_MODE:1},1,10],[{WORK_ITERATIONS:10,PROTECTION_MODE:2},2,10],[{WORK_ITERATIONS:6000},0,6000],[{WORK_ITERATIONS:6000,PROTECTION_MODE:1},1,6000],[{WORK_ITERATIONS:4000},0,4000],[{WORK_ITERATIONS:4000,PROTECTION_MODE:2},2,4000]];
        const regionResults=[];for(const [edits,mode,work] of regions)regionResults.push(await check(8,ch8[2],edits,protectionOracle(mode,work),'protection-summary'));assert.notEqual(regionResults[0].elfHash,regionResults[1].elfHash);
        const region=baseline(8,ch8[2]);const wrongHook=region.replace('lab_event(92, 1, 2, hook_after);','lab_event(92, 1, 2, hook_after + 1);');assert.notEqual(wrongHook,region);await incomplete(wrongHook,'protection-summary');
        const wrongHookLimit=region.replace('lab_event(92, 1, 1, hook_before);','lab_event(92, 1, 1, hook_before + 10000);').replace('lab_event(92, 1, 2, hook_after);','lab_event(92, 1, 2, hook_after + 10000);');assert.notEqual(wrongHookLimit,region);await incomplete(wrongHookLimit,'protection-summary');
        const unlocked=editDefines(region,{PROTECTION_MODE:2});const wrongLock=unlocked.replace('lab_event(93, 0, WORK_ITERATIONS, PROTECTION_MODE);','lab_event(93, 0, WORK_ITERATIONS, 0);');assert.notEqual(wrongLock,unlocked);await incomplete(wrongLock,'protection-summary');
        await open(8,ch8[3]);
        const owners=[[{},3,3,2,3],[{B_INCREMENT:5},3,3,2,5],[{A_INCREMENT:4,B_INCREMENT:5},3,3,4,5],[{A_COUNT:2},2,3,2,3],[{A_COUNT:1,B_COUNT:2,A_INCREMENT:4,B_INCREMENT:7},1,2,4,7]];
        const ownerResults=[];for(const [edits,na,nb,a,b] of owners)ownerResults.push(await check(8,ch8[3],edits,ownerOracle(na,nb,a,b),'single-owner-summary'));assert.notEqual(ownerResults[0].elfHash,ownerResults[1].elfHash);
        const owner=baseline(8,ch8[3]);const wrongReceipt=owner.replace('lab_event(93, id, tick, item.amount);','lab_event(93, id, tick, item.amount + 1);');assert.notEqual(wrongReceipt,owner);await incomplete(wrongReceipt,'single-owner-summary');
        const wrongOwnerHorizon=owner.replace('lab_event(97, 0, horizon, remaining);','lab_event(97, 0, horizon - 1, remaining);');assert.notEqual(wrongOwnerHorizon,owner);await incomplete(wrongOwnerHorizon,'single-owner-summary');
        await widths();console.log('PASS Chapter 8 standalone model schedules, real shared lost/protected update, actual scheduler suspension vs tick-hook and critical region, single-owner copied aggregation with changed C');
        await open(9,ch9[0]);
        const binaryCases=[[{},4,2],[{LAST_GIVE_TICK:7},7,2],[{LAST_GIVE_TICK:5},5,2],[{LAST_TAKE_WAIT:1},4,1],[{LAST_GIVE_TICK:6},6,2],[{LAST_GIVE_TICK:7,LAST_TAKE_WAIT:1},7,1]];
        const bResults=[];for(const [edits,last,wait] of binaryCases)bResults.push(await check(9,ch9[0],edits,binaryOracle(last,wait),'synchronization-summary'));assert.notEqual(bResults[0].elfHash,bResults[1].elfHash);
        const binary=baseline(9,ch9[0]);await incomplete(editDefines(binary,{LAST_GIVE_TICK:8}),'synchronization-summary',{assertion:true});
        const badCount=binary.replace('lab_event(85, id, r->sampled_tick, r->count);','lab_event(85, id, r->sampled_tick, id == 101 ? 3 : r->count);');assert.notEqual(badCount,binary);await incomplete(badCount,'synchronization-summary');
        const wrongSemHorizon=binary.replace('lab_event(88, 0, horizon, final);','lab_event(88, 0, horizon - 1, final);');assert.notEqual(wrongSemHorizon,binary);await incomplete(wrongSemHorizon,'synchronization-summary');
        const missingFailed=binary.replace('lab_event(82, id, r->call, (give ? 100 : 200) + wait);','if (id != 103) lab_event(82, id, r->call, (give ? 100 : 200) + wait);').replace('lab_event(83, id, r->returned, r->success);','if (id != 103) lab_event(83, id, r->returned, r->success);').replace('lab_event(85, id, r->sampled_tick, r->count);','if (id != 103) lab_event(85, id, r->sampled_tick, r->count);').replace('lab_event(100, 6, accepted + received, horizon);','lab_event(100, 5, accepted + received, horizon);');assert.notEqual(missingFailed,binary);await incomplete(missingFailed,'synchronization-summary');
        await open(9,ch9[1]);
        const countCases=[[{},2,3,4,6,2],[{TAKE_WAIT_TICKS:5},2,5,4,6,2],[{TAKE_WAIT_TICKS:4},2,4,4,6,2],[{POOL_CAPACITY:3},3,3,4,6,2],[{SERVICE_A:2},2,3,2,6,2],[{SERVICE_A:2,SERVICE_B:4,SERVICE_C:3},2,3,2,4,3]];
        const cResults=[];for(const [edits,cap,wait,a,b,c] of countCases)cResults.push(await check(9,ch9[1],edits,countingOracle(cap,wait,a,b,c),'synchronization-summary'));assert.notEqual(cResults[0].elfHash,cResults[1].elfHash);
        const count=baseline(9,ch9[1]);const missing=count.replace('lab_event(83, id, r->returned, r->success);','if (id != 101) lab_event(83, id, r->returned, r->success);');assert.notEqual(missing,count);await incomplete(missing,'synchronization-summary');
        await open(9,ch9[2]);
        const mutexCases=[[{},4,2,2,3],[{B_WAIT_TICKS:5},4,5,2,3],[{A_HOLD_TICKS:2},2,2,2,3],[{A_HOLD_TICKS:2,B_INCREMENT:4},2,2,2,4],[{B_WAIT_TICKS:3},4,3,2,3],[{A_HOLD_TICKS:2,B_WAIT_TICKS:1},2,1,2,3],[{B_WAIT_TICKS:4,A_INCREMENT:4,B_INCREMENT:7},4,4,4,7]];
        const mResults=[];for(const [edits,hold,wait,a,b] of mutexCases)mResults.push(await check(9,ch9[2],edits,mutexOracle(hold,wait,a,b),'synchronization-summary'));assert.notEqual(mResults[0].elfHash,mResults[1].elfHash);
        await widths();console.log('PASS Chapter 9 real binary signal full/empty/wake, counting permit bounded acquire/return, and mutex ownership/invariant/timeout with exact C output and actual events');
        const mutex=baseline(9,ch9[2]);const badMutex=mutex.replace('lab_event(95, operation + 2, after[index].count, after[index].checksum);','lab_event(95, operation + 2, after[index].count, after[index].checksum + 1);');assert.notEqual(mutex,badMutex);await incomplete(badMutex,'synchronization-summary');
        // Cancellation holds a real pinned kernel asset request, not a fake
        // successful response. The prior output is invalidated on edit.
        await set(mutex);const urlPattern='**/assets/'+manifest.profiles[ACTUAL].objects.find(name=>name.endsWith('tasks.o'));let release,reached;const held=new Promise(resolve=>release=resolve),seen=new Promise(resolve=>reached=resolve);
        await page.route(urlPattern,async route=>{reached();await held;try{await route.continue();}catch{}});
        try{await page.click('#run');let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Actual pinned kernel request not observed')),15000);})]);}finally{clearTimeout(timer);}await page.click('#stop');assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}finally{release();await page.unroute(urlPattern);}
        await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);
        await check(9,ch9[2],{B_WAIT_TICKS:4},mutexOracle(4,4,2,3),'synchronization-summary');
        await editorTools(page);const [d]=await Promise.all([page.waitForEvent('download'),page.locator('#download-bundle').click()]);assert.equal(await d.failure(),null);const bundle=readZip(await readFile(await d.path()));assert.equal(bundle.get('main.c'),await editor.inputValue());assert.equal(bundle.get('FreeRTOSConfig.h'),sources[manifest.profiles[ACTUAL].configPath]);
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);console.log('PASS Chapter 8–9 invalid, incomplete and malformed traces, bounded Stop/recovery and exact fixed-profile source ZIP');
    }finally{await page.close();}
}
