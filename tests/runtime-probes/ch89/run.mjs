// Independent manual runtime qualification of the bounded Ch8/Ch9 API
// combinations. Serve the generated site on localhost before running. The
// canonical lesson tests exercise different authored applications.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base=new URL(process.argv[2] || 'http://127.0.0.1:8000/');
if(!base.pathname.endsWith('/'))base.pathname+='/';
const hash=value=>createHash('sha256').update(value).digest('hex');
function define(source,name,value) {
    const re=new RegExp('^#define '+name+' [0-9]+$','m');
    assert.match(source,re);
    return source.replace(re,'#define '+name+' '+value);
}
const source=name=>readFile(new URL(name,import.meta.url),'utf8');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE||undefined,args:['--no-sandbox']});
try {
    const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();
    const manifest=await context.request.get(new URL('assets/manifest.json',base).href);
    assert.equal(manifest.status(),200);
    const expectedManifestHash=hash(await manifest.body());
    await page.goto(base.href);
    const guests=new Set();
    async function invoke(code,board=false) {
        const req={protocol:1,runId:1,scenario:'ch1-first-run',mode:'freertos-browser',
            profileId:'freertos-browser',source:code,expectedManifestHash,baseUrl:base.href};
        const result=await page.evaluate(async ({url,req,board})=>await new Promise((resolve,reject)=>{
            const worker=new Worker(url,{type:'module'});
            const deadline=setTimeout(()=>{worker.terminate();reject(Error('Probe timed out'));},30000);
            worker.onmessage=event=>{
                const value=event.data;
                if(!value.done)return;
                clearTimeout(deadline);worker.terminate();
                if(board){delete value.elf;delete value.uf2;}
                resolve(value);
            };
            worker.onerror=event=>{clearTimeout(deadline);worker.terminate();reject(Error(event.message));};
            worker.postMessage(req);
        }),{url:new URL((board?'pico2-worker.js':'worker.js')+'?v='+expectedManifestHash,base).href,req,board});
        assert.equal(result.identity?.sourceHash,hash(code));
        assert.equal(result.identity?.manifestHash,expectedManifestHash);
        if(board) {
            assert.equal(result.target,'rp2350-riscv');assert.equal(result.kernelLinked,true);assert.match(result.uf2Sha256,/^[a-f0-9]{64}$/);
        } else {
            assert.equal(result.status,1,result.diagnostics?.join('\n'));
            assert.equal(result.kernelLinked,true);assert.equal(result.profileId,'freertos-browser');assert.equal(result.error,0);
            assert.equal(result.truncated,false);assert.equal(result.stdoutTruncated,false);
            assert.equal(result.kernelRevision,'0adc196d4bd52a2d91102b525b0aafc1e14a2386');
            assert.match(result.elfHash,/^[a-f0-9]{64}$/);assert.ok(!guests.has(result.elfHash));guests.add(result.elfHash);
        }
        return result;
    }
    const built=new Set();
    const lockSource=await source('protect.c');
    for(const mode of [0,1,2])for(const work of [10,1000,2000,3000,6000]){
        const code=define(define(lockSource,'PROTECTION_MODE',mode),'WORK_ITERATIONS',work);
        const result=await invoke(code);
        const lost=mode===0&&work>10;
        const headline='mode='+mode+' work='+work+' final='+(lost?'1 low=0/1 high=0/1':'2 low=0/1 high=1/2');
        assert.ok(result.stdout.includes(headline),result.stdout);
        const hooks=result.stdout.match(/hook inside=(\d+)\/(\d+)/);assert.ok(hooks);
        const delta=Number(hooks[2])-Number(hooks[1]);
        assert.ok(mode===1||work===10?delta===0:delta>0);
        const marker=(kind,task)=>result.events.findIndex(row=>row[0]===kind&&row[1]===task);
        const readLow=marker(91,1),writeLow=marker(92,1),readHigh=marker(91,2),writeHigh=marker(92,2);
        assert.ok(readLow>=0&&writeLow>readLow&&writeHigh>readHigh);
        assert.ok(lost?readLow<readHigh&&writeHigh<writeLow:writeLow<readHigh);
        assert.ok(result.stepCount<300000);
        console.log('PASS actual bounded region',mode,work,'hook delta',delta,'steps',result.stepCount);
        if(work===3000){const firmware=await invoke(code,true);assert.ok(!built.has(firmware.uf2Sha256));built.add(firmware.uf2Sha256);}
    }
    const semSource=await source('semaphores.c');
    for(const which of [0,1,2])for(const edit of [0,1]){
        const code=define(define(semSource,'CASE',which),'LONG_WAIT',edit);
        const result=await invoke(code);
        const expected=[
            [['i=0 take=1@2 give=1@2','i=1 take=1@6 give=1@3','i=2 take=0@8 give=0@4'],['i=0 take=1@2 give=1@2','i=1 take=1@6 give=1@3','i=2 take=1@7 give=1@7']],
            [['i=0 take=1@0 give=1@4','i=1 take=1@0 give=1@6','i=2 take=0@3 give=0@0'],['i=0 take=1@0 give=1@4','i=1 take=1@0 give=1@6','i=2 take=1@4 give=1@6']],
            [['i=0 take=1@0 give=1@4','i=1 take=0@3 give=0@0','protected record=2/4'],['i=0 take=1@0 give=1@4','i=1 take=1@4 give=1@4','protected record=5/10']]
        ][which][edit];
        const initial=[0,2,1][which];
        assert.ok(result.stdout.includes('initial='+initial+' sample state=2 count=0 final='+initial),result.stdout);
        for(const line of expected)assert.ok(result.stdout.includes(line),result.stdout);
        const firmware=await invoke(code,true);assert.ok(!built.has(firmware.uf2Sha256));built.add(firmware.uf2Sha256);
        console.log('PASS actual semaphore/mutex',which,edit,'and separate UF2',firmware.uf2Sha256);
    }
    assert.equal(built.size,9);assert.equal(guests.size,21);
    console.log('PASS 21 genuine worker runs and nine distinct board-target UF2 builds (physical execution not tested).');
}finally{await browser.close();}
