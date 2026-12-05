/* Full learner journey on a saved immutable graph, with network denied by
 * caller. No APIRequestContext, Node fetch, simulated compiler or success
 * interception occurs here: all runtime assets pass through the real SW. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {runPico2FirmwareTests} from './pico2-firmware.mjs';
import {OFFLINE_ORACLES} from './offline-oracles.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,editorTools,openDisclosure,showTrace} from './console.mjs';
import {readZip} from './course.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex');
const ACTUAL='freertos-browser',MODEL='concept-model';
function defineEdit(src,name,from,to){const literal='#define '+name+' '+from;assert.equal(src.split(literal).length,2);return src.replace(literal,'#define '+name+' '+to);}
async function download(page,selector){const [file]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await file.failure(),null);return readFile(await file.path());}
async function ready(page){await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready',{},{timeout:35000});}
async function navigate(page,base,release,path){const result=await page.goto(new URL(path,base).href,{waitUntil:'domcontentloaded'});assert(result?.ok()&&result.fromServiceWorker(),'Saved canonical navigation '+path);assert.equal(await page.locator('meta[name="lab-release"]').getAttribute('content'),release.id);await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));return result;}
async function cachedBytes(page,base,release,path){const file=release.files.find(x=>x.path===path);assert(file,'Release must contain '+path);const url=new URL('releases/'+release.id+'/'+path,base).href;
    const bytes=Buffer.from(await page.evaluate(async url=>{const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw Error('Saved asset missing: '+url);return Array.from(new Uint8Array(await response.arrayBuffer()));},url));assert.equal(bytes.length,file.bytes);assert.equal(sha(bytes),file.sha256);return bytes;
}
function checkIdentity(result,source,scenario,profile,manifest,manifestHash){const p=manifest.profiles[profile],mode=manifest.scenarios[scenario];const identity={protocol:1,scenario,mode,profileId:profile,sourceHash:sha(source),manifestHash,configHash:p.configSha256};assert.deepEqual(result.identity,identity);assert.equal(result.sourceHash,identity.sourceHash);assert.equal(result.configHash,identity.configHash);assert.equal(result.buildHash,sha(JSON.stringify(identity)));assert.match(result.elfHash,/^[a-f0-9]{64}$/);assert.equal(result.profileId,profile);assert.equal(result.modeToken,mode);assert.equal(result.kernelLinked,mode===ACTUAL);assert.equal(result.kernelRevision,mode===ACTUAL?manifest.kernelRevision:null);assert.deepEqual(result.linkedObjects,p.objects);if(mode===MODEL)assert(!result.events.some(e=>[1,41,42].includes(e[0])));}
async function run(page,source,scenario,profile,manifest,mhash,{complete=true}={}){assert.equal(await page.locator('#code').inputValue(),source);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);checkIdentity(r,source,scenario,profile,manifest,mhash);
    if(complete){assert.equal(r.status,1,JSON.stringify(r));assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assertSealedOutput(r);assert(!/incomplete|error|fail/i.test(await page.locator('#status').innerText()));}
    return r;
}
async function editedExports(page,source,scenario,profile,result,manifest,manifestBytes,sources){
    await editorTools(page);const zip=readZip(await download(page,'#download-bundle'));assert.equal(zip.get('main.c'),source);assert.equal(zip.get('runtime-manifest.json'),manifestBytes.toString('utf8'));
    const conf=manifest.profiles[profile],selected=JSON.parse(zip.get('selected-profile.json'));assert.equal(selected.scenario,scenario);assert.equal(selected.profileId,profile);assert.equal(selected.configSha256,conf.configSha256);
    for(const path of conf.setupPaths)assert.equal(zip.get(path.slice(1)),sources[path]);assert.equal(sha(zip.get(conf.configPath.slice(1))),conf.configSha256);if(result.kernelLinked)assert.equal(zip.get('FreeRTOSConfig.h'),sources[conf.configPath]);
    await showTrace(page);const trace=JSON.parse((await download(page,'button:has-text("Export recorded trace (JSON)")')).toString('utf8'));
    assert.equal(trace.scenario,scenario);assert.equal(trace.submittedSource,source);assert.equal(trace.submittedSourceSha256,sha(source));assert.equal(trace.profileId,profile);assert.equal(trace.profileConfigSHA256,conf.configSha256);assert.deepEqual(trace.result,result);assert.deepEqual(trace.fixedSetup,Object.fromEntries(conf.setupPaths.map(path=>[path,sources[path]])));
}

export async function runOfflineCourseMatrix(browser,context,base,release,inventory,evidenceDir){
    assert.equal(await (await context.pages()[0]).evaluate(()=>navigator.onLine),false,'Browser network denied before exhaustive matrix');
    const metadataPage=await context.newPage();let manifestBytes,manifest,sources;
    try{await navigate(metadataPage,base,release,'');const cachedInventory=JSON.parse(await cachedBytes(metadataPage,base,release,'course-inventory.json'));assert.deepEqual(cachedInventory,inventory,'Actual saved inventory exactly matches published release');manifestBytes=await cachedBytes(metadataPage,base,release,'assets/manifest.json');manifest=JSON.parse(manifestBytes);const sourceBytes=await cachedBytes(metadataPage,base,release,'assets/sources.json');assert.equal(sha(sourceBytes),manifest.assets['sources.json'].sha256);sources=JSON.parse(sourceBytes);}finally{await metadataPage.close();}
    const mhash=sha(manifestBytes);const matrix=JSON.parse(await readFile('tests/firmware/lesson-matrix.json','utf8'));
    const published=inventory.chapters.flatMap(c=>c.lessons.map(l=>({...l,chapter:c.chapter})));
    const sorted=x=>x.slice().sort();const ids=published.map(l=>l.id);assert.equal(ids.length,inventory.lessonCount);assert.equal(new Set(ids).size,ids.length);
    assert.deepEqual(sorted(matrix.map(x=>x.id)),sorted(ids),'Every published route has a starter/meaningful edit and board fixture');assert.deepEqual(sorted(Object.keys(OFFLINE_ORACLES)),sorted(ids),'Every current/future route has an explicit offline semantic oracle');
    const byId=new Map(published.map(l=>[l.id,l]));for(const item of matrix){const lesson=byId.get(item.id);assert.equal(lesson.route,`chapters/${String(lesson.chapter).padStart(2,'0')}/${item.id}/`);assert.equal(lesson.scenario,`ch${lesson.chapter}-${item.id}`);assert.equal(item.source,`${String(lesson.chapter).padStart(2,'0')}/${lesson.source}`);assert(['actual','actual-memory','model'].includes(item.profile));assert.equal(lesson.mode,item.profile==='model'?MODEL:ACTUAL);assert.equal(manifest.pico2.scenarioProfiles[lesson.scenario],item.profile);assert.deepEqual(lesson.profiles,manifest.scenarioProfiles[lesson.scenario]);assert(item.edits.length>0);}
    assert.deepEqual(sorted(Object.keys(manifest.pico2.scenarios)),sorted(published.map(l=>l.scenario)));
    assert.deepEqual(manifest.pico2.scenarioProfiles,Object.fromEntries(matrix.map(item=>[byId.get(item.id).scenario,item.profile])));
    const expectedRuns=published.flatMap(l=>l.profiles.flatMap(p=>['baseline','edited'].map(v=>`${l.id}/${p}/${v}`)));const runs=new Set(),profiles=new Set(),baseline=new Map(),receipts=[];
    const board=await runPico2FirmwareTests(browser,base,{
        offlineContext:context,evidenceDir,readManifest:async page=>{assert.equal(await page.locator('meta[name="lab-release"]').getAttribute('content'),release.id);return cachedBytes(page,base,release,'assets/manifest.json');},
        runVariant:async ({page,item,scenario,variant,source,manifestHash})=>{
            assert.equal(manifestHash,mhash);const lesson=byId.get(item.id),edited=variant==='edited';assert.equal(await page.locator('#scenario').inputValue(),scenario);
            assert.deepEqual(await page.locator('#profile-select option').evaluateAll(opts=>opts.map(o=>o.value)),lesson.profiles);
            if(!edited){
                // All unvisited canonical lesson documents can actually be
                // read and interacted with, not just counted in metadata.
                assert.match(await page.locator('.lesson-lead p:first-child').innerText(),/Your goal:/i);assert((await page.locator('.lesson-lead p:nth-child(2)').innerText()).trim().length>0);
                await openDisclosure(page,'before-run');assert(await page.locator('#prediction-heading').isVisible());await page.locator('#before-run > summary').click();
                await openDisclosure(page,'lesson-background');assert(await page.locator('#context-heading').isVisible());await page.locator('#lesson-background > summary').click();
                if(['nested-calls-and-context','kernel-list-selection','tick-isr-wake-task'].includes(item.id)){const walk=page.locator('#kernel-source-walkthrough');assert.equal(await walk.getAttribute('data-kernel-revision'),manifest.kernelRevision);await openDisclosure(page,'kernel-source-walkthrough');assert((await walk.locator('details').count())>0);await walk.locator('details summary').first().click();assert(await walk.locator('pre').first().isVisible());assert((await walk.locator('pre').first().textContent()).trim().length>30);if(item.id==='tick-isr-wake-task'){const port=await walk.locator('pre').first().textContent();assert.match(port,/call xTaskIncrementTick/);assert.match(port,/call vTaskSwitchContext/);const license=walk.locator('details > summary').filter({hasText:'Upstream MIT copyright and licence'});assert.equal(await license.count(),1);await license.click();assert.match(await license.locator('xpath=..').innerText(),/SPDX-License-Identifier: MIT/);}await walk.locator(':scope > summary').click();}
                const answer=page.locator('details.answer > summary').filter({hasText:/^Reveal explanation$/});assert.equal(await answer.count(),1);await answer.click();const answerDetails=answer.locator('xpath=..');assert(await answerDetails.evaluate(e=>e.open));assert((await answerDetails.innerText()).trim().length>'Reveal explanation'.length);await answer.click();
                for(const width of [390,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Offline lesson layout '+item.id+' '+width);assert(await page.locator('#code').isVisible());}await page.setViewportSize({width:390,height:820});
            }
            let last;
            for(const profile of lesson.profiles){const key=`${item.id}/${profile}`,full=`${key}/${variant}`;assert(!runs.has(full));
                if(await page.locator('#profile-select').inputValue()!==profile)await page.locator('#profile-select').selectOption(profile);
                assert.equal(await page.locator('#code').inputValue(),source);assert.equal(await page.evaluate(()=>window.output),null,'Switch profile or edit clears stale execution');
                const r=await run(page,source,scenario,profile,manifest,mhash);OFFLINE_ORACLES[item.id](r,edited,profile);
                await showTrace(page);assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);const summaries=await page.locator('[data-successful-capture]').evaluateAll(els=>els.map(e=>e.dataset.successfulCapture));assert(summaries.length>0&&summaries.every(v=>v==='true'),item.id+' successful derived evidence');
                if(edited){const old=baseline.get(key);assert(old);for(const name of ['sourceHash','elfHash','buildHash','stdout'])assert.notEqual(r[name],old[name],item.id+' '+profile+' named edit changes '+name);await editedExports(page,source,scenario,profile,r,manifest,manifestBytes,sources);}
                else baseline.set(key,r);
                runs.add(full);profiles.add(profile);receipts.push({lesson:item.id,scenario,profile,variant,sourceHash:r.sourceHash,elfHash:r.elfHash,buildHash:r.buildHash,configHash:r.configHash,stdoutSha256:sha(r.stdout),eventsSha256:sha(JSON.stringify(r.events)),kernelLinked:r.kernelLinked});last=r;
            }
            console.log('PASS genuine fully offline C starter/edit/profile:',item.id,variant,lesson.profiles.join(','));return last;
        },
        afterLesson:async ({page,item,scenario,canonical,edited})=>{
            if(!['first-run','static-or-dynamic-queue','fragmentation-and-heap-strategies'].includes(item.id))return;
            await openDisclosure(page,'hardware-tools');await openDisclosure(page,'firmware-transfer');const instructions=await page.locator('#firmware-transfer').innerText();assert.match(instructions,/BOOTSEL/);assert.match(instructions,/USB host\/OTG/);assert.match(instructions,/file manager/);assert.match(instructions,/not verified/);
            await openDisclosure(page,'hardware-project-tools');const project=readZip(await download(page,'#download-pico2'));assert.equal(project.get('lesson.c'),edited);assert.equal(project.get('profile.txt'),item.profile+'\n');assert(project.has('build.sh'),'Advanced native source kit is itself available offline');
            const kitBytes=await cachedBytes(page,base,release,'assets/pico2-kit.json');assert.equal(sha(kitBytes),manifest.assets['pico2-kit.json'].sha256);
            const kit=JSON.parse(kitBytes);assert.equal(kit.consoleStartPolicy,'wait-for-usb-cdc-dtr');assert.deepEqual(kit.profileConfigs,{
                actual:{'firmware/pico2/lesson/FreeRTOSConfig.h':'59c6e8e9055025fd48f336ca4dd01d0ffb31865251a58d7a2fbb0fdb036bfa7b','firmware/pico2/FreeRTOSConfig.h':'ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40'},
                'actual-memory':{'firmware/pico2/lesson/memory/FreeRTOSConfig.h':'b67db8a84a6251b0acf149915df83c9ff645da02531f5dcc5e6be74d28ac86d8','firmware/pico2/FreeRTOSConfig.h':'ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40'},
                model:{'runtime/rv32/model/lab_model.h':'99f8b6ea135890fd0bbbd97e472ccbe0bde9d82086c55afc7f9f9b5560b436cc'}
            });
            const kitProfile=kit.profileConfigs[item.profile];assert(Object.keys(kitProfile).length>0,'Selected Arm config exact header paths');
            for(const [path,hash] of Object.entries(kitProfile)){assert.match(hash,/^[a-f0-9]{64}$/);assert(project.has(path),path);assert.equal(sha(project.get(path)),hash,'Selected native Arm source header identity '+path);}
            if(item.id!=='first-run')return;assert.match(project.get('README.md'),/without a timeout/);assert(project.has('tests/firmware/verify_console_gate.py'),'Offline kit includes native gate verifier');
            // A saved edited draft survives a genuinely offline reload; Reset
            // and Restore prior draft remain available without network.
            const reload=await page.reload({waitUntil:'domcontentloaded'});assert(reload.ok()&&reload.fromServiceWorker());await ready(page);assert.equal(await page.locator('#code').inputValue(),edited);assert.equal(await page.evaluate(()=>window.output),null);assert(await page.locator('#download-uf2').isDisabled());
            await editorTools(page);await page.locator('#reset').click();assert.equal(await page.locator('#code').inputValue(),canonical);await page.locator('#restore-draft').click();assert.equal(await page.locator('#code').inputValue(),edited);
        }
    });
    assert.equal(board.manifestHash,mhash);assert.equal(board.lessons,published.length);assert.equal(board.artifacts,published.length*2);assert.deepEqual(sorted([...runs]),sorted(expectedRuns));assert.deepEqual(sorted([...profiles]),sorted(Object.keys(manifest.profiles)),'Every registered profile was selected and executed');
    await writeFile(join(evidenceDir,'offline-runs.json'),JSON.stringify({releaseId:release.id,manifestHash:mhash,routes:published.length,expectedRuns:expectedRuns.length,receipts},null,2)+'\n');

    const page=await context.newPage();try{
        await navigate(page,base,release,'');await openDisclosure(page,'c-preparation');const prep=page.locator('#c-preparation');assert((await prep.locator('pre').first().textContent()).includes('Counter total'));assert.equal(await prep.locator('dl dt').count(),6);assert.equal(await prep.locator('dl dd').count(),6);const reveal=prep.locator('details > summary').filter({hasText:/^Reveal diagnostic answer$/});assert.equal(await reveal.count(),1);await reveal.click();const answer=reveal.locator('xpath=..');assert(await answer.evaluate(e=>e.open));assert.match(await answer.innerText(),/printed count is 6/);await prep.locator(':scope > summary').click();await openDisclosure(page,'course-contents');const entries=page.locator('#course-contents [data-course-lesson]');assert.equal(await entries.count(),published.length);const link=entries.filter({has:page.locator('a[href*="first-run/"]')});const chapter=link.locator('xpath=ancestor::details[@data-course-chapter]');if(!await chapter.evaluate(e=>e.open))await chapter.locator('summary').click();await link.locator('a').click();await ready(page);assert.equal(await page.locator('#scenario').inputValue(),'ch1-first-run');
        const mark=page.locator('#mark-complete');const prior=await mark.getAttribute('aria-pressed');await mark.click();assert.notEqual(await mark.getAttribute('aria-pressed'),prior);const reload=await page.reload({waitUntil:'domcontentloaded'});assert(reload.ok()&&reload.fromServiceWorker());await ready(page);assert.notEqual(await mark.getAttribute('aria-pressed'),prior);await mark.click();assert.equal(await mark.getAttribute('aria-pressed'),prior);
        await navigate(page,base,release,'playground/');await ready(page);const selector=page.locator('#scenario');assert.deepEqual(sorted(await selector.locator('option').evaluateAll(opts=>opts.map(o=>o.value))),sorted([...published.map(l=>l.scenario),'starter','reference','busy']));
        await selector.selectOption('ch1-first-run');const actualSource=defineEdit(await page.locator('#code').inputValue(),'READING_BASE',37,53);await page.locator('#code').fill(actualSource);const actual=await run(page,actualSource,'ch1-first-run',ACTUAL,manifest,mhash);OFFLINE_ORACLES['first-run'](actual,true,ACTUAL);
        await selector.selectOption('ch8-lost-update-interleaving');const modelSource=defineEdit(await page.locator('#code').inputValue(),'UPDATE_MODE',0,1);await page.locator('#code').fill(modelSource);const model=await run(page,modelSource,'ch8-lost-update-interleaving',MODEL,manifest,mhash);OFFLINE_ORACLES['lost-update-interleaving'](model,true,MODEL);
        // Actual offline syntax failure and bounded incomplete model execution;
        // never present stale successful console/evidence, then recover.
        await page.locator('#code').fill(modelSource+'\n#error offline_intentional\n');await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const syntax=await page.evaluate(()=>window.output);assert.equal(typeof syntax.error,'string');assert(syntax.diagnostics.some(d=>d.includes('offline_intentional')));await assertConsoleCleared(page);assert(await page.locator('#compiler-diagnostics').isVisible());
        const loop='#include "lab_model.h"\n#include <stdio.h>\nint main(void){puts("partial offline");for(;;){}}';await page.locator('#code').fill(loop);const incomplete=await run(page,loop,'ch8-lost-update-interleaving',MODEL,manifest,mhash,{complete:false});assert.equal(incomplete.status,0);assert.equal(incomplete.stepCount,incomplete.stepLimit);assert.equal(incomplete.stdout,'partial offline\n');assert.match(await page.locator('#console-note').innerText(),/incomplete|partial|limit/i);
        await page.locator('#code').fill(modelSource);const recovery=await run(page,modelSource,'ch8-lost-update-interleaving',MODEL,manifest,mhash);OFFLINE_ORACLES['lost-update-interleaving'](recovery,true,MODEL);
        await navigate(page,base,release,'experiment/');await ready(page);assert.deepEqual(await page.locator('#scenario option').evaluateAll(opts=>opts.map(o=>o.value)),['starter','reference','busy']);
        const starterSource=await page.locator('#code').inputValue(),starterEdit=starterSource.replace('37+count++','53+count++');assert.notEqual(starterEdit,starterSource);await page.locator('#code').fill(starterEdit);const starter=await run(page,starterEdit,'starter',ACTUAL,manifest,mhash,{complete:false});assert.equal(starter.status,0);assert.equal(starter.stepCount,starter.stepLimit);assert(starter.stdout.startsWith('receive 1: 53\nreceive 2: 54\nreceive 3: 55\n'));
        await page.locator('#scenario').selectOption('reference');const ref=defineEdit(await page.locator('#code').inputValue(),'SENSOR_VALUE',731,9927);await page.locator('#code').fill(ref);const reference=await run(page,ref,'reference',ACTUAL,manifest,mhash);assert.deepEqual(reference.events.at(-1),[100,9927,42,3]);assert.equal(reference.stdout,'queue value: 9927\nretained local: 42\ncheckpoint order: 1 2 3 4 5 6 7 8\ncaptured through tick 3\n');
        await page.locator('#scenario').selectOption('busy');const busySource=await page.locator('#code').inputValue();const busy=await run(page,busySource,'busy',ACTUAL,manifest,mhash);assert.deepEqual(busy.events.find(e=>e[0]===11),[11,0,3,0x80000007]);assert.equal(busy.events.at(-1)[3],3);
        assert(!await page.locator('#firmware-controls').isVisible(),'Playground/experiment not board lesson routes');
        console.log('PASS fully offline landing/navigation/assessments/progress, independent playground actual/model drafts, true diagnostics and incomplete recovery, all experiment scenarios');
    }finally{await page.close();}
    console.log('PASS exhaustive fully offline '+published.length+' lessons / '+runs.size+' actual or model builds across '+profiles.size+' profiles / '+board.artifacts+' board downloads, exact edited source+config/trace exports');
    return {routes:published.length,runs:runs.size,boardArtifacts:board.artifacts};
}
