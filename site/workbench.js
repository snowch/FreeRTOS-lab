'use strict';

// The UI never synthesizes execution results. Only the current worker's
// returned events are interpreted; the complete raw payload is inspectable.
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'scenario', 'profile-field', 'profile-select', 'profile-description', 'code', 'run', 'stop', 'reset', 'restore-draft', 'draft-status',
  'status', 'results-status', 'inspect-results', 'result', 'retry', 'download-source', 'download-bundle',
  'source-import-file', 'source-import-status', 'source-import-review', 'source-import-preview', 'source-import-apply', 'source-import-cancel',
  'scenario-description', 'config-files', 'execution-mode', 'mode-label', 'mode-description',
  'setup-heading', 'setup-description', 'stdout', 'console-note', 'compiler-diagnostics', 'diagnostics-output', 'trace-details', 'download-pico2', 'hardware-description', 'hardware-status', 'hardware-tools',
  'firmware-unavailable', 'firmware-port-note', 'firmware-controls', 'build-pico2', 'stop-pico2', 'download-uf2', 'download-elf',
  'firmware-status', 'firmware-diagnostics', 'firmware-diagnostics-output', 'firmware-artifacts', 'firmware-identity'
].map(id => [id, byId(id)]));
const workbenchConfig = JSON.parse(byId('workbench-config').textContent);
const assetBase = new URL('.', document.currentScript.src);
const courseBaseMeta = document.querySelector('meta[name="lab-base"]');
const courseBase = courseBaseMeta ? new URL(courseBaseMeta.content, location.href) : assetBase;
const starters = Object.fromEntries(workbenchConfig.scenarios.map(item =>
  [item.scenario, {...item, profiles: item.profiles ?? [item.mode], file: '/' + item.scenario + '.c'}]
));

let sources;
let expectedManifestHash;
let verifiedManifestBytes;
let verifiedManifest;
let verifiedBoardBuildSetup = false;
let boardBuildSetupError = false;
const MODES = Object.freeze({
  'freertos-browser': {
    mode: 'FreeRTOS (browser)', label: 'FreeRTOS (browser) · RV32 emulated CPU',
    timeDomain: 'virtual FreeRTOS ticks / emulated steps', configPath: '/FreeRTOSConfig.h',
    setupPaths: ['/FreeRTOSConfig.h', '/start.S', '/support.c', '/image.ld', '/console.c'],
    description: 'Actual FreeRTOS V11.2.0 on a single emulated RISC-V CPU. A tick corresponds to 10,000 modeled timer increments in this fixed profile. Ticks are modeled time, not browser elapsed milliseconds, Pico 2 measurements or a real-time guarantee.',
    setupHeading: 'Target setup (read-only)',
    setup: 'Fixed setup for this browser target: single RV32 machine, FreeRTOS RISC-V port, machine-timer tick, 1 MiB emulated RAM. The kernel and port objects are prebuilt. Each run compiles the edited application and links it to those fixed objects. Only main.c is editable.'
  },
  'concept-model': {
    mode: 'Concept model', label: 'Concept model',
    timeDomain: 'logical model slots (not emulator steps or kernel ticks)', configPath: '/model/lab_model.h',
    setupPaths: ['/model/lab_model.h', '/model/start.S', '/model/support.c', '/image.ld', '/console.c'],
    description: 'Original C teaching model compiled and executed in the browser, with no FreeRTOS kernel linked. Logical slots advance according to the program’s explicit rules and assumptions, not the emulator instruction count, FreeRTOS ticks, browser elapsed milliseconds or hardware time.',
    setupHeading: 'Model setup (read-only)',
    setup: 'The original C model runs on the same emulated CPU, with a different startup and support profile and no kernel objects. The C program itself controls logical slots. Only main.c is editable.'
  }
});
// The bounded profile IDs are a reviewed capability list, not editable flags.
// Exact values are verified against the generated runtime manifest and C header
// digest before a scenario can run. The mode is independent of this choice.
const PROFILE_SETTINGS = Object.freeze({
  'freertos-browser': {modeToken:'freertos-browser', label:'Preemptive · time slicing on · 100 Hz', preemption:true, timeSlicing:true, tickRateHz:100, timerIncrementsPerTick:10000, timersEnabled:false, timerDaemonPriority:null, timerQueueLength:null, timerStackDepthWords:null},
  'freertos-noslice-100hz': {modeToken:'freertos-browser', label:'Preemptive · time slicing off · 100 Hz', preemption:true, timeSlicing:false, tickRateHz:100, timerIncrementsPerTick:10000, timersEnabled:false, timerDaemonPriority:null, timerQueueLength:null, timerStackDepthWords:null},
  'freertos-cooperative-100hz': {modeToken:'freertos-browser', label:'Cooperative · time slicing off · 100 Hz', preemption:false, timeSlicing:false, tickRateHz:100, timerIncrementsPerTick:10000, timersEnabled:false, timerDaemonPriority:null, timerQueueLength:null, timerStackDepthWords:null},
  'freertos-preemptive-200hz': {modeToken:'freertos-browser', label:'Preemptive · time slicing on · 200 Hz', preemption:true, timeSlicing:true, tickRateHz:200, timerIncrementsPerTick:5000, timersEnabled:false, timerDaemonPriority:null, timerQueueLength:null, timerStackDepthWords:null},
  'freertos-timers-daemon-1-100hz': {modeToken:'freertos-browser', label:'100 Hz · timer service priority 1 · command queue 3', preemption:true, timeSlicing:true, tickRateHz:100, timerIncrementsPerTick:10000, timersEnabled:true, timerDaemonPriority:1, timerQueueLength:3, timerStackDepthWords:256},
  'freertos-timers-daemon-3-100hz': {modeToken:'freertos-browser', label:'100 Hz · timer service priority 3 · command queue 3', preemption:true, timeSlicing:true, tickRateHz:100, timerIncrementsPerTick:10000, timersEnabled:true, timerDaemonPriority:3, timerQueueLength:3, timerStackDepthWords:256},
  'freertos-memory-100hz': {modeToken:'freertos-browser', label:'Memory · static and dynamic allocation · 64 KiB heap_4 · 100 Hz', preemption:true, timeSlicing:true, tickRateHz:100, timerIncrementsPerTick:10000, timersEnabled:false, timerDaemonPriority:null, timerQueueLength:null, timerStackDepthWords:null,staticAllocation:true,kernelProvidedStaticMemory:true,mallocFailedHook:true,stackWatermark:true},
  'concept-model': {modeToken:'concept-model', label:'Standalone C concept model', preemption:null, timeSlicing:null, tickRateHz:null, timerIncrementsPerTick:null, timersEnabled:null, timerDaemonPriority:null, timerQueueLength:null, timerStackDepthWords:null}
});
const TIMER_SCENARIO_PROFILES = Object.freeze({
  'ch13-one-shot-and-periodic-timers':['freertos-timers-daemon-3-100hz'],
  'ch13-timer-callback-under-load':['freertos-timers-daemon-1-100hz','freertos-timers-daemon-3-100hz'],
  'ch13-timer-command-queue':['freertos-timers-daemon-1-100hz']
});
const MEMORY_PROFILE = 'freertos-memory-100hz';
const MEMORY_SCENARIO_PROFILES = Object.freeze({
  'ch15-static-or-dynamic-queue':[MEMORY_PROFILE],
  'ch15-bounded-heap-allocation-failure':[MEMORY_PROFILE],
  'ch15-stack-headroom-and-watermark':[MEMORY_PROFILE],
});
const MEMORY_FIELDS = ['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark'];
const profileChoices = new Map();
function selectedProfileId() {
  const allowed = starters[selected].profiles;
  const choice = profileChoices.get(selected);
  return allowed.includes(choice) ? choice : allowed[0];
}
function profileLabel(profileId) {
  return PROFILE_SETTINGS[profileId]?.label || profileId;
}
function activeProfile() {
  return verifiedManifest?.profiles?.[selectedProfileId()];
}
function fixedProfileSetup(id) {
  const settings = PROFILE_SETTINGS[id];
  const mode = MODES[settings.modeToken];
  const path = id === settings.modeToken ? mode.configPath : '/profiles/' + id + '/FreeRTOSConfig.h';
  const prefix=id==='freertos-browser'?'':'profiles/'+id+'/';
  const objects=settings.modeToken==='concept-model'?['model_start.o','model_support.o','console.o']:
    ['start.o','support.o','tasks.o','queue.o','event_groups.o',...(settings.timersEnabled?['timers.o']:[]),'list.o','heap_4.o','port.o','portASM.o'].map(name=>prefix+name).concat('console.o');
  return {mode, path, paths: [path, ...mode.setupPaths.slice(1)], objects};
}
let worker;
let deadline;
let runId = 0;
// Pico 2 builds are a separate physical-target worker, not browser executions.
// There is at most one active build/run. Keep its result separate from stdout.
let firmwareWorker;
let firmwareWorkerUrl;
let firmwareDeadline;
let firmwarePreparation;
let firmwareRunId = 0;
let firmwareBusy = false;
let firmwareResult;
let selected = ui.scenario.value;
const drafts = new Map();
const previousDrafts = new Map();
let storageAvailable = true;
// An asynchronous file read is scoped to exactly the draft/configuration
// that was visible when the learner chose it. It can never apply itself.
let importGeneration = 0;
let importReading = false;
let pendingSourceImport;

function draftKey(scenario) {
  return 'freertos-lab:draft:v1:' + workbenchConfig.key + ':' + scenario;
}

function readDraft(scenario) {
  if (drafts.has(scenario)) return drafts.get(scenario);
  if (storageAvailable) {
    try {
      const saved = localStorage.getItem(draftKey(scenario));
      if (saved !== null) { drafts.set(scenario, saved); return saved; }
    } catch { storageAvailable = false; }
  }
  return undefined;
}

function updateDraftStatus() {
  ui['draft-status'].textContent = storageAvailable
    ? (drafts.has(selected) ? 'Current draft saved on this device.' : 'Starter source; changes will be saved on this device.')
    : 'Storage is unavailable. Your draft is kept in memory while this page is open; download it before leaving.';
  ui['restore-draft'].hidden = !previousDrafts.has(selected);
}

function persistDraft(scenario, value) {
  drafts.set(scenario, value);
  if (storageAvailable) {
    try { localStorage.setItem(draftKey(scenario), value); }
    catch { storageAvailable = false; }
  }
  updateDraftStatus();
}

function clearDraft(scenario) {
  drafts.delete(scenario);
  if (storageAvailable) {
    try { localStorage.removeItem(draftKey(scenario)); }
    catch { storageAvailable = false; }
  }
  updateDraftStatus();
}
window.output = null;

function element(tag, text, className) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

function controls(running = Boolean(worker)) {
  const ready = Boolean(sources);
  ui.scenario.disabled = !ready;
  ui['profile-select'].disabled = !ready;
  ui.code.disabled = !ready;
  ui.run.disabled = !ready || running || firmwareBusy;
  ui.reset.disabled = !ready;
  ui.stop.disabled = !running;
  ui.stop.hidden = !running;
  ui['download-source'].disabled = !ready;
  ui['download-bundle'].disabled = !ready;
  ui['source-import-file'].disabled = !ready;
  ui['source-import-apply'].disabled = !ready || !pendingSourceImport;
  const kitAvailable = Boolean(picoKitDescriptor());
  ui['download-pico2'].disabled = !ready || ui['hardware-tools'].hidden || !kitAvailable;
  if (ready && !ui['hardware-tools'].hidden && !kitAvailable) {
    ui['hardware-status'].textContent = 'The verified Pico 2 kit is unavailable with this release.';
  }
  ui['restore-draft'].disabled = !ready;
  const firmwareProfile = firmwareProfileDescriptor();
  ui['firmware-controls'].hidden = !firmwareProfile;
  ui['firmware-unavailable'].hidden = !ready || Boolean(firmwareProfile);
  ui['firmware-unavailable'].textContent = boardBuildSetupError
    ? 'The verified Pico 2 build argument metadata is unavailable or inconsistent. Browser experiments remain available.'
    : 'A browser-built UF2 is not qualified for this lesson and release. The separate source project may be available below.';
  ui['build-pico2'].disabled = !ready || !firmwareProfile || running || firmwareBusy;
  ui['stop-pico2'].disabled = !firmwareBusy;
  ui['stop-pico2'].hidden = !firmwareBusy;
  const currentBuild = Boolean(firmwareProfile && currentFirmware() && !firmwareBusy);
  ui['download-uf2'].disabled = !currentBuild;
  ui['download-elf'].disabled = !currentBuild;
}

function setStatus(message) {
  ui.status.textContent = message;
  ui['results-status'].textContent = message;
  updateRunnerState();
}

function updateRunnerState() {
  const shell = window.LabShell;
  const message = ui.status.textContent;
  if (firmwareBusy) shell.setRunnerState('busy', 'Preparing or building RP2350 RISC-V firmware in the browser; this does not run it on the board.');
  else if (message === 'Loading source') shell.setRunnerState('loading', 'Verifying the source bundle and target setup; no worker is running.');
  else if (message === 'Building…' || message.startsWith('Compiled ')) shell.setRunnerState('busy', 'A browser worker is building or executing the current C program.');
  else if (['Source loading failed','Worker failed','Worker protocol mismatch','Worker identity mismatch'].includes(message))
    shell.setRunnerState('unavailable', 'Runtime infrastructure could not be verified or started. Review the workbench status and retry.');
  else shell.setRunnerState('idle', 'No worker is running. Build & run starts a new worker for the current program.');
}

function cancel(message, placeholder = 'No current result. Build and run the program to observe its events.', showDetails = false) {
  runId++;
  if (worker) worker.terminate();
  worker = undefined;
  clearTimeout(deadline);
  deadline = undefined;
  window.output = null;
  setStatus(message);
  ui['inspect-results'].hidden = !showDetails;
  ui.result.replaceChildren(element('p', placeholder, 'empty'));
  ui.stdout.textContent = '';
  ui['console-note'].textContent = placeholder;
  ui['compiler-diagnostics'].hidden = true;
  ui['compiler-diagnostics'].open = false;
  ui['diagnostics-output'].textContent = '';
  ui['trace-details'].open = false;
  controls();
}

function setEditor(value) {
  ui.code.value = value;
  ui.code.setSelectionRange(0, 0);
  ui.code.scrollTop = 0;
  ui.code.scrollLeft = 0;
}

function clearSourceImport(message = '', clearFile = true) {
  importGeneration++;
  importReading = false;
  pendingSourceImport = undefined;
  if (clearFile) ui['source-import-file'].value = '';
  ui['source-import-preview'].textContent = '';
  ui['source-import-review'].hidden = true;
  ui['source-import-apply'].disabled = true;
  ui['source-import-cancel'].hidden = true;
  ui['source-import-status'].textContent = message;
}
function abandonSourceImport() {
  if (importReading || pendingSourceImport)
    clearSourceImport('The draft or configuration changed. Choose a C file again if you want to replace it.');
}
function importContextMatches(context) {
  return Boolean(sources && context.scenario === selected && context.profile === selectedProfileId() &&
    context.manifest === expectedManifestHash && context.draft === ui.code.value);
}
async function chooseSourceImport() {
  const input = ui['source-import-file'];
  const file = input.files?.[0];
  const count = input.files?.length;
  // Preserve the native chooser's filename while the new file is being
  // read/reviewed. All finish/cancel/context invalidation paths clear it.
  clearSourceImport('', false);
  if (!sources || !count) {
    clearSourceImport('No file selected. Your draft is unchanged.');
    return;
  }
  if (count !== 1) {
    clearSourceImport('Choose one C file. Your draft is unchanged.');
    return;
  }
  const generation = importGeneration;
  const context = {scenario:selected,profile:selectedProfileId(),manifest:expectedManifestHash,draft:ui.code.value};
  importReading = true;
  ui['source-import-cancel'].hidden = false;
  ui['source-import-status'].textContent = 'Reading the selected local C file…';
  try {
    const result = await CourseSourceImport.read(file);
    if (generation !== importGeneration) return;
    if (!importContextMatches(context)) { abandonSourceImport(); return; }
    importReading = false;
    const changes = [result.bom ? 'UTF-8 BOM removed.' : '', result.newlineChanged ? 'Line endings normalized to LF.' : ''].filter(Boolean).join(' ');
    const fileNote = result.name + ' (' + result.bytes + ' bytes).' + (changes ? ' ' + changes : '');
    if (result.source === context.draft) {
      clearSourceImport(fileNote + ' This is already your current draft. No replacement or run was made.');
      return;
    }
    pendingSourceImport = {context,result};
    ui['source-import-preview'].textContent = result.source;
    ui['source-import-review'].hidden = false;
    ui['source-import-apply'].disabled = false;
    ui['source-import-status'].textContent = fileNote + ' Review the replacement for this draft. No source has changed yet.';
  } catch (error) {
    if (generation !== importGeneration) return;
    clearSourceImport(error.message + ' Your draft is unchanged.');
  }
}
function applySourceImport() {
  const candidate = pendingSourceImport;
  if (!candidate || !importContextMatches(candidate.context)) { abandonSourceImport(); return; }
  const {result,context} = candidate;
  const returnFocus = document.activeElement === ui['source-import-apply'];
  clearSourceImport();
  previousDrafts.set(selected, context.draft);
  setEditor(result.source);
  // Use the same edit path as typing/pasting C: persist, cancel active
  // work, clear stdout/trace and invalidate any physical-target build.
  ui.code.dispatchEvent(new Event('input', {bubbles:true}));
  ui['source-import-status'].textContent = 'Imported ' + result.name + ' into main.c. Build & run when you are ready. Restore prior draft can undo this replacement.';
  if (returnFocus) ui['source-import-file'].focus({preventScroll:true});
}

function reset() {
  if (!sources) return;
  abandonSourceImport();
  ui['hardware-status'].textContent = '';
  invalidateFirmware('Reset — build the current draft to enable Download UF2.');
  cancel('Ready');
  const value = sources[starters[selected].file];
  if (ui.code.value !== value) previousDrafts.set(selected, ui.code.value);
  clearDraft(selected);
  setEditor(value);
  ui['scenario-description'].textContent = starters[selected].description;
}

async function fetchBytes(path) {
  const response = await fetch(new URL(path, assetBase), {cache: 'no-store'});
  if (!response.ok) throw new Error(path + ' (HTTP ' + response.status + ')');
  return new Uint8Array(await response.arrayBuffer());
}

async function digestBytes(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('Source integrity checks require HTTPS or localhost.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function validBuildCommands(commands) {
  return commands && typeof commands==='object' && !Array.isArray(commands) &&
    JSON.stringify(Object.keys(commands).sort())===JSON.stringify(['compile','link']) &&
    [commands.compile,commands.link].every(args=>Array.isArray(args)&&args.length>=1&&args.length<=128&&
      args.every(arg=>typeof arg==='string'&&/^[!-~]{1,240}$/.test(arg)));
}
// Verify the display against the exact fixed invocation source, fetched
// as inert bounded text. No user-provided template, eval, import or flag
// can become executable through this inspection.
async function readBuildArgvTemplate(path,expectedHash,name,keys) {
  if (!validSha256(expectedHash)) throw new Error('Missing build argument source identity.');
  const bytes=await fetchBoundedScriptBytes(path+'?v='+expectedHash);
  if (await digestBytes(bytes)!==expectedHash) throw new Error('Build argument source integrity check failed.');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const matches=[...text.matchAll(new RegExp('^const '+name+'=Object\\.freeze\\((\\{[\\s\\S]*?\\})\\);$','gm'))];
  if (matches.length!==1) throw new Error('Missing or duplicate build argument template.');
  const template=JSON.parse(matches[0][1]);
  if (!template||typeof template!=='object'||Array.isArray(template)||
      JSON.stringify(Object.keys(template).sort())!==JSON.stringify([...keys].sort())||
      Object.values(template).some(args=>!Array.isArray(args)||args.length<1||args.length>128||
        args.some(arg=>typeof arg!=='string'||!/^[!-~]{1,240}$/.test(arg))))
    throw new Error('Invalid fixed build argument template.');
  return template;
}
async function verifyBrowserBuildSetup(manifest){
  const template=await readBuildArgvTemplate('worker.js',manifest.workerSha256,'BROWSER_BUILD_ARGV',['actualCompile','modelCompile','linkPrefix','linkSuffix']);
  const commands=manifest.buildCommands?.browser;
  if(!commands||JSON.stringify(Object.keys(commands).sort())!==JSON.stringify(Object.keys(PROFILE_SETTINGS).sort()))
    throw new Error('Fixed browser build argument metadata unavailable or inconsistent.');
  for(const [id,settings] of Object.entries(PROFILE_SETTINGS)){
    const {objects}=fixedProfileSetup(id);
    const expected={compile:template[settings.modeToken==='concept-model'?'modelCompile':'actualCompile'],
      link:[...template.linkPrefix,...objects.map(name=>'/'+name),...template.linkSuffix]};
    if(!validBuildCommands(commands[id])||JSON.stringify(commands[id])!==JSON.stringify(expected))
      throw new Error('Fixed browser build argument metadata mismatch: '+id);
  }
}
async function verifyBoardBuildSetup(manifest){
  const template=await readBuildArgvTemplate('pico2/build.js',manifest.pico2?.builderSha256,'PICO2_BUILD_ARGV',['compilePrefix','compileSuffix','linkPrefix','linkSuffix']);
  const commands=manifest.buildCommands?.pico2;
  const tokens=['actual','actual-memory','model'];
  if(!commands||JSON.stringify(Object.keys(commands).sort())!==JSON.stringify(tokens))
    throw new Error('Missing fixed Pico 2 build argument metadata.');
  for(const token of tokens){
    const profile=manifest.pico2?.profiles?.[token];
    const include=token==='model'?['/headers','/model']:['/headers','/FreeRTOS/include','/port','/'];
    const wrap=['__ctzdi2','malloc','calloc','realloc','free','sprintf','snprintf','vsnprintf','printf','vprintf','puts','putchar','getchar'];
    if(!profile||JSON.stringify(profile.includePaths)!==JSON.stringify(include)||JSON.stringify(profile.wrapSymbols)!==JSON.stringify(wrap))
      throw new Error('Fixed Pico 2 include/wrap metadata mismatch.');
    const expected={compile:[...template.compilePrefix,...include.map(path=>'-I'+path),...template.compileSuffix],
      link:[...template.linkPrefix,...wrap.map(name=>'--wrap='+name),...template.linkSuffix]};
    if(!validBuildCommands(commands[token])||JSON.stringify(commands[token])!==JSON.stringify(expected))
      throw new Error('Fixed Pico 2 build argument metadata mismatch.');
  }
}
function showBuildArguments(parent, target, prefix, commands) {
  if (!validBuildCommands(commands)) return;
  parent.append(element('h3', target));
  for (const [kind,label] of [['compile','TinyCC RV32 compiler arguments'],['link','GNU ld linker arguments']]) {
    const id=prefix+'-'+kind+'-arguments';
    const pre=element('pre',commands[kind].join(' '),'build-arguments');
    pre.id=id;pre.tabIndex=0;pre.setAttribute('aria-label',target+' — '+label);
    parent.append(element('p',label,'hint'),pre);
  }
}
function showProfile() {
  const item = starters[selected];
  const token = item.mode;
  const mode = MODES[token];
  const profileId = selectedProfileId();
  const settings = PROFILE_SETTINGS[profileId];
  const profile = activeProfile();
  // Rebuild options only when the scenario changed. On a configuration
  // change, retain the select's focus for keyboard and touch learners.
  const select = ui['profile-select'];
  if (JSON.stringify([...select.options].map(option => option.value)) !== JSON.stringify(item.profiles)) {
    select.replaceChildren();
    for (const id of item.profiles) {
      const option = element('option', profileLabel(id));
      option.value = id;
      select.append(option);
    }
  }
  select.value = profileId;
  ui['profile-field'].hidden = item.profiles.length <= 1;
  ui['profile-description'].textContent = 'Selected: ' + profileLabel(profileId) + '. Fixed, read-only browser setup. Changing this keeps your C draft and clears the previous browser result; it does not change the Pico 2 firmware configuration. Reloading or returning to the lesson selects its default browser configuration.';
  ui['execution-mode'].dataset.mode = token;
  ui['execution-mode'].dataset.profile = profileId;
  ui['mode-label'].textContent = mode.label;
  const description = token === 'freertos-browser'
    ? 'Actual FreeRTOS V11.2.0 on a single emulated RISC-V CPU. Fixed configuration: ' + settings.label + (settings.timersEnabled ? ' · preemptive · time slicing on' : settings.staticAllocation ? ' · preemptive · time slicing on · software timers off' : ' · software timers off') + '. A tick corresponds to ' + settings.timerIncrementsPerTick.toLocaleString('en-US') + ' modeled timer increments (' + (1000 / settings.tickRateHz) + ' ms nominally at this rate). Ticks are modeled time, not browser elapsed milliseconds, Pico 2 measurements or a real-time guarantee.'
    : modelIndexDomain(item) ? 'Original C teaching model compiled and executed without a FreeRTOS kernel. '+modelIndexLabel(item)+' follow the program’s explicit rules; they are not elapsed time, kernel ticks or physical measurements.' : mode.description;
  ui['mode-description'].textContent = description +
    (workbenchConfig.key === 'experiment' ? ' This is a limited runtime qualification experiment, not a finished chapter.' : '');
  ui['hardware-description'].textContent = token === 'concept-model'
    ? 'Build your current C model in the browser for Pico 2 (RP2350 RISC-V), with no FreeRTOS kernel. '+(modelIndexLabel(item))+' are still conceptual, not physical time. No desktop tools needed.'
    : 'Build your current C draft in the browser for Pico 2 (RP2350 RISC-V), with actual FreeRTOS. ' +
      (BOARD_MEMORY_SCENARIOS.has(item.scenario) ? 'The separate memory board profile enables static and dynamic allocation, a 64 KiB heap_4, the required malloc-failed hook and stack watermark. ' : '') +
      'Board builds use fixed 100 Hz, preemption and time slicing enabled, timer service priority 4 and command queue 8, independent of the browser configuration. No desktop tools needed.';
  ui['firmware-port-note'].textContent = token === 'concept-model'
    ? 'The standalone model uses the board adapter only to run C and report its calculated observations over USB serial.'
    : 'The RP2350 RISC-V port runs on one core and does not support one hardware interrupt handler preempting another. This is distinct from task scheduling. Browser configuration-only contrasts do not transfer to the fixed board builds.';
  ui['setup-heading'].textContent = mode.setupHeading;
  ui['setup-description'].textContent = mode.setup;
  ui['config-files'].replaceChildren();
  if (!sources || !profile) return;
  const verified = element('p', 'Verified runtime manifest SHA-256: ' + expectedManifestHash, 'hint');
  ui['config-files'].append(verified);
  const config = element('p', 'Selected browser configuration: ' + profileLabel(profileId) + ' (' + profileId + '). Config SHA-256: ' + profile.configSha256, 'hint');
  ui['config-files'].append(config);
  ui['config-files'].append(element('p','These are the fixed arguments passed to the browser compiler and linker, not a shell command to execute. Slash-prefixed paths are private compiler/linker filesystem paths. Scroll across to inspect all arguments. Only main.c is editable.','hint'));
  showBuildArguments(ui['config-files'],'Browser guest build — '+profile.mode,'browser',verifiedManifest.buildCommands.browser[profileId]);
  for (const path of profile.setupPaths) {
    const section = element('details', '');
    section.append(element('summary', path.slice(1)), element('pre', sources[path]));
    ui['config-files'].append(section);
  }
  const board=firmwareProfileDescriptor();
  if (board) {
    ui['config-files'].append(element('p','Separate Pico 2 / RP2350 RISC-V build. Board profile: '+board.profile+
      '. Config SHA-256: '+board.config.configSha256+'. Fixed headers: '+board.config.headers+
      '; runtime object: '+board.config.runtime+'; linker script: '+board.config.script+
      '. These arguments do not run firmware on the board or describe the separate native Arm build.','hint'));
    showBuildArguments(ui['config-files'],'Physical-target firmware build (not hardware execution)','pico2',verifiedManifest.buildCommands.pico2[board.profile]);
  }
}

async function load() {
  abandonSourceImport();
  if (sources && ui.code.value !== sources[starters[selected].file]) persistDraft(selected, ui.code.value);
  ui['hardware-status'].textContent = '';
  invalidateFirmware('Build the current draft to enable Download UF2.');
  ui.retry.hidden = true;
  sources = undefined;
  expectedManifestHash = undefined;
  verifiedManifestBytes = undefined;
  verifiedManifest = undefined;
  verifiedBoardBuildSetup = false;
  boardBuildSetupError = false;
  showProfile();
  cancel('Loading source', 'Verifying the local source bundle and target configuration.');
  try {
    const [manifestBytes, sourceBytes] = await Promise.all([
      fetchBytes('assets/manifest.json'),
      fetchBytes('assets/sources.json')
    ]);
    const decoder = new TextDecoder('utf-8', {fatal: true});
    const manifest = JSON.parse(decoder.decode(manifestBytes));
    if (manifest?.version !== 2) throw new Error('Unsupported runtime manifest');
    const expected = manifest.assets?.['sources.json'];
    if (!expected || sourceBytes.byteLength !== expected.bytes ||
        await digestBytes(sourceBytes) !== expected.sha256) {
      throw new Error('Source bundle integrity check failed. The runtime files may be from different releases.');
    }
    const data = JSON.parse(decoder.decode(sourceBytes));
    const encoder = new TextEncoder();
    const profileIds = new Set();
    for (const item of Object.values(starters)) {
      if (typeof data[item.file] !== 'string') throw new Error('Missing starter: ' + item.file);
      if (manifest.scenarios?.[item.scenario] !== item.mode || !MODES[item.mode])
        throw new Error('Starter execution mode disagrees with the runtime manifest: ' + item.scenario);
      const allowed = manifest.scenarioProfiles?.[item.scenario];
      const fixedChoices = Object.hasOwn(TIMER_SCENARIO_PROFILES,item.scenario) ? TIMER_SCENARIO_PROFILES[item.scenario] :
        Object.hasOwn(MEMORY_SCENARIO_PROFILES,item.scenario) ? MEMORY_SCENARIO_PROFILES[item.scenario] : null;
      if (!Array.isArray(allowed) || JSON.stringify(allowed) !== JSON.stringify(item.profiles) ||
          !allowed.length || new Set(allowed).size !== allowed.length ||
          allowed.some(id => PROFILE_SETTINGS[id]?.modeToken !== item.mode) ||
          (fixedChoices ? item.mode !== 'freertos-browser' || JSON.stringify(allowed) !== JSON.stringify(fixedChoices) :
            allowed[0] !== item.mode || allowed.some(id => PROFILE_SETTINGS[id]?.timersEnabled || id===MEMORY_PROFILE)))
        throw new Error('Starter configuration choices disagree with the runtime manifest: ' + item.scenario);
      allowed.forEach(id => profileIds.add(id));
    }
    for (const id of profileIds) {
      const profile = manifest.profiles?.[id];
      const settings = PROFILE_SETTINGS[id];
      const {mode, path, paths, objects} = fixedProfileSetup(id);
      if (!profile || profile.modeToken !== settings.modeToken || profile.mode !== mode.mode || profile.timeDomain !== mode.timeDomain ||
          profile.configPath !== path || !['preemption','timeSlicing','tickRateHz','timerIncrementsPerTick','timersEnabled','timerDaemonPriority','timerQueueLength','timerStackDepthWords'].every(field => profile[field] === settings[field]) ||
          MEMORY_FIELDS.some(field => id===MEMORY_PROFILE ? profile[field]!==true : Object.hasOwn(profile,field)) ||
          JSON.stringify(profile.objects) !== JSON.stringify(objects) ||
          JSON.stringify(profile.setupPaths) !== JSON.stringify(paths) ||
          profile.setupPaths.some(path => typeof data[path] !== 'string'))
        throw new Error('Unsupported or missing runtime profile: ' + id);
      const configHash = await digestBytes(encoder.encode(data[profile.configPath]));
      if (configHash !== profile.configSha256 ||
          (id === 'freertos-browser' && configHash !== manifest.configSha256) ||
          (id === MEMORY_PROFILE && configHash !== 'eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5'))
        throw new Error('Fixed configuration integrity check failed: ' + id);
    }
    await verifyBrowserBuildSetup(manifest);
    if (workbenchConfig.key.startsWith('lesson:')) {
      try {
        await verifyBoardBuildSetup(manifest);
        verifiedBoardBuildSetup = true;
      } catch { boardBuildSetupError = true; }
    }
    expectedManifestHash = await digestBytes(manifestBytes);
    verifiedManifestBytes = manifestBytes;
    verifiedManifest = manifest;
    sources = data;
    showProfile();
    cancel('Ready');
    setEditor(readDraft(selected) ?? sources[starters[selected].file]);
    ui['scenario-description'].textContent = starters[selected].description;
    updateDraftStatus();
  } catch (error) {
    expectedManifestHash = undefined;
    verifiedManifestBytes = undefined;
    verifiedManifest = undefined;
    sources = undefined;
    verifiedBoardBuildSetup = false;
    ui['config-files'].replaceChildren();
    cancel('Source loading failed', 'The verified source bundle is unavailable. Retry when it is accessible.');
    ui.result.append(element('p', String(error), 'result-note error'));
    ui['console-note'].textContent += ' ' + String(error);
    ui['inspect-results'].hidden = false;
    ui.retry.hidden = false;
  }
}

function download(filename, contents, mime) {
  const blob = new Blob([contents], {type: mime});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function hex(value, digits = 8) {
  return '0x' + (value >>> 0).toString(16).padStart(digits, '0');
}

const READY_DECISION_DOMAIN = 'logical decision indices (not elapsed time, kernel ticks or physical measurements)';
const FRAGMENTATION_DOMAIN = 'logical memory-slot indices and layout phases (not elapsed time, kernel ticks or physical measurements)';
const RESPONSE_MODEL_DOMAIN = 'logical service slots and conditional integer response candidates (not elapsed time, kernel ticks or physical measurements)';
const JITTER_MODEL_DOMAIN = 'conditional integer analysis quantities (no execution schedule, elapsed time, kernel ticks or physical measurements)';
const INTERLEAVING_DOMAIN = 'logical operation indices (not elapsed time, kernel ticks or physical measurements)';
function modelIndexDomain(item) {
  return item.events === 'ready-model' ? READY_DECISION_DOMAIN : item.events === 'interleaving-model' ? INTERLEAVING_DOMAIN : item.events === 'fragmentation-model' ? FRAGMENTATION_DOMAIN : item.events === 'response-calculator' ? RESPONSE_MODEL_DOMAIN : item.events === 'jitter-calculator' ? JITTER_MODEL_DOMAIN : null;
}
function modelIndexLabel(item) {
  return item.events === 'ready-model' ? 'Decision indices' : item.events === 'interleaving-model' ? 'Operation indices' : item.events === 'fragmentation-model' ? 'Logical memory slots and layout phases' : item.events === 'response-calculator' ? 'Logical service slots and response candidates' : item.events === 'jitter-calculator' ? 'Conditional integer analysis quantities' : 'Logical slots';
}

function sourceBundle() {
  if (!sources || !verifiedManifestBytes || !verifiedManifest) return;
  const token = starters[selected].mode;
  const profileId = selectedProfileId();
  const profile = activeProfile();
  const description = token === 'concept-model'
    ? 'This archive contains the current editable original C model, model startup/support profile and applicable headers. No FreeRTOS kernel is linked. '+modelIndexLabel(starters[selected])+' follow explicit C model rules and are not measurements.'
    : 'This archive contains the current editable main.c, fixed target setup and headers. The browser compiler links against prebuilt FreeRTOS V11.2.0 RV32 kernel objects using the fixed configuration. No physical hardware timing is implied.';
  const observationDomain = modelIndexDomain(starters[selected]);
  const domainNote = observationDomain ? 'Runtime profile time domain: ' + profile.timeDomain + '\nScenario observation domain: ' + observationDomain : 'Time domain: ' + profile.timeDomain;
  const entries = [
    ['main.c', ui.code.value],
    ['runtime-manifest.json', verifiedManifestBytes],
    ['selected-profile.json', JSON.stringify({...profile, scenario:selected, modeToken:token, profileId}, null, 2) + '\n'],
    ['README.txt', 'FreeRTOS Lab browser source export\nMode: ' + profile.mode + '\nBrowser configuration: ' + profileLabel(profileId) + ' (' + profileId + ')\nConfig SHA-256: ' + profile.configSha256 + '\n' + domainNote + '\n\n' + description + '\n\nCorresponding sources, licences and reproducible build recipes: ' + new URL('experiment/', courseBase).href + '\nRuntime manifest SHA-256: ' + expectedManifestHash + '\n']
  ];
  for (const [path, value] of Object.entries(sources)) {
    if (typeof value !== 'string') continue;
    if (profile.setupPaths.includes(path) || (path.endsWith('.h') &&
        (path.startsWith('/headers/') || (token === 'freertos-browser' && path.startsWith('/kernel'))))) {
      entries.push([path.replace(/^\//, ''), value]);
    }
  }
  // The selected alternate header is installed at the canonical include path
  // by the browser compiler. Preserve both its original path and that exact
  // byte-for-byte canonical copy in the source export.
  if (token === 'freertos-browser' && profile.configPath !== '/FreeRTOSConfig.h')
    entries.push(['FreeRTOSConfig.h', sources[profile.configPath]]);
  download('freertos-source.zip', CourseZip.store(entries), 'application/zip');
}

const FIRMWARE_TARGET = 'rp2350-riscv';
const BOARD_CONFIG_SHA=Object.freeze({actual:'ce3df83281dcd5bfc38e3bc9d615e3b1020740fea413681ffcc79b3c52d9e164',model:'99f8b6ea135890fd0bbbd97e472ccbe0bde9d82086c55afc7f9f9b5560b436cc','actual-memory':'e9c3402af2785ed0bea9e8ac1c34bbb07d4f322f45bbc6b88bd2f1e54d4a4089'});
const BOARD_MEMORY_FIELDS=['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark'];
const BOARD_MEMORY_SCENARIOS=new Set(['ch15-static-or-dynamic-queue','ch15-bounded-heap-allocation-failure','ch15-stack-headroom-and-watermark']);
function expectedBoardProfile(scenario,mode,profiles) {
  if (!Array.isArray(profiles) || !profiles.length) return null;
  if (BOARD_MEMORY_SCENARIOS.has(scenario))
    return mode==='freertos-browser' && profiles.length===1 && profiles[0]==='freertos-memory-100hz' ? 'actual-memory' : null;
  if (profiles.includes('freertos-memory-100hz')) return null;
  return mode==='freertos-browser' ? 'actual' :
    mode==='concept-model' && profiles.length===1 && profiles[0]==='concept-model' ? 'model' : null;
}

const MAX_FIRMWARE_ELF_BYTES = 2 * 1024 * 1024;
const MAX_FIRMWARE_UF2_BYTES = 8 * 1024 * 1024 + 512;
const FIRMWARE_TIME_LIMIT_MS = 30000;

function validSha256(hash) {
  return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);
}

function validAssetDescriptor(name, maxBytes = Number.MAX_SAFE_INTEGER) {
  const descriptor = verifiedManifest?.assets?.[name];
  return descriptor && Number.isSafeInteger(descriptor.bytes) && descriptor.bytes > 0 && descriptor.bytes <= maxBytes && validSha256(descriptor.sha256);
}

function firmwareProfileDescriptor() {
  if (!sources || !expectedManifestHash || !verifiedBoardBuildSetup || ui['hardware-tools'].hidden || !workbenchConfig.key.startsWith('lesson:')) return undefined;
  const mode = starters[selected].mode;
  const board = verifiedManifest?.pico2;
  const profile = board?.scenarioProfiles?.[selected];
  const expected = expectedBoardProfile(selected, mode, starters[selected].profiles);
  if (!expected || profile !== expected || JSON.stringify(verifiedManifest.scenarioProfiles?.[selected]) !== JSON.stringify(starters[selected].profiles)) return undefined;
  const config = board?.profiles?.[profile];
  const prefix = 'pico2-rv32/' + profile + '/';
  if (!board || board.target !== FIRMWARE_TARGET || board.scenarios?.[selected] !== mode ||
      board.consoleStartPolicy !== 'wait-for-usb-cdc-dtr' || config?.consoleStartPolicy !== board.consoleStartPolicy ||
      !validSha256(board.workerSha256) || !validSha256(board.builderSha256) || !validSha256(board.converterSha256) ||
      !config || !validBuildCommands(verifiedManifest.buildCommands?.pico2?.[profile]) ||
      config.configSha256!==BOARD_CONFIG_SHA[profile] || config.kernelLinked !== (profile !== 'model') ||
      BOARD_MEMORY_FIELDS.some(field=>profile==='actual-memory'?config[field]!==true:Object.hasOwn(config,field)) ||
      config.configPath !== (profile !== 'model' ? '/FreeRTOSConfig.h' : '/model/lab_model.h') ||
      (profile !== 'model' ? !validSha256(config.portAssemblySha256)||config.portAssemblySha256!==board.pins?.portPatch?.patchedSha256 : config.portAssemblySha256!==null) ||
      config.headers !== prefix + 'headers.json' || config.runtime !== prefix + 'runtime.o' || config.script !== prefix + 'runtime.ld' ||
      !validAssetDescriptor(config.headers,4194304) || !validAssetDescriptor(config.runtime,4194304) ||
      !validAssetDescriptor(config.script,1048576) || !validAssetDescriptor('tcc-rv32.mjs',262144) ||
      !validAssetDescriptor('tcc-rv32.wasm',4194304) || !validAssetDescriptor('ld.mjs',262144) ||
      !validAssetDescriptor('ld-new.wasm',16777216)) return undefined;
  return {mode, profile, config, workerHash: board.workerSha256};
}

async function fetchBoundedScriptBytes(path, signal) {
  const response = await fetch(new URL(path, assetBase), {cache:'no-store', redirect:'error', signal});
  if (!response.ok) throw new Error(path + ' (HTTP ' + response.status + ')');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing local script response body.');
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 131072) throw new Error('Local script exceeds the size limit.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function currentFirmware() {
  return firmwareResult && firmwareResult.source === ui.code.value &&
    firmwareResult.identity.scenario === selected && firmwareResult.identity.mode === starters[selected].mode &&
    firmwareResult.identity.manifestHash === expectedManifestHash;
}

function stopFirmwareTask() {
  if (firmwarePreparation) firmwarePreparation.abort();
  firmwarePreparation = undefined;
  if (firmwareWorker) firmwareWorker.terminate();
  firmwareWorker = undefined;
  if (firmwareWorkerUrl) URL.revokeObjectURL(firmwareWorkerUrl);
  firmwareWorkerUrl = undefined;
  clearTimeout(firmwareDeadline);
  firmwareDeadline = undefined;
  firmwareBusy = false;
}

function clearFirmwareResult() {
  firmwareResult = undefined;
  ui['firmware-diagnostics'].hidden = true;
  ui['firmware-diagnostics'].open = false;
  ui['firmware-diagnostics-output'].textContent = '';
  ui['firmware-artifacts'].hidden = true;
  ui['firmware-artifacts'].open = false;
  ui['firmware-identity'].replaceChildren();
}

function invalidateFirmware(message) {
  firmwareRunId++;
  stopFirmwareTask();
  clearFirmwareResult();
  ui['firmware-status'].textContent = message;
  updateRunnerState();
  controls();
}

function showFirmwareDiagnostics(diagnostics, failed = false) {
  const lines = Array.isArray(diagnostics) ? diagnostics.filter(line => typeof line === 'string') : [];
  const text = lines.join('\n');
  ui['firmware-diagnostics-output'].textContent = text;
  ui['firmware-diagnostics'].hidden = !text;
  ui['firmware-diagnostics'].open = failed && Boolean(text);
}

function firmwareFailure(message, diagnostics) {
  invalidateFirmware(message + ' No UF2 is available.');
  showFirmwareDiagnostics(diagnostics, true);
}

function showFirmwareDetails(receipt) {
  const {identity} = receipt;
  for (const [label, value] of [
    ['Target', 'Pico 2 / RP2350 RISC-V'],
    ['Board profile', identity.profile],
    ['Kernel linked', identity.profile !== 'model' ? 'Yes' : 'No — standalone concept model'],
    ['Console startup', 'Connect USB serial (DTR) to begin'],
    ['Submitted C SHA-256', identity.sourceHash],
    ['Runtime manifest SHA-256', identity.manifestHash],
    ['Board configuration SHA-256', identity.configHash],
    ['Build identity SHA-256', receipt.buildHash],
    ['ELF SHA-256', receipt.elfSha256],
    ['UF2 SHA-256', receipt.uf2Sha256],
    ['UF2 size', receipt.uf2.byteLength + ' bytes'],
    ['Physical execution', 'Not verified']
  ]) {
    const dd = element('dd', '');
    if (validSha256(value)) dd.append(element('code', value));
    else dd.textContent = value;
    ui['firmware-identity'].append(element('dt', label), dd);
  }
  ui['firmware-artifacts'].hidden = false;
}

async function buildFirmware() {
  const descriptor = firmwareProfileDescriptor();
  if (!descriptor || worker || firmwareBusy) return;
  const scenario = selected;
  const source = ui.code.value;
  const manifestHash = expectedManifestHash;
  const {mode, profile, config, workerHash} = descriptor;
  invalidateFirmware('Verifying the local firmware build worker…');
  const id = firmwareRunId;
  firmwareBusy = true;
  updateRunnerState();
  controls();
  firmwareDeadline = setTimeout(() => {
    if (id === firmwareRunId) firmwareFailure('Firmware build time limit exceeded.');
  }, FIRMWARE_TIME_LIMIT_MS);
  try {
    const sourceBytes = new TextEncoder().encode(source);
    if (!source.trim() || sourceBytes.byteLength > 65536) throw new Error('Enter between 1 and 65536 UTF-8 bytes of C.');
    const sourceHash = await digestBytes(sourceBytes);
    if (id !== firmwareRunId) return;
    const workerPath = 'pico2-worker.js?v=' + manifestHash;
    firmwarePreparation = new AbortController();
    const workerBytes = await fetchBoundedScriptBytes(workerPath, firmwarePreparation.signal);
    if (id !== firmwareRunId) return;
    if (await digestBytes(workerBytes) !== workerHash) throw new Error('Firmware worker integrity check failed. Reload the matching course release.');
    if (id !== firmwareRunId) return;
    firmwarePreparation = undefined;
    const identity = {protocol:1,target:FIRMWARE_TARGET,scenario,mode,profile,sourceHash,manifestHash,configHash:config.configSha256};
    const buildHash = await sha256(JSON.stringify(identity));
    if (id !== firmwareRunId) return;
    // Launch the exact bytes checked above, not a second request to the
    // mutable publication URL. The worker resolves its assets to assetBase.
    firmwareWorkerUrl = URL.createObjectURL(new Blob([workerBytes], {type:'text/javascript'}));
    firmwareWorker = new Worker(firmwareWorkerUrl, {type:'module'});
    firmwareWorker.onerror = event => {
      if (id === firmwareRunId) firmwareFailure('Firmware worker failed: ' + event.message);
    };
    firmwareWorker.onmessageerror = () => {
      if (id === firmwareRunId) firmwareFailure('Firmware worker returned an unreadable message.');
    };
    let lastSequence = -1;
    let terminalReceived = false;
    firmwareWorker.onmessage = async ({data}) => {
      if (id !== firmwareRunId || !firmwareBusy) return;
      if (terminalReceived) return firmwareFailure('Unexpected extra firmware worker response.');
      if (data?.protocol !== 1 || data.runId !== id || !Number.isSafeInteger(data.sequence) || data.sequence !== lastSequence + 1) {
        firmwareFailure('Firmware worker protocol mismatch. Reload the matching course release.');
        return;
      }
      lastSequence = data.sequence;
      if (data.progress && !data.done) {
        const progress = {compiling:'Compiling the current C draft…',linking:'Linking the Pico 2 board firmware…',packaging:'Packaging the UF2 from the linked ELF…'};
        if (!Object.hasOwn(progress, data.progress)) return firmwareFailure('Unexpected firmware build progress.');
        ui['firmware-status'].textContent = progress[data.progress];
        return;
      }
      if (data.done !== true) return firmwareFailure('Unexpected firmware worker response.');
      terminalReceived = true;
      firmwareWorker.terminate();
      firmwareWorker = undefined;
      if (typeof data.error === 'string') {
        const explanation = data.errorCode === 'MANIFEST_MISMATCH' ? ' Reload this page, then build again.' : '';
        firmwareFailure('Firmware build failed: ' + data.error + explanation, data.diagnostics);
        return;
      }
      ui['firmware-status'].textContent = 'Verifying the generated ELF and UF2…';
      try {
        const {elf, uf2} = data;
        const receiptIdentity = data.identity;
        const sameIdentity = receiptIdentity && Object.keys(receiptIdentity).length === Object.keys(identity).length &&
          Object.entries(identity).every(([key, value]) => receiptIdentity[key] === value);
        if (!sameIdentity || data.buildHash !== buildHash || data.target !== FIRMWARE_TARGET || data.profile !== profile ||
            data.sourceHash !== sourceHash || data.configHash !== config.configSha256 || data.manifestHash !== manifestHash ||
            data.kernelLinked !== (profile !== 'model') || data.consoleStartPolicy !== config.consoleStartPolicy || data.physicalExecutionVerified !== false ||
            !Number.isSafeInteger(data.entry) || data.entry % 2 !== 0 || data.entry < 0x10000000 || data.entry >= 0x10400000 ||
            !Number.isSafeInteger(data.loadedBytes) || data.loadedBytes <= 0 || data.loadedBytes > 4 * 1024 * 1024 ||
            !(elf instanceof Uint8Array) || elf.length === 0 || elf.length > MAX_FIRMWARE_ELF_BYTES ||
            !(uf2 instanceof Uint8Array) || uf2.length <= 512 || uf2.length % 512 !== 0 || uf2.length > MAX_FIRMWARE_UF2_BYTES ||
            !validSha256(data.elfSha256) || !validSha256(data.uf2Sha256)) throw new Error('Firmware receipt does not match the submitted source and verified board profile.');
        const [elfHash, uf2Hash] = await Promise.all([digestBytes(elf), digestBytes(uf2)]);
        if (id !== firmwareRunId) return;
        if (elfHash !== data.elfSha256 || uf2Hash !== data.uf2Sha256) throw new Error('Firmware artifact integrity check failed.');
        if (source !== ui.code.value || scenario !== selected || manifestHash !== expectedManifestHash || mode !== starters[selected].mode) {
          return firmwareFailure('The source or manifest changed during the firmware build.');
        }
        stopFirmwareTask();
        firmwareResult = {...data, source, identity};
        ui['firmware-status'].textContent = 'Firmware built for the current draft. Download the UF2 and copy it to Pico 2, then connect USB serial to begin. Physical execution is not verified.';
        showFirmwareDiagnostics(data.diagnostics);
        showFirmwareDetails(firmwareResult);
        updateRunnerState();
        controls();
      } catch (error) {
        if (id === firmwareRunId) firmwareFailure(error.message, data.diagnostics);
      }
    };
    ui['firmware-status'].textContent = 'Loading the verified compiler and board runtime…';
    firmwareWorker.postMessage({protocol:1,runId:id,scenario,mode,profile,source,expectedManifestHash:manifestHash,baseUrl:assetBase.href});
  } catch (error) {
    if (id === firmwareRunId) firmwareFailure('Could not build firmware: ' + error.message);
  }
}

function downloadFirmware(kind) {
  if (!firmwareResult || firmwareBusy) return;
  if (!firmwareProfileDescriptor() || !currentFirmware()) {
    invalidateFirmware('The source or manifest changed — build again to enable Download UF2.');
    return;
  }
  const name = 'freertos-pico2-' + selected + '-' + firmwareResult.identity.sourceHash.slice(0,12) + '.' + kind;
  download(name, firmwareResult[kind], 'application/octet-stream');
}

function picoKitDescriptor() {
  const kit = verifiedManifest?.assets?.['pico2-kit.json'];
  if (!kit || !Number.isSafeInteger(kit.bytes) || kit.bytes <= 0 || !/^[a-f0-9]{64}$/.test(kit.sha256)) return undefined;
  return kit;
}

async function picoBundle() {
  if (!sources || ui['hardware-tools'].hidden || !workbenchConfig.key.startsWith('lesson:')) return;
  const descriptor = picoKitDescriptor();
  if (!descriptor) return;
  const draft = ui.code.value;
  const projectScenario = selected;
  const projectManifestHash = expectedManifestHash;
  const selection = firmwareProfileDescriptor();
  if (!selection) {
    ui['hardware-status'].textContent = 'No verified board profile for this lesson. Reload the matching course release.';
    return;
  }
  const {profile} = selection;
  ui['hardware-status'].textContent = 'Loading Pico 2 project kit…';
  try {
    const bytes = await fetchBytes('assets/pico2-kit.json');
    if (bytes.byteLength !== descriptor.bytes || await digestBytes(bytes) !== descriptor.sha256) {
      throw new Error('Pico 2 kit integrity check failed. Retry loading the matching release.');
    }
    const kit = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (kit.schema !== 1 || kit.consoleStartPolicy !== 'wait-for-usb-cdc-dtr' || !kit.files || typeof kit.files !== 'object' || Array.isArray(kit.files) || !kit.profiles || !Object.hasOwn(kit.profiles, profile)) throw new Error('Unsupported Pico 2 kit');
    const configPaths = profile==='model'?['runtime/rv32/model/lab_model.h']:
      [profile==='actual-memory'?'firmware/pico2/lesson/memory/FreeRTOSConfig.h':'firmware/pico2/lesson/FreeRTOSConfig.h','firmware/pico2/FreeRTOSConfig.h'];
    const configs = kit.profileConfigs?.[profile];
    const expectedHashes = profile==='model'?[BOARD_CONFIG_SHA.model]:
      [profile==='actual-memory'?'b67db8a84a6251b0acf149915df83c9ff645da02531f5dcc5e6be74d28ac86d8':'59c6e8e9055025fd48f336ca4dd01d0ffb31865251a58d7a2fbb0fdb036bfa7b','ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40'];
    if (!configs || Object.keys(configs).length!==configPaths.length ||
        configPaths.some((path,i)=>configs[path]!==expectedHashes[i]||typeof kit.files[path]!=='string'))
      throw new Error('Native Arm project profile mismatch');
    for (const path of configPaths) if (await digestBytes(new TextEncoder().encode(kit.files[path]))!==configs[path])
      throw new Error('Native Arm project configuration integrity mismatch');
    const entries = Object.entries(kit.files);
    if (entries.some(([name,value]) => typeof value !== 'string' || name.startsWith('/') || name.includes('\\') ||
        name.split('/').some(part => !part || part === '.' || part === '..') || ['lesson.c','profile.txt'].includes(name)))
      throw new Error('Invalid Pico 2 kit file');
    entries.push(['lesson.c', draft], ['profile.txt', profile + '\n']);
    if (draft !== ui.code.value || projectScenario !== selected || projectManifestHash !== expectedManifestHash) {
      ui['hardware-status'].textContent = 'The draft or release changed. Download the source project again.';
      return;
    }
    download('freertos-pico2-' + profile + '.zip', CourseZip.store(entries), 'application/zip');
    ui['hardware-status'].textContent = 'Project downloaded with the draft selected when you clicked Download.';
  } catch (error) {
    ui['hardware-status'].textContent = 'Could not download the Pico 2 project: ' + error.message;
  }
}

function consoleOutput(data) {
  // The console contains only bytes that were returned as guest stdout; not
  // messages from the compiler, trace renderer, or UI.
  ui.stdout.textContent = typeof data.stdout === 'string' ? data.stdout : '';
  const bytes = Number.isSafeInteger(data.stdoutBytes) ? data.stdoutBytes : 0;
  let note = bytes ? bytes + ' bytes of program output.' : 'No program output was returned.';
  if (data.stdoutTruncated) note += ' Output limit reached: only the captured prefix is shown.';
  if (typeof data.error === 'string') note += ' Build/run failed: ' + data.error;
  else if (data.status === 0) note += ' Emulator step bound reached; execution is incomplete.';
  else if (data.completionReason === 'main-return') note += ' main returned ' + data.exitCode + (data.exitCode === 0 ? '.' : ' (nonzero exit status).') + ' This does not by itself demonstrate kernel scheduling.';
  else if (data.status === 2) note += ' Execution failed (code ' + data.error + '); output may be partial.';
  else if (data.status === 1) note += ' Application capture completed.';
  ui['console-note'].textContent = note;
  const diagnostics = Array.isArray(data.diagnostics) ? data.diagnostics.join('\n') : '';
  ui['diagnostics-output'].textContent = diagnostics;
  ui['compiler-diagnostics'].hidden = !diagnostics;
  ui['compiler-diagnostics'].open = Boolean(diagnostics && typeof data.error === 'string');
  ui['compiler-diagnostics'].querySelector('summary').textContent = 'Compiler diagnostics' + (diagnostics ? ' (' + data.diagnostics.length + ')' : '');
}

function detailList(data, localSourceHash, item) {
  const list = element('dl', '', 'meta');
  function field(label, value, code = false) {
    if (value === undefined || value === null || value === '') return;
    const dd = element('dd', '');
    if (code) dd.append(element('code', String(value)));
    else dd.textContent = String(value);
    list.append(element('dt', label), dd);
  }
  field('Run ID', data.runId);
  field('Execution mode', data.mode);
  if (data.profileId) field('Browser configuration', profileLabel(data.profileId) + ' (' + data.profileId + ')');
  field(modelIndexDomain(item) ? 'Runtime profile time domain' : 'Time domain', data.timeDomain);
  if (modelIndexDomain(item)) field('Scenario observation domain', modelIndexDomain(item));
  field('Kernel linked', data.kernelLinked === undefined ? undefined : data.kernelLinked ? 'Yes' : 'No');
  field('Submitted C SHA-256', data.sourceHash || localSourceHash, true);
  field('Compiled ELF SHA-256', data.elfHash, true);
  field('Build identity SHA-256', data.buildHash, true);
  field('Runtime manifest SHA-256', data.identity?.manifestHash, true);
  field('Config SHA-256', data.configHash, true);
  field('Emulated instruction steps (budget, not modeled time)', data.stepCount === undefined ? undefined : data.stepCount + ' / ' + data.stepLimit);
  field('Trace event limit', data.eventLimit);
  field('Stdout bytes / limit', data.stdoutBytes === undefined ? undefined : data.stdoutBytes + ' / ' + data.stdoutLimit);
  field('Completion reason', data.completionReason);
  field('Exit code', data.exitCode);
  field('Image size', data.stats?.binaryBytes === undefined ? undefined : data.stats.binaryBytes + ' bytes');
  field('Asset loading (browser elapsed)', data.stats?.assetMs === undefined ? undefined : Math.round(data.stats.assetMs) + ' ms');
  field('Compilation (browser elapsed)', data.stats?.compileMs === undefined ? undefined : Math.round(data.stats.compileMs) + ' ms');
  field('Execution (browser elapsed)', data.stats?.runMs === undefined ? undefined : Math.round(data.stats.runMs) + ' ms');
  return list;
}

function render(data, source, scenario, localSourceHash) {
  const item = starters[scenario];
  const model = item.mode === 'concept-model';
  consoleOutput(data);
  ui.result.replaceChildren();
  const rows = Array.isArray(data.events) ? data.events.filter(row =>
    Array.isArray(row) && row.length === 4 && row.every(value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff)
  ) : [];
  const skipped = Array.isArray(data.events) ? data.events.length - rows.length : 0;
  let description;
  if (typeof data.error === 'string') {
    description = 'The worker reported a build or runtime failure. No successful result is available: ' + data.error;
  } else if (data.status === 1) {
    description = data.completionReason === 'main-return' ? 'main returned ' + data.exitCode + '. No capture completion marker is required for standalone C.' : model ? 'The original C model emitted its completion marker.' : 'The application emitted its completion marker.';
  } else if (data.status === 0) {
    description = 'The emulation step limit was reached. This is a partial trace, not application completion.';
  } else if (data.truncated) {
    description = 'The event recording limit was reached and execution stopped. The returned trace is truncated.';
  } else if (data.status === 2) {
    description = data.completionReason === 'main-return' ? 'main returned exit code ' + data.exitCode + '.' : 'Execution stopped because the emulator reported an error (code ' + data.error + '). Any returned trace is partial.';
  } else {
    description = 'The worker returned an unrecognized result status. Inspect the raw result.';
  }
  ui.result.append(element('p', description + (rows.length ? ' ' + rows.length + ' events recorded.' : ''),
    'result-note' + (data.status === 1 || data.status === 0 ? '' : ' error')));
  if (skipped) ui.result.append(element('p', skipped + ' malformed event rows could not be decoded; inspect the raw result.', 'result-note error'));
  if (scenario === 'starter') {
    const firstReceive = rows.find(row => row[0] === 2);
    if (firstReceive) ui.result.append(element('p', 'First recorded receive value: ' + firstReceive[3] + ' (application record).'));
  }
  if (scenario === 'busy') {
    const irq = rows.find(row => row[0] === 11);
    const woken = rows.find(row => row[0] === 12);
    if (irq) ui.result.append(element('p', 'Timer-hook checkpoint at tick ' + irq[2] + ' (mcause ' + hex(irq[3]) + ').'));
    if (woken) ui.result.append(element('p', 'Recorded higher-priority-task-woken flag: ' + woken[2] + '.'));
  }
  const schema = item.events;
  const trace = CourseObservations.traceContext(rows, item);
  const end = rows.findLast?.(row => row[0] === 100) || [...rows].reverse().find(row => row[0] === 100);
  if (schema === 'experiment' && data.status === 1 && end) {
    const labels = scenario === 'reference'
      ? 'Reference completion values (as emitted): received ' + end[1] + ', retained local ' + end[2] + ', tick ' + end[3] + '.'
      : scenario === 'busy'
        ? 'Busy-loop completion values (as emitted): counter 0 = ' + end[1] + ', counter 1 = ' + end[2] + ', tick ' + end[3] + '.'
        : 'Application completion values: ' + end.slice(1).join(', ') + '.';
    ui.result.append(element('p', labels));
  }
  if (schema === 'periodic') CourseObservations.renderPeriodic(ui.result, rows, data, skipped);
  if (schema === 'deadlines') CourseObservations.renderDeadlines(ui.result, rows, data, skipped);
  if (schema === 'comparison') CourseObservations.renderComparison(ui.result, rows, data, item, skipped);
  if (schema === 'accumulators') CourseObservations.renderAccumulators(ui.result, rows, data, item, skipped);
  if (schema === 'lifecycle') CourseObservations.renderLifecycle(ui.result, rows, data, trace, skipped);
  if (schema === 'scheduling') CourseObservations.renderScheduling(ui.result, rows, data, item, trace, skipped);
  if (schema === 'timing') CourseObservations.renderTiming(ui.result, rows, data, item, skipped);
  if (schema === 'wrap-model') CourseObservations.renderWrap(ui.result, rows, data, skipped);
  if (schema === 'contexts') CourseObservations.renderContexts(ui.result, rows, data, item, trace, skipped);
  if (schema === 'ready-model') CourseObservations.renderReadyModel(ui.result, rows, data, item, skipped);
  if (schema === 'kernel-selection') CourseObservations.renderKernelSelection(ui.result, rows, data, item, trace, skipped);
  if (schema === 'queue') CourseObservations.renderQueue(ui.result, rows, data, item, trace, skipped);
  if (schema === 'interleaving-model') CourseObservations.renderInterleaving(ui.result, rows, data, item, skipped);
  if (schema === 'shared-update') CourseObservations.renderSharedUpdate(ui.result, rows, data, item, trace, skipped);
  if (schema === 'context-protection') CourseObservations.renderProtection(ui.result, rows, data, item, trace, skipped);
  if (schema === 'single-owner') CourseObservations.renderSingleOwner(ui.result, rows, data, item, trace, skipped);
  if (schema === 'synchronization') CourseObservations.renderSynchronization(ui.result, rows, data, item, trace, skipped);
  if (schema === 'priority-inversion') CourseObservations.renderPriorityInversion(ui.result, rows, data, item, trace, skipped);
  if (['notifications','event-group'].includes(schema)) CourseObservations.renderNotificationEvents(ui.result, rows, data, item, trace, skipped);
  if (schema==='isr-deferred') CourseObservations.renderISRDeferred(ui.result, rows, data, item, trace, skipped);
  if (schema==='software-timers') CourseObservations.renderSoftwareTimers(ui.result, rows, data, item, trace, skipped);
  if (schema==='liveness-locks') CourseObservations.renderLockCycle(ui.result, rows, data, item, trace, skipped);
  if (schema==='liveness-retry') CourseObservations.renderRetry(ui.result, rows, data, item, trace, skipped);
  if (schema==='snapshot-overload') CourseObservations.renderSnapshotOverload(ui.result, rows, data, item, trace, skipped);
  if (schema==='memory-queue') CourseObservations.renderMemoryQueue(ui.result, rows, data, item, trace, skipped);
  if (schema==='memory-heap') CourseObservations.renderMemoryHeap(ui.result, rows, data, item, trace, skipped);
  if (schema==='fragmentation-model') CourseObservations.renderFragmentation(ui.result, rows, data, item, skipped);
  if (schema==='memory-stack') CourseObservations.renderMemoryStack(ui.result, rows, data, item, trace, skipped);
  if (schema==='observed-response') CourseObservations.renderObservedResponse(ui.result, rows, data, item, trace, skipped);
  if (schema==='response-calculator') CourseObservations.renderResponseCalculator(ui.result, rows, data, item, skipped);
  if (schema==='jitter-calculator') CourseObservations.renderJitterCalculator(ui.result, rows, data, item, skipped);
  if (schema !== 'experiment') CourseObservations.renderTimeline(ui.result, rows, data, item, trace, skipped);
  if (rows.length) {
    ui.result.append(element('h3', 'Recorded events'));
    if (model) {
      ui.result.append(element('p',
        'These are original C model records in capture order. '+modelIndexLabel(item)+' follow the model rules; they are not FreeRTOS ticks or kernel events. Raw values remain available below.',
        'hint'));
    } else {
      ui.result.append(element('p',
        'TCB means task control block, the kernel record for a task; the hexadecimal value is its address. Effective priority is the priority currently used by the scheduler. Other switch-ins have no application task-handle mapping; they may include the kernel’s idle task, which can run when no application task is ready. An address can be reused: lifetime numbers follow observed kernel creation/deletion records.',
        'hint'));
      ui.result.append(element('p',
        'These rows follow the order recorded by the emulator. Kernel switch/create/delete hooks are distinct from application checkpoints, state samples and action requests under the starter’s event conventions. Raw values remain available below. A missing tick was not recorded. A capture seal explicitly ends ordinary trace recording; later console output is outside that interval.',
        'hint'));
    }
    const wrap = element('div', '', 'table-scroll');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Scrollable event trace');
    const table = element('table', '');
    table.id = 'trace-table';
    table.append(element('caption', 'Recorded events in capture order; ' + (model ? modelIndexLabel(item).toLowerCase() : 'emulated ticks') + ' when available.'));
    const header = element('thead', '');
    const headerRow = element('tr', '');
    for (const title of ['#', 'Event', 'Time', 'Recorded fields']) {
      const th = element('th', title);
      th.scope = 'col';
      headerRow.append(th);
    }
    header.append(headerRow);
    table.append(header);
    const body = element('tbody', '');
    rows.forEach((row, index) => {
      const tr = element('tr', '');
      tr.dataset.sequence = String(index + 1);
      for (const value of [index + 1, ...CourseObservations.formatEvent(row, trace, index, item)]) tr.append(element('td', String(value)));
      body.append(tr);
    });
    table.append(body);
    wrap.append(table);
    ui.result.append(element('p', 'Scroll the table horizontally to see every column.', 'hint'), wrap);
  }
  const details = element('details', '');
  details.append(element('summary', 'Run identity and elapsed browser timings'), detailList(data, localSourceHash, item));
  ui.result.append(details);
  const raw = element('details', '');
  raw.append(element('summary', 'Raw worker result'), element('pre', JSON.stringify(data, null, 2)));
  ui.result.append(raw);
  if (rows.length) {
    const exportButton = element('button', 'Export recorded trace (JSON)');
    exportButton.type = 'button';
    exportButton.onclick = () => download('freertos-trace.json', JSON.stringify({
      schema: 'freertos-lab-feasibility-export-v1',
      eventSchema: schema,
      mode: data.mode,
      modeToken: item.mode,
      profileId: data.profileId,
      profileConfigSHA256: data.configHash,
      timeDomain: data.timeDomain,
      ...(modelIndexDomain(item) ? {observationDomain:modelIndexDomain(item)} : {}),
      scenario,
      submittedSource: source,
      submittedSourceSha256: data.sourceHash || localSourceHash,
      kernel: model ? null : 'FreeRTOS V11.2.0',
      fixedSetup: Object.fromEntries(verifiedManifest.profiles[data.profileId || selectedProfileId()].setupPaths.map(path => [path, sources[path]])),
      result: data
    }, null, 2), 'application/json');
    const bar = element('div', '', 'action-bar');
    bar.append(exportButton);
    ui.result.append(bar);
  }
}

async function sha256(source) {
  return digestBytes(new TextEncoder().encode(source));
}

function run() {
  if (!sources || !expectedManifestHash || worker || firmwareBusy) return;
  const source = ui.code.value;
  const scenario = selected;
  const requestedManifestHash = expectedManifestHash;
  const requestedMode = starters[scenario].mode;
  const requestedProfileId = selectedProfileId();
  const profile = activeProfile();
  ui.retry.hidden = true;
  cancel('Building…', 'Building the submitted C program locally. Stop can cancel the worker.');
  const thisRun = runId;
  const hash = sha256(source).catch(() => undefined);
  let lastSequence = -1;
  controls(true);
  try {
    worker = new Worker(new URL('worker.js?v=' + requestedManifestHash, assetBase), {type: 'module'});
    worker.onerror = event => {
      if (thisRun !== runId) return;
      cancel('Worker failed', 'The compiler or emulator worker failed: ' + event.message, true);
    };
    worker.onmessageerror = () => {
      if (thisRun === runId) cancel('Worker failed', 'The worker returned an unreadable message.', true);
    };
    deadline = setTimeout(() => {
      if (thisRun === runId) cancel('Time limit exceeded', 'The worker was terminated. No current result remains.', true);
    }, 30000);
    worker.onmessage = async ({data}) => {
      if (thisRun !== runId || data?.runId !== thisRun) return;
      if (data.protocol !== 1 || !Number.isSafeInteger(data.sequence) || data.sequence < 0) {
        cancel('Worker protocol mismatch', 'The worker returned an unexpected protocol or invalid sequence. No current result remains.', true);
        return;
      }
      if (data.sequence <= lastSequence) return;
      lastSequence = data.sequence;
      if (data.progress) {
        setStatus('Compiled ' + data.progress);
        return;
      }
      if (!data.done) return;
      clearTimeout(deadline);
      worker.terminate();
      worker = undefined;
      const localSourceHash = await hash;
      const expectedBuildHash = localSourceHash ? await sha256(JSON.stringify({
        protocol:1, scenario, mode:requestedMode, profileId:requestedProfileId,
        sourceHash:localSourceHash, manifestHash:requestedManifestHash, configHash:profile.configSha256
      })).catch(() => undefined) : undefined;
      if (thisRun !== runId) return;
      if (typeof data.error !== 'string' &&
          (!localSourceHash || !expectedBuildHash || data.buildHash !== expectedBuildHash || data.identity?.protocol !== 1 || data.sourceHash !== localSourceHash ||
           data.identity?.sourceHash !== localSourceHash || data.identity?.manifestHash !== requestedManifestHash ||
           data.identity?.scenario !== scenario || data.identity?.mode !== requestedMode ||
           data.profileId !== requestedProfileId || data.identity?.profileId !== requestedProfileId ||
           data.identity?.configHash !== profile.configSha256 || data.configHash !== profile.configSha256 ||
           data.modeToken !== requestedMode || data.mode !== profile.mode || data.timeDomain !== profile.timeDomain ||
           data.kernelLinked !== (requestedMode === 'freertos-browser') ||
           (requestedMode === 'concept-model' ? data.kernelRevision !== null : data.kernelRevision !== verifiedManifest.kernelRevision) ||
           JSON.stringify(data.linkedObjects) !== JSON.stringify(profile.objects))) {
        cancel('Worker identity mismatch', 'The result did not match the submitted source and verified runtime manifest.', true);
        ui.retry.hidden = false;
        return;
      }
      controls();
      window.output = data;
      setStatus(typeof data.error === 'string' ? 'Build/run failed'
        : data.status === 1 ? 'Completed'
        : data.status === 0 ? 'Emulator step bound reached'
        : 'Emulator failed');
      render(data, source, scenario, localSourceHash);
      if (data.errorCode === 'MANIFEST_MISMATCH') window.LabShell.setRunnerState('unavailable', 'Runtime manifest mismatch. Retry loading the verified source.');
      const summary = ui.result.querySelector('[data-successful-capture]');
      if (data.status === 1 && data.completionReason !== 'main-return' && summary && summary.dataset.successfulCapture !== 'true')
        setStatus('Capture incomplete');
      ui['inspect-results'].hidden = false;
      if (data.errorCode === 'MANIFEST_MISMATCH') ui.retry.hidden = false;
    };
    worker.postMessage({protocol: 1, runId: thisRun, source, scenario, mode: requestedMode, profileId: requestedProfileId, expectedManifestHash: requestedManifestHash});
  } catch (error) {
    cancel('Worker failed', 'Could not start the compiler or emulator: ' + String(error), true);
  }
}

ui.scenario.addEventListener('change', () => {
  abandonSourceImport();
  if (ui.code.value !== sources[starters[selected].file]) persistDraft(selected, ui.code.value);
  selected = ui.scenario.value;
  ui['hardware-status'].textContent = '';
  invalidateFirmware('New program — build the current draft to enable Download UF2.');
  cancel('Ready');
  showProfile();
  setEditor(readDraft(selected) ?? sources[starters[selected].file]);
  ui['scenario-description'].textContent = starters[selected].description;
  updateDraftStatus();
});
ui['profile-select'].addEventListener('change', () => {
  if (!sources) return;
  const value = ui['profile-select'].value;
  if (!starters[selected].profiles.includes(value) || value === selectedProfileId()) return;
  abandonSourceImport();
  profileChoices.set(selected, value);
  // Only this browser run changes. The board targets' exact source and
  // configuration identity is independent, including in-flight builds.
  cancel('Browser configuration changed — no current result');
  showProfile();
});
ui.code.addEventListener('input', () => {
  abandonSourceImport();
  persistDraft(selected, ui.code.value);
  ui['hardware-status'].textContent = '';
  invalidateFirmware('Edited — build again to enable Download UF2.');
  cancel('Edited — no current result');
});
ui['source-import-file'].addEventListener('change', chooseSourceImport);
ui['source-import-file'].addEventListener('cancel', () => clearSourceImport('File selection cancelled. Your draft is unchanged.'));
ui['source-import-cancel'].addEventListener('click', () => {
  clearSourceImport('Import cancelled. Your draft is unchanged.');
  ui['source-import-file'].focus({preventScroll:true});
});
ui['source-import-apply'].addEventListener('click', applySourceImport);
ui.reset.addEventListener('click', reset);
ui['restore-draft'].addEventListener('click', () => {
  if (!previousDrafts.has(selected)) return;
  abandonSourceImport();
  const restored = previousDrafts.get(selected);
  previousDrafts.delete(selected);
  persistDraft(selected, restored);
  setEditor(restored);
  ui['hardware-status'].textContent = '';
  invalidateFirmware('Restored draft — build again to enable Download UF2.');
  cancel('Edited — no current result');
});
ui.stop.addEventListener('click', () => cancel('Stopped'));
ui.run.addEventListener('click', run);
ui.retry.addEventListener('click', load);
ui['download-source'].addEventListener('click', () => download('main.c', ui.code.value, 'text/x-c'));
ui['download-bundle'].addEventListener('click', () => {
  try { sourceBundle(); }
  catch (error) { ui['draft-status'].textContent = 'Could not create source archive: ' + error.message; }
});
ui['download-pico2'].addEventListener('click', picoBundle);
ui['build-pico2'].addEventListener('click', buildFirmware);
ui['stop-pico2'].addEventListener('click', () => {
  if (firmwareBusy) invalidateFirmware('Firmware build stopped. No UF2 is available.');
});
ui['download-uf2'].addEventListener('click', () => downloadFirmware('uf2'));
ui['download-elf'].addEventListener('click', () => downloadFirmware('elf'));
ui['inspect-results'].addEventListener('click', () => {
  ui['trace-details'].open = true;
  byId('results-heading').focus();
});
load();
