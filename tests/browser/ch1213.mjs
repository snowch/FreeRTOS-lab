import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,openDisclosure,setTheme} from './console.mjs';

const ACTUAL='freertos-browser',MODEL='concept-model';
export const DAEMON1='freertos-timers-daemon-1-100hz',DAEMON3='freertos-timers-daemon-3-100hz';
const ch12=['tick-isr-wake-task','isr-queue-deferred-work'];
const ch13=['one-shot-and-periodic-timers','timer-callback-under-load','timer-command-queue'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const sc=(ch,id)=>`ch${ch}-${id}`;
const editDefines=(src,edits)=>Object.entries(edits).reduce((s,[key,value])=>{const expr=new RegExp('^#define '+key+' [0-9]+$','gm');assert.equal([...s.matchAll(expr)].length,1,key);return s.replace(expr,'#define '+key+' '+value);},src);
const line=(r,s)=>assert(r.stdout.split('\n').includes(s),`Missing actual Console line: ${s}\n${r.stdout}`);
const handle=(r,tag)=>{const found=rows(r,40).filter(e=>e[2]===tag);assert.equal(found.length,1);return found[0][1];};
const at=(r,row)=>{const i=r.events.indexOf(row);assert(i>=0);return i;};
const select=(r,tag,tick,priority)=>rows(r,1).find(e=>e[1]===handle(r,tag)&&e[2]===tick&&(priority===undefined||e[3]===priority));
const stateName=v=>['Running','Ready','Blocked','Suspended'][v]||'Other';

// Actual tick hook checkpoints bound the authored injection. The real kernel
// cannot select the waiting worker during the ISR; no claim of a GPIO edge,
// continuous readiness or physical interrupt latency follows from these rows.
function isrCommon(r,lesson,event,background,priority,horizon){
    assert.deepEqual(rows(r,130),[[130,lesson,event,background]]);
    assert.deepEqual(rows(r,131),[[131,0,priority,horizon]]);
    const hook=rows(r,132),wake=rows(r,135);
    assert.deepEqual(hook,[[132,0,event,1],[132,0,event,2]]);
    assert.deepEqual(wake,[[135,0,event,Number(priority>2)]]);
    assert(at(r,hook[0])<at(r,wake[0])&&at(r,wake[0])<at(r,hook[1]));
    const offers=rows(r,133),returns=rows(r,134);
    assert(offers.length>0);
    for(const e of [...offers,...returns])assert(at(r,hook[0])<at(r,e)&&at(r,e)<at(r,wake[0]));
    assert(!r.events.slice(at(r,hook[0])+1,at(r,hook[1])).some(e=>e[0]===1),'No task selection in the one real tick hook');
    const bg=rows(r,140),iters=rows(r,141);assert.deepEqual(bg,[[140,2,1,1],[140,2,background,2]]);
    assert.equal(iters.length,1);assert.equal(iters[0][1],2);assert(iters[0][2]>0&&iters[0][2]<1000000);assert.equal(iters[0][3],1);
    assert(at(r,bg[0])<at(r,hook[0])&&at(r,hook[1])<at(r,bg[1]));
    const states=rows(r,61);assert.deepEqual(states,[[61,handle(r,1),1,2],[61,handle(r,1),3,event===3||(event<3&&priority===1)?1:2]]);
    const workerTick=priority===3?event:background,selected=select(r,1,workerTick,priority);
    assert(selected,'Real kernel selected Worker at qualified expected tick and priority');
    const firstReturn=rows(r,137)[0];assert(at(r,hook[1])<at(r,selected)&&at(r,selected)<at(r,firstReturn));
    if(priority===3)assert(at(r,selected)<at(r,bg[1]));else assert(at(r,bg[1])<at(r,selected));
    return {offers,returns,bg,iters,states,workerTick,hook};
}
export function wakeIsrOracle(priority,event,background){return r=>{
    const info=isrCommon(r,0,event,background,priority,9),tick=info.workerTick;
    assert.deepEqual(info.offers,[[133,1,event,0]]);assert.deepEqual(info.returns,[]);
    assert.deepEqual(rows(r,136),[[136,1,0,8]]);assert.deepEqual(rows(r,137),[[137,1,tick,1]]);
    assert.deepEqual(rows(r,138),[]);assert.deepEqual(rows(r,139),[[139,1,tick,101]]);
    assert(at(r,rows(r,136)[0])<at(r,info.hook[0]));assert(at(r,rows(r,137)[0])<at(r,rows(r,139)[0]));
    assert.deepEqual(r.events.at(-1),[100,1,101,9]);
    const out=[`Fixture: timer tick hook; event offset ${event}; Worker priority ${priority}`,
        ...info.states.map(e=>`Observer tick ${e[2]}: Worker ${stateName(e[3])}`),
        `Hook: injection tick ${event}; higher-priority-task-woken ${Number(priority>2)}`,
        `Worker: take call 0, return ${tick}; notification count 1`,
        `Worker: processed at tick ${tick}; result 101`,
        `Background: start 1, end ${background}; target reached yes`,'Capture ended at tick 9'];
    assert.equal(r.stdout,out.join('\n')+'\n');
};}
export function isrQueueOracle(depth,burst){return r=>{
    const info=isrCommon(r,1,2,6,3,10),accepted=Math.min(depth,burst);
    assert.deepEqual(rows(r,142),[[142,0,depth,burst]]);
    assert.deepEqual(info.offers,Array.from({length:burst},(_,i)=>[133,i+1,2,(i+1)*10]));
    assert.deepEqual(info.returns,Array.from({length:burst},(_,i)=>[134,i+1,2,Number(i<accepted)]));
    for(const [i,e] of info.offers.entries()){assert(at(r,e)<at(r,info.returns[i]));if(i)assert(at(r,info.returns[i-1])<at(r,e));}
    const calls=[],results=[],payload=[],processed=[];let tick=0;
    for(let i=0;i<3;i++){
        const id=i+1,ok=i<accepted;
        calls.push([136,id,tick,i===0?3:2]);tick=ok?2:tick+2;results.push([137,id,tick,Number(ok)]);
        if(ok){payload.push([138,id,id,id*10]);processed.push([139,id,tick,id*10+100]);}
    }
    assert.deepEqual(rows(r,136),calls);assert.deepEqual(rows(r,137),results);assert.deepEqual(rows(r,138),payload);assert.deepEqual(rows(r,139),processed);
    for(const [i,c] of rows(r,136).entries()){const ret=rows(r,137)[i];assert(at(r,c)<at(r,ret));if(i<accepted){assert(at(r,ret)<at(r,rows(r,138)[i]));assert(at(r,rows(r,138)[i])<at(r,rows(r,139)[i]));}}
    assert.deepEqual(rows(r,143),[[143,0,10,0]]);assert.deepEqual(r.events.at(-1),[100,accepted,accepted,10]);
    const out=[`Fixture: timer tick hook; event offset 2; queue depth ${depth}; burst ${burst}`,
        ...info.states.map(e=>`Observer tick ${e[2]}: Worker ${stateName(e[3])}`),'Hook: injection tick 2; higher-priority-task-woken 1'];
    for(let i=0;i<burst;i++)out.push(`Send ${i+1}: sequence ${i+1}; value ${(i+1)*10}; ${i<accepted?'accepted':'rejected'}`);
    for(let i=0;i<3;i++)out.push(`Receive ${i+1}: call ${calls[i][2]}, return ${results[i][2]}; `+(i<accepted?`sequence ${i+1}; value ${(i+1)*10}; processed ${(i+1)*10+100} at tick ${results[i][2]}`:'failure; no item processed'));
    out.push(`Offered: ${burst}; accepted: ${accepted}; rejected: ${burst-accepted}`,`Successful receives: ${accepted} / 3; processed: ${accepted}`,'Final queue count: 0','Background: start 1, end 6; target reached yes','Capture ended at tick 10');
    assert.equal(r.stdout,out.join('\n')+'\n');
};}

const daemonPriority=p=>p===DAEMON1?1:p===DAEMON3?3:assert.fail('Not a timer DAEMON profile');
const sorted=(r,k)=>rows(r,k).slice().sort((a,b)=>a[1]-b[1]||a[2]-b[2]);
function timerCommon(r,p,configs,commands,callbacks,plans,finalTick,horizon){
    const priority=daemonPriority(p);assert.equal(r.profileId,p);
    assert.deepEqual(rows(r,150),[[150,0,priority,3]]);
    assert.deepEqual(sorted(r,151),configs.map(([id,period,reload])=>[151,id,period,reload]));
    assert.deepEqual(sorted(r,152),commands.map(([id,call,action,wait])=>[152,id,call,action*100+wait]));
    assert.deepEqual(sorted(r,153),commands.map(([id,,,,ret,status])=>[153,id,ret,status]));
    assert.deepEqual(sorted(r,156),plans.map(([id,tick,period])=>[156,id,tick,period]));
    assert.deepEqual(sorted(r,154),callbacks.map(([id,tick])=>[154,id,tick,1]));
    for(const c of rows(r,152)){
        const ret=rows(r,153).find(e=>e[1]===c[1]);assert(at(r,c)<at(r,ret));assert(ret[2]>=c[2]);
        const plan=rows(r,156).find(e=>e[1]===Math.floor(c[1]/100)&&e[2]===c[2]&&Math.floor(c[3]/100)===1);
        if(plan)assert(at(r,plan)<at(r,c),'Nominal target is an authored checkpoint before Start');
    }
    // The callback's own equality check and immutable actual scheduler task
    // selection are independent evidence: do not present it as ISR execution.
    for(const cb of rows(r,154)){
        const active=r.events.slice(0,at(r,cb)).filter(e=>e[0]===1).at(-1);assert(active,'Actual task selection occurred');
        assert.equal(active[1],handle(r,2));assert.equal(active[3],priority);
        const id=cb[1]*100+1;const sent=rows(r,152).find(e=>e[1]===id);
        assert(sent&&at(r,sent)<at(r,cb));assert.equal(rows(r,153).find(e=>e[1]===id)[3],1);
    }
    const activeRows=rows(r,155),initial=activeRows.filter(e=>e[2]===0),final=activeRows.filter(e=>e[2]!==0);
    assert.deepEqual(initial.map(e=>[e[1],e[3]]),configs.map(([id])=>[id,0]));
    assert.deepEqual(final.map(e=>[e[1],e[3]]),configs.map(([id])=>[id,0]));
    assert(final.every(e=>e[2]===horizon&&e[2]>=finalTick));
    assert.deepEqual(r.events.at(-1),[100,commands.filter(c=>c[2]===1&&c[5]===1).length,callbacks.length,horizon]);
    return {activeRows,final};
}
export function timerRepeatOracle(reload,period,p=DAEMON3){return r=>{
    const callbacks=[[1,3],...Array.from({length:reload?Math.floor(6/period):1},(_,i)=>[2,(i+1)*period])];
    const commands=[[101,0,1,0,0,1],[102,7,2,0,7,1],[201,0,1,0,0,1],[202,7,2,0,7,1]];
    timerCommon(r,p,[[1,3,0],[2,period,reload]],commands,callbacks,[[1,0,3],[2,0,period]],8,8);
    const out=[`Timer service priority: ${daemonPriority(p)}; command queue length: 3`,'Timer 1: one-shot; period 3 ticks',`Timer 2: ${reload?'auto-reload':'one-shot'}; period ${period} ticks`,
        'Timer 1 Start: call 0, return 0; accepted; nominal first target 3',`Timer 2 Start: call 0, return 0; accepted; nominal first target ${period}`];
    // Simultaneous expiry has no universal tie order: confirm exact observed
    // order in stdout from already validated real callback rows.
    rows(r,154).forEach((e,i)=>out.push(`Callback ${i+1}: timer ${e[1]}; tick ${e[2]}; context daemon`));
    for(const id of [1,2])out.push(`Timer ${id} Stop: call 7, return 7; accepted`,`Timer ${id} callbacks: ${callbacks.filter(c=>c[0]===id).length}; active at final sample: 0`);
    out.push('Capture ended at tick 8');assert.equal(r.stdout,out.join('\n')+'\n');
};}
export function timerLoadOracle(background,p){return r=>{
    const priority=daemonPriority(p),callback=priority===3?3:Math.max(background,3),worker=Math.max(callback,background);
    timerCommon(r,p,[[1,3,0]],[[101,0,1,0,0,1]],[[1,callback]],[[1,0,3]],worker,12);
    const points=rows(r,157),values=rows(r,158);
    assert.deepEqual(points.filter(e=>e[1]===3),[[157,3,1,1],[157,3,background,2]]);
    assert.deepEqual(points.filter(e=>e[1]===4),[[157,4,0,1],[157,4,worker,2]]);
    assert.deepEqual(points.filter(e=>e[1]===2),[[157,2,callback,1]]);
    assert.deepEqual(values,[[158,2,callback,1],[158,4,worker,1]]);
    const bgEnd=points.find(e=>e[1]===3&&e[3]===2),invoked=rows(r,154)[0],workerDone=points.find(e=>e[1]===4&&e[3]===2);
    assert(at(r,invoked)<at(r,workerDone));assert(at(r,bgEnd)<at(r,workerDone));
    if(priority===3&&background>=3)assert(at(r,invoked)<at(r,bgEnd));else assert(at(r,bgEnd)<at(r,invoked));
    assert(select(r,4,worker,1));const iterations=rows(r,159);assert.equal(iterations.length,1);assert.equal(iterations[0][1],3);assert(iterations[0][2]>0&&iterations[0][2]<2000000);assert.equal(iterations[0][3],1);
    const out=[`Timer service priority: ${priority}; command queue length: 3`,'Start: call 0, return 0; accepted; nominal target 3',`Background: start 1, end ${background}; target reached 1`,`Callback: tick ${callback}; context daemon`,`Observed callback lateness: ${callback-3} ticks`,
        `Callback notify: call ${callback}, return ${callback}; accepted`,`Worker take: call 0, return ${worker}; returned count 1`,`Worker complete: tick ${worker}; local sum 10`,`Callback-to-worker completion: ${worker-callback} ticks`,'Timer active at final sample: 0','Capture ended at tick 12'];
    assert.equal(r.stdout,out.join('\n')+'\n');
};}
export function timerQueueOracle(wait,count,p=DAEMON1){return r=>{
    const accepted=wait>0?count:Math.min(count,3);
    const commands=Array.from({length:count},(_,i)=>[(i+1)*100+1,1,1,wait,1,Number(i<accepted)]);
    timerCommon(r,p,Array.from({length:5},(_,i)=>[i+1,3,0]),commands,
        Array.from({length:accepted},(_,i)=>[i+1,4]),Array.from({length:count},(_,i)=>[i+1,1,3]),9,9);
    assert.equal(new Set(rows(r,154).map(e=>e[1])).size,accepted,'One-shot callback observed once only for accepted commands');
    const out=[`Timer service priority: ${daemonPriority(p)}; command queue length: 3`,`One-shot period: 3 ticks; attempted starts: ${count}; command wait: ${wait} ticks`];
    for(let i=1;i<=count;i++)out.push(`Timer ${i} Start: call 1, return 1; ${i<=accepted?'accepted':'failed'}; nominal first target 4`);
    rows(r,154).forEach((e,i)=>out.push(`Callback ${i+1}: timer ${e[1]}; tick 4; context daemon`));
    for(let i=1;i<=5;i++)out.push(`Timer ${i}: callbacks ${Number(i<=accepted)}; active at final sample: 0`);
    out.push(`Accepted starts: ${accepted}; failed starts: ${count-accepted}; callbacks: ${accepted}`,'Capture ended at tick 9');
    assert.equal(r.stdout,out.join('\n')+'\n');
};}

export async function runCh1213Tests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});page.on('pageerror',e=>errors.push(String(e)));
    const editor=page.locator('#code'),profile=page.locator('#profile-select');
    const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());const mb=await response.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(new URL('assets/sources.json',base).href);assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    const baseline=(ch,id)=>sources['/'+sc(ch,id)+'.c'];
    const allowedFor=id=>id===ch13[0]?[DAEMON3]:id===ch13[1]?[DAEMON1,DAEMON3]:id===ch13[2]?[DAEMON1]:[ACTUAL];
    let currentCh,currentId,summary,source;
    async function open(ch,id,view){currentCh=ch;currentId=id;summary=view;source=baseline(ch,id);await page.goto(new URL(`chapters/${String(ch).padStart(2,'0')}/${id}/`,base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#scenario').inputValue(),sc(ch,id));const allowed=allowedFor(id);assert.deepEqual(manifest.scenarioProfiles[sc(ch,id)],allowed);assert.deepEqual(await profile.locator('option').evaluateAll(es=>es.map(e=>e.value)),allowed);assert.equal(await profile.inputValue(),allowed[0]);assert.equal(await page.locator('#profile-field').isVisible(),allowed.length>1);assert.equal(await editor.inputValue(),source);}
    async function choose(p){const before=await editor.inputValue();if(await profile.inputValue()!==p){await profile.selectOption(p);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}assert.equal(await profile.inputValue(),p);assert.equal(await editor.inputValue(),before);}
    function identity(r,src,p){const conf=manifest.profiles[p],expected={protocol:1,scenario:sc(currentCh,currentId),mode:ACTUAL,profileId:p,sourceHash:sha(src),manifestHash:mhash,configHash:sha(sources[conf.configPath])};assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,ACTUAL);assert.equal(r.profileId,p);assert.equal(r.kernelLinked,true);assert.equal(r.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');assert.deepEqual(r.linkedObjects,conf.objects);assert.equal(conf.objects.some(n=>n.endsWith('/timers.o')),currentCh===13);assert.match(r.elfHash,/^[0-9a-f]{64}$/);}
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function tableRows(id){const table=page.locator('#'+id);assert(await table.isVisible(),id);assert((await table.locator('caption').innerText()).length>0);const scroll=table.locator('xpath=..');assert.equal(await scroll.getAttribute('tabindex'),'0');assert((await scroll.getAttribute('aria-label'))?.length>0);return table.locator('tbody tr').evaluateAll(es=>es.map(e=>({...e.dataset}))); }
    async function viewMatches(r){
        const v=page.locator('#'+summary);
        if(currentCh===12){
            const queue=currentId===ch12[1],hooks=await tableRows('isr-hook-table'),offers=await tableRows('isr-offer-table'),attempts=await tableRows('isr-worker-table'),states=await tableRows('isr-state-table');
            assert.deepEqual(hooks.map(e=>[+e.kind,+e.tick,+e.phase]),r.events.filter(e=>[132,135,140].includes(e[0])).map(e=>[e[0],e[2],e[3]]));
            assert.deepEqual(offers.map(e=>[+e.offerId,+e.tick]),rows(r,133).map(e=>e.slice(1,3)));
            if(queue){assert.deepEqual(offers.map(e=>+e.value),rows(r,133).map(e=>e[3]));assert.deepEqual(offers.map(e=>+e.accepted),rows(r,134).map(e=>e[3]));}
            else {assert.equal(offers[0].value,'');assert.equal(offers[0].accepted,'');}
            const returns=rows(r,137),items=rows(r,138),done=rows(r,139);
            assert.deepEqual(attempts.map(e=>[136,+e.attemptId,+e.callTick,+e.requestedWait]),rows(r,136));
            for(const e of attempts){const id=+e.attemptId,item=items.find(x=>x[1]===id),work=done.find(x=>x[1]===id);
                assert.deepEqual([137,id,+e.returnTick,+e.result],returns.find(x=>x[1]===id));
                if(item)assert.deepEqual([138,id,+e.itemId,+e.value],item);else assert.deepEqual([e.itemId,e.value],['','']);
                if(work)assert.deepEqual([139,id,+e.processingTick,+e.computed],work);else assert.deepEqual([e.processingTick,e.computed],['','']);
            }
            assert.deepEqual(states.map(e=>[+e.taskTag,+e.tick,+e.stateCode]),rows(r,61).map(e=>[1,e[2],e[3]]));
            assert.equal(+await v.getAttribute('data-woken'),rows(r,135)[0][3]);assert.equal(+await v.getAttribute('data-processed-count'),done.length);
            if(queue)assert.equal(+await v.getAttribute('data-accepted-count'),rows(r,134).filter(e=>e[3]).length);
            else assert.equal(await v.getAttribute('data-accepted-count'),'');
        }else{
            const commands=await tableRows('timer-command-table'),callback=await tableRows('timer-callback-table'),active=await tableRows('timer-active-table');
            assert.deepEqual(commands.map(e=>[152,+e.operationId,+e.callTick,100*(+e.operation)+(+e.requestedWait)]),rows(r,152));
            for(const e of commands){const id=+e.operationId,ret=rows(r,153).find(x=>x[1]===id);assert.equal(+e.timerId,Math.floor(id/100));assert.deepEqual([153,id,+e.returnTick,+e.accepted],ret);
                const plan=rows(r,156).find(x=>x[1]===+e.timerId);
                if(+e.operation===1)assert.equal(+e.nominalTick,plan[2]+plan[3]);else assert.equal(e.nominalTick,'');
            }
            assert.deepEqual(callback.map(e=>[154,+e.timerId,+e.tick,+e.inDaemon]),rows(r,154));
            assert.deepEqual(active.map(e=>[155,+e.timerId,+e.tick,+e.active]),rows(r,155));
            assert.equal(+await v.getAttribute('data-daemon-priority'),rows(r,150)[0][2]);assert.equal(+await v.getAttribute('data-queue-capacity'),rows(r,150)[0][3]);assert.equal(+await v.getAttribute('data-accepted-starts'),r.events.at(-1)[1]);assert.equal(+await v.getAttribute('data-callback-count'),r.events.at(-1)[2]);
            if(currentId===ch13[1]){
                const deferred=await tableRows('timer-deferred-table');assert.deepEqual(deferred.map(e=>[+e.kind,+e.taskTag,+e.tick,+e.value]),r.events.filter(e=>[157,158].includes(e[0])));
            }
        }
        assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);
    }
    async function check(edits,oracle,p=allowedFor(currentId)[0],transform=x=>x){await choose(p);const src=transform(editDefines(source,edits));await set(src);const r=await run();assert.equal(r.status,1,JSON.stringify({id:currentId,edits,error:r.error,stdout:r.stdout}));assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assert.equal(r.events.at(-1)[0],100);assertSealedOutput(r);identity(r,src,p);oracle(r);assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');await viewMatches(r);return r;}
    async function variants(cases,make,p=allowedFor(currentId)[0]){const observed=[];for(const [edits,...args] of cases)observed.push(await check(edits,make(...args),p));assert.notEqual(observed[0].buildHash,observed[1].buildHash);assert.notEqual(observed[0].elfHash,observed[1].elfHash);return observed;}
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function incomplete(src,{assertion=false,sealFault=false}={}){assert.notEqual(src,source);await set(src);const r=await run();if(assertion||sealFault){assert.equal(r.status,2);assert.equal(r.error,sealFault?7:99);assert(!rows(r,100).length);}else{assert.equal(r.status,1);assert(rows(r,100).length===1);}assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'false');if(!assertion&&!sealFault)assert.match(await page.locator('#status').innerText(),/incomplete/i);return r;}
    async function download(selector){const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());}
    async function setupIdentity(p){assert.match(await page.locator('#mode-description').textContent(),new RegExp('timer service priority '+daemonPriority(p)+' · command queue 3'));await editorTools(page);const heading=page.locator('#setup-heading');if(!await heading.locator('xpath=..').evaluate(e=>e.open))await heading.click();const conf=manifest.profiles[p];const text=await page.locator('#config-files').textContent();assert(text.includes(conf.configSha256));assert(text.includes(sources[conf.configPath]));const zip=readZip(await download('#download-bundle'));assert.equal(zip.get('main.c'),await editor.inputValue());assert.equal(zip.get('FreeRTOSConfig.h'),sources[conf.configPath]);const selected=JSON.parse(zip.get('selected-profile.json'));assert.equal(selected.profileId,p);assert.equal(selected.configSha256,conf.configSha256);await showTrace(page);const trace=JSON.parse((await download('button:has-text("Export recorded trace (JSON)")')).toString('utf8'));assert.equal(trace.profileId,p);assert.equal(trace.profileConfigSHA256,conf.configSha256);assert.equal(trace.submittedSource,await editor.inputValue());assert.equal(trace.submittedSourceSha256,sha(await editor.inputValue()));assert.deepEqual(trace.result,await page.evaluate(()=>window.output));return zip;}
    async function direct(scenario,p,src,mode=ACTUAL){return page.evaluate(({url,scenario,p,src,mhash,mode})=>new Promise((resolve,reject)=>{const worker=new Worker(url,{type:'module'}),timer=setTimeout(()=>{worker.terminate();reject(Error('Worker test timeout'));},30000);worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};worker.postMessage({protocol:1,runId:1213,scenario,mode,profileId:p,source:src,expectedManifestHash:mhash});}),{url:new URL('worker.js?v='+mhash,base).href,scenario,p,src,mhash,mode});}
    try{
        // All old settings remain timer-free, model unchanged. The two new
        // profiles are separate actual pinned builds; exact config text and
        // timer object digests are checked, not only UI labels.
        const old=[ACTUAL,'freertos-cooperative-100hz','freertos-noslice-100hz','freertos-preemptive-200hz'];
        assert.deepEqual(Object.keys(manifest.profiles).sort(),[...old,DAEMON1,DAEMON3,'freertos-memory-100hz',MODEL].sort());
        for(const [p,conf] of Object.entries(manifest.profiles)){
            const enabled=[DAEMON1,DAEMON3].includes(p);assert.equal(conf.timersEnabled,p===MODEL?null:enabled);
            assert.equal(conf.timerDaemonPriority,enabled?daemonPriority(p):null);assert.equal(conf.timerQueueLength,enabled?3:null);assert.equal(conf.timerStackDepthWords,enabled?256:null);
            assert.equal(conf.configSha256,sha(sources[conf.configPath]));
            const macro=(name,value)=>assert.match(sources[conf.configPath],new RegExp('^#define\\s+'+name+'\\s+\\(?'+value+'\\)?(?:\\s|$)','m'));
            if(p!==MODEL)macro('configUSE_TIMERS',Number(enabled));
            if(enabled){assert.equal(conf.preemption,true);assert.equal(conf.timeSlicing,true);assert.equal(conf.tickRateHz,100);macro('configTIMER_TASK_PRIORITY',daemonPriority(p));macro('configTIMER_QUEUE_LENGTH',3);macro('configTIMER_TASK_STACK_DEPTH',256);const prefix='profiles/'+p+'/';assert.deepEqual(conf.objects,['start.o','support.o','tasks.o','queue.o','event_groups.o','timers.o','list.o','heap_4.o','port.o','portASM.o'].map(n=>prefix+n).concat('console.o'));}
            else assert(!conf.objects.some(n=>n.endsWith('timers.o')));
        }
        assert.notEqual(manifest.profiles[DAEMON1].configSha256,manifest.profiles[DAEMON3].configSha256);
        const board=manifest.pico2.profiles.actual,bh=await page.request.get(new URL('assets/'+board.headers,base).href);assert(bh.ok());const boardBytes=await bh.body();assert.equal(sha(boardBytes),manifest.assets[board.headers].sha256);
        const boardConfig=JSON.parse(boardBytes)[board.configPath];assert.equal(sha(boardConfig),board.configSha256);
        for(const [name,value] of [['configUSE_TIMERS',1],['configTIMER_TASK_PRIORITY',4],['configTIMER_QUEUE_LENGTH',8],['configTIMER_TASK_STACK_DEPTH',256]])assert.match(boardConfig,new RegExp('^#define\\s+'+name+'\\s+\\(?'+value+'\\)?(?:\\s|$)','m'));
        await open(12,ch12[0],'isr-deferred-summary');
        await variants([[{},3,2,6],[{WORKER_PRIORITY:1},1,2,6],[{EVENT_TICK:4},3,4,6],[{WORKER_PRIORITY:1,BACKGROUND_END_TICK:4},1,2,4],[{WORKER_PRIORITY:1,EVENT_TICK:4,BACKGROUND_END_TICK:7},1,4,7],[{EVENT_TICK:3,BACKGROUND_END_TICK:5},3,3,5]],wakeIsrOracle);
        await incomplete(editDefines(source,{WORKER_PRIORITY:4}),{assertion:true});
        await incomplete(source.replace('lab_event(135, 0, tick, woken != pdFALSE);','lab_event(135, 0, tick, 0);'));
        await incomplete(source.replace('lab_event(132, 0, tick, 2);','lab_event(132, 0, tick, 3);'));
        const lowWake=editDefines(source,{WORKER_PRIORITY:1});
        await incomplete(lowWake.replace('lab_event(137, 1, work.returned, work.count);','lab_event(137, 1, 2, work.count);'));
        await incomplete(lowWake.replace('lab_event(61, (unsigned)worker_handle, s->tick, (unsigned)s->state);','lab_event(61, (unsigned)worker_handle, s->tick, s->tick == 3 ? eBlocked : (unsigned)s->state);'));
        await incomplete(source.replace('lab_event(141, 2, iterations, background_reached);','lab_event(141, 2, 1000000, 1);'));
        await open(12,ch12[1],'isr-deferred-summary');
        await variants([[{},2,3],[{QUEUE_DEPTH:3},3,3],[{BURST_COUNT:2},2,2],[{QUEUE_DEPTH:1},1,3],[{BURST_COUNT:1,QUEUE_DEPTH:3},3,1]],isrQueueOracle);
        await incomplete(editDefines(source,{QUEUE_DEPTH:4}),{assertion:true});
        await incomplete(source.replace('lab_event(138, id, r->item.sequence, r->item.value);','lab_event(138, id, r->item.sequence, r->item.value + 1);'));
        await widths();
        console.log('PASS Chapter 12 actual timer hook input, ISR-safe wake/copy/queue-full, actual worker selection and receive/timeout, exact bounded C variants');
        await open(13,ch13[0],'software-timers-summary');
        await variants([[{},1,2],[{REPEATING_AUTO_RELOAD:0},0,2],[{REPEATING_PERIOD:3},1,3],[{REPEATING_PERIOD:3,REPEATING_AUTO_RELOAD:0},0,3]],timerRepeatOracle,DAEMON3);
        await incomplete(editDefines(source,{REPEATING_PERIOD:1}),{assertion:true});
        await incomplete(source.replace('lab_event(154, r->id, r->tick, r->in_daemon);','lab_event(154, r->id, r->tick, 0);'));
        await incomplete(source.replace('lab_event(156, spec->id, r->call, spec->period);','lab_event(156, spec->id, r->call + 1, spec->period);'));
        // One actual periodic invocation omitted despite a matching terminal
        // count: the remaining rows cannot prove a complete repeating timer.
        await incomplete(source.replace('lab_event(154, r->id, r->tick, r->in_daemon);','if (r->id != 2 || r->tick != 4) lab_event(154, r->id, r->tick, r->in_daemon);').replace('lab_event(100, accepted, callback_count, horizon);','lab_event(100, accepted, callback_count - 1, horizon);'));
        await open(13,ch13[1],'software-timers-summary');
        const cases=[[{},6],[{BACKGROUND_END_TICK:2},2],[{BACKGROUND_END_TICK:4},4],[{BACKGROUND_END_TICK:5},5],[{BACKGROUND_END_TICK:3},3]];
        const selectedResults=[];
        for(const p of [DAEMON1,DAEMON3]){
            const observed=await variants(cases,end=>timerLoadOracle(end,p),p);selectedResults.push(observed);
            await setupIdentity(p);
        }
        await choose(DAEMON1);
        await incomplete(source.replace('lab_event(154, id->id, callback_tick, callback_in_daemon);','lab_event(154, id->id, 3, callback_in_daemon);'));
        await choose(DAEMON3);
        await incomplete(source.replace('lab_event(158, 4, worker_return, worker_value);','lab_event(158, 4, 3, worker_value);'));
        await incomplete(source.replace('lab_event(159, 3, background_iterations, background_reached);','lab_event(159, 3, 2000000, 1);'));
        assert.equal(selectedResults[0][0].sourceHash,selectedResults[1][0].sourceHash);for(const field of ['configHash','buildHash','elfHash','stdout'])assert.notEqual(selectedResults[0][0][field],selectedResults[1][0][field],field+' reflects genuine selected timer preset');
        // Same current draft fixed-board artifact survives profile selection;
        // a new source edit must invalidate it, without altering emulator data.
        const r=await check({BACKGROUND_END_TICK:4},timerLoadOracle(4,DAEMON1),DAEMON1);
        await openDisclosure(page,'hardware-tools');await page.locator('#build-pico2').click();await page.waitForFunction(()=>document.querySelector('#firmware-status')?.textContent.startsWith('Firmware built for the current draft.'),{},{timeout:65000});await openDisclosure(page,'firmware-artifacts');assert.equal(await page.evaluate(()=>window.output.buildHash),r.buildHash);
        const identityFields=await page.locator('#firmware-identity > dt').evaluateAll(terms=>Object.fromEntries(terms.map(term=>[term.textContent,term.nextElementSibling.textContent])));assert.equal(identityFields['Board configuration SHA-256'],board.configSha256);assert.equal(identityFields['Submitted C SHA-256'],sha(await editor.inputValue()));assert.equal(identityFields['Physical execution'],'Not verified');
        const firmware=await download('#download-uf2');await choose(DAEMON3);assert(await page.locator('#download-uf2').isEnabled());assert.deepEqual(await download('#download-uf2'),firmware);await set(editDefines(source,{BACKGROUND_END_TICK:5}));assert(await page.locator('#download-uf2').isDisabled());
        await open(13,ch13[2],'software-timers-summary');
        const queueCases=[[{},0,5],[{COMMAND_WAIT_TICKS:2},2,5],[{START_COUNT:2},0,2],[{START_COUNT:4},0,4],[{COMMAND_WAIT_TICKS:1,START_COUNT:4},1,4],[{START_COUNT:3},0,3],[{COMMAND_WAIT_TICKS:1},1,5],[{COMMAND_WAIT_TICKS:2,START_COUNT:2},2,2]];
        await variants(queueCases,timerQueueOracle,DAEMON1);
        await incomplete(editDefines(source,{START_COUNT:6}),{assertion:true});
        await incomplete(source.replace('lab_event(154, r->id, r->tick, r->in_daemon);','lab_event(154, r->id + 2, r->tick, r->in_daemon);'));
        await incomplete(source.replace('lab_event(153, id, r->returned, r->accepted);','lab_event(153, id, r->returned, 1);'));
        const badMarker=source.replace('lab_event(100, accepted, callback_count, horizon);','lab_event(100, accepted, callback_count, horizon + 1);');await incomplete(badMarker,{sealFault:true});
        // Additional actual source edit, not one of the documented exercises.
        const orig=await check({COMMAND_WAIT_TICKS:2},timerQueueOracle(2,5),DAEMON1);
        const edited=await check({COMMAND_WAIT_TICKS:2},r=>{line(r,'Independent timer queue probe');timerQueueOracle(2,5)({...r,stdout:r.stdout.replace('Independent timer queue probe\n','')});},DAEMON1,s=>s.replace('lab_trace_seal(horizon);','lab_trace_seal(horizon); puts("Independent timer queue probe");'));
        assert.notEqual(orig.elfHash,edited.elfHash);
        await set(source+'\n#error ch1213_intentional_compile_failure\n');await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const syntax=await page.evaluate(()=>window.output);assert.equal(typeof syntax.error,'string');assert(syntax.diagnostics.some(d=>d.includes('ch1213_intentional_compile_failure')));await assertConsoleCleared(page);assert(await page.locator('#compiler-diagnostics').isVisible());
        // Deliberately hold the actual new pinned timers.o dependency.
        await set(source);const pattern='**/assets/'+manifest.profiles[DAEMON1].objects.find(n=>n.endsWith('/timers.o'));let release,reached;const held=new Promise(resolve=>release=resolve),seen=new Promise(resolve=>reached=resolve);
        await page.route(pattern,async route=>{reached();await held;try{await route.continue();}catch{}});
        try{await page.click('#run');let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Actual pinned timers.o request not observed')),15000);})]);}finally{clearTimeout(timer);}await page.click('#stop');assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}finally{release();await page.unroute(pattern);}
        await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);
        await page.route(pattern,async route=>{const response=await route.fetch(),bytes=await response.body();bytes[bytes.length-1]^=1;await route.fulfill({response,body:bytes});});
        try{const corrupted=await run();assert.match(corrupted.error,/integrity/i);assert(!corrupted.events,'Changed actual timers.o rejected before execution');await assertConsoleCleared(page);}
        finally{await page.unroute(pattern);}
        await check({COMMAND_WAIT_TICKS:2},timerQueueOracle(2,5),DAEMON1);await setupIdentity(DAEMON1);await widths();await setTheme(page,'dark');await widths();
        // Mixing an old timer-free scenario/profile and a timer-specific
        // configuration must reject before execution, not silently relink.
        for(const [scenario,p,src] of [[sc(13,ch13[0]),ACTUAL,baseline(13,ch13[0])],[sc(13,ch13[2]),DAEMON3,source],[sc(12,ch12[0]),DAEMON1,baseline(12,ch12[0])]]){const bad=await direct(scenario,p,src);assert.match(bad.error,/Scenario\/profile mismatch/i);assert(!bad.events);}
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
        console.log('PASS Chapter 13 actual timer service context, callbacks, loaded daemon priorities and bounded command queue; exact config modes, Stop/recovery, compile guards, same-source fixed board and learner export');
    }finally{await page.close();}
}
