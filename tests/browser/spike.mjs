import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,relative} from 'node:path';
import {chromium} from 'playwright';
import {runCourseTests} from './course.mjs';
import {runPico2FirmwareTests} from './pico2-firmware.mjs';
import {runCh23Tests} from './ch23.mjs';
import {runCh45Tests} from './ch45.mjs';
import {runCh67Tests} from './ch67.mjs';
import {runCh89Tests} from './ch89.mjs';
import {runCh1011Tests} from './ch1011.mjs';
import {runCh1213Tests} from './ch1213.mjs';
import {runCh14Tests} from './ch14.mjs';
import {runElfSegmentsTests} from './elf-segments.mjs';
import {runCh15Tests} from './ch15.mjs';
import {runCh16Tests} from './ch16.mjs';
import {runSourceImportTests} from './source-import.mjs';
import {runConsoleTests,assertConsole,assertConsoleCleared,showTrace,editorTools,assertSealedOutput} from './console.mjs';

// Exercise the static project subpath, not merely the web server root.
// BASE_URL allows exactly the same browser assertions on GitHub Pages.
// Test the exact staged publication when SITE_DIR is supplied. Legacy local
// source-only regression remains available with explicit SITE_DIR=site.
const root=resolve(process.env.SITE_DIR || 'site');
const basePath='/FreeRTOS-lab/';
let server;
let base=process.env.BASE_URL;
if(!base){
    const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.o':'application/octet-stream','.md':'text/plain','.gz':'application/gzip','.xz':'application/x-xz','.woff2':'font/woff2','.svg':'image/svg+xml'};
    server=createServer(async(req,res)=>{
        try{
            const path=new URL(req.url,'http://localhost').pathname;
            if(!path.startsWith(basePath)){res.writeHead(404).end();return;}
            let file=resolve(root,decodeURIComponent(path.slice(basePath.length)||'index.html'));
            if(relative(root,file).startsWith('..')){res.writeHead(404).end();return;}
            if((await stat(file)).isDirectory())file=resolve(file,'index.html');
            if(!(await stat(file)).isFile()){res.writeHead(404).end();return;}
            res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
            res.end(await readFile(file));
        }catch{res.writeHead(404).end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base=`http://127.0.0.1:${server.address().port}${basePath}`;
}
const url=new URL(base.endsWith('/')?base:base+'/');
let browser;
try{
    browser=await chromium.launch({
        ...(process.env.PLAYWRIGHT_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE}:{}),
        headless:true,args:['--no-sandbox']
    });
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:800}});
    const external=[],outsidePath=[],pageErrors=[];
    page.on('request',request=>{
        const requested=new URL(request.url());
        if(requested.protocol==='blob:'||requested.protocol==='data:')return;
        if(requested.origin!==url.origin)external.push(request.url());
        else if(!requested.pathname.startsWith(url.pathname)&&requested.pathname!=='/favicon.ico')outsidePath.push(request.url());
    });
    page.on('pageerror',error=>pageErrors.push(String(error)));
    await page.goto(new URL('experiment/',url).href);
    await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
    assert.equal(await page.evaluate(()=>crossOriginIsolated),false,'Pages-compatible no COOP/COEP');
    const selector=page.locator('#scenario'),editor=page.locator('#code'),status=page.locator('#status');
    async function select(name){await selector.selectOption(name);assert.equal(await status.innerText(),'Ready');}
    async function reset(){await editorTools(page);await page.click('#reset');assert.equal(await status.innerText(),'Ready');}
    async function run(){
        await page.click('#run');
        await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});
        const result=await page.evaluate(()=>window.output);
        assert.equal(result.protocol,1);
        assert(Number.isSafeInteger(result.sequence));
        await assertConsole(page,result);
        await showTrace(page);
        return result;
    }
    function checkpoint(result){return result.events.filter(e=>e[0]===10).map(e=>e[2]);}
    function receive(result){return result.events.filter(e=>e[0]===2);}
    async function edit(source){await editor.fill(source);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}

    // Complete two-task app: genuine queue values, increasing local counters.
    assert.equal(await selector.inputValue(),'starter');
    const starterSource=await editor.inputValue();
    const starter=await run();
    assert.equal(starter.status,0);
    assert.equal(starter.stepCount,starter.stepLimit);
    assert.deepEqual(receive(starter).slice(0,3),[[2,2,1,37],[2,2,2,38],[2,2,3,39]]);
    assert.match(await page.locator('#result').innerText(),/First recorded receive value: 37/);
    assert(starter.stdout.startsWith('receive 1: 37\nreceive 2: 38\nreceive 3: 39\n'));
    const starterEdited=starterSource.replace('37+count++','53+count++');
    assert.notEqual(starterEdited,starterSource);
    await edit(starterEdited);
    const editedStarter=await run();
    assert.deepEqual(receive(editedStarter).slice(0,3),[[2,2,1,53],[2,2,2,54],[2,2,3,55]]);
    assert(editedStarter.stdout.startsWith('receive 1: 53\nreceive 2: 54\nreceive 3: 55\n'));
    assert.notEqual(starter.buildHash,editedStarter.buildHash);
    assert.notEqual(starter.elfHash,editedStarter.elfHash);
    assert.notEqual(starter.sourceHash,editedStarter.sourceHash);
    console.log('PASS actual queue starter 37,38,39 -> edited 53,54,55; partial capture at',starter.stepCount,'steps');

    // Actual kernel inheritance/queue/delay/local-state invariant. Compare
    // the independent native test, not an expected trace from the UI.
    await select('reference');
    const refSource=await editor.inputValue();
    const ref=await run();
    assert.equal(ref.status,1);
    assert.deepEqual(checkpoint(ref),[1,2,3,4,5,6,7,8]);
    assert.deepEqual(ref.events.at(-1),[100,731,42,3]);
    assertSealedOutput(ref);
    assert.equal(ref.stdout,'queue value: 731\nretained local: 42\ncheckpoint order: 1 2 3 4 5 6 7 8\ncaptured through tick 3\n');
    const lowTaskId=ref.events.find(e=>e[0]===1&&e[3]===1)[1];
    const lowPriorities=ref.events.filter(e=>e[0]===1&&e[1]===lowTaskId).map(e=>e[3]);
    assert.deepEqual(lowPriorities,[1,3,1]);
    console.log('PASS reference order',checkpoint(ref),'low effective priorities',lowPriorities,'completion',ref.events.at(-1));
    await edit(refSource.replace('SENSOR_VALUE 731','SENSOR_VALUE 9927'));
    const changed=await run();
    assert.deepEqual(changed.events.at(-1),[100,9927,42,3]);
    assertSealedOutput(changed);
    assert.equal(changed.stdout,ref.stdout.replace('731','9927'));
    assert.notEqual(changed.elfHash,ref.elfHash);
    assert.notEqual(changed.buildHash,ref.buildHash);
    const replay=await run();
    assert.deepEqual(replay.events,changed.events);
    assert.equal(replay.elfHash,changed.elfHash);
    assert.equal(replay.buildHash,changed.buildHash);
    assert.equal(replay.stepCount,changed.stepCount);
    console.log('PASS unseen source edit and deterministic replay',changed.buildHash,changed.elfHash,changed.events.at(-1));
    console.log('Observed browser elapsed stats (not target timing):',JSON.stringify({cold:starter.stats,warm:replay.stats}));

    // Busy loops contain no yield points. Genuine timer IRQ preempts them.
    await select('busy');
    const busy=await run();
    assert.equal(busy.status,1);
    const switches=busy.events.filter(e=>e[0]===1);
    assert.deepEqual(switches.map(e=>[e[2],e[3]]),[[0,3],[0,1],[1,1],[2,1],[3,3]]);
    assert.notEqual(switches[1][1],switches[2][1]);
    assert.equal(switches[1][1],switches[3][1]);
    assert.deepEqual(busy.events.find(e=>e[0]===11),[11,0,3,0x80000007]);
    assert.deepEqual(busy.events.find(e=>e[0]===12),[12,0,1,0]);
    assert(busy.events.at(-1)[1]>0&&busy.events.at(-1)[2]>0);
    assert.equal(busy.events.at(-1)[3],3);
    assertSealedOutput(busy);
    assert.equal(busy.stdout,'busy0 iterations: '+busy.events.at(-1)[1]+'\nbusy1 iterations: '+busy.events.at(-1)[2]+'\nhigh task woke at tick 3\n');
    console.log('PASS equal-priority busy-loop preemption, actual MCAUSE=0x80000007, FromISR wake flag=1, counters',busy.events.at(-1));

    for(const width of [320,375,390,430,820,1280,1440]){
        await page.setViewportSize({width,height:800});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
    }
    console.log('PASS mobile/desktop widths 320/375/390/430/820/1280/1440');
    await page.emulateMedia({colorScheme:'light'});
    const light=await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor);
    await page.emulateMedia({colorScheme:'dark'});
    const dark=await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor);
    assert.notEqual(light,dark,'light/dark background changes');
    await page.locator('#scenario').focus();
    await page.keyboard.press('Tab');
    const focused=await page.evaluate(()=>({tag:document.activeElement?.tagName,outline:getComputedStyle(document.activeElement).outlineStyle}));
    assert.notEqual(focused.outline,'none','visible keyboard focus');
    await page.emulateMedia({colorScheme:'light'});
    console.log('PASS light/dark theme and keyboard focus',focused);

    // Drafts, reset, stop during loading, syntax, linking, runaway and caps.
    await select('starter');
    assert.equal(await editor.inputValue(),starterEdited);
    await reset();
    assert.equal(await editor.inputValue(),starterSource);
    await page.route('**/assets/tcc-rv32.wasm',async route=>{
        await new Promise(r=>setTimeout(r,1000));
        try{await route.continue()}catch{}
    });
    await page.click('#run');
    await page.click('#stop');
    assert.equal(await status.innerText(),'Stopped');
    assert.equal(await page.evaluate(()=>window.output),null);
    await assertConsoleCleared(page);
    await page.unroute('**/assets/tcc-rv32.wasm');

    await edit(starterSource+'\n#error intentional\n');
    const bad=await run();
    assert.equal(typeof bad.error,'string');
    assert(!bad.events);
    assert(bad.diagnostics.some(x=>x.includes('intentional')));
    assert.equal(await page.locator('#diagnostics-output').textContent(),bad.diagnostics.join('\n'));
    assert(await page.locator('#compiler-diagnostics').isVisible());
    assert.match(await page.locator('#status').innerText(),/failed/i);
    await edit(starterSource.replace('int main(void)','int missing_main(void)'));
    const linkFailure=await run();
    assert.equal(typeof linkFailure.error,'string');assert(/Linker/.test(linkFailure.error));assert(!linkFailure.events);
    assert(linkFailure.diagnostics.some(x=>/required symbol.*main.*not defined|undefined reference.*main/.test(x)));
    assert.equal(await page.locator('#diagnostics-output').textContent(),linkFailure.diagnostics.join('\n'));
    assert(await page.locator('#compiler-diagnostics').isVisible());
    await edit('void vApplicationTickHook(void){}\nint main(void){for(;;){}}');
    const runaway=await run();
    assert.equal(runaway.status,0);assert.equal(runaway.stepCount,1000000);assert.equal(runaway.events.length,0);
    await edit('extern void lab_event(unsigned,unsigned,unsigned,unsigned);\nvoid vApplicationTickHook(void){}\nint main(void){for(;;)lab_event(50,0,0,0); }');
    const cap=await run();
    assert.equal(cap.status,2);assert.equal(cap.error,3);assert.equal(cap.events.length,4096);assert.equal(cap.truncated,true);
    await edit('void vApplicationTickHook(void){}\nint main(void){*(volatile unsigned char*)0x10000000=1;for(;;){}}');
    const mmio=await run();
    assert.equal(mmio.status,2);assert.equal(mmio.error,2);assert.equal(mmio.events.length,0);
    await edit('extern void lab_event(unsigned,unsigned,unsigned,unsigned);\nvoid vApplicationTickHook(void){}\nint main(void){lab_event(1,0,0,0);for(;;){}}');
    const reserved=await run();
    assert.equal(reserved.status,2);assert.equal(reserved.error,99);
    assert(!reserved.events.some(e=>e[0]===1));
    console.log('PASS stop, reset, genuine compile/link diagnostics, runaway cap',runaway.stepCount,'trace cap',cap.events.length,'invalid MMIO width and reserved event kind');

    // Mocked transport error, not mocked kernel execution. Recover using
    // real assets. A tampered asset must never execute.
    await reset();
    await page.route('**/assets/emulator.wasm',route=>route.fulfill({status:503,body:'not available'}));
    let failed=await run();assert.match(failed.error,/HTTP 503/);assert(!failed.events);
    await page.unroute('**/assets/emulator.wasm');
    await page.route('**/assets/emulator.wasm',route=>route.fulfill({status:200,contentType:'application/wasm',body:'corrupt'}));
    failed=await run();assert.match(failed.error,/integrity/);assert(!failed.events);
    await page.unroute('**/assets/emulator.wasm');
    const recovered=await run();assert.deepEqual(receive(recovered).slice(0,3),receive(starter).slice(0,3));
    assert.equal(recovered.buildHash,starter.buildHash);
    console.log('PASS asset failure, corruption rejection and recovery');

    // The displayed and compiled bundle must be the same publication. A
    // manifest changed after page load fails before any compile/execute.
    await page.route('**/assets/manifest.json',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,body:(await response.text())+' '});
    });
    const mismatch=await run();
    assert.equal(mismatch.errorCode,'MANIFEST_MISMATCH');assert(!mismatch.events);
    await page.unroute('**/assets/manifest.json');
    await page.click('#retry');
    await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
    assert.deepEqual(receive(await run()).slice(0,3),receive(starter).slice(0,3));
    // Corrupt source on initial load must not make editor runnable.
    await page.route('**/assets/sources.json',route=>route.fulfill({status:200,contentType:'application/json',body:'{}'}));
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Source loading failed');
    assert(await page.locator('#run').isDisabled());
    await page.unroute('**/assets/sources.json');
    await page.click('#retry');
    await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
    assert.equal((await run()).status,0);
    console.log('PASS publication manifest mismatch and source bundle integrity failure/retry');
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(external,[],'No request to compiler server/CDN/analytics');
    assert.deepEqual(outsidePath,[],'No app request outside the project path');
    const publicationFiles=[
        'THIRD-PARTY.md','RUNTIME-PROVENANCE.md','COPYING3','COPYING-TCC',
        'mini-rv32ima-LICENSE','FreeRTOS-Kernel-LICENSE.md','lab-rv32-runtime-source.tar.gz',
        'FreeRTOS-Kernel-source.tar.gz','mini-rv32ima-source.tar.gz','tcc-rv32-source.tar.gz',
        'binutils-2.46.0.tar.xz','build-rv32-compiler.sh','tcc-rv32-correctness.patch',
        'build-binutils.sh','riscv64-linux-gnu-ld.js','Emscripten-LICENSE',
        'Emscripten-AUTHORS','LICENSE-riscv-online-asm'
    ];
    for(const path of publicationFiles){
        const response=await page.request.head(new URL('sources/'+path,url).href);
        assert(response.ok(),path+' '+response.status());
    }
    console.log('PASS same-origin project-path only, '+publicationFiles.length+' source and notice files accessible at',url.href);
    await runCourseTests(browser,url);
    await runCh23Tests(browser,url);
    await runCh45Tests(browser,url);
    await runCh67Tests(browser,url);
    await runCh89Tests(browser,url);
    await runCh1011Tests(browser,url);
    await runCh1213Tests(browser,url);
    await runCh14Tests(browser,url);
    await runCh15Tests(browser,url);
    await runCh16Tests(browser,url);
    await runSourceImportTests(browser,url);
    await runElfSegmentsTests(browser,url);
    await runConsoleTests(browser,url);
    await runPico2FirmwareTests(browser,url);
}finally{
    if(browser)await browser.close();
    if(server)await new Promise(resolve=>server.close(resolve));
}
