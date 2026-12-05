import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,openDisclosure} from './console.mjs';

const ACTUAL='freertos-browser', MODEL='concept-model';
const ch6=['nested-calls-and-context','ready-list-model','kernel-list-selection'];
const ch7=['queue-copy-and-capacity','queue-block-wake-and-timeout','queue-backpressure-and-loss','pointer-queue-ownership'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const scenario=(ch,id)=>'ch'+ch+'-'+id;
const names=['Idle','A','B','H'];
const editDefines=(source,edits)=>Object.entries(edits).reduce((s,[name,value])=>{
    const pattern=new RegExp('^#define '+name+' [0-9]+$','gm');
    assert.equal([...s.matchAll(pattern)].length,1,'One exact source edit '+name);
    return s.replace(pattern,'#define '+name+' '+value);
},source);
const mapping=(r,tag)=>{
    const found=rows(r,40).filter(e=>e[2]===tag);
    assert.equal(found.length,1,'One actual handle mapping for tag '+tag);return found[0][1];
};
const switched=(r,tag)=>rows(r,1).filter(e=>e[1]===mapping(r,tag));
function eventIndex(r,row){const idx=r.events.indexOf(row);assert(idx>=0);return idx;}

// Bind actual queue call/return, payload and samples by explicit operation ID.
// Do not infer simultaneous occupancy from samples after preemptible APIs.
function queueOps(r) {
    const ops=new Map(), capacities=new Map();
    rows(r,87).forEach(([k,q,t,depth])=>{assert(!capacities.has(q));assert(depth>0);capacities.set(q,depth);});
    for(const row of rows(r,82)) {
        const [k,id,t,packed]=row,q=Math.floor(packed/1000),op=Math.floor(packed%1000/100),wait=packed%100;
        assert(!ops.has(id)&&id%100>=1&&op>=1&&op<=3);assert(capacities.has(q));
        ops.set(id,{id,tag:Math.floor(id/100),q,op,wait,call:t,callAt:eventIndex(r,row)});
    }
    for(const k of [83,84,85,86,89])for(const row of rows(r,k)) {
        const [kind,id,a,b]=row,item=ops.get(id);assert(item,'Associated actual operation ID');
        const name=({83:'returned',84:'payload',85:'sample',86:'slot',89:'retained'})[k];
        assert(!(name in item),'Unique '+name+' per operation');
        item[name]=k===86?b:[a,b];item[name+'At']=eventIndex(r,row);
    }
    for(const item of ops.values()) {
        assert(item.returned&&item.sample);
        const [time,ok]=item.returned;
        assert(ok===0||ok===1);assert(time>=item.call);assert(item.returnedAt>item.callAt);
        assert(item.sample[0]>=time&&item.sample[1]<=capacities.get(item.q));assert(item.sampleAt>item.returnedAt);
        if(!ok&&item.op!==1){assert(!item.payload,'No uninitialized payload on failed receive/peek');assert.equal(item.slot,undefined);}
        if(item.payload)assert(item.op===1?item.payloadAt>item.callAt&&item.payloadAt<item.returnedAt:item.payloadAt>item.returnedAt);
        if(item.slot!==undefined)assert(item.op===1?item.slotAt>item.callAt&&item.slotAt<item.returnedAt:item.slotAt>item.returnedAt);
    }
    const marker=r.events.at(-1);assert.equal(marker[1],ops.size);assert.equal(marker[2],[...ops.values()].filter(x=>x.returned[1]).length);
    for(const [,q,t,count] of rows(r,88)){assert(capacities.has(q));assert(count<=capacities.get(q)&&t<=marker[3]);}
    return {ops:[...ops.values()],capacities,by:(tag,op,q=0)=>[...ops.values()].filter(x=>x.tag===tag&&x.op===op&&x.q===q)};
}
const payloads=ops=>ops.filter(x=>x.returned[1]).map(x=>x.payload);
const statuses=ops=>ops.map(x=>x.returned[1]);
const times=ops=>ops.map(x=>[x.call,x.returned[0]]);
const ordered=xs=>xs.slice().sort((a,b)=>a.id-b.id);
const filter=(q,op,queue=0)=>ordered(q.ops.filter(x=>x.op===op&&x.q===queue));

export async function runCh67Tests(browser,base) {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];
    page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});
    page.on('pageerror',e=>errors.push(String(e)));
    const local=path=>new URL(path,base).href,editor=page.locator('#code'),profile=page.locator('#profile-select');
    const mr=await page.request.get(local('assets/manifest.json'));assert(mr.ok());const mb=await mr.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(local('assets/sources.json'));assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    const baseline=(ch,id)=>{const s=sources['/'+scenario(ch,id)+'.c'];assert.equal(typeof s,'string');return s;};
    const modeFor=id=>id===ch6[1]?MODEL:ACTUAL;
    async function ready(){await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');}
    async function open(ch,id,previousDraft){
        await page.goto(local('chapters/'+String(ch).padStart(2,'0')+'/'+id+'/'));await ready();
        const sc=scenario(ch,id),mode=modeFor(id);
        assert.equal(await page.locator('#scenario').inputValue(),sc);
        assert.deepEqual(manifest.scenarioProfiles[sc],[mode]);
        assert.equal(await profile.inputValue(),mode);assert(!await page.locator('#profile-field').isVisible());
        if(previousDraft!==undefined){assert.equal(await editor.inputValue(),previousDraft,'Edited draft persists across lessons');await editorTools(page);await page.click('#reset');}
        assert.equal(await editor.inputValue(),baseline(ch,id));
    }
    function identity(r,source,ch,id){
        const mode=modeFor(id),p=manifest.profiles[mode],expected={protocol:1,scenario:scenario(ch,id),mode,profileId:mode,sourceHash:sha(source),manifestHash:mhash,configHash:sha(sources[p.configPath])};
        assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));
        assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,mode);assert.equal(r.profileId,mode);
        assert.equal(r.kernelLinked,mode===ACTUAL);assert.equal(r.kernelRevision,mode===ACTUAL?'0adc196d4bd52a2d91102b525b0aafc1e14a2386':null);assert.deepEqual(r.linkedObjects,p.objects);
        if(mode===MODEL)assert(!r.events.some(e=>[1,41,42].includes(e[0])));
    }
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function check(ch,id,edits,oracle,summary){
        const src=editDefines(baseline(ch,id),edits);await set(src);const r=await run();
        assert.equal(r.status,1);assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);
        assert.equal(r.events.at(-1)[0],100);assertSealedOutput(r);identity(r,src,ch,id);oracle(r);
        assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');
        assert(await page.locator('#trace-table tbody tr').count()>=4);
        return r;
    }
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function download(selector){const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());}
    try{
        await open(6,ch6[0]);
        function contextOracle(a,b,da,db){return r=>{
            let expected='';for(const [tag,base,delay] of [[1,a,da],[2,b,db]]){
                const outer=base+5,scratch=outer*2,result=outer+scratch+1,label=names[tag];
                const stages=r.events.filter(e=>[75,76,77,78].includes(e[0])&&e[1]===tag);
                assert.deepEqual(stages,[[75,tag,0,outer],[76,tag,0,scratch],[77,tag,delay,scratch],[78,tag,delay,result]]);
                assert(switched(r,tag).some(e=>e[2]===0));assert(switched(r,tag).some(e=>e[2]===delay));
                expected+=`${label} outer local: ${outer} at tick 0\n${label} nested before delay: ${scratch} at tick 0\n${label} nested after delay: ${scratch} at tick ${delay}\n${label} returned result: ${result} at tick ${delay}\n`;
            }
            const resumeOrder=rows(r,77).map(e=>e[1]);assert.deepEqual(resumeOrder,da<=db?[1,2]:[2,1]);
            assert.equal(r.stdout,expected+'Capture ended at tick 6\n');assert.deepEqual(r.events.at(-1),[100,2,0,6]);
        };}
        const ctxA=await check(6,ch6[0],{},contextOracle(10,100,3,1),'context-summary');
        const ctxB=await check(6,ch6[0],{B_BASE:40},contextOracle(10,40,3,1),'context-summary');assert.notEqual(ctxA.elfHash,ctxB.elfHash);
        await check(6,ch6[0],{A_DELAY_TICKS:2},contextOracle(10,100,2,1),'context-summary');
        await check(6,ch6[0],{B_DELAY_TICKS:4},contextOracle(10,100,3,4),'context-summary');
        await check(6,ch6[0],{A_BASE:17,B_BASE:71,A_DELAY_TICKS:4,B_DELAY_TICKS:2},contextOracle(17,71,4,2),'context-summary');

        await open(6,ch6[1]);
        function readyOracle(prio){return r=>{
            const last=[0,3,3,3],packed=prio[0]+16*prio[1]+256*prio[2];let expected='Concept model (logical decisions, not kernel ticks)\n'+`Priorities: A ${prio[0]}, B ${prio[1]}, H ${prio[2]}\n`;
            const expectedRows=[];
            [3,3,7,2,3,0].forEach((mask,d)=>{
                const ready=[1,2,3].filter(t=>mask&(1<<(t-1)));
                const rank=(t)=>((t-last[prio[t-1]]-1+3)%3);
                const winner=ready.slice().sort((a,b)=>prio[b-1]-prio[a-1]||rank(a)-rank(b))[0]??0;
                const p=winner?prio[winner-1]:0,next=winner?winner%3+1:0;
                if(winner)last[p]=winner;
                expectedRows.push([79,d,mask,packed],[80,d,winner,p],[81,d,p,next]);
                expected+=`Decision ${d} ready buckets:`+[3,2,1].map(p=>` p${p}: ${ready.filter(t=>prio[t-1]===p).map(t=>names[t]).join(' ')||'empty'}`).join('')+'\n';
                expected+=`Decision ${d} selected: ${names[winner]} p${p}; ${winner?'next scan starts '+names[next]:'no worker ready'}\n`;
            });
            assert.deepEqual(r.events.filter(e=>[79,80,81].includes(e[0])),expectedRows);assert.equal(r.stdout,expected);assert.deepEqual(r.events.at(-1),[100,6,0,5]);
        };}
        for(const [edits,p] of [[{},[2,2,3]],[{H_PRIORITY:1},[2,2,1]],[{B_PRIORITY:3},[2,3,3]],[{A_PRIORITY:3,B_PRIORITY:1,H_PRIORITY:2},[3,1,2]],[{A_PRIORITY:1,B_PRIORITY:1,H_PRIORITY:1},[1,1,1]]])
            await check(6,ch6[1],edits,readyOracle(p),'ready-model-summary');
        const modelRun=await page.evaluate(()=>window.output),modelSource=await editor.inputValue();
        const modelTrace=JSON.parse((await download('button:has-text("Export recorded trace")')).toString());
        assert.equal(modelTrace.observationDomain,'logical decision indices (not elapsed time, kernel ticks or physical measurements)');
        assert.equal(modelTrace.kernel,null);assert.equal(modelTrace.submittedSource,modelSource);assert.deepEqual(modelTrace.result,modelRun);
        await editorTools(page);const modelZip=readZip(await download('#download-bundle'));
        assert.equal(modelZip.get('main.c'),modelSource);assert.match(modelZip.get('README.txt'),/Scenario observation domain: logical decision indices/);
        await set(editDefines(baseline(6,ch6[1]),{H_PRIORITY:4}));const invalidModel=await run();assert.equal(invalidModel.status,2);assert.equal(invalidModel.error,99);assert.equal(rows(invalidModel,100).length,0);assert.equal(await page.locator('#ready-model-summary').getAttribute('data-successful-capture'),'false');

        const readySource=baseline(6,ch6[1]),wrongCursor=readySource.replace('lab_event(81, d, selected_priority[d], next_scan[d]);','lab_event(81, d, selected_priority[d], d == 0 ? 3 : next_scan[d]);');
        assert.notEqual(wrongCursor,readySource);await set(wrongCursor);const impossibleCursor=await run();
        assert.equal(impossibleCursor.status,1);assert.equal(rows(impossibleCursor,100).length,1);assert.equal(await page.locator('#ready-model-summary').getAttribute('data-successful-capture'),'false');

        await open(6,ch6[2]);
        function kernelOracle(da,db){return r=>{
            const expectedSamples=[0,1,3,4,5].flatMap(t=>[1,2].map(tag=>[61,mapping(r,tag),t,t===0||t===(tag===1?da:db)?1:2]));
            assert.deepEqual(rows(r,61),expectedSamples);
            const phases=rows(r,63);for(const [tag,delay] of [[1,da],[2,db]]){
                assert.deepEqual(phases.filter(e=>e[1]===tag),[[63,tag,0,1],[63,tag,delay,2]]);assert(switched(r,tag).some(e=>e[2]===delay));
            }
            assert.deepEqual(phases.filter(e=>e[3]===2).map(e=>e[1]),da<=db?[1,2]:[2,1]);
            const expected=[0,1,3,4,5].flatMap(t=>[[1,da],[2,db]].map(([tag,d])=>`${names[tag]} sampled ${t===0||t===d?'Ready':'Blocked'} at tick ${t}\n`)).join('')+
                `A called delay at tick 0; resumed at tick ${da}\nB called delay at tick 0; resumed at tick ${db}\nCapture ended at tick 7\n`;
            assert.equal(r.stdout,expected);assert.deepEqual(r.events.at(-1),[100,2,10,7]);
        };}
        for(const [edits,da,db] of [[{},3,5],[{A_DELAY:4},4,5],[{B_DELAY:3},3,3],[{A_DELAY:5,B_DELAY:2},5,2]])await check(6,ch6[2],edits,kernelOracle(da,db),'kernel-selection-summary');
        await widths();
        console.log('PASS Chapter 6 genuine nested call continuation, standalone ready-list priority/cyclic model and sampled actual kernel selection');

        await open(7,ch7[0]);
        function copyOracle(depth,third){return r=>{
            const q=queueOps(r),expected=[],contents=[];
            function call(op,item){
                let ok=0,payload=item;
                if(op===1){ok=Number(contents.length<depth);if(ok)contents.push(item);}
                else if(contents.length){ok=1;payload=contents[0];if(op===2)contents.shift();}
                expected.push({op,ok,payload,count:contents.length});
            }
            call(1,[1,10]);call(3);call(1,[2,20]);call(1,[3,third]);
            while(contents.length)call(2);
            call(2);call(3);
            const ops=ordered(q.ops);assert.deepEqual([...q.capacities],[[0,depth]]);
            assert.deepEqual(ops.map(x=>x.op),expected.map(x=>x.op));assert.deepEqual(statuses(ops),expected.map(x=>x.ok));
            assert.deepEqual(ops.map(x=>x.payload),expected.map(x=>x.payload));assert.deepEqual(ops.map(x=>x.sample[1]),expected.map(x=>x.count));
            assert(ops.every(x=>x.call===0&&x.returned[0]===0&&x.wait===0));assert.deepEqual(rows(r,88),[[88,0,0,0],[88,0,0,0]]);
            let stdout=`Queue depth: ${depth}\n`;
            expected.forEach((x,i)=>{stdout+=`${['','Send','Receive','Peek'][x.op]} ${i+1}: ${x.payload?'item '+x.payload[0]+' / value '+x.payload[1]+'; ':''}${x.ok?'success':'failure'}; sampled count ${x.count}\n`;});
            stdout+=`Queue empty final sample: 0\nCompleted API calls: ${expected.length}; successful calls: ${expected.filter(x=>x.ok).length}\n`;
            assert.equal(r.stdout,stdout);assert.deepEqual(r.events.at(-1),[100,expected.length,expected.filter(x=>x.ok).length,0]);
        };}
        const copyA=await check(7,ch7[0],{},copyOracle(2,30),'queue-summary');
        const copyB=await check(7,ch7[0],{QUEUE_DEPTH:3},copyOracle(3,30),'queue-summary');assert.notEqual(copyA.elfHash,copyB.elfHash);
        await check(7,ch7[0],{QUEUE_DEPTH:1},copyOracle(1,30),'queue-summary');
        await check(7,ch7[0],{QUEUE_DEPTH:3,THIRD_VALUE:99},copyOracle(3,99),'queue-summary');
        await check(7,ch7[0],{THIRD_VALUE:73},copyOracle(2,73),'queue-summary');
        await widths();

        await open(7,ch7[1]);
        function blockOracle(wait,last,hold){return r=>{
            const q=queueOps(r),recv=filter(q,2),send=filter(q,1),drain=2+hold;
            const accepted=wait>=hold,sendEnd=accepted?drain:2+wait,lastEnd=accepted?drain:drain+last;
            assert.deepEqual([...q.capacities],[[0,1]]);assert.deepEqual(statuses(recv),[1,1,Number(accepted)]);assert.deepEqual(statuses(send),[1,1,Number(accepted)]);
            assert.deepEqual(times(recv),[[0,2],[drain,drain],[drain,lastEnd]]);assert.deepEqual(times(send),[[2,2],[2,2],[2,sendEnd]]);
            assert.deepEqual(payloads(recv),accepted?[[0,10],[0,20],[0,30]]:[[0,10],[0,20]]);assert.deepEqual(send.map(s=>s.payload),[[0,10],[0,20],[0,30]]);
            assert.deepEqual(rows(r,61),[[61,mapping(r,1),1,2],[61,mapping(r,2),1,2],[61,mapping(r,1),3,2],[61,mapping(r,2),3,wait===1?1:2]]);
            const observed=rows(r,88);assert.deepEqual(observed,[[88,0,0,0],[88,0,1,0],[88,0,3,1],[88,0,10,0]]);
            // Real wakeups can run before a lower sender API returns.
            assert(recv[0].returnedAt<send[0].returnedAt);
            if(accepted){assert(recv[2].returnedAt<send[2].returnedAt);assert(send[2].callAt<recv[1].callAt);}
            assert(switched(r,1).some(e=>e[2]===2));assert(switched(r,2).some(e=>e[2]===sendEnd));
            let stdout=`Observer tick 1: receiver Blocked; sender Blocked; count 0\nObserver tick 3: receiver Blocked; sender ${wait===1?'Ready':'Blocked'}; count 1\n`;
            for(const [list,label] of [[recv,'Receiver'],[send,'Sender']])list.forEach((x,i)=>{stdout+=`${label} ${i+1}: call ${x.call}, return ${x.returned[0]}; elapsed ${x.returned[0]-x.call}; ${x.returned[1]?'success':'failure'}; ${x.payload?'item '+x.payload[1]+'; ':''}sampled count ${x.sample[1]}\n`;});
            stdout+=`Final queue count sample: 0\nCompleted API calls: 6; successful calls: ${accepted?6:4}\n`;assert.equal(r.stdout,stdout);
            assert.deepEqual(r.events.at(-1),[100,6,accepted?6:4,10]);
        };}
        // Avoid equality expiry races in this oracle: each case deliberately
        // has definite time remaining or an earlier timeout.
        for(const [edits,w,l,h] of [[{},5,2,4],[{SEND_WAIT_TICKS:2},2,2,4],[{SEND_WAIT_TICKS:2,LAST_RECEIVE_WAIT:1},2,1,4],[{HOLD_TICKS:3},5,2,3],[{SEND_WAIT_TICKS:1,HOLD_TICKS:3,LAST_RECEIVE_WAIT:1},1,1,3]])
            await check(7,ch7[1],edits,blockOracle(w,l,h),'queue-summary');

        // Independent discrete schedule for fixed browser assumptions:
        // high priority producer offers before same-tick lower consumer,
        // a full positive-wait call may resume as soon as a receive frees space.
        function pressureExpected(depth,wait,gap,service){
            const contents=[],offers=[],services=[];let pending=null,next=0,sequence=1;
            function finish(item,t,ok){offers.push({id:item.id,call:item.call,ret:t,ok});pending=null;next=t+gap;}
            for(let t=0;t<=18;t++){
                if(pending&&pending.call+wait===t)finish(pending,t,0);
                if(sequence<=6&&!pending&&t===next){
                    const item={id:sequence++,call:t};
                    if(contents.length<depth){contents.push(item.id);finish(item,t,1);}
                    else if(wait===0)finish(item,t,0);
                    else pending=item;
                }
                if(t%service===0){
                    services.push({tick:t,item:contents.shift()??null});
                    if(pending&&contents.length<depth){contents.push(pending.id);finish(pending,t,1);}
                }
            }
            return {offers,services,remaining:contents.length};
        }
        await open(7,ch7[2]);
        function pressureOracle(depth,wait,gap,service){return r=>{
            const q=queueOps(r),offers=filter(q,1),receives=filter(q,2),expected=pressureExpected(depth,wait,gap,service);
            assert.deepEqual([...q.capacities],[[0,depth]]);assert.deepEqual(offers.map(o=>({id:o.payload[0],call:o.call,ret:o.returned[0],ok:o.returned[1]})),expected.offers);
            assert.deepEqual(receives.map(o=>({tick:o.call,item:o.payload?.[0]??null})),expected.services);
            const accepted=expected.offers.filter(o=>o.ok).map(o=>o.id),delivered=expected.services.filter(o=>o.item!==null).map(o=>o.item);
            assert.deepEqual(delivered,accepted.slice(0,delivered.length),'Actual accepted FIFO prefix, no invented/lost duplicate items');
            const sample=rows(r,61);assert.equal(sample.length,1);assert.deepEqual(sample[0].slice(0,3),[61,mapping(r,1),5]);
            const producerState=sample[0][3];assert([1,2].includes(producerState));
            const samples=rows(r,88);assert.deepEqual(samples.map(e=>e[2]),[0,5,20]);assert.equal(samples.at(-1)[3],expected.remaining);
            let stdout=`Queue depth ${depth}; send wait ${wait} ticks\nObserver tick 5: producer ${producerState===2?'Blocked':'Ready'}; count ${samples[1][3]}\n`;
            offers.forEach(o=>{stdout+=`Offer ${o.payload[0]}: call ${o.call}, return ${o.returned[0]}; elapsed ${o.returned[0]-o.call}; ${o.returned[1]?'accepted':'dropped'}; sampled count ${o.sample[1]}\n`;});
            receives.forEach((o,i)=>{stdout+=`Service ${i+1} at tick ${o.call}: ${o.payload?'received item '+o.payload[0]:'empty'}; sampled count ${o.sample[1]}\n`;});
            stdout+=`Offered 6; accepted ${accepted.length}; dropped ${6-accepted.length}\nDelivered ${delivered.length}; final queue count sample ${expected.remaining}\n`;
            assert.equal(r.stdout,stdout);assert.deepEqual(r.events.at(-1),[100,6+expected.services.length,accepted.length+delivered.length,20]);
        };}
        for(const [edits,depth,wait,gap,svc] of [[{},2,0,1,3],[{SEND_WAIT_TICKS:4},2,4,1,3],[{QUEUE_DEPTH:3},3,0,1,3],[{PRODUCER_GAP:2},2,0,2,3],[{QUEUE_DEPTH:1,CONSUMER_GAP:2,SEND_WAIT_TICKS:3},1,3,1,2]])
            await check(7,ch7[2],edits,pressureOracle(depth,wait,gap,svc),'queue-summary');

        await open(7,ch7[3]);
        function pointerOracle(pool,service){return r=>{
            const q=queueOps(r);assert.deepEqual([...q.capacities],[[1,pool],[2,pool]]);
            const acq=filter(q,2,1),pub=filter(q,1,2),recv=filter(q,2,2),rel=filter(q,1,1);
            assert.equal(q.ops.length,16);assert(q.ops.every(x=>x.returned[1]===1));assert.deepEqual(rows(r,88),[[88,1,0,pool],[88,2,0,0],[88,1,20,pool],[88,2,20,0]]);
            const acquired=[];for(let i=0;i<4;i++)acquired.push(Math.max(i>0?acquired[i-1]+1:0,i>=pool?(i-pool+1)*service:0));
            let stdout=`Pool size: ${pool}; service: ${service} ticks\n`;
            for(let i=0;i<4;i++){
                const slot=i%pool,val=(i+1)*10+7;
                assert.deepEqual([acq[i].slot,pub[i].slot,recv[i].slot,rel[i].slot],[slot,slot,slot,slot]);
                assert.deepEqual(pub[i].payload,[i+1,val]);assert.deepEqual(recv[i].payload,[i+1,val]);assert.deepEqual(recv[i].retained,[i+1,val]);
                assert(!acq[i].payload&&!rel[i].payload);
                assert.deepEqual([acq[i].returned[0],pub[i].returned[0],recv[i].returned[0],rel[i].returned[0]],[acquired[i],acquired[i],i*service,(i+1)*service]);
                assert(recv[i].retainedAt<rel[i].callAt);
                if(i>=pool){
                    // Free send is permitted to transfer ownership and wake a
                    // producer before the sender's return checkpoint is logged.
                    assert(rel[i-pool].callAt<acq[i].returnedAt);
                    assert(recv[i-pool].retainedAt<pub[i].callAt);
                }
                stdout+=`Producer packet ${i+1}: slot ${slot}, acquired tick ${acquired[i]}, published return ${acquired[i]}\nConsumer packet ${i+1}: slot ${slot}, acquired tick ${i*service}, value ${val}\nRetained item ${i+1} / value ${val}; free return tick ${(i+1)*service}\n`;
            }
            stdout+=`Final samples: free ${pool}, ready 0\nVerified distinct free slots: ${pool} (all restored)\nDelivered 4 packets\n`;assert.equal(r.stdout,stdout);assert.deepEqual(r.events.at(-1),[100,16,16,20]);
        };}
        for(const [edits,p,s] of [[{},2,3],[{POOL_SIZE:1},1,3],[{SERVICE_TICKS:4},2,4],[{POOL_SIZE:3,SERVICE_TICKS:2},3,2]])
            await check(7,ch7[3],edits,pointerOracle(p,s),'queue-summary');
        await widths();
        console.log('PASS Chapter 7 actual queue struct copy/peek/FIFO/capacity, finite sender/receiver block and timeouts, backpressure/loss and safe static pointer pool ownership');

        // A missing middle observer sample must not become inferred state,
        // nor may inconsistent retained-packet evidence appear complete.
        await open(7,ch7[1],editDefines(baseline(7,ch7[1]),{SEND_WAIT_TICKS:1,HOLD_TICKS:3,LAST_RECEIVE_WAIT:1}));
        const timed=baseline(7,ch7[1]),missingState=timed.replace('lab_event(61, (unsigned)receiver_handle, s->tick, (unsigned)s->receiver);','if (s->tick != 1) lab_event(61, (unsigned)receiver_handle, s->tick, (unsigned)s->receiver);');
        assert.notEqual(missingState,timed);await set(missingState);const unsampled=await run();
        assert.equal(unsampled.status,1);assert.equal(rows(unsampled,100).length,1);assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        await open(7,ch7[3],editDefines(baseline(7,ch7[3]),{POOL_SIZE:3,SERVICE_TICKS:2}));
        const pointer=baseline(7,ch7[3]),wrongRetained=pointer.replace('lab_event(89, 201 + 2*i, retained_sequence[i], retained_value[i]);','lab_event(89, 201 + 2*i, retained_sequence[i], retained_value[i] + 1);');
        assert.notEqual(wrongRetained,pointer);await set(wrongRetained);const inconsistent=await run();assert.equal(inconsistent.status,1);assert.equal(rows(inconsistent,100).length,1);
        assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        const duplicateSlots=pointer.replaceAll('lab_event(86, id, 0, r->slot);','lab_event(86, id, 0, 0);');
        assert.notEqual(duplicateSlots,pointer);await set(duplicateSlots);const duplicate=await run();
        assert.equal(duplicate.status,1);assert.equal(rows(duplicate,100).length,1);assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        // After workers park and the measured window seals, replace one free
        // token with a second copy of a different valid static slot. There is
        // no concurrent dereference; the count alone remains correct.
        const duplicateFree=pointer.replace('    unsigned distinct = verify_free_slots();',
            '    Packet *discarded; Packet *duplicate;\n    configASSERT(xQueueReceive(free_queue, &discarded, 0) == pdPASS);\n    configASSERT(xQueuePeek(free_queue, &duplicate, 0) == pdPASS);\n    configASSERT(xQueueSend(free_queue, &duplicate, 0) == pdPASS);\n    configASSERT(uxQueueMessagesWaiting(free_queue) == POOL_SIZE);\n    unsigned distinct = verify_free_slots();');
        assert.notEqual(duplicateFree,pointer);await set(duplicateFree);const badFree=await run();
        assert.equal(badFree.status,2);assert.equal(badFree.error,99);assert.equal(rows(badFree,100).length,0);
        assert(!badFree.stdout.includes('Verified distinct free slots'));assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');

        await open(7,ch7[2],editDefines(baseline(7,ch7[2]),{QUEUE_DEPTH:1,CONSUMER_GAP:2,SEND_WAIT_TICKS:3}));
        const pressure=baseline(7,ch7[2]),wrongConcurrentFinal=pressure.replace('lab_event(88, 0, xTaskGetTickCount(), remaining);','lab_event(88, 0, xTaskGetTickCount(), remaining + 1);');
        assert.notEqual(wrongConcurrentFinal,pressure);await set(wrongConcurrentFinal);const badConcurrent=await run();
        assert.equal(badConcurrent.status,1);assert.equal(rows(badConcurrent,100).length,1);assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');

        // An actual C run can contain a marker without the expected evidence.
        // Derived summaries must mark it incomplete, never fabricate rows.
        await open(7,ch7[0],editDefines(baseline(7,ch7[0]),{THIRD_VALUE:73}));
        const source=baseline(7,ch7[0]);
        const wrongFinal=source.replace('lab_event(88, 0, xTaskGetTickCount(), remaining);','lab_event(88, 0, xTaskGetTickCount(), remaining + 1);');
        assert.notEqual(wrongFinal,source);await set(wrongFinal);const badCount=await run();assert.equal(badCount.status,1);assert.equal(rows(badCount,100).length,1);
        assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        const latePayload=source.replace('        lab_event(84, id, r->sequence, r->value);\n    }\n    BaseType_t result;', '    }\n    BaseType_t result;')
            .replace('lab_event(83, id, r->returned, r->result);','lab_event(83, id, r->returned, r->result);\n    if (operation == SEND) lab_event(84, id, r->sequence, r->value);');
        assert.notEqual(latePayload,source);await set(latePayload);const reordered=await run();assert.equal(reordered.status,1);assert.equal(rows(reordered,100).length,1);
        assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        const missing=source.replace('lab_event(85, id, r->sampled, r->count);','if (id != 101) lab_event(85, id, r->sampled, r->count);');
        assert.notEqual(missing,source);await set(missing);const incomplete=await run();assert.equal(incomplete.status,1);assert.equal(rows(incomplete,100).length,1);
        assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        await set(editDefines(source,{QUEUE_DEPTH:4}));const invalid=await run();assert.equal(invalid.status,2);assert.equal(invalid.error,99);assert.equal(rows(invalid,100).length,0);
        assert.equal(await page.locator('#queue-summary').getAttribute('data-successful-capture'),'false');
        // Hold a real verified kernel-object request to make cancellation
        // deterministic even on a fast host, rather than racing completion.
        await set(source);let release,observed;const held=new Promise(resolve=>{release=resolve;}),reached=new Promise(resolve=>{observed=resolve;});
        const holdPattern='**/assets/tasks.o';await page.route(holdPattern,async route=>{observed();await held;await route.abort().catch(()=>{});});
        try {
            await page.click('#run');await Promise.race([reached,new Promise((_,reject)=>setTimeout(()=>reject(Error('Actual queue kernel object request was not reached')),10000))]);
            await page.click('#stop');
        } finally {release();await page.unroute(holdPattern);}
        assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);
        await set(editDefines(source,{QUEUE_DEPTH:3,THIRD_VALUE:91}));const final=await run();copyOracle(3,91)(final);identity(final,await editor.inputValue(),7,ch7[0]);
        await editorTools(page);const bundle=readZip(await download('#download-bundle'));
        assert.equal(bundle.get('main.c'),await editor.inputValue());
        const config=manifest.profiles[ACTUAL].configPath;assert.equal(bundle.get('FreeRTOSConfig.h'),sources[config]);assert.deepEqual(JSON.parse(bundle.get('runtime-manifest.json')),manifest);
        const badProfile=await page.evaluate(({url,source,mhash})=>new Promise((resolve,reject)=>{
            const worker=new Worker(url,{type:'module'}),timer=setTimeout(()=>{worker.terminate();reject(Error('Worker test timeout'));},30000);
            worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};
            worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};
            worker.postMessage({protocol:1,runId:733,scenario:'ch7-queue-copy-and-capacity',mode:'freertos-browser',profileId:'freertos-cooperative-100hz',source,expectedManifestHash:mhash});
        }),{url:local('worker.js?v='+mhash),source,mhash});assert.match(badProfile.error,/Scenario\/profile mismatch/i);assert(!badProfile.events);
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        console.log('PASS Chapter 6–7 incomplete trace/invalid bounds, stop/recovery, actual console and config/source ZIP, fixed profile identities');
    }finally{await page.close();}
}
