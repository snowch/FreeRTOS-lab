import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {openDisclosure,assertConsoleCleared,assertConsole} from './console.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const utf8=value=>Buffer.from(value,'utf8');
const BOARD_PROFILES=['actual','actual-memory','model'];
const modeFor=profile=>{assert(BOARD_PROFILES.includes(profile),'Qualified board profile '+profile);return profile==='model'?'concept-model':'freertos-browser';};
function makeEdit(source, edits) {
    let next=source;
    for(const [name,before,after] of edits){
        const from='#define '+name+' '+before, to='#define '+name+' '+after;
        assert.equal(next.split('\n').filter(line=>line===from).length,1,'exact named edit '+name);
        assert.notEqual(from,to);
        next=next.split('\n').map(line=>line===from?to:line).join('\n');
    }
    return next;
}
async function download(page,id,extension,sourceHash){
    const [artifact]=await Promise.all([page.waitForEvent('download'),page.locator('#'+id).click()]);
    assert.match(artifact.suggestedFilename(),new RegExp('^freertos-pico2-ch[1-9][0-9]*-[a-z0-9-]+-'+sourceHash.slice(0,12)+'\\.'+extension+'$'));
    assert.equal(await artifact.failure(),null);
    return readFile(await artifact.path());
}
async function readIdentity(page){
    const entries=await page.locator('#firmware-identity > dt').evaluateAll(terms=>terms.map(term=>[term.textContent,term.nextElementSibling.textContent]));
    assert.deepEqual(entries.map(([name])=>name).sort(),['Target','Board profile','Kernel linked','Console startup',
        'Submitted C SHA-256','Runtime manifest SHA-256','Board configuration SHA-256',
        'Build identity SHA-256','ELF SHA-256','UF2 SHA-256','UF2 size','Physical execution'].sort());
    return Object.fromEntries(entries);
}
async function waitResult(page){
    await page.waitForFunction(()=>{
        const status=document.querySelector('#firmware-status').textContent;
        return status.startsWith('Firmware built for the current draft.')||status.includes('No UF2 is available.');
    },{}, {timeout:65000});
    return page.locator('#firmware-status').textContent();
}
async function assertUnavailable(page){
    assert(await page.locator('#download-uf2').isDisabled(),'No stale UF2 download');
    assert(await page.locator('#download-elf').isDisabled(),'No stale ELF download');
    assert(!await page.locator('#firmware-artifacts').isVisible(),'No stale firmware identity');
}

// Actual UI path with real local compiler/linker, no mocks for successful
// builds. Both artifacts are downloaded for independent host picotool/ELF
// checks; we do not trust the browser converter as its own verifier.
export async function runPico2FirmwareTests(browser,base,options={}){
    // Exhaustive saved-release proof reuses every positive board assertion.
    // Ordinary online runs always continue through all adversarial tests.
    const offline=options.offlineContext!==undefined;
    if(offline){assert(options.offlineContext&&typeof options.readManifest==='function'&&typeof options.runVariant==='function'&&options.evidenceDir,'Explicit offline matrix context, loader, runner and evidence destination required');}
    const evidence=resolve(offline?options.evidenceDir:(process.env.PICO2_EVIDENCE_DIR||'test-results/pico2-browser-firmware'));
    // Never mix previous artifacts with this publication, or silently
    // overwrite an arbitrary external directory supplied via environment.
    await mkdir(evidence,{recursive:true});
    const marker=join(evidence,'.pico2-browser-test-evidence');
    const {readdir}=await import('node:fs/promises');
    const existing=await readdir(evidence);
    const markerText='Generated browser firmware QA artifacts; never flashed.\n';
    const matrix=JSON.parse(await readFile('tests/firmware/lesson-matrix.json','utf8'));
    const commonPins=JSON.parse(await readFile('firmware/pico2/pins.json','utf8'));
    const rvPins=JSON.parse(await readFile('firmware/pico2/browser-rv32/pins.json','utf8'));
    const expectedPins={sdkRevision:commonPins.sdk.commit,tinyusbRevision:commonPins.tinyusb.commit,
        kernelRevision:commonPins.kernel.commit,communityPortRevision:commonPins.community.commit,
        port:rvPins.port,compiler:rvPins.compiler,portPatch:rvPins.portPatch};
    const owned=new Set(['.pico2-browser-test-evidence','manifest.json','manifest-hash.txt','verification.json',...(offline?['offline-runs.json']:[]),...matrix.map(item=>item.id)]);
    assert(existing.length===0||(existing.includes('.pico2-browser-test-evidence')&&
        await readFile(marker,'utf8')===markerText&&existing.every(name=>owned.has(name))),
        'Evidence directory must be empty or a prior test-owned directory');
    if(existing.length)for(const name of existing)await rm(join(evidence,name),{recursive:true,force:true});
    await writeFile(marker,markerText);
    const expectedScenarios={},expectedScenarioProfiles={};
    const page=offline?await options.offlineContext.newPage():await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const context=page.context(),requests=[],external=[],errors=[];
    const observeRequest=request=>{
        const url=new URL(request.url());
        if(['blob:','data:'].includes(url.protocol)||url.pathname==='/favicon.ico')return;
        requests.push(url.href);
        if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))external.push(url.href);
    };
    context.on('request',observeRequest);
    page.on('pageerror',error=>errors.push(String(error)));
    const open=async(item)=>{
        const chapter=item.source.split('/')[0];
        const navigation=await page.goto(new URL('chapters/'+chapter+'/'+item.id+'/',base).href);
        if(offline)assert(navigation?.ok()&&navigation.fromServiceWorker(),'Fresh canonical lesson navigation uses saved graph only: '+item.id);
        await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
        await openDisclosure(page,'hardware-tools');
        assert(await page.locator('#firmware-controls').isVisible(),'Board firmware qualified for '+item.id);
        assert(await page.locator('#build-pico2').isEnabled());
        await assertUnavailable(page);
        return 'ch'+Number(chapter)+'-'+item.id;
    };
    let manifest,manifestHash,manifestBytes;
    try {
        for(const item of matrix){
            const scenario=await open(item),mode=modeFor(item.profile);
            expectedScenarios[scenario]=mode;expectedScenarioProfiles[scenario]=item.profile;
            const canonical=await readFile(join('content/chapters',item.source),'utf8');
            assert.equal(await page.locator('#code').inputValue(),canonical,'actual starter C from published lesson '+item.id);
            const bytes=offline?await options.readManifest(page):await (async()=>{const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());return response.body();})();
            assert(Buffer.isBuffer(bytes));
            if(manifestHash)assert.equal(sha(bytes),manifestHash,'All lessons use same asset publication');
            manifest=JSON.parse(bytes.toString('utf8'));manifestHash=sha(bytes);manifestBytes=bytes;
            assert.equal(manifest.pico2.target,'rp2350-riscv');
            assert.equal(manifest.pico2.consoleStartPolicy,'wait-for-usb-cdc-dtr');
            assert.deepEqual(Object.keys(manifest.pico2.profiles).sort(),BOARD_PROFILES);
            for(const profile of BOARD_PROFILES)assert.equal(manifest.pico2.profiles[profile].consoleStartPolicy,manifest.pico2.consoleStartPolicy);
            assert.deepEqual(manifest.pico2.pins,expectedPins,'Pinned physical SDK/port/compiler build inputs');
            assert.equal(manifest.pico2.profiles.actual.kernelLinked,true);
            const memoryBoard=manifest.pico2.profiles['actual-memory'];assert.equal(memoryBoard.kernelLinked,true);
            for(const field of ['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark']){assert.equal(memoryBoard[field],true);for(const token of ['actual','model'])assert.equal(manifest.pico2.profiles[token][field],undefined);}
            assert.equal(manifest.pico2.profiles.actual.configSha256,'ce3df83281dcd5bfc38e3bc9d615e3b1020740fea413681ffcc79b3c52d9e164');
            assert.equal(manifest.pico2.profiles.model.configSha256,'99f8b6ea135890fd0bbbd97e472ccbe0bde9d82086c55afc7f9f9b5560b436cc');
            assert.equal(memoryBoard.configSha256,'e9c3402af2785ed0bea9e8ac1c34bbb07d4f322f45bbc6b88bd2f1e54d4a4089');
            assert.notEqual(memoryBoard.configSha256,manifest.pico2.profiles.actual.configSha256);
            assert.equal(manifest.pico2.profiles.model.kernelLinked,false);
            assert.equal(manifest.pico2.profiles.actual.portAssemblySha256,rvPins.portPatch.patchedSha256);
            assert.equal(memoryBoard.portAssemblySha256,rvPins.portPatch.patchedSha256);
            assert.equal(manifest.pico2.profiles.model.portAssemblySha256,null);
            assert.equal(manifest.pico2.scenarios[scenario],mode);
            assert.equal(manifest.pico2.scenarioProfiles[scenario],item.profile);
            const configHash=manifest.pico2.profiles[item.profile].configSha256;
            assert.match(configHash,/^[0-9a-f]{64}$/);
            let baseline;
            for(const [variant,source] of [['baseline',canonical],['edited',makeEdit(canonical,item.edits)]]){
                await page.locator('#code').fill(source);
                await assertUnavailable(page);
                await assertConsoleCleared(page);
                // The offline matrix also executes the exact same current C
                // against every selected learner runtime profile before the
                // separate board build. A board build must preserve Console.
                const previous=offline?await options.runVariant({page,item,scenario,mode,variant,source,manifest,manifestHash}):null;
                const start=requests.length;
                await page.locator('#build-pico2').click();
                const status=await waitResult(page);
                assert.match(status,/^Firmware built for the current draft\./,item.id+' '+variant+': '+status);
                assert.match(status,/Physical execution is not verified/);
                assert(await page.locator('#download-uf2').isEnabled());
                await openDisclosure(page,'firmware-artifacts');
                assert(await page.locator('#download-elf').isEnabled());
                const fields=await readIdentity(page),sourceHash=sha(utf8(source));
                const identity={protocol:1,target:'rp2350-riscv',scenario,mode,profile:item.profile,
                    sourceHash,manifestHash,configHash};
                const buildHash=sha(utf8(JSON.stringify(identity)));
                assert.equal(fields.Target,'Pico 2 / RP2350 RISC-V');
                assert.equal(fields['Kernel linked'],item.profile==='model'?'No — standalone concept model':'Yes');
                assert.equal(fields['Board profile'],item.profile);
                assert.equal(fields['Submitted C SHA-256'],sourceHash);
                assert.equal(fields['Runtime manifest SHA-256'],manifestHash);
                assert.equal(fields['Board configuration SHA-256'],configHash);
                assert.equal(fields['Console startup'],'Connect USB serial (DTR) to begin');
                assert.equal(fields['Build identity SHA-256'],buildHash);
                assert.equal(fields['Physical execution'],'Not verified');
                const uf2=await download(page,'download-uf2','uf2',sourceHash);
                const elf=await download(page,'download-elf','elf',sourceHash);
                assert.equal(fields['ELF SHA-256'],sha(elf));assert.equal(fields['UF2 SHA-256'],sha(uf2));
                assert.equal(fields['UF2 size'],uf2.length+' bytes');
                assert(elf.length>=52&&elf.length<=2*1024*1024);
                assert(uf2.length>512&&uf2.length%512===0&&uf2.length<=8*1024*1024+512);
                assert.equal(elf.readUInt32LE(0),0x464c457f); // ELF magic
                assert.equal(elf.readUInt16LE(16),2); // complete executable, not relocatable
                assert.equal(elf.readUInt16LE(18),243); // RISC-V
                assert.equal(uf2.readUInt32LE(28),0xe48bff57); // E10 absolute marker
                assert.equal(uf2.readUInt32LE(512+28),0xe48bff5a); // RP2350 RISC-V
                if(offline){assert(previous,'Offline current actual/model result required');await assertConsole(page,previous);assert.deepEqual(await page.evaluate(()=>window.output),previous,'Board build preserves exact existing emulator result');}
                else {await assertConsoleCleared(page);assert.equal(await page.evaluate(()=>window.output),null,'Firmware build did not run emulator');}
                assert(!requests.slice(start).some(href=>new URL(href).pathname.endsWith('/emulator.wasm')),'Separate board firmware build did not fetch emulator');
                const dest=join(evidence,item.id,variant);
                await mkdir(dest,{recursive:true});
                await Promise.all([
                    writeFile(join(dest,'lesson.c'),utf8(source)),writeFile(join(dest,'firmware.elf'),elf),
                    writeFile(join(dest,'firmware.uf2'),uf2),
                    writeFile(join(dest,'receipt.json'),JSON.stringify({identity,sourceHash,configHash,manifestHash,buildHash,target:identity.target,
                        profile:item.profile,kernelLinked:item.profile!=='model',
                        portAssemblySha256:manifest.pico2.profiles[item.profile].portAssemblySha256,
                        consoleStartPolicy:manifest.pico2.profiles[item.profile].consoleStartPolicy,
                        elfSha256:sha(elf),uf2Sha256:sha(uf2),
                        physicalExecutionVerified:false,observedIdentityFields:fields},null,2)+'\n')
                ]);
                if(variant==='baseline')baseline={elf,uf2,buildHash};
                else{
                    assert(!elf.equals(baseline.elf),'Named C edit changes ELF '+item.id);
                    assert(!uf2.equals(baseline.uf2),'Named C edit changes actual flash payload '+item.id);
                    assert.notEqual(buildHash,baseline.buildHash);
                }
            }
            if(offline&&options.afterLesson)await options.afterLesson({page,item,scenario,canonical,edited:makeEdit(canonical,item.edits),manifest,manifestHash});
            // Leaving/refilling the source must discard successfully built output.
            await page.locator('#code').fill(canonical);
            await assertUnavailable(page);
            console.log('PASS Pico 2 '+(offline?'fully offline':'local')+' firmware starter + named edit/download:',item.id,item.profile);
        }
        assert.deepEqual(manifest.pico2.scenarios,expectedScenarios,'Firmware manifest exactly covers named lesson matrix');
        assert.deepEqual(manifest.pico2.scenarioProfiles,expectedScenarioProfiles,'Each lesson uses exactly its qualified board profile');
        await writeFile(join(evidence,'manifest.json'),manifestBytes);
        await writeFile(join(evidence,'manifest-hash.txt'),manifestHash+'\n');
        if(offline){assert.deepEqual(external,[]);assert.deepEqual(errors,[]);return {manifestHash,lessons:matrix.length,artifacts:matrix.length*2};}

        const item=matrix[0];await open(item);
        await openDisclosure(page,'firmware-transfer');
        const instructions=await page.locator('#firmware-transfer').textContent();
        for(const phrase of [/BOOTSEL/,/USB host\/OTG/,/file manager/,/If it mounts/,/does not flash the board directly/,/not verified/,/DTR asserted/,/with no timeout/,/wait indefinitely/,/does not replay old output/,/without holding BOOTSEL/])
            assert.match(instructions,phrase,'Truthful Android BOOTSEL scope');
        const source=await page.locator('#code').inputValue();
        const runtimePath=manifest.pico2.profiles.actual.runtime;
        const assetURL=new URL('assets/'+runtimePath,base).href;
        const good=await page.request.get(assetURL);assert(good.ok());
        const asset=await good.body();
        const tampered=Buffer.from(asset);tampered[Math.floor(tampered.length/2)]^=1;
        // Transport corruption uses the real wrong bytes, never a fake
        // successful firmware. A mismatch must prevent every download.
        await page.route('**/assets/'+runtimePath,route=>route.fulfill({status:200,contentType:'application/octet-stream',body:tampered}));
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/integrity/i);await assertUnavailable(page);
        await page.unroute('**/assets/'+runtimePath);
        await page.route('**/assets/'+runtimePath,route=>route.fulfill({status:503,body:'unavailable'}));
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/HTTP 503/i);await assertUnavailable(page);
        await page.unroute('**/assets/'+runtimePath);
        const workerURL=new URL('pico2-worker.js?v='+manifestHash,base).href;
        const workerReply=await page.request.get(workerURL);assert(workerReply.ok());
        const workerBytes=await workerReply.body();workerBytes[workerBytes.length-1]^=1;
        await page.route('**/pico2-worker.js?*',route=>route.fulfill({status:200,contentType:'text/javascript',body:workerBytes}));
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/worker integrity/i);await assertUnavailable(page);
        await page.unroute('**/pico2-worker.js?*');

        await page.route('**/assets/manifest.json',async route=>{
            const response=await route.fetch();await route.fulfill({response,body:(await response.text())+' '});
        });
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/manifest changed/i);await assertUnavailable(page);
        await page.unroute('**/assets/manifest.json');
        // Reload is an explicit recovery from a changed manifest.
        await open(item);
        await page.locator('#code').fill(source+'\nthis is not C syntax.\n');
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/build failed/i);await assertUnavailable(page);
        assert((await page.locator('#firmware-diagnostics-output').textContent()).trim().length>0,'Actual C compiler diagnostic');
        await page.locator('#code').fill(source.replace('int main(void)','int absent_main(void)'));
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/build failed/i);await assertUnavailable(page);
        assert.match(await page.locator('#firmware-diagnostics-output').textContent(),/undefined|lesson_main/i,'Actual linker diagnostic');
        await page.locator('#code').fill(source);
        await page.locator('#run').click();
        await page.waitForFunction(()=>window.output!==null,{}, {timeout:35000});
        const consoleResult=await page.evaluate(()=>window.output);await assertConsole(page,consoleResult);
        // Hold a real worker asset request to exercise Stop and edit
        // cancellation deterministically, instead of racing a fast build.
        async function interruptBuild(action){
            let observe,release;const seen=new Promise(r=>observe=r),held=new Promise(r=>release=r);
            await page.route('**/assets/'+runtimePath,async route=>{
                observe();await held;
                try{await route.continue();}catch{/* Worker legitimately terminated. */}
            });
            try{
                await page.locator('#build-pico2').click();
                let timer;
                try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Board runtime request not observed')),15000);})]);}
                finally{clearTimeout(timer);}
                assert(await page.locator('#stop-pico2').isEnabled());
                await action();await assertUnavailable(page);
            }finally{release();await page.unroute('**/assets/'+runtimePath);}
        }
        await interruptBuild(()=>page.locator('#stop-pico2').click());
        assert.match(await page.locator('#firmware-status').textContent(),/stopped/i);
        assert.deepEqual(await page.evaluate(()=>window.output),consoleResult,'Board Stop preserves existing Console result');
        await assertConsole(page,consoleResult);
        await interruptBuild(()=>page.locator('#code').fill(source+'\n/* edited during a board build */\n'));
        await page.locator('#code').fill(source);
        await page.locator('#build-pico2').click();
        assert.match(await waitResult(page),/^Firmware built for the current draft\./);
        await openDisclosure(page,'firmware-artifacts');
        for(const width of [320,390,820,1440]){
            await page.setViewportSize({width,height:820});
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Board controls do not cause page overflow at '+width);
            assert(await page.locator('#download-uf2').isVisible());
        }
        for(const route of ['playground/','experiment/']){
            await page.goto(new URL(route,base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
            assert(!await page.locator('#firmware-controls').isVisible(),'Board target available only on qualified lessons');
        }
        // Direct real board worker: invalid qualification identity fails
        // closed even if the UI guard is bypassed by a malformed request.
        const invalid=await page.evaluate(async ({root,manifestHash,source})=>{
            const scriptUrl=new URL('pico2-worker.js?v='+manifestHash,root);
            async function invoke(input,url=scriptUrl){return new Promise((resolve,reject)=>{
                const worker=new Worker(url,{type:'module'});
                const timer=setTimeout(()=>{worker.terminate();reject(new Error('worker timeout'));},15000);
                worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};
                worker.onerror=error=>{clearTimeout(timer);worker.terminate();reject(new Error(error.message));};
                worker.postMessage(input);
            });}
            const request={protocol:1,runId:1,scenario:'ch1-first-run',mode:'freertos-browser',source,
                expectedManifestHash:manifestHash,baseUrl:root};
            const cases=[['mode',{...request,mode:'concept-model'}],['scenario',{...request,scenario:'ch1-unknown-lesson'}],
                ['wrong-requested-profile',{...request,profile:'actual-memory'}],['wrong-memory-profile',{...request,scenario:'ch15-static-or-dynamic-queue',profile:'actual'}],
                ['empty',{...request,source:''}],['oversize',{...request,source:' '.repeat(65537)+'x'}],
                ['protocol',{...request,protocol:999}],['manifest',{...request,expectedManifestHash:'0'.repeat(64)}],
                ['external-base',{...request,baseUrl:'https://unavailable.invalid/'}]];
            const results=Object.fromEntries(await Promise.all(cases.map(async ([name,input])=>[name,await invoke(input)])));
            // The deployed UI uses a verified Blob worker, so separately test
            // that its explicit base URL is mandatory and same-origin.
            const reply=await fetch(scriptUrl);if(!reply.ok)throw Error('Could not access board worker');
            const blob=URL.createObjectURL(new Blob([await reply.arrayBuffer()],{type:'text/javascript'}));
            try{
                results['blob-missing-base']=await invoke({...request,baseUrl:undefined},blob);
                results['blob-external-base']=await invoke({...request,baseUrl:'https://unavailable.invalid/'},blob);
            }finally{URL.revokeObjectURL(blob);}
            return results;
        },{root:base.href,manifestHash,source});
        const reasons={mode:/Unqualified Pico 2 lesson or mode mismatch/,scenario:/Unqualified Pico 2 lesson or mode mismatch/,
            'wrong-requested-profile':/Unqualified Pico 2 scenario\/profile mapping/,'wrong-memory-profile':/Unqualified Pico 2 scenario\/profile mapping/,
            empty:/Enter 1 to 65536 UTF-8 bytes/,oversize:/Enter 1 to 65536 UTF-8 bytes/,
            protocol:/Unsupported Pico 2 worker protocol/,manifest:/Asset manifest changed since editor load/,
            'external-base':/Invalid Pico 2 project base URL/,'blob-missing-base':/Blob worker requires a project base URL/,
            'blob-external-base':/Invalid Pico 2 project base URL/};
        assert.deepEqual(Object.keys(invalid).sort(),Object.keys(reasons).sort());
        for(const [name,result] of Object.entries(invalid)){
            assert(result.done&&typeof result.error==='string');assert(!result.uf2&&!result.elf);
            assert.match(result.error,reasons[name],name+' rejected for intended reason');
        }
        assert.equal(invalid.manifest.errorCode,'MANIFEST_MISMATCH');
        // A self-consistent but unqualified policy must fail closed even
        // when a direct worker caller hashes the altered manifest itself.
        for(const [mutate,reason,scenario='ch1-first-run'] of [
            [m=>{delete m.pico2.consoleStartPolicy;},/console start policy mismatch/],
            [m=>{m.pico2.profiles.actual.consoleStartPolicy='start-immediately';},/Invalid pinned Pico 2 build profile/],
            [m=>{m.pico2.scenarioProfiles['ch1-first-run']='actual-memory';},/Unqualified Pico 2 scenario\/profile mapping/],
            [m=>{delete m.pico2.scenarioProfiles['ch15-static-or-dynamic-queue'];},/Unqualified Pico 2 scenario\/profile mapping/,'ch15-static-or-dynamic-queue'],
            [m=>{m.pico2.scenarioProfiles['ch15-static-or-dynamic-queue']='actual';},/Unqualified Pico 2 scenario\/profile mapping/,'ch15-static-or-dynamic-queue'],
            [m=>{m.pico2.scenarioProfiles['ch15-static-or-dynamic-queue']='model';},/Unqualified Pico 2 scenario\/profile mapping/,'ch15-static-or-dynamic-queue'],
            [m=>{m.pico2.profiles['actual-memory'].staticAllocation=false;},/Invalid pinned Pico 2 build profile/,'ch15-static-or-dynamic-queue'],
            [m=>{m.pico2.profiles['actual-memory'].configSha256=m.pico2.profiles.actual.configSha256;},/Invalid pinned Pico 2 build profile|config integrity/i,'ch15-static-or-dynamic-queue']
        ]){
            const badManifest=structuredClone(manifest);mutate(badManifest);
            const body=Buffer.from(JSON.stringify(badManifest)),badHash=sha(body);
            await page.route('**/assets/manifest.json',route=>route.fulfill({status:200,contentType:'application/json',body}));
            try{
                const result=await page.evaluate(({root,source,badHash,scenario})=>new Promise((resolve,reject)=>{
                    const worker=new Worker(new URL('pico2-worker.js?v='+badHash,root),{type:'module'});
                    const timer=setTimeout(()=>{worker.terminate();reject(Error('policy worker timeout'));},15000);
                    worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};
                    worker.onerror=error=>{clearTimeout(timer);worker.terminate();reject(Error(error.message));};
                    worker.postMessage({protocol:1,runId:2,scenario,mode:'freertos-browser',source,
                        expectedManifestHash:badHash,baseUrl:root});
                }),{root:base.href,source,badHash,scenario});
                assert(result.done&&typeof result.error==='string'&&!result.uf2&&!result.elf);
                assert.match(result.error,reason);
            }finally{await page.unroute('**/assets/manifest.json');}
        }

        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
        console.log('PASS Pico 2 board worker integrity/mode/size/diagnostics, Stop/edit stale prevention, Console preservation, 320/390/820/1440, no external compile requests; physical hardware NOT TESTED');
    }finally{context.off('request',observeRequest);await page.close();}
}
