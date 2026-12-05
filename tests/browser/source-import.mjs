import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,openDisclosure,editorTools,setTheme} from './console.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex');
const port='kernel112/portable/GCC/RISC-V';
const defaultProfile='freertos-browser',modelProfile='concept-model',fastProfile='freertos-preemptive-200hz',memoryProfile='freertos-memory-100hz';
const expectedBrowser=p=>({
    compile:['-nostdinc',...(p.modeToken===modelProfile?['-I/headers','-I/model']:['-I/headers','-I/','-I/kernel112/include','-I/'+port]),'-c','/main.c','-o','/main.o'],
    link:['-melf32lriscv','--no-relax','--require-defined=_start','--require-defined=main','-T','/image.ld','-o','/out.elf',...p.objects.map(n=>'/'+n),'/main.o']
});
const expectedBoard=p=>({
    compile:['-nostdinc',...p.includePaths.map(path=>'-I'+path),'-Dmain=lesson_main','-c','/lesson.c','-o','/lesson.o'],
    link:['-melf32lriscv','--no-relax','-z','max-page-size=4096','--gc-sections','--require-defined=main','--require-defined=lesson_main',...p.wrapSymbols.map(n=>'--wrap='+n),'-T','/runtime.ld','/lesson.o','/runtime.o','-o','/firmware.elf']
});
function verifyCatalog(manifest){
    assert.deepEqual(manifest.buildCommands.browser,Object.fromEntries(Object.entries(manifest.profiles).map(([id,p])=>[id,expectedBrowser(p)])));
    assert.deepEqual(manifest.buildCommands.pico2,Object.fromEntries(Object.entries(manifest.pico2.profiles).map(([id,p])=>[id,expectedBoard(p)])));
}
function edit(source,name,value){
    const pattern=new RegExp('^#define '+name+' [0-9]+$','gm');
    assert.equal([...source.matchAll(pattern)].length,1,name);return source.replace(pattern,'#define '+name+' '+value);
}
async function ready(page,base,path,{offline=false}={}){
    const response=await page.goto(new URL(path,base).href,{waitUntil:'domcontentloaded'});
    assert(response?.ok());if(offline)assert(response.fromServiceWorker());
    await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');return page.locator('#code').inputValue();
}
async function openImport(page){await editorTools(page);await openDisclosure(page,'source-import');assert(await page.getByLabel('Choose local C file').isVisible());assert(await page.locator('#source-import-file').isVisible());}
async function pick(page,bytes,name='main.c'){
    await page.locator('#source-import-file').setInputFiles({name,mimeType:'text/x-c',buffer:Buffer.from(bytes)});
}
const selectedFiles=page=>page.locator('#source-import-file').evaluate(input=>Array.from(input.files,file=>file.name));
async function preview(page,text){
    await page.waitForFunction(()=>!document.querySelector('#source-import-review').hidden);
    assert.equal(await page.locator('#source-import-preview').textContent(),text);
    assert.equal((await selectedFiles(page)).length,1,'Native file picker still names selected local file while preview is pending');
    assert(await page.locator('#source-import-apply').isEnabled());
}
async function apply(page,text,{keyboard=false}={}){
    if(keyboard){await page.locator('#source-import-apply').focus();await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>document.activeElement.id),'source-import-file');}
    else await page.locator('#source-import-apply').click();assert.equal(await page.locator('#code').inputValue(),text);
    assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);
    assert.equal(await page.evaluate(()=>window.output),null,'Import is a normal source edit, not Run');
    await assertConsoleCleared(page);
    assert(await page.locator('#download-uf2').isDisabled());assert(await page.locator('#download-elf').isDisabled());
}
async function cancel(page){await page.locator('#source-import-cancel').click();assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);}
async function run(page,source,manifest,manifestHash){
    await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);
    assert.equal(r.status,1,JSON.stringify(r));assert.equal(r.error,0);assertSealedOutput(r);await assertConsole(page,r);
    const scenario=await page.locator('#scenario').inputValue(),profileId=await page.locator('#profile-select').inputValue(),p=manifest.profiles[profileId];
    const identity={protocol:1,scenario,mode:p.modeToken,profileId,sourceHash:sha(source),manifestHash,configHash:p.configSha256};
    assert.deepEqual(r.identity,identity);assert.equal(r.buildHash,sha(JSON.stringify(identity)));assert.equal(r.sourceHash,sha(source));assert.equal(r.profileId,profileId);assert.equal(r.kernelLinked,p.modeToken===defaultProfile);assert.deepEqual(r.linkedObjects,p.objects);
    return r;
}
async function download(page,id){
    const [d]=await Promise.all([page.waitForEvent('download'),page.locator('#'+id).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());
}
async function board(page,source,manifest,manifestHash,{evidence}={}){
    await openDisclosure(page,'hardware-tools');await page.locator('#build-pico2').click();
    await page.waitForFunction(()=>{const s=document.querySelector('#firmware-status').textContent;return s.startsWith('Firmware built for the current draft.')||s.includes('No UF2 is available.');},{},{timeout:65000});
    assert.match(await page.locator('#firmware-status').innerText(),/^Firmware built for the current draft\./);
    await openDisclosure(page,'firmware-artifacts');
    const fields=await page.locator('#firmware-identity > dt').evaluateAll(es=>Object.fromEntries(es.map(e=>[e.textContent,e.nextElementSibling.textContent])));
    const scenario=await page.locator('#scenario').inputValue(),mode=manifest.scenarios[scenario],profile=manifest.pico2.scenarioProfiles[scenario],cfg=manifest.pico2.profiles[profile];
    const identity={protocol:1,target:'rp2350-riscv',scenario,mode,profile,sourceHash:sha(source),manifestHash,configHash:cfg.configSha256};
    assert.equal(fields['Board profile'],profile);assert.equal(fields['Kernel linked'],profile==='model'?'No — standalone concept model':'Yes');assert.equal(fields['Physical execution'],'Not verified');
    assert.equal(fields['Submitted C SHA-256'],identity.sourceHash);assert.equal(fields['Runtime manifest SHA-256'],manifestHash);assert.equal(fields['Board configuration SHA-256'],identity.configHash);assert.equal(fields['Build identity SHA-256'],sha(JSON.stringify(identity)));
    const elf=await download(page,'download-elf'),uf2=await download(page,'download-uf2');assert.equal(sha(elf),fields['ELF SHA-256']);assert.equal(sha(uf2),fields['UF2 SHA-256']);
    assert.equal(elf.readUInt32LE(0),0x464c457f);assert.equal(elf.readUInt16LE(16),2);assert.equal(elf.readUInt16LE(18),243);assert.equal(uf2.readUInt32LE(28),0xe48bff57);assert.equal(uf2.readUInt32LE(512+28),0xe48bff5a);
    if(evidence){await mkdir(evidence,{recursive:true});await writeFile(join(evidence,'lesson.c'),source);await writeFile(join(evidence,'firmware.elf'),elf);await writeFile(join(evidence,'firmware.uf2'),uf2);await writeFile(join(evidence,'receipt.json'),JSON.stringify({identity,fields,physicalExecutionVerified:false},null,2)+'\n');}
    return {fields,elf,uf2};
}
async function manifestOf(page,base,{offline=false,release}={}){
    if(offline){
        const path='assets/manifest.json',file=release.files.find(f=>f.path===path);
        const bytes=Buffer.from(await page.evaluate(async ({url})=>{const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('Could not read saved manifest');return Array.from(new Uint8Array(await r.arrayBuffer()));},{url:new URL('releases/'+release.id+'/'+path,base).href}));
        assert.equal(sha(bytes),file.sha256);return {manifest:JSON.parse(bytes),hash:sha(bytes)};
    }
    const reply=await page.request.get(new URL('assets/manifest.json',base).href);assert(reply.ok());const bytes=await reply.body();return {manifest:JSON.parse(bytes),hash:sha(bytes)};
}
async function setup(page,manifest){
    await editorTools(page);
    const heading=page.locator('#setup-heading'),details=heading.locator('xpath=..');
    if(!await details.evaluate(e=>e.open))await heading.click();
    const profile=await page.locator('#profile-select').inputValue(),scenario=await page.locator('#scenario').inputValue();
    const bc=manifest.buildCommands.browser[profile],token=await page.locator('#hardware-tools').evaluate(e=>!e.hidden)?manifest.pico2.scenarioProfiles[scenario]:null,pc=manifest.buildCommands.pico2[token];
    for(const [id,argv] of [['browser-compile-arguments',bc.compile],['browser-link-arguments',bc.link],...(token?[['pico2-compile-arguments',pc.compile],['pico2-link-arguments',pc.link]]:[])]){
        const node=page.locator('#'+id);assert(await node.isVisible(),id);assert.equal(await node.textContent(),argv.join(' '));assert.equal(await node.evaluate(el=>el.isContentEditable),false);assert.equal(await node.evaluate(el=>el.tagName),'PRE');
    }
    const text=await page.locator('#config-files').innerText();
    assert(text.includes(profile));assert(text.includes(manifest.profiles[profile].configSha256));assert.match(text,/browser/i);
    if(token){assert(text.includes(manifest.pico2.profiles[token].configSha256));assert.match(text,/Pico 2|RP2350/i);}
    else {assert(!await page.locator('#pico2-compile-arguments').isVisible());assert(!await page.locator('#pico2-link-arguments').isVisible());}
}

// Independently invoke the real pinned TCC/ld factories with the *displayed*
// argv and exact imported source, configuration and object bytes. This
// checks raw ELF identity against the genuine workbench worker, not only a
// label that could agree with a separately incorrect manifest.
async function rebuildDisplayed(page,base,manifest,source,boardToken=null){
    const profileId=await page.locator('#profile-select').inputValue();
    const prefix=boardToken?'pico2':'browser';
    const compile=(await page.locator('#'+prefix+'-compile-arguments').textContent()).split(' ');
    const link=(await page.locator('#'+prefix+'-link-arguments').textContent()).split(' ');
    const raw=await page.evaluate(async({base,manifest,source,profileId,boardToken,compile,link})=>{
        const root=new URL(base),profile=boardToken?manifest.pico2.profiles[boardToken]:manifest.profiles[profileId];
        async function asset(name){
            const response=await fetch(new URL('assets/'+name,root));if(!response.ok)throw Error('Missing '+name);
            const bytes=new Uint8Array(await response.arrayBuffer()),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
            if(bytes.length!==manifest.assets[name].bytes||digest!==manifest.assets[name].sha256)throw Error('Wrong asset bytes '+name);
            return bytes;
        }
        async function factory(name){await asset(name);return (await import(new URL('assets/'+name+'?v='+manifest.assets[name].sha256,root))).default;}
        const diagnostics=[],options={noInitialRun:true,print:s=>diagnostics.push(String(s)),printErr:s=>diagnostics.push(String(s))};
        function write(FS,path,data){const dir=path.lastIndexOf('/');if(dir>0)FS.mkdirTree(path.slice(0,dir));FS.writeFile(path,data);}
        const cc=await (await factory('tcc-rv32.mjs'))({...options,wasmBinary:await asset('tcc-rv32.wasm')});
        let sources;
        if(boardToken){for(const [path,text] of Object.entries(JSON.parse(new TextDecoder().decode(await asset(profile.headers)))))write(cc.FS,path,text);}
        else {
            sources=JSON.parse(new TextDecoder().decode(await asset('sources.json')));
            const actual=profile.modeToken==='freertos-browser';
            for(const [path,text] of Object.entries(sources))if(path.endsWith('.h')&&(path.startsWith('/headers/')||(actual&&path.startsWith('/kernel112/'))||(!actual&&path==='/model/lab_model.h')))write(cc.FS,path,text);
            if(actual)write(cc.FS,'/FreeRTOSConfig.h',sources[profile.configPath]);
        }
        const input=boardToken?'/lesson.c':'/main.c',object=boardToken?'/lesson.o':'/main.o';write(cc.FS,input,source);
        if(cc.callMain(compile))throw Error('Displayed compile argv failed: '+diagnostics.join('\n'));
        const ld=await (await factory('ld.mjs'))({...options,wasmBinary:await asset('ld-new.wasm')});
        if(boardToken){write(ld.FS,'/runtime.ld',await asset(profile.script));write(ld.FS,'/runtime.o',await asset(profile.runtime));}
        else {write(ld.FS,'/image.ld',sources['/image.ld']);for(const name of profile.objects)write(ld.FS,'/'+name,await asset(name));}
        write(ld.FS,object,cc.FS.readFile(object));if(ld.callMain(link))throw Error('Displayed link argv failed: '+diagnostics.join('\n'));
        return Array.from(ld.FS.readFile(boardToken?'/firmware.elf':'/out.elf'));
    },{base:base.href,manifest,source,profileId,boardToken,compile,link});
    return Buffer.from(raw);
}
function mixedEncoding(text){let n=0;return Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(text.replace(/\n/g,()=>n++%2?'\r':'\r\n'),'utf8')]);}
async function snapshot(page){return {source:await page.locator('#code').inputValue(),result:await page.evaluate(()=>window.output),stdout:await page.locator('#stdout').textContent(),profile:await page.locator('#profile-select').inputValue(),scenario:await page.locator('#scenario').inputValue(),board:await page.locator('#download-uf2').isEnabled(),firmware:await page.locator('#firmware-status').textContent()};}
async function holdRead(page,name){
    await page.evaluate(name=>{
        const original=File.prototype.arrayBuffer;
        window.__qaRead={began:false,finished:false};
        File.prototype.arrayBuffer=async function(){
            if(this.name!==name)return original.call(this);
            window.__qaRead.began=true;await new Promise(resolve=>window.__qaRead.release=resolve);
            const bytes=await original.call(this);window.__qaRead.finished=true;return bytes;
        };
        window.__qaFinishRead=()=>{File.prototype.arrayBuffer=original;window.__qaRead.release();};
    },name);
    return {
        async started(){await page.waitForFunction(()=>window.__qaRead?.began&&typeof window.__qaRead.release==='function');assert.deepEqual(await selectedFiles(page),[name],'Native file picker retains filename during actual pending read');},
        async finish(){await page.evaluate(()=>window.__qaFinishRead());await page.waitForFunction(()=>window.__qaRead.finished);await page.waitForTimeout(30);}
    };
}
async function withHeldAsset(page,pattern,action){
    let observed,release;const seen=new Promise(r=>observed=r),held=new Promise(r=>release=r);
    await page.route(pattern,async route=>{observed();await held;try{await route.continue();}catch{}});
    try{await action(async()=>{let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Real held build asset was not requested')),15000);})]);}finally{clearTimeout(timer);}});}
    finally{release();await page.unroute(pattern);}
}

export async function runSourceImportTests(browser,base){
    const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const page=await context.newPage(),external=[],errors=[],workers=[];
    context.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});
    page.on('pageerror',e=>errors.push(String(e)));page.on('worker',w=>workers.push(w.url()));
    const evidenceRoot=process.env.SOURCE_IMPORT_EVIDENCE_DIR?resolve(process.env.SOURCE_IMPORT_EVIDENCE_DIR):null;
    try{
        const original=await ready(page,base,'chapters/01/first-run/'),{manifest,hash}=await manifestOf(page,base);
        verifyCatalog(manifest);await setup(page,manifest);
        const initial=await run(page,original,manifest,hash),initialBoard=await board(page,original,manifest,hash);
        await assertConsole(page,initial);await openImport(page);
        const edited=edit(original,'READING_BASE',263)+'\n/* Learner note: café α, exact imported UTF-8. */\n';
        const bytes=mixedEncoding(edited),before=await snapshot(page),workerCount=workers.length;
        await pick(page,bytes,'lesson-é.C');await preview(page,edited);assert.deepEqual(await selectedFiles(page),['lesson-é.C']);
        assert.match(await page.locator('#source-import-status').innerText(),/BOM/i);assert.match(await page.locator('#source-import-status').innerText(),/line endings|CRLF|LF/i);
        assert.deepEqual(await snapshot(page),before,'Selection/preview never applies the file');assert.equal(workers.length,workerCount,'No build or run triggered by local file preview');
        await cancel(page);assert.deepEqual(await snapshot(page),before);assert.equal(workers.length,workerCount);
        // Native input was cleared; choosing the exact same filename again
        // must reliably produce a new preview, not require another file.
        await pick(page,bytes,'lesson-é.C');await preview(page,edited);assert.deepEqual(await selectedFiles(page),['lesson-é.C']);await cancel(page);
        // A normal cancelled picker never erases the current draft/result.
        await page.locator('#source-import-file').setInputFiles([]);assert.deepEqual(await snapshot(page),before);
        for(const [name,value,reason] of [
            ['bad.zip',Buffer.from(edited),/\.c|C file/i],['empty.c',Buffer.alloc(0),/empty|1.*65,?536|size/i],
            ['whitespace.c',Buffer.from(' \r\n\t'),/empty|blank|whitespace|no source text/i],
            ['invalid-utf8.c',Buffer.from([0x63,0xc0,0x80,0x0a]),/UTF-8|encoding/i],
            ['binary.c',Buffer.from([0x63,0,0x0a]),/binary|control|NUL/i],
            ['control.c',Buffer.from([0x63,0x01,0x0a]),/binary|control/i],
            ['too-large.c',Buffer.alloc(65537,0x61),/65,?536|size|large/i],
        ]){
            await pick(page,value,name);await page.waitForFunction(reason=>new RegExp(reason,'i').test(document.querySelector('#source-import-status').textContent),reason.source).catch(async error=>{throw Error(name+': '+await page.locator('#source-import-status').textContent(),{cause:error});});
            assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);assert.deepEqual(await snapshot(page),before,name+' rejected without changing state');
        }
        // Exact raw byte limit before decoding, including BOM. Observe an
        // actual File.arrayBuffer call: oversized input must not be read.
        await page.evaluate(()=>{const original=File.prototype.arrayBuffer;window.__qaReads=[];File.prototype.arrayBuffer=function(){window.__qaReads.push(this.name);return original.call(this);};window.__qaRestoreRead=()=>File.prototype.arrayBuffer=original;});
        try{
            const suffix='\n/*'+ 'x'.repeat(65536-3-Buffer.byteLength(edited)-5) +'*/';
            const boundary=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(edited+suffix)]);
            assert.equal(boundary.length,65536);
            await pick(page,boundary,'limit.c');await preview(page,edited+suffix);await cancel(page);
            await pick(page,Buffer.concat([boundary,Buffer.from('x')]),'one-over.c');await page.waitForFunction(()=>/65,?536|size|large/i.test(document.querySelector('#source-import-status').textContent));
            assert.deepEqual(await page.evaluate(()=>window.__qaReads),['limit.c']);
        }finally{await page.evaluate(()=>window.__qaRestoreRead());}
        // Real local selection whose read fails or reports the wrong length.
        await page.evaluate(()=>{const original=File.prototype.arrayBuffer;File.prototype.arrayBuffer=function(){if(this.name==='unreadable.c')return Promise.reject(Error('QA read failure'));if(this.name==='short.c')return Promise.resolve(new ArrayBuffer(1));return original.call(this);};window.__qaRestoreRead=()=>File.prototype.arrayBuffer=original;});
        try{
            for(const name of ['unreadable.c','short.c']){await pick(page,bytes,name);await page.waitForFunction(()=>/read|size|length|file/i.test(document.querySelector('#source-import-status').textContent)&&!/Reading/i.test(document.querySelector('#source-import-status').textContent));assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);assert.deepEqual(await snapshot(page),before);}
        }finally{await page.evaluate(()=>window.__qaRestoreRead());}
        const inert=edited+'\n/* <img src="https://example.invalid/local-file" onerror="window.__qaFileHtml=true"> */\n';
        await pick(page,Buffer.from(inert),'inert-<b>.c');await preview(page,inert);assert.equal(await page.locator('#source-import-preview img').count(),0);assert.equal(await page.evaluate(()=>window.__qaFileHtml),undefined);await cancel(page);
        // One initial BOM is normalized, not arbitrary U+FEFF characters.
        await pick(page,Buffer.concat([Buffer.from([0xef,0xbb,0xbf,0xef,0xbb,0xbf]),Buffer.from(edited)]),'double-bom.c');await preview(page,'\ufeff'+edited);await cancel(page);
        await pick(page,mixedEncoding(original),'same.c');await page.waitForFunction(()=>/same|identical|already/i.test(document.querySelector('#source-import-status').textContent));
        assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);assert.deepEqual(await snapshot(page),before);
        // Explicit Replace only; old artifacts and Console must be gone.
        await pick(page,bytes,'lesson-é.C');await preview(page,edited);await apply(page,edited,{keyboard:true});
        assert.equal(workers.length,workerCount);assert(await page.locator('#restore-draft').isVisible());assert(await page.locator('#run').isEnabled());
        const imported=await run(page,edited,manifest,hash);assert.deepEqual(imported.events.filter(e=>e[0]===20),[0,4,8,12].map((t,i)=>[20,i+1,t,263+i]));assert.match(imported.stdout,/Sensor reading 1: tick 0, value 263/);assert.notEqual(imported.elfHash,initial.elfHash);
        await setup(page,manifest);assert.equal(sha(await rebuildDisplayed(page,base,manifest,edited)),imported.elfHash);
        const importedBoard=await board(page,edited,manifest,hash,{evidence:evidenceRoot&&join(evidenceRoot,'actual')});assert.notEqual(importedBoard.fields['UF2 SHA-256'],initialBoard.fields['UF2 SHA-256']);
        assert.equal(sha(await rebuildDisplayed(page,base,manifest,edited,'actual')),importedBoard.fields['ELF SHA-256']);
        await assertConsole(page,imported);
        await editorTools(page);const zipped=readZip(await download(page,'download-bundle'));assert.equal(zipped.get('main.c'),edited);assert.equal(sha(zipped.get('runtime-manifest.json')),hash);
        const sourceDownload=await download(page,'download-source');assert.equal(sourceDownload.toString(),edited);
        await page.locator('#restore-draft').click();assert.equal(await page.locator('#code').inputValue(),original);assert.equal(await page.evaluate(()=>window.output),null);assert(await page.locator('#download-uf2').isDisabled());
        // A pending local read cannot overwrite a later editor edit; a
        // newer choice wins over a delayed older File.arrayBuffer.
        await openImport(page);
        let read=await holdRead(page,'slow-cancel.c');await pick(page,bytes,'slow-cancel.c');await read.started();await cancel(page);await read.finish();
        assert(!await page.locator('#source-import-review').isVisible());assert.equal(await page.locator('#code').inputValue(),original);
        read=await holdRead(page,'slow-draft.c');await pick(page,bytes,'slow-draft.c');await read.started();
        const manual=edit(original,'READING_BASE',47);await page.locator('#code').fill(manual);await read.finish();
        assert.equal(await page.locator('#code').inputValue(),manual);assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);
        read=await holdRead(page,'older.c');await pick(page,bytes,'older.c');await read.started();
        const newer=edit(original,'READING_BASE',283);await pick(page,Buffer.from(newer),'newer.c');await preview(page,newer);await read.finish();await preview(page,newer);assert.deepEqual(await selectedFiles(page),['newer.c']);await apply(page,newer);
        await pick(page,bytes,'restore-preview.c');await preview(page,edited);await page.locator('#restore-draft').click();assert.equal(await page.locator('#code').inputValue(),manual);assert(!await page.locator('#source-import-review').isVisible());
        // A visible preview is invalidated by a later edit or Reset.
        await pick(page,bytes,'stale-preview.c');await preview(page,edited);await page.locator('#code').fill(manual);assert(!await page.locator('#source-import-review').isVisible());
        await pick(page,bytes,'reset-preview.c');await preview(page,edited);await page.locator('#reset').click();assert.equal(await page.locator('#code').inputValue(),original);assert(!await page.locator('#source-import-review').isVisible());
        await page.locator('#restore-draft').click();assert.equal(await page.locator('#code').inputValue(),manual);
        // Confirmation during a live real run/firmware build cancels it;
        // merely selecting/previewing a file does not.
        await openImport(page);const queueObject=manifest.profiles[defaultProfile].objects.find(n=>n.endsWith('queue.o'));
        await withHeldAsset(page,'**/assets/'+queueObject,async waiting=>{
            await page.locator('#run').click();await waiting();assert(await page.locator('#stop').isEnabled());
            await pick(page,bytes,'running.c');await preview(page,edited);assert(await page.locator('#stop').isEnabled());await apply(page,edited);assert(!await page.locator('#stop').isVisible());
        });await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>window.output),null);
        const holdRuntime=manifest.pico2.profiles.actual.runtime;
        await openDisclosure(page,'hardware-tools');
        await withHeldAsset(page,'**/assets/'+holdRuntime,async waiting=>{
            await page.locator('#build-pico2').click();await waiting();assert(await page.locator('#stop-pico2').isEnabled());
            await pick(page,Buffer.from(newer),'building.c');await preview(page,newer);assert(await page.locator('#stop-pico2').isEnabled());await apply(page,newer);
        });await page.waitForTimeout(300);assert(await page.locator('#download-uf2').isDisabled());
        // Actual invalid source is accepted as text, not auto-compiled;
        // later explicit Run produces real compiler and linker diagnostics.
        for(const [sourceText,reason] of [[original+'\n#error local_import_intentional\n',/local_import_intentional/],[original.replace('int main(void)','int not_main(void)'),/undefined|main/i]]){
            assert.notEqual(sourceText,original);await pick(page,Buffer.from(sourceText),'invalid-program.c');await preview(page,sourceText);await apply(page,sourceText);
            await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const r=await page.evaluate(()=>window.output);assert.equal(typeof r.error,'string');assert.match(r.diagnostics.join('\n'),reason);assert(!r.events);await assertConsoleCleared(page);
        }
        await pick(page,bytes,'persist.c');await preview(page,edited);await apply(page,edited);
        await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#code').inputValue(),edited);assert.equal(await page.evaluate(()=>window.output),null);
        assert(await page.locator('#code').isVisible());
        // Browser profile change leaves source fixed but invalidates pending
        // import; fixed board setup remains independent of browser profile.
        const quant=await ready(page,base,'chapters/05/tick-quantization/');await setup(page,manifest);
        const fixedBoard=await page.locator('#pico2-link-arguments').textContent();await openImport(page);
        read=await holdRead(page,'slow-profile.c');const quantEdit=edit(quant,'REQUEST_MS',55);
        await pick(page,Buffer.from(quantEdit),'slow-profile.c');await read.started();await page.locator('#profile-select').selectOption(fastProfile);await read.finish();
        assert.equal(await page.locator('#code').inputValue(),quant);assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);await setup(page,manifest);
        assert.equal(await page.locator('#pico2-link-arguments').textContent(),fixedBoard);await openImport(page);
        await pick(page,Buffer.from(quantEdit),'quant.c');await preview(page,quantEdit);await apply(page,quantEdit);assert.equal(await page.locator('#profile-select').inputValue(),fastProfile);
        const alt=await run(page,quantEdit,manifest,hash);assert.match(alt.stdout,/Tick rate: 200 Hz/);assert.match(alt.stdout,/55 ms -> 11 ticks/);
        await setup(page,manifest);assert.equal(sha(await rebuildDisplayed(page,base,manifest,quantEdit)),alt.elfHash);
        // Playground drafts are separately scoped by scenario/mode and
        // never alter the imported canonical lesson draft.
        await ready(page,base,'playground/');const scenario=page.locator('#scenario');await scenario.selectOption('ch1-first-run');
        assert.equal(await page.locator('#code').inputValue(),original);assert.notEqual(await page.locator('#code').inputValue(),edited);await setup(page,manifest);await openImport(page);
        read=await holdRead(page,'slow-scenario.c');await pick(page,bytes,'slow-scenario.c');await read.started();
        await scenario.selectOption('ch6-ready-list-model');const model=await page.locator('#code').inputValue();await read.finish();assert(!await page.locator('#source-import-review').isVisible());assert.deepEqual(await selectedFiles(page),[]);assert.equal(await page.locator('#code').inputValue(),model);
        const modelEdit=edit(edit(model,'A_PRIORITY',3),'H_PRIORITY',1);
        await setup(page,manifest);await openImport(page);await pick(page,mixedEncoding(modelEdit),'logical-model.c');await preview(page,modelEdit);await apply(page,modelEdit);
        const mr=await run(page,modelEdit,manifest,hash);assert.equal(mr.kernelLinked,false);assert.match(mr.stdout,/Decision 0 selected: A p3/);await setup(page,manifest);assert.equal(sha(await rebuildDisplayed(page,base,manifest,modelEdit)),mr.elfHash);
        await scenario.selectOption('ch1-first-run');assert.equal(await page.locator('#code').inputValue(),original);await openImport(page);const playEdit=edit(original,'READING_BASE',119);
        await pick(page,Buffer.from(playEdit),'playground.c');await preview(page,playEdit);await apply(page,playEdit);await scenario.selectOption('ch6-ready-list-model');assert.equal(await page.locator('#code').inputValue(),modelEdit);
        await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');await scenario.selectOption('ch1-first-run');assert.equal(await page.locator('#code').inputValue(),playEdit);await scenario.selectOption('ch6-ready-list-model');assert.equal(await page.locator('#code').inputValue(),modelEdit);
        assert.equal(await ready(page,base,'chapters/01/first-run/'),edited);
        // Actual model and memory board configurations, not browser setup
        // masquerading as a hardware target. Derive raw ELF with displayed
        // argv using real fixed profile assets, compare worker bytes.
        const modelStarter=await ready(page,base,'chapters/06/ready-list-model/');assert.equal(modelStarter,model);await openImport(page);await pick(page,Buffer.from(modelEdit),'model.c');await preview(page,modelEdit);await apply(page,modelEdit);
        const modelRun=await run(page,modelEdit,manifest,hash);assert.equal(modelRun.kernelLinked,false);await setup(page,manifest);
        const modelBoard=await board(page,modelEdit,manifest,hash,{evidence:evidenceRoot&&join(evidenceRoot,'model')});assert.equal(sha(await rebuildDisplayed(page,base,manifest,modelEdit,'model')),modelBoard.fields['ELF SHA-256']);await assertConsole(page,modelRun);
        const memory=await ready(page,base,'chapters/15/static-or-dynamic-queue/'),memoryEdit=edit(memory,'USE_STATIC',1);
        await openImport(page);await pick(page,Buffer.from(memoryEdit),'memory.c');await preview(page,memoryEdit);await apply(page,memoryEdit);assert.equal(await page.locator('#profile-select').inputValue(),memoryProfile);
        const memRun=await run(page,memoryEdit,manifest,hash);assert.match(memRun.stdout,/Queue allocation: static/);await setup(page,manifest);assert.equal(sha(await rebuildDisplayed(page,base,manifest,memoryEdit)),memRun.elfHash);
        const memBoard=await board(page,memoryEdit,manifest,hash,{evidence:evidenceRoot&&join(evidenceRoot,'actual-memory')});assert.equal(sha(await rebuildDisplayed(page,base,manifest,memoryEdit,'actual-memory')),memBoard.fields['ELF SHA-256']);await assertConsole(page,memRun);
        // Exhaustively inspect the current fixed catalog in all selectable
        // browser profiles; prior setup/board mapping must not leak.
        for(const route of ['chapters/04/equal-priority-time-slicing/','chapters/04/preemption-at-a-release/','chapters/13/timer-callback-under-load/']){
            await ready(page,base,route);const options=await page.locator('#profile-select option').evaluateAll(es=>es.map(e=>e.value));
            for(const p of options){if(await page.locator('#profile-select').inputValue()!==p)await page.locator('#profile-select').selectOption(p);await setup(page,manifest);}
        }
        await ready(page,base,'chapters/01/first-run/');await setup(page,manifest);await openImport(page);await pick(page,bytes,'mobile.c'); // identical; choose a different file for preview
        await page.waitForFunction(()=>/same|identical|already/i.test(document.querySelector('#source-import-status').textContent));
        await pick(page,Buffer.from(newer),'mobile-preview.c');await preview(page,newer);
        for(const width of [320,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Import/setup overflow '+width);assert(await page.locator('#source-import-apply').isVisible());assert(await page.locator('#source-import-cancel').isVisible());}
        await setTheme(page,'dark');await page.setViewportSize({width:320,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await cancel(page);
        // A self-hashed manifest can still be an inconsistent toolchain
        // description. Real worker and editor must fail closed before
        // compilation, not silently trust the altered display metadata.
        async function badWorker(boardMode,bad){
            const body=Buffer.from(JSON.stringify(bad)),badHash=sha(body);await page.route('**/assets/manifest.json',route=>route.fulfill({status:200,contentType:'application/json',body}));
            try{
                const result=await page.evaluate(({url,root,source,badHash,boardMode})=>new Promise((resolve,reject)=>{
                    const worker=new Worker(url,{type:'module'}),timer=setTimeout(()=>{worker.terminate();reject(Error('Build command validation worker timeout'));},30000);
                    worker.onmessage=({data})=>{if(data.done){clearTimeout(timer);worker.terminate();resolve(data);}};worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};
                    worker.postMessage({protocol:1,runId:48,scenario:'ch1-first-run',mode:'freertos-browser',profileId:'freertos-browser',source,expectedManifestHash:badHash,baseUrl:root});
                }),{url:new URL((boardMode?'pico2-worker.js':'worker.js')+'?v='+badHash,base).href,root:base.href,source:original,badHash,boardMode});
                assert(result.done&&typeof result.error==='string');assert.match(result.error,/build (?:command|argument)|compiler.*linker|argv/i);assert(!result.events&&!result.elf&&!result.uf2);
            }finally{await page.unroute('**/assets/manifest.json');}
        }
        const changedBrowser=structuredClone(manifest);changedBrowser.buildCommands.browser[defaultProfile].compile.unshift('-DQA_FORGED=1');await badWorker(false,changedBrowser);
        const changedBoard=structuredClone(manifest);changedBoard.buildCommands.pico2.actual.link=changedBoard.buildCommands.pico2.actual.link.filter(s=>s!=='--require-defined=lesson_main');await badWorker(true,changedBoard);
        const guestBytes=Buffer.from(JSON.stringify(changedBrowser));
        await page.route('**/assets/manifest.json',route=>route.fulfill({status:200,contentType:'application/json',body:guestBytes}));
        try{
            await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#retry')&&!document.querySelector('#retry').hidden);
            assert(await page.locator('#run').isDisabled());assert(await page.locator('#build-pico2').isDisabled());assert(await page.locator('#download-uf2').isDisabled());assert.equal(await page.evaluate(()=>window.output),null);
            assert.equal(await page.locator('#browser-compile-arguments').count(),0,'Do not show false guest arguments');
        }finally{await page.unroute('**/assets/manifest.json');}
        const boardBytes=Buffer.from(JSON.stringify(changedBoard)),boardHash=sha(boardBytes);
        await page.route('**/assets/manifest.json',route=>route.fulfill({status:200,contentType:'application/json',body:boardBytes}));
        try{
            await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
            await editorTools(page);const h=page.locator('#setup-heading');if(!await h.locator('xpath=..').evaluate(e=>e.open))await h.click();
            assert.equal(await page.locator('#browser-compile-arguments').textContent(),expectedBrowser(manifest.profiles[defaultProfile]).compile.join(' '));
            assert.equal(await page.locator('#pico2-compile-arguments').count(),0,'Do not show false board arguments');assert.equal(await page.locator('#pico2-link-arguments').count(),0);
            assert(await page.locator('#build-pico2').isDisabled());assert(await page.locator('#download-uf2').isDisabled());
            const legitimate=await run(page,edited,changedBoard,boardHash);assert.match(legitimate.stdout,/value 263/);
        }finally{await page.unroute('**/assets/manifest.json');}
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
        console.log('PASS local UTF-8 C import, validation/cancel/race/replace, current real compiler and board artifacts, exact displayed argv reconstruction, profile/scenario/route storage and forged setup fail-closed');
    }finally{await context.close();}

    // Browser with storage unavailable must retain only the page-memory
    // draft and previous draft, warn truthfully, and still execute C.
    const noStorage=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    try{
        await noStorage.addInitScript(()=>{
            const get=Storage.prototype.getItem,set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
            const denied=k=>String(k).startsWith('freertos-lab:draft:');
            Storage.prototype.getItem=function(k){if(denied(k))throw new DOMException('QA disabled draft storage','SecurityError');return get.call(this,k);};
            Storage.prototype.setItem=function(k,v){if(denied(k))throw new DOMException('QA disabled draft storage','SecurityError');return set.call(this,k,v);};
            Storage.prototype.removeItem=function(k){if(denied(k))throw new DOMException('QA disabled draft storage','SecurityError');return remove.call(this,k);};
        });
        const page=await noStorage.newPage(),source=await ready(page,base,'chapters/01/first-run/'),{manifest,hash}=await manifestOf(page,base),draft=edit(source,'READING_BASE',157);
        await openImport(page);await pick(page,Buffer.from(draft),'memory-only.c');await preview(page,draft);await apply(page,draft);assert.match(await page.locator('#draft-status').innerText(),/Storage is unavailable.*memory/i);
        const r=await run(page,draft,manifest,hash);assert.match(r.stdout,/value 157/);
        await page.locator('#restore-draft').click();assert.equal(await page.locator('#code').inputValue(),source);
        await openImport(page);await pick(page,Buffer.from(draft),'no-store.c');await preview(page,draft);await apply(page,draft);
        await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#code').inputValue(),source);
        console.log('PASS source import storage-unavailable memory/restore and genuine execution, no false persistence');
    }finally{await noStorage.close();}
}

// Runs inside the existing saved-release proof, after actual browser
// network is denied and local origin transport is cut by the caller.
export async function runOfflineSourceImportTests(context,base,release){
    const page=await context.newPage();await page.setViewportSize({width:320,height:820});
    try{
        assert.equal(await page.evaluate(()=>navigator.onLine),false);
        const original=await ready(page,base,'chapters/01/first-run/',{offline:true}),{manifest,hash}=await manifestOf(page,base,{offline:true,release});
        verifyCatalog(manifest);await setup(page,manifest);await openImport(page);
        const edited=edit(original,'READING_BASE',209)+'\n/* Local offline file: café. */\n';
        await pick(page,mixedEncoding(edited),'offline.C');await preview(page,edited);assert.equal(await page.locator('#code').inputValue(),original);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await apply(page,edited);
        const actual=await run(page,edited,manifest,hash);assert.match(actual.stdout,/Sensor reading 1: tick 0, value 209/);await setup(page,manifest);
        const evidence=process.env.SOURCE_IMPORT_EVIDENCE_DIR?join(resolve(process.env.SOURCE_IMPORT_EVIDENCE_DIR),'offline-actual'):undefined;
        const built=await board(page,edited,manifest,hash,{evidence});assert.equal(built.fields['Submitted C SHA-256'],sha(edited));await assertConsole(page,actual);
        const reload=await page.reload({waitUntil:'domcontentloaded'});assert(reload.ok()&&reload.fromServiceWorker());await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');assert.equal(await page.locator('#code').inputValue(),edited);assert.equal(await page.evaluate(()=>window.output),null);
        await editorTools(page);await page.locator('#reset').click();assert.equal(await page.locator('#code').inputValue(),original);
        console.log('PASS fully offline mobile file import/confirmation, exact UTF-8 source/run and separate real current-source Pico 2 UF2, persisted reload');
    }finally{await page.close();}
}
