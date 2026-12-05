import assert from 'node:assert/strict';
import {runOfflineSourceImportTests} from './source-import.mjs';
import {runOfflineCourseMatrix} from './offline-course-matrix.mjs';
import {countNotifyOracle,sharedFlagsOracle} from './ch1011.mjs';
import {wakeIsrOracle,timerLoadOracle,DAEMON1,DAEMON3} from './ch1213.mjs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,stat,mkdtemp,mkdir,writeFile,cp,rm} from 'node:fs/promises';
import {resolve,relative,extname,join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {chromium} from 'playwright';
import {assertConsole,assertSealedOutput,openDisclosure,setTheme,editorTools} from './console.mjs';
import {readZip} from './course.mjs';

// These journeys intentionally enable Service Workers. The prior regression
// suite isolates injected transport failures from service worker interception.
// No successful execution/firmware/cache response here is mocked.
const execute=promisify(execFile);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const basePath='/FreeRTOS-lab/';
const cachePrefix=base=>'freertos-lab:offline:v1:'+encodeURIComponent(base.pathname)+':';
const cacheName=(base,id)=>`${cachePrefix(base)}release:${id}`;
const ID=/^[a-f0-9]{64}$/;
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.o':'application/octet-stream','.md':'text/plain','.gz':'application/gzip','.xz':'application/x-xz','.woff2':'font/woff2','.svg':'image/svg+xml'};
const TIMEOUT=120000;
const canonicalSourceRoot=resolve(process.env.CANONICAL_SITE_DIR||'site');
const siteRoot=resolve(process.env.SITE_DIR||'.build/site');

async function serve(initialRoot){
    let current=initialRoot,gate=null,forced=null,networkAllowed=true,requests=[];
    const server=createServer(async(req,res)=>{
        try {
            const path=new URL(req.url,'http://localhost').pathname;
            requests.push({path,method:req.method,denied:!networkAllowed});
            // Chromium can issue background Service Worker registration update
            // checks outside the offline emulation of a document. Cut the
            // local origin itself as well: no byte may be served while offline.
            if(!networkAllowed){req.socket.destroy();return;}
            if(!path.startsWith(basePath))return res.writeHead(404).end();
            if(forced&&path===forced.path)return res.writeHead(forced.status,{'Content-Type':'text/plain','Cache-Control':'no-store'}).end('Independent online failure');
            // Hold one genuine immutable release response so the learner can
            // cancel a deterministic in-flight download, not a timer race.
            if(gate&&path===gate.path){const held=gate;held.reached();await held.promise;}
            let file=resolve(current,decodeURIComponent(path.slice(basePath.length)||'index.html'));
            if(relative(current,file).startsWith('..'))return res.writeHead(404).end();
            if((await stat(file)).isDirectory())file=resolve(file,'index.html');
            if(!(await stat(file)).isFile())return res.writeHead(404).end();
            // Recheck transport after asynchronous filesystem/gate work:
            // an already in-flight response cannot leak bytes after the cut.
            const bytes=req.method==='HEAD'?null:await readFile(file);
            if(!networkAllowed){req.socket.destroy();return;}
            res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
            res.end(bytes);
        }catch{res.writeHead(404).end();}
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base=new URL(`http://127.0.0.1:${server.address().port}${basePath}`);
    return {base,requests,change(root){current=root;},network(allowed){networkAllowed=allowed;if(!allowed)server.closeAllConnections();},fail(path,status){forced={path:new URL(path,base).pathname,status};return ()=>{forced=null;};},hold(path){
        let reached,release;
        const waiting=new Promise(r=>{reached=r;});
        const promise=new Promise(r=>{release=r;});
        gate={path:new URL(path,base).pathname,reached,promise,release};
        return {waiting,release(){gate=null;release();}};
    },async close(){if(gate){gate.release();gate=null;} server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
async function getManifest(base){
    const response=await fetch(new URL('release.json',base),{cache:'no-store'});
    assert(response.ok,'Published release metadata available');
    const root=await response.json();
    assert.equal(root.schema,1);assert.match(root.id,ID);assert.match(root.commit,/^[a-f0-9]{40}$/);
    assert(root.files.length>50,'Manifest covers the full learner release');
    assert.equal(root.bytes,root.files.reduce((n,f)=>n+f.bytes,0));
    assert.equal(new Set(root.files.map(f=>f.path)).size,root.files.length);
    for (const f of root.files){assert.match(f.sha256,ID);assert(Number.isSafeInteger(f.bytes)&&f.bytes>=0);assert(!f.path.startsWith('/')&&!f.path.includes('..'));}
    for(const required of ['index.html','playground/index.html','experiment/index.html','assets/manifest.json','assets/sources.json','assets/tcc-rv32.wasm','assets/emulator.wasm','worker.js','pico2-worker.js','assets/pico2-kit.json']) assert(root.files.some(f=>f.path===required),`Offline includes ${required}`);
    assert(root.files.some(f=>f.path.startsWith('assets/profiles/freertos-preemptive-200hz/')),'Alternate actual profile cached');
    assert(!root.files.some(f=>/^sources\/.+\.(?:tar\.(?:gz|xz)|part\d+)$/.test(f.path)),'Large compliance archives are not part of learner offline download');
    assert(root.onlineFiles.some(f=>/sources\/.+\.tar\.gz/.test(typeof f==='string'?f:f.path)),'Online-only compliance source scope explicit');
    const immutable=await fetch(new URL(`releases/${root.id}/release.json`,base),{cache:'no-store'});
    assert(immutable.ok);assert.deepEqual(await immutable.json(),{...root,retainedReleases:[]});
    const inventory=await (await fetch(new URL('course-inventory.json',base))).json();
    for (const lesson of inventory.chapters.flatMap(c=>c.lessons)) assert(root.files.some(f=>f.path===lesson.route+'index.html'),`Offline includes ${lesson.route}`);
    return {root,inventory};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitUntil(check,message,timeout=TIMEOUT){const end=Date.now()+timeout;let last;while(Date.now()<end){last=await check();if(last)return last;await sleep(100);}throw Error(message+': '+JSON.stringify(last));}
async function loaded(page,base,route=''){
    const response=await page.goto(new URL(route,base).href,{waitUntil:'domcontentloaded'});
    assert(response?.ok(),`Canonical route loads: ${route}`);
    // Controller acquisition requires installation and claim, and must not be
    // mistaken for a completed offline save.
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:20000});
    return page;
}
async function directMessage(page,request){
    const result=await page.evaluate(async request=>{
        const registration=await navigator.serviceWorker.ready;
        const worker=registration.active;
        if(!worker)throw Error('Missing active offline service worker');
        return new Promise((resolve,reject)=>{
            const channel=new MessageChannel();const timer=setTimeout(()=>reject(Error('Offline status timeout')),120000);
            channel.port1.onmessage=({data})=>{if(data.type==='result'){clearTimeout(timer);channel.port1.close();resolve(data);}};
            worker.postMessage({schema:1,...request},[channel.port2]);
        });
    },request);
    assert.equal(result.schema,1);assert.equal(result.action,request.action);return result;
}
async function directStatus(page){
    const result=await directMessage(page,{action:'status'});assert.equal(result.ok,true,JSON.stringify(result));return result.status;
}
async function verifyStored(page,base,manifest){
    // Independently verify each cached file, including the byte count. The UI
    // status alone is not evidence of a complete offline publication.
    const report=await page.evaluate(async({name,base,id,files,manifestHash})=>{
        const cache=await caches.open(name), failures=[];
        async function digest(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');}
        const manifestResponse=await cache.match(new URL(`releases/${id}/release.json`,base));
        if(!manifestResponse||await digest(await manifestResponse.arrayBuffer())!==manifestHash)failures.push('immutable release manifest integrity');
        for (const f of files){
            const response=await cache.match(new URL(`releases/${id}/${f.path}`,base));
            if(!response){failures.push(`${f.path}: absent`);continue;}
            const bytes=await response.arrayBuffer();
            if(bytes.byteLength!==f.bytes||await digest(bytes)!==f.sha256)failures.push(`${f.path}: integrity`);
        }
        return failures;
    },{name:cacheName(base,manifest.id),base:base.href,id:manifest.id,files:manifest.files,manifestHash:sha(JSON.stringify({...manifest,retainedReleases:[]},null,2)+'\n')});
    assert.deepEqual(report,[],'Every required cached file matches independently checked manifest');
}
async function edit(page,changes){
    let source=await page.locator('#code').inputValue();
    for(const [from,to] of changes){assert.equal(source.split(from).length,2,`Exactly one unseen edit ${from}`);source=source.replace(from,to);}
    await page.locator('#code').fill(source);return source;
}
async function run(page,source,manifestHash,oracle){
    await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});
    const result=await page.evaluate(()=>window.output);
    assert.equal(result.status,1,JSON.stringify(result));assert.equal(result.sourceHash,sha(source));assert.equal(result.identity.manifestHash,manifestHash);
    assertSealedOutput(result);await assertConsole(page,result);oracle(result);return result;
}
async function readyEditor(page){await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready',{},{timeout:35000});}
async function download(page,id){const [result]=await Promise.all([page.waitForEvent('download'),page.locator('#'+id).click()]);assert.equal(await result.failure(),null);return {name:result.suggestedFilename(),bytes:await readFile(await result.path())};}
async function buildBoard(page,source,scenario='ch5-tick-quantization'){
    await openDisclosure(page,'hardware-tools');
    await page.locator('#build-pico2').click();
    await page.waitForFunction(()=>document.querySelector('#firmware-status')?.textContent.startsWith('Firmware built for the current draft.'),{},{timeout:65000});
    await openDisclosure(page,'firmware-artifacts');
    const fields=await page.locator('#firmware-identity > dt').evaluateAll(terms=>Object.fromEntries(terms.map(term=>[term.textContent,term.nextElementSibling.textContent])));
    assert.equal(fields['Submitted C SHA-256'],sha(source));
    assert.equal(fields.Target,'Pico 2 / RP2350 RISC-V');assert.equal(fields['Kernel linked'],'Yes');
    const identity={protocol:1,target:'rp2350-riscv',scenario,mode:'freertos-browser',profile:'actual',sourceHash:sha(source),manifestHash:fields['Runtime manifest SHA-256'],configHash:fields['Board configuration SHA-256']};
    assert.equal(fields['Build identity SHA-256'],sha(JSON.stringify(identity)));
    assert.equal(fields['Physical execution'],'Not verified');
    assert.equal(fields['Console startup'],'Connect USB serial (DTR) to begin');
    const uf2=await download(page,'download-uf2'),elf=await download(page,'download-elf');
    assert.equal(sha(uf2.bytes),fields['UF2 SHA-256']);assert.equal(sha(elf.bytes),fields['ELF SHA-256']);
    assert.match(uf2.name,new RegExp(sha(source).slice(0,12)+'\\.uf2$'));
    assert.equal(elf.bytes.subarray(0,4).toString('hex'),'7f454c46');
    assert.equal(uf2.bytes.length%512,0);assert(uf2.bytes.length>0);
    // Independently inspect actual UF2 block magic and compare each payload
    // to linked ELF load segments using the existing qualified verifier in CI.
    for(let n=0;n<uf2.bytes.length;n+=512){assert.equal(uf2.bytes.readUInt32LE(n),0x0a324655);assert.equal(uf2.bytes.readUInt32LE(n+4),0x9e5d5157);assert.equal(uf2.bytes.readUInt32LE(n+508),0x0ab16f30);}
    return {source,fields,uf2,elf};
}
async function recordBoard(artifact,manifest,persistent=false,subdir=null){
    const explicit=persistent&&process.env.PICO2_OFFLINE_EVIDENCE_DIR;
    assert(subdir===null||['ch89','ch1011','ch1213'].includes(subdir),'Fixed evidence subdirectory only');
    const dest=explicit?resolve(explicit,...(subdir?[subdir]:[])):await mkdtemp(join(tmpdir(),'freertos-offline-uf2-'));
    if(explicit){await mkdir(dest,{recursive:true});const {readdir}=await import('node:fs/promises');const names=await readdir(dest);
        const owned=['.offline-board-evidence','firmware.elf','firmware.uf2','lesson.c','receipt.json',...(!subdir?['ch89','ch1011','ch1213']:[])];
        assert(names.length===0||(names.includes(owned[0])&&names.every(n=>owned.includes(n))),'Offline evidence destination empty or prior test-owned');
        await writeFile(join(dest,owned[0]),'Generated offline browser QA artifacts; never flashed.\n');}
    try{
        await writeFile(join(dest,'firmware.elf'),artifact.elf.bytes);await writeFile(join(dest,'firmware.uf2'),artifact.uf2.bytes);
        await writeFile(join(dest,'lesson.c'),artifact.source);await writeFile(join(dest,'receipt.json'),JSON.stringify(artifact.fields,null,2)+'\n');
        const python=`import sys\nfrom pathlib import Path\nsys.path.insert(0,'tests/firmware')\nfrom verify_rv32 import inspect_elf,inspect_uf2\nd=Path(sys.argv[1]); _,backed,_,_=inspect_elf((d/'firmware.elf').read_bytes()); matched,pages=inspect_uf2((d/'firmware.uf2').read_bytes(),backed); print(matched,pages)`;
        const check=await execute('python3',['-B','-c',python,dest]);assert.match(check.stdout,/^[1-9][0-9]* [1-9][0-9]*\s*$/);
        assert.equal(artifact.fields['Runtime manifest SHA-256'],manifest);
        console.log('PASS independently inspected all offline firmware ELF/UF2 payload bytes',check.stdout.trim());
    }finally{if(!explicit)await rm(dest,{recursive:true,force:true});}
}
async function openOffline(page){
    const dialog=page.locator('#offline-dialog');
    if(!await dialog.isVisible())await page.locator('#offline-control').click();
    assert(await dialog.isVisible());
}
async function closeOffline(page){
    if(await page.locator('#offline-dialog').isVisible())await page.locator('#offline-close').click();
    await page.waitForFunction(()=>!document.querySelector('#offline-dialog').open);
}
async function statusText(page,pattern){
    await waitUntil(async()=>pattern.test(await page.locator('#offline-status').textContent()),`Offline status ${pattern}`);
    return page.locator('#offline-status').textContent();
}
async function saveAction(page){await openOffline(page);const button=page.locator('#offline-save');await button.waitFor({state:'visible'});await button.click({timeout:30000});}
async function completeSave(page,manifest){
    await statusText(page,/downloaded and ready to use offline/i);
    const status=await directStatus(page);assert.equal(status.active,manifest.id);assert.equal(status.activeReady,true);assert.equal(status.activeBytes,manifest.bytes);assert.equal(status.totalFiles,manifest.files.length);
    return status;
}
async function verifyFreshRun(page,base,manifest,{local}={}){
    const manifestHash=manifest.files.find(f=>f.path==='assets/manifest.json').sha256;
    // Initially this route has not been visited on the network. The service
    // worker must make new tabs/navigations work from the saved graph alone.
    await loaded(page,base,'chapters/05/tick-quantization/');await readyEditor(page);
    const quant=await edit(page,[['#define REQUEST_MS 25','#define REQUEST_MS 45']]);
    await page.locator('#profile-select').selectOption('freertos-preemptive-200hz');
    const actual=await run(page,quant,manifestHash,r=>{assert.equal(r.kernelLinked,true);assert.equal(r.profileId,'freertos-preemptive-200hz');assert.match(r.stdout,/Tick rate: 200 Hz/);assert.match(r.stdout,/Requested delay: 45 ms -> 9 ticks/);assert.deepEqual(r.events.at(-1),[100,1,9,10]);});
    const board=await buildBoard(page,quant);
    await assertConsole(page,actual);assert.equal(await page.evaluate(()=>window.output?.buildHash),actual.buildHash,'Offline board build preserves actual experiment result');
    await recordBoard(board,manifestHash,local);
    await editorTools(page);const bundle=readZip((await download(page,'download-bundle')).bytes);
    assert.equal(bundle.get('main.c'),quant,'Offline ZIP exports exact current C');
    const zippedManifest=bundle.get('runtime-manifest.json');assert.equal(sha(zippedManifest),manifestHash,'Offline ZIP includes exact runtime manifest');
    assert.equal(sha(bundle.get('FreeRTOSConfig.h')),JSON.parse(zippedManifest).profiles['freertos-preemptive-200hz'].configSha256,'Offline ZIP selected fixed config exact SHA');
    // Reload proves draft and runtime graph persistence, not simply a compiler
    // already in memory in the first page/tab. A different unvisited route
    // then executes the standalone model (which cannot invoke kernel hooks).
    const response=await page.reload({waitUntil:'domcontentloaded'});assert(response.ok());await readyEditor(page);assert.equal(await page.locator('#code').inputValue(),quant);
    await loaded(page,base,'chapters/06/ready-list-model/');await readyEditor(page);
    const model=await edit(page,[['#define A_PRIORITY 2','#define A_PRIORITY 3'],['#define H_PRIORITY 3','#define H_PRIORITY 1']]);
    await run(page,model,manifestHash,r=>{assert.equal(r.kernelLinked,false);assert.match(r.stdout,/Decision 0 selected: A p3/);assert(!r.events.some(e=>[1,41,42].includes(e[0])));});
    console.log('PASS offline new-tab/unvisited navigation + reload, actual edited 200Hz kernel, standalone model and current-source board UF2');
    // Exercise the newly published synchronization routes without network,
    // retaining, rather than replacing, all earlier offline proof.
    await loaded(page,base,'chapters/08/lost-update-interleaving/');await readyEditor(page);
    const update=await edit(page,[['#define START_COUNT 0','#define START_COUNT 9'],['#define UPDATE_MODE 0','#define UPDATE_MODE 1']]);
    await run(page,update,manifestHash,r=>{assert.equal(r.kernelLinked,false);assert(!r.events.some(e=>[1,41,42].includes(e[0])));assert.match(r.stdout,/Final count: 11\n/);assert.deepEqual(r.events.at(-1),[100,2,11,2]);});
    await loaded(page,base,'chapters/09/mutex-ownership-and-timeout/');await readyEditor(page);
    const mutex=await edit(page,[['#define B_WAIT_TICKS 2','#define B_WAIT_TICKS 4']]);
    const mutexResult=await run(page,mutex,manifestHash,r=>{
        assert.equal(r.kernelLinked,true);assert.deepEqual(r.events.filter(e=>e[0]===95&&e[1]===0),[[95,0,5,10]]);
        assert(r.events.some(e=>e[0]===83&&e[1]===201&&e[2]===4&&e[3]===1));
    });
    const mutexBoard=await buildBoard(page,mutex,'ch9-mutex-ownership-and-timeout');
    await assertConsole(page,mutexResult);assert.equal(await page.evaluate(()=>window.output?.buildHash),mutexResult.buildHash);
    await recordBoard(mutexBoard,manifestHash,local,'ch89');
    console.log('PASS offline Ch8 edited interleaving model and genuine Ch9 edited mutex ownership/timeout plus same-source board UF2');
    // New unvisited notification and event-group routes exercise the added
    // event_groups.o dependency from the same saved release, with an unseen
    // combined edit and a real exact-source Pico 2 board build.
    await loaded(page,base,'chapters/11/notification-burst-count/');await readyEditor(page);
    const notify=await edit(page,[['#define BURST_COUNT 3','#define BURST_COUNT 2'],['#define CLEAR_COUNT_ON_EXIT 1','#define CLEAR_COUNT_ON_EXIT 0']]);
    await run(page,notify,manifestHash,r=>{assert.equal(r.kernelLinked,true);countNotifyOracle(2,0)(r);});
    await loaded(page,base,'chapters/11/event-group-shared-flags/');await readyEditor(page);
    const flags=await edit(page,[['#define SECOND_SET_TICK 0','#define SECOND_SET_TICK 4'],['#define CLEAR_ON_EXIT 1','#define CLEAR_ON_EXIT 0']]);
    const flagsResult=await run(page,flags,manifestHash,r=>{assert.equal(r.kernelLinked,true);assert(r.linkedObjects.includes('event_groups.o'));sharedFlagsOracle(0,4)(r);});
    const flagsBoard=await buildBoard(page,flags,'ch11-event-group-shared-flags');
    await assertConsole(page,flagsResult);assert.equal(await page.evaluate(()=>window.output?.buildHash),flagsResult.buildHash);
    await recordBoard(flagsBoard,manifestHash,local,'ch1011');
    console.log('PASS offline Ch11 edited actual notification count and shared event-group flags plus same-source board UF2');
    // Actual tick-hook and both new timer profiles must work from a single
    // saved release without any additional external fetch. The board build
    // uses the same draft but the separately fixed daemon4/queue8 profile.
    await loaded(page,base,'chapters/12/tick-isr-wake-task/');await readyEditor(page);
    const wake=await edit(page,[['#define WORKER_PRIORITY 3','#define WORKER_PRIORITY 1'],['#define BACKGROUND_END_TICK 6','#define BACKGROUND_END_TICK 5']]);
    await run(page,wake,manifestHash,r=>wakeIsrOracle(1,2,5)(r));
    await loaded(page,base,'chapters/13/timer-callback-under-load/');await readyEditor(page);
    const timer=await edit(page,[['#define BACKGROUND_END_TICK 6','#define BACKGROUND_END_TICK 5']]);
    assert.equal(await page.locator('#profile-select').inputValue(),DAEMON1);
    const low=await run(page,timer,manifestHash,r=>timerLoadOracle(5,DAEMON1)(r));
    await page.locator('#profile-select').selectOption(DAEMON3);assert.equal(await page.locator('#code').inputValue(),timer);assert.equal(await page.evaluate(()=>window.output),null);
    const high=await run(page,timer,manifestHash,r=>timerLoadOracle(5,DAEMON3)(r));
    assert.equal(low.sourceHash,high.sourceHash);assert.notEqual(low.configHash,high.configHash);assert.notEqual(low.buildHash,high.buildHash);
    const timerBoard=await buildBoard(page,timer,'ch13-timer-callback-under-load');
    assert.notEqual(timerBoard.fields['Board configuration SHA-256'],high.configHash);
    await assertConsole(page,high);assert.equal(await page.evaluate(()=>window.output?.buildHash),high.buildHash);
    await recordBoard(timerBoard,manifestHash,local,'ch1213');
    console.log('PASS offline Ch12 tick-hook edited ISR wake and both real timer daemon presets, same-source fixed board UF2');
    return {quant,model};
}
async function visual(browser,base,inventory){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    try{
        // Check every canonical lesson rather than only the first-page demo.
        // Opening disclosures explicitly proves folded material stays usable.
        for(const theme of ['light','dark']){
            await page.emulateMedia({colorScheme:theme});
            for(const lesson of inventory.chapters.flatMap(ch=>ch.lessons)){
                await page.setViewportSize({width:390,height:844});
                await page.goto(new URL(lesson.route,base).href,{waitUntil:'domcontentloaded'});await readyEditor(page);
                await page.evaluate(()=>document.fonts.ready);
                const geometry=await page.evaluate(()=>{
                    const lead=document.querySelector('.lesson-lead'),code=document.querySelector('#code');
                    const rect=code.getBoundingClientRect(),goal=lead.getBoundingClientRect();
                    return {top:rect.top,bottom:rect.bottom,visible:Math.max(0,Math.min(rect.bottom,innerHeight)-Math.max(rect.top,0)),height:innerHeight,leadTop:goal.top,leadBottom:goal.bottom,overflow:document.documentElement.scrollWidth>innerWidth,scrollY};
                });
                assert.equal(geometry.scrollY,0,lesson.id+' initial view starts at top');
                assert(!geometry.overflow,lesson.id+' no document horizontal overflow');
                assert(geometry.leadBottom<geometry.top,lesson.id+' goal and real starter cue precede editor');
                assert(geometry.visible>=80,lesson.id+' meaningful editable code visible in first viewport '+JSON.stringify(geometry));
                assert.match(await page.locator('.lesson-lead p:first-child').textContent(),/Your goal:/i);
                assert((await page.locator('.lesson-lead p:nth-child(2)').textContent()).trim().length>0);
                await openDisclosure(page,'before-run');assert(await page.locator('#prediction-heading').isVisible());
                await openDisclosure(page,'lesson-background');assert(await page.locator('#context-heading').isVisible());
                // Folded detail expands and is keyboard-reachable (no CSS-only
                // hiding of necessary context or long technical descriptions).
                await openDisclosure(page,'execution-mode');assert(await page.locator('#mode-description').isVisible());
                assert(await page.locator('#edit-heading').isVisible(),lesson.id+' original edit guidance remains visible');
            }
        }
        for(const width of [320,390,820,1440]){
            await page.setViewportSize({width,height:844});
            await page.goto(new URL('chapters/01/first-run/',base).href);await readyEditor(page);
            const geometry=await page.evaluate(()=>({page:document.documentElement.scrollWidth,viewport:innerWidth,code:document.querySelector('#code').getBoundingClientRect().top,height:innerHeight}));
            assert(geometry.page<=geometry.viewport,`No document overflow at ${width}`);
            assert(geometry.code<geometry.height,`Code entry is in initial viewport at ${width}`);
            assert(await page.locator('#offline-control').isVisible());assert(await page.locator('#runner-control').isVisible());assert(await page.locator('#theme-control').isVisible());
        }
        const style=await page.locator('body').evaluate(e=>getComputedStyle(e).fontFamily);
        assert.match(style,/IBM Plex Sans/i,'Course-family licensed typography applied');
        console.log('PASS all '+inventory.lessonCount+' lesson goal-first and folded content geometry at 390px light/dark; 320/390/820/1440 header');
    }finally{await page.context().close();}
}
async function mutateCached(page,base,manifest,path){
    const f=manifest.files.find(f=>f.path===path);assert(f.bytes>1);
    await page.evaluate(async({name,url})=>{
        const cache=await caches.open(name),prior=await cache.match(url);
        if(!prior)throw Error('Expected saved original');
        const bytes=new Uint8Array(await prior.arrayBuffer());bytes[0]^=1;
        await cache.put(url,new Response(bytes,{headers:prior.headers,status:200}));
    },{name:cacheName(base,manifest.id),url:new URL(`releases/${manifest.id}/${path}`,base).href});
}
async function corruptRepair(page,base,manifest,server){
    await mutateCached(page,base,manifest,'assets/tcc-rv32.wasm');
    const broken=await directStatus(page);assert.equal(broken.active,manifest.id);assert.equal(broken.activeReady,false,'Same-length corruption never counts as ready');
    await openOffline(page);await page.locator('#offline-verify').click();await statusText(page,/needs repair|incomplete|corrupt/i);
    server?.network(false);await page.context().setOffline(true);
    try {
        const brokenPage=await page.context().newPage();try {
            const response=await brokenPage.goto(new URL('chapters/04/preemption-at-a-release/',base).href);
            assert.equal(response.status(),503,'Corrupted active graph cannot be advertised as an offline lesson');
            assert.match(await brokenPage.locator('body').textContent(),/No complete verified offline copy/);assert.equal(await brokenPage.locator('#code').count(),0);
        }finally{await brokenPage.close();}
    }finally{server?.network(true);await page.context().setOffline(false);}
    // Deterministic reconnect race: an earlier metadata check is still
    // pending when the browser reports online. The first request genuinely
    // fails; the queued refresh must fetch actual metadata again and expose
    // known-size Repair. No cached or invented ready response is substituted.
    if(server){
        await openDisclosure(page,'offline-details');
        const check=page.locator('#offline-check');
        await waitUntil(async()=>await check.isEnabled(),'Status check settled before reconnect race');
        const url=new URL('release.json',base).href;
        let reached,release,calls=0;
        const first=new Promise(resolve=>{reached=resolve;});
        const blocked=new Promise(resolve=>{release=resolve;});
        await page.route(url,async route=>{
            calls++;
            if(calls===1){reached();await blocked;await route.abort('failed');}
            else await route.continue();
        });
        try{
            await check.click();await Promise.race([first,sleep(15000).then(()=>{throw Error('Metadata request did not reach race');})]);
            await page.evaluate(()=>window.dispatchEvent(new Event('online')));
            release();
            await waitUntil(async()=>calls>=2 && await page.locator('#offline-save').isVisible() && await page.locator('#offline-save').isEnabled(),'Reconnect queues a real later metadata check',30000);
        }finally{release();await page.unroute(url);}
        console.log('PASS pending failed metadata check followed by online event rechecks exact release');
    }
    // Repair is explicit. Never invoke a fake success message or bypass UI.
    await saveAction(page);await completeSave(page,manifest);await verifyStored(page,base,manifest);
    await closeOffline(page);
    console.log('PASS active cached asset corruption detected and explicit repair verifies entire release');
}
async function preserveSentinel(page){
    await setTheme(page,'dark');
    if(await page.locator('#mark-complete').getAttribute('aria-pressed')!=='true')await page.locator('#mark-complete').click();
    return page.evaluate(async()=>{
        localStorage.setItem('independent-qa-work','keep');
        const cache=await caches.open('unrelated-lab:offline:v1:qa');await cache.put(new URL('unrelated-qa-sentinel',location.href),new Response('keep'));
        const sibling=await caches.open('freertos-lab:offline:v1:%2Fother-path%2F:release:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');await sibling.put(new URL('sibling-qa-sentinel',location.href),new Response('keep'));
        return Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('freertos-lab:draft:')||key.includes('completed')||key.includes('theme')||key==='independent-qa-work'));
    });
}
async function removeSaved(page,base,expected){
    await openOffline(page);await openDisclosure(page,'offline-details');await page.locator('#offline-remove').click();await page.locator('#offline-confirm-remove').click();
    await statusText(page,/not saved offline/i);const status=await directStatus(page);assert.equal(status.active,null);assert.equal(status.activeReady,false);
    const after=await page.evaluate(async()=>({stored:Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('freertos-lab:draft:')||key.includes('completed')||key.includes('theme')||key==='independent-qa-work')),names:await caches.keys(),other:await (await (await caches.open('unrelated-lab:offline:v1:qa')).match(new URL('unrelated-qa-sentinel',location.href))).text(),sibling:await (await (await caches.open('freertos-lab:offline:v1:%2Fother-path%2F:release:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).match(new URL('sibling-qa-sentinel',location.href))).text()}));
    assert.deepEqual(after.stored,expected,'Remove offline copy leaves drafts/preferences/progress/other localStorage unchanged');assert.equal(after.other,'keep');assert.equal(after.sibling,'keep');assert(!after.names.some(n=>n.startsWith(cachePrefix(base))&&n.includes('release:')),'Only exact app-scope release caches removed');
    await closeOffline(page);console.log('PASS removal clears only lab offline release caches and preserves learner/other app storage');
}
async function makeSecondRelease(server,manifest){
    const temp=await mkdtemp(join(tmpdir(),'freertos-offline-update-'));
    const input=join(temp,'input'),output=join(temp,'output');
    try{
        // Test-only immutable publication B, from canonical generated site.
        // JSON whitespace changes the exact runtime manifest hash without
        // changing any compiler/kernel object or learner-source semantics.
        await cp(canonicalSourceRoot,input,{recursive:true});
        const path=join(input,'assets/manifest.json');await writeFile(path,(await readFile(path,'utf8'))+'\n');
        const commit=manifest.commit==='1'.repeat(40)?'2'.repeat(40):'1'.repeat(40);
        await writeFile(join(input,'build-info.json'),JSON.stringify({commit})+'\n');
        await execute('node',['tools/build-offline.mjs',input,output,'--commit',commit],{maxBuffer:4*1024*1024});
        await execute('node',['tools/retain-offline-releases.mjs',output,server.base.href],{maxBuffer:4*1024*1024});
        await execute('node',['tools/build-offline.mjs','--verify',output],{maxBuffer:4*1024*1024});
        const release=JSON.parse(await readFile(join(output,'release.json'),'utf8'));
        assert.notEqual(release.id,manifest.id);assert.notEqual(release.files.find(f=>f.path==='assets/manifest.json').sha256,manifest.files.find(f=>f.path==='assets/manifest.json').sha256);
        // Independently verify retained release artifact bytes, not merely its
        // presence in release.json. Cases where older tabs still have a live
        // pinned runtime are the reason for retaining complete immutable URLs.
        const previous=JSON.parse(await readFile(join(output,'releases',manifest.id,'release.json'),'utf8'));
        assert.deepEqual(previous,{...manifest,retainedReleases:[]});
        for(const f of previous.files){const bytes=await readFile(join(output,'releases',manifest.id,f.path));assert.equal(bytes.byteLength,f.bytes);assert.equal(sha(bytes),f.sha256);}
        return {temp,output,release};
    }catch(error){await rm(temp,{recursive:true,force:true});throw error;}
}
async function cancelAtAsset(page,server,manifest,{previous=null}={}){
    const file=manifest.files.find(f=>f.path==='assets/tcc-rv32.wasm');assert(file);
    const gate=server.hold(`releases/${manifest.id}/${file.path}`);
    try{
        await saveAction(page);
        let timer;
        try{await Promise.race([gate.waiting,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Save never requested held WASM asset')),30000);})]);}
        finally{clearTimeout(timer);}
        await page.locator('#offline-cancel').waitFor({state:'visible'});
        await waitUntil(async()=>await page.locator('#offline-progress').isVisible()&&await page.locator('#offline-progress').evaluate(e=>e.max>0&&e.value>0&&e.value<e.max),'Visible genuine partial download progress');
        await page.locator('#offline-cancel').click();
    }finally{gate.release();}
    const status=await waitUntil(async()=>{const s=await directStatus(page);return !s.busy&&s.partial===manifest.id?s:null;},'Cancelled save leaves verified partial release');
    assert.equal(status.active,previous?.id??null);assert.equal(status.activeReady,Boolean(previous));
    const count=await page.evaluate(async name=>(await (await caches.open(name)).keys()).length,cacheName(server.base,manifest.id));
    assert(count>1&&count<manifest.files.length+1,'Real verified partial entries retained (not just progress estimate)');
    // Wait for UI to reflect retriable state. Retained prior release must not
    // be downgraded even while the replacement is incomplete.
    await waitUntil(async()=>!(await page.locator('#offline-save').isDisabled())&&await page.locator('#offline-save').isVisible(),'Resume button becomes available');
    assert.match(await page.locator('#offline-save').innerText(),/resume/i);
    const first=manifest.files[0],cachedPath=new URL(`releases/${manifest.id}/${first.path}`,server.base).href;
    const retainedHash=await page.evaluate(async({name,url})=>{const r=await (await caches.open(name)).match(url);if(!r)return null;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('');},{name:cacheName(server.base,manifest.id),url:cachedPath});
    assert.equal(retainedHash,first.sha256,'Verified partial entry actually retained');
    console.log('PASS cancel retains verified partial progress'+(previous?' and previous complete release':''));
    return new URL(cachedPath).pathname;
}
async function runAtoB(browser,context,server,manifest,offlinePage,drafts){
    const oldTab=await context.newPage();await loaded(oldTab,server.base,'chapters/05/tick-quantization/');await readyEditor(oldTab);assert.equal(await oldTab.locator('#code').inputValue(),drafts.quant);
    const oldRelease=await oldTab.locator('meta[name="lab-release"]').getAttribute('content');assert.equal(oldRelease,manifest.id);
    const unsavedContext=await browser.newContext({viewport:{width:390,height:844}});
    const unsaved=await unsavedContext.newPage();await loaded(unsaved,server.base,'chapters/05/tick-quantization/');await readyEditor(unsaved);
    const other=await edit(unsaved,[['#define REQUEST_MS 25','#define REQUEST_MS 35']]);
    assert.equal((await directStatus(unsaved)).active,null,'Old unsaved tab has no downloaded release');
    let fixture;
    try{
        fixture=await makeSecondRelease(server,manifest);const b=fixture.release;
        server.change(fixture.output);
        // New canonical navigation now resolves to B; an existing old tab
        // must keep A and the exact current draft without a forced refresh.
        const newTab=await context.newPage();await loaded(newTab,server.base);assert.equal(await newTab.locator('meta[name="lab-release"]').getAttribute('content'),b.id);
        const seen=[];oldTab.on('framenavigated',f=>{if(f===oldTab.mainFrame())seen.push(f.url());});
        const retained=await cancelAtAsset(newTab,server,b,{previous:manifest});
        server.network(false);await context.setOffline(true);
        const during=await context.newPage();await loaded(during,server.base,'chapters/07/queue-copy-and-capacity/');await readyEditor(during);assert.equal(await during.locator('meta[name="lab-release"]').getAttribute('content'),manifest.id,'A remains active offline after B cancelled');await during.close();
        server.network(true);await context.setOffline(false);
        const resumeMark=server.requests.length;await saveAction(newTab);await completeSave(newTab,b);await verifyStored(newTab,server.base,b);
        assert(!server.requests.slice(resumeMark).some(r=>r.path===retained),'Resume reuses retained verified data instead of re-downloading');
        assert.deepEqual(seen,[],'No forced reload of another tab');assert.equal(await oldTab.locator('meta[name="lab-release"]').getAttribute('content'),manifest.id);assert.equal(await oldTab.locator('#code').inputValue(),drafts.quant);
        // Both a saved old tab and an unsaved old tab execute genuine A after
        // B publication. The unsaved tab cannot fall back to a saved A cache.
        const ahash=manifest.files.find(f=>f.path==='assets/manifest.json').sha256,bhash=b.files.find(f=>f.path==='assets/manifest.json').sha256;
        await oldTab.locator('#profile-select').selectOption('freertos-preemptive-200hz');await run(oldTab,drafts.quant,ahash,r=>assert.match(r.stdout,/45 ms -> 9 ticks/));
        await unsaved.locator('#profile-select').selectOption('freertos-preemptive-200hz');await run(unsaved,other,ahash,r=>assert.match(r.stdout,/35 ms -> 7 ticks/));
        server.network(false);await context.setOffline(true);
        const fresh=await context.newPage();await loaded(fresh,server.base,'chapters/05/tick-quantization/');await readyEditor(fresh);assert.equal(await fresh.locator('meta[name="lab-release"]').getAttribute('content'),b.id);
        assert.equal(await fresh.locator('#code').inputValue(),drafts.quant,'Learner draft retained across explicit B navigation');await fresh.locator('#profile-select').selectOption('freertos-preemptive-200hz');await run(fresh,drafts.quant,bhash,r=>assert.match(r.stdout,/45 ms -> 9 ticks/));
        server.network(true);await context.setOffline(false);
        const keep=await preserveSentinel(fresh);await removeSaved(fresh,server.base,keep);
        console.log('PASS exact A→B update, prior verified release during cancelled update, old saved/unsaved tab uses retained A, new offline tab runs B, drafts preserved');
    }finally{server.network(true);await context.setOffline(false);await unsavedContext.close();if(fixture)await rm(fixture.temp,{recursive:true,force:true});}
}
async function exhaustive(browser,base,manifest,inventory,server){
    // Separate fresh profile, so all canonical routes are unvisited and prior
    // lifecycle tests retain their own independent starter/edited drafts.
    const context=await browser.newContext({viewport:{width:390,height:820},acceptDownloads:true,serviceWorkers:'allow'});
    const external=[],nonSW=[],routes=[];let denied=false;
    // Fail and actively deny any external document request; the Service
    // Worker may bypass Playwright routes, so its requests are independently
    // observed as well and the real browser is offline during execution.
    await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===base.origin&&u.pathname.startsWith(base.pathname)?route.continue():route.abort('blockedbyclient');});
    context.on('request',req=>{const u=new URL(req.url());if(['blob:','data:'].includes(u.protocol))return;routes.push(u.pathname);if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname))external.push(req.url());});
    context.on('response',r=>{if(denied&&r.ok()&&!r.fromServiceWorker())nonSW.push(r.url());});
    const page=await context.newPage();try{
        await loaded(page,base);await openOffline(page);await statusText(page,/not saved offline/i);const fresh=await directStatus(page);assert.equal(fresh.active,null);assert(!routes.some(path=>/\.wasm$|\.o$|\/releases\/[a-f0-9]{64}\/chapters\//.test(path)),'No automatic graph fetch before exhaustive save consent');
        await saveAction(page);await completeSave(page,manifest);await verifyStored(page,base,manifest);await closeOffline(page);
        const mark=server.requests.length;denied=true;server.network(false);await context.setOffline(true);
        const evidence=resolve(process.env.PICO2_OFFLINE_MATRIX_EVIDENCE_DIR||'test-results/pico2-offline-matrix');
        const coverage=await runOfflineCourseMatrix(browser,context,base,manifest,inventory,evidence);
        assert.equal(coverage.routes,inventory.lessonCount);assert.equal(coverage.boardArtifacts,2*inventory.lessonCount);
        const attempts=server.requests.slice(mark);assert(attempts.every(r=>r.denied),'Origin transport denies every request during exhaustive proof');assert.deepEqual(nonSW,[],'All successful responses during exhaustive proof were Service Worker served');assert.deepEqual(external,[],'No external origin dependency');
        console.log('PASS exact complete saved graph under browser AND origin denial; exhaustive route/profile/board coverage and no served network bytes');
    }finally{server.network(true);await context.setOffline(false);await context.close();}
}
async function primary(browser,base,manifest,server){
    const context=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true,serviceWorkers:'allow'});
    let offline=false;const external=[],nonSW=[],requests=[];
    context.on('request',req=>{const u=new URL(req.url());if(!['blob:','data:'].includes(u.protocol)){requests.push(u.pathname);if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname))external.push(req.url());}});
    context.on('response',response=>{if(!offline)return;const u=new URL(response.url());if(u.origin===base.origin&&u.pathname.startsWith(base.pathname)&&!response.fromServiceWorker())nonSW.push(response.url());});
    const page=await context.newPage();
    try{
        await loaded(page,base);
        await openOffline(page);await statusText(page,/not saved offline/i);
        assert.match(await page.locator('#offline-scope').textContent(),/published course.*local C\/UF2 builds.*Large compliance archives.*internet/i);
        await openDisclosure(page,'offline-details');assert.match(await page.locator('#offline-details').textContent(),/Large source-compliance archives.*internet connection/i);
        await waitUntil(async()=>/[0-9]+(?:\.[0-9]+)?\s*Mi?B/i.test(await page.locator('#offline-size').textContent()),'Advertised exact release size is available');
        await page.locator('#offline-details > summary').click();
        const fresh=await directStatus(page);assert.equal(fresh.active,null);assert.equal(fresh.activeReady,false);
        const expectedManifestSha256=sha(JSON.stringify({...manifest,retainedReleases:[]},null,2)+'\n');
        for(const invalid of [{expectedBytes:manifest.bytes+1,expectedManifestSha256},{expectedBytes:manifest.bytes,expectedManifestSha256:'0'.repeat(64)}]){
            const rejected=await directMessage(page,{action:'save',id:manifest.id,...invalid});
            assert.equal(rejected.ok,false,'Consent bound to actual release size and exact manifest bytes');
            const unchanged=await directStatus(page);assert.equal(unchanged.active,null);assert.equal(unchanged.activeReady,false);
        }
        assert(!requests.some(path=>/\.wasm$|\.o$|\/releases\/[a-f0-9]{64}\/chapters\//.test(path)),'First online reading never downloads compiler or full course automatically');
        // Actual keyboard modal behavior, including focus restoration. The
        // close event is queued: wait after the native Escape interaction.
        await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('#offline-dialog').open&&document.activeElement===document.querySelector('#offline-control'));
        const retained=server?await cancelAtAsset(page,server,manifest):null;const resumeMark=server?.requests.length;
        await saveAction(page);await completeSave(page,manifest);await verifyStored(page,base,manifest);
        if(server)assert(!server.requests.slice(resumeMark).some(r=>r.path===retained),'Resume reuses already verified partial files');
        await closeOffline(page);
        if(server){
            const fail=server.fail('chapters/04/preemption-at-a-release/',503);
            try { const failure=await context.newPage();try {
                const response=await failure.goto(new URL('chapters/04/preemption-at-a-release/',base).href);
                assert.equal(response.status(),503,'Actual online HTTP failure never serves old cached success');
                assert.equal(await failure.locator('body').textContent(),'Independent online failure');
            }finally{await failure.close();} }finally{fail();}
        }
        const networkMark=server?.requests.length;
        offline=true;server?.network(false);await context.setOffline(true);
        const second=await context.newPage();const drafts=await verifyFreshRun(second,base,manifest,{local:Boolean(server)});
        await runOfflineSourceImportTests(context,base,manifest);
        if(server){const attempts=server.requests.slice(networkMark);assert(attempts.every(r=>r.denied),'No response bytes served by local origin after network cut');console.log('Offline origin cut: denied background/navigation requests',attempts.map(r=>r.path));}
        assert.deepEqual(nonSW,[],'All successful offline responses came from Service Worker');
        offline=false;server?.network(true);await context.setOffline(false);
        await corruptRepair(second,base,manifest,server);
        if(server)await runAtoB(browser,context,server,manifest,second,drafts);
        else {const keep=await preserveSentinel(second);await removeSaved(second,base,keep);}
        assert.deepEqual(external,[],'No off-site asset or compile requests');
    }finally{server?.network(true);await context.setOffline(false);await context.close();}
}
async function unsupported(browser,base){
    const page=await browser.newPage({serviceWorkers:'block'});
    try{
        await page.goto(base.href);await openOffline(page);
        await waitUntil(async()=>/unavailable|unsupported|unable|not available|could not check offline storage/i.test((await page.locator('#offline-status').textContent())+' '+(await page.locator('#offline-error').textContent())), 'Unsupported browser state clearly communicated',20000);
        assert(!/downloaded and ready/i.test(await page.locator('#offline-status').textContent()));
        assert(await page.locator('#offline-save').isDisabled()||!await page.locator('#offline-save').isVisible());
    }finally{await page.context().close();}
}
let browser,server;
try{
    const publicBase=process.env.BASE_URL;
    if(!publicBase){await execute('node',['tools/build-offline.mjs','--verify',siteRoot],{maxBuffer:4*1024*1024});server=await serve(siteRoot);}
    const base=publicBase?new URL(publicBase.endsWith('/')?publicBase:publicBase+'/'):server.base;
    const {root,inventory}=await getManifest(base);
    browser=await chromium.launch({...(process.env.PLAYWRIGHT_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE}:{}),headless:true,args:['--no-sandbox']});
    await visual(browser,base,inventory);
    await unsupported(browser,base);
    if(server)await exhaustive(browser,base,root,inventory,server);
    await primary(browser,base,root,server);
    console.log('PASS verified Offline learner release, goal-first style, actual offline workbench/board artifacts '+(server?'and two-release update journey':'on public publication'));
}finally{if(browser)await browser.close();if(server)await server.close();}
