// Validate closure of the *learner* graph, in addition to file-level integrity.
// The input is generated HTML/CSS and manifest schemas, not arbitrary HTML or JS.
// Live browser tests exercise dynamic requests and the actual WASM execution.
import { createHash } from 'node:crypto';
import path from 'node:path';
const sha = text => createHash('sha256').update(text).digest('hex');
const fail = message => { throw Error('Offline dependency: ' + message); };
const own = (obj,key) => !!obj && Object.prototype.hasOwnProperty.call(obj,key);
const object = x => x && typeof x==='object' && !Array.isArray(x);
const token = x => typeof x==='string' && /^[a-zA-Z0-9_-]+$/.test(x);
const relativePath = x => typeof x==='string' && x.length>0 && x.split('/').every(p => /^[a-zA-Z0-9_.-]+$/.test(p) && p!=='.' && p!=='..');
const list = x => Array.isArray(x) && x.length>0 && new Set(x).size===x.length;
const textMember = (map,key) => own(map,key) && typeof map[key]==='string' && map[key].length>0;
const json = (bytes,name) => {
  try { const value=JSON.parse(bytes); if(!object(value)) throw Error(); return value; }
  catch { fail('invalid JSON object '+name); }
};
function argvTemplate(text,name,keys){
  const matches=[...text.matchAll(new RegExp('^const '+name+'=Object\\.freeze\\((\\{[\\s\\S]*?\\})\\);$','gm'))];
  if(matches.length!==1)fail('missing or duplicate fixed build argument template '+name);
  const template=json(matches[0][1],name);
  if(JSON.stringify(Object.keys(template).sort())!==JSON.stringify([...keys].sort())||
     Object.values(template).some(values=>!Array.isArray(values)||values.length<1||values.length>128||
       values.some(value=>typeof value!=='string'||!/^[!-~]{1,240}$/.test(value))))fail('invalid fixed build argument template '+name);
  return template;
}
const sharedRuntimeAssets = ['sources.json','tcc-rv32.mjs','tcc-rv32.wasm','ld.mjs','ld-new.wasm','emulator.wasm','pico2-kit.json'];
const sharedFiles = ['theme.js','offline.js','offline.css','observations.js','zip.js','source-import.js','workbench.js','workbench.css',
  'worker.js','pico2-worker.js','pico2/build.js','pico2/uf2.js','course-inventory.json','index.html','playground/index.html','experiment/index.html'];
const timerProfiles={'freertos-timers-daemon-1-100hz':1,'freertos-timers-daemon-3-100hz':3};
const timerScenarios={
  timer_probe:Object.keys(timerProfiles),
  'ch13-one-shot-and-periodic-timers':['freertos-timers-daemon-3-100hz'],
  'ch13-timer-callback-under-load':Object.keys(timerProfiles),
  'ch13-timer-command-queue':['freertos-timers-daemon-1-100hz']
};
const memoryProfile='freertos-memory-100hz';
const memoryScenarios={
    memory_probe:[memoryProfile],
    'ch15-static-or-dynamic-queue':[memoryProfile],
    'ch15-bounded-heap-allocation-failure':[memoryProfile],
    'ch15-stack-headroom-and-watermark':[memoryProfile],
};
const memoryFields=['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark'];
const fixedActualProfiles=['freertos-browser','freertos-noslice-100hz','freertos-cooperative-100hz','freertos-preemptive-200hz',...Object.keys(timerProfiles),memoryProfile];
function configInteger(text,name) {
  const vals=[...text.matchAll(new RegExp('^#define '+name+' ([0-9]+)$','gm'))];
  return vals.length===1?Number(vals[0][1]):null;
}
const coreSourcePaths = ['/image.ld','/console.c','/headers/stddef.h','/headers/stdint.h','/headers/stdio.h',
  '/headers/stdlib.h','/headers/string.h','/kernel112/include/FreeRTOS.h','/kernel112/include/task.h',
  '/kernel112/include/queue.h','/kernel112/include/list.h','/kernel112/include/semphr.h','/kernel112/include/event_groups.h','/kernel112/include/timers.h',
  '/kernel112/portable/GCC/RISC-V/portmacro.h'];
const boardMemoryScenarios=new Set(['ch15-static-or-dynamic-queue','ch15-bounded-heap-allocation-failure','ch15-stack-headroom-and-watermark']);
const boardTokens=['actual','model','actual-memory'];
const boardConfigHashes={actual:'ce3df83281dcd5bfc38e3bc9d615e3b1020740fea413681ffcc79b3c52d9e164',model:'99f8b6ea135890fd0bbbd97e472ccbe0bde9d82086c55afc7f9f9b5560b436cc','actual-memory':'e9c3402af2785ed0bea9e8ac1c34bbb07d4f322f45bbc6b88bd2f1e54d4a4089'};
const boardMemoryFields=['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark'];
const armCommon='firmware/pico2/FreeRTOSConfig.h';
const armCommonHash='ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40';
const armConfigHashes={
  actual:{'firmware/pico2/lesson/FreeRTOSConfig.h':'59c6e8e9055025fd48f336ca4dd01d0ffb31865251a58d7a2fbb0fdb036bfa7b',[armCommon]:armCommonHash},
  model:{'runtime/rv32/model/lab_model.h':boardConfigHashes.model},
  'actual-memory':{'firmware/pico2/lesson/memory/FreeRTOSConfig.h':'b67db8a84a6251b0acf149915df83c9ff645da02531f5dcc5e6be74d28ac86d8',[armCommon]:armCommonHash}
};
const boardWrapSymbols=['__ctzdi2','malloc','calloc','realloc','free','sprintf','snprintf','vsnprintf','printf','vprintf','puts','putchar','getchar'];
function boardProfileFor(scenario,mode,profiles) {
  if(!list(profiles)) return null;
  if(boardMemoryScenarios.has(scenario))
    return mode==='freertos-browser'&&profiles.length===1&&profiles[0]==='freertos-memory-100hz'?'actual-memory':null;
  if(profiles.includes('freertos-memory-100hz')) return null;
  return mode==='freertos-browser'?'actual':mode==='concept-model'&&profiles.length===1&&profiles[0]==='concept-model'?'model':null;
}
const sourceKitFiles = ['README.md','build.sh','firmware/pico2/lesson/README.md','firmware/pico2/lesson/CMakeLists.txt',
  'firmware/pico2/lesson/board.c','firmware/pico2/lesson/FreeRTOSConfig.h','firmware/pico2/lesson/memory/FreeRTOSConfig.h','firmware/pico2/pins.json',
  'firmware/pico2/FreeRTOSConfig.h','firmware/pico2/THIRD_PARTY.md','runtime/rv32/model/lab_model.h',
  'tools/build-pico2-lesson.sh','tools/pico2-lesson-build-env.sh','tools/prepare-pico2-build.sh','tools/package-pico2-lesson.py','tools/board_profiles.py',
  'tests/firmware/verify_lesson.py','tests/firmware/verify_artifacts.py','tests/firmware/verify_console_gate.py','tests/firmware/verify_memory_profile.py'];

// Generated markup uses quoted attributes. Scan fetch-capable attributes in
// all tags, not just script/link/img; source sets and forms are unnecessary in
// the current shell and may not silently introduce a remote dependency.
export function verifyDocumentNetwork(text, name) {
  // Embedded workbench JSON and any inline scripts/styles are not HTML tags.
  const resources=[];
  const body=text.replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi, '<$1$2>');
  for (const match of body.matchAll(/<([a-z][a-z0-9:_-]*)\b([^<>]*)>/gi)) {
    const tag=match[1].toLowerCase(), attrs=new Map();
    for (const a of match[2].matchAll(/([a-z:_-][a-z0-9:_.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi)) {
      const key=a[1].toLowerCase();
      if(attrs.has(key)) fail('duplicate attribute '+key+' in '+name);
      if(['src','href'].includes(key)&&(a[2]===undefined||a[0]!==a[1]+'="'+a[2]+'"'))
        fail('resource URL must use the generated double-quoted attribute syntax in '+name);
      attrs.set(key,a[2]??a[3]??a[4]);
    }
    if (['iframe','frame','object','embed','base','form'].includes(tag) || attrs.has('srcset') ||
        (tag==='meta' && attrs.get('http-equiv')?.toLowerCase()==='refresh')) fail('unsupported automatic navigation/resource tag '+tag+' in '+name);
    if(tag==='script'&&!attrs.has('src')&&!(attrs.get('type')==='application/json'&&attrs.get('id')==='workbench-config'))
      fail('executable inline script in '+name);
    for (const [attr,value] of attrs) {
      if(/^on[a-z]/.test(attr)) fail('inline event handler in '+name);
      if (attr==='style' && /url\s*\(|@import/i.test(value)) fail('inline style resource in '+name+' (use a checked local stylesheet)');
      if (!['src','href','xlink:href','poster','action','formaction','data','background','ping'].includes(attr)) continue;
      if (!value || value!==value.trim() || /&#|&colon;|\\/.test(value)) fail('ambiguous URL in '+name);
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value.trim())) {
        if (tag==='a' && attr==='href' && /^https?:\/\//i.test(value) &&
            attrs.get('data-online-only')==='true') continue;
        fail('remote or unsupported resource '+tag+' '+attr+'='+value+' in '+name);
      }
      // Standard generated local src/href values are independently validated
      // and pinned by verifyStage. Unknown fetch-capable attributes would not
      // be pinned; forbid them rather than accidentally relying on root aliases.
      if (!value.startsWith('#') && !(attr==='src' && ['script','img','source'].includes(tag)) &&
          !(attr==='href' && ['link','a'].includes(tag))) fail('untracked local resource '+tag+' '+attr+' in '+name);
      if(tag==='script'||tag==='link') resources.push({tag,rel:attrs.get('rel'),url:value.split(/[?#]/)[0]});
    }
    if (tag==='link' && !['stylesheet','icon','preload','modulepreload'].includes(attrs.get('rel')))
      fail('unqualified link resource in '+name);
  }
  // Inline CSS is intentionally absent. Keep dependencies in checked local CSS.
  if (/<style\b/i.test(text)) fail('inline stylesheet in '+name);
  return resources;
}
export function verifyStylesheet(text,name,has) {
  const css=text.replace(/\/\*[\s\S]*?\*\//g,'');
  // All CSS in this generated shell is local and standalone; imports are not
  // currently used. Reject new imports unless this contract is extended/tested.
  if (/@import\b|image-set\s*\(|\\/i.test(css)) fail('unqualified stylesheet resource syntax in '+name);
  const found=Array.from(css.matchAll(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi));
  if ((css.match(/url\s*\(/gi)||[]).length!==found.length) fail('unparseable stylesheet URL in '+name);
  for (const match of found) {
    const url=(match[1]??match[2]??match[3]).trim();
    if (!url || /[\\%?#]/.test(url) || /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(url)) fail('non-local stylesheet resource '+url+' in '+name);
    const target=path.posix.normalize(path.posix.join(path.posix.dirname(name),url));
    if(!relativePath(target)||!has(target)) fail('missing stylesheet resource '+target+' in '+name);
  }
}

export async function verifyLearnerGraph({names,read}) {
  const files=new Set(names), has=name=>files.has(name);
  const must=name=>{if(!has(name)) fail('missing learner file '+name);};
  const jsonFile=async name=>{must(name);return json((await read(name)).toString('utf8'),name);};
  for(const file of sharedFiles) must(file);
  const runtime=await jsonFile('assets/manifest.json');
  if(runtime.version!==2 || !object(runtime.assets) || !object(runtime.profiles) ||
      !object(runtime.scenarioProfiles) || !object(runtime.scenarios)) fail('unsupported runtime manifest');
  const needAsset=name=>{
    if(!relativePath(name)||!own(runtime.assets,name)) fail('missing runtime dependency '+String(name));
    must('assets/'+name);
  };
  for(const name of sharedRuntimeAssets) needAsset(name);
  const guestArgv=argvTemplate((await read('worker.js')).toString('utf8'),'BROWSER_BUILD_ARGV',['actualCompile','modelCompile','linkPrefix','linkSuffix']);
  const boardArgv=argvTemplate((await read('pico2/build.js')).toString('utf8'),'PICO2_BUILD_ARGV',['compilePrefix','compileSuffix','linkPrefix','linkSuffix']);
  const commands=runtime.buildCommands;
  if(!object(commands)||JSON.stringify(Object.keys(commands).sort())!==JSON.stringify(['browser','pico2'])||
     !object(commands.browser)||!object(commands.pico2))fail('missing fixed build argument metadata');
  const sources=await jsonFile('assets/sources.json');
  const needSource=name=>{if(typeof name!=='string'||!name.startsWith('/')||!relativePath(name.slice(1))||!textMember(sources,name)) fail('missing source/config '+String(name));};
  for(const name of coreSourcePaths) needSource(name);
  for(const fixed of [...fixedActualProfiles,'concept-model']) if(!own(runtime.profiles,fixed)) fail('missing fixed profile '+fixed);
  if(Object.keys(runtime.profiles).length!==fixedActualProfiles.length+1) fail('unexpected fixed profile set');
  if(JSON.stringify(Object.keys(commands.browser).sort())!==JSON.stringify(Object.keys(runtime.profiles).sort()))
    fail('browser build argument profile coverage mismatch');
  for (const [id,profile] of Object.entries(runtime.profiles)) {
    if(!token(id)||!object(profile)||!['freertos-browser','concept-model'].includes(profile.modeToken)||
        !list(profile.objects)||!list(profile.setupPaths)||!profile.setupPaths.includes(profile.configPath)) fail('invalid profile '+id);
    for(const name of profile.objects) needAsset(name);
    for(const name of profile.setupPaths) needSource(name);
    // The fixed profiles are independent complete builds. A pruned object
    // list or omitted setup file would otherwise pass the manifest's own
    // asset-index check but break compilation or the source/config ZIP.
    const model=id==='concept-model', timer=Object.hasOwn(timerProfiles,id)?timerProfiles[id]:null;
    if(profile.modeToken!==(model?'concept-model':'freertos-browser')) fail('profile mode mismatch '+id);
    const prefix=id==='freertos-browser'?'':'profiles/'+id+'/';
    const config=model?'/model/lab_model.h':'/'+prefix+'FreeRTOSConfig.h';
    const objects=model?['model_start.o','model_support.o','console.o']:
      ['start.o','support.o','tasks.o','queue.o','event_groups.o',...(timer===null?[]:['timers.o']),'list.o','heap_4.o','port.o','portASM.o'].map(name=>prefix+name).concat('console.o');
    const setup=[config,model?'/model/start.S':'/start.S',model?'/model/support.c':'/support.c','/image.ld','/console.c'];
    if(profile.configPath!==config || JSON.stringify(profile.objects)!==JSON.stringify(objects) ||
        JSON.stringify(profile.setupPaths)!==JSON.stringify(setup)) fail('incomplete fixed profile '+id);
    const expectedCommands={compile:guestArgv[model?'modelCompile':'actualCompile'],
      link:[...guestArgv.linkPrefix,...objects.map(name=>'/'+name),...guestArgv.linkSuffix]};
    if(JSON.stringify(commands.browser[id])!==JSON.stringify(expectedCommands))fail('browser build argument metadata mismatch '+id);
    if(sha(sources[profile.configPath])!==profile.configSha256) fail('profile config mismatch '+id);
    if(memoryFields.some(field=>id===memoryProfile?profile[field]!==true:own(profile,field)))
      fail('memory profile metadata mismatch '+id);
    if(id===memoryProfile&&profile.configSha256!=='eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5')
      fail('memory profile configuration mismatch '+id);
    const enabled=model?null:timer!==null;
    if(profile.timersEnabled!==enabled||profile.timerDaemonPriority!==timer||
      profile.timerQueueLength!==(timer===null?null:3)||profile.timerStackDepthWords!==(timer===null?null:256))
      fail('timer profile metadata mismatch '+id);
    if(!model&&(configInteger(sources[config],'configUSE_TIMERS')!==Number(enabled)||
      (enabled&&[['configTIMER_TASK_PRIORITY',timer],['configTIMER_QUEUE_LENGTH',3],['configTIMER_TASK_STACK_DEPTH',256]]
        .some(([key,value])=>configInteger(sources[config],key)!==value)))) fail('timer profile configuration mismatch '+id);
  }
  const verifyScenario=(scenario,mode,profiles)=>{
    if(!token(scenario)||!own(runtime.scenarios,scenario)||runtime.scenarios[scenario]!==mode||
        !list(profiles)||profiles.some(id=>!own(runtime.profiles,id)||runtime.profiles[id].modeToken!==mode)||
        (own(timerScenarios,scenario)||own(memoryScenarios,scenario)?mode!=='freertos-browser'||JSON.stringify(profiles)!==JSON.stringify(timerScenarios[scenario]??memoryScenarios[scenario]):
            profiles[0]!==mode||profiles.some(id=>own(timerProfiles,id)||id===memoryProfile))||
        JSON.stringify(profiles)!==JSON.stringify(runtime.scenarioProfiles[scenario])) fail('scenario/profile mismatch '+scenario);
    needSource('/'+scenario+'.c');
  };
  for(const [scenario,mode] of Object.entries(runtime.scenarios)) verifyScenario(scenario,mode,runtime.scenarioProfiles[scenario]);
  if(Object.keys(runtime.scenarioProfiles).length!==Object.keys(runtime.scenarios).length) fail('unmatched scenario profile declarations');

  const board=runtime.pico2;
  if(!object(board)||board.target!=='rp2350-riscv'||!object(board.profiles)||!object(board.scenarios)||!object(board.scenarioProfiles)) fail('invalid board manifest');
  if(board.consoleStartPolicy!=='wait-for-usb-cdc-dtr') fail('board console start policy mismatch');
  const patch=board.pins?.portPatch;
  // This closure validator applies only to the current release; retained
  // immutable releases can legitimately predate this repair.
  if(!object(patch)||patch.file!=='preserve-tick-switch.patch'||
     !['sha256','originalSha256','patchedSha256'].every(key=>/^[a-f0-9]{64}$/.test(patch[key]))||
     board.profiles.actual?.portAssemblySha256!==patch.patchedSha256||board.profiles['actual-memory']?.portAssemblySha256!==patch.patchedSha256||board.profiles.model?.portAssemblySha256!==null)
    fail('board pinned port source identity mismatch');
  if(Object.keys(board.profiles).length!==boardTokens.length||boardTokens.some(id=>!own(board.profiles,id))) fail('unexpected fixed board profile set');
  if(JSON.stringify(Object.keys(commands.pico2).sort())!==JSON.stringify([...boardTokens].sort()))
    fail('Pico 2 build argument profile coverage mismatch');
  for(const id of boardTokens) {
    const profile=board.profiles[id];
    if(!object(profile) || profile.kernelLinked!==(id!=='model')) fail('invalid board profile '+id);
    if(profile.consoleStartPolicy!==board.consoleStartPolicy) fail('board console start policy mismatch '+id);
    if(boardMemoryFields.some(field=>id==='actual-memory'?profile[field]!==true:own(profile,field))) fail('board memory capability mismatch '+id);
    if(profile.configPath!==(id==='model'?'/model/lab_model.h':'/FreeRTOSConfig.h')||
        JSON.stringify(profile.includePaths)!==JSON.stringify(id==='model'?['/headers','/model']:['/headers','/FreeRTOS/include','/port','/'])||
        JSON.stringify(profile.wrapSymbols)!==JSON.stringify(boardWrapSymbols)) fail('board profile config/include mismatch '+id);
    const expectedCommands={compile:[...boardArgv.compilePrefix,...profile.includePaths.map(name=>'-I'+name),...boardArgv.compileSuffix],
      link:[...boardArgv.linkPrefix,...profile.wrapSymbols.map(name=>'--wrap='+name),...boardArgv.linkSuffix]};
    if(JSON.stringify(commands.pico2[id])!==JSON.stringify(expectedCommands))fail('Pico 2 build argument metadata mismatch '+id);
    for(const [field,filename] of [['headers','headers.json'],['runtime','runtime.o'],['script','runtime.ld']]) {
      if(profile[field]!=='pico2-rv32/'+id+'/'+filename) fail('board profile path mismatch '+id+' '+field);
      needAsset(profile[field]);
    }
    const headers=await jsonFile('assets/'+profile.headers);
    if(!textMember(headers,profile.configPath)||sha(headers[profile.configPath])!==profile.configSha256) fail('board config mismatch '+id);
    if(profile.configSha256!==boardConfigHashes[id]) fail('board fixed config mismatch '+id);
    if(id!=='model'&&[['configUSE_TIMERS',1],['configTIMER_TASK_PRIORITY',4],['configTIMER_QUEUE_LENGTH',8],['configTIMER_TASK_STACK_DEPTH',256]]
      .some(([key,value])=>configInteger(headers[profile.configPath],key)!==value)) fail('fixed board timer configuration mismatch');
  }
  if(Object.keys(board.scenarioProfiles).length!==Object.keys(board.scenarios).length) fail('board scenario/profile coverage mismatch');
  for(const [scenario, mode] of Object.entries(board.scenarios)) {
    if(!own(runtime.scenarios,scenario)||runtime.scenarios[scenario]!==mode) fail('board scenario mismatch '+scenario);
    const expected=boardProfileFor(scenario,mode,runtime.scenarioProfiles[scenario]);
    if(!expected||board.scenarioProfiles[scenario]!==expected) fail('board scenario/profile mismatch '+scenario);
  }
  const kit=await jsonFile('assets/pico2-kit.json');
  if(kit.schema!==1||kit.consoleStartPolicy!==board.consoleStartPolicy||!object(kit.files)||!object(kit.profiles)||!object(kit.profileConfigs)||Object.keys(kit.profiles).length!==boardTokens.length||boardTokens.some(id=>!own(kit.profiles,id))) fail('invalid native source export kit');
  for(const name of sourceKitFiles) if(!textMember(kit.files,name)) fail('missing native source export member '+name);
  if(Object.keys(kit.profileConfigs).length!==boardTokens.length) fail('native source export profile coverage mismatch');
  for(const id of boardTokens) {
    const configs=kit.profileConfigs[id],expected=armConfigHashes[id];
    if(!object(configs)||Object.keys(configs).length!==Object.keys(expected).length||
       Object.entries(expected).some(([name,hash])=>configs[name]!==hash||!textMember(kit.files,name)||sha(kit.files[name])!==hash))
      fail('native source export configuration mismatch '+id);
  }

  const inventory=await jsonFile('course-inventory.json');
  if(!list(inventory.chapters)||inventory.chapterCount!==inventory.chapters.length) fail('invalid chapter inventory');
  const routes=new Map(), scenarios=new Set();
  for(const chapter of inventory.chapters) {
    if(!object(chapter)||!list(chapter.lessons)) fail('invalid chapter lessons');
    for(const item of chapter.lessons) {
      if(!object(item)||!/^chapters\/\d+\/[a-z0-9-]+\/$/.test(item.route)||routes.has(item.route+'index.html')||scenarios.has(item.scenario))
        fail('invalid or duplicate course route '+item?.route);
      must(item.route+'index.html'); verifyScenario(item.scenario,item.mode,item.profiles);
      if(board.scenarios[item.scenario]!==item.mode) fail('lesson has no current board profile '+item.scenario);
      routes.set(item.route+'index.html',item.scenario); scenarios.add(item.scenario);
    }
  }
  if(routes.size!==inventory.lessonCount) fail('lesson count mismatch');

  const experiments=['starter','reference','busy'];
  if(Object.keys(board.scenarios).length!==scenarios.size) fail('board scenario coverage differs from course inventory');
  // The internal probes are not selectable lesson activities but still
  // exist in the runtime as test and qualification inputs.
  const runtimeScenarios=[...scenarios,...experiments,'lifecycle_probe','model_probe','timer_probe','memory_probe'];
  if(Object.keys(runtime.scenarios).length!==runtimeScenarios.length||runtimeScenarios.some(id=>!own(runtime.scenarios,id)))
    fail('runtime scenario coverage differs from inventory and explicit probes');
  for(const name of files) {
    if(name.endsWith('.css')) verifyStylesheet((await read(name)).toString('utf8'),name,has);
    if(!name.endsWith('.html')) continue;
    const text=(await read(name)).toString('utf8');
    const resources=verifyDocumentNetwork(text,name);
    const expect=(tag,file,rel)=>{if(!resources.some(r=>r.tag===tag&&r.url.endsWith('/'+file)&&(rel===undefined||r.rel===rel))) fail('missing page resource '+file+' in '+name);};
    for(const file of ['workbench.css','offline.css']) expect('link',file,'stylesheet');
    for(const file of ['theme.js','offline.js']) expect('script',file);
    expect('link','icons/terminal.svg','icon');
    if(name!=='index.html') for(const file of ['workbench.js','observations.js','zip.js','source-import.js']) expect('script',file);
    const match=/<script id="workbench-config" type="application\/json">([\s\S]*?)<\/script>/.exec(text);
    if(name==='index.html') { if(match) fail('unexpected landing workbench'); continue; }
    if(!match) fail('missing generated workbench config '+name);
    const config=json(match[1],name+' workbench config');
    if(!list(config.scenarios)) fail('empty workbench '+name);
    const seen=new Set();
    for(const item of config.scenarios) {
      if(!object(item)||seen.has(item.scenario)) fail('duplicate workbench scenario '+name);
      verifyScenario(item.scenario,item.mode,item.profiles??[item.mode]);seen.add(item.scenario);
    }
    if(name==='playground/index.html') {
      if(seen.size!==scenarios.size+experiments.length||[...scenarios,...experiments].some(id=>!seen.has(id))) fail('playground does not cover every lesson and experiment');
    } else if(name==='experiment/index.html') {
      if(seen.size!==experiments.length||experiments.some(id=>!seen.has(id))) fail('incomplete runtime experiment');
    } else if(!routes.has(name)||seen.size!==1||!seen.has(routes.get(name))) fail('workbench route not in inventory '+name);
  }
}
