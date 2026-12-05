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
  const MODEL_KINDS = new Set([50, 51, 52, 53, 54, 55, 90, 99, 100]);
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
      case 30: return ['Job release checkpoint', time + a, 'Job ' + id + ' · due tick ' + b];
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
      case 63: return ['Worker checkpoint', time + a, tagName(item, id) + ' · phase ' + b];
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
      if (kind === 1 || (!model && [41,42].includes(kind) && ['lifecycle','accumulators'].includes(schema))) {
        const mark = kind === 1 ? 'K' : kind === 42 ? '+' : '−';
        const what = kind === 1 ? 'Kernel switch-in' : kind === 42 ? 'Kernel create hook' : 'Kernel delete hook';
        point('kernel:' + (life?.id || hex(id)), lifeLane(life, id, 'Kernel: '), a, mark,
          what + ', ' + lifeLabel(life, id) + ', priority ' + b, seq);
      } else if (kind === 20) point('sensor', 'Sensor app checkpoints', a, 'R', 'Sensor reading ' + id + ': ' + b, seq);
      else if (kind === 21) point('status', 'Status app checkpoints', a, 'U', 'Status update ' + id + ': ' + b, seq);
      else if (kind === 30) {
        point('sensor', 'Sensor app checkpoints', a, 'R', 'Job ' + id + ' release', seq);
        point('sensor', 'Sensor app checkpoints', b, 'D', 'Job ' + id + ' due tick (from release record)', seq, true);
      } else if (kind === 31) point('sensor', 'Sensor app checkpoints', a, 'S', 'Job ' + id + ' start', seq);
      else if (kind === 32) point('sensor', 'Sensor app checkpoints', a, 'C', 'Job ' + id + ' completion', seq);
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
        point('worker:' + id, 'Worker checkpoints: ' + tagName(item,id), a, 'W', 'Phase ' + b, seq);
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
    section.append(el('h3', schema === 'comparison' ? 'Activity timeline' : 'Task timeline'));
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
      lifecycle: 'Q sampled state · A application action request · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete'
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
        chosen.group.map(point => (point.derived ? 'Due from record ' : 'Record ') + point.sequence + ' — ' + point.label).join('; ');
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
        g.append(svg('title', {}, group.map(point => (point.derived ? 'Due from record ' : 'Record ') + point.sequence + ': ' + point.label).join('\n')));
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
    renderPeriodic, renderDeadlines, renderComparison, renderAccumulators, renderLifecycle, renderTimeline
  });
})();
