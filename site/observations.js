'use strict';

// All calculations use returned event tuples. The starter's application
// tags are conventions; arbitrary C edits can change them. No expected
// tick schedule, response, count or output value is embedded here.
(() => {
  const el = (tag, text = '', className) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const hex = value => '0x' + (value >>> 0).toString(16).padStart(8, '0');
  const tick = value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff;

  const STATE_NAMES = ['Running', 'Ready', 'Blocked', 'Suspended', 'Deleted', 'Invalid'];
  const REQUEST_NAMES = {1: 'Suspend request', 2: 'Resume request', 3: 'Self-delete request'};
  const REQUEST_KEYS = {1: 'suspend-request', 2: 'resume-request', 3: 'self-delete-request'};
  const MODEL_KINDS = new Set([50, 51, 52, 53, 54, 55, 73, 90, 99, 100]);
  const ADDRESS_KINDS = new Set([1, 40, 41, 42, 61, 62]);

  function tagName(item, tag) {
    const labels = item.taskLabels || {};
    return Object.hasOwn(labels, String(tag)) ? labels[String(tag)] : 'Tag ' + tag;
  }

  /**
   * Attach each address-bearing record to the lifetime active at that
   * record's sequence, not a global address-to-name lookup. An immutable
   * create opens a lifetime; delete closes it. A registration annotates
   * only that lifetime and can be shown on earlier records of the same
   * lifetime. Unmatched observations remain explicitly unknown.
   */
  function traceContext(rows, item) {
    const contexts = [];
    const active = new Map(), counts = new Map(), lifetimes = [];
    let inconsistent = 0;
    if (item.mode === 'concept-model') return {contexts, lifetimes, inconsistent};
    function open(address, ordinal, known) {
      const lifetime = {address, ordinal, known, label: null, tag: null, deleted: false, invalid: false};
      lifetime.id = hex(address) + '#' + (known ? ordinal : '?');
      lifetimes.push(lifetime);
      active.set(address, lifetime);
      return lifetime;
    }
    for (const [index, [kind, address, a]] of rows.entries()) {
      if (!ADDRESS_KINDS.has(kind)) continue;
      let life = active.get(address);
      if (kind === 42) {
        if (life) { life.invalid = true; inconsistent++; }
        const ordinal = (counts.get(address) || 0) + 1;
        counts.set(address, ordinal);
        life = open(address, ordinal, true);
        life.createdSequence = index;
      } else if (!life) {
        life = open(address, 0, false);
        inconsistent++;
      }
      contexts[index] = life;
      if (kind === 40) {
        if (life.tag !== null && life.tag !== a) { life.invalid = true; life.label = null; inconsistent++; }
        else if (!life.invalid) { life.tag = a; life.label = tagName(item, a); }
      }
      if (kind === 41) {
        life.deleted = true;
        life.deletedSequence = index;
        active.delete(address);
      }
    }
    return {contexts, lifetimes, inconsistent};
  }

  function lifeLabel(life, address) {
    if (!life) return 'TCB ' + hex(address) + ' · lifetime not observed';
    const label = life.label && !life.invalid ? life.label + ' (application mapping) · ' : '';
    return label + 'TCB ' + hex(address) + ' · lifetime ' + (life.known ? life.ordinal : 'not observed');
  }

  function phaseMeaning(item, phase) {
    const scenario = item.scenario || '';
    if (item.events === 'scheduling') {
      if (scenario.endsWith('-ready-priority-selection')) return phase === 1 ? 'Worker entry' : 'Phase ' + phase;
      if (scenario.endsWith('-preemption-at-a-release')) {
        const job = Math.floor(phase / 10), stage = phase % 10;
        if (job > 0 && [1,2].includes(stage)) return 'Job ' + job + (stage === 1 ? ' start' : ' completion');
      }
      if (scenario.endsWith('-equal-priority-time-slicing')) return ['First invocation', 'Busy-loop tick sample', 'Finished'][phase] || 'Phase ' + phase;
    }
    if (item.events === 'timing' && scenario.endsWith('-scheduling-time-milestone'))
      return phase === 1 ? 'Low task start' : phase === 2 ? 'Low task completion' : 'Phase ' + phase;
    return 'Phase ' + phase;
  }

  function delayReturn(value) {
    return value === 0 ? 'pdFALSE (no positive delay)' : value === 1 ? 'pdTRUE (delay requested)' : value === 2 ? 'vTaskDelay (void)' : 'Unknown (' + value + ')';
  }

  function formatEvent(row, trace, index, item) {
    const [kind, id, a, b] = row;
    const model = item.mode === 'concept-model';
    const time = model ? 'Slot ' : 'Tick ';
    const units = model ? 'slots' : 'ticks';
    const waiting = item.comparisonKind === 'waiting';
    const life = trace.contexts[index];
    if (model && !MODEL_KINDS.has(kind)) return ['Unrecognized model record ' + kind, 'Not decoded', 'Raw data: ' + [id, a, b].join(', ')];
    switch (kind) {
      case 1: return ['Kernel switch-in hook', time + a, lifeLabel(life, id) + ' · effective priority ' + b];
      case 2: return ['Application receive', 'Not logged', 'Tag ' + id + ' · count ' + a + ' · value ' + b];
      case 3: return ['Application send attempt', 'Not logged', 'Tag ' + id + ' · count ' + a + ' · value ' + b];
      case 10: return ['Application checkpoint', time + b, 'Checkpoint ' + a + ' · tag ' + id];
      case 11: return ['Application timer-hook checkpoint', time + a, 'mcause ' + hex(b) + ' · tag ' + id];
      case 12: return ['Application ISR notification', 'Not logged', 'Higher-priority task woken flag ' + a + ' · tag ' + id + ' · reserved ' + b];
      case 20: return ['Sensor-reading checkpoint', time + a, 'Ordinal ' + id + ' · value ' + b];
      case 21: return ['Status checkpoint', time + a, 'Ordinal ' + id + ' · value ' + b];
      case 30: return item.events === 'timing' ? ['Planned release and due (application record)', 'Planned tick ' + a, 'Job ' + id + ' · due tick ' + b + ' · not an observed release'] : ['Job release checkpoint', time + a, 'Job ' + id + ' · due tick ' + b];
      case 31: return ['Job start checkpoint', time + a, 'Job ' + id];
      case 32: return ['Job completion checkpoint', time + a, 'Job ' + id];
      case 40: return ['Application task-handle mapping', 'Not logged', lifeLabel(life, id) + ' → ' + tagName(item, a)];
      case 41: return ['Kernel delete hook', time + a, lifeLabel(life, id) + ' · priority ' + b];
      case 42: return ['Kernel create hook', time + a, lifeLabel(life, id) + ' · priority ' + b];
      case 50: return [waiting ? 'Wait start checkpoint' : 'Conversion start checkpoint', time + a, tagName(item, id) + (waiting ? ' · configured wait ' : ' · configured conversion/work duration ') + b + ' ' + units];
      case 51: return [waiting ? 'Wait completion checkpoint' : 'Conversion completion checkpoint', time + a, tagName(item, id)];
      case 52: return ['Synthetic button pending', time + a, tagName(item, id) + (model ? ' · synthetic model input, not an interrupt' : ' · synthetic input, not a separate button/peripheral IRQ')];
      case 53: return ['Button observation checkpoint', time + a, tagName(item, id)];
      case 54: return ['Model dispatch / poll', time + a, tagName(item, id) + ' · modeled duration ' + b + ' slots'];
      case 55: return ['Model state transition', time + a, tagName(item, id) + ' → ' + (b === 1 ? 'WAITING' : b === 2 ? 'DONE' : 'State ' + b)];
      case 60: return ['Accumulator checkpoint', time + a, tagName(item, id) + ' · value ' + b];
      case 61: return ['Application state sample (eTaskGetState)', time + a, lifeLabel(life, id) + ' · ' + (STATE_NAMES[b] || 'Unknown (' + b + ')')];
      case 62: return ['Application action request', time + a, lifeLabel(life, id) + ' · ' + (REQUEST_NAMES[b] || 'Request ' + b)];
      case 63: return ['Worker checkpoint', time + a, tagName(item, id) + ' · ' + phaseMeaning(item, b)];
      case 70: return ['Tick conversion (application record)', time + a, 'Requested ' + id + ' ms · converted ' + b + ' ticks'];
      case 71: return ['Delay API call checkpoint', time + a, 'Job ' + id + ' · requested wake target tick ' + b];
      case 72: return ['Delay API return checkpoint', time + a, 'Job ' + id + ' · ' + delayReturn(b)];
      case 73: return ['Model counter sample', time + a, 'Counter ' + b + ' · naive test: ' + Boolean(id&1) + ' · modular test: ' + Boolean(id&2)];
      case 74: return ['Planned release (application record)', 'Planned tick ' + a, 'Job ' + id + ' · not an observed release'];
      case 90: return ['Capture sealed', time + a, 'Ordinary trace recording ends here; later output is not part of the trace'];
      case 99: return [model ? 'Model assertion or trap marker' : 'Application assertion or trap marker', 'Not logged', 'Code/line ' + a + ' · tag ' + id + ' · extra ' + b];
      case 100: return [model ? 'Model completion marker' : 'Application completion marker', time + b, 'Value A ' + id + ' · value B ' + a];
      default: return ['Unrecognized event ' + kind, 'Not decoded', 'Raw data: ' + [id, a, b].join(', ')];
    }
  }

  function captureHorizon(rows, data, skipped = 0) {
    const marker = rows.at(-1);
    if (data.status !== 1 || data.error || data.truncated || skipped ||
        !marker || marker[0] !== 100 || !tick(marker[3]) || marker[3] === 0 ||
        rows.filter(row => row[0] === 100).length !== 1) return null;
    return marker[3];
  }

  function observations(rows, data, skipped = 0) {
    const horizon = captureHorizon(rows, data, skipped);
    const sensor = rows.filter(row => row[0] === 20 && tick(row[2]));
    const status = rows.filter(row => row[0] === 21 && tick(row[2]));
    const markerCount = horizon === null ? null : rows.at(-1)[1];
    const successfulCapture = horizon !== null && sensor.length > 0 &&
      sensor.length === markerCount && new Set(sensor.map(row => row[1])).size === sensor.length &&
      [...sensor, ...status].every(row => row[2] <= horizon);
    return {horizon, sensor, status, markerCount, successfulCapture};
  }

  function deadlineJobs(rows, data, skipped = 0) {
    const horizon = captureHorizon(rows, data, skipped);
    const jobs = new Map();
    rows.forEach((row, sequence) => {
      const [kind, id, time, extra] = row;
      if (![30, 31, 32].includes(kind)) return;
      if (!jobs.has(id)) jobs.set(id, {id, invalid: false});
      const job = jobs.get(id);
      const field = kind === 30 ? 'release' : kind === 31 ? 'start' : 'completion';
      if (job[field] !== undefined || !tick(time)) job.invalid = true;
      else {
        job[field] = time;
        job[field + 'Sequence'] = sequence;
        if (kind === 30) job.due = extra;
      }
      if (kind === 30 && (!tick(extra) || extra < time)) job.invalid = true;
    });
    const result = [...jobs.values()].map(job => {
      const {release, start, completion, due} = job;
      const complete = !job.invalid && tick(release) && tick(start) && tick(completion) &&
        tick(due) && release <= start && start <= completion &&
        job.releaseSequence < job.startSequence && job.startSequence < job.completionSequence &&
        (horizon === null || completion <= horizon);
      return {
        ...job, complete,
        response: complete ? completion - release : null,
        missed: complete ? completion > due : null
      };
    });
    const completed = result.filter(job => job.complete);
    const markerCount = horizon === null ? null : rows.at(-1)[1];
    const successfulCapture = horizon !== null && result.length > 0 &&
      completed.length === result.length && completed.length === markerCount;
    return {
      jobs: result, completed, misses: completed.filter(job => job.missed).length, horizon, markerCount,
      successfulCapture, throughput: successfulCapture ? completed.length / horizon : null
    };
  }

  function metric(list, label, value) {
    const item = el('div', '', 'metric');
    item.append(el('dt', label), el('dd', String(value)));
    list.append(item);
  }

  function renderPeriodic(container, rows, data, skipped) {
    const {horizon, sensor, status, markerCount, successfulCapture} = observations(rows, data, skipped);
    const section = el('section', '', 'observation-section');
    section.id = 'periodic-summary';
    section.dataset.firstReading = sensor.length ? String(sensor[0][3]) : '';
    section.dataset.sensorTicks = sensor.map(row => row[2]).join(',');
    section.dataset.statusTicks = status.map(row => row[2]).join(',');
    section.dataset.sensorCount = String(sensor.length);
    section.dataset.statusCount = String(status.length);
    section.dataset.horizon = horizon === null ? '' : String(horizon);
    section.dataset.successfulCapture = String(successfulCapture);
    section.append(el('h3', 'Observed periodic activity'));
    const summary = el('dl', '', 'metrics');
    metric(summary, 'First sensor reading', sensor.length ? sensor[0][3] : 'Not recorded');
    metric(summary, 'Sensor ticks', sensor.length ? sensor.map(row => row[2]).join(', ') : 'Not recorded');
    metric(summary, 'Status ticks', status.length ? status.map(row => row[2]).join(', ') : 'Not recorded');
    metric(summary, 'Capture horizon', horizon === null ? 'Not completed' : horizon + ' ticks');
    section.append(summary);
    if (!successfulCapture) section.append(el('p',
      'Only observed checkpoints are listed; this capture is incomplete or inconsistent with its application marker.' +
      (markerCount !== null ? ' The marker declares ' + markerCount + ' readings; ' + sensor.length + ' were recorded.' : ''),
      'result-note error'));
    container.append(section);
  }

  function renderDeadlines(container, rows, data, skipped) {
    const stats = deadlineJobs(rows, data, skipped);
    const section = el('section', '', 'observation-section');
    section.id = 'deadline-summary';
    section.dataset.completeJobs = String(stats.completed.length);
    section.dataset.misses = String(stats.misses);
    section.dataset.horizon = stats.horizon === null ? '' : String(stats.horizon);
    section.dataset.successfulCapture = String(stats.successfulCapture);
    if (stats.throughput !== null) section.dataset.throughput = String(stats.throughput);
    section.append(el('h3', 'Job results'));
    const summary = el('dl', '', 'metrics');
    metric(summary, 'Completed jobs', stats.completed.length);
    metric(summary, 'Misses', stats.misses);
    metric(summary, 'Capture horizon', stats.horizon === null ? 'Not completed' : stats.horizon + ' ticks');
    metric(summary, 'Observed throughput', stats.throughput === null
      ? 'Not calculated for incomplete capture'
      : stats.completed.length + '/' + stats.horizon + ' = ' + Number(stats.throughput.toFixed(6)) + ' jobs/tick');
    section.append(summary);
    section.append(el('p', 'Response = completion − release. Miss = completion > due tick. Completion exactly at the due tick is on time.', 'hint'));
    if (!stats.successfulCapture) section.append(el('p',
      'This capture is incomplete or has unmatched job records. Only valid observed release/start/completion triples count as completed jobs; no successful-capture throughput is reported.' +
      (stats.markerCount !== null ? ' The marker declares ' + stats.markerCount + ' jobs; ' + stats.completed.length + ' valid complete jobs were recorded.' : ''),
      'result-note error'));
    if (stats.jobs.length) {
      const table = el('table');
      table.id = 'deadline-table';
      table.append(el('caption', 'Observed job records, in first-record order.'));
      const thead = el('thead'), header = el('tr');
      for (const title of ['Job', 'Release tick', 'Due tick', 'Start tick', 'Completion tick', 'Response (ticks)', 'Outcome']) {
        const th = el('th', title);
        th.scope = 'col';
        header.append(th);
      }
      thead.append(header);
      table.append(thead);
      const body = el('tbody');
      for (const job of stats.jobs) {
        const tr = el('tr');
        Object.assign(tr.dataset, {
          jobId: String(job.id),
          releaseTick: job.release === undefined ? '' : String(job.release),
          dueTick: job.due === undefined ? '' : String(job.due),
          startTick: job.start === undefined ? '' : String(job.start),
          completionTick: job.completion === undefined ? '' : String(job.completion),
          responseTicks: job.response === null ? '' : String(job.response),
          missed: job.missed === null ? '' : String(job.missed),
          state: job.complete ? 'complete' : 'incomplete'
        });
        const outcome = job.complete ? (job.missed ? 'Missed' : 'On time') : 'Incomplete / invalid';
        const outcomeCell = el('td', outcome, job.complete && job.missed ? 'missed' : '');
        [job.id, job.release, job.due, job.start, job.completion, job.response]
          .forEach(value => tr.append(el('td', value === undefined || value === null ? '—' : String(value))));
        tr.append(outcomeCell);
        body.append(tr);
      }
      table.append(body);
      const wrap = el('div', '', 'table-scroll job-scroll');
      wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Scrollable job results table');
      wrap.append(table);
      section.append(el('p', 'Scroll the table horizontally to see every column.', 'hint'), wrap);
    }
    container.append(section);
  }

  function comparisonObservations(rows, data, item, skipped = 0) {
    const horizon = captureHorizon(rows, data, skipped);
    const waiting = item.comparisonKind === 'waiting';
    function single(kind) {
      const matches = rows.map((row, index) => ({row, index})).filter(entry => entry.row[0] === kind);
      return matches.length === 1 && tick(matches[0].row[2]) ? matches[0] : null;
    }
    function pair(start, end) {
      return Boolean(start && end && start.row[1] === end.row[1] &&
        end.index > start.index && end.row[2] >= start.row[2] &&
        (horizon === null || end.row[2] <= horizon));
    }
    const start = single(50), completion = single(51), pending = single(52), observed = single(53);
    const conversion = pair(start, completion);
    const input = pair(pending, observed);
    const delay = input ? observed.row[2] - pending.row[2] : null;
    const waitTicks = conversion ? completion.row[2] - start.row[2] : null;
    const status = rows.filter(row => row[0] === 21 && tick(row[2]));
    const statusBeforeCompletion = conversion ? rows.slice(0, completion.index).filter(row => row[0] === 21 && tick(row[2]) && row[2] < completion.row[2]).length : null;
    let consistent = horizon !== null && rows.at(-1)[1] === 1 && conversion;
    if (waiting) consistent = consistent && status.every(row => row[2] <= horizon);
    else consistent = consistent && input && rows.at(-1)[2] === delay;
    return {
      horizon, successfulCapture: Boolean(consistent), start: start?.row[2] ?? null,
      completion: completion?.row[2] ?? null, pending: pending?.row[2] ?? null,
      observed: observed?.row[2] ?? null, delay, waitTicks, status, statusBeforeCompletion
    };
  }

  function datasetValues(node, values) {
    for (const [key, value] of Object.entries(values))
      node.dataset[key] = value === null || value === undefined ? '' : String(value);
  }

  function renderComparison(container, rows, data, item, skipped) {
    const stats = comparisonObservations(rows, data, item, skipped);
    const model = item.mode === 'concept-model';
    const waiting = item.comparisonKind === 'waiting';
    const unit = model ? 'slots' : 'ticks';
    const show = value => value === null ? 'Not recorded' : String(value);
    const section = el('section', '', 'observation-section');
    section.id = 'comparison-summary';
    datasetValues(section, {
      startTime: stats.start, completionTime: stats.completion, pendingTime: stats.pending,
      observedTime: stats.observed, delay: stats.delay, horizon: stats.horizon,
      timeUnit: unit, successfulCapture: stats.successfulCapture, waitTicks: stats.waitTicks,
      statusTicks: stats.status.map(row => row[2]).join(','), statusBeforeCompletion: stats.statusBeforeCompletion
    });
    section.append(el('h3', waiting ? 'Observed waiting comparison' : 'Observed comparison'));
    const summary = el('dl', '', 'metrics');
    if (waiting) {
      metric(summary, 'Wait start tick', show(stats.start));
      metric(summary, 'Wait completion tick', show(stats.completion));
      metric(summary, 'Wait ticks', show(stats.waitTicks));
      metric(summary, 'Status ticks', stats.status.length ? stats.status.map(row => row[2]).join(', ') : 'None recorded');
      metric(summary, 'Status checkpoints before completion', show(stats.statusBeforeCompletion));
    } else {
      metric(summary, 'Conversion start', stats.start === null ? 'Not recorded' : stats.start + ' ' + unit);
      metric(summary, 'Conversion completion', stats.completion === null ? 'Not recorded' : stats.completion + ' ' + unit);
      metric(summary, 'Button pending', stats.pending === null ? 'Not recorded' : stats.pending + ' ' + unit);
      metric(summary, 'Button observed', stats.observed === null ? 'Not recorded' : stats.observed + ' ' + unit);
      metric(summary, 'Observation delay', stats.delay === null ? 'Not established' : stats.delay + ' ' + unit);
    }
    metric(summary, 'Capture horizon', stats.horizon === null ? 'Not completed' : stats.horizon + ' ' + unit);
    section.append(summary);
    if (!waiting) section.append(el('p', 'Observation delay = recorded observation time − recorded pending time. The input is synthetic, not a measured interrupt.', 'hint'));
    else section.append(el('p', 'A status checkpoint strictly before the wait completion tick is counted as before completion. Same-tick ordering is shown separately in Recorded events.', 'hint'));
    if (model) section.append(el('p', 'Logical slots follow the original C model rules. These are not FreeRTOS scheduler measurements.', 'hint'));
    if (!stats.successfulCapture) section.append(el('p', 'Capture is incomplete or its records disagree with the completion marker; only matched observed records are shown.', 'result-note error'));
    container.append(section);
  }

  function makeTable(id, caption, headers, label) {
    const table = el('table');
    table.id = id;
    table.append(el('caption', caption));
    const thead = el('thead'), header = el('tr');
    for (const title of headers) {
      const th = el('th', title);
      th.scope = 'col';
      header.append(th);
    }
    thead.append(header);
    table.append(thead);
    const body = el('tbody');
    table.append(body);
    const wrap = el('div', '', 'table-scroll observation-table');
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', label);
    wrap.append(table);
    return {body, wrap};
  }

  function appendRow(body, values, dataset) {
    const tr = el('tr');
    datasetValues(tr, dataset);
    values.forEach(value => tr.append(el('td', value === null || value === undefined ? '—' : String(value))));
    body.append(tr);
  }

  function renderAccumulators(container, rows, data, item, skipped) {
    const horizon = captureHorizon(rows, data, skipped);
    const entries = rows.map((row, index) => ({row, index})).filter(entry => entry.row[0] === 60 && tick(entry.row[2]));
    const groups = new Map();
    for (const {row} of entries) {
      if (!groups.has(row[1])) groups.set(row[1], []);
      groups.get(row[1]).push(row);
    }
    const successfulCapture = horizon !== null && entries.length > 0 && entries.length === rows.at(-1)[1] && entries.every(entry => entry.row[2] <= horizon);
    const section = el('section', '', 'observation-section');
    section.id = 'accumulator-summary';
    datasetValues(section, {horizon, successfulCapture, checkpointCount: entries.length});
    section.append(el('h3', 'Observed accumulators'));
    const summary = el('dl', '', 'metrics');
    for (const [tag, records] of groups) {
      metric(summary, tagName(item, tag) + ' values', records.map(row => row[3]).join(', '));
      metric(summary, tagName(item, tag) + ' ticks', records.map(row => row[2]).join(', '));
    }
    metric(summary, 'Capture horizon', horizon === null ? 'Not completed' : horizon + ' ticks');
    section.append(summary);
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete; only observed accumulator checkpoints are shown.', 'result-note error'));
    const table = makeTable('accumulator-table', 'Accumulator checkpoints in capture order.', ['Task', 'Tick', 'Value'], 'Scrollable accumulator checkpoints');
    for (const {row, index} of entries)
      appendRow(table.body, [tagName(item, row[1]), row[2], row[3]], {taskTag: row[1], tick: row[2], value: row[3], sequence: index + 1});
    section.append(table.wrap);
    container.append(section);
  }

  function renderLifecycle(container, rows, data, trace, skipped) {
    const horizon = captureHorizon(rows, data, skipped);
    const samples = rows.map((row, index) => ({row, index})).filter(entry => entry.row[0] === 61);
    const actions = rows.map((row, index) => ({row, index})).filter(entry => [41, 42, 62].includes(entry.row[0]));
    const successfulCapture = horizon !== null && !trace.inconsistent && samples.length > 0 && samples.length === rows.at(-1)[1] &&
      samples.every(({row, index}) => Boolean(trace.contexts[index]?.known && !trace.contexts[index]?.invalid && STATE_NAMES[row[3]] && tick(row[2]) && row[2] <= horizon));
    const section = el('section', '', 'observation-section');
    section.id = 'lifecycle-summary';
    datasetValues(section, {horizon, successfulCapture, sampledStates: samples.length, lifetimeCount: trace.lifetimes.length});
    section.append(el('h3', 'Sampled task states'));
    section.append(el('p', 'Each row is a recorded eTaskGetState sample at a particular tick, not a continuous task-state history. Task labels come from application mappings; lifetime numbers follow kernel create/delete sequence.', 'hint'));
    if (horizon !== null) section.append(el('p', 'Capture horizon: ' + horizon + ' ticks.', 'hint'));
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete or has unmatched lifetime/state records. Unknown identities are not inferred.', 'result-note error'));
    const stateTable = makeTable('state-table', 'State samples in actual capture order.', ['Record', 'Task lifetime', 'Sample tick', 'Observed state'], 'Scrollable sampled task states');
    for (const {row, index} of samples) {
      const life = trace.contexts[index];
      const name = STATE_NAMES[row[3]] || 'Unknown';
      appendRow(stateTable.body, [index + 1, lifeLabel(life, row[1]), row[2], name], {
        sequence: index + 1, taskAddress: row[1], lifetime: life?.id,
        taskTag: life?.tag, tick: row[2], state: name, stateCode: row[3]
      });
    }
    section.append(el('p', 'Scroll the table horizontally to see every column.', 'hint'), stateTable.wrap);
    section.append(el('h3', 'Lifecycle actions'));
    section.append(el('p', 'Create and delete rows are immutable kernel hooks. Suspend/resume/self-delete requests are application checkpoints before API calls, not proof of a transition; compare the recorded samples and subsequent kernel records. Deletion does not measure actual idle cleanup or memory reclamation.', 'hint'));
    const actionTable = makeTable('lifecycle-actions', 'Actual kernel hooks and application requests in capture order.', ['Record', 'Task lifetime', 'Tick', 'Action or hook'], 'Scrollable lifecycle actions');
    for (const {row, index} of actions) {
      const life = trace.contexts[index], kind = row[0];
      const action = kind === 42 ? 'create' : kind === 41 ? 'delete' : (REQUEST_KEYS[row[3]] || 'unknown-request');
      const label = kind === 42 ? 'Kernel create hook' : kind === 41 ? 'Kernel delete hook' : (REQUEST_NAMES[row[3]] || 'Unknown request') + ' (application)';
      appendRow(actionTable.body, [index + 1, lifeLabel(life, row[1]), row[2], label], {
        sequence: index + 1, kind, taskAddress: row[1], lifetime: life?.id, taskTag: life?.tag, tick: row[2], action
      });
    }
    section.append(el('p', 'Scroll the table horizontally to see every column.', 'hint'), actionTable.wrap);
    container.append(section);
  }

  function sealedHorizon(rows, data, skipped) {
    const horizon = captureHorizon(rows, data, skipped);
    const seal = rows.at(-2);
    return horizon !== null && seal?.[0] === 90 && seal[2] === horizon && rows.filter(row => row[0] === 90).length === 1 ? horizon : null;
  }

  function renderScheduling(container, rows, data, item, trace, skipped) {
    const horizon = sealedHorizon(rows, data, skipped);
    const entries = rows.map((row, index) => ({row, index}));
    const samples = entries.filter(entry => entry.row[0] === 61);
    const checkpoints = entries.filter(entry => entry.row[0] === 63);
    const scenario = item.scenario || '';
    const marker = rows.at(-1);
    const validSamples = samples.every(({row,index}) => Boolean(trace.contexts[index]?.known && !trace.contexts[index]?.invalid && STATE_NAMES[row[3]] && row[2] <= horizon));
    const validCheckpoints = checkpoints.every(({row}) => tick(row[2]) && row[2] <= horizon && Object.hasOwn(item.taskLabels || {}, String(row[1])));
    let countsMatch = false;
    if (horizon !== null && scenario.endsWith('-ready-priority-selection')) {
      countsMatch = checkpoints.length === marker[1] && samples.length === marker[2] && checkpoints.length > 0 && samples.length > 0 && checkpoints.every(({row}) => row[3] === 1) && new Set(checkpoints.map(({row}) => row[1])).size === checkpoints.length && new Set(samples.map(({row}) => row[1])).size === samples.length;
    } else if (horizon !== null && scenario.endsWith('-preemption-at-a-release')) {
      // The terminal values count each worker's jobs, not hooks. Each job
      // convention requires one start and one completion in recorded order.
      countsMatch = checkpoints.length === 2 * (marker[1] + marker[2]) && [1,2].every(tag => {
        const group = checkpoints.filter(({row}) => row[1] === tag);
        return marker[tag] > 0 && group.length === 2 * marker[tag] && group.every(({row},i) =>
          row[3] === 10 * (Math.floor(i / 2) + 1) + i % 2 + 1 && (!i || row[2] >= group[i-1].row[2]));
      });
    } else if (horizon !== null && scenario.endsWith('-equal-priority-time-slicing')) {
      countsMatch = checkpoints.length === marker[1] + marker[2] + 4 && [1,2].every(tag => {
        const group = checkpoints.filter(({row}) => row[1] === tag);
        return group.length >= 2 && group[0].row[3] === 0 && group.at(-1).row[3] === 2 &&
          group.slice(1,-1).every(({row},i) => row[3] === 1 && (!i || row[2] > group[i].row[2])) &&
          group.length - 2 === marker[tag] && group.every(({row},i) => !i || row[2] >= group[i-1].row[2]);
      });
    }
    const successfulCapture = horizon !== null && !trace.inconsistent && countsMatch && validCheckpoints && validSamples;
    const section = el('section', '', 'observation-section');
    section.id = 'scheduling-summary';
    datasetValues(section, {horizon, successfulCapture, checkpoints:checkpoints.length, sampledStates:samples.length});
    section.append(el('h3', 'Observed scheduling checkpoints'));
    section.append(el('p', 'Rows show actual application checkpoints and any state samples, in capture order. They do not describe continuous task state or CPU execution demand. Actual switch-in hooks are in the timeline and Recorded events.', 'hint'));
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete or the records disagree with the completion marker. Only observed records are shown.', 'result-note error'));
    const table = makeTable('scheduling-table', 'Scheduling observations (absolute emulated ticks).', ['Record','Task','Tick','Observation'], 'Scrollable scheduling observations');
    for (const {row,index} of [...samples,...checkpoints].sort((a,b) => a.index-b.index)) {
      const [kind,tag,time,phase] = row;
      const task = kind === 61 ? lifeLabel(trace.contexts[index],tag) : tagName(item,tag);
      const label = kind === 61 ? 'Sampled state: ' + (STATE_NAMES[phase] || 'Unknown') : phaseMeaning(item,phase);
      appendRow(table.body, [index+1,task,time,label], {sequence:index+1,kind,tick:time,phase});
    }
    section.append(table.wrap);
    if (horizon !== null) section.append(el('p', 'Capture horizon: tick ' + horizon + '.', 'hint'));
    container.append(section);
  }

  function timingObservations(rows, data, item, skipped) {
    const horizon = sealedHorizon(rows, data, skipped);
    const marker = rows.at(-1);
    const jobs = new Map();
    const conversions = [];
    for (const [index,[kind,id,time,extra]] of rows.entries()) {
      if (kind === 70) { conversions.push({ms:id,start:time,ticks:extra,sequence:index}); continue; }
      if (![30,31,32,71,72,74].includes(kind)) continue;
      if (!jobs.has(id)) jobs.set(id, {id, invalid:false});
      const job = jobs.get(id);
      const field = ({30:'planned',74:'planned',31:'start',32:'completion',71:'call',72:'returned'})[kind];
      if (job[field] !== undefined || !tick(time)) { job.invalid = true; continue; }
      job[field] = time; job[field + 'Sequence'] = index;
      if (kind === 30) job.due = extra;
      if (kind === 71) job.target = extra;
      if (kind === 72) { job.returnCode = extra; if (![0,1,2].includes(extra)) job.invalid = true; }
    }
    const ordered = [...jobs.values()].sort((a,b) => (a.startSequence ?? Number.MAX_SAFE_INTEGER) - (b.startSequence ?? Number.MAX_SAFE_INTEGER));
    const scenario = item.scenario || '';
    const quantization = scenario.endsWith('-tick-quantization');
    const noDue = scenario.endsWith('-relative-vs-periodic');
    const withDue = !quantization && !noDue;
    let consistent = horizon !== null && ordered.length > 0 && ordered.length === marker[1] &&
      ordered.every((job,i) => {
        const pair = tick(job.start) && tick(job.completion) && job.startSequence < job.completionSequence && job.start <= job.completion && job.completion <= horizon;
        if (job.invalid || !pair || job.id !== i+1) return false;
        if (quantization ? job.planned !== undefined : (!tick(job.planned) || job.plannedSequence >= job.startSequence || job.planned > job.start || (withDue ? (!tick(job.due) || job.due < job.planned) : job.due !== undefined))) return false;
        // These lessons record a single task's sequential jobs. Equal tick
        // values are legal, but completion must precede the next start in
        // both capture order and nondecreasing tick time.
        if (i > 0 && (ordered[i-1].completionSequence >= job.startSequence || ordered[i-1].completion > job.start)) return false;
        const expectsCall = quantization ? conversions[0]?.ticks > 0 : i < ordered.length-1;
        if (!expectsCall) return job.call === undefined && job.returned === undefined;
        // Validate observed record order, not the kernel's internal call
        // tick. In particular, an absolute pdFALSE return can legitimately
        // occur when its wake target equals or predates the actual call.
        const callAndReturn = tick(job.call) && tick(job.returned) && tick(job.target) &&
          job.callSequence < job.returnedSequence && job.call <= job.returned && job.returned <= horizon &&
          job.returned >= job.target;
        if (!callAndReturn) return false;
        if (quantization) return job.startSequence < job.callSequence && job.returnedSequence < job.completionSequence &&
          job.call >= job.start && job.returned <= job.completion && job.returnCode === 2 &&
          job.target === job.call + conversions[0].ticks;
        return job.completionSequence < job.callSequence && job.call >= job.completion &&
          job.returnedSequence < ordered[i+1].startSequence && job.returned <= ordered[i+1].start;
      });
    if (quantization) consistent = consistent && conversions.length === 1 && ordered.length === 1 && conversions[0].sequence < ordered[0].startSequence && conversions[0].start === ordered[0].start && conversions[0].ticks === marker[2];
    else if (withDue) consistent = consistent && conversions.length === 0 && ordered.filter(job => job.completion > job.due).length === marker[2];
    else consistent = consistent && conversions.length === 0 && marker[2] === 0;
    return {horizon, conversions, ordered, successfulCapture:Boolean(consistent), quantization, withDue};
  }

  function renderTiming(container, rows, data, item, skipped) {
    const stats = timingObservations(rows, data, item, skipped);
    const {ordered, conversions, successfulCapture, horizon, quantization, withDue} = stats;
    const section = el('section', '', 'observation-section');
    section.id = 'timing-summary';
    datasetValues(section, {horizon, successfulCapture, jobCount:ordered.length, misses: successfulCapture && withDue ? ordered.filter(job => job.completion > job.due).length : null});
    section.append(el('h3', 'Timing observations'));
    section.append(el('p', 'All times are emulated ticks, except requested milliseconds. Planned releases and due times are values from the program, not observed kernel releases. Intervals compare observed starts; elapsed time is not measured CPU execution demand.', 'hint'));
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete or inconsistent. Derived timing calculations are withheld; only recorded fields are shown.', 'result-note error'));
    if (conversions.length) {
      const conversion = makeTable('tick-conversion-table', 'Actual application records of the conversion.', ['Requested ms','Conversion start tick','Converted ticks'], 'Scrollable tick conversion records');
      for (const {ms,start,ticks} of conversions) appendRow(conversion.body, [ms,start,ticks], {requestedMs:ms,startTick:start,convertedTicks:ticks});
      section.append(conversion.wrap);
    }
    const headings = quantization ? ['Job','Start','Completion','Elapsed ticks'] : withDue
      ? ['Job','Planned release','Start','Completion','Due','Elapsed ticks','Response','Start lateness','Start interval','Outcome']
      : ['Job','Planned release','Start','Completion','Elapsed ticks','Start lateness','Start interval'];
    const table = makeTable('timing-table', 'Recorded job fields and calculations from a consistent completed capture.', headings, 'Scrollable timing observations');
    for (const [index,job] of ordered.entries()) {
      const elapsed = successfulCapture ? job.completion-job.start : null;
      const response = successfulCapture && withDue ? job.completion-job.planned : null;
      const lateness = successfulCapture && !quantization ? job.start-job.planned : null;
      const interval = successfulCapture && !quantization && index > 0 ? job.start-ordered[index-1].start : null;
      const outcome = successfulCapture && withDue ? (job.completion > job.due ? 'Missed' : 'Met (equality is on time)') : null;
      const values = quantization ? [job.id,job.start,job.completion,elapsed] : withDue
        ? [job.id,job.planned,job.start,job.completion,job.due,elapsed,response,lateness,interval,outcome]
        : [job.id,job.planned,job.start,job.completion,elapsed,lateness,interval];
      appendRow(table.body, values, {job:job.id,planned:job.planned,start:job.start,completion:job.completion,due:job.due,elapsed,response,lateness,interval,outcome});
    }
    section.append(table.wrap);
    if (ordered.some(job => job.call !== undefined || job.returned !== undefined)) {
      const delay = makeTable('delay-api-table', 'Recorded delay call and return checkpoints.', ['Job','Call tick','Requested wake target','Observed return tick','API return'], 'Scrollable delay API records');
      for (const job of ordered.filter(job => job.call !== undefined || job.returned !== undefined))
        appendRow(delay.body, [job.id,job.call,job.target,job.returned,job.returnCode === undefined ? null : delayReturn(job.returnCode)], {job:job.id,call:job.call,target:job.target,returned:job.returned,returnCode:job.returnCode});
      section.append(delay.wrap);
      section.append(el('p', 'An absolute-delay pdFALSE return means no positive delay was requested; it does not by itself establish a missed deadline.', 'hint'));
    }
    if (horizon !== null) section.append(el('p', 'Capture horizon: tick ' + horizon + '.', 'hint'));
    container.append(section);
  }

  function renderWrap(container, rows, data, skipped) {
    const horizon = captureHorizon(rows,data,skipped);
    const samples = rows.filter(row => row[0] === 73);
    const naive = samples.find(row => row[1]&1)?.[2];
    const safe = samples.find(row => row[1]&2)?.[2];
    const successfulCapture = horizon !== null && horizon < 256 && samples.length === horizon+1 && samples.every((row,i) => row[2] === i && row[1] <= 3 && row[3] <= 255 && (!i || row[3] === (samples[i-1][3]+1)%256)) && naive !== undefined && safe !== undefined && rows.at(-1)[1] === naive && rows.at(-1)[2] === safe;
    const section = el('section', '', 'observation-section');
    section.id = 'wrap-summary';
    datasetValues(section, {horizon, successfulCapture, firstNaive:successfulCapture?naive:null, firstSafe:successfulCapture?safe:null});
    section.append(el('h3', 'Model counter observations'));
    section.append(el('p', 'These are logical slots and unsigned 8-bit model counter values, not kernel ticks. Tests are the results actually calculated by the C model.', 'hint'));
    if (successfulCapture) {
      const summary = el('dl', '', 'metrics');
      metric(summary, 'First slot with naive test true', naive);
      metric(summary, 'First slot with modular test true', safe);
      section.append(summary);
    } else section.append(el('p', 'Capture is incomplete or inconsistent. First-match calculations are withheld; only the observed model samples are shown.', 'result-note error'));
    const table = makeTable('wrap-table', 'Original C model samples in capture order.', ['Logical slot','Counter','Naive test','Modular test'], 'Scrollable model counter observations');
    for (const [,flags,slot,counter] of samples) appendRow(table.body, [slot,counter,Boolean(flags&1),Boolean(flags&2)], {slot,counter,naive:Boolean(flags&1),safe:Boolean(flags&2)});
    section.append(table.wrap);
    container.append(section);
  }

  function timelinePoints(rows, item, trace) {
    const model = item.mode === 'concept-model';
    const schema = item.events;
    const waiting = item.comparisonKind === 'waiting';
    const lanes = new Map();
    function point(key, lane, time, mark, label, sequence, derived = false) {
      if (!tick(time)) return;
      if (!lanes.has(key)) lanes.set(key, {label: lane, points: []});
      lanes.get(key).points.push({time, mark, label, sequence, derived});
    }
    function lifeLane(life, addr, prefix) {
      const label = life?.label && !life.invalid ? life.label : 'unmapped ' + hex(addr);
      return prefix + label + (life?.known ? ' #' + life.ordinal : '');
    }
    rows.forEach(([kind, id, a, b], index) => {
      const seq = index + 1;
      const life = trace.contexts[index];
      if (model && !MODEL_KINDS.has(kind)) return;
      if (kind === 1 || (!model && [41,42].includes(kind) && ['lifecycle','accumulators','scheduling','timing'].includes(schema))) {
        const mark = kind === 1 ? 'K' : kind === 42 ? '+' : '−';
        const what = kind === 1 ? 'Kernel switch-in' : kind === 42 ? 'Kernel create hook' : 'Kernel delete hook';
        point('kernel:' + (life?.id || hex(id)), lifeLane(life, id, 'Kernel: '), a, mark,
          what + ', ' + lifeLabel(life, id) + ', priority ' + b, seq);
      } else if (kind === 20) point('sensor', 'Sensor app checkpoints', a, 'R', 'Sensor reading ' + id + ': ' + b, seq);
      else if (kind === 21) point('status', 'Status app checkpoints', a, 'U', 'Status update ' + id + ': ' + b, seq);
      else if (kind === 30) {
        if (schema === 'timing') {
          point('planned-jobs', 'Planned job times', a, 'P', 'Job ' + id + ' planned release (not observed)', seq, true);
          point('planned-jobs', 'Planned job times', b, 'D', 'Job ' + id + ' due tick (from plan record)', seq, true);
        } else {
          point('sensor', 'Sensor app checkpoints', a, 'R', 'Job ' + id + ' release', seq);
          point('sensor', 'Sensor app checkpoints', b, 'D', 'Job ' + id + ' due tick (from release record)', seq, true);
        }
      } else if (kind === 31) point('sensor', schema === 'timing' ? 'Observed jobs' : 'Sensor app checkpoints', a, 'S', 'Job ' + id + ' start', seq);
      else if (kind === 32) point('sensor', schema === 'timing' ? 'Observed jobs' : 'Sensor app checkpoints', a, 'C', 'Job ' + id + ' completion', seq);
      else if (kind === 50 || kind === 51)
        point('conversion', waiting ? 'Wait checkpoints' : 'Conversion checkpoints', a, kind === 50 ? 'S' : 'C',
          (waiting ? 'Wait ' : 'Conversion ') + (kind === 50 ? 'start' : 'completion') + ' · ' + tagName(item,id), seq);
      else if (kind === 52 || kind === 53)
        point('button', 'Synthetic button checkpoints', a, kind === 52 ? 'P' : 'O',
          (kind === 52 ? 'Button pending' : 'Button observed') + ' · ' + tagName(item,id), seq);
      else if (model && kind === 54)
        point('dispatch', 'Model poll / dispatch', a, 'F', tagName(item,id) + ' · modeled duration ' + b + ' slots', seq);
      else if (model && kind === 55)
        point('model-state', 'Model state transitions', a, 'T', tagName(item,id) + ' → ' + (b === 1 ? 'WAITING' : b === 2 ? 'DONE' : 'State ' + b), seq);
      else if (kind === 60)
        point('accumulator:' + id, 'Accumulator: ' + tagName(item,id), a, 'V', 'Value ' + b, seq);
      else if (kind === 61)
        point('state:' + (life?.id || hex(id)), lifeLane(life, id, 'State samples: '), a, 'Q',
          'eTaskGetState sample: ' + (STATE_NAMES[b] || 'Unknown') + ' · ' + lifeLabel(life,id), seq);
      else if (kind === 62)
        point('actions:' + (life?.id || hex(id)), lifeLane(life,id,'Requests: '), a, 'A',
          (REQUEST_NAMES[b] || 'Unknown request') + ' · ' + lifeLabel(life,id), seq);
      else if (kind === 63)
        point('worker:' + id, 'Worker checkpoints: ' + tagName(item,id), a, 'W', phaseMeaning(item,b), seq);
      else if (schema === 'timing' && kind === 70)
        point('convert', 'Tick conversion', a, 'V', id + ' ms converted to ' + b + ' ticks', seq);
      else if (schema === 'timing' && kind === 71)
        point('delay-api', 'Delay API checkpoints', a, 'L', 'Job ' + id + ' call; requested wake tick ' + b, seq);
      else if (schema === 'timing' && kind === 72)
        point('delay-api', 'Delay API checkpoints', a, 'E', 'Job ' + id + ' observed return; ' + delayReturn(b), seq);
      else if (schema === 'timing' && kind === 74)
        point('planned-jobs', 'Planned job times', a, 'P', 'Job ' + id + ' planned release (not observed)', seq, true);
      else if (schema === 'wrap-model' && kind === 73)
        point('model-counter', 'Model counter samples', a, 'V', 'Counter ' + b + ' · naive: ' + Boolean(id&1) + ' · modular: ' + Boolean(id&2), seq);
    });
    // Checkpoints first, then kernel lanes. Preserve capture order inside each
    // lane and preserve each distinct observed kernel lifetime.
    return [...lanes.entries()].sort(([a], [b]) => Number(a.startsWith('kernel:')) - Number(b.startsWith('kernel:'))).map(([, lane]) => lane);
  }

  function svg(tag, attrs = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderTimeline(container, rows, data, item, trace, skipped) {
    const schema = item.events;
    const model = item.mode === 'concept-model';
    const unit = model ? 'slot' : 'tick';
    const unitUpper = model ? 'Slot' : 'Tick';
    const allLanes = timelinePoints(rows, item, trace);
    const lanes = allLanes.slice(0, 24);
    if (!lanes.length) return;
    const horizon = captureHorizon(rows, data, skipped);
    const maximum = Math.max(1, horizon ?? 0, ...lanes.flatMap(lane => lane.points.map(point => point.time)));
    const width = 880, start = 255, end = 850, height = 42 + lanes.length * 48;
    const x = time => start + (end - start) * time / maximum;
    const section = el('section', '', 'observation-section');
    section.id = 'event-timeline';
    section.append(el('h3', ['comparison','wrap-model'].includes(schema) ? 'Activity timeline' : 'Task timeline'));
    section.dataset.timeUnit = unit + 's';
    section.append(el('p', model
      ? 'Markers show original C model records at explicit logical slots; no kernel hook or FreeRTOS task state is represented. Same-slot order is in Recorded events.'
      : 'Markers show observed checkpoints and actual kernel hooks at emulated ticks, not continuous running or blocked durations. Kernel lane names use application task-handle mappings; lifetime numbers follow actual create/delete records. Unmapped tasks remain unnamed. Same-tick order is in Recorded events.',
      'hint'));
    const legends = {
      deadlines: 'R release · S start · C completion · D due tick from release data (not an observed event) · U status update · K kernel switch-in',
      periodic: 'R sensor reading · U status update · K kernel switch-in',
      comparison: model
        ? 'S conversion start · C conversion completion · P button pending · O button observed · F model poll/dispatch · T model state transition'
        : 'S start · C completion · P synthetic button pending · O button observed · U status checkpoint · K kernel switch-in',
      accumulators: 'V accumulator checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      lifecycle: 'Q sampled state · A application action request · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      scheduling: 'Q sampled state · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      timing: 'P planned release · D due (planned, not observed events) · S observed start · C observed completion · V conversion · L delay call · E delay return · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      'wrap-model': 'V observed model counter sample and calculated tests'
    };
    section.append(el('p', legends[schema], 'timeline-legend'));
    const wrap = el('div', '', 'timeline-scroll');
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Scrollable activity timeline');
    const graphic = svg('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img',
      'aria-label': (model ? 'Concept-model timeline' : 'Task timeline') + ' from recorded events. Equivalent event values and order are in Recorded events below.',
      class: 'timeline-graphic'});
    graphic.append(svg('title', {}, 'Recorded activity by ' + unit));
    const ticks = new Set([0, maximum]);
    const step = Math.max(1, Math.ceil(maximum / 8));
    for (let i = step; i < maximum; i += step) ticks.add(i);
    for (const t of [...ticks].sort((a,b) => a-b)) {
      graphic.append(svg('line', {x1:x(t), x2:x(t), y1:22, y2:height-10, class:'timeline-grid'}));
      graphic.append(svg('text', {x:x(t), y:16, 'text-anchor':'middle', class:'timeline-axis'}, t));
    }
    if (horizon !== null) {
      graphic.append(svg('line', {x1:x(horizon),x2:x(horizon),y1:22,y2:height-10,class:'timeline-horizon'}));
    }
    let omitted = 0;
    const plottedGroups = [];
    let selectedMarker;
    const selector = el('select');
    selector.id = 'timeline-marker-select';
    const prompt = el('option', 'Choose a ' + unit + ' and lane');
    prompt.value = '';
    selector.append(prompt);
    const selectedRecords = el('p', 'Select a marker to inspect its recorded fields.', 'hint selected-records');
    selectedRecords.id = 'timeline-selected-records';
    selectedRecords.setAttribute('role', 'status');
    function selectMarker(index) {
      selectedMarker?.classList.remove('selected');
      if (index === '') {
        selectedMarker = undefined;
        selectedRecords.textContent = 'Select a marker to inspect its recorded fields.';
        return;
      }
      const chosen = plottedGroups[Number(index)];
      if (!chosen) return;
      selector.value = String(index);
      selectedMarker = chosen.marker;
      selectedMarker.classList.add('selected');
      selectedRecords.textContent = chosen.lane + ' · ' + unitUpper + ' ' + chosen.time + ': ' +
        chosen.group.map(point => (point.derived ? (point.mark === 'P' ? 'Planned release from record ' : 'Due from record ') : 'Record ') + point.sequence + ' — ' + point.label).join('; ');
    }
    selector.addEventListener('change', () => selectMarker(selector.value));
    for (const [index, lane] of lanes.entries()) {
      const y = 48 + index * 48;
      graphic.append(svg('text', {x:6,y:y+3,class:'timeline-label'}, lane.label));
      graphic.append(svg('line',{x1:start,x2:end,y1:y,y2:y,class:'timeline-lane'}));
      const groups = new Map();
      for (const point of lane.points) {
        if (!groups.has(point.time)) groups.set(point.time, []);
        groups.get(point.time).push(point);
      }
      let plotted = 0;
      for (const [time, group] of groups) {
        if (++plotted > 240) { omitted++; continue; }
        const text = group.length > 3 ? '×' + group.length : group.map(point => point.mark).join('/');
        const markWidth = Math.max(16, text.length * 7 + 6);
        const g = svg('g',{class:'timeline-marker' + (group.every(point => point.derived) ? ' derived' : ''),
          [model ? 'data-slot' : 'data-tick']:time});
        g.append(svg('title', {}, group.map(point => (point.derived ? (point.mark === 'P' ? 'Planned release from record ' : 'Due from record ') : 'Record ') + point.sequence + ': ' + point.label).join('\n')));
        g.append(svg('rect',{x:x(time)-markWidth/2,y:y-11,width:markWidth,height:22,rx:4}));
        g.append(svg('text',{x:x(time),y:y+4,'text-anchor':'middle'},text));
        const option = el('option', lane.label + ' · ' + unitUpper + ' ' + time + ' · ' + text);
        const choice = String(plottedGroups.length);
        option.value = choice;
        selector.append(option);
        plottedGroups.push({lane: lane.label, time, group, marker: g});
        g.addEventListener('click', () => selectMarker(choice));
        graphic.append(g);
      }
    }
    wrap.append(graphic);
    section.append(el('p', 'Scroll the timeline horizontally if needed, or use the marker selector below.', 'hint'), wrap);
    const selection = el('div', '', 'field timeline-selection');
    const selectLabel = el('label', 'Select a timeline marker');
    selectLabel.htmlFor = selector.id;
    selection.append(selectLabel, selector, selectedRecords);
    section.append(selection);
    if (horizon !== null) section.append(el('p', 'Completion marker: ' + unit + ' ' + horizon + '.', 'hint'));
    if (omitted || allLanes.length > lanes.length) section.append(el('p', 'Timeline display limited; ' + omitted + ' ' + unit + ' groups and ' + (allLanes.length - lanes.length) + ' lanes are omitted. Recorded events includes every returned record.', 'hint'));
    container.append(section);
  }

  globalThis.CourseObservations = Object.freeze({
    traceContext, formatEvent, captureHorizon, observations, deadlineJobs, comparisonObservations,
    renderPeriodic, renderDeadlines, renderComparison, renderAccumulators, renderLifecycle, renderScheduling, timingObservations, renderTiming, renderWrap, renderTimeline
  });
})();
