// FreeRTOS Lab: opt-in, byte-verified offline release storage.
// Keep this service worker at the canonical course root. Executable assets
// live at immutable releases/<id>/... paths and never alias another release.
'use strict';

const SCHEMA = 1;
const BASE = new URL(self.registration.scope);
// Cache Storage is shared by the entire origin, not restricted to the
// registration scope. A normalized, encoded scope pathname prevents a
// second installation under a sibling project path from sharing or
// deleting this installation's verified data.
const PREFIX = 'freertos-lab:offline:v1:' + encodeURIComponent(BASE.pathname) + ':';
const META = PREFIX + 'meta';
const RELEASE_PREFIX = PREFIX + 'release:';
const STATE = new URL('__freertos_offline__/state.json', BASE).href;
const HEX = /^[a-f0-9]{64}$/;
const MAX_FILES = 3000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_STATE_BYTES = 65536;
const MAX_SAVED = 32; // no silent eviction of previous complete releases

let job = null;
let mutation = 0;
let lastStatus = emptyStatus();
let checking = null;

function emptyState() {
    return {schema:SCHEMA, active:null, partial:null, entries:[]};
}
function emptyStatus() {
    return {active:null, ready:false, activeReady:false, activeBytes:0,
        totalFiles:0, partial:null, busy:false, progress:null, savedCopies:0,
        savedBytes:0, hasStoredData:false};
}
function isID(value) { return typeof value === 'string' && HEX.test(value); }
function releaseCache(id) { return RELEASE_PREFIX + id; }
function ownCache(name) { return name === META || name.startsWith(RELEASE_PREFIX) && isID(name.slice(RELEASE_PREFIX.length)); }
function releaseURL(id, path) { return new URL('releases/' + id + '/' + path, BASE).href; }
function plainPath(path) {
    return typeof path === 'string' && path.length > 0 && path.length <= 300 &&
        /^[A-Za-z0-9_.\/-]+$/.test(path) &&
        path.split('/').every(part => part && part !== '.' && part !== '..') &&
        !path.startsWith('releases/') && !path.startsWith('online-sources/') && !path.startsWith('__freertos_offline__/') &&
        path !== 'release.json' && path !== 'offline-worker.js';
}
function fail(message) { throw new Error(message); }
function message(error) {
    return error?.name === 'AbortError' ? 'Download canceled' :
        String(error?.message || error).slice(0, 400);
}
function checkCanceled(signal) {
    if (signal?.aborted) throw new DOMException('Download canceled', 'AbortError');
}
async function sha(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, n => n.toString(16).padStart(2,'0')).join('');
}

// Count *decoded* response bytes, not Content-Length (transport compression
// can differ). Bound before allocating; cancel the stream if size is invalid.
async function readBytes(response, max, signal) {
    if (!response || response.status !== 200 || response.redirected) fail('Missing or invalid response');
    if (!response.body) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        checkCanceled(signal);
        if (bytes.byteLength > max) fail('Response exceeds release size limit');
        return bytes;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            checkCanceled(signal);
            const {value,done} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > max) fail('Response exceeds release size limit');
            chunks.push(value);
        }
        checkCanceled(signal);
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk,offset);
        offset += chunk.byteLength;
    }
    return bytes;
}
function parseJSON(bytes, label) {
    try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)); }
    catch { fail('Invalid ' + label); }
}
function jsonResponse(value) {
    return new Response(JSON.stringify(value), {headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
}
function mime(path) {
    const ext = path.split('.').pop().toLowerCase();
    return ({
        html:'text/html; charset=utf-8',
        js:'text/javascript; charset=utf-8',
        mjs:'text/javascript; charset=utf-8',
        css:'text/css; charset=utf-8',
        json:'application/json; charset=utf-8',
        wasm:'application/wasm',
        svg:'image/svg+xml',
        woff:'font/woff',
        woff2:'font/woff2',
        ttf:'font/ttf',
        png:'image/png',
        jpg:'image/jpeg',
        jpeg:'image/jpeg',
        ico:'image/x-icon',
        webp:'image/webp',
        txt:'text/plain; charset=utf-8',
        md:'text/plain; charset=utf-8',
        c:'text/plain; charset=utf-8',
        h:'text/plain; charset=utf-8',
        patch:'text/plain; charset=utf-8',
        sh:'text/plain; charset=utf-8',
        map:'application/json; charset=utf-8'
    })[ext] || (path.startsWith('sources/') ? 'text/plain; charset=utf-8' : 'application/octet-stream');
}
function byteResponse(bytes, path) {
    // Don't propagate a cached immutable body's response URL to the canonical
    // document. Don't retain encoded transport headers after decompression.
    return new Response(bytes, {headers:{'Content-Type':mime(path),'Cache-Control':'no-store'}});
}

function validateState(state) {
    if (!state || state.schema !== SCHEMA || !Array.isArray(state.entries) ||
        state.entries.length > MAX_SAVED ||
        !(state.active === null || isID(state.active)) ||
        !(state.partial === null || isID(state.partial)))
        fail('Saved release metadata is invalid; remove the offline copy and save again');
    const seen = new Set();
    for (const rec of state.entries) {
        if (!rec || !isID(rec.id) || !isID(rec.manifestHash) ||
            typeof rec.complete !== 'boolean' || seen.has(rec.id))
            fail('Saved release metadata is invalid; remove the offline copy and save again');
        seen.add(rec.id);
    }
    if (state.active && !state.entries.some(rec => rec.id === state.active && rec.complete) ||
        state.partial && !seen.has(state.partial)) fail('Saved release metadata is incomplete');
    return state;
}
async function readState() {
    const response = await caches.match(STATE, {cacheName:META});
    if (!response) return emptyState();
    return validateState(parseJSON(await readBytes(response,MAX_STATE_BYTES),'saved release metadata'));
}
async function writeState(state) {
    validateState(state);
    const cache = await caches.open(META);
    await cache.put(STATE,jsonResponse(state));
}
function validateManifest(value, id) {
    if (!value || value.schema !== SCHEMA || !isID(value.id) || value.id !== id ||
        typeof value.commit !== 'string' || !/^[a-f0-9]{40}$/.test(value.commit) ||
        !Array.isArray(value.files) || !value.files.length || value.files.length > MAX_FILES ||
        !Number.isSafeInteger(value.bytes) || value.bytes <= 0 || value.bytes > MAX_TOTAL_BYTES ||
        !Array.isArray(value.retainedReleases) || value.retainedReleases.length !== 0)
        fail('Immutable release manifest is invalid');
    let total = 0;
    const files = new Map();
    for (const entry of value.files) {
        if (!entry || !plainPath(entry.path) || !Number.isSafeInteger(entry.bytes) ||
            entry.bytes < 0 || entry.bytes > MAX_FILE_BYTES || !isID(entry.sha256) ||
            files.has(entry.path)) fail('Immutable release file record is invalid');
        files.set(entry.path, entry);
        total += entry.bytes;
        if (total > MAX_TOTAL_BYTES) fail('Immutable release exceeds storage limit');
    }
    if (total !== value.bytes) fail('Immutable release byte count is inconsistent');
    for (const path of ['index.html','playground/index.html','experiment/index.html',
        'course-inventory.json','offline.js','workbench.js','worker.js','pico2-worker.js',
        'assets/manifest.json','assets/sources.json','assets/pico2-kit.json']) {
        if (!files.has(path)) fail('Immutable release is missing required file: '+path);
    }
    return {...value,index:files};
}
async function cachedManifest(rec, signal) {
    checkCanceled(signal);
    const response = await caches.match(releaseURL(rec.id,'release.json'), {cacheName:releaseCache(rec.id)});
    if (!response) fail('Saved release manifest is missing');
    const bytes = await readBytes(response,MAX_MANIFEST_BYTES,signal);
    const hash = await sha(bytes);
    checkCanceled(signal);
    if (hash !== rec.manifestHash) fail('Saved release manifest is corrupt');
    return {bytes,manifest:validateManifest(parseJSON(bytes,'immutable release manifest'),rec.id)};
}
async function fetchManifest(id, signal) {
    const response = await fetch(releaseURL(id,'release.json'), {cache:'no-store',redirect:'error',signal});
    const bytes = await readBytes(response,MAX_MANIFEST_BYTES,signal);
    return {bytes,manifest:validateManifest(parseJSON(bytes,'immutable release manifest'),id),hash:await sha(bytes)};
}
async function exactBytes(response, entry, signal) {
    if (!response) return null;
    try {
        const bytes = await readBytes(response,entry.bytes,signal);
        checkCanceled(signal);
        if (bytes.byteLength !== entry.bytes || await sha(bytes) !== entry.sha256) return null;
        checkCanceled(signal);
        return bytes;
    } catch (error) {
        checkCanceled(signal);
        return null;
    }
}
async function cachedFile(id, entry, signal) {
    const response = await caches.match(releaseURL(id,entry.path), {cacheName:releaseCache(id)});
    return exactBytes(response,entry,signal);
}
function progressFor(manifest, doneFiles=0, doneBytes=0) {
    return {id:manifest.id,doneBytes,totalBytes:manifest.bytes,doneFiles,totalFiles:manifest.files.length};
}
async function verifyFiles(rec, knownManifest = null, signal) {
    checkCanceled(signal);
    const manifest = knownManifest || (await cachedManifest(rec,signal)).manifest;
    let count = 0, bytes = 0;
    for (const entry of manifest.files) {
        checkCanceled(signal);
        if (await cachedFile(rec.id, entry, signal) !== null) {
            count++;
            bytes += entry.bytes;
        }
        checkCanceled(signal);
    }
    return {progress:progressFor(manifest,count,bytes), ready:count === manifest.files.length && bytes === manifest.bytes};
}

// A percentage or an old "complete" bit is never accepted as readiness.
// Re-read and hash all active entries for each explicit status inspection.
async function inspect(state = null, signal) {
    const snapshot = emptyStatus();
    try {
        checkCanceled(signal);
        const stored = (await caches.keys()).filter(ownCache);
        snapshot.hasStoredData = stored.length > 0;
        checkCanceled(signal);
        state = state || await readState();
        if (stored.some(name => name !== META && !state.entries.some(rec => releaseCache(rec.id) === name)))
            snapshot.error = 'Unreferenced offline data remains. Remove saved copies or save a release again.';
        snapshot.active = state.active;
        snapshot.partial = state.partial;
        snapshot.savedCopies = state.entries.filter(rec => rec.complete).length;
        if (state.active) {
            const rec = state.entries.find(rec => rec.id === state.active);
            try {
                const verified = await verifyFiles(rec,null,signal);
                snapshot.activeBytes = verified.progress.totalBytes;
                snapshot.totalFiles = verified.progress.totalFiles;
                snapshot.ready = snapshot.activeReady = verified.ready;
                if (!verified.ready) {
                    snapshot.error = 'Saved copy is incomplete or corrupt. Repair the offline copy while online.';
                    snapshot.progress = verified.progress;
                    snapshot.partial = state.partial || state.active;
                }
            } catch(error) {
                checkCanceled(signal);
                snapshot.error = message(error);
                snapshot.partial = state.partial || state.active;
            }
        }
        if (state.partial && state.partial !== state.active) {
            try {
                snapshot.progress = (await verifyFiles(state.entries.find(rec => rec.id === state.partial),null,signal)).progress;
            } catch(error) {
                checkCanceled(signal);
                snapshot.error = snapshot.error || message(error);
            }
        } else if (state.partial && !snapshot.progress) {
            try {
                snapshot.progress = (await verifyFiles(state.entries.find(rec => rec.id === state.partial),null,signal)).progress;
            } catch(error) {
                checkCanceled(signal);
                snapshot.error = snapshot.error || message(error);
            }
        }
        for (const rec of state.entries.filter(rec => rec.complete)) {
            checkCanceled(signal);
            try { snapshot.savedBytes += (await cachedManifest(rec,signal)).manifest.bytes; }
            catch { checkCanceled(signal); /* corrupted manifest already fails readiness where active */ }
        }
    } catch(error) {
        checkCanceled(signal);
        snapshot.error = message(error);
    }
    return snapshot;
}
function busyStatus() {
    return {...lastStatus,busy:!!job,...(job?.kind === 'save' ?
        {partial:job.id,progress:job.progress,hasStoredData:lastStatus.hasStoredData || !!job.progress} : {})};
}
async function status() {
    if (job) return busyStatus();
    const epoch = mutation;
    if (!checking) {
        const work = inspect();
        checking = work;
        work.finally(() => { if (checking === work) checking = null; });
    }
    const snapshot = await checking;
    if (epoch !== mutation || job) return status();
    lastStatus = snapshot;
    return snapshot;
}
async function fetchFile(id, entry, signal) {
    const response = await fetch(releaseURL(id,entry.path), {cache:'no-store',redirect:'error',signal});
    const bytes = await exactBytes(response,entry,signal);
    if (bytes === null) fail('Release file is missing or failed SHA-256 verification: '+entry.path);
    return bytes;
}

async function save(id, expectedBytes, expectedManifestSha256, emit) {
    if (!isID(id)) fail('Invalid release id');
    if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes > MAX_TOTAL_BYTES)
        fail('Invalid advertised release size');
    if (!isID(expectedManifestSha256)) fail('Invalid advertised release manifest hash');
    if (job) fail('An offline operation is already running');
    const own = {kind:'save',id,controller:new AbortController(),progress:null};
    job = own;
    mutation++;
    const signal = own.controller.signal;
    try {
        let state = await readState();
        lastStatus = await inspect(state,signal); // prior copy remains usable during download
        checkCanceled(signal);
        let rec = state.entries.find(entry => entry.id === id);
        // Saving or repairing is an explicit online operation. Do not hide a
        // malformed immutable publication by silently choosing an older
        // cached manifest. Offline status verification requires no network.
        const fetched = await fetchManifest(id,signal);
        checkCanceled(signal);
        if (fetched.manifest.bytes !== expectedBytes)
            fail('Immutable release size differs from the advertised download. Check for updates before saving.');
        if (fetched.hash !== expectedManifestSha256)
            fail('Immutable release manifest differs from the advertised download. Check for updates before saving.');
        if (rec && rec.manifestHash !== fetched.hash)
            fail('Immutable release changed. Existing offline copy was kept.');
        const abandoned = state.partial && state.partial !== id &&
            state.entries.find(entry => entry.id === state.partial && !entry.complete);
        if (abandoned) {
            // An explicit request for a different target supersedes incomplete
            // progress only; never discard an earlier complete copy.
            state = {...state,entries:state.entries.filter(entry => entry.id !== abandoned.id),partial:null};
            await writeState(state);
            await caches.delete(releaseCache(abandoned.id));
        }
        if (!rec && state.entries.length >= MAX_SAVED)
            fail('Too many saved releases. Remove saved copies before downloading another release.');
        const cache = await caches.open(releaseCache(id));
        await cache.put(releaseURL(id,'release.json'),byteResponse(fetched.bytes,'release.json'));
        if (!rec) rec = {id,manifestHash:fetched.hash,complete:false};
        state = {...state,entries:[...state.entries.filter(entry => entry.id !== id),rec],partial:id};
        await writeState(state);
        own.progress = progressFor(fetched.manifest);
        emit(own.progress);
        for (const entry of fetched.manifest.files) {
            checkCanceled(signal);
            let bytes = await cachedFile(id,entry,signal);
            if (bytes === null) {
                bytes = await fetchFile(id,entry,signal);
                checkCanceled(signal);
                await cache.put(releaseURL(id,entry.path),byteResponse(bytes,entry.path));
            }
            own.progress = progressFor(fetched.manifest,
                own.progress.doneFiles+1,own.progress.doneBytes+entry.bytes);
            emit(own.progress);
        }
        checkCanceled(signal);
        // Verify storage itself, not just the downloaded or previously read
        // buffers. A failed write/quota eviction never promotes partial work.
        const checkedManifest = await cachedManifest(rec,signal);
        const finished = await verifyFiles(rec,checkedManifest.manifest,signal);
        checkCanceled(signal);
        if (!finished.ready) fail('Saved release failed verification. Retry while online.');
        state = {...state,entries:state.entries.map(entry =>
            entry.id === id ? {...entry,complete:true} : entry),active:id,partial:null};
        own.committing = true; // cancellation can no longer reverse this atomic pointer write
        await writeState(state); // promotion is last and atomic
    } finally {
        if (job === own) job = null;
        mutation++;
    }
}
async function remove() {
    if (job) fail('Cancel the current download before removing saved copies');
    const own = {kind:'remove'};
    job = own;
    mutation++;
    try {
        // Drop the active pointer first; failed deletion cannot imply a valid
        // saved copy. Only exact names in this app's namespace are removed.
        await caches.delete(META);
        for (const name of await caches.keys()) {
            if (ownCache(name)) await caches.delete(name);
        }
        lastStatus = emptyStatus();
    } finally {
        if (job === own) job = null;
        mutation++;
    }
}

function relative(url) {
    return url.origin === BASE.origin && url.pathname.startsWith(BASE.pathname) ?
        url.pathname.slice(BASE.pathname.length) : null;
}
function unavailable() {
    return new Response('This verified offline release file is unavailable. Reconnect to the internet and repair the offline copy.',
        {status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
}
function offlinePage() {
    return new Response('<!doctype html><meta name="viewport" content="width=device-width"><title>FreeRTOS Lab offline</title><h1>FreeRTOS Lab is offline</h1><p>No complete verified offline copy is available for this page. Reconnect to the internet, open the Offline control and save or repair the copy.</p>',
        {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
}
async function immutable(request,id,path) {
    let rec;
    try { rec = (await readState()).entries.find(entry => entry.id === id && entry.complete); }
    catch { /* invalid metadata is never used for cache selection */ }
    if (!rec) {
        try { return await fetch(request); } catch { return unavailable(); }
    }
    let saved;
    try { saved = await cachedManifest(rec); }
    catch {
        // A corrupted saved manifest may be recovered online for this
        // request, but do not silently write repaired storage.
        try {
            saved = await fetchManifest(id);
            if (saved.hash !== rec.manifestHash) return unavailable();
        } catch { return unavailable(); }
    }
    if (path === 'release.json') return byteResponse(saved.bytes,path);
    const entry = saved.manifest.index.get(path);
    if (!entry) {
        try { return await fetch(request); } catch { return unavailable(); }
    }
    const bytes = await cachedFile(id,entry);
    if (bytes !== null) return byteResponse(bytes,path);
    try { return byteResponse(await fetchFile(id,entry),path); }
    catch { return unavailable(); }
}
async function navigation(request,url,path) {
    // A genuine HTTP response (including 4xx or 5xx) remains authoritative.
    // Only a transport exception can select the saved copy. Bypass HTTP cache
    // here so an unsaved stale document is never mistaken for saved navigation.
    try { return await fetch(request,{cache:'no-store'}); }
    catch {
        try {
            const state = await readState();
            if (!state.active) return offlinePage();
            const record = state.entries.find(entry => entry.id === state.active);
            const {manifest} = await cachedManifest(record);
            let logical = path;
            if (!logical || logical.endsWith('/')) logical += 'index.html';
            let entry = manifest.index.get(logical);
            if (!entry && !path.endsWith('/') && manifest.index.has(path+'/index.html')) {
                const target = new URL(path+'/',BASE);
                target.search = url.search;
                return Response.redirect(target.href,302);
            }
            if (!entry) return offlinePage();
            // Verify the complete saved release before offline navigation.
            // This prevents a known corrupted/missing runtime being advertised
            // by a freshly opened offline document.
            if (!(await verifyFiles(record,manifest)).ready) return offlinePage();
            const bytes = await cachedFile(record.id,entry);
            return bytes === null ? offlinePage() : byteResponse(bytes,logical);
        } catch { return offlinePage(); }
    }
}

// No automatic full download or forced update on registration. Initial
// registration claims the current page; later SW versions activate only when
// the browser has finished with the previous version.
self.addEventListener('activate',event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch',event => {
    const request = event.request;
    if (request.method !== 'GET' || request.headers.has('range')) return;
    const url = new URL(request.url);
    const path = relative(url);
    if (path === null) return;
    const match = /^releases\/([a-f0-9]{64})\/(.+)$/.exec(path);
    if (match && (plainPath(match[2]) || match[2] === 'release.json') &&
        (!url.search || /^\?v=[a-f0-9]{64}$/.test(url.search))) {
        event.respondWith(immutable(request,match[1],match[2]));
        return;
    }
    // Keep version discovery on the network. Canonical runtime URLs never
    // map to saved bytes, avoiding silent mixtures for an older online tab.
    // Small notice/source text links can still be used as offline navigation.
    if (request.mode === 'navigate' && !path.startsWith('releases/') &&
        !path.startsWith('__freertos_offline__/') && path !== 'release.json')
        event.respondWith(navigation(request,url,path));
});

self.addEventListener('message',event => {
    const port = event.ports?.[0];
    const data = event.data;
    if (!port) return;
    let local = false;
    try { local = relative(new URL(event.source.url)) !== null; } catch { /* unknown sender */ }
    if (!local || !data || data.schema !== SCHEMA ||
        !['status','save','cancel','remove'].includes(data.action)) {
        port.postMessage({schema:SCHEMA,type:'result',ok:false,error:'Invalid offline request'});
        port.close();
        return;
    }
    const {action} = data;
    event.waitUntil((async () => {
        let error;
        try {
            if (action === 'save') await save(data.id, data.expectedBytes, data.expectedManifestSha256, progress => {
                port.postMessage({schema:SCHEMA,type:'progress',...progress});
            });
            else if (action === 'cancel' && job?.kind === 'save') {
                if (job.committing) fail('Offline copy is being committed; wait for completion');
                job.controller.abort();
            }
            else if (action === 'remove') await remove();
        } catch(cause) { error = message(cause); }
        const snapshot = await status();
        // Report terminal operation failure separately; the previous complete
        // copy may still be ready and usable.
        port.postMessage({schema:SCHEMA,type:'result',action,ok:!error,status:snapshot,
            ...(error ? {error} : {})});
        port.close();
    })());
});
