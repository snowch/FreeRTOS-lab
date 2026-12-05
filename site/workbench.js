'use strict';

// The UI never synthesizes execution results. Only the current worker's
// returned events are interpreted; the complete raw payload is inspectable.
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'scenario', 'code', 'run', 'stop', 'reset', 'restore-draft', 'draft-status',
  'status', 'results-status', 'inspect-results', 'result', 'retry', 'download-source', 'download-bundle',
  'scenario-description', 'config-files', 'execution-mode', 'mode-label', 'mode-description',
  'setup-heading', 'setup-description', 'stdout', 'console-note', 'compiler-diagnostics', 'diagnostics-output', 'trace-details', 'download-pico2', 'hardware-description', 'hardware-status', 'hardware-tools'
].map(id => [id, byId(id)]));
const workbenchConfig = JSON.parse(byId('workbench-config').textContent);
const assetBase = new URL('.', document.currentScript.src);
const starters = Object.fromEntries(workbenchConfig.scenarios.map(item =>
  [item.scenario, {...item, file: '/' + item.scenario + '.c'}]
));

let sources;
let expectedManifestHash;
let verifiedManifestBytes;
let verifiedManifest;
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
let worker;
let deadline;
let runId = 0;
let selected = ui.scenario.value;
const drafts = new Map();
const previousDrafts = new Map();
let storageAvailable = true;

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

function controls(running = false) {
  const ready = Boolean(sources);
  ui.scenario.disabled = !ready;
  ui.code.disabled = !ready;
  ui.run.disabled = !ready || running;
  ui.reset.disabled = !ready;
  ui.stop.disabled = !running;
  ui['download-source'].disabled = !ready;
  ui['download-bundle'].disabled = !ready;
  const kitAvailable = Boolean(picoKitDescriptor());
  ui['download-pico2'].disabled = !ready || ui['hardware-tools'].hidden || !kitAvailable;
  if (ready && !ui['hardware-tools'].hidden && !kitAvailable) {
    ui['hardware-status'].textContent = 'The verified Pico 2 kit is unavailable with this release.';
  }
  ui['restore-draft'].disabled = !ready;
}

function setStatus(message) {
  ui.status.textContent = message;
  ui['results-status'].textContent = message;
  const shell = window.LabShell;
  if (message === 'Loading source') shell.setRunnerState('loading', 'Verifying the source bundle and target setup; no worker is running.');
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

function reset() {
  if (!sources) return;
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

function showProfile() {
  const token = starters[selected].mode;
  const mode = MODES[token];
  ui['execution-mode'].dataset.mode = token;
  ui['mode-label'].textContent = mode.label;
  ui['mode-description'].textContent = mode.description +
    (workbenchConfig.key === 'experiment' ? ' This is a limited runtime qualification experiment, not a finished chapter.' : '');
  ui['hardware-description'].textContent = token === 'concept-model'
    ? 'A standalone conceptual model on Pico 2: no FreeRTOS kernel is linked. Logical slots are still the model’s rules, not physical time measurements.'
    : 'Build the same edited C application for Pico 2 with a hardware adapter and the FreeRTOS kernel. Board configuration and timing differ from the browser target.';
  ui['hardware-status'].textContent = '';
  ui['setup-heading'].textContent = mode.setupHeading;
  ui['setup-description'].textContent = mode.setup;
  ui['config-files'].replaceChildren();
  if (!sources || !verifiedManifest) return;
  const verified = element('p', 'Verified runtime manifest SHA-256: ' + expectedManifestHash, 'hint');
  ui['config-files'].append(verified);
  for (const path of verifiedManifest.profiles[token].setupPaths) {
    const section = element('details', '');
    section.append(element('summary', path.slice(1)), element('pre', sources[path]));
    ui['config-files'].append(section);
  }
}

async function load() {
  if (sources && ui.code.value !== sources[starters[selected].file]) persistDraft(selected, ui.code.value);
  ui.retry.hidden = true;
  sources = undefined;
  expectedManifestHash = undefined;
  verifiedManifestBytes = undefined;
  verifiedManifest = undefined;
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
    const tokens = new Set();
    for (const item of Object.values(starters)) {
      if (typeof data[item.file] !== 'string') throw new Error('Missing starter: ' + item.file);
      if (manifest.scenarios?.[item.scenario] !== item.mode || !MODES[item.mode])
        throw new Error('Starter execution mode disagrees with the runtime manifest: ' + item.scenario);
      tokens.add(item.mode);
    }
    for (const token of tokens) {
      const profile = manifest.profiles?.[token];
      const expectedProfile = MODES[token];
      if (!profile || profile.mode !== expectedProfile.mode || profile.timeDomain !== expectedProfile.timeDomain ||
          profile.configPath !== expectedProfile.configPath ||
          !Array.isArray(profile.objects) || profile.objects.length === 0 ||
          JSON.stringify(profile.setupPaths) !== JSON.stringify(expectedProfile.setupPaths) ||
          profile.setupPaths.some(path => typeof data[path] !== 'string'))
        throw new Error('Unsupported or missing runtime profile: ' + token);
      const configHash = await digestBytes(encoder.encode(data[profile.configPath]));
      if (configHash !== profile.configSha256 ||
          (token === 'freertos-browser' && configHash !== manifest.configSha256))
        throw new Error('Fixed configuration integrity check failed: ' + token);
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

function sourceBundle() {
  if (!sources || !verifiedManifestBytes || !verifiedManifest) return;
  const token = starters[selected].mode;
  const profile = verifiedManifest.profiles[token];
  const description = token === 'concept-model'
    ? 'This archive contains the current editable original C model, model startup/support profile and applicable headers. No FreeRTOS kernel is linked. Logical slots are explicit C model rules and not measurements.'
    : 'This archive contains the current editable main.c, fixed target setup and headers. The browser compiler links against prebuilt FreeRTOS V11.2.0 RV32 kernel objects using the fixed configuration. No physical hardware timing is implied.';
  const entries = [
    ['main.c', ui.code.value],
    ['runtime-manifest.json', verifiedManifestBytes],
    ['README.txt', 'FreeRTOS Lab browser source export\nMode: ' + profile.mode + '\nTime domain: ' + profile.timeDomain + '\n\n' + description + '\n\nCorresponding sources, licences and reproducible build recipes: ' + new URL('experiment/', assetBase).href + '\nRuntime manifest SHA-256: ' + expectedManifestHash + '\n']
  ];
  for (const [path, value] of Object.entries(sources)) {
    if (typeof value !== 'string') continue;
    if (profile.setupPaths.includes(path) || (path.endsWith('.h') &&
        (path.startsWith('/headers/') || (token === 'freertos-browser' && path.startsWith('/kernel'))))) {
      entries.push([path.replace(/^\//, ''), value]);
    }
  }
  download('freertos-source.zip', CourseZip.store(entries), 'application/zip');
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
  const token = starters[selected].mode;
  const profile = token === 'concept-model' ? 'model' : 'actual';
  ui['hardware-status'].textContent = 'Loading Pico 2 project kit…';
  try {
    const bytes = await fetchBytes('assets/pico2-kit.json');
    if (bytes.byteLength !== descriptor.bytes || await digestBytes(bytes) !== descriptor.sha256) {
      throw new Error('Pico 2 kit integrity check failed. Retry loading the matching release.');
    }
    const kit = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (kit.schema !== 1 || !kit.files || typeof kit.files !== 'object' || Array.isArray(kit.files) || !kit.profiles || !Object.hasOwn(kit.profiles, profile)) throw new Error('Unsupported Pico 2 kit');
    const entries = Object.entries(kit.files);
    if (entries.some(([name,value]) => typeof value !== 'string' || name.startsWith('/') || name.includes('\\') ||
        name.split('/').some(part => !part || part === '.' || part === '..') || ['lesson.c','profile.txt'].includes(name)))
      throw new Error('Invalid Pico 2 kit file');
    entries.push(['lesson.c', draft], ['profile.txt', profile + '\n']);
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

function detailList(data, localSourceHash) {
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
  field('Time domain', data.timeDomain);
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
  if (schema !== 'experiment') CourseObservations.renderTimeline(ui.result, rows, data, item, trace, skipped);
  if (rows.length) {
    ui.result.append(element('h3', 'Recorded events'));
    if (model) {
      ui.result.append(element('p',
        'These are original C model records in capture order. Logical slots follow the model rules; they are not FreeRTOS ticks or kernel events. Raw values remain available below.',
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
    table.append(element('caption', 'Recorded events in capture order; ' + (model ? 'logical slots' : 'emulated ticks') + ' when available.'));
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
  details.append(element('summary', 'Run identity and elapsed browser timings'), detailList(data, localSourceHash));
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
      timeDomain: data.timeDomain,
      scenario,
      submittedSource: source,
      submittedSourceSha256: data.sourceHash || localSourceHash,
      kernel: model ? null : 'FreeRTOS V11.2.0',
      fixedSetup: Object.fromEntries(verifiedManifest.profiles[item.mode].setupPaths.map(path => [path, sources[path]])),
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
  if (!sources || !expectedManifestHash || worker) return;
  const source = ui.code.value;
  const scenario = selected;
  const requestedManifestHash = expectedManifestHash;
  const requestedMode = starters[scenario].mode;
  const profile = verifiedManifest.profiles[requestedMode];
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
      if (thisRun !== runId) return;
      if (typeof data.error !== 'string' &&
          (!localSourceHash || data.sourceHash !== localSourceHash ||
           data.identity?.sourceHash !== localSourceHash || data.identity?.manifestHash !== requestedManifestHash ||
           data.identity?.scenario !== scenario || data.identity?.mode !== requestedMode ||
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
      const summary = byId('periodic-summary') || byId('deadline-summary') || byId('comparison-summary') || byId('accumulator-summary') || byId('lifecycle-summary');
      if (data.status === 1 && data.completionReason !== 'main-return' && summary && summary.dataset.successfulCapture !== 'true')
        setStatus('Capture incomplete');
      ui['inspect-results'].hidden = false;
      if (data.errorCode === 'MANIFEST_MISMATCH') ui.retry.hidden = false;
    };
    worker.postMessage({protocol: 1, runId: thisRun, source, scenario, mode: requestedMode, expectedManifestHash: requestedManifestHash});
  } catch (error) {
    cancel('Worker failed', 'Could not start the compiler or emulator: ' + String(error), true);
  }
}

ui.scenario.addEventListener('change', () => {
  if (ui.code.value !== sources[starters[selected].file]) persistDraft(selected, ui.code.value);
  selected = ui.scenario.value;
  cancel('Ready');
  showProfile();
  setEditor(readDraft(selected) ?? sources[starters[selected].file]);
  ui['scenario-description'].textContent = starters[selected].description;
  updateDraftStatus();
});
ui.code.addEventListener('input', () => {
  persistDraft(selected, ui.code.value);
  cancel('Edited — no current result');
});
ui.reset.addEventListener('click', reset);
ui['restore-draft'].addEventListener('click', () => {
  if (!previousDrafts.has(selected)) return;
  const restored = previousDrafts.get(selected);
  previousDrafts.delete(selected);
  persistDraft(selected, restored);
  setEditor(restored);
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
ui['inspect-results'].addEventListener('click', () => {
  ui['trace-details'].open = true;
  byId('results-heading').focus();
});
load();
