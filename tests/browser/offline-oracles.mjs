/* Explicit starter/named-edit semantic expectations for every offline lesson.
 * Independent arithmetic, expected checkpoints, and actual guest text. These
 * complement (not replace) the broader online chapter-specific test variants.
 * New lesson routes MUST add an explicit oracle here and in firmware matrix. */
import assert from 'node:assert/strict';
import {observedResponseOracle,utilizationOracle,jitterOracle} from './ch16.mjs';
import {MEMORY,memoryQueueOracle,memoryHeapOracle,fragmentOracle,memoryStackOracle} from './ch15.mjs';
import {lockOracle,retryOracle,snapshotOracle} from './ch14.mjs';
import {wakeIsrOracle,isrQueueOracle,timerRepeatOracle,timerLoadOracle,timerQueueOracle} from './ch1213.mjs';
import {inversionOracle,holdOracle,countNotifyOracle,bitNotifyOracle,eventAnyOracle,sharedFlagsOracle} from './ch1011.mjs';
import {modelOracle,updateOracle,protectionOracle,ownerOracle,binaryOracle,countingOracle,mutexOracle} from './ch89.mjs';

const rows=(r,k)=>r.events.filter(e=>e[0]===k);
const terminal=(r,expected)=>assert.deepEqual(r.events.at(-1),[100,...expected]);
const line=(r,text)=>assert(r.stdout.split('\n').includes(text),`Actual Console missing: ${text}\n${r.stdout}`);
const ACTUAL='freertos-browser',COOP='freertos-cooperative-100hz',NOSLICE='freertos-noslice-100hz',FAST='freertos-preemptive-200hz';
const values=(r,k)=>rows(r,k).map(e=>e[2]);
function periodic(r,base,period){
    const ticks=[0,4,8,12],status=Array.from({length:Math.floor(15/period)+1},(_,i)=>i*period);
    assert.deepEqual(rows(r,20),ticks.map((t,i)=>[20,i+1,t,base+i]));assert.deepEqual(rows(r,21),status.map((t,i)=>[21,i+1,t,(i+1)%2]));
    terminal(r,[4,base+3,16]);assert.equal(r.stdout,[...ticks.map((t,i)=>`Sensor reading ${i+1}: tick ${t}, value ${base+i}`),...status.map((t,i)=>`Status update ${i+1}: tick ${t}, indicator ${((i+1)%2)}`),'Capture ended at tick 16'].join('\n')+'\n');
}
function deadline(r,work){
    const releases=[0,8,16,24];assert.deepEqual(rows(r,30),releases.map((t,i)=>[30,i+1,t,t+3]));assert.deepEqual(values(r,31),releases);assert.deepEqual(values(r,32),releases.map(t=>t+work));terminal(r,[4,work,32]);
    line(r,`Completed jobs: 4; misses: ${work>3?4:0}; capture ticks: 32`);
    for(const [i,t] of releases.entries())line(r,`Job ${i+1}: release ${t}, due ${t+3}, start ${t}, completion ${t+work}, response ${work}, ${work>3?'late':'on time'}`);
}
function waiting(r,policy,work,chunk=1){
    let observed=1,finished=work;if(policy==='polling')observed=work;
    else if(policy==='cooperative'){observed=Math.min(work,Math.ceil(1/chunk)*chunk);finished+=observed<work?1:0;}
    assert.deepEqual(rows(r,50),[[50,1,0,work]]);assert.deepEqual(rows(r,51),[[51,1,finished,0]]);assert.deepEqual(rows(r,52),[[52,2,1,0]]);assert.deepEqual(rows(r,53),[[53,2,observed,0]]);terminal(r,[1,observed-1,10]);
    const unit=policy==='tasks'?'tick':'slot';assert.equal(r.stdout,(unit==='slot'?'Concept model (logical slots, not kernel ticks)\n':'')+`Conversion completed at ${unit} ${finished}\nButton pending at ${unit} 1, observed at ${unit} ${observed}\nButton observation delay: ${observed-1} ${unit}s\n`);
}
function param(r,initial){const a=[10,12,14],b=[initial,initial+5,initial+10];assert.deepEqual(rows(r,60).filter(e=>e[1]===1),a.map((v,i)=>[60,1,i*2,v]));assert.deepEqual(rows(r,60).filter(e=>e[1]===2),b.map((v,i)=>[60,2,i*3,v]));terminal(r,[6,0,10]);for(const [i,v] of b.entries())line(r,`Task B: tick ${i*3}, value ${v}`);}
function taskState(r,delay){assert.deepEqual(rows(r,63),[[63,4,0,1],[63,4,delay,2]]);terminal(r,[5,0,8]);line(r,`Worker entered delay at tick 0, continued at tick ${delay}`);}
function lifecycle(r,resume){assert.deepEqual(rows(r,63),[[63,4,0,1],[63,4,resume,2]]);assert(rows(r,41).some(e=>e[2]===resume));terminal(r,[5,0,9]);line(r,`Worker entered delay at tick 0, continued at tick ${resume}`);line(r,`Worker requested self-delete at tick ${resume}`);}
function busy(r,isBusy){assert.deepEqual(rows(r,51),[[51,1,3,0]]);assert.deepEqual(values(r,21),Array.from({length:isBusy?7:10},(_,i)=>i+(isBusy?3:0)));terminal(r,[1,0,10]);line(r,`Status updates before completion: ${isBusy?0:3}`);}
function ready(r,b){const first=b>2?2:1;assert.deepEqual(rows(r,63),[[63,first,0,1],[63,3-first,0,1]]);terminal(r,[2,2,1]);line(r,`B priority ${b}; sampled Ready at tick 0`);line(r,`First checkpoint: ${first===1?'A':'B'} at tick 0`);}
function preempt(r,work,profile){const coop=profile===COOP;for(let i=0;i<3;i++){const low=i*4,release=low+2,start=coop?Math.max(release,low+work):release;assert(rows(r,63).some(e=>e[1]===1&&e[2]===low+work&&e[3]===10*(i+1)+2));assert(rows(r,63).some(e=>e[1]===2&&e[2]===start&&e[3]===10*(i+1)+1));const response=start-release;line(r,`High job ${i+1}: release ${release}, start ${start}, finish ${start}, response ${response} tick${response===1?'':'s'}`);line(r,`Low job ${i+1}: release ${low}, start ${low}, finish ${low+work}`);}terminal(r,[3,3,12]);}
function slicing(r,b,profile){const busy=rows(r,63).filter(e=>e[3]===1);const ac=busy.filter(e=>e[1]===1),bc=busy.filter(e=>e[1]===2);assert.deepEqual(busy.map(e=>e[2]).slice().sort((a,b)=>a-b),[0,1,2,3]);if(b===3){assert.equal(ac.length,0);assert.equal(bc.length,4);}else if(profile===NOSLICE){assert(ac.length===0||bc.length===0);}else{assert(ac.length>0&&bc.length>0);}terminal(r,[ac.length,bc.length,5]);line(r,`A priority 2; B priority ${b}`);line(r,`Busy-loop checkpoints: A ${ac.length}; B ${bc.length}`);}
function quant(r,ms,profile){const rate=profile===FAST?200:100,ticks=Math.floor(ms*rate/1000);assert.deepEqual(rows(r,70),[[70,ms,0,ticks]]);terminal(r,[1,ticks,ticks+1]);line(r,`Tick rate: ${rate} Hz`);line(r,`Requested delay: ${ms} ms -> ${ticks} ticks`);}
function relative(r,absolute){const starts=absolute?[0,5,10,15]:[0,6,13,21],ends=starts.map((t,i)=>t+[1,2,3,1][i]);assert.deepEqual(values(r,31),starts);assert.deepEqual(values(r,32),ends);terminal(r,[4,0,26]);line(r,`Wait rule: ${absolute?'absolute xTaskDelayUntil':'relative vTaskDelay'}`);line(r,`Start intervals (ticks): ${absolute?'5, 5, 5':'6, 7, 8'}`);}
function late(r,work){const starts=[0,4,Math.max(8,4+work)],ends=[1,4+work,starts[2]+2];const misses=ends.filter((x,i)=>x>[3,7,11][i]).length;assert.deepEqual(values(r,31),starts);assert.deepEqual(values(r,32),ends);assert.deepEqual(rows(r,72).map(e=>e[3]),[1,Number(work<4)]);terminal(r,[3,misses,14]);line(r,`Completed jobs: 3; misses: ${misses}; capture tick: 14`);}
function wrap(r,wait){const start=250,target=(start+wait)%256;const naive=Array.from({length:13},(_,i)=>i).find(i=>(start+i)%256>=target);assert.deepEqual(rows(r,73),Array.from({length:13},(_,i)=>[73,Number((start+i)%256>=target)|(Number(i>=wait)<<1),i,(start+i)%256]));terminal(r,[naive,wait,12]);line(r,`First naive true: slot ${naive}; first safe true: slot ${wait}`);}
function milestone(r,work,profile){const coop=profile===COOP,high=[1,6,11].map((a,i)=>coop?Math.max(a,i*5+work):a),ends=high.map(t=>t+1),misses=ends.filter((x,i)=>x>[2,7,12][i]).length;assert.deepEqual(values(r,31),high);assert.deepEqual(values(r,32),ends);terminal(r,[3,misses,16]);line(r,`Completed jobs: 3; misses: ${misses}; capture tick: 16`);}
function nested(r,base){for(const [tag,b,delay,name] of [[1,10,3,'A'],[2,base,1,'B']]){const outer=b+5,scratch=outer*2,final=outer+scratch+1;assert.deepEqual(r.events.filter(e=>[75,76,77,78].includes(e[0])&&e[1]===tag),[[75,tag,0,outer],[76,tag,0,scratch],[77,tag,delay,scratch],[78,tag,delay,final]]);line(r,`${name} returned result: ${final} at tick ${delay}`);}terminal(r,[2,0,6]);}
function readyModel(r,priority){const priorities=[2,2,priority],last=[0,3,3,3],packed=2+32+256*priority;const masks=[3,3,7,2,3,0];const expected=[];for(const [d,mask] of masks.entries()){const elig=[1,2,3].filter(t=>mask&(1<<(t-1)));const choice=elig.sort((a,b)=>priorities[b-1]-priorities[a-1]||((a-last[priorities[a-1]]-1+3)%3)-((b-last[priorities[b-1]]-1+3)%3))[0]||0,p=choice?priorities[choice-1]:0,next=choice?choice%3+1:0;if(choice)last[p]=choice;expected.push([79,d,mask,packed],[80,d,choice,p],[81,d,p,next]);line(r,`Decision ${d} selected: ${['Idle','A','B','H'][choice]} p${p}; ${choice?'next scan starts '+['Idle','A','B','H'][next]:'no worker ready'}`);}assert.deepEqual(r.events.filter(e=>[79,80,81].includes(e[0])),expected);terminal(r,[6,0,5]);}
function lists(r,delay){assert.deepEqual(rows(r,63).filter(e=>e[1]===1),[[63,1,0,1],[63,1,delay,2]]);assert.deepEqual(rows(r,63).filter(e=>e[1]===2),[[63,2,0,1],[63,2,5,2]]);terminal(r,[2,10,7]);line(r,`A called delay at tick 0; resumed at tick ${delay}`);}
function copy(r,depth){const accepted=depth===2?5:7,count=depth===2?8:9;assert.deepEqual(rows(r,84).filter(e=>e[1]===102)[0],[84,102,1,10]);const rec=rows(r,84).filter(e=>e[1]>=105);assert.deepEqual(rec.map(e=>e[3]),depth===2?[10,20]:[10,20,30]);terminal(r,[count,accepted,0]);line(r,`Queue depth: ${depth}`);line(r,`Completed API calls: ${count}; successful calls: ${accepted}`);}
function block(r,wait){const ok=wait>4?1:0;const send=rows(r,83).find(e=>e[1]===203),recv=rows(r,83).find(e=>e[1]===103);assert.deepEqual(send,[83,203,ok?6:2+wait,ok]);assert.deepEqual(recv,[83,103,ok?6:8,ok]);terminal(r,[6,ok?6:4,10]);line(r,`Completed API calls: 6; successful calls: ${ok?6:4}`);}
function pressure(r,wait){const ids=wait?[1,2,3,4,5,6]:[1,2,3,5],receipts=rows(r,84).filter(e=>e[1]>=201).map(e=>e[2]);assert.deepEqual(receipts,ids);terminal(r,[13,2*ids.length,20]);line(r,`Offered 6; accepted ${ids.length}; dropped ${6-ids.length}`);line(r,`Delivered ${ids.length}; final queue count sample 0`);}
function pool(r,size){const ticks=size===1?[0,3,6,9]:[0,1,3,6];for(let i=0;i<4;i++){const id=101+2*i,slot=i%size;assert.deepEqual(rows(r,83).find(e=>e[1]===id),[83,id,ticks[i],1]);assert.deepEqual(rows(r,86).find(e=>e[1]===id),[86,id,0,slot]);assert.deepEqual(rows(r,89).find(e=>e[1]===201+2*i),[89,201+2*i,i+1,(i+1)*10+7]);}terminal(r,[16,16,20]);line(r,`Pool size: ${size}; service: 3 ticks`);line(r,`Verified distinct free slots: ${size} (all restored)`);}

// Functions accept actual result, named-edit flag and selected profile. The
// matrix compares each case's real output, source/ELF/build identity, and
// exact current-source board bytes separately.
export const OFFLINE_ORACLES={
 'first-run':(r,e)=>periodic(r,e?53:37,6),
 'two-task-timeline':(r,e)=>periodic(r,37,e?3:6),
 'meeting-deadlines':(r,e)=>deadline(r,e?5:2),
 'polling-superloop':(r,e)=>waiting(r,'polling',e?7:5),
 'nonblocking-state-machine':(r,e)=>waiting(r,'state-machine',e?7:5),
 'cooperative-dispatch':(r,e)=>waiting(r,'cooperative',5,e?4:1),
 'waiting-with-tasks':(r,e)=>waiting(r,'tasks',e?7:5),
 'task-entry-and-parameters':(r,e)=>param(r,e?40:100),
 'task-state-and-idle':(r,e)=>taskState(r,e?6:4),
 'suspend-resume-delete':(r,e)=>lifecycle(r,e?7:5),
 'busy-wait-or-block':(r,e)=>busy(r,e),
 'ready-priority-selection':(r,e)=>ready(r,e?3:1),
 'preemption-at-a-release':(r,e,p)=>preempt(r,e?1:3,p),
 'equal-priority-time-slicing':(r,e,p)=>slicing(r,e?3:2,p),
 'tick-quantization':(r,e,p)=>quant(r,e?15:25,p),
 'relative-vs-periodic':(r,e)=>relative(r,e),
 'late-periodic-job':(r,e)=>late(r,e?5:2),
 'wrap-safe-elapsed':(r,e)=>wrap(r,e?4:8),
 'scheduling-time-milestone':(r,e,p)=>milestone(r,e?1:3,p),
 'nested-calls-and-context':(r,e)=>nested(r,e?40:100),
 'ready-list-model':(r,e)=>readyModel(r,e?1:3),
 'kernel-list-selection':(r,e)=>lists(r,e?4:3),
 'queue-copy-and-capacity':(r,e)=>copy(r,e?3:2),
 'queue-block-wake-and-timeout':(r,e)=>block(r,e?2:5),
 'queue-backpressure-and-loss':(r,e)=>pressure(r,e?4:0),
 'pointer-queue-ownership':(r,e)=>pool(r,e?1:2),
 'lost-update-interleaving':(r,e)=>modelOracle(0,e?1:0)(r),
 'protect-shared-update':(r,e)=>updateOracle(0,e?1:0,3000)(r),
 'scheduler-lock-vs-interrupts':(r,e)=>protectionOracle(e?1:0,3000)(r),
 'single-owner-shared-total':(r,e)=>ownerOracle(3,3,2,e?5:3)(r),
 'binary-semaphore-signal':(r,e)=>binaryOracle(e?7:4,2)(r),
 'counting-semaphore-permits':(r,e)=>countingOracle(2,e?5:3,4,6,2)(r),
 'mutex-ownership-and-timeout':(r,e)=>mutexOracle(4,e?5:2,2,3)(r),
 'priority-inversion-comparison':(r,e)=>inversionOracle(e?2:1,3,6)(r),
 'shorten-mutex-hold':(r,e)=>holdOracle(e?0:1,4)(r),
 'notification-burst-count':(r,e)=>countNotifyOracle(3,e?0:1)(r),
 'notification-bit-flags':(r,e)=>bitNotifyOracle(e?1:3,2)(r),
 'event-group-any-or-all':(r,e)=>eventAnyOracle(e?0:1,1,5)(r),
 'event-group-shared-flags':(r,e)=>sharedFlagsOracle(e?0:1,0)(r),
 'tick-isr-wake-task':(r,e)=>wakeIsrOracle(e?1:3,2,6)(r),
 'isr-queue-deferred-work':(r,e)=>isrQueueOracle(e?3:2,3)(r),
 'one-shot-and-periodic-timers':(r,e,p)=>timerRepeatOracle(e?0:1,2,p)(r),
 'timer-callback-under-load':(r,e,p)=>timerLoadOracle(e?2:6,p)(r),
 'timer-command-queue':(r,e,p)=>timerQueueOracle(e?2:0,5,p)(r),
 'bounded-lock-cycle':(r,e)=>lockOracle(e?1:0,3,5)(r),
 'retry-with-backoff':(r,e)=>retryOracle(e?1:0,1)(r),
 'recover-from-queue-overload':(r,e)=>snapshotOracle(e?1:0,1,100)(r),
 'static-or-dynamic-queue':(r,e,p)=>{assert.equal(p,MEMORY);memoryQueueOracle(e?1:0,4)(r);},
 'bounded-heap-allocation-failure':(r,e,p)=>{assert.equal(p,MEMORY);memoryHeapOracle(e?16384:8192)(r);},
 'fragmentation-and-heap-strategies':(r,e)=>fragmentOracle(e?1:0,3)(r),
 'stack-headroom-and-watermark':(r,e,p)=>{assert.equal(p,MEMORY);memoryStackOracle(512,e?64:16)(r);},
 'observed-response-and-blocking':(r,e,p)=>{assert.equal(p,'freertos-browser');observedResponseOracle(e?2:4)(r);},
 'utilization-and-response-calculator':(r,e,p)=>{assert.equal(p,'concept-model');utilizationOracle({lc:e?3:4})(r);},
 'blocking-and-release-jitter-calculator':(r,e,p)=>{assert.equal(p,'concept-model');jitterOracle({hj:e?0:1})(r);},
};
