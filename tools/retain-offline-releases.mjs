/*
 * Retain exact previous release files for open tabs across a Pages deployment.
 * Never infer validity from a filename, HTTP success, or previous metadata.
 */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matches, onlinePath, verifyRelease, verifyStage } from './build-offline.mjs';

const METADATA_LIMIT = 2 * 1024 * 1024;
const json = data => JSON.stringify(data, null, 2) + '\n';

function publishBase(source) {
  const url = new URL(source);
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error('Published base must be an HTTP(S) project root.');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

async function fetchBody(fetcher, base, logical, limit, allow404 = false) {
  const url = new URL(logical, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw Error('Retention URL escaped the project.');
  const response = await fetcher(url, {cache:'no-store',redirect:'error',signal:AbortSignal.timeout(60_000)});
  if (allow404 && response.status === 404) return null;
  if (!response.ok || !response.body) throw Error('Could not retain ' + logical + ' (HTTP ' + response.status + ').');
  // Stream with a known upper bound, including when transport compression
  // changes the advertised Content-Length. Reject excess bytes immediately.
  const reader = response.body.getReader();
  const parts = [];
  let count = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > limit) throw Error('Too many bytes while retaining ' + logical);
      parts.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(()=>{});
  }
  return Buffer.concat(parts,count);
}

async function fetchManifest(fetcher, base, name, allow404 = false) {
  const bytes = await fetchBody(fetcher,base,name,METADATA_LIMIT,allow404);
  if (!bytes) return null;
  const release = verifyRelease(JSON.parse(bytes.toString('utf8')));
  return {bytes,release};
}

async function save(directory, relative, bytes) {
  const target=path.join(directory,relative);
  await mkdir(path.dirname(target),{recursive:true});
  if (existsSync(target)) {
    if (!(await readFile(target)).equals(bytes)) throw Error('Refusing to overwrite differing immutable file: '+relative);
    return;
  }
  await writeFile(target,bytes,{flag:'wx'});
}

async function retainedFile(directory,fetcher,base,release,file,archive) {
  const relative = archive ? onlinePath(file) : 'releases/'+release.id+'/'+file.path;
  const target = path.join(directory,relative);
  if (existsSync(target)) {
    if (!matches(await readFile(target),file)) throw Error('Existing immutable file has wrong bytes: '+relative);
    return;
  }
  const canonical = path.join(directory,file.path);
  if (existsSync(canonical) && matches(await readFile(canonical),file)) {
    await mkdir(path.dirname(target),{recursive:true});
    await copyFile(canonical,target);
    return;
  }
  const body = await fetchBody(fetcher,base,relative,file.bytes);
  if (!matches(body,file)) throw Error('Published byte/hash mismatch while retaining '+relative);
  await save(directory,relative,body);
}

export async function retainPublished(directory,source,{allowMissing=false,keep=2,fetcher=fetch}={}) {
  if (!Number.isInteger(keep) || keep<0 || keep>2) throw Error('Retain count must be 0–2.');
  directory=path.resolve(directory);
  const base=publishBase(source);
  const current=verifyRelease(JSON.parse(await readFile(path.join(directory,'release.json'),'utf8')));
  if(current.retainedReleases.length) throw Error('Retention requires a fresh staged artifact, not an already retained output.');
  await verifyStage(directory);
  const published=await fetchManifest(fetcher,base,'release.json',allowMissing);
  if (!published) {
    if (!allowMissing) throw Error('Missing previous release manifest.');
    if (current.retainedReleases.length) throw Error('First publication cannot discard an existing retained history.');
    return [];
  }
  // Validate that the published immutable manifest agrees with its root
  // pointer. A mixed CDN deployment or bad history must block publication.
  const previous = published.release;
  const immutable = await fetchManifest(fetcher,base,'releases/'+previous.id+'/release.json');
  if (immutable.release.id !== previous.id || immutable.release.retainedReleases.length ||
      json(immutable.release) !== json({...previous,retainedReleases:[]})) {
    throw Error('Published release pointer and immutable manifest disagree.');
  }
  const ids = [...new Set([previous.id,...previous.retainedReleases])].filter(id=>id!==current.id).slice(0,keep);
  for (const id of ids) {
    const entry = id===previous.id ? immutable : await fetchManifest(fetcher,base,'releases/'+id+'/release.json');
    const release = entry.release;
    if (release.id!==id || release.retainedReleases.length) throw Error('Previous release identity mismatch: '+id);
    // Keep small graph downloads modestly parallel. Treat large online source
    // archive requests separately and serially; unchanged archive hashes are
    // already present under online-sources and do not need network transfer.
    const pending=[...release.files];
    const workers=Array.from({length:Math.min(4,pending.length)},async()=>{
      while(pending.length) await retainedFile(directory,fetcher,base,release,pending.shift(),false);
    });
    const results=await Promise.allSettled(workers);
    const failure=results.find(item=>item.status==='rejected');
    if(failure)throw failure.reason;
    for (const file of release.onlineFiles) await retainedFile(directory,fetcher,base,release,file,true);
    await save(directory,'releases/'+id+'/release.json',entry.bytes);
  }
  const next=verifyRelease({...current,retainedReleases:ids});
  // Promote the history only when the complete staged artifact verifies.
  await verifyStage(directory,next);
  const temporary = path.join(directory,'release.json.retaining');
  await writeFile(temporary,json(next),{flag:'wx'});
  await rename(temporary,path.join(directory,'release.json'));
  return ids;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [directory,source,...flags]=process.argv.slice(2);
    let allowMissing=false,keep=2;
    for(let i=0;i<flags.length;i++){
      if(flags[i]==='--allow-missing'&&!allowMissing)allowMissing=true;
      else if(flags[i]==='--keep'&&i+1<flags.length)keep=Number(flags[++i]);
      else throw Error('Unexpected retention argument: '+flags[i]);
    }
    if(!directory||!source)throw Error('Usage: node tools/retain-offline-releases.mjs OUTPUT PUBLIC_BASE [--allow-missing] [--keep 2]');
    const ids=await retainPublished(directory,source,{allowMissing,keep});
    console.log('PASS retained immutable releases',ids);
  }catch(error){console.error(error.message);process.exitCode=1;}
}
