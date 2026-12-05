'use strict';

// Learner-facing controller only: the service worker owns all cache mutations
// and verification. No run, firmware build, draft, or progress data is touched.
(() => {
  const button = document.getElementById('offline-control');
  if (!button) return;
  const ns = 'http://www.w3.org/2000/svg';
  const symbol = document.createElement('span');
  symbol.className = 'offline-symbol';
  const cloud = document.createElementNS(ns, 'svg');
  cloud.setAttribute('viewBox', '0 -960 960 960');
  cloud.setAttribute('aria-hidden', 'true');
  cloud.setAttribute('focusable', 'false');
  cloud.classList.add('symbol', 'cloud-download-symbol');
  const path = document.createElementNS(ns, 'path');
  // Material Symbols Rounded cloud_download, pinned original path: see site/icons/README.md.
  path.setAttribute('d', 'M440-474v-242q-76 14-118 73.5T280-520h-20q-58 0-99 41t-41 99q0 58 41 99t99 41h480q42 0 71-29t29-71q0-42-29-71t-71-29h-60v-80q0-48-22-89.5T600-680v-93q74 35 117 103.5T760-520q69 8 114.5 59.5T920-340q0 75-52.5 127.5T740-160H260q-91 0-155.5-63T40-377q0-78 47-139t123-78q17-72 85-137t145-65q33 0 56.5 23.5T520-716v242l36-35q11-11 27.5-11t28.5 12q11 11 11 28t-11 28L508-348q-12 12-28 12t-28-12L348-452q-11-11-11.5-27.5T348-508q11-11 27.5-11.5T404-509l36 35Zm40-44Z');
  cloud.append(path);
  const badge = document.createElement('span');
  badge.className = 'offline-badge';
  badge.id = 'offline-badge';
  badge.setAttribute('aria-hidden', 'true');
  symbol.append(cloud, badge);
  const label = document.createElement('span');
  label.id = 'offline-summary';
  label.className = 'visually-hidden';
  button.replaceChildren(symbol, document.createTextNode('Offline'), label);

  const dialog = document.createElement('dialog');
  dialog.id = 'offline-dialog';
  dialog.setAttribute('aria-labelledby', 'offline-heading');
  // Constant local markup; release metadata and errors are inserted as text,
  // never interpolated into markup.
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="offline-heading">Offline</h2><button id="offline-close" type="button" autofocus>Close</button></div>
<p id="offline-status" role="status" aria-live="polite">Checking offline copy…</p>
<p id="offline-note" class="hint"></p>
<p id="offline-scope" class="hint"></p>
<div id="offline-download-feedback" hidden><progress id="offline-progress" aria-label="Offline download progress" max="1" value="0"></progress><p id="offline-progress-text" class="hint" role="status"></p></div>
<div class="offline-actions"><button id="offline-save" type="button" class="primary" hidden>Save offline copy</button><button id="offline-cancel" type="button" hidden>Cancel download</button><button id="offline-verify" type="button" hidden>Verify offline copy</button></div>
<p id="offline-error" class="result-note error" role="alert" hidden></p>
<details id="offline-details" class="secondary"><summary>Version and download details</summary>
<p id="offline-version"></p><p id="offline-size"></p>
<p>The offline copy includes all published lessons and their exercises, playground, runtime experiment, local C compiler and linker, actual FreeRTOS browser profiles, models, source/config and trace exports, and Pico 2 UF2 builder. Large source-compliance archives and optional external reference websites still need an internet connection; they are not required for learning. Internet is needed for the initial save, optional updates and repairs.</p>
<p>Browser storage overhead is additional. Your browser may clear downloaded files; verify or repair the copy if needed. Lesson drafts, progress and preferences are separate.</p>
<div class="offline-actions"><button id="offline-check" type="button">Check for updates</button><button id="offline-remove" type="button" hidden>Remove offline copy</button></div>
<div id="offline-remove-confirmation" hidden><p>Remove FreeRTOS Lab’s downloaded files from this browser? Your saved drafts, progress, preferences, and other labs will be kept.</p><div class="offline-actions"><button id="offline-confirm-remove" type="button">Remove downloaded files</button><button id="offline-keep" type="button">Keep offline copy</button></div></div></details>`;
  document.getElementById('runner-dialog')?.after(dialog);
  if (!dialog.isConnected) document.body.append(dialog);
  const $ = id => document.getElementById(id);
  const metaBase = document.querySelector('meta[name="lab-base"]')?.content;
  const running = document.querySelector('meta[name="lab-release"]')?.content;
  const HASH = /^[0-9a-f]{64}$/;
  const MAX_METADATA = 2 * 1024 * 1024;
  let base;
  try {
    if (metaBase && running && HASH.test(running)) {
      const candidate = new URL(metaBase, location.href);
      if (candidate.origin === location.origin && !candidate.search && !candidate.hash && candidate.pathname.endsWith('/')) base = candidate;
    }
  } catch { /* No trustworthy course scope. */ }
  const supported = Boolean(base && isSecureContext && 'serviceWorker' in navigator && 'caches' in self && self.crypto?.subtle);
  let registration = null;
  let connecting = null;
  let latest = null;
  let snapshot = null;
  let progress = null;
  let pending = null;
  let checking = false;
  let queuedLatest = false;
  let cancelling = false;
  let checkNumber = 0;
  let connectionError = '';
  let operationError = '';
  let latestError = '';
  let pollTimer = null;
  // The page may be running an older immutable graph after a release update.
  // Never automatically reload, change its draft, or claim that another saved
  // release makes the current document executable offline.
  const short = id => HASH.test(id || '') ? id.slice(0, 12) : '—';
  const size = bytes => Number.isSafeInteger(bytes) && bytes >= 0 ? `${(bytes / 1048576).toFixed(bytes >= 10 * 1048576 ? 0 : 1)} MiB` : 'unknown size';
  const announce = new BroadcastChannelFallback();
  function BroadcastChannelFallback() {
    this.post = () => {};
    if (!base || !('BroadcastChannel' in self)) return;
    try {
      const channel = new BroadcastChannel('freertos-lab:offline:ui:v1:' + base.pathname);
      this.post = () => channel.postMessage({type:'changed'});
      channel.onmessage = event => {
        if (event.data?.type === 'changed' && !pending && !checking) refresh(false);
      };
    } catch { /* Status can still be rechecked manually. */ }
  }
  const stateSymbols = {idle:'−',ready:'✓',busy:'↓',update:'↑',error:'!',checking:'…'};
  function header(state, description) {
    badge.dataset.state = state;
    badge.textContent = stateSymbols[state];
    label.textContent = ' — ' + description;
    button.title = 'Offline: ' + description;
  }
  function showError() {
    const message = connectionError || operationError || (typeof snapshot?.error === 'string' ? snapshot.error : '');
    $('offline-error').textContent = message;
    $('offline-error').hidden = !message;
  }
  // If the root metadata cannot be checked, do not replace a newer saved
  // release with the older page's immutable release accidentally.
  function targetRelease() {
    // Never consent to an unknown-size download, even for an older running
    // page or partial release. Recheck online metadata before saving/repair.
    return latest?.id || null;
  }
  function render() {
    const priorFocus = document.activeElement;
    const busy = Boolean(pending === 'save' || snapshot?.busy);
    const locked = Boolean(pending || snapshot?.busy || checking);
    const active = snapshot?.active || null;
    const ready = Boolean(snapshot?.activeReady && active);
    const currentReady = ready && active === running;
    const target = targetRelease();
    const update = Boolean(latest?.id && active && latest.id !== active);
    let text, note = '', state;
    if (!supported) {
      text = base ? 'Offline storage is unavailable in this browser.' : 'Offline saving is unavailable in this development copy.';
      note = 'Use the published course in a supported secure browser to save an offline copy.';
      state = 'error';
    } else if (connectionError) {
      text = 'Could not check offline storage.';
      note = 'Retry the check when the browser can access its service worker.';
      state = 'error';
    } else if (checking) {
      text = 'Checking offline copy…'; state = 'checking';
    } else if (busy) {
      text = 'Downloading and verifying the offline copy…';
      note = ready ? 'Your previous verified copy remains saved until this download is complete.' : 'A partial download is not ready to use offline.';
      state = 'busy';
    } else if (ready) {
      text = currentReady ? 'Downloaded and ready to use offline.' : 'Another course release is downloaded and ready offline.';
      note = currentReady ? 'You can open any included lesson, even one you have never visited, and build, run or export its programs without an internet connection.' : 'This page is a different release. New offline navigations use the active saved release; this older tab may still use its retained verified files.';
      state = update || !currentReady ? 'update' : 'ready';
      if (update) note += ' A newer online release is available. Saving it is optional.';
      if (!currentReady && active) note += ' Finish any experiment and save or download your C draft before reloading; when offline, a new navigation uses the saved release.';
    } else if (active || snapshot?.error) {
      text = 'Offline copy needs repair.';
      note = 'The saved files could not be verified. They are not ready offline; repair the copy while connected.';
      state = 'error';
    } else if (snapshot?.partial) {
      text = 'Offline download incomplete.';
      note = 'Resume to verify and download the remaining files. This copy is not yet available offline.';
      state = 'idle';
    } else {
      text = 'Not saved offline.';
      note = 'Save once while connected to access the whole published course and local builds without internet.';
      state = 'idle';
    }
    if (supported && !checking && !busy && latestError && !latest) note += ' The latest online release and its download size could not be checked. Check again when connected before saving or repairing.';
    if (!busy && snapshot?.partial && latest && snapshot.partial !== latest.id && snapshot.partial !== active) note += ' Saving the latest release replaces the older incomplete download.';
    $('offline-status').textContent = text;
    $('offline-note').textContent = note.trim();
    $('offline-scope').textContent = supported ? `Includes the published course and local C/UF2 builds${latest ? ' (about ' + size(latest.bytes) + ')' : ''}. Large compliance archives and optional external links still need internet; neither is required for learning.` : '';
    $('offline-scope').hidden = !supported;
    header(state, text.replace(/\.$/, ''));

    const counts = progress || snapshot?.progress;
    const track = $('offline-progress');
    $('offline-download-feedback').hidden = !counts || (!busy && (!snapshot?.partial || (ready && snapshot.partial === active)));
    if (counts) {
      const total = Math.max(1, Number(counts.totalBytes) || 1);
      const done = Math.max(0, Math.min(total, Number(counts.doneBytes) || 0));
      track.max = total;
      track.value = done;
      const fileText = Number.isSafeInteger(counts.totalFiles) && Number.isSafeInteger(counts.doneFiles) ? ` · ${counts.doneFiles}/${counts.totalFiles} files` : '';
      $('offline-progress-text').textContent = `${size(done)} of ${size(total)} verified${fileText}`;
    }
    // Saving is consented to for an explicitly identified release only. A
    // saved older release is retained by the worker during an update.
    const save = $('offline-save');
    const canSave = supported && Boolean(registration?.active && target && HASH.test(target)) && !busy && (!ready || active !== target);
    save.hidden = !canSave;
    save.disabled = locked || !navigator.onLine;
    if (!ready && active) save.textContent = 'Repair offline copy';
    else if (snapshot?.partial === target) save.textContent = 'Resume download';
    else if (ready && active !== target) save.textContent = 'Update offline copy';
    else save.textContent = 'Save offline copy';
    $('offline-cancel').hidden = !supported || !busy;
    $('offline-cancel').disabled = cancelling;
    $('offline-verify').hidden = !supported || !active || busy;
    $('offline-verify').disabled = locked;
    $('offline-check').disabled = !supported || locked;
    $('offline-remove').hidden = !supported || !(active || snapshot?.partial || snapshot?.error || snapshot?.hasStoredData);
    $('offline-remove').disabled = locked;
    $('offline-confirm-remove').disabled = locked;
    if (!$('offline-remove').hidden && locked) $('offline-remove-confirmation').hidden = true;
    $('offline-version').textContent = `This page: ${short(running)} · saved: ${short(active)} · latest checked: ${short(latest?.id)}`;
    const savedSize = Number.isSafeInteger(snapshot?.savedCopies) && snapshot.savedCopies > 0 ? ` ${snapshot.savedCopies} saved release${snapshot.savedCopies === 1 ? '' : 's'} (${size(snapshot.savedBytes)}).` : '';
    $('offline-size').textContent = (latest ? `Offline course download: about ${size(latest.bytes)}.` : 'Download size is unavailable until the published release is checked.') + savedSize;
    $('offline-remove').textContent = snapshot?.savedCopies > 1 ? 'Remove offline copies' : 'Remove offline copy';
    // Controls may disappear at completion/cancellation. Retain ordinary
    // keyboard focus, but move it from an unavailable action to another
    // usable action only while this modal is open (not another page control).
    if (dialog.open && priorFocus && dialog.contains(priorFocus) && (priorFocus.disabled || priorFocus.closest('[hidden]')) && (document.activeElement === priorFocus || document.activeElement === document.body)) {
      const candidates = busy ? ['offline-cancel','offline-close'] : ['offline-verify','offline-save','offline-close'];
      const next = candidates.map($).find(control => control && !control.disabled && !control.closest('[hidden]'));
      next?.focus();
    }
    showError();
    if (busy && !checking && !pending && !pollTimer) {
      pollTimer = setTimeout(() => { pollTimer = null; refresh(false); }, 1200);
    } else if (!busy && pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }

  async function connect() {
    if (!supported) throw new Error('Offline storage is not supported here.');
    if (registration?.active) return registration.active;
    if (!connecting) connecting = (async () => {
      const existing = await navigator.serviceWorker.getRegistration(base.href);
      const own = existing?.scope === base.href ? existing : await navigator.serviceWorker.register(new URL('offline-worker.js', base), {scope:base.pathname});
      // Do not use navigator.serviceWorker.ready from a different lab scope.
      if (own.scope !== base.href) throw new Error('Offline worker scope is not this course.');
      registration = own;
      const stop = Date.now() + 12000;
      while (!own.active && Date.now() < stop) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (!own.active) throw new Error('Offline worker did not become ready. Retry the check.');
      return own.active;
    })().finally(() => { connecting = null; });
    return connecting;
  }
  async function request(action, id, expectedBytes, expectedManifestSha256) {
    const worker = await connect();
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      let timer;
      let done = false;
      function finish(error, value) {
        if (done) return;
        done = true; clearTimeout(timer); channel.port1.close();
        error ? reject(error) : resolve(value);
      }
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(new Error('The offline worker stopped responding. Check status again before retrying.')), 75000); };
      channel.port1.onmessage = ({data}) => {
        if (data?.schema !== 1) return;
        if (data.type === 'progress' && action === 'save') {
          // Progress does not establish offline readiness.
          if (data.id === id) { progress = data; render(); }
          arm(); return;
        }
        if (data.type === 'result' && data.action === action) finish(null, data);
      };
      channel.port1.onmessageerror = () => finish(new Error('Could not read offline worker response.'));
      arm();
      try { worker.postMessage({schema:1, action, ...(id ? {id} : {}), ...(action === 'save' ? {expectedBytes, expectedManifestSha256} : {})}, [channel.port2]); }
      catch (error) { finish(error); }
    });
  }
  async function readLatest() {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 10000);
    try {
      const response = await fetch(new URL('release.json', base), {cache:'no-store', redirect:'error', signal:abort.signal});
      if (!response.ok || !response.body) throw new Error('The release metadata is unavailable.');
      const reader = response.body.getReader();
      let received = 0;
      const chunks = [];
      try {
        for (;;) {
          const {value, done} = await reader.read();
          if (done) break;
          received += value.length;
          if (received > MAX_METADATA) throw new Error('Release metadata exceeded its limit.');
          chunks.push(value);
        }
      } catch (error) { await reader.cancel().catch(() => {}); throw error; }
      const bytes = new Uint8Array(received);
      let cursor = 0;
      for (const chunk of chunks) { bytes.set(chunk, cursor); cursor += chunk.length; }
      const metadata = JSON.parse(new TextDecoder().decode(bytes));
      if (metadata?.schema !== 1 || !HASH.test(metadata.id || '') || !Array.isArray(metadata.files) || metadata.files.length === 0 || !Number.isSafeInteger(metadata.bytes) || metadata.bytes < 1 || metadata.bytes > 128 * 1048576 || metadata.files.some(file => !Number.isSafeInteger(file.bytes) || file.bytes < 0) || metadata.files.reduce((sum,file)=>sum+file.bytes,0) !== metadata.bytes) throw new Error('Invalid release metadata.');
      // The canonical pointer can list retained releases; immutable release
      // metadata has an empty retained list and the builder's exact JSON format.
      // Bind consent to these exact bytes (and size), not merely the release ID.
      if (!Array.isArray(metadata.retainedReleases)) throw new Error('Invalid release metadata.');
      const immutable = new TextEncoder().encode(JSON.stringify({...metadata,retainedReleases:[]},null,2)+'\n');
      const digest = await crypto.subtle.digest('SHA-256', immutable);
      const manifestSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
      return {id:metadata.id, bytes:metadata.bytes, manifestSha256};
    } finally { clearTimeout(timeout); }
  }
  function setSnapshot(value) {
    if (!value || typeof value !== 'object') throw new Error('Offline status is unavailable.');
    snapshot = value;
    progress = value.progress || null;
  }
  function drainLatestCheck() {
    if (!queuedLatest || pending || checking || !navigator.onLine) return;
    queuedLatest = false;
    // Coalesce online/visible/dialog requests arriving while an earlier
    // offline metadata/status check is still settling.
    queueMicrotask(() => refresh(true));
  }
  async function refresh(checkLatest = true) {
    if (!supported) return;
    if (pending || checking) {
      if (checkLatest) queuedLatest = true;
      return;
    }
    if (checkLatest) queuedLatest = false;
    const generation = ++checkNumber;
    checking = true;
    connectionError = '';
    render();
    const online = checkLatest ? readLatest().then(value => { latest = value; latestError = ''; }).catch(error => { latest = null; latestError = error.message; }) : Promise.resolve();
    try {
      const result = await request('status');
      if (!result.ok) throw new Error(result.error || 'Could not check offline storage.');
      if (generation === checkNumber) setSnapshot(result.status);
    } catch (error) { if (generation === checkNumber) { snapshot = null; progress = null; connectionError = String(error.message || error); } }
    await online;
    if (generation === checkNumber) { checking = false; render(); drainLatestCheck(); }
  }
  async function mutate(action, id, expectedBytes, expectedManifestSha256) {
    if (!supported || pending || checking) return;
    pending = action;
    operationError = '';
    if (action === 'save') progress = null;
    $('offline-remove-confirmation').hidden = true;
    render();
    try {
      // Persistent storage is a best-effort permission request, not a
      // promise. It is made only following explicit download consent.
      if (action === 'save' && navigator.storage?.persist) navigator.storage.persist().catch(() => {});
      const result = await request(action, id, expectedBytes, expectedManifestSha256);
      if (result.status) setSnapshot(result.status);
      if (!result.ok) operationError = result.error || 'Offline operation failed.';
      else if (result.status) connectionError = '';
    } catch (error) { operationError = String(error.message || error); }
    finally { pending = null; render(); announce.post(); drainLatestCheck(); }
    // Query actual persisted state again if a worker failed to reply.
    if (operationError) refresh(false);
  }
  async function cancel() {
    if (cancelling || (!snapshot?.busy && pending !== 'save')) return;
    cancelling = true; render();
    try {
      const result = await request('cancel');
      if (result.status) setSnapshot(result.status);
      if (!result.ok) operationError = result.error || 'Could not cancel the download.';
    } catch (error) { operationError = String(error.message || error); }
    finally { cancelling = false; render(); announce.post(); }
  }

  button.disabled = false;
  button.addEventListener('click', () => { dialog.showModal(); refresh(true); });
  $('offline-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    const focused = document.activeElement;
    if (!dialog.open && (!focused || focused === document.body || dialog.contains(focused))) button.focus();
  });
  $('offline-save').addEventListener('click', () => { const target = targetRelease(); if (target && latest?.id === target && Number.isSafeInteger(latest.bytes)) mutate('save', target, latest.bytes, latest.manifestSha256); });
  $('offline-cancel').addEventListener('click', cancel);
  $('offline-check').addEventListener('click', () => { operationError = ''; refresh(true); });
  $('offline-verify').addEventListener('click', () => { operationError = ''; refresh(false); });
  $('offline-remove').addEventListener('click', () => { $('offline-remove-confirmation').hidden = false; $('offline-confirm-remove').focus(); });
  $('offline-keep').addEventListener('click', () => { $('offline-remove-confirmation').hidden = true; $('offline-remove').focus(); });
  $('offline-confirm-remove').addEventListener('click', () => mutate('remove'));
  addEventListener('online', () => refresh(true));
  addEventListener('offline', render);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  render();
  // Startup registers only the small worker and checks small release metadata.
  // No complete course, kernel, compiler or firmware assets are fetched here.
  if (supported) refresh(true);
})();
