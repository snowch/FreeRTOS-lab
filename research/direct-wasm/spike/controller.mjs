/* One disposable worker per build/run. Terminating it can stop even a non-yielding C loop. */
let nextRun=0;
export function startRun(source,{timeSlicing=1,timeoutMs=30000,onMessage=()=>{}}={}) {
 const worker=new Worker(new URL('./worker.bundle.mjs',import.meta.url),{type:'module'});
 const runId=++nextRun;
 let settled=false, timer, seq=0;
 let finish;
 const done=new Promise(resolve=>{finish=resolve;});
 const end=(result)=>{
  if(settled)return;
  settled=true;clearTimeout(timer);worker.terminate();finish(result);
 };
 worker.onmessage=({data})=>{
  if(data.type==="ready"){if(!settled)worker.postMessage({version:1,runId,source,timeSlicing});return;}
  if(settled||data.runId!==runId||data.version!==1||data.seq<=seq)return;
  seq=data.seq;onMessage(data);
  if(data.type==='result'||data.type==='error')end(data);
 };
 worker.onerror=e=>end({type:'error',message:e.message||'Worker failed',runId});
 timer=setTimeout(()=>end({type:'timeout',message:'Execution timed out; worker discarded',runId}),timeoutMs);
 return {runId,done,stop:()=>end({type:'stopped',runId,message:'Worker stopped'})};
}
