// Dependency-closure negatives modify a virtual copy of the *actual* release
// graph. They do not replace browser execution/board build or integrity tests.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {verifyStage,pinDocument} from '../../tools/build-offline.mjs';
import {verifyLearnerGraph,verifyDocumentNetwork,verifyStylesheet} from '../../tools/verify-offline-graph.mjs';
const stage=resolve(process.env.SITE_DIR||'.build/site');
const manifest=JSON.parse(await readFile(join(stage,'release.json'),'utf8'));
const root=join(stage,'releases',manifest.id);
const names=manifest.files.map(f=>f.path);
const get=name=>readFile(join(root,name));
const asJson=async name=>JSON.parse(await get(name));
const run=async ({drop=[],changes=new Map()}={})=>
  verifyLearnerGraph({names:names.filter(n=>!drop.includes(n)),read:name=>changes.get(name)??get(name)});
await run();
if(manifest.retainedReleases.length) {
  // Real previous publication bytes are retained by the publication command.
  // Verify these with the immutable integrity contract, not today's schema.
  const result=await verifyStage(stage);
  assert.deepEqual(result.release.retainedReleases,manifest.retainedReleases);
  console.log('PASS immutable integrity of actual retained publication(s)',manifest.retainedReleases);
}
const bad=async(name,mutate,pattern)=>{
  const value=await asJson(name); mutate(value);
  await assert.rejects(run({changes:new Map([[name,Buffer.from(JSON.stringify(value))]])}),pattern);
};
for(const [description,html] of [
  ['external executable','<script src="https://cdn.example.invalid/compiler.js"></script>'],
  ['scheme-relative style','<link rel="stylesheet" href="//cdn.example.invalid/site.css">'],
  ['unlabelled citation','<a href="https://example.invalid/">reference</a>'],
  ['single-quoted resource',"<script src='worker.js'></script>"],
  ['unquoted resource','<img src=icon.svg>'],
  ['unexpected attribute whitespace','<script src = "worker.js"></script>'],
  ['duplicate resource','<script src="worker.js" src="https://example.invalid/worker.js"></script>'],
  ['inline code','<script>fetch("https://example.invalid/")</script>'],
  ['event handler','<button onclick="fetch(\'https://example.invalid/\')">run</button>'],
  ['srcset','<img src="icon.svg" srcset="https://example.invalid/icon.svg 2x">'],
  ['embedded frame','<iframe src="lesson.html"></iframe>'],
]) assert.throws(()=>verifyDocumentNetwork(html,description),/Offline dependency:/);
assert.doesNotThrow(()=>verifyDocumentNetwork('<a data-online-only="true" href="https://example.invalid/reference">Optional citation</a>', 'explicit online citation'));
// The pinner must target the actual src attribute, not the suffix of data-src.
const pinned=pinDocument('<head><script data-src="unused" src="worker.js"></script></head><footer></footer>',
  'index.html',new Set(['worker.js']),[]);
assert.match(pinned,/data-src="unused" src="\.\/releases\/__FREERTOS_OFFLINE_RELEASE_ID__\/worker\.js"/);

for(const css of ['@import "https://example.invalid/style.css";','body{background:url(//example.invalid/a.png)}','body{background-image:image-set("https://example.invalid/a.png" 1x)}','body{background:url("./missing.png")}'])
  assert.throws(()=>verifyStylesheet(css,'workbench.css',name=>names.includes(name)),/Offline dependency:/);
await assert.rejects(run({drop:['fonts/plex-sans.woff2']}),/missing stylesheet resource/);
await assert.rejects(run({drop:['source-import.js']}),/missing learner file|missing page resource/);
await bad('assets/manifest.json',m=>{delete m.buildCommands;},/missing fixed build argument metadata/);
await bad('assets/manifest.json',m=>{delete m.buildCommands.browser['freertos-browser'];},/browser build argument profile coverage mismatch/);
await bad('assets/manifest.json',m=>{m.buildCommands.browser['freertos-preemptive-200hz'].compile.push('-DQA_FORGED=1');},/browser build argument metadata mismatch/);
await bad('assets/manifest.json',m=>{delete m.buildCommands.pico2.model;},/Pico 2 build argument profile coverage mismatch/);
await bad('assets/manifest.json',m=>{m.buildCommands.pico2['actual-memory'].link=m.buildCommands.pico2['actual-memory'].link.filter(a=>a!=='--require-defined=lesson_main');},/Pico 2 build argument metadata mismatch/);
const first=(await asJson('course-inventory.json')).chapters[0].lessons[0];
await assert.rejects(run({drop:[first.route+'index.html']}),/missing learner file/);
await bad('assets/manifest.json',m=>{delete m.assets['tcc-rv32.wasm'];},/missing runtime dependency/);
await bad('assets/manifest.json',m=>{m.profiles['freertos-browser'].objects=m.profiles['freertos-browser'].objects.filter(n=>n!=='tasks.o');},/incomplete fixed profile/);
await bad('assets/manifest.json',m=>{assert(m.profiles['freertos-browser'].objects.includes('event_groups.o'));m.profiles['freertos-browser'].objects=m.profiles['freertos-browser'].objects.filter(n=>n!=='event_groups.o');},/incomplete fixed profile/);
await bad('assets/manifest.json',m=>{const p=m.profiles['freertos-preemptive-200hz'];assert(p.objects.some(n=>n.endsWith('/event_groups.o')));p.objects=p.objects.filter(n=>!n.endsWith('/event_groups.o'));},/incomplete fixed profile/);
await bad('assets/sources.json',m=>{assert(Object.hasOwn(m,'/kernel112/include/event_groups.h'));delete m['/kernel112/include/event_groups.h'];},/missing source\/config/);
const timer1='freertos-timers-daemon-1-100hz',timer3='freertos-timers-daemon-3-100hz';
for(const id of [timer1,timer3]){
  await bad('assets/manifest.json',m=>{const p=m.profiles[id];assert(p.objects.some(n=>n.endsWith('/timers.o')));p.objects=p.objects.filter(n=>!n.endsWith('/timers.o'));},/incomplete fixed profile/);
  await bad('assets/manifest.json',m=>{delete m.assets[m.profiles[id].objects.find(n=>n.endsWith('/timers.o'))];},/missing runtime dependency/);
  await bad('assets/manifest.json',m=>{m.profiles[id].timerQueueLength=4;},/timer profile metadata mismatch/);
}
await bad('assets/sources.json',m=>{assert(Object.hasOwn(m,'/kernel112/include/timers.h'));delete m['/kernel112/include/timers.h'];},/missing source\/config/);
await bad('assets/manifest.json',m=>{m.profiles['freertos-browser'].timersEnabled=true;},/timer profile metadata mismatch/);
await bad('assets/manifest.json',m=>{m.scenarioProfiles['ch13-timer-callback-under-load']=[timer3,timer1];},/scenario\/profile mismatch/);
await bad('assets/manifest.json',m=>{m.scenarioProfiles['ch1-first-run'].push(timer1);},/scenario\/profile mismatch/);
// Even internally consistent digests cannot silently alter the qualified
// preset's semantic configuration.
const alteredManifest=await asJson('assets/manifest.json'),alteredSources=await asJson('assets/sources.json');
const timerConfig=alteredManifest.profiles[timer1].configPath;
assert.match(alteredSources[timerConfig],/^#define configTIMER_QUEUE_LENGTH 3$/m);
alteredSources[timerConfig]=alteredSources[timerConfig].replace(/^#define configTIMER_QUEUE_LENGTH 3$/m,'#define configTIMER_QUEUE_LENGTH 9');
alteredManifest.profiles[timer1].configSha256=createHash('sha256').update(alteredSources[timerConfig]).digest('hex');
await assert.rejects(run({changes:new Map([['assets/manifest.json',Buffer.from(JSON.stringify(alteredManifest))],['assets/sources.json',Buffer.from(JSON.stringify(alteredSources))]])}),/timer profile configuration mismatch/);
await bad('assets/manifest.json',m=>{m.profiles['freertos-preemptive-200hz'].setupPaths=m.profiles['freertos-preemptive-200hz'].setupPaths.filter(n=>n!=='/support.c');},/incomplete fixed profile/);
const memory='freertos-memory-100hz';
await bad('assets/manifest.json',m=>{delete m.profiles[memory];},/missing fixed profile/);
await bad('assets/manifest.json',m=>{delete m.assets[m.profiles[memory].objects.find(n=>n.endsWith('/heap_4.o'))];},/missing runtime dependency/);
await bad('assets/manifest.json',m=>{m.profiles[memory].objects=m.profiles[memory].objects.filter(n=>!n.endsWith('/queue.o'));},/incomplete fixed profile/);
await bad('assets/manifest.json',m=>{m.profiles[memory].setupPaths=m.profiles[memory].setupPaths.filter(n=>n!=='/support.c');},/incomplete fixed profile/);
for (const field of ['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark']) {
  await bad('assets/manifest.json',m=>{delete m.profiles[memory][field];},/memory profile metadata mismatch/);
  await bad('assets/manifest.json',m=>{m.profiles['freertos-browser'][field]=true;},/memory profile metadata mismatch/);
}
await bad('assets/manifest.json',m=>{m.scenarioProfiles.memory_probe=['freertos-browser'];},/scenario\/profile mismatch/);
await bad('assets/manifest.json',m=>{m.scenarioProfiles['ch1-first-run']=['freertos-browser',memory];},/scenario\/profile mismatch/);
const memoryManifest=await asJson('assets/manifest.json'),memorySources=await asJson('assets/sources.json');
const memoryConfig=memoryManifest.profiles[memory].configPath;
assert(memorySources[memoryConfig].includes('#define configUSE_MALLOC_FAILED_HOOK 1'));
memorySources[memoryConfig]=memorySources[memoryConfig].replace('#define configUSE_MALLOC_FAILED_HOOK 1','#define configUSE_MALLOC_FAILED_HOOK 0');
memoryManifest.profiles[memory].configSha256=createHash('sha256').update(memorySources[memoryConfig]).digest('hex');
await assert.rejects(run({changes:new Map([['assets/manifest.json',Buffer.from(JSON.stringify(memoryManifest))],['assets/sources.json',Buffer.from(JSON.stringify(memorySources))]])}),/memory profile configuration mismatch/);
await bad('assets/manifest.json',m=>{delete m.assets[m.pico2.profiles.actual.runtime];},/missing runtime dependency/);
await bad('assets/manifest.json',m=>{delete m.pico2.scenarioProfiles;},/invalid board manifest/);
await bad('assets/manifest.json',m=>{delete m.pico2.scenarioProfiles['ch1-first-run'];},/board scenario\/profile coverage mismatch/);
await bad('assets/manifest.json',m=>{m.pico2.scenarioProfiles['ch1-first-run']='actual-memory';},/board scenario\/profile mismatch/);
await bad('assets/manifest.json',m=>{m.pico2.scenarioProfiles['ch15-static-or-dynamic-queue']='actual';},/board scenario\/profile mismatch/);
await bad('assets/manifest.json',m=>{m.pico2.scenarioProfiles['ch15-fragmentation-and-heap-strategies']='actual-memory';},/board scenario\/profile mismatch/);
await bad('assets/manifest.json',m=>{delete m.assets[m.pico2.profiles['actual-memory'].runtime];},/missing runtime dependency/);
await bad('assets/manifest.json',m=>{m.pico2.profiles['actual-memory'].consoleStartPolicy='immediate';},/board console start policy mismatch/);
await bad('assets/manifest.json',m=>{m.pico2.profiles['actual-memory'].portAssemblySha256=null;},/board pinned port source identity mismatch/);
for (const key of ['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark']) {
  await bad('assets/manifest.json',m=>{delete m.pico2.profiles['actual-memory'][key];},/board memory capability mismatch/);
  await bad('assets/manifest.json',m=>{m.pico2.profiles.actual[key]=true;},/board memory capability mismatch/);
}
const changedBoardManifest=await asJson('assets/manifest.json');
const changedBoardProfile=changedBoardManifest.pico2.profiles['actual-memory'];
const changedBoardHeaders=await asJson('assets/'+changedBoardProfile.headers);
changedBoardHeaders[changedBoardProfile.configPath]=changedBoardHeaders[changedBoardProfile.configPath].replace('#define configUSE_MALLOC_FAILED_HOOK 1','#define configUSE_MALLOC_FAILED_HOOK 0');
changedBoardProfile.configSha256=createHash('sha256').update(changedBoardHeaders[changedBoardProfile.configPath]).digest('hex');
await assert.rejects(run({changes:new Map([['assets/manifest.json',Buffer.from(JSON.stringify(changedBoardManifest))],['assets/'+changedBoardProfile.headers,Buffer.from(JSON.stringify(changedBoardHeaders))]])}),/board fixed config mismatch/);
await bad('assets/pico2-kit.json',kit=>{delete kit.profiles['actual-memory'];},/invalid native source export kit/);
await bad('assets/pico2-kit.json',kit=>{delete kit.files['firmware/pico2/lesson/memory/FreeRTOSConfig.h'];},/missing native source export member/);
await bad('assets/pico2-kit.json',kit=>{kit.files['firmware/pico2/FreeRTOSConfig.h']+='\n';},/native source export configuration mismatch/);
await bad('assets/manifest.json',m=>{delete m.pico2.consoleStartPolicy;},/board console start policy mismatch/);
await bad('assets/manifest.json',m=>{m.pico2.profiles.model.consoleStartPolicy='start-immediately';},/board console start policy mismatch/);
await bad('assets/sources.json',m=>{delete m['/'+first.scenario+'.c'];},/missing source\/config/);
await bad('assets/sources.json',m=>{m['/FreeRTOSConfig.h']+='\n';},/profile config mismatch/);
await bad('assets/pico2-rv32/model/headers.json',m=>{m['/model/lab_model.h']+='\n';},/board config mismatch/);
await bad('assets/pico2-kit.json',kit=>{delete kit.files['build.sh'];},/missing native source export member/);
await bad('assets/pico2-kit.json',kit=>{delete kit.consoleStartPolicy;},/invalid native source export kit/);
const landing=(await get('index.html')).toString();
await assert.rejects(run({changes:new Map([['index.html',Buffer.from(landing.replace(/<link rel="icon"[^>]*>/,''))]])}),/missing page resource icons\/terminal.svg/);
const playground=(await get('playground/index.html')).toString();
const altered=playground.replace(/(<script id="workbench-config" type="application\/json">)([\s\S]*?)(<\/script>)/,(_,a,b,c)=>{
  const config=JSON.parse(b);config.scenarios.shift();return a+JSON.stringify(config)+c;
});
await assert.rejects(run({changes:new Map([['playground/index.html',Buffer.from(altered)]])}),/playground does not cover every lesson/);
console.log('PASS exact learner closure and network/resource/profile/source/board/route dependency negative fixtures');
