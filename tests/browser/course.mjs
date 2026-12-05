import assert from 'node:assert/strict';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,setTheme,assertPicoKit,openDisclosure} from './console.mjs';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {inflateRawSync} from 'node:zlib';

const SHA = data => createHash('sha256').update(data).digest('hex');
const LESSONS = ['first-run', 'two-task-timeline', 'meeting-deadlines'];
const CH2 = ['polling-superloop','nonblocking-state-machine','cooperative-dispatch','waiting-with-tasks'];
const CH3 = ['task-entry-and-parameters','task-state-and-idle','suspend-resume-delete','busy-wait-or-block'];
const CH4 = ['ready-priority-selection','preemption-at-a-release','equal-priority-time-slicing'];
const CH5 = ['tick-quantization','relative-vs-periodic','late-periodic-job','wrap-safe-elapsed','scheduling-time-milestone'];
const CH6 = ['nested-calls-and-context','ready-list-model','kernel-list-selection'];
const CH7 = ['queue-copy-and-capacity','queue-block-wake-and-timeout','queue-backpressure-and-loss','pointer-queue-ownership'];
const CH8 = ['lost-update-interleaving','protect-shared-update','scheduler-lock-vs-interrupts','single-owner-shared-total'];
const CH9 = ['binary-semaphore-signal','counting-semaphore-permits','mutex-ownership-and-timeout'];
const CH10 = ['priority-inversion-comparison','shorten-mutex-hold'];
const CH11 = ['notification-burst-count','notification-bit-flags','event-group-any-or-all','event-group-shared-flags'];
const CH12 = ['tick-isr-wake-task','isr-queue-deferred-work'];
const CH13 = ['one-shot-and-periodic-timers','timer-callback-under-load','timer-command-queue'];
const CH14 = ['bounded-lock-cycle','retry-with-backoff','recover-from-queue-overload'];
const CH15 = ['static-or-dynamic-queue','bounded-heap-allocation-failure','fragmentation-and-heap-strategies','stack-headroom-and-watermark'];
const CH16 = ['observed-response-and-blocking','utilization-and-response-calculator','blocking-and-release-jitter-calculator'];
const scenarioOf = id => 'ch1-' + id;
const rows = (result, kind) => result.events.filter(event => event[0] === kind);

// Read the ordinary ZIP central directory. Accept stored or deflated files;
// verify real archive contents, not only a download's suggested filename.
export function readZip(buffer) {
    let end = buffer.length - 22;
    while (end >= Math.max(0, buffer.length - 65557) && buffer.readUInt32LE(end) !== 0x06054b50) end--;
    assert(end >= 0 && buffer.readUInt32LE(end) === 0x06054b50, 'ZIP end record');
    const count = buffer.readUInt16LE(end + 10);
    let pos = buffer.readUInt32LE(end + 16);
    const entries = new Map();
    for (let i = 0; i < count; ++i) {
        assert.equal(buffer.readUInt32LE(pos), 0x02014b50, 'ZIP directory entry');
        const method = buffer.readUInt16LE(pos + 10);
        const compressed = buffer.readUInt32LE(pos + 20);
        const uncompressed = buffer.readUInt32LE(pos + 24);
        const nameLen = buffer.readUInt16LE(pos + 28);
        const extraLen = buffer.readUInt16LE(pos + 30);
        const commentLen = buffer.readUInt16LE(pos + 32);
        const local = buffer.readUInt32LE(pos + 42);
        const name = buffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
        assert.equal(buffer.readUInt32LE(local), 0x04034b50, 'ZIP local entry');
        const dataOffset = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
        const data = buffer.subarray(dataOffset, dataOffset + compressed);
        assert([0, 8].includes(method), 'ZIP compression method supported by test');
        const decoded = method === 8 ? inflateRawSync(data) : data;
        assert.equal(decoded.length, uncompressed, 'ZIP uncompressed size');
        assert(!entries.has(name), 'No duplicate ZIP entry: ' + name);
        entries.set(name, decoded.toString('utf8'));
        pos += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

export async function runCourseTests(browser, base) {
    const page = await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:800}, acceptDownloads:true});
    const external = [], outsidePath = [], pageErrors = [];
    const monitor = p => {
        p.on('request', request => {
            const url = new URL(request.url());
            if (url.protocol === 'blob:' || url.protocol === 'data:') return;
            if (url.origin !== base.origin) external.push(url.href);
            else if (!url.pathname.startsWith(base.pathname) && url.pathname !== '/favicon.ico') outsidePath.push(url.href);
        });
        p.on('pageerror', error => pageErrors.push(String(error)));
    };
    monitor(page);
    const local = path => new URL(path, base).href;
    const lessonURL = id => local('chapters/01/' + id + '/');
    const editor = page.locator('#code'), status = page.locator('#status'), selector = page.locator('#scenario');
    const ready = async () => {
        await page.waitForFunction(() => document.querySelector('#status')?.innerText === 'Ready');
        assert.equal(await page.evaluate(() => crossOriginIsolated), false);
    };
    const openLesson = async id => {
        await page.goto(lessonURL(id));
        await ready();
        assert.equal(await selector.inputValue(), scenarioOf(id));
    };
    const edit = async source => {
        await editor.fill(source);
        assert.equal(await page.evaluate(() => window.output), null);
        await assertConsoleCleared(page);
    };
    const reset = async expected => {
        await editorTools(page);
        await page.click('#reset');
        assert.equal(await status.innerText(), 'Ready');
        assert.equal(await editor.inputValue(), expected);
        assert.equal(await page.evaluate(() => window.output), null);
    };
    const run = async () => {
        await page.click('#run');
        await page.waitForFunction(() => window.output !== null, {}, {timeout:35000});
        const result = await page.evaluate(() => window.output);
        assert.equal(result.protocol, 1);
        assert(Number.isSafeInteger(result.sequence));
        await assertConsole(page,result);
        await showTrace(page);
        return result;
    };
    const replace = (source, from, to) => {
        assert(source.includes(from), 'Precise edit location exists: ' + from);
        return source.replace(from, to);
    };
    try {
        const manifestResponse = await page.request.get(local('assets/manifest.json'));
        assert(manifestResponse.ok());
        const manifestBytes = await manifestResponse.body();
        const manifest = JSON.parse(manifestBytes);
        const sourceResponse = await page.request.get(local('assets/sources.json'));
        assert(sourceResponse.ok());
        const sourceBytes = await sourceResponse.body();
        assert.equal(SHA(sourceBytes), manifest.assets['sources.json'].sha256);
        const bundle = JSON.parse(sourceBytes);
        const baseline = id => {
            const source = bundle['/' + scenarioOf(id) + '.c'];
            assert.equal(typeof source, 'string', 'Canonical lesson source in verified bundle: ' + id);
            return source;
        };
        assert.equal(baseline('first-run'), baseline('two-task-timeline'), 'Two lessons intentionally seed the same application');
        const verifyIdentity = (result, source, scenario) => {
            assert.equal(result.mode, 'FreeRTOS (browser)');
            assert.equal(result.modeToken, 'freertos-browser');
            assert.equal(result.kernelLinked,true);
            assert.deepEqual(result.linkedObjects,manifest.profiles['freertos-browser'].objects);
            assert.equal(result.kernelRevision, '0adc196d4bd52a2d91102b525b0aafc1e14a2386');
            const identity = {
                protocol:1, scenario, mode:'freertos-browser', profileId:'freertos-browser', sourceHash:SHA(source),
                manifestHash:SHA(manifestBytes), configHash:SHA(bundle['/FreeRTOSConfig.h'])
            };
            assert.deepEqual(result.identity, identity);
            assert.equal(result.profileId,identity.profileId);
            assert.equal(result.sourceHash, identity.sourceHash);
            assert.equal(result.configHash, identity.configHash);
            assert.equal(result.buildHash, SHA(JSON.stringify(identity)));
            assert.match(result.elfHash, /^[a-f0-9]{64}$/);
        };
        const assertComplete = result => {
            assert.equal(result.status, 1);
            assert.equal(result.error, 0);
            assert.equal(result.truncated, false);
            assert(result.stepCount > 0 && result.stepCount < result.stepLimit);
            assert(result.events.length > 0 && result.events.length < result.eventLimit);
            assert.equal(result.events.at(-1)[0], 100);
        };

        await page.goto(base.href);
        assert.equal(await page.locator('h1').count(), 1);
        const hrefs = await page.locator('a[href]').evaluateAll(links => links.map(a => a.href));
        for (const id of LESSONS) assert(hrefs.includes(lessonURL(id)), 'Landing navigation includes ' + id);
        assert(hrefs.includes(local('playground/')), 'Landing has playground link');
        assert(hrefs.includes(local('experiment/')), 'Landing retains experiment link');
        const lessonHrefs = [...new Set(hrefs.filter(href => /^\d+\/[^/]+\/$/.test(href.slice(local('chapters/').length)) && href.startsWith(local('chapters/'))))].sort();
        assert.deepEqual(lessonHrefs, [...LESSONS.map(lessonURL),...CH2.map(id=>local('chapters/02/'+id+'/')),...CH3.map(id=>local('chapters/03/'+id+'/')),...CH4.map(id=>local('chapters/04/'+id+'/')),...CH5.map(id=>local('chapters/05/'+id+'/')),...CH6.map(id=>local('chapters/06/'+id+'/')),...CH7.map(id=>local('chapters/07/'+id+'/')),...CH8.map(id=>local('chapters/08/'+id+'/')),...CH9.map(id=>local('chapters/09/'+id+'/')),...CH10.map(id=>local('chapters/10/'+id+'/')),...CH11.map(id=>local('chapters/11/'+id+'/')),...CH12.map(id=>local('chapters/12/'+id+'/')),...CH13.map(id=>local('chapters/13/'+id+'/')),...CH14.map(id=>local('chapters/14/'+id+'/')),...CH15.map(id=>local('chapters/15/'+id+'/')),...CH16.map(id=>local('chapters/16/'+id+'/'))].sort(), 'Exactly fifty-four implemented lesson routes');
        // Navigate through the actual inline course contents and its first
        // chapter, not a hidden anchor. Confirm the canonical href before click.
        await openDisclosure(page,'course-contents');
        const firstEntry=page.locator('#course-contents [data-course-lesson="first-run"]');
        const chapter=firstEntry.locator('xpath=ancestor::details[@data-course-chapter]');
        if(!await chapter.evaluate(e=>e.open)) await chapter.locator(':scope > summary').click();
        const firstLink=firstEntry.locator('a');
        assert(await firstLink.isVisible());
        assert.equal(await firstLink.evaluate(a=>a.href),lessonURL('first-run'));
        await firstLink.click();
        await ready();
        assert.equal(page.url(), lessonURL('first-run'));

        async function periodic(result, baseValue, period, source, scenario) {
            assertComplete(result);
            verifyIdentity(result, source, scenario);
            const sensorTicks = [0,4,8,12];
            const statusTicks = Array.from({length:Math.floor(15 / period)+1}, (_, i) => i * period);
            assert.deepEqual(rows(result,20), sensorTicks.map((tick,i)=>[20,i+1,tick,baseValue+i]));
            assert.deepEqual(rows(result,21), statusTicks.map((tick,i)=>[21,i+1,tick,(i+1)%2]));
            assert.deepEqual(result.events.at(-1), [100,4,baseValue+3,16]);
            assertSealedOutput(result);
            const expectedOutput=[
                ...sensorTicks.map((tick,i)=>'Sensor reading '+(i+1)+': tick '+tick+', value '+(baseValue+i)),
                ...statusTicks.map((tick,i)=>'Status update '+(i+1)+': tick '+tick+', indicator '+((i+1)%2)),
                'Capture ended at tick 16'
            ].join('\n')+'\n';
            assert.equal(result.stdout,expectedOutput);
            const taskMap = rows(result,40);
            assert.equal(taskMap.length,2);
            assert.deepEqual(taskMap.map(e=>e[2]),[1,2]);
            assert.notEqual(taskMap[0][1],taskMap[1][1]);
            for(const [kind, address, tag] of taskMap)
                assert(rows(result,1).some(e=>e[1]===address&&e[3]===(tag===1?3:2)), 'Actual kernel dispatch matches task handle/priority');
            const sharedTicks = sensorTicks.filter(tick => statusTicks.includes(tick));
            for (const tick of sharedTicks) {
                const reads = result.events.findIndex(e=>e[0]===20&&e[2]===tick);
                const reports = result.events.findIndex(e=>e[0]===21&&e[2]===tick);
                assert(reads>=0&&reads<reports, 'Higher-priority sensor checkpoint precedes status at tick ' + tick);
            }
            const summary = page.locator('#periodic-summary');
            assert.equal(Number(await summary.getAttribute('data-first-reading')),baseValue);
            assert.equal(await summary.getAttribute('data-sensor-ticks'),sensorTicks.join(','));
            assert.equal(await summary.getAttribute('data-status-ticks'),statusTicks.join(','));
            assert.equal(await page.locator('#event-timeline').count(),1);
            assert(await page.locator('#trace-table tbody tr').count() >= sensorTicks.length+statusTicks.length);
        }

        const first = baseline('first-run');
        assert.equal(await editor.inputValue(), first);
        const firstBase = await run();
        await periodic(firstBase,37,6,first,scenarioOf('first-run'));
        const firstEdit = replace(first,'READING_BASE 37','READING_BASE 53');
        await edit(firstEdit);
        const firstChanged = await run();
        await periodic(firstChanged,53,6,firstEdit,scenarioOf('first-run'));
        assert.notEqual(firstBase.elfHash,firstChanged.elfHash);
        assert.notEqual(firstBase.buildHash,firstChanged.buildHash);
        const replay = await run();
        assert.deepEqual(replay.events,firstChanged.events);
        assert.equal(replay.buildHash,firstChanged.buildHash);
        assert.equal(replay.elfHash,firstChanged.elfHash);
        assert.equal(replay.stepCount,firstChanged.stepCount);
        const transferred = replace(first,'READING_BASE 37','READING_BASE 91');
        await edit(transferred);
        await periodic(await run(),91,6,transferred,scenarioOf('first-run'));
        // Independent unseen variant, not merely the documented example.
        const unseen = replace(first,'READING_BASE 37','READING_BASE 1937');
        await edit(unseen);
        const unseenResult = await run();
        await periodic(unseenResult,1937,6,unseen,scenarioOf('first-run'));
        assert.notEqual(unseenResult.elfHash,firstChanged.elfHash);
        assert.notEqual(unseenResult.buildHash,firstChanged.buildHash);
        // Inspect a real plotted checkpoint using its accessible selector.
        const readingRecord=unseenResult.events.findIndex(e=>e[0]===20&&e[2]===4)+1;
        await page.locator('#timeline-marker-select').selectOption({label:'Sensor app checkpoints · Tick 4 · R'});
        assert.match(await page.locator('#timeline-selected-records').innerText(),new RegExp('Record '+readingRecord+' — Sensor reading 2: 1938'));

        const [traceDownload] = await Promise.all([
            page.waitForEvent('download'),
            page.getByRole('button',{name:/export recorded trace/i}).click()
        ]);
        const trace = JSON.parse(await readFile(await traceDownload.path(),'utf8'));
        assert.equal(trace.mode,'FreeRTOS (browser)');
        assert.equal(trace.scenario,scenarioOf('first-run'));
        assert.equal(trace.submittedSource,unseen);
        assert.equal(trace.submittedSourceSha256,SHA(unseen));
        assert.deepEqual(trace.result.events,unseenResult.events);
        assert.equal(trace.result.stdout,unseenResult.stdout);
        assert.equal(trace.result.buildHash,unseenResult.buildHash);
        assert.equal(trace.fixedSetup['/FreeRTOSConfig.h'],bundle['/FreeRTOSConfig.h']);
        await editorTools(page);
        const [download] = await Promise.all([
            page.waitForEvent('download'),page.click('#download-bundle')
        ]);
        assert.match(download.suggestedFilename(),/\.zip$/i);
        const zip = readZip(await readFile(await download.path()));
        assert.equal(zip.get('main.c'),unseen,'ZIP contains current C, not original starter');
        for(const name of ['FreeRTOSConfig.h','start.S','support.c','image.ld','console.c','headers/stdio.h'])
            assert.equal(zip.get(name),bundle['/'+name],'ZIP contains exact fixed setup: '+name);
        assert.equal(zip.get('kernel112/include/FreeRTOS.h'),bundle['/kernel112/include/FreeRTOS.h']);
        assert(![...zip.keys()].some(name=>name.startsWith('model/')),'Actual setup archive excludes model files');
        assert.deepEqual(JSON.parse(zip.get('runtime-manifest.json')),manifest);
        assert(zip.get('README.txt')?.length>0);
        const [cDownload] = await Promise.all([
            page.waitForEvent('download'),page.click('#download-source')
        ]);
        assert.equal(await readFile(await cDownload.path(),'utf8'),unseen);
        assert.match(await page.locator('#config-files').textContent(),/configTICK_RATE_HZ\s+100/);
        await assertPicoKit(page,base,readZip,unseen,'actual');
        console.log('PASS chapter1 first-run actual baseline/edit/unseen/replay; trace JSON and exact source/setup and Pico 2 kit ZIP');

        await openLesson('two-task-timeline');
        const timeline = baseline('two-task-timeline');
        assert.equal(await editor.inputValue(),timeline,'Separate lesson draft despite shared source');
        const timelineBase = await run();
        await periodic(timelineBase,37,6,timeline,scenarioOf('two-task-timeline'));
        assert.notEqual(timelineBase.buildHash,firstBase.buildHash,'Scenario identity differs with shared C');
        const timelineEdit = replace(timeline,'STATUS_PERIOD_TICKS 6','STATUS_PERIOD_TICKS 3');
        await edit(timelineEdit);
        const timelineChanged = await run();
        await periodic(timelineChanged,37,3,timelineEdit,scenarioOf('two-task-timeline'));
        assert.notEqual(timelineChanged.elfHash,timelineBase.elfHash);
        const timelineReplay=await run();
        assert.deepEqual(timelineReplay.events,timelineChanged.events);
        assert.equal(timelineReplay.buildHash,timelineChanged.buildHash);
        assert.equal(timelineReplay.elfHash,timelineChanged.elfHash);
        await reset(timeline);
        assert.equal((await run()).buildHash,timelineBase.buildHash);
        await editorTools(page);
        await page.click('#restore-draft');
        assert.equal(await editor.inputValue(),timelineEdit,'Restore prior draft after reset');
        assert.equal(await page.evaluate(()=>window.output),null);
        await page.reload(); await ready();
        assert.equal(await editor.inputValue(),timelineEdit,'Timeline draft survives reload');
        await openLesson('first-run');
        assert.equal(await editor.inputValue(),unseen,'First-run independent saved draft');
        console.log('PASS chapter1 periodic cadence named edit, reset, identity and independent persisted drafts');

        await openLesson('meeting-deadlines');
        const deadlineSource = baseline('meeting-deadlines');
        assert.equal(await editor.inputValue(),deadlineSource);
        async function deadlines(result, demand, source, deadline=3, period=8) {
            assertComplete(result);
            verifyIdentity(result,source,scenarioOf('meeting-deadlines'));
            const releases = Array.from({length:4}, (_,i)=>i*period);
            const horizon = 4*period;
            const jobRows = releases.map((release,i)=>({
                id:i+1,release,due:release+deadline,start:release,completion:release+demand,
                response:demand,missed:demand>deadline
            }));
            assert.deepEqual(rows(result,30),jobRows.map(j=>[30,j.id,j.release,j.due]));
            assert.deepEqual(rows(result,31),jobRows.map(j=>[31,j.id,j.start,0]));
            assert.deepEqual(rows(result,32),jobRows.map(j=>[32,j.id,j.completion,0]));
            for (const j of jobRows) {
                const indices = [30,31,32].map(kind=>result.events.findIndex(e=>e[0]===kind&&e[1]===j.id));
                assert(indices.every(i=>i>=0)&&indices[0]<indices[1]&&indices[1]<indices[2], 'Job release/start/finish capture sequence');
            }
            assert.deepEqual(result.events.at(-1),[100,4,demand,horizon]);
            assertSealedOutput(result);
            const expectedOutput=[
                ...jobRows.map(j=>'Job '+j.id+': release '+j.release+', due '+j.due+', start '+j.start+', completion '+j.completion+', response '+j.response+', '+(j.missed?'late':'on time')),
                'Completed jobs: 4; misses: '+jobRows.filter(j=>j.missed).length+'; capture ticks: '+horizon
            ].join('\n')+'\n';
            assert.equal(result.stdout,expectedOutput);
            const summary=page.locator('#deadline-summary');
            assert.equal(await summary.getAttribute('data-complete-jobs'),'4');
            assert.equal(await summary.getAttribute('data-misses'),demand>deadline?'4':'0');
            assert.equal(await summary.getAttribute('data-horizon'),String(horizon));
            assert.equal(await summary.getAttribute('data-successful-capture'),'true');
            assert.equal(Number(await summary.getAttribute('data-throughput')),4/horizon);
            assert((await summary.innerText()).includes('4/'+horizon+' = '),'Visible throughput arithmetic');
            assert.equal(await page.locator('#deadline-table tbody tr').count(),4);
            for (const j of jobRows) {
                const row=page.locator('#deadline-table [data-job-id="'+j.id+'"]');
                for(const [attr,value] of Object.entries({
                    'release-tick':j.release,'due-tick':j.due,'start-tick':j.start,
                    'completion-tick':j.completion,'response-ticks':j.response,'missed':j.missed,'state':'complete'
                })) assert.equal(await row.getAttribute('data-'+attr),String(value),attr+' for job '+j.id);
                // Use actual textual outcome; color alone is not sufficient.
                assert.equal(await row.locator('td').last().innerText(),j.missed?'Missed':'On time');
            }
        }
        const deadlineBase = await run();
        await deadlines(deadlineBase,2,deadlineSource);
        const releaseRecord=deadlineBase.events.findIndex(e=>e[0]===30&&e[1]===1)+1;
        await page.locator('#timeline-marker-select').selectOption({label:'Sensor app checkpoints · Tick 3 · D'});
        assert.match(await page.locator('#timeline-selected-records').innerText(),new RegExp('Due from record '+releaseRecord+' — Job 1 due tick'));
        const late = replace(deadlineSource,'WORK_TICKS 2','WORK_TICKS 5');
        await edit(late);
        const lateResult = await run();
        await deadlines(lateResult,5,late);
        assert.notEqual(lateResult.elfHash,deadlineBase.elfHash);
        const equality = replace(deadlineSource,'WORK_TICKS 2','WORK_TICKS 3');
        await edit(equality);
        const equalResult=await run();
        await deadlines(equalResult,3,equality);
        assert.notEqual(equalResult.elfHash,lateResult.elfHash);
        const deadlineTransfer=replace(replace(deadlineSource,'DEADLINE_TICKS 3','DEADLINE_TICKS 4'),'WORK_TICKS 2','WORK_TICKS 4');
        await edit(deadlineTransfer);
        await deadlines(await run(),4,deadlineTransfer,4);
        const changedPeriod=replace(replace(replace(deadlineSource,'JOB_PERIOD_TICKS 8','JOB_PERIOD_TICKS 6'),'DEADLINE_TICKS 3','DEADLINE_TICKS 2'),'WORK_TICKS 2','WORK_TICKS 3');
        await edit(changedPeriod);
        await deadlines(await run(),3,changedPeriod,2,6);
        const partial = replace(deadlineSource,'while (xTaskGetTickCount() - start < WORK_TICKS)','while (job == 3 || xTaskGetTickCount() - start < WORK_TICKS)');
        await edit(partial);
        const partialResult=await run();
        assert.equal(partialResult.status,0);
        assert.equal(partialResult.stepCount,partialResult.stepLimit);
        verifyIdentity(partialResult,partial,scenarioOf('meeting-deadlines'));
        assert.deepEqual(rows(partialResult,30),[[30,1,0,3],[30,2,8,11],[30,3,16,19]]);
        assert.deepEqual(rows(partialResult,31),[[31,1,0,0],[31,2,8,0],[31,3,16,0]]);
        assert.deepEqual(rows(partialResult,32),[[32,1,2,0],[32,2,10,0]]);
        assert.equal(await page.locator('#deadline-summary').getAttribute('data-successful-capture'),'false');
        assert.equal(await page.locator('#deadline-summary').getAttribute('data-complete-jobs'),'2');
        assert.equal(await page.locator('#deadline-summary').getAttribute('data-throughput'),null);
        const unfinished = page.locator('#deadline-table [data-job-id="3"]');
        assert.equal(await unfinished.getAttribute('data-state'),'incomplete');
        assert.equal(await unfinished.getAttribute('data-completion-tick'),'');
        assert.equal(await unfinished.getAttribute('data-response-ticks'),'');
        assert.equal(await unfinished.getAttribute('data-missed'),'');
        assert.match(await unfinished.innerText(),/incomplete/i);
        // App markers are conventions. A complete terminal horizon without
        // every declared job record is not a successful evidence capture.
        let missing=deadlineSource;
        for(const marker of ['lab_event(30, job, release, due);','lab_event(31, job, start, 0);','lab_event(32, job, completion, 0);'])
            missing=replace(missing,marker,'if (job != 3) '+marker);
        await edit(missing);
        const missingRecords=await run();
        assertComplete(missingRecords);
        assert.deepEqual(missingRecords.events.at(-1),[100,4,2,32]);
        assert.deepEqual(rows(missingRecords,32).map(e=>e[1]),[1,2,4]);
        assert.equal(await page.locator('#deadline-summary').getAttribute('data-complete-jobs'),'3');
        assert.equal(await page.locator('#deadline-summary').getAttribute('data-successful-capture'),'false');
        assert.equal(await page.locator('#deadline-summary').getAttribute('data-throughput'),null);
        const outsideWorkload=replace(deadlineSource,'WORK_TICKS 2','WORK_TICKS 8');
        await edit(outsideWorkload);
        const guard=await run();
        assert.equal(guard.status,2);
        assert.equal(guard.error,99);
        assert.equal(rows(guard,100).length,0);
        assert.equal(rows(guard,99).length,1);
        console.log('PASS chapter1 deadline responses 2/5/3, misses 0/4/0, same throughput, transfer and honest incomplete/invalid capture');

        await edit(deadlineSource+'\n#error chapter1_invalid_source\n');
        const syntax=await run();
        assert.equal(typeof syntax.error,'string');
        assert(!syntax.events);
        assert(syntax.diagnostics.some(d=>d.includes('chapter1_invalid_source')));
        assert.match(await status.innerText(),/failed/i);
        await reset(deadlineSource);
        let interception;
        const intercepted=new Promise(resolve=>{interception=resolve;});
        await page.route('**/assets/tcc-rv32.wasm',async route=>{
            interception();
            await new Promise(resolve=>setTimeout(resolve,600));
            try { await route.continue(); } catch {}
        });
        await page.click('#run');
        // Do not race against a not-yet-started worker: wait for the actual
        // compiler asset request to be delayed, then invalidate in-flight work.
        let interceptionTimer;
        try {
            await Promise.race([intercepted,new Promise((_,reject)=>{
                interceptionTimer=setTimeout(()=>reject(Error('Compiler asset request not observed')),10000);
            })]);
        } finally { clearTimeout(interceptionTimer); }
        await edit(equality); // terminate the active run, never render its eventual response
        await page.waitForTimeout(800);
        assert.equal(await page.evaluate(()=>window.output),null);
        assert.match(await status.innerText(),/edited/i);
        await page.unroute('**/assets/tcc-rv32.wasm');
        await deadlines(await run(),3,equality);
        await reset(deadlineSource);

        await page.goto(local('playground/')); await ready();
        assert.equal(await selector.inputValue(),scenarioOf('first-run'));
        assert.equal(await editor.inputValue(),first,'Independent playground draft');
        const optionValues=await selector.locator('option').evaluateAll(options=>options.map(o=>o.value));
        for (const value of LESSONS.map(scenarioOf)) assert(optionValues.includes(value),'Playground starter '+value);
        for (const value of ['starter','reference','busy']) assert(optionValues.includes(value),'Feasibility starter '+value);
        const playgroundEdit=replace(first,'READING_BASE 37','READING_BASE 777');
        await edit(playgroundEdit);
        await periodic(await run(),777,6,playgroundEdit,scenarioOf('first-run'));
        await selector.selectOption(scenarioOf('two-task-timeline'));
        assert.equal(await editor.inputValue(),timeline,'Different playground starter has own draft');
        await edit(replace(timeline,'STATUS_PERIOD_TICKS 6','STATUS_PERIOD_TICKS 5'));
        await selector.selectOption(scenarioOf('first-run'));
        assert.equal(await editor.inputValue(),playgroundEdit);
        await page.reload(); await ready();
        assert.equal(await selector.inputValue(),scenarioOf('first-run'));
        assert.equal(await editor.inputValue(),playgroundEdit);
        await openLesson('first-run');
        assert.equal(await editor.inputValue(),unseen,'Playground did not overwrite lesson draft');
        await openLesson('two-task-timeline');
        assert.equal(await editor.inputValue(),timelineEdit,'Playground did not overwrite second lesson draft');
        await periodic(await run(),37,3,timelineEdit,scenarioOf('two-task-timeline'));
        console.log('PASS learner edits invalidate prior run; real syntax diagnostics and playground/lesson drafts remain separate');

        // Verify an actual result, not just an empty view, at all specified widths.
        for (const width of [320,375,390,430,820,1280,1440]) {
            await page.setViewportSize({width,height:800});
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Course page overflow at '+width);
        }
        // Narrow-screen run feedback is beside the controls, not only at
        // the bottom of the source panel. Running must not unexpectedly move
        // the learner away from their program; navigation is an explicit link.
        await page.setViewportSize({width:320,height:740});
        await openLesson('first-run');
        await reset(first);
        const inspectLink=page.locator('#inspect-results');
        assert(await inspectLink.isHidden(),'No jump to stale/absent results');
        assert.equal(await status.getAttribute('role'),'status');
        assert.equal(await status.getAttribute('aria-live'),'polite');
        await page.locator('#run').scrollIntoViewIfNeeded();
        await page.locator('#run').focus();
        const beforeRun=await page.evaluate(()=>({scrollY, focus:document.activeElement?.id}));
        assert.equal(beforeRun.focus,'run');
        await page.keyboard.press('Enter');
        await page.waitForFunction(()=>window.output!==null,{}, {timeout:35000});
        const narrowResult=await page.evaluate(()=>window.output);
        await assertConsole(page,narrowResult);
        assert.equal(await page.locator('#trace-details').evaluate(e=>e.open),false,'Trace starts collapsed on narrow page');
        assert.equal(await status.innerText(),'Completed');
        assert.equal(await page.locator('#results-status').textContent(),'Completed');
        assert.equal(await page.locator('#results-status').getAttribute('role'),null,'One live status region');
        assert.equal(await page.locator('#results-status').getAttribute('aria-live'),null,'Mirror does not announce twice');
        const afterRun=await page.evaluate(()=>({scrollY, focus:document.activeElement?.id, tag:document.activeElement?.tagName}));
        assert(Math.abs(afterRun.scrollY-beforeRun.scrollY)<=24,'Run completion does not steal scroll');
        assert(afterRun.focus==='run'||afterRun.tag==='BODY','No automatic focus jump to results');
        const runBox=await page.locator('#run').boundingBox();
        const statusBox=await status.boundingBox();
        assert(runBox&&statusBox);
        assert(statusBox.y>=runBox.y && statusBox.y-(runBox.y+runBox.height)<150,'Live completion cue near Run controls');
        assert(statusBox.y>=0 && statusBox.y+statusBox.height<=740,'Completion cue is on screen after run');
        assert(await inspectLink.isVisible());
        assert.equal(await inspectLink.getAttribute('href'),'#results-heading');
        assert.match(await inspectLink.innerText(),/inspect results/i);
        await inspectLink.focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(()=>location.hash==='#results-heading');
        assert(await page.locator('#results-heading').evaluate(e=>{
            const rect=e.getBoundingClientRect();return rect.top>=0&&rect.top<innerHeight;
        }),'Explicit keyboard navigation brings results into view');
        assert.equal(await page.evaluate(()=>document.activeElement?.id),'results-heading','Fragment target accepts keyboard focus');
        await periodic(narrowResult,37,6,first,scenarioOf('first-run'));
        assert(await page.locator('#trace-details').evaluate(e=>e.open));
        const legend=await page.locator('#result').innerText();
        assert.match(legend,/TCB means task control block/i);
        assert.match(legend,/Effective priority is the priority currently used by the scheduler/i);
        assert.match(legend,/Other switch-ins have no application task-handle mapping/i);
        assert.match(legend,/An address can be reused: lifetime numbers follow observed kernel creation\/deletion records/i);
        assert.match(legend,/idle task/i);
        await edit(first+'\n#error narrow_screen_diagnostic\n');
        assert(await inspectLink.isHidden(),'Edit invalidates result jump');
        const narrowError=await run();
        assert.equal(typeof narrowError.error,'string');
        assert(await inspectLink.isVisible(),'Failure also offers explicit jump to details');
        assert.match(await status.innerText(),/failed/i);
        await reset(first);
        console.log('PASS 320px nearby live run cue, no auto-scroll/focus, keyboard result jump, trace terminology and failure feedback');

        await setTheme(page,'light');
        const light=await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor);
        await setTheme(page,'dark');
        const dark=await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor);
        assert.notEqual(light,dark);
        await setTheme(page,'system');
        await page.emulateMedia({colorScheme:'light'});
        assert.equal(await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),light);
        await page.emulateMedia({colorScheme:'dark'});
        assert.equal(await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),dark);
        await page.locator('#code').focus();
        await page.keyboard.press('Tab');
        const focused=await page.evaluate(()=>({id:document.activeElement?.id,outline:getComputedStyle(document.activeElement).outlineStyle}));
        assert(focused.id&&focused.id!=='code'&&focused.outline!=='none','Keyboard moves with visible focus');
        for(const path of ['', 'playground/']) {
            await page.goto(local(path));
            for(const width of [320,375,390,430,820,1280,1440]) {
                await page.setViewportSize({width,height:800});
                assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),path+' overflow at '+width);
            }
        }

        // A separate emulated touch device with storage unavailable. Storage
        // fallback may lose persistence but must not make the experiment unusable.
        const mobile = await browser.newPage({serviceWorkers:'block',viewport:{width:375,height:812},isMobile:true,hasTouch:true});
        monitor(mobile);
        try {
            await mobile.addInitScript(()=>Object.defineProperty(window,'localStorage',{
                get(){throw new Error('Storage unavailable');}
            }));
            await mobile.goto(lessonURL('first-run'));
            await mobile.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
            assert.match(await mobile.locator('#draft-status').innerText(),/storage is unavailable/i);
            await mobile.locator('#code').fill(firstEdit);
            await mobile.locator('#run').tap();
            await mobile.waitForFunction(()=>window.output!==null,{}, {timeout:35000});
            const mobileResult=await mobile.evaluate(()=>window.output);
            assertComplete(mobileResult);
            verifyIdentity(mobileResult,firstEdit,scenarioOf('first-run'));
            assert.deepEqual(rows(mobileResult,20).map(e=>e[3]),[53,54,55,56]);
            await editorTools(mobile);
            await mobile.locator('#reset').tap();
            assert.equal(await mobile.locator('#code').inputValue(),first);
            assert(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        } finally {
            await mobile.close();
        }
        assert.deepEqual(external,[],'Course has no remote compile/CDN requests');
        assert.deepEqual(outsidePath,[],'All course requests remain on the project subpath');
        assert.deepEqual(pageErrors,[],'No browser page errors');
        console.log('PASS deep routes, landing and playground navigation, viewport widths, themes, keyboard, touch and storage fallback');
    } finally {
        await page.close();
    }
}
