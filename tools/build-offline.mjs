/*
 * Assemble the generated course into a release-addressed static Pages artifact.
 * The canonical generated site is never rewritten in place. Only the staged
 * artifact contains release metadata and immutable URL aliases.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyLearnerGraph } from './verify-offline-graph.mjs';

const PLACEHOLDER = '__FREERTOS_OFFLINE_RELEASE_ID__';
const hex = /^[0-9a-f]{64}$/;
const commitHex = /^[0-9a-f]{40}$/;
const MAX_FILES = 2000;
const MAX_CORE_BYTES = 128 * 1024 * 1024;
const MAX_CORE_FILE = 16 * 1024 * 1024;
const MAX_ARCHIVE_FILE = 100_000_000;
const MAX_STAGE_BYTES = 900 * 1024 * 1024;
const generatedRoot = new Set(['release.json', 'releases', 'online-sources', '__freertos_offline__']);
const REQUIRED_CORE = ['index.html', 'playground/index.html', 'experiment/index.html',
  'course-inventory.json', 'offline.js', 'workbench.js', 'worker.js', 'pico2-worker.js',
  'assets/manifest.json', 'assets/sources.json', 'assets/pico2-kit.json'];

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const matches = (bytes, file) => bytes.length === file.bytes && digest(bytes) === file.sha256;

export function safePath(value) {
  return typeof value === 'string' && value.length <= 240 && value.length > 0 &&
    value.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..') &&
    !generatedRoot.has(value.split('/')[0]);
}

export function isOnlineArchive(file) {
  return file.startsWith('sources/') && /\.tar\.(?:gz|xz|bz2)(?:\.part[0-9]+)?$/i.test(file);
}

export function onlinePath(file) {
  if (!safePath(file.path) || !isOnlineArchive(file.path) || !hex.test(file.sha256)) {
    throw Error('Invalid online source path.');
  }
  return 'online-sources/' + file.sha256 + '/' + path.posix.basename(file.path);
}

export function verifyRelease(release) {
  if (release?.schema !== 1 || !hex.test(release.id) || !commitHex.test(release.commit) ||
      !hex.test(release.workerSha256) || !Array.isArray(release.files) || !Array.isArray(release.onlineFiles) ||
      !Array.isArray(release.retainedReleases) || release.retainedReleases.length > 2 ||
      release.retainedReleases.some(id => !hex.test(id) || id === release.id) ||
      new Set(release.retainedReleases).size !== release.retainedReleases.length ||
      !release.files.length || release.files.length + release.onlineFiles.length > MAX_FILES) {
    throw Error('Invalid offline release metadata.');
  }
  const names = new Set();
  const fileList = (files, online) => {
    let total = 0, previous = '';
    for (const file of files) {
      if (!file || !safePath(file.path) || isOnlineArchive(file.path) !== online ||
          file.path === 'offline-worker.js' || file.path === 'build-info.json' ||
          names.has(file.path) || file.path <= previous ||
          !Number.isSafeInteger(file.bytes) || file.bytes < 0 ||
          file.bytes > (online ? MAX_ARCHIVE_FILE : MAX_CORE_FILE) || !hex.test(file.sha256)) {
        throw Error('Invalid release file: ' + String(file?.path));
      }
      names.add(file.path);
      previous = file.path;
      total += file.bytes;
    }
    return total;
  };
  const core = fileList(release.files, false);
  const online = fileList(release.onlineFiles, true);
  if (!Number.isSafeInteger(release.bytes) || release.bytes !== core || core > MAX_CORE_BYTES ||
      core + online > MAX_STAGE_BYTES || REQUIRED_CORE.some(name=>!names.has(name))) throw Error('Invalid release size or missing required core file.');
  return release;
}

export async function listFiles(directory, prefix = '') {
  const result = [];
  for (const entry of await readdir(path.join(directory, prefix), { withFileTypes:true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) result.push(...await listFiles(directory, name + '/'));
    else if (entry.isFile()) result.push(name);
    else throw Error('Non-regular file in static artifact: ' + name);
  }
  return result.sort();
}

async function write(directory, relative, bytes) {
  const target = path.join(directory, relative);
  await mkdir(path.dirname(target), {recursive:true});
  await writeFile(target, bytes);
}

async function copy(directory, source, relative) {
  const target = path.join(directory, relative);
  await mkdir(path.dirname(target), {recursive:true});
  await copyFile(source, target);
}
const descriptor = (relative, bytes) => ({path:relative, bytes:bytes.length, sha256:digest(bytes)});
const json = (data) => JSON.stringify(data, null, 2) + '\n';
const html = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const baseFor = (relative) => '../'.repeat(relative.split('/').length - 1) || './';

function localTarget(relative, url, fileSet) {
  if (!url || url.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return null;
  if (url.startsWith('/')) throw Error('Absolute project-relative URL is unsafe: ' + relative + ': ' + url);
  const match = /^([^?#]*)([?#].*)?$/.exec(url);
  const suffix = match[2] || '';
  if (!match[1]) return null;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1]));
  const named = target === '.' ? 'index.html' : target;
  const resolved = fileSet.has(named) ? named : path.posix.join(named, 'index.html');
  if (!safePath(resolved) || !fileSet.has(resolved)) throw Error('Unknown local link: ' + relative + ': ' + url);
  return {resolved, suffix};
}

function archiveLinks(base, archives) {
  if (!archives.length) return '';
  const links = archives.map(file =>
    '<li><a data-online-only="true" href="' + html(base + onlinePath(file)) + '">' +
    html(path.posix.basename(file.path)) + '</a> (' + (file.bytes / 1e6).toFixed(2) + ' MB)</li>'
  ).join('\n');
  return '<details class="secondary online-source-archives"><summary>Corresponding source archives (online only)</summary>\n' +
    '<p>These exact files correspond to this course release. Source archive downloads are not included in the offline copy; connect to the internet to download them. Licence and provenance notices are saved. The archive names match those in the original notices.</p>\n<ul>' + links + '</ul></details>\n';
}

// Generated HTML uses ordinary quoted src/href values, with no learner-supplied
// markup. Transform only actual resource/link tags; do not rewrite text/code.
export function pinDocument(text, relative, fileSet, archiveDescriptors) {
  if (text.includes(PLACEHOLDER) || /name=["']lab-(?:base|release)["']/.test(text)) throw Error('Input is already release-pinned: ' + relative);
  const base = baseFor(relative);
  const archived = new Map(archiveDescriptors.map(file => [file.path, file]));
  let result = text.replace(/<(script|link|img|source|a)\b[^>]*>/gi, (tag, kind) => {
    const attribute = /^(script|img|source)$/i.test(kind) ? 'src' : 'href';
    const pattern = new RegExp('(?<=\\s)' + attribute + '="([^"]*)"', 'i');
    const match = pattern.exec(tag);
    if (!match) return tag;
    const target = localTarget(relative, match[1], fileSet);
    if (!target) return tag;
    const {resolved, suffix} = target;
    if (kind.toLowerCase() === 'a' && resolved.endsWith('.html')) return tag;
    if (archived.has(resolved)) {
      if (kind.toLowerCase() !== 'a') throw Error('Archive cannot be an executable or embedded resource: ' + resolved);
      const replacement = attribute + '="' + base + onlinePath(archived.get(resolved)) + suffix + '"';
      return tag.replace(pattern, replacement).replace(/>$/, ' data-online-only="true" title="Source archive (online only)">');
    }
    return tag.replace(pattern, attribute + '="' + base + 'releases/' + PLACEHOLDER + '/' + resolved + suffix + '"');
  });
  // Explicitly label individual direct source links and provide a complete
  // release-specific archive index even on a lesson that only links notices.
  result = result.replace(/(<a\b[^>]+data-online-only="true"[^>]*>)([^<]+)(<\/a>)/gi, '$1$2 (online only)$3');
  if (!result.includes('</head>') || !result.includes('</footer>')) throw Error('Missing generated page shell: ' + relative);
  result = result.replace('</head>', '<meta name="lab-base" content="' + base + '">\n<meta name="lab-release" content="' + PLACEHOLDER + '">\n</head>');
  result = result.replace('</footer>', archiveLinks(base, archiveDescriptors) + '</footer>');
  return result;
}

const releaseFingerprint=(commit,workerSha256,onlineFiles)=>createHash('sha256').update('freertos-offline-release-v1\0').update(commit).update('\0').update(workerSha256).update('\0').update(json(onlineFiles));

export async function buildRelease(input, output, commit) {
  input = path.resolve(input); output = path.resolve(output);
  if (!commitHex.test(commit) || input === output || output.startsWith(input + path.sep) || input.startsWith(output + path.sep)) throw Error('Use a separate fresh output and an exact 40-hex commit.');
  if (existsSync(output)) throw Error('Output already exists; choose a fresh generated stage: ' + output);
  const original = await listFiles(input);
  if (original.some(file => !safePath(file))) throw Error('Unexpected generated or unsafe input path.');
  const excluded = new Set(['offline-worker.js', 'build-info.json']);
  const core = original.filter(name => !excluded.has(name) && !isOnlineArchive(name));
  for (const required of [...REQUIRED_CORE, 'offline-worker.js']) {
    if (!original.includes(required)) throw Error('Missing required release input: ' + required);
  }
  if (original.includes('build-info.json')) {
    const info = JSON.parse(await readFile(path.join(input, 'build-info.json'), 'utf8'));
    if (info.commit !== commit) throw Error('Build-info does not match requested exact commit.');
  }
  const online = [];
  for (const name of original.filter(isOnlineArchive)) {
    const inputFile=path.join(input,name);
    if ((await lstat(inputFile)).size > MAX_ARCHIVE_FILE) throw Error('Source archive exceeds hosting limit: '+name);
    const file = await readFile(inputFile);
    online.push(descriptor(name, file));
  }
  const fileSet = new Set(original);
  const workerSha256=digest(await readFile(path.join(input,'offline-worker.js')));
  const fingerprint = releaseFingerprint(commit,workerSha256,online);
  let coreRead = 0;
  const bodies = new Map();
  for (const name of core) {
    const inputFile=path.join(input,name);
    if ((await lstat(inputFile)).size > MAX_CORE_FILE) throw Error('Core file exceeds release size bound: '+name);
    let bytes = await readFile(inputFile);
    if (name.endsWith('.html')) bytes = Buffer.from(pinDocument(bytes.toString('utf8'), name, fileSet, online));
    coreRead += bytes.length;
    if (bytes.length > MAX_CORE_FILE || coreRead > MAX_CORE_BYTES) throw Error('Offline learner graph exceeds bounded release size: ' + name);
    bodies.set(name, bytes);
    fingerprint.update(name).update('\0').update(bytes).update('\0');
  }
  const id = fingerprint.digest('hex');
  const files = [];
  for (const [name, provisional] of bodies) {
    const bytes = name.endsWith('.html') ? Buffer.from(provisional.toString('utf8').replaceAll(PLACEHOLDER, id)) : provisional;
    bodies.set(name, bytes);
    files.push(descriptor(name, bytes));
  }
  const release = verifyRelease({schema:1,id,commit,workerSha256,bytes:files.reduce((sum,file) => sum + file.bytes,0),files,onlineFiles:online,retainedReleases:[]});
  await mkdir(path.dirname(output), {recursive:true});
  const temporary = await mkdtemp(path.join(path.dirname(output), '.freertos-stage-'));
  try {
    for (const [name, bytes] of bodies) {
      await write(temporary, name, bytes);
      await write(temporary, 'releases/' + id + '/' + name, bytes);
    }
    for (const file of online) {
      // Canonical latest correspondence remains available for existing links;
      // exact archive hash URLs are immutable and shared by retained releases.
      await copy(temporary, path.join(input, file.path), file.path);
      await copy(temporary, path.join(input, file.path), onlinePath(file));
    }
    await copy(temporary, path.join(input, 'offline-worker.js'), 'offline-worker.js');
    await write(temporary, 'build-info.json', json({commit}));
    await write(temporary, 'release.json', json(release));
    await write(temporary, 'releases/' + id + '/release.json', json(release));
    await verifyStage(temporary);
    await rename(temporary, output);
  } catch (error) {
    await rm(temporary, {recursive:true,force:true});
    throw error;
  }
  return release;
}

export async function verifyStage(directory, proposedRoot) {
  directory = path.resolve(directory);
  const root = verifyRelease(proposedRoot ?? JSON.parse(await readFile(path.join(directory, 'release.json'), 'utf8')));
  const ids = [root.id,...root.retainedReleases];
  const info = JSON.parse(await readFile(path.join(directory, 'build-info.json'),'utf8'));
  if (info.commit !== root.commit) throw Error('Stage build identity mismatch.');
  if(digest(await readFile(path.join(directory,'offline-worker.js')))!==root.workerSha256) throw Error('Canonical service worker identity mismatch.');
  const archivesChecked = new Set();
  const expectedFiles = new Set(['offline-worker.js','build-info.json','release.json']);
  for (const id of ids) {
    const prefix = 'releases/' + id + '/';
    expectedFiles.add(prefix+'release.json');
    const release = verifyRelease(JSON.parse(await readFile(path.join(directory, prefix+'release.json'), 'utf8')));
    if (release.id !== id || release.retainedReleases.length) throw Error('Immutable release identity mismatch: ' + id);
    if (id === root.id && json({...root,retainedReleases:[]}) !== json(release)) throw Error('Root release manifest differs from immutable copy.');
    const index = new Map(release.files.map(file=>[file.path,file]));
    // Ensure every worker-relative manifest dependency and worker/board hash
    // remains inside this exact pinned graph, not a mutable root alias.
    const runtime=JSON.parse(await readFile(path.join(directory,prefix+'assets/manifest.json'),'utf8'));
    if (!runtime.assets || typeof runtime.assets!=='object') throw Error('Invalid runtime asset index.');
    for (const [name,asset] of Object.entries(runtime.assets)) {
      const file=index.get('assets/'+name);
      if (!safePath(name) || !file || file.bytes!==asset.bytes || file.sha256!==asset.sha256) throw Error('Pinned runtime asset mismatch: '+name);
    }
    const hashes=[['worker.js',runtime.workerSha256],['pico2-worker.js',runtime.pico2?.workerSha256],
      ['pico2/build.js',runtime.pico2?.builderSha256],['pico2/uf2.js',runtime.pico2?.converterSha256]];
    for(const [name,hash] of hashes) if(!hex.test(hash)||index.get(name)?.sha256!==hash) throw Error('Pinned runtime module mismatch: '+name);
    // Exact schema-specific learner closure applies to the new publication.
    // Historical graphs must retain their own immutable bytes even when the
    // current worker introduces a new profile, runtime object or source kit.
    // The existing manifest/file/asset/URL/fingerprint checks below and above
    // still apply independently to every retained release.
    if(id===root.id) await verifyLearnerGraph({names:index.keys(),read:name=>readFile(path.join(directory,prefix+name))});
    const archiveIndex=new Set(release.onlineFiles.map(onlinePath));
    const fingerprint=releaseFingerprint(release.commit,release.workerSha256,release.onlineFiles);
    for (const file of release.files) {
      expectedFiles.add(prefix+file.path);
      if(id===root.id) expectedFiles.add(file.path);
      const body = await readFile(path.join(directory, prefix+file.path));
      if (!matches(body,file)) throw Error('Release byte mismatch: ' + prefix + file.path);
      const normalized=file.path.endsWith('.html')?Buffer.from(body.toString('utf8').replaceAll(id,PLACEHOLDER)):body;
      fingerprint.update(file.path).update('\0').update(normalized).update('\0');
      if (id === root.id && !matches(await readFile(path.join(directory,file.path)),file)) throw Error('Canonical file mismatch: ' + file.path);
      if (file.path.endsWith('.html')) {
        const text = body.toString('utf8');
        if (!text.includes('<meta name="lab-release" content="'+id+'">') || !text.includes('<meta name="lab-base" content="'+baseFor(file.path)+'">')) throw Error('Page metadata does not identify its release: '+file.path);
        // The document carries pinned runtime/style URLs; the canonical
        // navigation link itself intentionally stays logical.
        for (const match of text.matchAll(/<(script|link|img|source|a)\b[^>]*>/gi)) {
          const anchor=match[1].toLowerCase()==='a';
          const attr = ['link','a'].includes(match[1].toLowerCase()) ? 'href' : 'src';
          const resource = new RegExp('(?<=\\s)'+attr+'="([^"]*)"','i').exec(match[0]);
          if (!resource || /^(?:[a-z][a-z0-9+.-]*:|#)/i.test(resource[1])) continue;
          const expected = baseFor(file.path)+'releases/'+id+'/';
          const url = resource[1].split(/[?#]/)[0];
          if(url.startsWith(expected) && index.has(url.slice(expected.length))) continue;
          if(anchor && url.startsWith(baseFor(file.path)+'online-sources/')) {
            if(!archiveIndex.has(url.slice(baseFor(file.path).length)) || !match[0].includes('data-online-only="true"')) throw Error('Missing exact labelled online archive in '+file.path);
            continue;
          }
          if(anchor && !url.startsWith('/')) {
            const resolved=localTarget(file.path,resource[1],new Set(index.keys()));
            if(resolved?.resolved.endsWith('.html')) continue;
          }
          throw Error('Unpinned local resource in '+file.path+': '+resource[1]);
        }
      }
    }
    if(fingerprint.digest('hex')!==id) throw Error('Immutable release graph fingerprint does not match its ID.');
    for (const file of release.onlineFiles) {
      const target = onlinePath(file);
      expectedFiles.add(target);
      if(id===root.id) expectedFiles.add(file.path);
      if (!archivesChecked.has(target)) {
        if (!matches(await readFile(path.join(directory,target)),file)) throw Error('Online source byte mismatch: ' + target);
        archivesChecked.add(target);
      }
      if (id === root.id && !matches(await readFile(path.join(directory,file.path)),file)) throw Error('Canonical online source mismatch: '+file.path);
    }
  }
  let total = 0;
  for (const file of await listFiles(directory)) {
    if(!expectedFiles.has(file)) throw Error('Unexpected file outside the current and retained graphs: '+file);
    total += (await lstat(path.join(directory,file))).size;
  }
  if (total > MAX_STAGE_BYTES) throw Error('Pages artifact exceeds safe 900 MiB limit.');
  return {release:root,stageBytes:total};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [first, second, flag, commit, ...rest] = process.argv.slice(2);
    if (first === '--verify' && second && !flag) {
      const result = await verifyStage(second);
      console.log('PASS immutable offline graph', result.release.id, 'core bytes', result.release.bytes, 'stage bytes', result.stageBytes);
    } else if (first && second && flag === '--commit' && commit && !rest.length) {
      const release = await buildRelease(first,second,commit);
      console.log('PASS assembled offline release',release.id,'core files',release.files.length,'bytes',release.bytes,'online archives',release.onlineFiles.length);
    } else throw Error('Usage: node tools/build-offline.mjs INPUT OUTPUT --commit SHA | --verify OUTPUT');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
