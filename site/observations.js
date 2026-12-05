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

  function roleMap(rows) {
    const map = new Map();
    for (const [kind, address, role] of rows) {
      if (kind !== 40 || ![1, 2].includes(role)) continue;
      const name = role === 1 ? 'Sensor' : 'Status';
      if (!map.has(address)) map.set(address, name);
      else if (map.get(address) !== name) map.set(address, null);
    }
    return map;
  }

  function formatEvent(row, roles = new Map()) {
    const [kind, id, a, b] = row;
    const task = roles.get(id);
    switch (kind) {
      case 1: return ['Kernel switch-in hook', 'Tick ' + a,
        (task ? task + ' (application mapping) · ' : '') + 'TCB ' + hex(id) + ' · effective priority ' + b];
      case 2: return ['Application receive', 'Not logged', 'Tag ' + id + ' · count ' + a + ' · value ' + b];
      case 3: return ['Application send attempt', 'Not logged', 'Tag ' + id + ' · count ' + a + ' · value ' + b];
      case 10: return ['Application checkpoint', 'Tick ' + b, 'Checkpoint ' + a + ' · tag ' + id];
      case 11: return ['Application timer-hook checkpoint', 'Tick ' + a, 'mcause ' + hex(b) + ' · tag ' + id];
      case 12: return ['Application ISR notification', 'Not logged', 'Higher-priority task woken flag ' + a + ' · tag ' + id + ' · reserved ' + b];
      case 20: return ['Sensor-reading checkpoint', 'Tick ' + a, 'Ordinal ' + id + ' · value ' + b];
      case 21: return ['Status checkpoint', 'Tick ' + a, 'Ordinal ' + id + ' · value ' + b];
      case 30: return ['Job release checkpoint', 'Tick ' + a, 'Job ' + id + ' · due tick ' + b];
      case 31: return ['Job start checkpoint', 'Tick ' + a, 'Job ' + id];
      case 32: return ['Job completion checkpoint', 'Tick ' + a, 'Job ' + id];
      case 40: return ['Application task-handle mapping', 'Not logged', 'TCB ' + hex(id) + ' → ' + (a === 1 ? 'Sensor' : a === 2 ? 'Status' : 'Role ' + a)];
      case 99: return ['Application assertion or trap marker', 'Not logged', 'Code/line ' + a + ' · tag ' + id + ' · extra ' + b];
      case 100: return ['Application completion marker', 'Tick ' + b, 'Value A ' + id + ' · value B ' + a];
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

  function timelinePoints(rows, roles) {
    const lanes = new Map([
      ['sensor', {label: 'Sensor app checkpoints', points: []}],
      ['status', {label: 'Status app checkpoints', points: []}],
      ['kernel-sensor', {label: 'Kernel: sensor switch-in', points: []}],
      ['kernel-status', {label: 'Kernel: status switch-in', points: []}],
      ['kernel-other', {label: 'Kernel: other switch-in', points: []}]
    ]);
    function point(lane, time, mark, label, sequence, derived = false) {
      if (!tick(time)) return;
      lanes.get(lane).points.push({time, mark, label, sequence, derived});
    }
    rows.forEach(([kind, id, a, b], index) => {
      const seq = index + 1;
      if (kind === 1) {
        const role = roles.get(id);
        point(role === 'Sensor' ? 'kernel-sensor' : role === 'Status' ? 'kernel-status' : 'kernel-other',
          a, 'K', 'Kernel switch-in, ' + hex(id) + ', priority ' + b, seq);
      } else if (kind === 20) point('sensor', a, 'R', 'Sensor reading ' + id + ': ' + b, seq);
      else if (kind === 21) point('status', a, 'U', 'Status update ' + id + ': ' + b, seq);
      else if (kind === 30) {
        point('sensor', a, 'R', 'Job ' + id + ' release', seq);
        point('sensor', b, 'D', 'Job ' + id + ' due tick (from release record)', seq, true);
      } else if (kind === 31) point('sensor', a, 'S', 'Job ' + id + ' start', seq);
      else if (kind === 32) point('sensor', a, 'C', 'Job ' + id + ' completion', seq);
    });
    return [...lanes.values()].filter(lane => lane.points.length);
  }

  function svg(tag, attrs = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderTimeline(container, rows, data, schema, roles, skipped) {
    const lanes = timelinePoints(rows, roles);
    if (!lanes.length) return;
    const horizon = captureHorizon(rows, data, skipped);
    const maximum = Math.max(1, horizon ?? 0, ...lanes.flatMap(lane => lane.points.map(point => point.time)));
    const width = 780, start = 190, end = 750, height = 42 + lanes.length * 48;
    const x = time => start + (end - start) * time / maximum;
    const section = el('section', '', 'observation-section');
    section.id = 'event-timeline';
    section.append(el('h3', 'Task timeline'));
    section.append(el('p',
      'Markers show observed checkpoints and switch-in hooks at emulated ticks, not running or blocked durations. Sensor/status kernel lane names use the application’s recorded task-handle mapping. Same-tick order is in Recorded events.',
      'hint'));
    const legend = schema === 'deadlines'
      ? 'R release · S start · C completion · D due tick from release data (not an observed event) · U status update · K kernel switch-in'
      : 'R sensor reading · U status update · K kernel switch-in';
    section.append(el('p', legend, 'timeline-legend'));
    const wrap = el('div', '', 'timeline-scroll');
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Scrollable task timeline');
    const graphic = svg('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img',
      'aria-label': 'Task timeline from actual recorded events. Equivalent event values and order are in Recorded events below.',
      class: 'timeline-graphic'});
    graphic.append(svg('title', {}, 'Task event checkpoints by emulated tick'));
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
    const prompt = el('option', 'Choose a tick and lane');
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
      selectedRecords.textContent = chosen.lane + ' · Tick ' + chosen.time + ': ' +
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
          'data-tick':time});
        g.append(svg('title', {}, group.map(point => (point.derived ? 'Due from record ' : 'Record ') + point.sequence + ': ' + point.label).join('\n')));
        g.append(svg('rect',{x:x(time)-markWidth/2,y:y-11,width:markWidth,height:22,rx:4}));
        g.append(svg('text',{x:x(time),y:y+4,'text-anchor':'middle'},text));
        const option = el('option', lane.label + ' · Tick ' + time + ' · ' + text);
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
    if (horizon !== null) section.append(el('p', 'Completion marker: tick ' + horizon + '.', 'hint'));
    if (omitted) section.append(el('p', 'Timeline display limited; ' + omitted + ' tick groups are omitted. Recorded events includes every returned record.', 'hint'));
    container.append(section);
  }

  globalThis.CourseObservations = Object.freeze({
    roleMap, formatEvent, captureHorizon, observations, deadlineJobs,
    renderPeriodic, renderDeadlines, renderTimeline
  });
})();
