import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,assertPicoKit} from './console.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const rows = (r,kind) => r.events.filter(e=>e[0]===kind);
const hex = address => '0x'+(address>>>0).toString(16).padStart(8,'0');
const MODEL='concept-model', ACTUAL='freertos-browser';
const chapter2=['polling-superloop','nonblocking-state-machine','cooperative-dispatch','waiting-with-tasks'];
const chapter3=['task-entry-and-parameters','task-state-and-idle','suspend-resume-delete','busy-wait-or-block'];
const editDefines = (source, edits) => Object.entries(edits).reduce((code,[name,value])=>{
    const pattern=new RegExp('^#define '+name+' [0-9]+$','gm');
    assert.equal([...code.matchAll(pattern)].length,1,'One precise edit target '+name);
    return code.replace(pattern,'#define '+name+' '+value);
},source);

export async function runCh23Tests(browser,base) {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:800},acceptDownloads:true});
    const errors=[],external=[],outside=[];
    page.on('pageerror',error=>errors.push(String(error)));
    page.on('request',request=>{
        const url=new URL(request.url());
        if(['blob:','data:'].includes(url.protocol))return;
        if(url.origin!==base.origin)external.push(url.href);
        else if(!url.pathname.startsWith(base.pathname)&&url.pathname!=='/favicon.ico')outside.push(url.href);
    });
    const local=path=>new URL(path,base).href;
    const editor=page.locator('#code'), selector=page.locator('#scenario'), status=page.locator('#status');
    const scenario=(chapter,id)=>'ch'+chapter+'-'+id;
    const manifestResponse=await page.request.get(local('assets/manifest.json'));
    assert(manifestResponse.ok());
    const manifestBytes=await manifestResponse.body(), manifest=JSON.parse(manifestBytes);
    const sourcesResponse=await page.request.get(local('assets/sources.json'));
    assert(sourcesResponse.ok());
    const sourcesBytes=await sourcesResponse.body(), sources=JSON.parse(sourcesBytes);
    assert.equal(sha(sourcesBytes),manifest.assets['sources.json'].sha256);
    assert.equal(manifest.version,2);
    assert.deepEqual(manifest.profiles[MODEL].objects,['model_start.o','model_support.o','console.o']);
    assert.deepEqual(manifest.profiles[ACTUAL].objects,['start.o','support.o','tasks.o','queue.o','event_groups.o','list.o','heap_4.o','port.o','portASM.o','console.o']);

    const baseline=(chapter,id)=>{
        const source=sources['/'+scenario(chapter,id)+'.c'];
        assert.equal(typeof source,'string','Canonical program exists');
        return source;
    };
    async function ready() {
        await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
        assert.equal(await page.evaluate(()=>crossOriginIsolated),false);
    }
    async function open(chapter,id,mode) {
        const route=local('chapters/'+String(chapter).padStart(2,'0')+'/'+id+'/');
        await page.goto(route);
        await ready();
        assert.equal(page.url(),route);
        assert.equal(await selector.inputValue(),scenario(chapter,id));
        assert.equal(manifest.scenarios[scenario(chapter,id)],mode);
        await modeSetup(mode);
    }
    async function modeSetup(mode) {
        const label=await page.locator('#mode-label').innerText();
        const modeDetails=page.locator('#execution-mode');
        if(await modeDetails.evaluate(e=>e.tagName==='DETAILS'&&!e.open)) await modeDetails.locator(':scope > summary').click();
        assert(await page.locator('#mode-description').isVisible(),'Execution-mode explanation is reachable');
        const description=await page.locator('#mode-description').innerText();
        await editorTools(page);
        const setupSummary=page.locator('#setup-heading');
        assert(await setupSummary.isVisible(),'Fixed setup is reachable in editor tools');
        const setupDetails=setupSummary.locator('xpath=..');
        if(!await setupDetails.evaluate(e=>e.open)) await setupSummary.click();
        assert(await page.locator('#config-files').isVisible(),'Selected fixed setup is visible');
        const setup=await page.locator('#config-files').textContent();
        if(mode===MODEL) {
            assert.match(label,/Concept model/i);
            assert.match(description,/logical (model )?slots/i);
            assert.match(description,/not (the )?(actual )?FreeRTOS|not a FreeRTOS|no FreeRTOS/i);
            assert.match(await page.locator('#setup-heading').innerText(),/Model setup/i);
            assert.match(setup,/lab_model\.h/);
            assert(!setup.includes('FreeRTOSConfig.h'),'Model setup must not show kernel config');
        } else {
            assert.match(label,/FreeRTOS \(browser\)/i);
            assert.match(description,/emulat/i);
            assert.match(await page.locator('#setup-heading').innerText(),/Target setup/i);
            assert.match(setup,/FreeRTOSConfig\.h/);
            for(const name of ['INCLUDE_eTaskGetState','INCLUDE_vTaskDelete','INCLUDE_xTaskGetIdleTaskHandle'])
                assert.match(setup,new RegExp(name+'\\s+1'));
        }
    }
    async function set(source) {
        await editor.fill(source);
        assert.equal(await page.evaluate(()=>window.output),null,'Edit invalidates result');
        await assertConsoleCleared(page);
    }
    async function reset(source) {
        await editorTools(page);
        await page.click('#reset');
        assert.equal(await editor.inputValue(),source);
        assert.equal(await page.evaluate(()=>window.output),null);
    }
    async function run() {
        await page.click('#run');
        await page.waitForFunction(()=>window.output!==null,{}, {timeout:35000});
        const result=await page.evaluate(()=>window.output);
        assert.equal(result.protocol,1);
        assert(Number.isSafeInteger(result.sequence));
        await assertConsole(page,result);
        await showTrace(page);
        return result;
    }
    function identity(result,source,sc,mode) {
        const profile=manifest.profiles[mode];
        const expected={protocol:1,scenario:sc,mode,profileId:mode,sourceHash:sha(source),
            manifestHash:sha(manifestBytes),configHash:sha(sources[profile.configPath])};
        assert.deepEqual(result.identity,expected);
        assert.equal(result.profileId,mode);
        assert.equal(result.sourceHash,expected.sourceHash);
        assert.equal(result.configHash,expected.configHash);
        assert.equal(result.buildHash,sha(JSON.stringify(expected)));
        assert.equal(result.mode,profile.mode);
        assert.equal(result.modeToken,mode);
        assert.equal(result.timeDomain,profile.timeDomain);
        assert.equal(result.kernelLinked,mode===ACTUAL);
        assert.equal(result.kernelRevision,mode===ACTUAL?'0adc196d4bd52a2d91102b525b0aafc1e14a2386':null);
        assert.deepEqual(result.linkedObjects,profile.objects);
        assert.match(result.elfHash,/^[a-f0-9]{64}$/);
        if(mode===MODEL) assert(!result.events.some(e=>[1,41,42].includes(e[0])),'Concept model has no kernel trace');
    }
    function complete(result) {
        assert.equal(result.status,1);
        assert.equal(result.error,0);
        assert.equal(result.truncated,false);
        assert(result.stepCount>0&&result.stepCount<result.stepLimit);
        assert(result.events.length>0&&result.events.length<result.eventLimit);
        assert.equal(result.events.at(-1)[0],100);
    }
    // Actual immutable hook checks. An address identifies a lifetime only
    // between create/delete records; a later create may reuse the address.
    function lifetimes(result) {
        const active=new Map(), generation=new Map(), lifeAt=[];
        for(const [seq,event] of result.events.entries()) {
            const [kind,address,tick,priority]=event;
            if(kind===42) {
                assert(!active.has(address),'Create must not replace a live task');
                assert(address>=0x80000000&&address<0x80100000);
                assert(priority>=0&&priority<5);
                const next=(generation.get(address)||0)+1;
                generation.set(address,next); active.set(address,next);
                lifeAt[seq]=hex(address)+'#'+next;
            } else if([1,41,40,61,62].includes(kind)) {
                assert(active.has(address),'Record '+kind+' requires live task address '+hex(address));
                lifeAt[seq]=hex(address)+'#'+active.get(address);
                if(kind===41) active.delete(address);
            }
        }
        assert(rows(result,42).length>=3,'Actual app and idle creation hooks');
        return lifeAt;
    }
    const mapping=(result,tag)=>{
        const found=rows(result,40).filter(e=>e[2]===tag);
        assert.equal(found.length,1,'One application handle mapping for tag '+tag);
        return found[0][1];
    };
    function idle(result) {
        const address=mapping(result,0);
        assert(rows(result,42).some(e=>e[1]===address&&e[3]===0),'Actual priority-zero Idle create');
        assert(rows(result,1).some(e=>e[1]===address&&e[3]===0),'Actual Idle dispatch');
    }
    function order(result,a,b,message) {
        const i=result.events.findIndex(a),j=result.events.findIndex(b);
        assert(i>=0&&j>i,message);
    }
    async function widths() {
        for(const width of [320,375,390,430,820,1280,1440]) {
            await page.setViewportSize({width,height:800});
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'New lesson page overflow at '+width);
        }
        await page.setViewportSize({width:375,height:800});
    }
    async function replay(previous) {
        const again=await run();
        assert.deepEqual(again.events,previous.events);
        assert.equal(again.buildHash,previous.buildHash);
        assert.equal(again.elfHash,previous.elfHash);
        assert.equal(again.stepCount,previous.stepCount);
    }
    async function compare(result,source,sc,mode,policy,work,button,chunk=1) {
        complete(result); identity(result,source,sc,mode);
        let observed,finished;
        if(policy==='polling') {observed=Math.max(work,button);finished=work;}
        else if(policy==='cooperative'){
            observed=button<work?Math.min(work,Math.ceil(button/chunk)*chunk):button;
            finished=work+(observed<work?1:0);
        }else{observed=button;finished=work;}
        assert.deepEqual(rows(result,50),[[50,1,0,work]]);
        assert.deepEqual(rows(result,51),[[51,1,finished,0]]);
        assert.deepEqual(rows(result,52),[[52,2,button,0]]);
        assert.deepEqual(rows(result,53),[[53,2,observed,0]]);
        assert.deepEqual(result.events.at(-1),[100,1,observed-button,10]);
        assertSealedOutput(result);
        const unit=mode===MODEL?'slot':'tick';
        const expectedOutput=(mode===MODEL?'Concept model (logical slots, not kernel ticks)\n':'')+
            'Conversion completed at '+unit+' '+finished+'\n'+
            'Button pending at '+unit+' '+button+', observed at '+unit+' '+observed+'\n'+
            'Button observation delay: '+(observed-button)+' '+unit+'s\n';
        assert.equal(result.stdout,expectedOutput);
        order(result,e=>e[0]===52,e=>e[0]===53,'Pending event precedes first observation');
        if(policy==='polling'||policy==='state-machine'){
            const first=policy==='polling'?work:0;
            assert.deepEqual(rows(result,54),Array.from({length:10-first},(_,i)=>[54,2,first+i,0]));
            order(result,e=>e[0]===54&&e[2]===observed,e=>e[0]===53,'Observation occurs after poll at same logical slot');
            if(policy==='state-machine')assert.deepEqual(rows(result,55),[[55,1,0,1],[55,1,work,2]]);
        }else if(policy==='cooperative'){
            const dispatch=rows(result,54);
            let free=0,sensorWork=0,statusCount=0;
            for(const [,tag,slot,duration] of dispatch){
                assert(slot>=free&&duration>0,'Sequential model step; never preempt a held dispatcher');
                free=slot+duration;
                if(tag===1){assert(duration<=chunk);sensorWork+=duration;}
                else {assert.equal(tag,2);assert.equal(slot,observed);assert.equal(duration,1);statusCount++;}
            }
            assert.equal(sensorWork,work);
            assert.equal(statusCount,1);
        }else{
            lifetimes(result);
            const sensor=mapping(result,1),status=mapping(result,2);
            assert(rows(result,1).some(e=>e[1]===status&&e[2]>=0&&e[2]<finished&&e[3]===2),'Actual lower-priority status dispatch while sensor delays');
            assert(rows(result,1).some(e=>e[1]===sensor&&e[2]===finished&&e[3]===3),'Actual sensor wake dispatch');
        }
        const summary=page.locator('#comparison-summary');
        for(const [attr,value] of Object.entries({
            'start-time':0,'completion-time':finished,'pending-time':button,'observed-time':observed,
            delay:observed-button,horizon:10,'successful-capture':true,'time-unit':mode===MODEL?'slots':'ticks'
        })) assert.equal(await summary.getAttribute('data-'+attr),String(value),attr);
        assert.equal(await page.locator('#event-timeline').count(),1);
        assert(await page.locator('#trace-table tbody tr').count()>=4);
        if(mode===MODEL){
            const text=await summary.innerText();
            assert.match(text,/slots?/i);
            assert(!/\bkernel tick(s)?\b/i.test(text),'Model quantities use model slots only');
        }
    }
    async function variants(chapter,id,mode,cases,check) {
        await open(chapter,id,mode);
        const original=baseline(chapter,id);
        assert.equal(await editor.inputValue(),original);
        let previous;
        for(const test of cases){
            const source=Object.keys(test.edits).length?editDefines(original,test.edits):original;
            if(source!==await editor.inputValue())await set(source);
            const result=await run();
            await check(result,source,scenario(chapter,id),mode,test);
            if(previous){
                assert.notEqual(result.sourceHash,previous.sourceHash);
                assert.notEqual(result.buildHash,previous.buildHash);
                assert.notEqual(result.elfHash,previous.elfHash,'Meaningful C edit changes linked machine code');
            }
            previous=result;
        }
        await replay(previous);
        await widths();
        await reset(original);
        return original;
    }

    try {
        const compareCases = (policy,cases) => (r,s,sc,m,c)=>compare(r,s,sc,m,policy,c.work,c.button,c.chunk);
        const polling=await variants(2,chapter2[0],MODEL,[
            {edits:{},work:5,button:1},
            {edits:{SENSOR_WAIT_STEPS:7},work:7,button:1},
            {edits:{SENSOR_WAIT_STEPS:3},work:3,button:1},
            {edits:{SENSOR_WAIT_STEPS:6,BUTTON_AT:2},work:6,button:2}
        ],compareCases('polling'));
        await variants(2,chapter2[1],MODEL,[
            {edits:{},work:5,button:1},
            {edits:{SENSOR_WAIT_STEPS:7},work:7,button:1},
            {edits:{SENSOR_WAIT_STEPS:7,BUTTON_AT:2},work:7,button:2},
            {edits:{SENSOR_WAIT_STEPS:6,BUTTON_AT:3},work:6,button:3}
        ],compareCases('state-machine'));
        await variants(2,chapter2[2],MODEL,[
            {edits:{},work:5,button:1,chunk:1},
            {edits:{SENSOR_CHUNK_STEPS:4},work:5,button:1,chunk:4},
            {edits:{SENSOR_CHUNK_STEPS:2},work:5,button:1,chunk:2},
            {edits:{SENSOR_WORK_STEPS:6,SENSOR_CHUNK_STEPS:2,BUTTON_AT:3},work:6,button:3,chunk:2}
        ],compareCases('cooperative'));
        const waitProgram=await variants(2,chapter2[3],ACTUAL,[
            {edits:{},work:5,button:1},
            {edits:{CONVERSION_WAIT_TICKS:7},work:7,button:1},
            {edits:{CONVERSION_WAIT_TICKS:7,BUTTON_AT:2},work:7,button:2},
            {edits:{CONVERSION_WAIT_TICKS:6,BUTTON_AT:3},work:6,button:3}
        ],compareCases('actual'));
        console.log('PASS Chapter 2 genuine C model/actual modes, all named edits/exercises and independent unseen timing variants');

        // Model-only export is a complete source/setup bundle, with no
        // kernel configuration/headers/objects styled as its execution inputs.
        await open(2,chapter2[0],MODEL);
        const modelEdit=editDefines(polling,{SENSOR_WAIT_STEPS:6,BUTTON_AT:2});
        await set(modelEdit); const modelResult=await run();
        await compare(modelResult,modelEdit,scenario(2,chapter2[0]),MODEL,'polling',6,2);
        const [modelTrace]=await Promise.all([
            page.waitForEvent('download'), page.getByRole('button',{name:/export recorded trace/i}).click()
        ]);
        const trace=JSON.parse(await readFile(await modelTrace.path(),'utf8'));
        assert.equal(trace.mode,'Concept model');
        assert.equal(trace.modeToken,MODEL);
        assert.equal(trace.timeDomain,manifest.profiles[MODEL].timeDomain);
        assert.equal(trace.kernel,null);
        assert.equal(trace.submittedSource,modelEdit);
        assert.equal(trace.submittedSourceSha256,sha(modelEdit));
        assert.deepEqual(trace.result.events,modelResult.events);
        assert.equal(trace.result.stdout,modelResult.stdout);
        assert.equal(trace.result.buildHash,modelResult.buildHash);
        assert.deepEqual(Object.keys(trace.fixedSetup).sort(),manifest.profiles[MODEL].setupPaths.slice().sort());
        for(const path of manifest.profiles[MODEL].setupPaths)assert.equal(trace.fixedSetup[path],sources[path]);
        await editorTools(page);
        const [modelArchive]=await Promise.all([page.waitForEvent('download'),page.click('#download-bundle')]);
        const zip=readZip(await readFile(await modelArchive.path()));
        assert.equal(zip.get('main.c'),modelEdit);
        for(const path of manifest.profiles[MODEL].setupPaths)assert.equal(zip.get(path.slice(1)),sources[path]);
        assert(![...zip.keys()].some(path=>path==='FreeRTOSConfig.h'||path.startsWith('kernel112/')),'Model archive excludes kernel inputs');
        assert.deepEqual(JSON.parse(zip.get('runtime-manifest.json')),manifest);
        assert.match(zip.get('README.txt'),/Concept model/i);
        await assertPicoKit(page,base,readZip,modelEdit,'model');
        await reset(polling);

        // Model failure and malformed traces are actual runs, never fixtures
        // substituted for live output. Their logical data remain partial.
        await set(editDefines(polling,{SENSOR_WAIT_STEPS:0}));
        let failed=await run();
        assert.equal(failed.status,2);assert.equal(failed.error,99);
        assert.equal(rows(failed,100).length,0);
        await set('#include "FreeRTOS.h"\nint main(void){return 0;}');
        failed=await run();assert.equal(typeof failed.error,'string');assert(!failed.events);
        assert(failed.diagnostics.some(d=>d.includes('FreeRTOS.h')));
        await set(polling+'\n#error model_syntax_test\n');
        failed=await run();assert.equal(typeof failed.error,'string');assert(!failed.events);
        assert(failed.diagnostics.some(d=>d.includes('model_syntax_test')));
        await set(polling.replace('lab_event(53, 2, slot, 0);','lab_event(53, 2, slot, 0); lab_event(53, 2, slot, 0);'));
        const malformed=await run();complete(malformed);
        assert.equal(rows(malformed,53).length,2);
        assert.equal(await page.locator('#comparison-summary').getAttribute('data-successful-capture'),'false','Duplicate observation must not be a successful comparison');
        await set(polling.replace('lab_event(52, 2, slot, 0);','lab_event(52, 2, slot, 0); for (;;) {}'));
        const partial=await run();
        assert.equal(partial.status,0);assert.equal(partial.stepCount,partial.stepLimit);
        identity(partial,await editor.inputValue(),scenario(2,chapter2[0]),MODEL);
        assert.deepEqual(rows(partial,52),[[52,2,1,0]]);
        assert.equal(rows(partial,53).length,0);
        assert.equal(await page.locator('#comparison-summary').getAttribute('data-successful-capture'),'false');
        assert(!await page.locator('#comparison-summary').getAttribute('data-delay'),'No delay for unobserved button');
        await set('#include "lab_model.h"\nint main(void){for(;;) lab_event(54,2,0,0); }');
        const capped=await run();
        assert.equal(capped.status,2);assert.equal(capped.error,3);
        assert.equal(capped.events.length,capped.eventLimit);assert(capped.truncated);
        assert.equal(capped.kernelLinked,false);
        await set('#include "lab_model.h"\nint main(void){lab_event(42,1,0,1);return 0;}');
        const reserved=await run();assert.equal(reserved.status,2);assert.equal(reserved.error,99);assert.equal(rows(reserved,42).length,0);
        await reset(polling);
        console.log('PASS model source/config ZIP & trace provenance, invalid source/guard, malformed/partial/capped trace and no kernel hook spoof via helper');

        async function parameters(r,source,sc,mode,c){
            complete(r);identity(r,source,sc,mode);lifetimes(r);idle(r);
            const expectedA=Array.from({length:3},(_,i)=>[60,1,i*(c.aPeriod||2),(c.aInitial??10)+i*(c.aIncrement??2)]);
            const expectedB=Array.from({length:3},(_,i)=>[60,2,i*(c.bPeriod||3),(c.bInitial??100)+i*(c.bIncrement??5)]);
            assert.deepEqual(rows(r,60).filter(e=>e[1]===1),expectedA);
            assert.deepEqual(rows(r,60).filter(e=>e[1]===2),expectedB);
            assert.deepEqual(r.events.at(-1),[100,6,0,10]);
            assertSealedOutput(r);
            assert.equal(r.stdout,[...expectedA,...expectedB].map(e=>'Task '+(e[1]===1?'A':'B')+': tick '+e[2]+', value '+e[3]).join('\n')+'\n');
            const a=mapping(r,1),b=mapping(r,2);
            assert.notEqual(a,b);
            assert(rows(r,1).some(e=>e[1]===a&&e[3]===3));
            assert(rows(r,1).some(e=>e[1]===b&&e[3]===2));
            assert.deepEqual(await page.locator('#accumulator-table tbody tr').evaluateAll(trs=>trs.map(tr=>[
                Number(tr.dataset.taskTag),Number(tr.dataset.tick),Number(tr.dataset.value)
            ])),rows(r,60).map(e=>e.slice(1)));
        }
        const paramProgram=await variants(3,chapter3[0],ACTUAL,[
            {edits:{}},
            {edits:{B_INITIAL:40},bInitial:40},
            {edits:{B_INCREMENT:7},bIncrement:7},
            {edits:{B_PERIOD_TICKS:4},bPeriod:4},
            {edits:{A_INITIAL:23,B_INITIAL:17,B_INCREMENT:9,B_PERIOD_TICKS:2},aInitial:23,bInitial:17,bIncrement:9,bPeriod:2}
        ],parameters);

        async function stateTable(r,life) {
            const samples=r.events.map((e,i)=>({e,i})).filter(({e})=>e[0]===61);
            const names=['Running','Ready','Blocked','Suspended','Deleted','Invalid'];
            const actual=await page.locator('#state-table tbody tr').evaluateAll(trs=>trs.map(tr=>({
                address:Number(tr.dataset.taskAddress),lifetime:tr.dataset.lifetime,tick:Number(tr.dataset.tick),
                state:Number(tr.dataset.stateCode),name:tr.dataset.state
            })));
            const expected=samples.map(({e,i})=>({address:e[1],lifetime:life[i],tick:e[2],state:e[3],name:names[e[3]]||'Unknown'}));
            assert.deepEqual(actual,expected,'Sampled eTaskGetState table derives only returned records and real create lifetimes');
            for(const tr of await page.locator('#state-table tbody tr').all())
                assert.match(await tr.innerText(),/Running|Ready|Blocked|Suspended|Deleted|Invalid|Unknown/);
        }
        async function taskStates(r,source,sc,mode,c) {
            complete(r);identity(r,source,sc,mode);
            const life=lifetimes(r);idle(r);
            const observer=mapping(r,3), worker=mapping(r,4),delay=c.delay||4;
            assert.deepEqual(rows(r,61),[
                [61,observer,0,0],[61,worker,0,1],[61,worker,1,2],
                [61,worker,4,delay===4?1:2],[61,worker,6,delay===6?1:2]
            ]);
            assert.deepEqual(rows(r,63),[[63,4,0,1],[63,4,delay,2]]);
            assert.deepEqual(r.events.at(-1),[100,5,0,8]);
            assertSealedOutput(r);
            const states=['Running','Ready','Blocked','Suspended','Deleted','Invalid'];
            assert.equal(r.stdout,rows(r,61).map(e=>(e[1]===observer?'Observer':'Worker')+' at tick '+e[2]+': '+states[e[3]]).join('\n')+
                '\nWorker entered delay at tick 0, continued at tick '+delay+'\n');
            order(r,e=>e[0]===61&&e[1]===worker&&e[2]===0,e=>e[0]===1&&e[1]===worker,'Ready sample precedes first worker dispatch');
            if(delay===4||delay===6)order(r,e=>e[0]===61&&e[1]===worker&&e[2]===delay&&e[3]===1,
                e=>e[0]===1&&e[1]===worker&&e[2]===delay,'Ready sample before same-tick worker dispatch');
            await stateTable(r,life);
        }
        const statesProgram=await variants(3,chapter3[1],ACTUAL,[
            {edits:{},delay:4},{edits:{WORKER_DELAY_TICKS:6},delay:6},
            {edits:{WORKER_DELAY_TICKS:5},delay:5},{edits:{WORKER_DELAY_TICKS:2},delay:2}
        ],taskStates);

        async function lifecycle(r,source,sc,mode,c) {
            complete(r);identity(r,source,sc,mode);
            const life=lifetimes(r);idle(r);
            const worker=mapping(r,4),resume=c.resume||5;
            assert.deepEqual(rows(r,61),[[61,worker,1,2],[61,worker,1,3],[61,worker,3,3],
                [61,worker,resume,3],[61,worker,resume,1]]);
            assert.deepEqual(rows(r,62),[[62,worker,1,1],[62,worker,resume,2],[62,worker,resume,3]]);
            assert.deepEqual(rows(r,63),[[63,4,0,1],[63,4,resume,2]]);
            assert.deepEqual(rows(r,41),[[41,worker,resume,2]]);
            assert.deepEqual(r.events.at(-1),[100,5,0,9]);
            assertSealedOutput(r);
            const states=['Running','Ready','Blocked','Suspended','Deleted','Invalid'];
            assert.equal(r.stdout,rows(r,61).map(e=>'Worker at tick '+e[2]+': '+states[e[3]]).join('\n')+
                '\nWorker entered delay at tick 0, continued at tick '+resume+'\nWorker requested self-delete at tick '+resume+'\n');
            order(r,e=>e[0]===61&&e[1]===worker&&e[2]===resume&&e[3]===1,
                e=>e[0]===1&&e[1]===worker&&e[2]===resume,'Resume ready sample before lower task executes');
            order(r,e=>e[0]===62&&e[1]===worker&&e[3]===3,e=>e[0]===41&&e[1]===worker,'Self-delete request before immutable kernel delete');
            const removed=r.events.findIndex(e=>e[0]===41&&e[1]===worker);
            assert(!r.events.slice(removed+1).some(e=>[1,61].includes(e[0])&&e[1]===worker),'No post-delete dispatch or state query in capture');
            assert(!rows(r,1).some(e=>e[1]===worker&&e[2]>0&&e[2]<resume),'No worker dispatch while suspended');
            await stateTable(r,life);
            const actionNames={1:'suspend-request',2:'resume-request',3:'self-delete-request'};
            const expected=r.events.map((e,i)=>({e,i})).filter(({e})=>[41,42,62].includes(e[0]))
                .map(({e,i})=>({kind:e[0],address:e[1],lifetime:life[i],tick:e[2],
                    action:e[0]===42?'create':e[0]===41?'delete':actionNames[e[3]]}));
            assert.deepEqual(await page.locator('#lifecycle-actions tbody tr').evaluateAll(trs=>trs.map(tr=>({
                kind:Number(tr.dataset.kind),address:Number(tr.dataset.taskAddress),lifetime:tr.dataset.lifetime,
                tick:Number(tr.dataset.tick),action:tr.dataset.action
            }))),expected);
        }
        await variants(3,chapter3[2],ACTUAL,[
            {edits:{},resume:5},{edits:{RESUME_TICK:7},resume:7},{edits:{RESUME_TICK:6},resume:6},{edits:{RESUME_TICK:4},resume:4}
        ],lifecycle);

        async function waiting(r,source,sc,mode,c) {
            complete(r);identity(r,source,sc,mode);lifetimes(r);idle(r);
            const wait=c.wait||3,busy=c.busy||0,statusAddress=mapping(r,2),sensorAddress=mapping(r,1);
            const firstStatus=busy?wait:0;
            assert.deepEqual(rows(r,50),[[50,1,0,wait]]);
            assert.deepEqual(rows(r,51),[[51,1,wait,0]]);
            assert.deepEqual(rows(r,21),Array.from({length:10-firstStatus},(_,i)=>[21,i+1,firstStatus+i,(i+1)%2]));
            assert.deepEqual(r.events.at(-1),[100,1,0,10]);
            assertSealedOutput(r);
            assert.equal(r.stdout,'Wait started at tick 0, completed at tick '+wait+'\n'+
                rows(r,21).map(e=>'Status update at tick '+e[2]).join('\n')+'\nStatus updates before completion: '+(busy?0:wait)+'\n');
            const start=r.events.findIndex(e=>e[0]===50),finish=r.events.findIndex(e=>e[0]===51);
            const lowerDispatch=r.events.slice(start+1,finish).some(e=>e[0]===1&&e[1]===statusAddress);
            assert.equal(lowerDispatch,!busy,'Higher priority busy wait versus Blocked actual dispatch');
            assert(rows(r,1).some(e=>e[1]===sensorAddress&&e[2]===0));
            const summary=page.locator('#comparison-summary');
            for(const [attr,value] of Object.entries({
                'start-time':0,'completion-time':wait,horizon:10,'successful-capture':true,
                'wait-ticks':wait,'status-ticks':Array.from({length:10-firstStatus},(_,i)=>firstStatus+i).join(','),
                'status-before-completion':busy?0:wait
            })) assert.equal(await summary.getAttribute('data-'+attr),String(value),attr);
        }
        await variants(3,chapter3[3],ACTUAL,[
            {edits:{},wait:3,busy:0},
            {edits:{USE_BUSY_WAIT:1},wait:3,busy:1},
            {edits:{USE_BUSY_WAIT:1,WAIT_TICKS:5},wait:5,busy:1},
            {edits:{WAIT_TICKS:4},wait:4,busy:0},
            {edits:{WAIT_TICKS:4,USE_BUSY_WAIT:1},wait:4,busy:1},
            {edits:{WAIT_TICKS:2,USE_BUSY_WAIT:1},wait:2,busy:1}
        ],waiting);
        console.log('PASS Chapter 3 actual parameters/locals, sampled states/Idle, delete hook lifetimes and busy-vs-blocked invariant; all named and unseen edits/replay');

        // Deliberately reuse a task allocation before scheduler start. This
        // test changes a real program and inspects actual hook generations;
        // it never queries the discarded handle after deletion.
        await open(3,chapter3[1],ACTUAL);
        const createLine='configASSERT(xTaskCreate(worker, "Worker", 256, NULL, 2, &worker_handle) == pdPASS);';
        assert(statesProgram.includes(createLine));
        const reused=statesProgram.replace(createLine,
            'TaskHandle_t discarded; configASSERT(xTaskCreate(worker, "Discarded", 256, NULL, 2, &discarded) == pdPASS); vTaskDelete(discarded); discarded = NULL; '+createLine);
        await set(reused);
        const reuse=await run();complete(reuse);identity(reuse,reused,scenario(3,chapter3[1]),ACTUAL);
        const reuseLife=lifetimes(reuse);
        const removed=rows(reuse,41)[0][1], later=mapping(reuse,4);
        assert.equal(removed,later,'Fixed heap_4 profile reuses discarded allocation in this bounded case');
        const generations=rows(reuse,42).filter(e=>e[1]===later);
        assert.equal(generations.length,2);
        assert(reuse.events.map((e,i)=>[e,reuseLife[i]]).some(([e,life])=>e[0]===61&&e[1]===later&&life===hex(later)+'#2'));
        await stateTable(reuse,reuseLife);
        await reset(statesProgram);
        console.log('PASS actual address reuse distinguished by immutable create/delete sequence and sampled state lifetime');

        // Playground mode changes invalidate output and keep isolated drafts.
        await page.goto(local('playground/'));await ready();
        const options=await selector.locator('option').evaluateAll(options=>options.map(option=>option.value));
        for(const id of chapter2)assert(options.includes(scenario(2,id)));
        for(const id of chapter3)assert(options.includes(scenario(3,id)));
        await selector.selectOption(scenario(2,chapter2[0]));await modeSetup(MODEL);
        assert.equal(await editor.inputValue(),polling);
        await set(modelEdit);
        const playgroundModel=await run();
        await compare(playgroundModel,modelEdit,scenario(2,chapter2[0]),MODEL,'polling',6,2);
        await selector.selectOption(scenario(2,chapter2[3]));await modeSetup(ACTUAL);
        assert.equal(await page.evaluate(()=>window.output),null);
        assert.equal(await editor.inputValue(),waitProgram);
        const actualEdit=editDefines(waitProgram,{CONVERSION_WAIT_TICKS:6,BUTTON_AT:3});
        await set(actualEdit);
        const playgroundActual=await run();
        await compare(playgroundActual,actualEdit,scenario(2,chapter2[3]),ACTUAL,'actual',6,3);
        await selector.selectOption(scenario(2,chapter2[0]));await modeSetup(MODEL);
        assert.equal(await page.evaluate(()=>window.output),null);
        assert.equal(await editor.inputValue(),modelEdit);
        await page.reload();await ready();
        await selector.selectOption(scenario(2,chapter2[0]));
        assert.equal(await editor.inputValue(),modelEdit);
        await selector.selectOption(scenario(2,chapter2[3]));
        assert.equal(await editor.inputValue(),actualEdit);
        await open(2,chapter2[0],MODEL);
        assert.equal(await editor.inputValue(),polling,'Playground model draft does not replace lesson');
        await open(3,chapter3[0],ACTUAL);
        assert.equal(await editor.inputValue(),paramProgram,'Actual lesson remains independent');

        // Direct protocol tests on the exact public Worker, not fake UI rows.
        async function direct(sc,mode,source) {
            return page.evaluate(({url,sc,mode,source,mhash})=>new Promise((resolve,reject)=>{
                const worker=new Worker(url,{type:'module'});
                const timer=setTimeout(()=>{worker.terminate();reject(Error('Worker qualification timeout'));},30000);
                worker.onmessage=({data})=>{
                    if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}
                };
                worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};
                worker.postMessage({protocol:1,runId:712,scenario:sc,mode,source,expectedManifestHash:mhash});
            }),{url:local('worker.js?v='+sha(manifestBytes)),sc,mode,source,mhash:sha(manifestBytes)});
        }
        const mismatch=await direct(scenario(2,chapter2[0]),ACTUAL,polling);
        assert.match(mismatch.error,/Scenario\/mode mismatch/i);assert(!mismatch.events);
        const noModel=await direct(scenario(2,chapter2[3]),MODEL,waitProgram);
        assert.match(noModel.error,/Scenario\/mode mismatch/i);assert(!noModel.events);
        const guard=await direct(scenario(3,chapter3[2]),ACTUAL,
            '#include "FreeRTOS.h"\nextern void lab_event(unsigned,unsigned,unsigned,unsigned);\nvoid vApplicationTickHook(void){}\nint main(void){lab_event(41,1,0,1);return 0;}');
        assert.equal(guard.status,2);assert.equal(guard.error,99);assert.equal(rows(guard,41).length,0);
        assert.equal(guard.kernelLinked,true);
        console.log('PASS independent playground model and actual drafts/mode setup; worker rejects mismatched mode and reserved actual hook helper');
        assert.deepEqual(external,[],'No external compiler/CDN traffic');
        assert.deepEqual(outside,[],'All course assets under project subpath');
        assert.deepEqual(errors,[]);
    } finally {
        await page.close();
    }
}
