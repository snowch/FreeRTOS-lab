'use strict';

// The UI never synthesizes execution results. Only the current worker's
// returned events are interpreted; the complete raw payload is inspectable.
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'scenario', 'code', 'run', 'stop', 'reset', 'restore-draft', 'draft-status',
  'status', 'results-status', 'inspect-results', 'result', 'retry', 'download-source', 'download-bundle',
  'scenario-description', 'config-files'
].map(id => [id, byId(id)]));
const workbenchConfig = JSON.parse(byId('workbench-config').textContent);
const assetBase = new URL('.', document.currentScript.src);
const starters = Object.fromEntries(workbenchConfig.scenarios.map(item =>
  [item.scenario, {...item, file: '/' + item.scenario + '.c'}]
));

let sources;
let expectedManifestHash;
let verifiedManifestBytes;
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
  ui['restore-draft'].disabled = !ready;
}

function setStatus(message) {
  ui.status.textContent = message;
  ui['results-status'].textContent = message;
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

async function load() {
  if (sources && ui.code.value !== sources[starters[selected].file]) persistDraft(selected, ui.code.value);
  ui.retry.hidden = true;
  sources = undefined;
  expectedManifestHash = undefined;
  verifiedManifestBytes = undefined;
  cancel('Loading source', 'Verifying the local source bundle and target configuration.');
  try {
    const [manifestBytes, sourceBytes] = await Promise.all([
      fetchBytes('assets/manifest.json'),
      fetchBytes('assets/sources.json')
    ]);
    const decoder = new TextDecoder('utf-8', {fatal: true});
    const manifest = JSON.parse(decoder.decode(manifestBytes));
    if (manifest?.version !== 1) throw new Error('Unsupported runtime manifest');
    const expected = manifest.assets?.['sources.json'];
    if (!expected || sourceBytes.byteLength !== expected.bytes ||
        await digestBytes(sourceBytes) !== expected.sha256) {
      throw new Error('Source bundle integrity check failed. The runtime files may be from different releases.');
    }
    const data = JSON.parse(decoder.decode(sourceBytes));
    for (const {file} of Object.values(starters)) {
      if (typeof data[file] !== 'string') throw new Error('Missing starter: ' + file);
    }
    if (typeof data['/FreeRTOSConfig.h'] !== 'string') throw new Error('Missing FreeRTOSConfig.h');
    const configHash = await digestBytes(new TextEncoder().encode(data['/FreeRTOSConfig.h']));
    if (configHash !== manifest.configSha256) throw new Error('Fixed configuration integrity check failed.');
    expectedManifestHash = await digestBytes(manifestBytes);
    verifiedManifestBytes = manifestBytes;
    sources = data;
    ui['config-files'].replaceChildren();
    const verified = element('p', 'Verified runtime manifest SHA-256: ' + expectedManifestHash, 'hint');
    ui['config-files'].append(verified);
    for (const [path, name] of [
      ['/FreeRTOSConfig.h', 'FreeRTOSConfig.h'],
      ['/start.S', 'start.S'],
      ['/support.c', 'support.c'],
      ['/image.ld', 'image.ld']
    ]) {
      if (typeof data[path] !== 'string') continue;
      const section = element('details', '');
      section.append(element('summary', name), element('pre', data[path]));
      ui['config-files'].append(section);
    }
    cancel('Ready');
    setEditor(readDraft(selected) ?? sources[starters[selected].file]);
    ui['scenario-description'].textContent = starters[selected].description;
    updateDraftStatus();
  } catch (error) {
    expectedManifestHash = undefined;
    verifiedManifestBytes = undefined;
    sources = undefined;
    ui['config-files'].replaceChildren();
    cancel('Source loading failed', 'The verified source bundle is unavailable. Retry when it is accessible.');
    ui.result.append(element('p', String(error), 'result-note error'));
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
  if (!sources || !verifiedManifestBytes) return;
  const entries = [
    ['main.c', ui.code.value],
    ['runtime-manifest.json', verifiedManifestBytes],
    ['README.txt', 'FreeRTOS Lab browser source export\n\nThis archive contains the current editable main.c, fixed target setup and headers, and the verified runtime manifest. The browser compiler links against prebuilt FreeRTOS V11.2.0 RV32 kernel objects using the fixed configuration. No physical hardware timing is implied.\n\nCorresponding kernel/compiler/emulator sources, licences and reproducible build recipes: ' + new URL('experiment/', assetBase).href + '\nRuntime manifest SHA-256: ' + expectedManifestHash + '\n']
  ];
  for (const [path, value] of Object.entries(sources)) {
    if (typeof value !== 'string') continue;
    if (['/FreeRTOSConfig.h','/start.S','/support.c','/image.ld'].includes(path) || path.endsWith('.h')) {
      entries.push([path.replace(/^\//, ''), value]);
    }
  }
  download('freertos-source.zip', CourseZip.store(entries), 'application/zip');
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
  field('Submitted C SHA-256', data.sourceHash || localSourceHash, true);
  field('Compiled ELF SHA-256', data.elfHash, true);
  field('Build identity SHA-256', data.buildHash, true);
  field('Runtime manifest SHA-256', data.identity?.manifestHash, true);
  field('Config SHA-256', data.configHash, true);
  field('Emulated steps', data.stepCount === undefined ? undefined : data.stepCount + ' / ' + data.stepLimit);
  field('Trace event limit', data.eventLimit);
  field('Image size', data.stats?.binaryBytes === undefined ? undefined : data.stats.binaryBytes + ' bytes');
  field('Asset loading (browser elapsed)', data.stats?.assetMs === undefined ? undefined : Math.round(data.stats.assetMs) + ' ms');
  field('Compilation (browser elapsed)', data.stats?.compileMs === undefined ? undefined : Math.round(data.stats.compileMs) + ' ms');
  field('Execution (browser elapsed)', data.stats?.runMs === undefined ? undefined : Math.round(data.stats.runMs) + ' ms');
  return list;
}

function render(data, source, scenario, localSourceHash) {
  ui.result.replaceChildren();
  const rows = Array.isArray(data.events) ? data.events.filter(row =>
    Array.isArray(row) && row.length === 4 && row.every(Number.isFinite)
  ) : [];
  const skipped = Array.isArray(data.events) ? data.events.length - rows.length : 0;
  let description;
  if (typeof data.error === 'string') {
    description = 'The worker reported a build or runtime failure. No successful result is available: ' + data.error;
  } else if (data.status === 1) {
    description = 'The application emitted its completion marker.';
  } else if (data.status === 0) {
    description = 'The emulation step limit was reached. This is a partial trace, not application completion.';
  } else if (data.truncated) {
    description = 'The event recording limit was reached and execution stopped. The returned trace is truncated.';
  } else if (data.status === 2) {
    description = 'Execution stopped because the emulator reported an error (code ' + data.error + '). Any returned trace is partial.';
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
  const schema = starters[scenario].events;
  const roles = CourseObservations.roleMap(rows);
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
  if (schema === 'periodic' || schema === 'deadlines')
    CourseObservations.renderTimeline(ui.result, rows, data, schema, roles, skipped);
  if (rows.length) {
    ui.result.append(element('h3', 'Recorded events'));
    ui.result.append(element('p',
      'TCB means task control block, the kernel record for a task; the hexadecimal value is its address. Effective priority is the priority currently used by the scheduler. Other switch-ins have no sensor/status mapping; they may include the kernel’s idle task, which can run when no application task is ready.',
      'hint'));
    ui.result.append(element('p',
      'These rows follow the order recorded by the emulator. A switch-in row comes from a kernel hook; other known tags are application checkpoints under the starter’s event conventions. Raw values remain available below. A missing tick was not recorded.',
      'hint'));
    const wrap = element('div', '', 'table-scroll');
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Scrollable event trace');
    const table = element('table', '');
    table.id = 'trace-table';
    table.append(element('caption', 'Recorded events in capture order; emulated ticks when available.'));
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
      for (const value of [index + 1, ...CourseObservations.formatEvent(row, roles)]) tr.append(element('td', String(value)));
      body.append(tr);
    });
    table.append(body);
    wrap.append(table);
    ui.result.append(element('p', 'Scroll the table horizontally to see every column.', 'hint'), wrap);
  }
  const details = element('details', '');
  details.append(element('summary', 'Run identity and elapsed browser timings'), detailList(data, localSourceHash));
  ui.result.append(details);
  if (Array.isArray(data.diagnostics) && data.diagnostics.length) {
    const d = element('details', '');
    d.open = typeof data.error === 'string';
    d.append(element('summary', 'Compiler diagnostics (' + data.diagnostics.length + ')'),
      element('pre', data.diagnostics.join('\n')));
    ui.result.append(d);
  }
  const raw = element('details', '');
  raw.append(element('summary', 'Raw worker result'), element('pre', JSON.stringify(data, null, 2)));
  ui.result.append(raw);
  if (rows.length) {
    const exportButton = element('button', 'Export recorded trace (JSON)');
    exportButton.type = 'button';
    exportButton.onclick = () => download('freertos-trace.json', JSON.stringify({
      schema: 'freertos-lab-feasibility-export-v1',
      eventSchema: schema,
      mode: 'FreeRTOS (browser)',
      timeDomain: 'emulated ticks, not hardware measurements',
      scenario,
      submittedSource: source,
      submittedSourceSha256: data.sourceHash || localSourceHash,
      kernel: 'FreeRTOS V11.2.0',
      fixedSetup: Object.fromEntries(['/FreeRTOSConfig.h', '/start.S', '/support.c', '/image.ld']
        .filter(path => typeof sources[path] === 'string').map(path => [path, sources[path]])),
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
          (data.sourceHash !== localSourceHash || data.identity?.manifestHash !== requestedManifestHash)) {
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
      const summary = byId('periodic-summary') || byId('deadline-summary');
      if (data.status === 1 && summary && summary.dataset.successfulCapture !== 'true')
        setStatus('Capture incomplete');
      ui['inspect-results'].hidden = false;
      if (data.errorCode === 'MANIFEST_MISMATCH') ui.retry.hidden = false;
    };
    worker.postMessage({protocol: 1, runId: thisRun, source, scenario, expectedManifestHash: requestedManifestHash});
  } catch (error) {
    cancel('Worker failed', 'Could not start the compiler or emulator: ' + String(error), true);
  }
}

ui.scenario.addEventListener('change', () => {
  if (ui.code.value !== sources[starters[selected].file]) persistDraft(selected, ui.code.value);
  selected = ui.scenario.value;
  cancel('Ready');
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
load();
