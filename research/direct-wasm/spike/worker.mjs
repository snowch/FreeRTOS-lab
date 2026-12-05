import {compile} from './compiler.mjs';
import binaryen from 'binaryen';

const protocolVersion = 1;
const encoder = new TextEncoder();
const MAX_SOURCE = 65536;
const MAX_EVENTS = 1024;
const MAX_SWITCHES = 4096;
const COMPILER_ID='clang-22.1.8-ca7933e47d3a3451d81e72ac174dcb5aa28b59d1/clang-wasm-0.3.0/binaryen-132.0.0';
const KERNEL_ID='FreeRTOS-Kernel/V11.2.0/0adc196d4bd52a2d91102b525b0aafc1e14a2386';
const RUNTIME_ID='direct-wasm-static-spike-v1';
let used = false;
self.onmessage = async ({data}) => {
 const {runId,source,timeSlicing=1,version} = data;
 if(used) return;
 used=true;
 let seq=0;
 const send=(type,payload)=>self.postMessage({version:protocolVersion,runId,seq:++seq,type,...payload});
 const progress=phase=>send('phase',{phase});
 try {
  if(version!==protocolVersion || typeof source!=='string' || ![0,1].includes(timeSlicing))throw Error('Invalid request');
  if(encoder.encode(source).length>MAX_SOURCE)throw Error('Source exceeds byte limit');
  const started=performance.now();
  const files = await fetch('./files.json').then(r=>{if(!r.ok)throw Error('Could not load runtime source bundle ('+r.status+')');return r.json();});
  files['app.c']=source;
  files['FreeRTOSConfig.h'] = files['FreeRTOSConfig.h'].replace('#define configUSE_TIME_SLICING 1','#define configUSE_TIME_SLICING '+timeSlicing);
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify({version,RUNTIME_ID,COMPILER_ID,KERNEL_ID,files})));
  const buildId=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  const bytes=await compile(files,progress);
  progress('instrumenting context switches');
  binaryen.setPassArgument('asyncify-imports','env.lab_swap');
  const mod=binaryen.readBinary(bytes);
  let guest;
  try {mod.runPasses(['asyncify']); if(!mod.validate())throw Error('Invalid generated WebAssembly');guest=mod.emitBinary();}
  finally { mod.dispose(); }
  progress('executing');
  const executionStarted=performance.now();
  const events=await execute(guest);
  send('result',{buildId,events,guestBytes:guest.length,buildMs:executionStarted-started,runMs:performance.now()-executionStarted,
   executionMode:'freertos-browser',timeDomain:'virtual ticks at explicit boundaries',compiler:COMPILER_ID,kernel:KERNEL_ID,runtime:RUNTIME_ID,
   config:{timeSlicing},crossOriginIsolated:self.crossOriginIsolated});
 } catch(e) {
  send('error',{message:String(e?.message??e).slice(0,32768)});
 }
};

async function execute(guest) {
 const events=[];
 const state=new Map();
 let ex,next,unwoundBuf;
 const word=(addr,i)=>new DataView(ex.memory.buffer).getUint32(addr+i*4,true);
 const key=addr=>addr+':'+word(addr,4);
 function checkBuffer(buf, phase){
  const cursor=word(buf,0),limit=word(buf,1);
  if(cursor<buf+8 || cursor>limit || limit>ex.memory.buffer.byteLength)throw Error('Asyncify stack exhausted ('+phase+')');
 }
 function checkCStack(addr, sp){
  if(sp < word(word(addr,1),1) || sp > word(addr,0))throw Error('C task stack exhausted');
 }
 const halted={};
 const inst=await WebAssembly.instantiate(guest,{env:{
   lab_swap(from,to,buf){
      if(ex.asyncify_get_state()===2){checkBuffer(buf,'rewind');ex.asyncify_stop_rewind();return;}
      checkBuffer(buf,'before unwind');unwoundBuf=buf;
      const sp=ex.__stack_pointer.value;
      if(from){
         checkCStack(from,sp);
         state.set(key(from),{sp,buf});
      }
      next=to;
      ex.asyncify_start_unwind(buf);
   },
   lab_event(kind,tick,task,value){
      if(events.length>=MAX_EVENTS)throw Error('Trace event limit exceeded');
      events.push({seq:events.length+1,kind,tick,task,value});
   },
   lab_halt(){throw halted;}
 }});
 ex=inst.instance.exports;
 let switches=0;
 try {
   ex.main();
   while(ex.asyncify_get_state()===1){
     if(++switches>MAX_SWITCHES)throw Error('Context switch limit exceeded');
     checkBuffer(unwoundBuf,'after unwind');
     ex.asyncify_stop_unwind();
     const address=next;
     const old=state.get(key(address));
     if(old){
       checkBuffer(old.buf,'before rewind');
       ex.__stack_pointer.value=old.sp;
       ex.asyncify_start_rewind(old.buf);
     } else ex.__stack_pointer.value=word(address,0);
     ex.task_entry(address);
   }
   throw Error('Task or main returned unexpectedly');
 } catch(e){if(e!==halted)throw e;}
 return events;
}
self.postMessage({type:"ready",version:protocolVersion});
