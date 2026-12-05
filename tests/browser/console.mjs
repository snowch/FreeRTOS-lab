import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

// Optional disclosures must be reached through the visible UI rather than
// forcing their open state in evaluate().
export async function openDisclosure(page, id) {
    const details=page.locator('#'+id);
    if(!await details.evaluate(e=>e.open)) await details.locator(':scope > summary').click();
    assert(await details.evaluate(e=>e.open),id+' disclosure opens');
}
export const showTrace=page=>openDisclosure(page,'trace-details');
export const editorTools=page=>openDisclosure(page,'editor-tools');

// Compare the Console DOM to the actual worker payload, not trace rows.
export async function assertConsole(page,result) {
    const pre=page.locator('#stdout');
    assert.equal(await pre.count(),1);
    assert.equal(await pre.textContent(),result.stdout??'','Console is solely guest stdout');
    if(result.events) {
        assert.equal(typeof result.stdout,'string');
        assert(Number.isSafeInteger(result.stdoutBytes)&&result.stdoutBytes>=0);
        assert.equal(result.stdoutLimit,16384);
        assert(result.stdoutBytes<=result.stdoutLimit);
        assert.equal(typeof result.stdoutTruncated,'boolean');
    }
}
export async function assertConsoleCleared(page) {
    assert.equal(await page.locator('#stdout').textContent(),'','Stale Console cleared');
}
export function assertSealedOutput(result) {
    assert.equal(result.status,1);
    const seals=result.events.filter(row=>row[0]===90);
    if(result.kernelLinked) {
        assert.equal(seals.length,1,'Actual lesson explicitly seals the evidence window');
        assert.deepEqual(seals[0],[90,0,result.events.at(-1)[3],0]);
        assert.deepEqual(result.events.at(-2),seals[0],'No app/kernel records in reporting window');
    } else assert.equal(seals.length,0,'Logical model clock has stopped before reporting');
    assert(result.stdout.length>0,'Canonical lesson prints actual guest stdout');
    assert.equal(result.stdoutBytes,Buffer.byteLength(result.stdout,'utf8'));
    assert.equal(result.stdoutTruncated,false);
}
// Native modal close events are queued. Waiting only for hidden/open=false
// can race the close listener and the next keyboard action. Observe the
// actual close event after registered application listeners have run.
async function afterRunnerClose(page, action) {
    await page.locator('#runner-dialog').evaluate(dialog=>{
        dialog.__qaCloseObserved=false;
        dialog.addEventListener('close',()=>{dialog.__qaCloseObserved=true;},{once:true});
    });
    await action();
    await page.waitForFunction(()=>{
        const dialog=document.querySelector('#runner-dialog');
        return !dialog.open&&dialog.__qaCloseObserved===true;
    },{}, {timeout:5000});
}
export async function setTheme(page,choice) {
    const selection=page.locator('#theme-select');
    if(!await selection.isVisible()) await page.locator('#runner-control').click();
    assert(await selection.isVisible(),'Theme selector reachable from runner settings');
    await selection.selectOption(choice);
    if(await page.locator('#runner-dialog').isVisible()) {
        await afterRunnerClose(page,()=>page.keyboard.press('Escape'));
    }
    await page.waitForFunction(choice=>document.documentElement.dataset.theme===choice,choice);
}

// Independently authored probes use actual compiled C in the same browser
// worker as lessons. Never invent stdout from a marker or substitute a mock
// response. Exact results are calculated here from C literal semantics.
export async function runConsoleTests(browser, base) {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820}});
    const external=[],errors=[];
    page.on('request',r=>{
        const u=new URL(r.url());
        if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&
            (u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);
    });
    page.on('pageerror',e=>errors.push(String(e)));
    const open=async(ch,id)=>{
        await page.goto(new URL('chapters/'+ch+'/'+id+'/',base).href);
        await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
        assert.equal(await page.locator('#trace-details').evaluate(e=>e.open),false,'Trace is secondary by default');
        assert(await page.locator('#console').isVisible());
        assert(await page.locator('#runner-control').isVisible());
        assert.equal(await page.locator('#runner-label').innerText(),'Not initialized');
    };
    const set=async source=>{
        await page.locator('#code').fill(source);
        assert.equal(await page.evaluate(()=>window.output),null);
        await assertConsoleCleared(page);
    };
    const run=async source=>{
        await set(source);
        await page.locator('#run').click();
        await page.waitForFunction(()=>window.output!==null,{}, {timeout:35000});
        const result=await page.evaluate(()=>window.output);
        await assertConsole(page,result);
        assert.equal(await page.locator('#runner-label').innerText(),'Not initialized');
        if(result.identity) assert.equal(result.sourceHash,createHash('sha256').update(source).digest('hex'));
        return result;
    };
    const output=(r,expected)=>{
        assert.equal(r.stdout,expected);
        assert.equal(r.stdoutBytes,Buffer.byteLength(expected,'utf8'));
        assert.equal(r.stdoutTruncated,false);
    };
    const prefix=actual=>actual
        ? '#include "FreeRTOS.h"\n#include <stdio.h>\nextern void lab_event(unsigned,unsigned,unsigned,unsigned);\nextern void lab_trace_seal(unsigned);\nvoid vApplicationTickHook(void){}\n'
        : '#include "lab_model.h"\n#include <stdio.h>\n';
    const custom=(actual,body)=>prefix(actual)+'int main(void){'+body+'}\n';
    try {
        for(const actual of [false,true]) {
            await (actual?open('01','first-run'):open('02','polling-superloop'));
            const input=custom(actual,
                'printf("guest %u %d %x %s %c %%\\n",4294967295u,-2147483647-1,0xabcdefu,"hello",65); puts("zero=0"); putchar(33); putchar(10); lab_event(100,1,0,0);return 0;');
            let r=await run(input);
            assert.equal(r.status,1);
            assert.equal(r.kernelLinked,actual);
            output(r,'guest 4294967295 -2147483648 abcdef hello A %\nzero=0\n!\n');
            assert.equal(await page.locator('#trace-details').evaluate(e=>e.open),false,'Output does not automatically replace Console with trace');
            const first=r;
            r=await run(input.replace('"hello"','"device 573"'));
            output(r,'guest 4294967295 -2147483648 abcdef device 573 A %\nzero=0\n!\n');
            assert.notEqual(r.elfHash,first.elfHash);
            assert.notEqual(r.buildHash,first.buildHash);
            assert.deepEqual(r.events,first.events,'Editing only output changes text without changing unrelated event records');
            r=await run(custom(actual,'int n=printf("%u %d %x %s %c %% | %u %d %x %s %c\\n",4294967295u,-2147483647-1,0xabcdu,"hello",65,42u,-7,0u,"bye",90);printf("count=%d\\n",n);return 0;'));
            assert.equal(r.status,1);
            output(r,'4294967295 -2147483648 abcd hello A % | 42 -7 0 bye Z\ncount=54\n');
            r=await run(custom(actual,'puts("normal return");return 0;'));
            assert.equal(r.status,1);
            assert.equal(r.completionReason,'main-return');assert.equal(r.exitCode,0);
            output(r,'normal return\n');assert(!r.events.some(e=>e[0]===100));
            r=await run(custom(actual,'puts("nonzero return");return -9;'));
            assert.equal(r.status,2);assert.equal(r.error,8);
            assert.equal(r.completionReason,'main-return');assert.equal(r.exitCode,-9);
            output(r,'nonzero return\n');
            await run(prefix(actual)+'int main(void){puts("stale output"); lab_event(100,1,0,0);return 0;}');
            r=await run(prefix(actual)+'int main(void){lab_event(50,1,0,6);lab_event(51,1,6,0);lab_event(100,1,0,6);return 0;}');
            assert.equal(r.status,1);output(r,''); // no fabricated output from records
            assert.equal(r.completionReason,'capture-terminal');assert.equal(r.exitCode,null);
            await showTrace(page);
            assert(await page.locator('#trace-table tbody tr').count()>=3);
            r=await run(prefix(actual)+'int main(void){puts("partial output");for(;;){}}');
            assert.equal(r.status,0);assert.equal(r.stepCount,r.stepLimit);output(r,'partial output\n');
            assert.match(await page.locator('#console-note').innerText(),/partial|incomplete|limit/i);
            r=await run(custom(actual,'printf("prefix");printf("%q",1);return 0;'));
            assert.equal(r.status,2);assert.equal(r.error,99);output(r,'prefix');
            assert(r.events.some(e=>e[0]===99&&e[2]===1004),'Unsupported format is an actual guest assertion');
            r=await run(custom(actual,'puts("before seal");lab_event(50,1,0,6);lab_trace_seal(6);lab_event(51,1,6,0);puts("after seal");lab_event(100,1,0,6);return 0;'));
            assert.equal(r.status,1);output(r,'before seal\nafter seal\n');
            assert.deepEqual(r.events,[[50,1,0,6],[90,0,6,0],[100,1,0,6]]);
            r=await run(custom(actual,'lab_trace_seal(6);puts("bad horizon");lab_event(100,1,0,7);return 0;'));
            output(r,'bad horizon\n');assert.equal(r.status,2);assert.equal(r.error,7);
            assert(!r.events.some(e=>e[0]===100));
            r=await run(custom(actual,'lab_trace_seal(6);puts("duplicate seal");lab_trace_seal(6);return 0;'));
            output(r,'duplicate seal\n');assert.equal(r.status,2);assert.equal(r.error,7);
            r=await run(custom(actual,'lab_trace_seal(6);puts("return without terminal");return 0;'));
            output(r,'return without terminal\n');assert.equal(r.status,2);assert.equal(r.error,7);
            assert.equal(r.completionReason,'main-return');assert.equal(r.exitCode,0);
            r=await run(custom(actual,'for(unsigned i=0;i<16384;i++)putchar(120);return 0;'));
            assert.equal(r.status,1);output(r,'x'.repeat(16384));
            r=await run(custom(actual,'for(unsigned i=0;i<20000;i++)putchar(120);return 0;'));
            assert.equal(r.status,2);assert.equal(r.error,6);assert.equal(r.stdoutTruncated,true);
            assert.equal(r.stdoutBytes,16384);assert.equal(r.stdout,'x'.repeat(16384));
            assert.match(await page.locator('#console-note').innerText(),/truncat|limit|partial/i);
            const syntax=await run(custom(actual,'puts("not executed");return 0;')+'\n#error console_compile_failure\n');
            assert.equal(typeof syntax.error,'string');assert(!syntax.events);
            assert(syntax.diagnostics.some(d=>d.includes('console_compile_failure')));
            assert(await page.locator('#compiler-diagnostics').evaluate(e=>e.open),'Real compile errors reveal diagnostics');
            assert.match(await page.locator('#diagnostics-output').textContent(),/console_compile_failure/);
            await assertConsoleCleared(page);
            console.log('PASS genuine '+(actual?'kernel-linked':'model')+' guest stdout format/edit/no-synthesis/partial/unsupported/seal/cap/compiler diagnostics');
        }

        // Real scheduler continues during the reporting window, but the
        // sealed trace and terminal horizon must not include that window.
        await open('01','first-run');
        const source=prefix(true)+'#include "task.h"\nstatic void reporter(void *p){(void)p;vTaskDelay(1);unsigned h=xTaskGetTickCount();lab_trace_seal(h);vTaskDelay(2);printf("report after %u ticks; evidence horizon %u\\n",(unsigned)xTaskGetTickCount(),h);lab_event(100,1,0,h);for(;;)vTaskDelay(1);}\nint main(void){if(xTaskCreate(reporter,"reporter",256,0,3,0)!=pdPASS)return 1;vTaskStartScheduler();return 1;}';
        const sealed=await run(source);
        assert.equal(sealed.status,1);
        output(sealed,'report after 3 ticks; evidence horizon 1\n');
        assert.deepEqual(sealed.events.slice(-2),[[90,0,1,0],[100,1,0,1]]);
        assert(sealed.events.some(e=>e[0]===1&&e[3]===0),'Actual idle dispatch before seal');
        assert(sealed.events.some(e=>e[0]===1&&e[3]===3),'Actual reporter dispatch before seal');

        // Real worker startup delayed so Stop reliably cancels in-flight
        // compilation; no old or stalled result may appear in Console.
        await set(source);
        let releaseIntercept;
        const intercepted=new Promise(resolve=>releaseIntercept=resolve);
        await page.route('**/assets/tcc-rv32.wasm',async route=>{
            releaseIntercept(); await new Promise(resolve=>setTimeout(resolve,700));
            try{await route.continue();}catch{}
        });
        await page.locator('#run').click();
        let timer;
        try {await Promise.race([intercepted,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Compiler request not observed')),10000);})]);}
        finally{clearTimeout(timer);}
        assert.equal(await page.locator('#runner-label').innerText(),'Building / running');
        await page.locator('#stop').click();
        await page.waitForTimeout(850);
        assert.equal(await page.evaluate(()=>window.output),null);
        await assertConsoleCleared(page);
        assert.match(await page.locator('#status').innerText(),/stopped/i);
        assert.equal(await page.locator('#runner-label').innerText(),'Not initialized');
        await page.unroute('**/assets/tcc-rv32.wasm');
        output(await run(source),'report after 3 ticks; evidence horizon 1\n');

        for(const width of [320,390,820,1440]){
            await page.setViewportSize({width,height:820});
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Console page overflow '+width);
            assert(await page.locator('#console').isVisible());
            assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Primary Console wraps numeric evidence at '+width);
        }
        await page.locator('#runner-control').focus();
        await page.keyboard.press('Enter');
        assert(await page.locator('#runner-dialog').isVisible(),'Runner settings keyboard-accessible');
        await afterRunnerClose(page,()=>page.keyboard.press('Escape'));
        assert(!await page.locator('#runner-dialog').isVisible());
        assert.equal(await page.evaluate(()=>document.activeElement.id),'runner-control');
        await page.emulateMedia({colorScheme:'light'});
        await setTheme(page,'system');
        await page.waitForFunction(()=>!matchMedia('(prefers-color-scheme: dark)').matches&&
            document.querySelector('#theme-control').dataset.resolved==='light');
        const light=await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor);

        // Deterministically exercise the actual queued close/focus race.
        // Moving focus to Theme in the same task as close simulates focus
        // already transferred before that event arrives. Its late handler
        // must not steal the newer focus. Then use a real keyboard action.
        await page.locator('#runner-control').focus();
        await page.keyboard.press('Enter');
        assert(await page.locator('#runner-dialog').isVisible());
        await afterRunnerClose(page,()=>page.evaluate(()=>{
            document.querySelector('#runner-dialog').close();
            document.querySelector('#theme-control').focus();
        }));
        assert.equal(await page.evaluate(()=>document.activeElement.id),'theme-control',
            'Queued runner close must not steal newer focus');
        await page.keyboard.press('Enter');
        await page.waitForFunction(light=>document.documentElement.dataset.theme==='dark'&&
            getComputedStyle(document.body).backgroundColor!==light,light,{timeout:5000});
        const dark=await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor);
        assert.notEqual(dark,light,'Keyboard Theme activation changes rendered background');
        await page.reload();
        await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
        assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
        assert.equal(await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),dark,
            'Dark selection and rendered background persist on reload');
        assert.equal(await page.locator('#mark-complete').getAttribute('aria-pressed'),'false','Successful run does not mark lesson complete');
        await page.locator('#mark-complete').focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('#mark-complete').getAttribute('aria-pressed'),'true');
        await openDisclosure(page,'course-contents');
        assert(await page.locator('#course-contents [data-course-lesson="first-run"] .completion-mark').isVisible());
        assert.equal(await page.locator('#course-progress').evaluate(e=>e.value),1);
        await page.reload();
        await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
        assert.equal(await page.locator('#mark-complete').getAttribute('aria-pressed'),'true');
        await page.locator('#mark-complete').click();
        assert.equal(await page.locator('#mark-complete').getAttribute('aria-pressed'),'false');
        await openDisclosure(page,'course-contents');
        assert.equal(await page.locator('#course-progress').evaluate(e=>e.value),0);
        await page.locator('#course-contents > summary').focus();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#course-contents').evaluate(e=>e.open),false);
        assert.deepEqual(external,[]);
        assert.deepEqual(errors,[]);
        console.log('PASS actual sealed trace/reporting separation, real Stop/no stale output, 320/390/820/1440 and keyboard runner controls');
    } finally {await page.close();}
}

// Download must contain the exact edited C (including a draft never run),
// profile match, and the entire reviewed board kit. A network failure must
// produce an honest error rather than a stale/cached or incomplete archive.
export async function assertPicoKit(page,base,readZip,draft,profile) {
    const route='assets/pico2-kit.json';
    const response=await page.request.get(new URL(route,base).href);
    assert(response.ok());
    const kitBytes=await response.body();
    const manifestResponse=await page.request.get(new URL('assets/manifest.json',base).href);
    assert(manifestResponse.ok());
    const manifest=await manifestResponse.json();
    assert.equal(manifest.assets['pico2-kit.json'].bytes,kitBytes.length);
    assert.equal(manifest.assets['pico2-kit.json'].sha256,createHash('sha256').update(kitBytes).digest('hex'));
    const kit=JSON.parse(kitBytes.toString('utf8'));
    assert.equal(kit.schema,1);
    assert.equal(kit.consoleStartPolicy,'wait-for-usb-cdc-dtr');
    assert.match(kit.files['README.md'],/without a timeout/);
    assert.equal(typeof kit.files['tests/firmware/verify_console_gate.py'],'string');
    for(const name of ['README.md','build.sh','firmware/pico2/lesson/CMakeLists.txt',
        'firmware/pico2/lesson/board.c','firmware/pico2/lesson/FreeRTOSConfig.h',
        'tools/build-pico2-lesson.sh','runtime/rv32/model/lab_model.h']) {
        assert.equal(typeof kit.files[name],'string',name+' supplied by kit');
        assert(kit.files[name].length>0);
    }
    await openDisclosure(page,'hardware-tools');
    await openDisclosure(page,'hardware-project-tools');
    const button=page.locator('#download-pico2');
    const editor=page.locator('#code');
    const current=draft+'\n/* exact draft exported before execution */\n';
    await editor.fill(current);
    await assertConsoleCleared(page);
    assert.equal(await page.evaluate(()=>window.output),null);
    assert(await button.isEnabled());
    const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
    assert.match(download.suggestedFilename(),new RegExp('pico2-'+profile+'\\.zip$'));
    const zip=readZip(await readFile(await download.path()));
    assert.deepEqual([...zip.keys()].sort(),[...Object.keys(kit.files),'lesson.c','profile.txt'].sort());
    for(const [name,contents] of Object.entries(kit.files)) assert.equal(zip.get(name),contents);
    assert.equal(zip.get('lesson.c'),current);
    assert.equal(zip.get('profile.txt'),profile+'\n');
    await page.route('**/'+route,route=>route.fulfill({status:503,body:'unavailable'}));
    let unexpected=0;
    const onDownload=()=>unexpected++;
    page.on('download',onDownload);
    await button.click();
    await page.waitForFunction(()=>document.querySelector('#hardware-status')?.textContent.includes('Could not download'));
    page.off('download',onDownload);
    await page.unroute('**/'+route);
    assert.equal(unexpected,0,'Failed kit fetch must not download a stale project');
    // One same-length byte change in a real valid JSON kit: length alone
    // cannot detect it. The manifest digest must be checked before export.
    const badBytes=kitBytes.toString('utf8').replace('README.md','README.MD');
    assert.equal(Buffer.byteLength(badBytes),kitBytes.length);
    assert.notEqual(badBytes,kitBytes.toString('utf8'));
    JSON.parse(badBytes);
    await page.route('**/'+route,route=>route.fulfill({status:200,contentType:'application/json',body:badBytes}));
    page.on('download',onDownload);
    await button.click();
    await page.waitForFunction(()=>document.querySelector('#hardware-status')?.textContent.includes('integrity check failed'));
    page.off('download',onDownload);
    await page.unroute('**/'+route);
    assert.equal(unexpected,0,'Tampered kit must not download an unverified project');
    await editor.fill(draft);
}
