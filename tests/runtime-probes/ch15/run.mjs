// Independent genuine memory profile qualification. Runs against the exact
// generated production site, or the documented pre-memory private fixture.
// Board build and public deployment are separately qualified.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {chromium} from 'playwright';
const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
if(!base.pathname.endsWith('/'))base.pathname+='/';
const hash=data=>createHash('sha256').update(data).digest('hex');
const profileId='freertos-memory-100hz',mode='freertos-browser';
const evidence=process.env.PROBE_SOURCE_EVIDENCE;
if(evidence)await mkdir(evidence,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE||undefined,args:['--no-sandbox']});
const elfs=new Set(),names=new Set();
try{
 const context=await browser.newContext({serviceWorkers:'block'});
 const page=await context.newPage();await page.goto(base.href);
 const response=await context.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());
 const bytes=await response.body(),manifest=JSON.parse(bytes),manifestHash=hash(bytes),profile=manifest.profiles[profileId];
 assert.equal(manifest.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');
 assert.deepEqual(manifest.scenarioProfiles.memory_probe,[profileId]);
 for(const key of ['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark'])assert.equal(profile[key],true);
 const sources=await (await context.request.get(new URL('assets/sources.json',base).href)).json();
 assert.equal(hash(sources[profile.configPath]),profile.configSha256);
 for(const name of ['configSUPPORT_STATIC_ALLOCATION','configKERNEL_PROVIDED_STATIC_MEMORY','configUSE_MALLOC_FAILED_HOOK','INCLUDE_uxTaskGetStackHighWaterMark'])
  assert.match(sources[profile.configPath],new RegExp('^#define '+name+' 1$','m'));
 async function source(file,edits){
  let code=await readFile(new URL(file+'.c',import.meta.url),'utf8');
  for(const [key,value] of Object.entries(edits)){
   const regex=new RegExp('^#define '+key+' [0-9]+$','m');assert.match(code,regex);code=code.replace(regex,'#define '+key+' '+value);
  }return code;
 }
 async function invoke(code,scenario='memory_probe',requestedProfile=profileId){
  const req={protocol:1,runId:1,scenario,mode,profileId:requestedProfile,source:code,expectedManifestHash:manifestHash};
  return page.evaluate(async({url,req})=>await new Promise((resolve,reject)=>{
   const w=new Worker(url,{type:'module'});const timer=setTimeout(()=>{w.terminate();reject(Error('Probe worker timeout'));},30000);
   w.onmessage=e=>{if(!e.data.done)return;clearTimeout(timer);w.terminate();resolve(e.data);};
   w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message));};w.postMessage(req);
  }),{url:new URL('worker.js?v='+manifestHash,base).href,req});
 }
 async function checked(file,caseName,edits){
  const code=await source(file,edits),name=file+'-'+caseName,r=await invoke(code);
  const identity={protocol:1,scenario:'memory_probe',mode,profileId,sourceHash:hash(code),manifestHash,configHash:profile.configSha256};
  assert.deepEqual(r.identity,identity,JSON.stringify(r.error||r.diagnostics));
  assert.equal(r.buildHash,hash(JSON.stringify(identity)));assert.equal(r.status,1,JSON.stringify(r));
  assert.equal(r.kernelLinked,true);assert.equal(r.kernelRevision,manifest.kernelRevision);
  assert.deepEqual(r.linkedObjects,profile.objects);assert.equal(r.error,0);assert.equal(r.truncated,false);
  assert(r.stepCount>0&&r.stepCount<r.stepLimit);assert(r.stdoutBytes===Buffer.byteLength(r.stdout));
  assert.deepEqual(r.events.at(-2),[90,0,r.events.at(-1)[3],0]);assert.equal(r.events.at(-1)[0],100);
  elfs.add(r.elfHash);names.add(name);
  if(evidence){await writeFile(join(evidence,name+'.c'),code);await writeFile(join(evidence,name+'.json'),JSON.stringify(r,null,2));}
  console.log('ACTUAL',name,r.elfHash,r.stepCount,r.stdout.trim().replaceAll('\n',' | '));
  return r;
 }
 const rows=(r,k)=>r.events.filter(e=>e[0]===k);
 for(const depth of [4,6])for(const use of [0,1]){
  const r=await checked('static-queue',`${depth}-${use}`,{DEPTH:depth,USE_STATIC:use});
  const [[,a,before,min1],[,b,created,min2],[,c,restored,min3]]=rows(r,230);
  assert.deepEqual([a,b,c],[1,2,3]);assert.equal(restored,before);
  assert(use?created===before:created<before);assert(min2<=min1&&min3<=min2);
  assert.deepEqual(rows(r,231),[1,2,3].map(n=>[231,n,n,1]));
  assert.deepEqual(rows(r,232),[1,2,3].map(n=>[232,n,n,100+n]));
  assert.match(r.stdout,/sent=3 received=3 sum=306 hook=0/);
  assert.deepEqual(r.events.at(-1).slice(0,3),[100,3,3]);
 }
 for(const [size,success,failed] of [[8192,7,1],[16384,3,1],[4096,12,0]]){
  const r=await checked('heap',String(size),{BLOCK_BYTES:size}),a=rows(r,233),s=rows(r,230);
  assert.equal(a.length,success+failed);assert.equal(s.length,a.length);
  for(let i=0;i<a.length;i++){
   assert.deepEqual(a[i],[233,i+1,size,Number(i<success)]);
   assert.equal(s[i][1],i+1);
   if(i>0){assert(s[i][2]<=s[i-1][2]&&s[i][3]<=s[i-1][3]);if(i===success)assert.equal(s[i][2],s[i-1][2]);else assert(s[i][2]<s[i-1][2]);}
  }
  assert.deepEqual(r.events.at(-1).slice(0,3),[100,success,failed]);
  assert.match(r.stdout,new RegExp('successes='+success+' attempts='+(success+failed)+' failed='+failed+' hook='+failed+' checksum='+success*(success+2)));
  const before=Number(/start=(\d+)/.exec(r.stdout)[1]),restored=/restored=(\d+) min=(\d+) recovery=(\d+) final=(\d+) min=(\d+)/.exec(r.stdout).map(Number);
  assert.equal(restored[1],before);assert.equal(restored[3],36);assert.equal(restored[4],before);assert(restored[5]<=restored[2]);
 }
 const stack=new Map();
 for(const [words,local] of [[512,16],[512,64],[512,32],[384,16],[384,64]]){
  const r=await checked('stack',`${words}-${local}`,{STACK_WORDS:words,LOCAL_WORDS:local});
  const checksum=local*(local+1)/2;
  assert.deepEqual(rows(r,234),[[234,1,2,checksum]]);
  const samples=rows(r,235),before=samples[0][3],after=samples[1][3];
  assert.deepEqual(samples,[[235,1,1,before],[235,2,4,after]]);
  assert(before<=words&&after<=before&&after>=200);
  assert.match(r.stdout,new RegExp(`stack-words=${words} word-bytes=4 requested-bytes=${words*4} local-words=${local} checksum=${checksum}`));
  assert.deepEqual(r.events.at(-1),[100,before,after,4]);stack.set(`${words}-${local}`,after);
 }
 assert(stack.get('512-64')<stack.get('512-16'));assert(stack.get('384-64')<stack.get('384-16'));
 // The memory capability is never silently substituted for an old scenario.
 const code=await source('static-queue',{});
 for(const [scenario,id] of [['memory_probe','freertos-browser'],['ch1-first-run',profileId]]){
  const r=await invoke(code,scenario,id);assert.match(r.error,/Scenario\/profile mismatch/);
 }
 const missing=code.replace('void vApplicationMallocFailedHook(void){if(failures<1000)failures++;}','');
 assert.notEqual(missing,code);
 const rejected=await invoke(missing);assert.equal(typeof rejected.error,'string');
 assert((rejected.diagnostics||[]).some(d=>d.includes('vApplicationMallocFailedHook')));
 assert.equal(names.size,12);assert.equal(elfs.size,12);
 console.log('PASS 12 distinct genuine memory-profile C/ELF variants, exact identities, and actual wrong-profile/missing-hook rejection. Board and public integration not qualified.');
}finally{await browser.close();}
