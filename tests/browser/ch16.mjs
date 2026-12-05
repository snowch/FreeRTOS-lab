import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readZip} from './course.mjs';
import {assertConsole,assertConsoleCleared,assertSealedOutput,showTrace,editorTools,setTheme} from './console.mjs';

const ACTUAL='freertos-browser',MODEL='concept-model';
const lessons=['observed-response-and-blocking','utilization-and-response-calculator','blocking-and-release-jitter-calculator'];
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const at=(r,row)=>{const i=r.events.indexOf(row);assert(i>=0);return i;};
const line=(r,s)=>assert(r.stdout.split('\n').includes(s),`Missing actual Console line: ${s}\n${r.stdout}`);
const editDefines=(src,edits)=>Object.entries(edits).reduce((s,[key,value])=>{const expr=new RegExp('^#define '+key+' [-]?[0-9]+$','gm');assert.equal([...s.matchAll(expr)].length,1,key);return s.replace(expr,'#define '+key+' '+value);},src);
const scenario=id=>'ch16-'+id;

// Independent exact arithmetic oracle: enumerate periodic release starts in
// a half-open workload window rather than copying the C ceiling expression.
function arrivals(period,window){assert(period>0&&window>=0);let count=0;for(let t=0;t<window;t+=period)count++;return count;}
function responseBudget({demand,blocking=0,jitter=0,deadline,higher=null}){
    const steps=[],base=demand+blocking;
    let candidate=base;
    for(let step=0;step<64;step++){
        if(candidate+jitter>deadline)return {base,candidate,nominal:candidate+jitter,passed:0,steps};
        const count=higher?arrivals(higher.period,candidate+(higher.jitter||0)):0;
        const next=base+count*(higher?.demand||0);
        steps.push({candidate,count,next});assert(next>=candidate);
        if(next===candidate)return {base,candidate,nominal:candidate+jitter,passed:1,steps};
        candidate=next;
    }
    assert.fail('Bounded monotone analytical recurrence did not terminate');
}

// Independent ideal slot dispatcher: a FIFO queue per task, cumulative
// consumed service and explicit distinct released jobs. No FreeRTOS model,
// actual kernel hooks or physical timing are inferred from this algorithm.
export function expectedUtilization({hp=5,hc=2,hd=5,lp=7,lc=4,ld=7,horizon=35}={}){
    const specs=[{period:hp,demand:hc,deadline:hd},{period:lp,demand:lc,deadline:ld}];
    const analysis=specs.map((spec,i)=>responseBudget({...spec,higher:i?specs[0]:null}));
    const jobs=[],pending=[[],[]],slots=[],ordered=[];let idle=0;
    for(let tick=0;tick<horizon;tick++){
        for(let i=0;i<2;i++)if(tick%specs[i].period===0){
            const spec=specs[i],job={id:jobs.length+1,task:i+1,release:tick,due:tick+spec.deadline,demand:spec.demand,used:0,completion:null};
            jobs.push(job);pending[i].push(job);ordered.push({type:'release',job});
        }
        const q=pending.find(q=>q.length),job=q?.[0];
        if(!job){const slot={tick,id:0,remaining:0};idle++;slots.push(slot);ordered.push({type:'slot',slot});continue;}
        job.used++;
        const slot={tick,id:job.id,remaining:job.demand-job.used};slots.push(slot);ordered.push({type:'slot',slot});
        if(job.used===job.demand){job.completion=tick+1;q.shift();ordered.push({type:'completion',job});}
    }
    const completed=jobs.filter(j=>j.completion!==null),late=completed.filter(j=>j.completion>j.due),unfinished=jobs.filter(j=>j.completion===null);
    const overdue=unfinished.filter(j=>j.due<=horizon),censored=unfinished.filter(j=>j.due>horizon);
    assert.equal(completed.length+overdue.length+censored.length,jobs.length);
    assert.equal(jobs.reduce((total,j)=>total+j.used,0)+idle,horizon);
    return {specs,analysis,numerator:hc*lp+lc*hp,denominator:hp*lp,horizon,jobs,slots,ordered,completed,late,unfinished,overdue,censored,idle};
}
export function expectedJitter({hp=5,hc=2,hd=5,hj=1,lp=8,lc=2,ld=7,lj=1,b=1}={}){
    const high={period:hp,demand:hc,deadline:hd,jitter:hj},low={period:lp,demand:lc,deadline:ld,jitter:lj,blocking:b};
    return {high,low,analysis:[responseBudget(high),responseBudget({...low,higher:high})]};
}

function taskHandle(r,tag){const mapping=rows(r,40).filter(e=>e[2]===tag);assert.equal(mapping.length,1,'Actual task mapping tag '+tag);return mapping[0][1];}
function selectedBefore(r,row,tag){const selected=r.events.slice(0,at(r,row)).filter(e=>e[0]===1).at(-1);assert(selected);assert.equal(selected[1],taskHandle(r,tag),'Recorded application operation actually selected task');}
function strictlyBefore(r,...records){for(let i=1;i<records.length;i++)assert(at(r,records[i-1])<at(r,records[i]),'Actual evidence ordering '+JSON.stringify(records));}
export function observedResponseOracle(hold=4,limit=100000){return r=>{
    assert.equal(r.kernelLinked,true);
    assert.deepEqual(rows(r,251),[[251,hold,1,3]]);
    const setup=rows(r,252);assert.equal(setup.length,1);const origin=setup[0][2];assert.deepEqual(setup,[[252,0,origin,limit]]);
    const calls=rows(r,253),returns=rows(r,254);assert.equal(calls.length,4);assert.equal(returns.length,4);
    const call=id=>calls.find(e=>e[1]===id),ret=id=>returns.find(e=>e[1]===id);
    const records=(id,start,end,wait)=>{assert.deepEqual(call(id),[253,id,origin+start,wait]);assert.deepEqual(ret(id),[254,id,origin+end,1]);selectedBefore(r,call(id),Math.floor(id/100));selectedBefore(r,ret(id),Math.floor(id/100));strictlyBefore(r,call(id),ret(id));};
    const released=rows(r,255);assert.deepEqual(released,[[255,2,origin+1,origin+1]]);selectedBefore(r,released[0],2);
    const work=rows(r,258),counter=rows(r,259);assert.equal(work.length,2);assert.equal(counter.length,1);
    const reached=work[1][3],end=work[1][2];assert([0,1].includes(reached));assert.equal(reached,limit===1?0:1,'Calibrated bounded actual diagnostic fixture');
    assert.deepEqual(work,[[258,1,origin+hold,origin+hold+1],[258,2,origin+hold+reached,reached]]);
    assert.deepEqual(counter,[[259,2,counter[0][2],reached]]);assert(counter[0][2]>=1&&counter[0][2]<=limit);if(reached)assert(counter[0][2]<limit);else assert.equal(counter[0][2],limit);
    records(101,0,0,0);records(201,1,hold,8);records(102,hold,hold+reached,0);records(202,hold,hold,0);
    const low=taskHandle(r,1),high=taskHandle(r,2);
    const state=rows(r,61);assert.deepEqual(state,[[61,low,origin+2,hold===2?1:2],[61,high,origin+2,2],[61,low,origin+9,2],[61,high,origin+9,2]]);
    const base=rows(r,256),effective=rows(r,257);
    assert.deepEqual(base,[[256,1,origin+2,1]]);assert.deepEqual(effective,[[257,1,origin+2,3]]);
    for(const x of [...state,...base,...effective,...setup])selectedBefore(r,x,3);
    for(const x of [...work,...counter])selectedBefore(r,x,2);
    strictlyBefore(r,setup[0],call(101),ret(101),released[0],call(201));
    assert(at(r,call(201))<at(r,base[0])&&at(r,base[0])<at(r,call(102)),'Inheritance sample occurs while waiter is blocked');
    strictlyBefore(r,call(102),ret(201),call(202),ret(202),work[0],work[1],counter[0]);
    assert(at(r,counter[0])<at(r,ret(102)),'Low Give return observed only after actual higher task runs');
    const switchHigh=r.events.find(e=>e[0]===1&&e[1]===high&&e[2]===origin+hold);
    assert(switchHigh);strictlyBefore(r,call(102),switchHigh,ret(201));
    const completion=rows(r,260),mutex=rows(r,261);
    assert.deepEqual(completion,reached?[[260,2,end,origin+4]]:[]);
    if(reached){selectedBefore(r,completion[0],2);strictlyBefore(r,counter[0],completion[0],ret(102));}
    assert.deepEqual(mutex,[[261,0,origin+9,1]]);
    assert.deepEqual(r.events.at(-1),[100,reached,end,origin+9]);
    const op=(name,id)=>`${name}: call ${call(id)[2]}, return ${ret(id)[2]}; success`;
    const out=[`Origin tick ${origin}; planned hold end ${origin+hold}`,
        `High release: planned ${released[0][2]}, actual ${released[0][3]}; due ${origin+4}`,
        op('Low Take',101),op('Low Give',102),op('High Take',201),op('High Give',202),
        `Observer tick ${origin+2}: Low ${hold===2?'Ready':'Blocked'}, base 1, effective 3; High Blocked`,
        `Observed High Take wait interval (ticks): ${hold-1}`,
        `High work: start ${work[0][2]}, end ${end}; target reached ${reached}; iterations ${counter[0][2]}`,
        reached?`Completion: ${end}; nominal response ${hold} ticks; actual-release response ${hold} ticks; ${hold>3?'missed deadline':'on time'}`:'Work guard reached: no complete response observation',
        'Mutex available at final sample: 1',`Capture ended at tick ${origin+9}`];
    assert.equal(r.stdout,out.join('\n')+'\n');
};}

function kernelFree(r){assert.equal(r.kernelLinked,false);assert(!r.events.some(x=>[1,40,41,42,61,90].includes(x[0])),'Model cannot invent actual task state or scheduler hooks');}
export function utilizationOracle(settings={}){return r=>{
    kernelFree(r);const x=expectedUtilization(settings);
    assert.deepEqual(rows(r,262),x.specs.map((s,i)=>[262,i+1,s.period,s.demand]));
    assert.deepEqual(rows(r,263),x.specs.map((s,i)=>[263,i+1,s.deadline,0]));
    assert.deepEqual(rows(r,264),[[264,0,x.horizon,0]]);
    assert.deepEqual(rows(r,265),[[265,0,x.numerator,x.denominator]]);
    assert.deepEqual(r.events.filter(e=>[266,267,268].includes(e[0])),x.analysis.flatMap((a,i)=>[
        ...a.steps.flatMap(s=>[[266,i+1,s.candidate,s.count],[267,i+1,s.next,0]]),[268,i+1,a.candidate,a.passed]
    ]));
    const ordered=x.ordered.flatMap(o=>o.type==='release'?[[269,o.job.id,o.job.task,o.job.release],[270,o.job.id,o.job.due,o.job.demand]]:o.type==='slot'?[[271,o.slot.tick,o.slot.id,o.slot.remaining]]:[[272,o.job.id,o.job.completion,Number(o.job.completion>o.job.due)]]);
    assert.deepEqual(r.events.filter(e=>[269,270,271,272].includes(e[0])),ordered);
    assert.deepEqual(rows(r,273),x.unfinished.map(j=>[273,j.id,j.demand-j.used,j.due<=x.horizon?1:2]));
    assert.deepEqual(rows(r,274),[[274,0,x.jobs.length,x.idle]]);
    assert.deepEqual(rows(r,275),[[275,0,x.overdue.length,x.censored.length]]);
    assert.deepEqual(rows(r,276),[[276,0,x.analysis[0].passed,x.analysis[1].passed]]);
    assert.deepEqual(r.events.at(-1),[100,x.completed.length,x.late.length,x.horizon]);
    const name=i=>i===1?'H':'L',spec=(s,i)=>`${name(i+1)}: T ${s.period}, C ${s.demand}, D ${s.deadline}`;
    const out=['Concept model: one preemptive logical core; no kernel',x.specs.map(spec).join('; '),
        `Utilization: ${x.numerator}/${x.denominator} (${x.numerator<x.denominator?'below':x.numerator===x.denominator?'equals':'above'} one-core capacity)`,
        'Fixed-priority response test (conditional on model assumptions):'];
    for(const [i,a] of x.analysis.entries()){
        const tag=name(i+1),d=x.specs[i].deadline;
        for(const step of a.steps)out.push(`${tag} candidate ${step.candidate}; higher-priority jobs ${step.count}; next ${step.next}`);
        out.push(a.passed?`${tag} test: response bound ${a.candidate} <= ${d}; passes`:`${tag} test: candidate ${a.candidate} exceeds due interval ${d}; cannot certify`);
    }
    out.push('Model slots (H/L service, . idle): '+x.slots.map(s=>s.id?name(x.jobs[s.id-1].task):'.').join(''));
    for(const j of x.jobs)out.push(`Job ${j.id} (${name(j.task)}): release ${j.release}; due ${j.due}; demand ${j.demand}; `+(j.completion!==null?`completion ${j.completion}; response ${j.completion-j.release}; ${j.completion>j.due?'late':'on time'}`:`remaining ${j.demand-j.used}; ${j.due<=x.horizon?'overdue at horizon':'unfinished, deadline beyond horizon'}`));
    out.push(`Model horizon: ${x.horizon} slots; jobs ${x.jobs.length}; completed ${x.completed.length}; completed late ${x.late.length}`,
        `Overdue unfinished: ${x.overdue.length}; censored unfinished: ${x.censored.length}; idle slots: ${x.idle}`,
        `Response test: ${x.analysis.every(a=>a.passed)?'both task tests pass':'cannot certify both tasks'}`);
    assert.equal(r.stdout,out.join('\n')+'\n');
};}
export function jitterOracle(settings={}){return r=>{
    kernelFree(r);const x=expectedJitter(settings),specs=[x.high,x.low];
    assert.deepEqual(rows(r,277),specs.map((s,i)=>[277,i+1,s.period,s.demand]));
    assert.deepEqual(rows(r,278),specs.map((s,i)=>[278,i+1,s.deadline,s.jitter]));
    assert.deepEqual(rows(r,279),[[279,2,x.low.blocking,0]]);
    assert.deepEqual(r.events.filter(e=>[280,281,282,283].includes(e[0])),x.analysis.flatMap((a,i)=>[
        ...a.steps.flatMap(s=>[[280,i+1,s.candidate,s.count],[281,i+1,s.next,0]]),[282,i+1,a.candidate,a.nominal],[283,i+1,specs[i].deadline,a.passed]
    ]));
    assert.deepEqual(rows(r,284),[[284,0,x.analysis[0].passed,x.analysis[1].passed]]);
    assert.deepEqual(r.events.at(-1),[100,x.analysis[0].passed,x.analysis[1].passed,0]);
    const name=i=>i===0?'H':'L';
    const out=['Concept model: logical response bounds, no kernel or schedule',...specs.map((s,i)=>`${name(i)}: T ${s.period}, C ${s.demand}, D ${s.deadline}, J ${s.jitter}, B ${s.blocking||0}`)];
    for(const [i,a] of x.analysis.entries()){
        for(const step of a.steps)out.push(`${name(i)} candidate ${step.candidate}; higher-priority job allowance ${step.count}; next ${step.next}`);
        out.push(`${name(i)} test: actual-release candidate ${a.candidate}; nominal allowance ${a.nominal}; deadline ${specs[i].deadline}; ${a.passed?'passes under assumptions':'cannot certify'}`);
    }
    out.push(`Workload test: ${x.analysis.every(a=>a.passed)?'both task tests pass':'cannot certify both tasks'}`,'A failed test is not an observed missed job; no schedule was run.');
    assert.equal(r.stdout,out.join('\n')+'\n');
};}

export async function runCh16Tests(browser,base){
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:820},acceptDownloads:true});
    const external=[],errors=[];
    page.on('request',r=>{const u=new URL(r.url());if(!['blob:','data:'].includes(u.protocol)&&u.pathname!=='/favicon.ico'&&(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)))external.push(u.href);});page.on('pageerror',e=>errors.push(String(e)));
    const editor=page.locator('#code'),selector=page.locator('#profile-select');
    const response=await page.request.get(new URL('assets/manifest.json',base).href);assert(response.ok());const mb=await response.body(),manifest=JSON.parse(mb),mhash=sha(mb);
    const sr=await page.request.get(new URL('assets/sources.json',base).href);assert(sr.ok());const sb=await sr.body(),sources=JSON.parse(sb);assert.equal(sha(sb),manifest.assets['sources.json'].sha256);
    let currentId,source,schema;
    const modeFor=id=>id===lessons[0]?ACTUAL:MODEL;
    const schemas=['observed-response','response-calculator','jitter-calculator'];
    const summary=()=>page.locator('#'+schema+'-summary');
    async function open(id){
        currentId=id;schema=schemas[lessons.indexOf(id)];const sc=scenario(id),mode=modeFor(id);source=sources['/'+sc+'.c'];
        await page.goto(new URL('chapters/16/'+id+'/',base).href);await page.waitForFunction(()=>document.querySelector('#status')?.innerText==='Ready');
        assert.equal(await page.locator('#scenario').inputValue(),sc);assert.equal(await editor.inputValue(),source);
        assert.deepEqual(manifest.scenarioProfiles[sc],[mode]);assert.deepEqual(await selector.locator('option').evaluateAll(es=>es.map(e=>e.value)),[mode]);assert.equal(await selector.inputValue(),mode);assert(!await page.locator('#profile-field').isVisible());
        assert.equal(manifest.pico2.scenarios[sc],mode);assert.equal(manifest.pico2.scenarioProfiles[sc],mode===ACTUAL?'actual':'model');
    }
    function identity(r,src){
        const profileId=modeFor(currentId),conf=manifest.profiles[profileId],expected={protocol:1,scenario:scenario(currentId),mode:profileId,profileId,sourceHash:sha(src),manifestHash:mhash,configHash:sha(sources[conf.configPath])};
        assert.deepEqual(r.identity,expected);assert.equal(r.buildHash,sha(JSON.stringify(expected)));assert.equal(r.sourceHash,expected.sourceHash);assert.equal(r.configHash,expected.configHash);assert.equal(r.modeToken,profileId);assert.equal(r.profileId,profileId);assert.equal(r.kernelLinked,profileId===ACTUAL);assert.equal(r.kernelRevision,profileId===ACTUAL?'0adc196d4bd52a2d91102b525b0aafc1e14a2386':null);assert.deepEqual(r.linkedObjects,conf.objects);assert.match(r.elfHash,/^[0-9a-f]{64}$/);
    }
    async function set(src){await editor.fill(src);assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}
    async function run(){await page.click('#run');await page.waitForFunction(()=>window.output!==null,{},{timeout:35000});const r=await page.evaluate(()=>window.output);await assertConsole(page,r);await showTrace(page);return r;}
    async function tableRows(id){
        const table=page.locator('#'+id);assert(await table.isVisible(),id);assert((await table.locator('caption').innerText()).length>0);
        const scroll=table.locator('xpath=..');assert.equal(await scroll.getAttribute('tabindex'),'0');assert((await scroll.getAttribute('aria-label'))?.length>0);
        return table.locator('tbody tr').evaluateAll(es=>es.map(e=>({...e.dataset})));
    }
    async function fields(values){for(const [name,value] of Object.entries(values))assert.equal(+(await summary().getAttribute('data-'+name)),value,'Summary field '+name);}
    async function viewMatches(r){
        assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);
        if(currentId===lessons[0]){
            const calls=rows(r,253),returns=rows(r,254),s=rows(r,251)[0],release=rows(r,255)[0],work=rows(r,258),guard=rows(r,259)[0],completion=rows(r,260)[0];
            const ops=await tableRows('observed-response-operation-table');
            assert.deepEqual(ops.map(x=>[253,+x.operationId,+x.callTick,+x.wait]),calls);assert.deepEqual(ops.map(x=>[254,+x.operationId,+x.returnTick,+x.success]).sort((a,b)=>a[1]-b[1]),returns.slice().sort((a,b)=>a[1]-b[1]));
            const states=await tableRows('observed-response-state-table');const handles=new Map(rows(r,40).map(e=>[e[1],e[2]]));
            assert.deepEqual(states.map(x=>[+x.taskTag,+x.tick,+x.stateCode]),rows(r,61).map(e=>[handles.get(e[1]),e[2],e[3]]));
            const priority=await tableRows('observed-response-priority-table');assert.deepEqual(priority.map(x=>[+x.tick,+x.basePriority,+x.effectivePriority]),[[rows(r,256)[0][2],rows(r,256)[0][3],rows(r,257)[0][3]]]);
            await fields({'hold-end':s[1],'release-tick':release[2],'actual-release':release[3],'due-tick':completion[3],'work-start':work[0][2],'work-end':work[1][2],reached:guard[3],iterations:guard[2],'completion-tick':completion[2],'nominal-response':completion[2]-release[2],'actual-response':completion[2]-release[3],miss:Number(completion[2]>completion[3])});
        }else{
            const util=currentId===lessons[1],k=util?266:280;
            const recurrence=await tableRows(schema+'-recurrence-table');
            assert.deepEqual(recurrence.flatMap(x=>[[k,+x.taskTag,+x.candidate,+x.arrivals],[k+1,+x.taskTag,+x.next,0]]),r.events.filter(e=>[k,k+1].includes(e[0])));
            if(util){
                const jobs=await tableRows('response-calculator-job-table'),slots=await tableRows('response-calculator-service-table');
                assert.deepEqual(jobs.flatMap(x=>[[269,+x.jobId,+x.taskTag,+x.release],[270,+x.jobId,+x.due,+x.demand]]),r.events.filter(e=>[269,270].includes(e[0])));
                assert.deepEqual(slots.map(x=>[271,+x.slot,+x.jobId,+x.remaining]),rows(r,271));
                for(const j of jobs){const id=+j.jobId,done=rows(r,272).find(e=>e[1]===id),unfinished=rows(r,273).find(e=>e[1]===id);assert(Boolean(done)!==Boolean(unfinished));if(done){assert.deepEqual([+j.completion,+j.miss],[done[2],done[3]]);assert.equal(+j.remaining,0);assert.equal(j.category,'');}else{assert.deepEqual([j.completion,j.miss],['','']);assert.deepEqual([+j.remaining,+j.category],[unfinished[2],unfinished[3]]);}}
                const results=await tableRows('response-calculator-result-table');
                for(const t of results){const tag=+t.taskTag,setting=rows(r,262).find(e=>e[1]===tag),due=rows(r,263).find(e=>e[1]===tag),res=rows(r,268).find(e=>e[1]===tag);assert.deepEqual([+t.period,+t.demand,+t.due,+t.actualCandidate,+t.pass],[setting[2],setting[3],due[2],res[2],res[3]]);}
                assert.equal(results.length,2);
                const u=rows(r,265)[0],f=rows(r,274)[0],parts=rows(r,275)[0],p=rows(r,276)[0],end=r.events.at(-1);
                await fields({numerator:u[2],denominator:u[3],'high-pass':p[2],'low-pass':p[3],'total-jobs':f[2],done:end[1],late:end[2],overdue:parts[2],censored:parts[3],'idle-slots':f[3]});
            }else{
                const result=await tableRows('jitter-calculator-result-table');
                assert.deepEqual(result.flatMap(x=>[[282,+x.taskTag,+x.actualCandidate,+x.nominalAllowance],[283,+x.taskTag,+x.due,+x.pass]]),r.events.filter(e=>[282,283].includes(e[0])));
                const p=rows(r,284)[0];await fields({'high-pass':p[2],'low-pass':p[3],certifies:p[2]*p[3]});
            }
        }
    }
    async function check(edits,oracle,{guard=false,transform=x=>x}={}){
        const src=transform(editDefines(source,edits));await set(src);const r=await run();
        assert.equal(r.status,1,JSON.stringify({currentId,edits,error:r.error,stdout:r.stdout}));assert.equal(r.error,0);assert.equal(r.truncated,false);assert(r.stepCount>0&&r.stepCount<r.stepLimit);assertSealedOutput(r);assert.equal(r.events.at(-1)[0],100);identity(r,src);oracle(r);
        assert.equal(await summary().getAttribute('data-successful-capture'),String(!guard));
        if(guard){assert.match(await page.locator('#status').innerText(),/incomplete/i);assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);assert.equal(await page.locator('#observed-response-operation-table').count(),0);assert.match(r.stdout,/guard/i);assert(!rows(r,260).length);for(const name of ['completion-tick','nominal-response','actual-response','miss'])assert.equal(await summary().getAttribute('data-'+name),'');}
        else await viewMatches(r);
        return r;
    }
    async function incomplete(src,{assertion=false,modelInvalid=false,sealFault=false}={}){
        assert.notEqual(src,source);await set(src);const r=await run();
        if(assertion||modelInvalid||sealFault){assert.equal(r.status,2,JSON.stringify(r));assert.equal(r.error,sealFault?7:modelInvalid?8:99);assert(!rows(r,100).length);if(modelInvalid){assert.equal(r.exitCode,1);assert.match(r.stdout,/Invalid bounded model inputs/);}}
        else {assert.equal(r.status,1);assert(rows(r,100).length===1);assert.match(await page.locator('#status').innerText(),/incomplete/i);}
        assert.equal(await summary().getAttribute('data-successful-capture'),'false');assert.equal(await page.locator('#trace-table tbody tr').count(),r.events.length);
        return r;
    }
    async function widths(){for(const width of [320,375,390,430,820,1440]){await page.setViewportSize({width,height:820});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+width);assert(await page.locator('#stdout').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Console wraps '+width);}await page.setViewportSize({width:390,height:820});}
    async function download(selector){const [d]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);assert.equal(await d.failure(),null);return readFile(await d.path());}
    async function exports(r){const conf=manifest.profiles[modeFor(currentId)],src=await editor.inputValue();await editorTools(page);const zip=readZip(await download('#download-bundle'));assert.equal(zip.get('main.c'),src);assert.equal(sha(zip.get(conf.configPath.slice(1))),conf.configSha256);const selected=JSON.parse(zip.get('selected-profile.json'));assert.equal(selected.configSha256,conf.configSha256);assert.equal(selected.profileId,modeFor(currentId));const trace=JSON.parse((await download('button:has-text("Export recorded trace (JSON)")')).toString('utf8'));assert.equal(trace.submittedSource,src);assert.equal(trace.submittedSourceSha256,r.sourceHash);assert.equal(trace.profileConfigSHA256,r.configHash);assert.deepEqual(trace.result,r);}
    function changed(a,b){for(const k of ['sourceHash','elfHash','buildHash','stdout'])assert.notEqual(a[k],b[k],k+' must follow real learner edit');}
    try{
        await open(lessons[0]);
        const a=await check({},observedResponseOracle(4)),b=await check({HOLD_END_TICK:2},observedResponseOracle(2));changed(a,b);
        await check({HOLD_END_TICK:3},observedResponseOracle(3));await check({HOLD_END_TICK:5},observedResponseOracle(5));
        await check({WORK_LIMIT:1},observedResponseOracle(4,1),{guard:true});await check({HOLD_END_TICK:2,WORK_LIMIT:1},observedResponseOracle(2,1),{guard:true});
        await incomplete(editDefines(source,{HOLD_END_TICK:6}),{assertion:true});
        await incomplete(editDefines(source,{WORK_LIMIT:0}),{assertion:true});
        // Mutate diagnostic checkpoints only: actual kernel/API operations
        // and final stdout remain genuine. A fabricated successful summary
        // would contradict the actual immutable switch or operation evidence.
        await incomplete(source.replace('lab_event(254, id, record->returned, record->success);','lab_event(254, id, id == 201 ? record->returned - 1 : record->returned, record->success);'));
        await incomplete(source.replace('lab_event(257, 1, sampled, effective);','lab_event(257, 1, sampled, 1);'));
        await incomplete(source.replace('lab_event(61, (unsigned)high_handle, sampled, high_state);','lab_event(61, (unsigned)high_handle, sampled, eReady);'));
        await incomplete(source.replace('lab_event(260, 2, work_end, origin + RELEASE_TICK + RELATIVE_DEADLINE);','lab_event(260, 2, work_end - 1, origin + RELEASE_TICK + RELATIVE_DEADLINE);'));
        await incomplete(source.replace('lab_event(261, 0, horizon, final_count);','lab_event(261, 0, horizon, 0);'));
        await incomplete(source.replace('lab_event(100, reached, work_end, horizon);','lab_event(100, reached, work_end, horizon + 1);'),{sealFault:true});
        const actual=await check({HOLD_END_TICK:2},observedResponseOracle(2));await exports(actual);
        // Hold a genuine actual queue object fetch for deterministic Stop,
        // then corrupt the real bytes and verify no old result survives.
        await set(source);const pattern='**/assets/'+manifest.profiles[ACTUAL].objects.find(n=>n.endsWith('queue.o'));let release,reachedFetch;
        const held=new Promise(resolve=>release=resolve),seen=new Promise(resolve=>reachedFetch=resolve);
        await page.route(pattern,async route=>{reachedFetch();await held;try{await route.continue();}catch{}});
        try{await page.click('#run');let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Actual pinned queue object request not observed')),15000);})]);}finally{clearTimeout(timer);}await page.click('#stop');assert.equal(await page.evaluate(()=>window.output),null);await assertConsoleCleared(page);}finally{release();await page.unroute(pattern);}
        await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.output),null);
        await page.route(pattern,async route=>{const reply=await route.fetch(),body=await reply.body();body[body.length-1]^=1;await route.fulfill({response:reply,body});});
        try{await page.click('#run');await page.waitForFunction(()=>window.output!==null);const result=await page.evaluate(()=>window.output);assert.match(result.error,/integrity/i);assert(!result.events);await assertConsoleCleared(page);}finally{await page.unroute(pattern);}
        await check({HOLD_END_TICK:2},observedResponseOracle(2));await widths();
        await open(lessons[1]);
        const u0=await check({},utilizationOracle()),u1=await check({LOW_DEMAND:3},utilizationOracle({lc:3}));changed(u0,u1);
        await check({LOW_DEMAND:3,LOW_DEADLINE:5},utilizationOracle({lc:3,ld:5}));
        await check({HIGH_PERIOD:6},utilizationOracle({hp:6}));
        await check({HIGH_DEMAND:3,LOW_DEMAND:5},utilizationOracle({hc:3,lc:5}));
        await check({HORIZON:7},utilizationOracle({horizon:7}));await check({HORIZON:6},utilizationOracle({horizon:6}));await check({HORIZON:1},utilizationOracle({horizon:1}));
        await check({LOW_PERIOD:10,LOW_DEMAND:6,LOW_DEADLINE:10},utilizationOracle({lp:10,lc:6,ld:10}));
        await check({HIGH_PERIOD:2,HIGH_DEMAND:2,HIGH_DEADLINE:2,HORIZON:12},utilizationOracle({hp:2,hc:2,hd:2,horizon:12}));
        await check({HIGH_DEMAND:4,HIGH_DEADLINE:3,HORIZON:17},utilizationOracle({hc:4,hd:3,horizon:17}));
        await check({HIGH_PERIOD:6,LOW_PERIOD:10,LOW_DEMAND:7,LOW_DEADLINE:10,HORIZON:60},utilizationOracle({hp:6,lp:10,lc:7,ld:10,horizon:60}));
        for(const edits of [{HIGH_PERIOD:0},{HIGH_DEMAND:0},{LOW_DEADLINE:0},{HORIZON:61},{LOW_DEMAND:8}])await incomplete(editDefines(source,edits),{modelInvalid:true});
        await incomplete(source.replace('lab_event(266, task, candidate, arrivals);','lab_event(266, task, candidate, arrivals + 1);'));
        await incomplete(source.replace('lab_event(271, slot, selected + 1, job->remaining);','lab_event(271, slot, selected + 1, job->remaining + 1);'));
        await incomplete(source.replace('lab_event(269, job_count, task, slot);','if (job_count != 2) lab_event(269, job_count, task, slot);'));
        await incomplete(editDefines(source,{HORIZON:7}).replace('lab_event(273, i + 1, job->remaining, category);','lab_event(273, i + 1, job->remaining, 3 - category);'));
        await incomplete(source.replace('lab_event(275, 0, overdue, censored);','lab_event(275, 0, overdue + 1, censored);'));
        const uRecovered=await check({LOW_DEMAND:3},utilizationOracle({lc:3}));await widths();await exports(uRecovered);
        await open(lessons[2]);
        const j0=await check({},jitterOracle()),j1=await check({HIGH_JITTER:0},jitterOracle({hj:0}));changed(j0,j1);
        await check({LOW_BLOCKING:0},jitterOracle({b:0}));await check({LOW_JITTER:0},jitterOracle({lj:0}));
        await check({HIGH_JITTER:2},jitterOracle({hj:2}));await check({LOW_BLOCKING:5,LOW_DEADLINE:4},jitterOracle({b:5,ld:4}));
        await check({HIGH_DEMAND:4,HIGH_DEADLINE:4},jitterOracle({hc:4,hd:4}));
        await check({HIGH_PERIOD:3,HIGH_DEMAND:2,HIGH_JITTER:2,HIGH_DEADLINE:3,LOW_DEMAND:1,LOW_BLOCKING:0,LOW_JITTER:0},jitterOracle({hp:3,hc:2,hj:2,hd:3,lc:1,b:0,lj:0}));
        await fields({'high-pass':0,'low-pass':1,certifies:0});
        const jitterText=await summary().innerText();
        assert(jitterText.includes('The High task fails its own nominal deadline test. A passing Low arithmetic result alone does not establish a response bound or certify the workload under these assumptions.'));
        assert(jitterText.includes('Not certified by this test'));
        assert.match(await page.locator('#jitter-calculator-result-table tbody tr[data-task-tag="1"]').innerText(),/Does not pass/);
        assert.match(await page.locator('#jitter-calculator-result-table tbody tr[data-task-tag="2"]').innerText(),/Arithmetic test passes/);
        for(const edits of [{HIGH_PERIOD:0},{HIGH_JITTER:5},{LOW_JITTER:-1},{LOW_BLOCKING:-1},{LOW_DEADLINE:9}])await incomplete(editDefines(source,edits),{modelInvalid:true});
        await incomplete(source.replace('lab_event(280, task, candidate, arrivals);','lab_event(280, task, candidate, arrivals + 1);'));
        await incomplete(source.replace('lab_event(282, task, response, nominal);','lab_event(282, task, response, nominal - 1);'));
        await incomplete(source.replace('lab_event(283, task, deadline, pass);','lab_event(283, task, deadline, 1);'));
        const invalidH=editDefines(source,{HIGH_PERIOD:3,HIGH_DEMAND:2,HIGH_JITTER:2,HIGH_DEADLINE:3,LOW_DEMAND:1,LOW_BLOCKING:0,LOW_JITTER:0});
        await incomplete(invalidH.replace('lab_event(284, 0, high_pass, low_pass);','lab_event(284, 0, 1, low_pass);').replace('lab_event(100, high_pass, low_pass, 0);','lab_event(100, 1, low_pass, 0);'));
        const recovered=await check({HIGH_JITTER:0},jitterOracle({hj:0}));await exports(recovered);
        const independent=await check({HIGH_JITTER:0},r=>{line(r,'Independent timing arithmetic probe');jitterOracle({hj:0})({...r,stdout:r.stdout.replace('Independent timing arithmetic probe\n','')});},{transform:s=>s.replace('lab_event(284, 0, high_pass, low_pass);','puts("Independent timing arithmetic probe"); lab_event(284, 0, high_pass, low_pass);')});changed(recovered,independent);
        await widths();await setTheme(page,'dark');await widths();
        await set(source+'\n#error ch16_intentional_compile_failure\n');await page.locator('#run').click();await page.waitForFunction(()=>window.output!==null);const syntax=await page.evaluate(()=>window.output);assert.equal(typeof syntax.error,'string');assert(syntax.diagnostics.some(d=>d.includes('ch16_intentional_compile_failure')));await assertConsoleCleared(page);assert(await page.locator('#compiler-diagnostics').isVisible());
        assert.deepEqual(external,[]);assert.deepEqual(errors,[]);console.log('PASS Chapter 16 actual bounded mutex response incl legitimate guard, independently enumerated logical schedules/backlog/deadlines and bounded interference/jitter recurrences with distinct whole-workload certification');
    }finally{await page.close();}
}
