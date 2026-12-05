import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,setTheme} from './console.mjs';

const ACTUAL='freertos-browser';
const lessons=['bounded-lock-cycle','retry-with-backoff','recover-from-queue-overload'];
const views=['liveness-locks-summary','liveness-retry-summary','snapshot-overload-summary'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const sc=id=>'ch14-'+id;
const editDefines=(src,edits)=>Object.entries(edits).reduce((s,[key,value])=>{const expr=new RegExp('^#define '+key+' [0-9]+$','gm');assert.equal([...s.matchAll(expr)].length,1,key);return s.replace(expr,'#define '+key+' '+value);},src);
const line=(r,s)=>assert(r.stdout.split('\n').includes(s),`Missing actual Console line: ${s}\n${r.stdout}`);
const handle=(r,tag)=>{const found=rows(r,40).filter(e=>e[2]===tag);assert.equal(found.length,1);return found[0][1];};
const at=(r,row)=>{const i=r.events.indexOf(row);assert(i>=0);return i;};
const select=(r,tag,tick)=>rows(r,1).find(e=>e[1]===handle(r,tag)&&e[2]===tick);
const stateName=v=>['Running','Ready','Blocked','Suspended'][v]||'Other';
const byId=(r,k)=>rows(r,k).slice().sort((a,b)=>a[1]-b[1]);

// Independent bounded schedule and ownership assertions. A release CALL is
// before an awakened task's successful Take return even if the releasing
// task has not yet returned from Give. Never invent exact transfer timing.
export function lockOracle(mode,aWait,bWait){return r=>{
    assert.deepEqual(rows(r,160),[[160,mode,aWait,bWait]]);
    const aFirst=0,bFirst=mode?2:1,aEnd=mode?2:Math.min(2+aWait,2+bWait),bEnd=aEnd;
    // The independently observed equal-budget order in this pinned fixture
    // is A timeout first. This is not a universal tie or priority guarantee.
    const aBoth=mode||bWait<aWait,bBoth=mode||aWait<=bWait;
    const ops=[];
    for(const [tag,first,second,start,firstReturn,end,both,wait] of [
        [1,1,2,0,aFirst,aEnd,aBoth,aWait],[2,mode?1:2,mode?2:1,1,bFirst,bEnd,bBoth,bWait]]){
        const add=(mutex,action,budget,call,ret,status)=>ops.push({id:tag*100+ops.filter(o=>Math.floor(o.id/100)===tag).length+1,tag,mutex,action,budget,call,ret,status});
        add(first,1,8,start,firstReturn,1);add(second,1,wait,2,end,Number(both));if(both)add(second,2,0,end,end,1);add(first,2,0,end,end,1);
    }
    assert.deepEqual(byId(r,161),ops.map(o=>[161,o.id,o.mutex,o.action*100+o.budget]));
    assert.deepEqual(byId(r,162),ops.map(o=>[162,o.id,o.call,0]));
    assert.deepEqual(byId(r,163),ops.map(o=>[163,o.id,o.ret,o.status]));
    const intents=rows(r,161),calls=rows(r,162),rets=rows(r,163);
    for(const op of ops){op.intent=intents.find(e=>e[1]===op.id);op.called=calls.find(e=>e[1]===op.id);op.returned=rets.find(e=>e[1]===op.id);assert(at(r,op.intent)<at(r,op.called)&&at(r,op.called)<at(r,op.returned));}
    for(const tag of [1,2]){
        const held=[];const per=ops.filter(o=>o.tag===tag);
        for(const [i,o] of per.entries()){
            if(i)assert(at(r,per[i-1].returned)<at(r,o.called),'Same owner has one API in progress');
            if(o.action===1&&o.status){assert(!held.includes(o.mutex));held.push(o.mutex);}
            if(o.action===2){assert.equal(held.pop(),o.mutex,'Same owner checked reverse-order release');assert.equal(o.status,1);}
        }
        assert.deepEqual(held,[],'No held lock when parked');
    }
    for(const m of [1,2]){
        const takes=ops.filter(o=>o.mutex===m&&o.action===1&&o.status).sort((a,b)=>at(r,a.returned)-at(r,b.returned));
        for(const [i,o] of takes.entries()){const give=ops.find(x=>x.tag===o.tag&&x.mutex===m&&x.action===2);assert(give&&at(r,o.returned)<at(r,give.called));if(i<takes.length-1)assert(at(r,give.called)<at(r,takes[i+1].returned));}
    }
    const sample=rows(r,61);assert.deepEqual(sample,[1,2].map(tag=>[61,handle(r,tag),3,2]));
    if(!mode){
        const cycle=ops.filter(o=>o.action===1&&o.id%100===2);assert(cycle.every(o=>at(r,o.called)<at(r,sample[0])&&at(r,sample[1])<at(r,o.returned)));
        assert(ops.filter(o=>o.action===1&&o.id%100===1).every(o=>at(r,o.returned)<at(r,cycle[0].called)));
    }else{
        const firstB=ops.find(o=>o.id===201),lastA=ops.filter(o=>o.tag===1).at(-1);
        assert(at(r,firstB.called)<at(r,lastA.called)&&at(r,lastA.called)<at(r,firstB.returned),'B waits without holding anything in common order');
    }
    for(const [tag,tick] of [[1,aEnd],[2,bEnd]])assert(select(r,tag,tick),'Actual task selected for recovery/completion');
    assert.deepEqual(rows(r,164),[[164,1,0,1],[164,2,0,1],[164,1,12,1],[164,2,12,1]]);
    assert.deepEqual(byId(r,165),[[165,1,aEnd,Number(aBoth)],[165,2,bEnd,Number(bBoth)]]);
    const completed=Number(aBoth)+Number(bBoth);assert.deepEqual(r.events.at(-1),[100,completed,completed+2,12]);
    const out=[`Lock order: ${mode?'common R1 then R2':'opposite'}`,'Initial availability: R1 1; R2 1','Observer tick 3: A Blocked; B Blocked'];
    for(const [tag,name,both] of [[1,'A',aBoth],[2,'B',bBoth]]){
        for(const o of ops.filter(o=>o.tag===tag))out.push(`${name} ${o.action===1?'Take':'Give'} R${o.mutex}: call ${o.call}, return ${o.ret}; wait ${o.budget}; ${o.status?'success':'failure'}`);
        out.push(`${name} job: ${both?'completed with both':'abandoned safely'}`);
    }
    out.push(`Completed jobs: ${completed} / 2; successful releases: ${completed+2}`,'Final availability: R1 1; R2 1','Capture ended at tick 12');assert.equal(r.stdout,out.join('\n')+'\n');
};}

// The tight loop aggregate is intentionally dynamic: no conversion of
// attempts to elapsed CPU work. Backoff and positive wait have distinct
// observed return ticks under the selected fixed kernel profile.
export function retryOracle(mode,gap){return r=>{
    assert.deepEqual(rows(r,170),[[170,mode,gap,6]]);
    const times=rows(r,171),results=rows(r,172),status=rows(r,173);assert.equal(times.length,1);assert.equal(results.length,1);assert.equal(status.length,1);
    const count=results[0][3],success=Number(mode!==0),end=mode===0?6:mode===1?(gap===1?3:4):2,lowStart=mode===0?6:0,give=mode===0?6:2;
    assert.equal(times[0][1],1);assert.equal(times[0][2],0);
    if(mode===0){assert(count>1&&count<20000);assert(times[0][3]>=5&&times[0][3]<=6);}
    else if(mode===1){assert.equal(times[0][3],end);assert.equal(count,gap===1?4:3);}
    else{assert.equal(times[0][3],0);assert.equal(count,1);}
    const lastReturn=results[0][2];if(mode===0)assert(lastReturn>=times[0][3]&&lastReturn<=end);else assert.equal(lastReturn,end);assert.deepEqual(results,[[172,1,lastReturn,count]]);assert.deepEqual(status,[[173,1,success,1-success]]);assert.deepEqual(rows(r,177),[[177,1,end,20000]]);
    assert.deepEqual(rows(r,174),[[174,2,lowStart,1],[174,2,give,2]]);assert.deepEqual(rows(r,175),[[175,2,give,1]]);
    const samples=rows(r,61);assert.deepEqual(samples,[1,3].map(t=>[61,handle(r,2),t,mode===0?1:2]));assert.deepEqual(rows(r,176),[[176,0,0,0],[176,0,9,1-success]]);
    const lowSel=select(r,2,lowStart),endRec=rows(r,177)[0];assert(lowSel&&at(r,lowSel)<at(r,rows(r,174)[0]));
    if(mode===0)assert(at(r,endRec)<at(r,lowSel),'Actual High relinquished CPU before Low could offer signal');
    else assert(at(r,rows(r,174)[1])<at(r,endRec),'Actual signal Give call precedes High successful return');
    assert.deepEqual(r.events.at(-1),[100,count,success,9]);
    const names=['tight retry','delay between retries','bounded blocking take'];const out=[`Mode: ${names[mode]}; retry window 6 ticks; gap ${gap}`,'Initial signal count: 0',...samples.map(e=>`Observer tick ${e[2]}: Low ${stateName(e[3])}`),`High: attempts ${count}; first call 0; last call ${times[0][3]}; last return ${lastReturn}; exit ${end}`,`High consumed signal: ${success}; complete retry window: ${1-success}; guard exhausted: 0`,`Low: start ${lowStart}; Give call ${give}; return ${give}; success`,`Final signal count: ${1-success}`,'Capture ended at tick 9'];assert.equal(r.stdout,out.join('\n')+'\n');
};}

// Independent deterministic bounded single-slot queue schedule. Producer
// p3 is selected before Consumer p2 at equal ticks. This oracle describes
// fixture outcomes, not a reconstruction of hidden live queue state.
export function snapshotExpected(policy,gap,base){
    let slot=null,last=0,lastValue=0;const offers=[],attempts=[],payloads=[],processed=[];
    let seq=1,attempt=1;
    for(let tick=0;tick<=15;tick++){
        if(seq<=5&&tick===(seq-1)*gap){
            const value=base+seq,accepted=Number(policy||slot===null);
            offers.push({id:seq,tick,value,accepted});if(accepted)slot={seq,value};seq++;
        }
        if(tick%3===0){
            attempts.push({id:attempt,tick,success:Number(slot!==null)});
            if(slot){const {seq,value}=slot;payloads.push({id:attempt,seq,value});processed.push({id:attempt,tick,missing:seq-last-1});last=seq;lastValue=value;slot=null;}
            attempt++;
        }
    }
    return {offers,attempts,payloads,processed,last,lastValue,missing:5-payloads.length};
}
export function snapshotOracle(policy,gap,base=100){return r=>{
    const exp=snapshotExpected(policy,gap,base);assert.deepEqual(rows(r,180),[[180,policy,gap,base]]);
    assert.deepEqual(rows(r,181),exp.offers.map(o=>[181,o.id,o.tick,o.value]));assert.deepEqual(rows(r,182),exp.offers.map(o=>[182,o.id,o.tick,o.accepted]));
    assert.deepEqual(rows(r,183),exp.attempts.map(a=>[183,a.id,a.tick,0]));assert.deepEqual(rows(r,184),exp.attempts.map(a=>[184,a.id,a.tick,a.success]));
    assert.deepEqual(rows(r,185),exp.payloads.map(p=>[185,p.id,p.seq,p.value]));assert.deepEqual(rows(r,186),exp.processed.map(p=>[186,p.id,p.tick,p.missing]));
    for(const offers of rows(r,181)){const ret=rows(r,182).find(e=>e[1]===offers[1]);assert(at(r,offers)<at(r,ret));assert(select(r,1,offers[2]));}
    for(const c of rows(r,183)){const ret=rows(r,184).find(e=>e[1]===c[1]),p=rows(r,185).find(e=>e[1]===c[1]),work=rows(r,186).find(e=>e[1]===c[1]);assert(at(r,c)<at(r,ret));assert(select(r,2,c[2]));if(ret[3]){assert(p&&work);assert(at(r,ret)<at(r,p)&&at(r,p)<at(r,work));}else assert(!p&&!work);}
    for(const c of rows(r,183)){const same=rows(r,182).find(e=>e[2]===c[2]);if(same)assert(at(r,same)<at(r,c));}
    assert.deepEqual(rows(r,187),[[187,0,0,0],[187,0,17,0]]);assert.deepEqual(rows(r,188),[[188,0,5,exp.missing]]);assert.deepEqual(rows(r,189),[[189,0,exp.last,exp.lastValue]]);
    const accepted=exp.offers.filter(o=>o.accepted).length,received=exp.payloads.length;assert.deepEqual(r.events.at(-1),[100,accepted,received,17]);
    const out=[`Policy: ${policy?'overwrite latest':'drop newest'}; producer gap ${gap} ticks; queue capacity 1`,'Initial queue count: 0'];
    for(const o of exp.offers)out.push(`Offer ${o.id}: value ${o.value}; call ${o.tick}, return ${o.tick}; ${o.accepted?'accepted':'rejected'}`);
    for(const a of exp.attempts){const p=exp.payloads.find(p=>p.id===a.id),w=exp.processed.find(w=>w.id===a.id);out.push(`Receive ${a.id}: call ${a.tick}, return ${a.tick}; `+(p?`sequence ${p.seq}; value ${p.value}; missing before ${w.missing}; display updated at ${w.tick}`:'failure; no item processed'));}
    out.push(`Offered: 5; accepted: ${accepted}; rejected: ${5-accepted}; received: ${received}`,`Known fixture sequences missing: ${exp.missing}; final displayed sequence ${exp.last}, value ${exp.lastValue}`,'Final queue count: 0','Capture ended at tick 17');assert.equal(r.stdout,out.join('\n')+'\n');
};}

export async function runCh14Tests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});page.on('pageerror',e=>errors.push(String(e)));
    const editor=page.locator('#code'),profile=page.locator('#profile-select');
    const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());const mb=await response.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(new URL('assets/sources.json',base).href);assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    let currentId,summary,source;
    async function open(id){currentId=id;summary=views[lessons.indexOf(id)];source=sources['/'+sc(id)+'.c'];await page.goto(new URL('chapters/14/'+id+'/',base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#scenario').inputValue(),sc(id));assert.deepEqual(manifest.scenarioProfiles[sc(id)],[ACTUAL]);assert.equal(await profile.inputValue(),ACTUAL);assert(!await page.locator('#profile-field').isVisible());assert.equal(await editor.inputValue(),source);}
    function identity(r,src){const p=manifest.profiles[ACTUAL],expected={protocol:1,scenario:sc(currentId),mode:ACTUAL,profileId:ACTUAL,sourceHash:sha(src),manifestHash:mhash,configHash:sha(sources[p.configPath])};assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,ACTUAL);assert.equal(r.profileId,ACTUAL);assert.equal(r.kernelLinked,true);assert.equal(r.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');assert.deepEqual(r.linkedObjects,p.objects);assert(p.objects.includes('queue.o'));assert.equal(p.timersEnabled,false);assert.match(r.elfHash,/^[0-9a-f]{64}$/);}
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function tableRows(id){const table=page.locator('#'+id);assert(await table.isVisible(),id);assert((await table.locator('caption').innerText()).length>0);const scroll=table.locator('xpath=..');assert.equal(await scroll.getAttribute('tabindex'),'0');assert((await scroll.getAttribute('aria-label'))?.length>0);return table.locator('tbody tr').evaluateAll(es=>es.map(e=>({...e.dataset}))); }
    async function viewMatches(r){
        const view=page.locator('#'+summary);
        if(currentId===lessons[0]){
            const table=await tableRows('lock-operation-table'),states=await tableRows('lock-state-table'),availability=await tableRows('lock-availability-table'),jobs=await tableRows('lock-job-table');
            const calls=rows(r,162),rets=rows(r,163),intent=rows(r,161);
            assert.deepEqual(table.map(e=>[161,+e.operationId,+e.resource,100*(+e.operation)+(+e.requestedWait)]),intent);
            for(const e of table){const id=+e.operationId;assert.equal(+e.taskTag,Math.floor(id/100));assert.deepEqual([162,id,+e.callTick,0],calls.find(x=>x[1]===id));assert.deepEqual([163,id,+e.returnTick,+e.result],rets.find(x=>x[1]===id));}
            assert.deepEqual(states.map(e=>[+e.taskTag,+e.tick,+e.stateCode]),rows(r,61).map(e=>[e[1]===handle(r,1)?1:2,e[2],e[3]]));
            assert.deepEqual(availability.map(e=>[164,+e.resource,+e.tick,+e.count]),rows(r,164));assert.deepEqual(jobs.map(e=>[165,+e.taskTag,+e.tick,+e.completed]),rows(r,165));
            assert.equal(+await view.getAttribute('data-mode'),rows(r,160)[0][1]);assert.equal(await view.getAttribute('data-cycle'),String(rows(r,160)[0][1]===0));
            assert.equal(+await view.getAttribute('data-completed-jobs'),r.events.at(-1)[1]);assert.equal(+await view.getAttribute('data-successful-releases'),r.events.at(-1)[2]);
        }else if(currentId===lessons[1]){
            const aggregate=await tableRows('retry-summary-table'),signal=await tableRows('retry-signal-table'),states=await tableRows('retry-state-table');
            assert.equal(aggregate.length,1);const q=aggregate[0];
            assert.deepEqual([171,1,+q.firstCallTick,+q.lastCallTick],rows(r,171)[0]);
            assert.deepEqual([172,1,+q.lastReturnTick,+q.attemptCount],rows(r,172)[0]);
            assert.deepEqual([173,1,+q.success,+q.completedWindow],rows(r,173)[0]);
            assert.deepEqual([177,1,+q.exitTick,+q.attemptLimit],rows(r,177)[0]);
            assert.deepEqual(signal.map(e=>[+e.kind,+e.kind===176?0:2,+e.tick,+e.value]),r.events.filter(e=>[174,175,176].includes(e[0])));
            assert.deepEqual(states.map(e=>[+e.taskTag,+e.tick,+e.stateCode]),rows(r,61).map(e=>[2,e[2],e[3]]));
            for(const [field,value] of [['mode',rows(r,170)[0][1]],['attempt-count',r.events.at(-1)[1]],['success',r.events.at(-1)[2]],['completed-window',rows(r,173)[0][3]],['exit-tick',rows(r,177)[0][2]],['final-count',rows(r,176).at(-1)[3]]])assert.equal(+await view.getAttribute('data-'+field),value);
        }else{
            const offers=await tableRows('snapshot-offer-table'),receives=await tableRows('snapshot-receive-table'),counts=await tableRows('snapshot-count-table');
            assert.deepEqual(offers.map(e=>[181,+e.offerId,+e.callTick,+e.value]),rows(r,181));assert.deepEqual(offers.map(e=>[182,+e.offerId,+e.returnTick,+e.accepted]),rows(r,182));
            assert.deepEqual(receives.map(e=>[183,+e.attemptId,+e.callTick,0]),rows(r,183));assert.deepEqual(receives.map(e=>[184,+e.attemptId,+e.returnTick,+e.result]),rows(r,184));
            for(const e of receives){const id=+e.attemptId,payload=rows(r,185).find(x=>x[1]===id),work=rows(r,186).find(x=>x[1]===id);if(payload){assert.deepEqual([185,id,+e.itemId,+e.value],payload);assert.deepEqual([186,id,+e.processingTick,+e.missingBefore],work);}else assert.deepEqual([e.itemId,e.value,e.processingTick,e.missingBefore],['','','','']);}
            assert.deepEqual(counts.map(e=>[187,0,+e.tick,+e.count]),rows(r,187));
            for(const [field,value] of [['policy',rows(r,180)[0][1]],['offered-count',rows(r,181).length],['accepted-count',r.events.at(-1)[1]],['received-count',r.events.at(-1)[2]],['missing-count',rows(r,188)[0][3]],['final-sequence',rows(r,189)[0][2]],['final-value',rows(r,189)[0][3]]])assert.equal(+await view.getAttribute('data-'+field),value);
        }
        assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);
    }
    async function check(edits,oracle,transform=x=>x){const src=transform(editDefines(source,edits));await set(src);const r=await run();assert.equal(r.status,1,JSON.stringify({id:currentId,edits,error:r.error,stdout:r.stdout}));assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assertSealedOutput(r);assert.equal(r.events.at(-1)[0],100);identity(r,src);oracle(r);assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');await viewMatches(r);return r;}
    async function variants(cases,make){const observed=[];for(const [edits,...args] of cases)observed.push(await check(edits,make(...args)));assert.notEqual(observed[0].buildHash,observed[1].buildHash);assert.notEqual(observed[0].elfHash,observed[1].elfHash);assert.notEqual(observed[0].stdout,observed[1].stdout);return observed;}
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function incomplete(src,{assertion=false,sealFault=false}={}){assert.notEqual(src,source);await set(src);const r=await run();if(assertion||sealFault){assert.equal(r.status,2);assert.equal(r.error,sealFault?7:99);assert(!rows(r,100).length);}else{assert.equal(r.status,1);assert(rows(r,100).length===1);}assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'false');if(!assertion&&!sealFault)assert.match(await page.locator('#status').innerText(),/incomplete/i);return r;}
    async function download(selector){const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());}
    try{
        await open(lessons[0]);
        await variants([[{},0,3,5],[{LOCK_ORDER:1},1,3,5],[{B_SECOND_WAIT:2},0,3,2],[{LOCK_ORDER:1,B_SECOND_WAIT:2},1,3,2],[{A_SECOND_WAIT:4},0,4,5],[{A_SECOND_WAIT:2,B_SECOND_WAIT:5},0,2,5],[{A_SECOND_WAIT:2,B_SECOND_WAIT:2},0,2,2],[{A_SECOND_WAIT:4,B_SECOND_WAIT:4},0,4,4]],lockOracle);
        await incomplete(editDefines(source,{LOCK_ORDER:2}),{assertion:true});
        await incomplete(source.replace('lab_event(161, r->id, resource, action * 100 + wait);','lab_event(161, r->id, r->id == 103 ? 2 : resource, action * 100 + wait);'));
        await incomplete(source.replace('lab_event(164, i + 1, xTaskGetTickCount(), final[i]);','lab_event(164, i + 1, xTaskGetTickCount(), 0);'));
        // The actual Observer owns this single-core selection; a different
        // worker claimed Running cannot be a consistent state sample, even
        // in common-order (no cycle) mode where state alone is insufficient.
        const impossibleLock=editDefines(source,{LOCK_ORDER:1}).replace('lab_event(61, (unsigned)handles[0], sampled, (unsigned)state_a);','lab_event(61, (unsigned)handles[0], sampled, eRunning);');
        await incomplete(impossibleLock);
        await widths();
        await open(lessons[1]);
        await variants([[{},0,1],[{RETRY_MODE:1},1,1],[{RETRY_MODE:2},2,1],[{RETRY_MODE:1,RETRY_GAP:2},1,2],[{RETRY_MODE:2,RETRY_GAP:2},2,2]],retryOracle);
        await incomplete(editDefines(source,{RETRY_MODE:3}),{assertion:true});
        // A real bounded cap exhaustion is an incomplete observation, not
        // a kernel assertion that masks interrupts and loses board output.
        const guardSrc=editDefines(source,{ATTEMPT_LIMIT:1}).replace('ATTEMPT_LIMIT == 20000','ATTEMPT_LIMIT == 1');
        const guardRun=await incomplete(guardSrc);
        assert.match(guardRun.stdout,/High consumed signal: 0; complete retry window: 0; guard exhausted: 1/);
        assert.match(guardRun.stdout,/Final signal count: 1/);
        assert.equal(guardRun.error,0);
        await incomplete(source.replace('lab_event(172, 1, last_return, attempts);','lab_event(172, 1, last_return, ATTEMPT_LIMIT);').replace('lab_event(100, attempts, high_success, horizon);','lab_event(100, ATTEMPT_LIMIT, high_success, horizon);'));
        await incomplete(source.replace('lab_event(177, 1, high_exit, ATTEMPT_LIMIT);','lab_event(177, 1, high_exit - 1, ATTEMPT_LIMIT);'));
        const impossibleRetry=editDefines(source,{RETRY_MODE:1}).replace('lab_event(61, (unsigned)low_handle, sampled[i], (unsigned)states[i]);','lab_event(61, (unsigned)low_handle, sampled[i], eRunning);');
        await incomplete(impossibleRetry);
        // Alter the actual aggregate and terminal together. Even an
        // internally matching count of one contradicts distinct recorded
        // first/last call ticks for that one claimed attempt.
        const impossibleCount=editDefines(source,{RETRY_MODE:1}).replace('lab_event(172, 1, last_return, attempts);','lab_event(172, 1, last_return, 1);').replace('lab_event(100, attempts, high_success, horizon);','lab_event(100, 1, high_success, horizon);');
        await incomplete(impossibleCount);
        await widths();
        await open(lessons[2]);
        await variants([[{},0,1,100],[{OVERLOAD_POLICY:1},1,1,100],[{PRODUCER_GAP:2},0,2,100],[{PRODUCER_GAP:2,OVERLOAD_POLICY:1},1,2,100],[{PRODUCER_GAP:3},0,3,100],[{PRODUCER_GAP:3,OVERLOAD_POLICY:1},1,3,100],[{READING_BASE:137,OVERLOAD_POLICY:1},1,1,137]],snapshotOracle);
        await incomplete(editDefines(source,{PRODUCER_GAP:4}),{assertion:true});
        await incomplete(source.replace('lab_event(185, id, r->item.sequence, r->item.value);','lab_event(185, id, r->item.sequence, r->item.value + 1);'));
        await incomplete(source.replace('lab_event(186, id, r->processed, r->gap);','lab_event(186, id, r->processed, r->gap + 1);'));
        await incomplete(source.replace('lab_event(188, 0, OFFER_COUNT, missing);','lab_event(188, 0, OFFER_COUNT, missing + 1);'));
        await incomplete(source.replace('lab_event(100, accepted, received, horizon);','lab_event(100, accepted, received, horizon + 1);'),{sealFault:true});
        await set(source+'\n#error ch14_intentional_compile_failure\n');await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const syntax=await page.evaluate(()=>window.output);assert.equal(typeof syntax.error,'string');assert(syntax.diagnostics.some(d=>d.includes('ch14_intentional_compile_failure')));await assertConsoleCleared(page);assert(await page.locator('#compiler-diagnostics').isVisible());
        // Real source edits and cancellation, not a synthetic successful result.
        const original=await check({OVERLOAD_POLICY:1},snapshotOracle(1,1,100));
        const edited=await check({OVERLOAD_POLICY:1},r=>{line(r,'Independent liveness probe');snapshotOracle(1,1,100)({...r,stdout:r.stdout.replace('Independent liveness probe\n','')});},s=>s.replace('lab_trace_seal(horizon);','lab_trace_seal(horizon); puts("Independent liveness probe");'));assert.notEqual(original.elfHash,edited.elfHash);
        await set(source);const pattern='**/assets/'+manifest.profiles[ACTUAL].objects.find(n=>n.endsWith('queue.o'));let release,reached;const held=new Promise(resolve=>release=resolve),seen=new Promise(resolve=>reached=resolve);
        await page.route(pattern,async route=>{reached();await held;try{await route.continue();}catch{}});
        try{await page.click('#run');let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Actual pinned queue.o request not observed')),15000);})]);}finally{clearTimeout(timer);}await page.click('#stop');assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}finally{release();await page.unroute(pattern);}
        await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);
        const recovered=await check({READING_BASE:137,OVERLOAD_POLICY:1},snapshotOracle(1,1,137));
        await editorTools(page);const zip=readZip(await download('#download-bundle'));assert.equal(zip.get('main.c'),await editor.inputValue());assert.equal(zip.get('FreeRTOSConfig.h'),sources[manifest.profiles[ACTUAL].configPath]);const trace=JSON.parse((await download('button:has-text("Export recorded trace (JSON)")')).toString('utf8'));assert.equal(trace.submittedSource,await editor.inputValue());assert.equal(trace.submittedSourceSha256,recovered.sourceHash);assert.equal(trace.profileConfigSHA256,recovered.configHash);assert.deepEqual(trace.result,recovered);
        await widths();await setTheme(page,'dark');await widths();
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
        console.log('PASS Chapter 14 bounded lock cycle/recovery, finite retry/backoff/direct wait and copied snapshot overload with actual service results and current-source export');
    }finally{await page.close();}
}
