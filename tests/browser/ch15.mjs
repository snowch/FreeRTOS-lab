import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,setTheme} from './console.mjs';

const ACTUAL='freertos-browser',MODEL='concept-model';
export const MEMORY='freertos-memory-100hz';
const lessons=['static-or-dynamic-queue','bounded-heap-allocation-failure','fragmentation-and-heap-strategies','stack-headroom-and-watermark'];
const views=['memory-queue-summary','memory-heap-summary','fragmentation-model-summary','memory-stack-summary'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const sc=id=>'ch15-'+id;
const editDefines=(src,edits)=>Object.entries(edits).reduce((s,[key,value])=>{const expr=new RegExp('^#define '+key+' [0-9]+$','gm');assert.equal([...s.matchAll(expr)].length,1,key);return s.replace(expr,'#define '+key+' '+value);},src);
const line=(r,s)=>assert(r.stdout.split('\n').includes(s),`Missing actual Console line: ${s}\n${r.stdout}`);
const handle=(r,tag)=>{const found=rows(r,40).filter(e=>e[2]===tag);assert.equal(found.length,1);return found[0][1];};
const at=(r,row)=>{const i=r.events.indexOf(row);assert(i>=0);return i;};
const select=(r,tag,tick)=>rows(r,1).find(e=>e[1]===handle(r,tag)&&e[2]===tick);
const latestSelection=(r,e)=>r.events.slice(0,at(r,e)).filter(x=>x[0]===1).at(-1);

// A real heap sample is a pair of current free and lifetime minimum-ever
// free bytes, not inferred from allocation count or the configured pool.
function heapSample(free,min){assert(Number.isInteger(free)&&Number.isInteger(min));assert(free>=0&&free<=65536&&min>=0&&min<=free);}
function residentOwner(r,records,tag){const h=handle(r,tag);for(const e of records){assert.equal(latestSelection(r,e)?.[1],h,'Actual owner task selected at application checkpoint');}}

// Compare within this actual run. Do not assume exact heap header size,
// object size from a different compiler/board, or total physical RAM.
export function memoryQueueOracle(useStatic,depth){return r=>{
    const config=rows(r,230),storage=rows(r,231);assert.equal(config.length,1);assert.equal(storage.length,1);
    const itemBytes=config[0][3],controlBytes=storage[0][3];assert(itemBytes>0&&controlBytes>0);
    assert.deepEqual(config,[[230,useStatic,depth,itemBytes]]);assert.deepEqual(storage,[[231,useStatic,depth*itemBytes,controlBytes]]);
    const samples=rows(r,232);assert.equal(samples.length,3);assert.deepEqual(samples.map(e=>e[1]),[0,1,2]);const [before,created,deleted]=samples;
    for(const e of samples)heapSample(e[2],e[3]);assert(created[3]<=before[3]&&deleted[3]<=created[3]);
    const delta=before[2]-created[2];if(useStatic)assert.equal(delta,0);else assert(delta>=depth*itemBytes&&delta>0);
    assert.equal(deleted[2],before[2],'Actual isolated queue deletion restores prior free heap bytes');
    const sends=rows(r,233),returns=rows(r,235),received=rows(r,234);
    assert.deepEqual(sends,[1,2,3].map(id=>[233,id,100+id,1]));assert.deepEqual(returns,[1,2,3].map(id=>[235,id,1,0]));assert.deepEqual(received,[1,2,3].map(id=>[234,id,id,100+id]));
    assert(at(r,before)<at(r,created)&&at(r,created)<at(r,sends[0])&&at(r,sends.at(-1))<at(r,returns[0]));
    for(let i=0;i<3;i++){assert(at(r,returns[i])<at(r,received[i]));if(i<2)assert(at(r,received[i])<at(r,returns[i+1]));}
    const finished=rows(r,236);assert.deepEqual(finished,[[236,0,0,0]]);assert(at(r,received.at(-1))<at(r,deleted)&&at(r,deleted)<at(r,finished[0]));
    residentOwner(r,[...samples,...sends,...returns,...received,...finished],1);
    assert.deepEqual(r.events.at(-1).slice(0,3),[100,3,3]);
    const out=[`Queue allocation: ${useStatic?'static':'dynamic'}; depth ${depth}`,`Item size: ${itemBytes} bytes; requested payload storage: ${depth*itemBytes} bytes`,`StaticQueue_t type size: ${controlBytes} bytes; caller supplies storage: ${useStatic?'yes':'no'}`,
        `Heap before create: free ${before[2]}; minimum ever ${before[3]} bytes`,`Heap after create: free ${created[2]}; minimum ever ${created[3]} bytes`,`Free heap decrease at create: ${delta} bytes`,...[1,2,3].map(i=>`Received ${i}: sequence ${i}; value ${100+i}`),
        'Sent: 3; received: 3; value sum 306; queue count before delete 0',`Heap after delete: free ${deleted[2]}; minimum ever ${deleted[3]} bytes`,'Malloc-failed hook calls: 0',`Capture ended at tick ${r.events.at(-1)[3]}`];
    assert.equal(r.stdout,out.join('\n')+'\n');
};}

// Real allocation/free API results determine the ownership ledger. First
// NULL stops the bounded attempts. Never infer data from a failed result,
// assume fixed allocator overhead, or equate free total to largest request.
export function memoryHeapOracle(block,limit=12,recovery=1024){return r=>{
    assert.deepEqual(rows(r,237),[[237,block,limit,recovery]]);
    const tries=rows(r,238),touches=rows(r,239),releases=rows(r,240),samples=rows(r,232),stats=rows(r,243),outcome=rows(r,241);
    assert(tries.length>=1&&tries.length<=limit);assert.deepEqual(tries.map(e=>e[1]),Array.from({length:tries.length},(_,i)=>i+1));assert(tries.every(e=>e[2]===block&&[0,1].includes(e[3])));
    const successes=tries.filter(e=>e[3]===1),failed=Number(tries.at(-1)[3]===0);
    assert(tries.slice(0,-1).every(e=>e[3]===1));
    const known={4096:[12,0],8192:[7,1],16384:[3,1]};if(known[block]&&limit===12)assert.deepEqual([successes.length,failed],known[block],'Qualified fixed browser profile allocation behavior');assert.equal(tries.length,successes.length+failed);
    if(!failed)assert.equal(tries.length,limit);
    const guard=1-failed;assert.deepEqual(outcome,[[241,0,failed,guard]],'Browser memory profile real enabled hook delta equals observed first NULL');
    assert.deepEqual(touches,successes.map(e=>[239,e[1],e[1],e[1]+1]));
    assert.deepEqual(releases.map(e=>e[1]),successes.map(e=>e[1]),'Only actually owned successful pointers freed once');
    const byStage=id=>samples.find(e=>e[1]===id);
    assert.deepEqual(samples.map(e=>e[1]),[0,...tries.map(e=>e[1]),13,14,15]);
    const baseline=byStage(0),afterAttempts=byStage(tries.length),restored=byStage(13),recovered=byStage(14),final=byStage(15);
    for(const e of [...samples,...releases])heapSample(e[2],e[3]);
    const allSamples=r.events.filter(e=>[232,240].includes(e[0]));assert(allSamples.every((e,i)=>!i||e[3]<=allSamples[i-1][3]),'Lifetime minimum-ever cannot reset upward');
    let previous=baseline,checkpoint=baseline;
    for(const e of tries){const sample=byStage(e[1]),touch=touches.find(t=>t[1]===e[1]);assert(at(r,checkpoint)<at(r,e)&&at(r,e)<at(r,sample));if(e[3]){assert(touch&&at(r,e)<at(r,sample)&&at(r,sample)<at(r,touch));assert(previous[2]-sample[2]>=block);}else{assert.equal(touch,undefined);assert.equal(sample[2],previous[2]);}previous=sample;checkpoint=touch||sample;}
    let available=afterAttempts[2];for(const e of releases){assert(at(r,afterAttempts)<at(r,e));assert(e[2]-available>=block);available=e[2];}
    assert.equal(restored[2],baseline[2]);assert.equal(available,baseline[2]);assert(recovered[2]<restored[2]&&restored[2]-recovered[2]>=recovery);assert.equal(final[2],baseline[2]);
    assert.deepEqual(rows(r,242),[[242,0,17,19]]);
    assert(stats.length===3);assert.deepEqual(stats.map(e=>[e[1],e[3]]),[[0,baseline[2]],[1,afterAttempts[2]],[2,restored[2]]]);assert(stats.every(e=>e[2]>=0&&e[2]<=e[3]));assert(stats[1][2]<=stats[0][2]);
    residentOwner(r,[...tries,...touches,...releases,...samples,...stats,...outcome,...rows(r,242)],1);
    assert.deepEqual(r.events.at(-1).slice(0,3),[100,successes.length,failed]);
    const largest=stats.map(e=>e[2]),out=['Configured RTOS heap: 65536 bytes (not total RAM)',`Before attempts: free ${baseline[2]}; minimum ever ${baseline[3]}; largest free block ${largest[0]} bytes`];
    for(const e of tries){const s=byStage(e[1]);out.push(`Attempt ${e[1]}: request ${block} bytes; ${e[3]?'allocated':'NULL'}; free ${s[2]}; minimum ever ${s[3]}`);}
    const count=successes.length;
    out.push(`Successful allocations: ${count} / ${tries.length}; NULL observed: ${failed}; attempt guard reached: ${guard}`,`Malloc-failed hook calls during attempts: ${failed}; endpoint checksum ${count*(count+2)}`,`Largest free block after attempts: ${largest[1]} bytes`,
        `After freeing ${count} owned blocks: free ${restored[2]}; minimum ever ${restored[3]}; largest free block ${largest[2]} bytes`,`Recovery allocation: ${recovery} bytes; endpoint checksum 36; free while allocated ${recovered[2]}`,`After freeing recovery block: free ${final[2]}; minimum ever ${final[3]} bytes`,`Capture ended at tick ${r.events.at(-1)[3]}`);assert.equal(r.stdout,out.join('\n')+'\n');
};}

// Exact independent scan of all eight *logical* slots. This is not the
// actual heap_4 allocator or real byte/address metadata.
function freeRuns(slots){let total=0,largest=0,run=0;for(const slot of slots){if(slot===0){total++;run++;largest=Math.max(largest,run);}else run=0;}return [total,largest];}
export function fragmentExpected(pattern,request){
    const initial=[1,1,2,2,3,3,4,4],released=initial.map(x=>(pattern?[2,3]:[1,3]).includes(x)?0:x),final=released.slice();
    let start=8;for(let i=0;i+request<=8;i++){if(released.slice(i,i+request).every(x=>x===0)){start=i;break;}}
    const success=Number(start!==8);if(success)final.fill(5,start,start+request);
    return {phases:[initial,released,final],start,success};
}
export function fragmentOracle(pattern,request){return r=>{
    const expected=fragmentExpected(pattern,request);
    assert.deepEqual(rows(r,247),[[247,pattern,request,8]]);
    assert.deepEqual(rows(r,248),expected.phases.flatMap((slots,phase)=>slots.map((value,i)=>[248,phase,i,value])));
    assert.deepEqual(rows(r,249),expected.phases.map((slots,phase)=>[249,phase,...freeRuns(slots)]));
    assert.deepEqual(rows(r,250),[[250,request,expected.success,expected.start]]);
    assert.deepEqual(r.events.at(-1),[100,expected.success,freeRuns(expected.phases[2])[0],3]);
    assert.equal(r.kernelLinked,false);assert(!r.events.some(e=>[1,41,42,90].includes(e[0])));
    const labels=['Initial groups','After releases','After request'],render=(phase)=>{const slots=expected.phases[phase],[total,largest]=freeRuns(slots);return `${labels[phase]}: ${slots.map(v=>'.ABCDE'[v]).join('')}; free slots ${total}; largest contiguous run ${largest}`;};
    const out=['Concept model: eight logical slots, no FreeRTOS heap',render(0),render(1),expected.success?`Request ${request} slots: placed E at slot ${expected.start} (zero-based)`:`Request ${request} slots: no contiguous run; not placed`,render(2)];assert.equal(r.stdout,out.join('\n')+'\n');
};}

// A valid still-live worker handle is sampled while parked. Pattern-derived
// minimum unused words can only stay equal/decrease on this bounded run;
// compare directions across calibrated builds, not exact compiler/ABI bytes.
export function memoryStackOracle(stack,local){return r=>{
    const sizes=rows(r,244);assert.equal(sizes.length,1);const wordBytes=sizes[0][3];assert(wordBytes>0);
    assert.deepEqual(sizes,[[244,stack,local,wordBytes]]);
    const checksum=local*(local+1)/2;assert.deepEqual(rows(r,245),[[245,1,2,checksum]]);
    const samples=rows(r,246);assert.equal(samples.length,2);assert.deepEqual(samples.map(e=>e.slice(1,3)),[[1,1],[2,4]]);
    const [before,after]=samples.map(e=>e[3]);assert(before<stack&&after<=before);assert(after>=128,'Qualified conservative safe margin, not sizing a board from this capture');
    const h=handle(r,1);assert.deepEqual(rows(r,61),[[61,h,1,2],[61,h,4,2]]);assert(!rows(r,41).some(e=>e[1]===h));
    residentOwner(r,samples,2);residentOwner(r,rows(r,61),2);residentOwner(r,rows(r,245),1);
    assert(at(r,samples[0])<at(r,rows(r,245)[0])&&at(r,rows(r,245)[0])<at(r,samples[1]));assert(select(r,1,2));
    assert.deepEqual(r.events.at(-1).slice(0,3),[100,before,after]);
    const out=[`Worker requested stack: ${stack} words; sizeof(StackType_t): ${wordBytes} bytes`,`Worker requested stack bytes: ${stack*wordBytes}`,`Local unsigned elements: ${local}; checksum ${checksum}`,`Before work (tick 1, Worker Blocked): ${before} unused stack words (${before*wordBytes} bytes)`,`After work (tick 4, Worker Blocked): ${after} unused stack words (${after*wordBytes} bytes)`,'Malloc-failed hook calls: 0','Watermark samples: minimum pattern-derived unused, not current free space',`Capture ended at tick ${r.events.at(-1)[3]}`];assert.equal(r.stdout,out.join('\n')+'\n');
};}

export async function runCh15Tests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});page.on('pageerror',e=>errors.push(String(e)));
    const editor=page.locator('#code'),profile=page.locator('#profile-select');
    const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());const mb=await response.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(new URL('assets/sources.json',base).href);assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    let currentId,summary,source;
    const profileFor=id=>id===lessons[2]?MODEL:MEMORY;
    const modeFor=id=>id===lessons[2]?MODEL:ACTUAL;
    const boardFor=id=>id===lessons[2]?'model':'actual-memory';
    async function open(id){currentId=id;summary=views[lessons.indexOf(id)];source=sources['/'+sc(id)+'.c'];await page.goto(new URL('chapters/15/'+id+'/',base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#scenario').inputValue(),sc(id));assert.deepEqual(manifest.scenarioProfiles[sc(id)],[profileFor(id)]);assert.deepEqual(await profile.locator('option').evaluateAll(es=>es.map(e=>e.value)),[profileFor(id)]);assert.equal(await profile.inputValue(),profileFor(id));assert(!await page.locator('#profile-field').isVisible());assert.equal(await editor.inputValue(),source);}
    function identity(r,src){const p=profileFor(currentId),mode=modeFor(currentId),conf=manifest.profiles[p],expected={protocol:1,scenario:sc(currentId),mode,profileId:p,sourceHash:sha(src),manifestHash:mhash,configHash:sha(sources[conf.configPath])};assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,mode);assert.equal(r.profileId,p);assert.equal(r.kernelLinked,mode===ACTUAL);assert.equal(r.kernelRevision,mode===ACTUAL?'0adc196d4bd52a2d91102b525b0aafc1e14a2386':null);assert.deepEqual(r.linkedObjects,conf.objects);assert.match(r.elfHash,/^[0-9a-f]{64}$/);}
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function tableRows(id){const table=page.locator('#'+id);assert(await table.isVisible(),id);assert((await table.locator('caption').innerText()).length>0);const scroll=table.locator('xpath=..');assert.equal(await scroll.getAttribute('tabindex'),'0');assert((await scroll.getAttribute('aria-label'))?.length>0);return table.locator('tbody tr').evaluateAll(es=>es.map(e=>({...e.dataset}))); }
    async function viewMatches(r){
        const view=page.locator('#'+summary);
        if(currentId===lessons[0]){
            const heap=await tableRows('memory-queue-heap-table'),transfer=await tableRows('memory-queue-transfer-table');
            assert.deepEqual(heap.map(e=>[232,+e.stage,+e.freeBytes,+e.minimumBytes]),rows(r,232));
            assert.deepEqual(transfer.map(e=>[233,+e.ordinal,+e.sendValue,+e.sendSuccess]),rows(r,233));
            assert.deepEqual(transfer.map(e=>[235,+e.ordinal,+e.receiveSuccess,0]),rows(r,235));
            assert.deepEqual(transfer.map(e=>[234,+e.ordinal,+e.receivedSequence,+e.receivedValue]),rows(r,234));
            const c=rows(r,230)[0],s=rows(r,231)[0],h=rows(r,232);
            for(const [field,value] of [['mode',c[1]],['depth',c[2]],['item-bytes',c[3]],['payload-bytes',s[2]],['control-type-bytes',s[3]],['sent',3],['received',3],['heap-decrease-bytes',h[0][2]-h[1][2]]])assert.equal(+await view.getAttribute('data-'+field),value);
        }else if(currentId===lessons[1]){
            const samples=await tableRows('memory-heap-sample-table'),attempts=await tableRows('memory-heap-attempt-table'),releases=await tableRows('memory-heap-release-table'),stats=await tableRows('memory-heap-largest-table');
            assert.deepEqual(samples.map(e=>[232,+e.stage,+e.freeBytes,+e.minimumBytes]),rows(r,232));
            assert.deepEqual(attempts.map(e=>[238,+e.attempt,+e.requestBytes,+e.success]),rows(r,238));
            assert.deepEqual(attempts.filter(e=>+e.success).map(e=>[239,+e.attempt,+e.first,+e.last]),rows(r,239));
            for(const e of attempts.filter(e=>!+e.success))assert.deepEqual([e.first,e.last],['','']);
            assert.deepEqual(releases.map(e=>[240,+e.ordinal,+e.freeBytes,+e.minimumBytes]),rows(r,240));
            assert.deepEqual(stats.map(e=>[243,+e.phase,+e.largestFreeBytes,+e.totalFreeBytes]),rows(r,243));
            const c=rows(r,237)[0],o=rows(r,241)[0],restored=rows(r,232).find(e=>e[1]===13);
            for(const [field,value] of [['block-bytes',c[1]],['attempts',attempts.length],['successes',r.events.at(-1)[1]],['failed',r.events.at(-1)[2]],['guard',o[3]],['hook-delta',o[2]],['recovery-bytes',c[3]],['restored-free-bytes',restored[2]]])assert.equal(+await view.getAttribute('data-'+field),value);
        }else if(currentId===lessons[2]){
            const table=await tableRows('fragmentation-layout-table');assert.deepEqual(table.map(e=>[249,+e.phase,+e.totalFree,+e.largestRun]),rows(r,249));
            const slots=await page.locator('#fragmentation-layout-table tbody tr').evaluateAll(es=>es.flatMap(e=>Array.from(e.querySelectorAll('[data-slot]'),s=>[248,+e.dataset.phase,+s.dataset.slot,+s.dataset.group])));assert.deepEqual(slots,rows(r,248));
            const config=rows(r,247)[0],placement=rows(r,250)[0];
            for(const [field,value] of [['pattern',config[1]],['requested',config[2]],['success',placement[2]],['start-slot',placement[3]],['remaining',r.events.at(-1)[2]],['largest-run-before',rows(r,249)[1][3]]])assert.equal(+await view.getAttribute('data-'+field),value);
        }else{
            const samples=await tableRows('memory-stack-sample-table'),settings=rows(r,244)[0],check=rows(r,245)[0],state=rows(r,61);
            assert.deepEqual(samples.map(e=>[246,+e.phase,+e.tick,+e.watermarkWords]),rows(r,246));assert.deepEqual(samples.map(e=>+e.stateCode),state.map(e=>e[3]));
            for(const e of samples)assert.equal(+e.watermarkBytes,+e.watermarkWords*settings[3]);
            for(const [field,value] of [['stack-words',settings[1]],['local-words',settings[2]],['word-bytes',settings[3]],['before-words',r.events.at(-1)[1]],['after-words',r.events.at(-1)[2]],['checksum',check[3]]])assert.equal(+await view.getAttribute('data-'+field),value);
        }
        assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);
    }
    async function check(edits,oracle,transform=x=>x){const src=transform(editDefines(source,edits));await set(src);const r=await run();assert.equal(r.status,1,JSON.stringify({id:currentId,edits,error:r.error,stdout:r.stdout}));assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assertSealedOutput(r);assert.equal(r.events.at(-1)[0],100);identity(r,src);oracle(r);assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'true');await viewMatches(r);return r;}
    async function variants(cases,make){const observed=[];for(const [edits,...args] of cases)observed.push(await check(edits,make(...args)));assert.notEqual(observed[0].buildHash,observed[1].buildHash);assert.notEqual(observed[0].elfHash,observed[1].elfHash);assert.notEqual(observed[0].stdout,observed[1].stdout);return observed;}
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function incomplete(src,{assertion=false,sealFault=false}={}){assert.notEqual(src,source);await set(src);const r=await run();if(assertion||sealFault){assert.equal(r.status,2);assert.equal(r.error,sealFault?7:99);assert(!rows(r,100).length);}else{assert.equal(r.status,1);assert(rows(r,100).length===1);}assert.equal(await page.locator('#'+summary).getAttribute('data-successful-capture'),'false');if(!assertion&&!sealFault)assert.match(await page.locator('#status').innerText(),/incomplete/i);return r;}
    async function download(selector){const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());}
    async function direct(scenario,p,src,mode=ACTUAL,board=false){return page.evaluate(({url,scenario,p,src,mhash,mode,root})=>new Promise((resolve,reject)=>{const worker=new Worker(url,{type:'module'}),timer=setTimeout(()=>{worker.terminate();reject(Error('Worker test timeout'));},30000);worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};worker.postMessage({protocol:1,runId:1515,scenario,mode,profileId:p,source:src,expectedManifestHash:mhash,baseUrl:root});}),{url:new URL((board?'pico2-worker.js':'worker.js')+'?v='+mhash,base).href,scenario,p,src,mhash,mode,root:base.href});}
    try{
        // The new fixed memory profile is separate from all prior kernel
        // profiles and uses its own verified object/config bytes.
        const conf=manifest.profiles[MEMORY],prefix='profiles/'+MEMORY+'/';
        assert.equal(conf.modeToken,ACTUAL);assert.equal(conf.preemption,true);assert.equal(conf.timeSlicing,true);assert.equal(conf.tickRateHz,100);assert.equal(conf.timersEnabled,false);
        assert.deepEqual(conf.objects,['start.o','support.o','tasks.o','queue.o','event_groups.o','list.o','heap_4.o','port.o','portASM.o'].map(n=>prefix+n).concat('console.o'));
        assert.equal(conf.configPath,'/'+prefix+'FreeRTOSConfig.h');assert.equal(conf.configSha256,sha(sources[conf.configPath]));assert.notEqual(conf.configSha256,manifest.profiles[ACTUAL].configSha256);
        for(const [field,macro] of [['staticAllocation','configSUPPORT_STATIC_ALLOCATION'],['kernelProvidedStaticMemory','configKERNEL_PROVIDED_STATIC_MEMORY'],['mallocFailedHook','configUSE_MALLOC_FAILED_HOOK'],['stackWatermark','INCLUDE_uxTaskGetStackHighWaterMark']]){
            assert.equal(conf[field],true);assert.match(sources[conf.configPath],new RegExp('^#define\\s+'+macro+'\\s+\\(?1\\)?(?:\\s|$)','m'));
            for(const [id,old] of Object.entries(manifest.profiles))if(id!==MEMORY)assert.equal(old[field],undefined,'Old profiles do not silently gain the new memory feature');
        }
        assert.match(sources[conf.configPath],/^#define configTOTAL_HEAP_SIZE\s+\(?65536\)?(?:\s|$)/m);
        assert.deepEqual(conf.setupPaths,[conf.configPath,'/start.S','/support.c','/image.ld','/console.c']);
        const board=manifest.pico2.profiles['actual-memory'];assert.equal(board.kernelLinked,true);assert.notEqual(board.configSha256,conf.configSha256);assert.notEqual(board.configSha256,manifest.pico2.profiles.actual.configSha256);
        for(const id of lessons){assert.equal(manifest.pico2.scenarios[sc(id)],modeFor(id));assert.equal(manifest.pico2.scenarioProfiles[sc(id)],boardFor(id));}
        await open(lessons[0]);
        const qResults=await variants([[{},0,4],[{USE_STATIC:1},1,4],[{DEPTH:6},0,6],[{DEPTH:6,USE_STATIC:1},1,6],[{DEPTH:5,USE_STATIC:1},1,5]],memoryQueueOracle);
        const delta=r=>rows(r,232)[0][2]-rows(r,232)[1][2];assert(delta(qResults[2])>delta(qResults[0]));assert.equal(delta(qResults[1]),0);assert.equal(delta(qResults[3]),0);
        await incomplete(editDefines(source,{DEPTH:7}),{assertion:true});
        await incomplete(source.replace('lab_event(234, i, reading.sequence, reading.value);','lab_event(234, i, reading.sequence, reading.value + 1);'));
        await incomplete(source.replace('lab_event(236, 0, empty, malloc_failures);','lab_event(236, 0, 1, malloc_failures);'));
        // Mandatory actual malloc-failed hook must be linked, not faked by
        // browser host runtime. Rename only the symbol and test compile/link.
        await set(source.replace('void vApplicationMallocFailedHook(void)','void lesson_renamed_malloc_hook(void)'));
        await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const missingHook=await page.evaluate(()=>window.output);assert.equal(typeof missingHook.error,'string');assert.match(missingHook.diagnostics.join('\n'),/vApplicationMallocFailedHook/);assert(!missingHook.events);await assertConsoleCleared(page);
        await widths();
        await open(lessons[1]);
        const heaps=await variants([[{},8192],[{BLOCK_BYTES:16384},16384],[{BLOCK_BYTES:4096},4096],[{BLOCK_BYTES:12288},12288]],memoryHeapOracle);
        // Compare actual qualified outcomes, not theoretical header/layout.
        assert.deepEqual(heaps.slice(0,3).map(r=>r.events.at(-1).slice(1,3)),[[7,1],[3,1],[12,0]]);
        assert(heaps[0].events.at(-1)[1]>heaps[1].events.at(-1)[1]);assert.equal(heaps[2].events.at(-1)[2],0);
        await incomplete(editDefines(source,{BLOCK_BYTES:16385}),{assertion:true});
        await incomplete(source.replace('lab_event(241, 0, hook_delta, guard);','lab_event(241, 0, hook_delta + 1, guard);'));
        await incomplete(source.replace('lab_event(232, stage, sample->free_bytes, sample->minimum_bytes);','lab_event(232, stage, sample->free_bytes, stage == 13 ? sample->free_bytes : sample->minimum_bytes);'));
        await incomplete(source.replace('lab_event(239, attempts, record->first, record->last);','lab_event(239, attempts, record->first + 1, record->last);'));
        await incomplete(source.replace('lab_event(243, phase, largest, total);','lab_event(243, phase, total + 1, total);'));
        await incomplete(source.replace('lab_event(243, phase, largest, total);','lab_event(243, phase, phase == 1 ? largest : 16, total);'));
        await widths();
        await open(lessons[2]);
        const fragments=[];for(const pattern of [0,1])for(const request of [3,2,1,4,5,6,7,8])fragments.push(await check({FREE_PATTERN:pattern,REQUEST_SLOTS:request},fragmentOracle(pattern,request)));
        assert.notEqual(fragments[0].elfHash,fragments[8].elfHash);
        await incomplete(editDefines(source,{REQUEST_SLOTS:9}),{assertion:true});
        await incomplete(source.replace('lab_event(248, phase, i, slots[i]);','if (phase != 1 || i != 0) lab_event(248, phase, i, slots[i]);'));
        await incomplete(source.replace('lab_event(250, REQUEST_SLOTS, success, start);','lab_event(250, REQUEST_SLOTS, 1, start);'));
        await widths();
        await open(lessons[3]);
        const stacks=await variants([[{},512,16],[{LOCAL_WORDS:64},512,64],[{LOCAL_WORDS:32},512,32],[{STACK_WORDS:384},384,16],[{STACK_WORDS:384,LOCAL_WORDS:64},384,64]],memoryStackOracle);
        const after=r=>rows(r,246).at(-1)[3];assert(after(stacks[1])<after(stacks[0]));assert(after(stacks[4])<after(stacks[3]));assert(after(stacks[2])<=after(stacks[0])&&after(stacks[2])>=after(stacks[1]));
        await incomplete(editDefines(source,{STACK_WORDS:383}),{assertion:true});
        await incomplete(source.replace('lab_event(246, phase, *sampled_tick, words);','lab_event(246, phase, *sampled_tick, phase == 2 ? STACK_WORDS : words);'));
        await incomplete(source.replace('lab_event(246, phase, *sampled_tick, words);','lab_event(246, phase, *sampled_tick, STACK_WORDS);').replace('lab_event(100, before, after, horizon);','lab_event(100, STACK_WORDS, STACK_WORDS, horizon);'));
        await incomplete(source.replace('lab_event(61, (unsigned)worker_handle, *sampled_tick, (unsigned)state);','lab_event(61, (unsigned)worker_handle, *sampled_tick, eRunning);'));
        await incomplete(source.replace('lab_event(245, 1, xTaskGetTickCount(), checksum);','lab_event(245, 1, xTaskGetTickCount(), checksum + 1);'));
        // Actual code change independent of prescribed knobs.
        const original=await check({LOCAL_WORDS:64},memoryStackOracle(512,64));
        const edited=await check({LOCAL_WORDS:64},r=>{line(r,'Independent memory work probe');memoryStackOracle(512,64)({...r,stdout:r.stdout.replace('Independent memory work probe\n','')});},s=>s.replace('lab_trace_seal(horizon);','lab_trace_seal(horizon); puts("Independent memory work probe");'));assert.notEqual(original.elfHash,edited.elfHash);
        await set(source+'\n#error ch15_intentional_compile_failure\n');await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const syntax=await page.evaluate(()=>window.output);assert.equal(typeof syntax.error,'string');assert(syntax.diagnostics.some(d=>d.includes('ch15_intentional_compile_failure')));await assertConsoleCleared(page);
        // Hold the actual newly compiled memory heap object, not a fake
        // success/failure response; Stop must never leak an old result.
        await set(source);const pattern='**/assets/'+conf.objects.find(n=>n.endsWith('/heap_4.o'));let release,reached;const held=new Promise(resolve=>release=resolve),seen=new Promise(resolve=>reached=resolve);
        await page.route(pattern,async route=>{reached();await held;try{await route.continue();}catch{}});
        try{await page.click('#run');let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Actual pinned memory heap object request not observed')),15000);})]);}finally{clearTimeout(timer);}await page.click('#stop');assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}finally{release();await page.unroute(pattern);}
        await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);
        await page.route(pattern,async route=>{const response=await route.fetch(),b=await response.body();b[b.length-1]^=1;await route.fulfill({response,body:b});});
        try{const corrupted=await run();assert.match(corrupted.error,/integrity/i);assert(!corrupted.events);await assertConsoleCleared(page);}finally{await page.unroute(pattern);}
        const recovered=await check({LOCAL_WORDS:64},memoryStackOracle(512,64));
        await editorTools(page);const zip=readZip(await download('#download-bundle'));assert.equal(zip.get('main.c'),await editor.inputValue());assert.equal(zip.get('FreeRTOSConfig.h'),sources[conf.configPath]);const selected=JSON.parse(zip.get('selected-profile.json'));assert.equal(selected.profileId,MEMORY);assert.equal(selected.configSha256,conf.configSha256);
        const trace=JSON.parse((await download('button:has-text("Export recorded trace (JSON)")')).toString('utf8'));assert.equal(trace.submittedSource,await editor.inputValue());assert.equal(trace.submittedSourceSha256,recovered.sourceHash);assert.equal(trace.profileConfigSHA256,recovered.configHash);assert.equal(trace.profileId,MEMORY);assert.deepEqual(trace.result,recovered);
        for(const [scenario,p,src] of [[sc(lessons[0]),ACTUAL,sources['/'+sc(lessons[0])+'.c']],[sc(lessons[0]),'freertos-timers-daemon-3-100hz',sources['/'+sc(lessons[0])+'.c']],['ch1-first-run',MEMORY,sources['/ch1-first-run.c']]]){const bad=await direct(scenario,p,src);assert.match(bad.error,/Scenario\/profile mismatch/i);assert(!bad.events);}
        await widths();await setTheme(page,'dark');await widths();
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
        console.log('PASS Chapter 15 genuine static/dynamic allocation, bounded NULL/guard and restored owned heap, all 16 conceptual model slot cases and safe actual watermark; fixed profile identity, failure gates and exports');
    }finally{await page.close();}
}
