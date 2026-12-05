'use strict';

// All calculations use returned event tuples. The starter's application
// tags are conventions; arbitrary C edits can change them. No expected
// tick schedule, response, count or output value is embedded here.
(() => {
  const el = (tag, text = '', className) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const hex = value => '0x' + (value >>> 0).toString(16).padStart(8, '0');
  const tick = value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff;

  const STATE_NAMES = ['Running', 'Ready', 'Blocked', 'Suspended', 'Deleted', 'Invalid'];
  const REQUEST_NAMES = {1: 'Suspend request', 2: 'Resume request', 3: 'Self-delete request'};
  const REQUEST_KEYS = {1: 'suspend-request', 2: 'resume-request', 3: 'self-delete-request'};
  const MODEL_KINDS = new Set([50, 51, 52, 53, 54, 55, 73, 79, 80, 81, 90, 91, 92, 93, 99, 100, 247, 248, 249, 250, 262, 263, 264, 265, 266, 267, 268, 269, 270, 271, 272, 273, 274, 275, 276, 277, 278, 279, 280, 281, 282, 283, 284]);
  const ADDRESS_KINDS = new Set([1, 40, 41, 42, 61, 62]);

  function tagName(item, tag) {
    const labels = item.taskLabels || {};
    return Object.hasOwn(labels, String(tag)) ? labels[String(tag)] : 'Tag ' + tag;
  }

  /**
   * Attach each address-bearing record to the lifetime active at that
   * record's sequence, not a global address-to-name lookup. An immutable
   * create opens a lifetime; delete closes it. A registration annotates
   * only that lifetime and can be shown on earlier records of the same
   * lifetime. Unmatched observations remain explicitly unknown.
   */
  function traceContext(rows, item) {
    const contexts = [];
    const active = new Map(), counts = new Map(), lifetimes = [];
    let inconsistent = 0;
    if (item.mode === 'concept-model') return {contexts, lifetimes, inconsistent};
    function open(address, ordinal, known) {
      const lifetime = {address, ordinal, known, label: null, tag: null, deleted: false, invalid: false};
      lifetime.id = hex(address) + '#' + (known ? ordinal : '?');
      lifetimes.push(lifetime);
      active.set(address, lifetime);
      return lifetime;
    }
    for (const [index, [kind, address, a]] of rows.entries()) {
      if (!ADDRESS_KINDS.has(kind)) continue;
      let life = active.get(address);
      if (kind === 42) {
        if (life) { life.invalid = true; inconsistent++; }
        const ordinal = (counts.get(address) || 0) + 1;
        counts.set(address, ordinal);
        life = open(address, ordinal, true);
        life.createdSequence = index;
      } else if (!life) {
        life = open(address, 0, false);
        inconsistent++;
      }
      contexts[index] = life;
      if (kind === 40) {
        if (life.tag !== null && life.tag !== a) { life.invalid = true; life.label = null; inconsistent++; }
        else if (!life.invalid) { life.tag = a; life.label = tagName(item, a); }
      }
      if (kind === 41) {
        life.deleted = true;
        life.deletedSequence = index;
        active.delete(address);
      }
    }
    return {contexts, lifetimes, inconsistent};
  }

  function lifeLabel(life, address) {
    if (!life) return 'TCB ' + hex(address) + ' · lifetime not observed';
    const label = life.label && !life.invalid ? life.label + ' (application mapping) · ' : '';
    return label + 'TCB ' + hex(address) + ' · lifetime ' + (life.known ? life.ordinal : 'not observed');
  }

  function phaseMeaning(item, phase) {
    const scenario = item.scenario || '';
    if (item.events === 'scheduling') {
      if (scenario.endsWith('-ready-priority-selection')) return phase === 1 ? 'Worker entry' : 'Phase ' + phase;
      if (scenario.endsWith('-preemption-at-a-release')) {
        const job = Math.floor(phase / 10), stage = phase % 10;
        if (job > 0 && [1,2].includes(stage)) return 'Job ' + job + (stage === 1 ? ' start' : ' completion');
      }
      if (scenario.endsWith('-equal-priority-time-slicing')) return ['First invocation', 'Busy-loop tick sample', 'Finished'][phase] || 'Phase ' + phase;
    }
    if (item.events === 'kernel-selection') return phase === 1 ? 'Before delay' : phase === 2 ? 'Resumed after delay' : 'Phase ' + phase;
    if (item.events === 'timing' && scenario.endsWith('-scheduling-time-milestone'))
      return phase === 1 ? 'Low task start' : phase === 2 ? 'Low task completion' : 'Phase ' + phase;
    return 'Phase ' + phase;
  }

  function delayReturn(value) {
    return value === 0 ? 'pdFALSE (no positive delay)' : value === 1 ? 'pdTRUE (delay requested)' : value === 2 ? 'vTaskDelay (void)' : 'Unknown (' + value + ')';
  }

  const CONTEXT_PHASES = {75:'Outer local before nested call', 76:'Nested local before delay', 77:'Nested local after delay', 78:'Outer return result'};
  const QUEUE_OPERATIONS = {1:'Send', 2:'Receive', 3:'Peek'};
  const SYNC_OPERATIONS = {1:'Give', 2:'Take'};
  const NOTICE_APIS = {1:'Give notification',2:'Set notification bits',3:'Take notification count',4:'Wait for notification'};
  const EVENT_APIS = {2:'Set event-group bits',4:'Wait for event-group bits'};
  const LOCK_PHASES = {1:'Request / intended entry',2:'Entered after successful take (or without lock)',3:'Leave / give call',4:'Give returned / exited',5:'Take failed'};
  const PREP_PHASES = {1:'Private preparation started',2:'Private preparation ended',3:'Record committed'};
  const bitMask = value => value === undefined ? null : '0x' + value.toString(16);
  function lockPhase(tag,phase) { return tag===3 ? ({1:'Busy interval started',3:'Busy interval ended'}[phase]||'Unknown phase '+phase) : LOCK_PHASES[phase]||'Unknown phase '+phase; }
  function noticeApi(schema,op) { return (schema==='event-group'?EVENT_APIS:NOTICE_APIS)[op]||'Unknown API'; }
  function groupMatched(mask,policy,result) { return Boolean(policy&2 ? (result&mask)===mask : result&mask); }
  const TIMER_COMMANDS={1:'Start',2:'Stop'};
  const timerName=id=>'Timer '+id;
  const timerOperation=id=>timerName(Math.floor(id/100))+' operation '+id%100;
  function timerWorkPhase(tag,phase){return ({2:{1:'Callback notification call'},3:{1:'Background started',2:'Background ended'},4:{1:'Worker notification wait call',2:'Worker processing completed'}}[tag]||{})[phase]||'Unknown phase '+phase;}
  const INTERLEAVING_OPERATIONS = {1:'Read',2:'Store',3:'Indivisible modeled update',4:'Private increment',5:'Aggregate'};
  const PROTECTION_MODES = {0:'Scheduler suspended',1:'Critical region',2:'Neither'};
  function modelOperation(item, id) {
    const actor = Math.floor(id/10), operation = id%10;
    return {actor,operation,label:(actor===0?'Aggregator':tagName(item,actor))+' · '+(INTERLEAVING_OPERATIONS[operation]||'Unknown')};
  }
  function regionPhase(kind, phase, protection) {
    if (kind===91) return ({1:'Before region',2:'After region returned',3:'High checkpoint'})[phase]||'Unknown phase '+phase;
    return (protection ? {1:'Hook count just inside entry',2:'Hook count before exit'} : {1:'Recorded shared read',2:'Recorded stored value'})[phase]||'Unknown phase '+phase;
  }
  function singleOwnerName(item,id) { return tagName(item,Math.floor(id/10))+' item '+id%10; }
  function queueName(id) { return ({0:'Reading queue',1:'Free queue',2:'Ready queue'})[id] || 'Queue ' + id; }
  function decodeQueueCall(code) {
    return {queue:Math.floor(code / 1000), operation:Math.floor((code % 1000) / 100), wait:code % 100};
  }
  function operationName(item, id) { return tagName(item,Math.floor(id/100)) + ' operation ' + (id%100); }
  function modelMembership(item, mask, priorities) {
    if (!tick(mask) || mask > 7 || !tick(priorities) || priorities > 0xfff || [0,1,2].some(i=>((priorities >> (4*i)) & 15)<1 || ((priorities >> (4*i)) & 15)>3))
      return 'Invalid record (mask ' + mask + ', packed priorities ' + priorities + ')';
    const members = [];
    for (let tag = 1; tag <= 3; ++tag) {
      if (mask & (1 << (tag - 1))) members.push(tagName(item,tag) + ' (p' + ((priorities >> (4 * (tag - 1))) & 15) + ')');
    }
    return members.length ? members.join(', ') : 'None';
  }

  function formatEvent(row, trace, index, item) {
    const [kind, id, a, b] = row;
    const model = item.mode === 'concept-model';
    const time = item.events === 'ready-model' ? 'Decision ' : item.events === 'interleaving-model' ? 'Operation ' : model ? 'Slot ' : 'Tick ';
    const units = model ? 'slots' : 'ticks';
    const waiting = item.comparisonKind === 'waiting';
    const life = trace.contexts[index];
    if (model && !MODEL_KINDS.has(kind)) return ['Unrecognized model record ' + kind, 'Not decoded', 'Raw data: ' + [id, a, b].join(', ')];
    if (item.events === 'contexts' && Object.hasOwn(CONTEXT_PHASES,kind))
      return ['Application context checkpoint', time + a, tagName(item,id) + ' · ' + CONTEXT_PHASES[kind] + ': ' + b];
    if (item.events === 'ready-model') {
      if (kind === 79) return ['Model ready membership before selection', time + id, modelMembership(item,a,b)];
      if (kind === 80) return ['Model selection', time + id, tagName(item,a) + ' · priority ' + b];
      if (kind === 81) return ['Model cursor after selection', time + id, b ? 'Priority ' + a + ' · next scan starts at ' + tagName(item,b) : 'Idle fallback'];
    }
    if (item.events === 'queue') {
      const op = operationName(item,id);
      if (kind === 82) {
        const call = decodeQueueCall(b);
        return ['Queue API call checkpoint', time + a, op + ' · ' + (QUEUE_OPERATIONS[call.operation] || 'Unknown API') + ' · ' + queueName(call.queue) + ' · requested wait ' + call.wait + ' ticks'];
      }
      if (kind === 83) return ['Queue API return checkpoint', time + a, op + ' · ' + (b === 1 ? 'Success' : b === 0 ? 'Failure / timeout' : 'Unknown return ' + b)];
      if (kind === 84) return ['Application payload record', 'Not logged', op + ' · sequence ' + a + ' · value ' + b];
      if (kind === 85) return ['Queue occupancy sample after return', time + a, op + ' · ' + b + ' items'];
      if (kind === 86) return ['Application pool slot record', 'Not logged', op + ' · slot ' + b];
      if (kind === 87) return ['Queue capacity (application record)', time + a, queueName(id) + ' · ' + b + ' items'];
      if (kind === 88) return ['Observer queue occupancy sample', time + a, queueName(id) + ' · ' + b + ' items'];
      if (kind === 89) return ['Application retained payload sample', 'Not logged', op + ' · sequence ' + a + ' · value ' + b];
    }
    if (item.events === 'interleaving-model') {
      if (kind===93) return ['Model setup','Not a time sample','Initial shared value '+a+' · mode '+b];
      if (kind===91 || kind===92) return [kind===91?'Model shared value after operation':'Model local value after operation',time+a,modelOperation(item,id).label+' · '+b];
    }
    if (item.events === 'shared-update' || item.events==='context-protection') {
      const protection=item.events==='context-protection';
      if (kind===93) return ['Application setup','Not logged',protection?'Local iterations '+a+' · '+(PROTECTION_MODES[b]||'Unknown mode'):'Initial counter '+a+' · '+(b===1?'Protected':b===0?'Unprotected':'Unknown mode')];
      if (kind===94) return ['Application setup','Not logged',protection?'High release delay '+a+' ticks · capture target '+b+' ticks':'Local iterations '+a+' · High release delay '+b+' ticks'];
      if (kind===91) return ['Application outside-region checkpoint',time+a,tagName(item,id)+' · '+regionPhase(kind,b,protection)];
      if (kind===92) return ['Application within-region record','Not logged',tagName(item,id)+' · '+regionPhase(kind,a,protection)+': '+b];
    }
    if (item.events === 'single-owner') {
      if (kind===110) return ['Producer setup','Not logged',tagName(item,id)+' · items '+a+' · contribution '+b];
      if (kind===91) return ['Send call checkpoint',time+a,singleOwnerName(item,id)+' · amount '+b];
      if (kind===92) return ['Send return checkpoint',time+a,singleOwnerName(item,id)+' · '+(b===1?'Success':b===0?'Failure':'Unknown')];
      if (kind===93) return ['Successful owner receive',time+a,singleOwnerName(item,id)+' · amount '+b];
      if (kind===94) return ['Owner cumulative total',time+a,singleOwnerName(item,id)+' · total '+b];
      if (kind===96) return ['Producer private subtotal','Not logged',tagName(item,id)+' · completed items '+a+' · subtotal '+b];
      if (kind===97) return ['Observer queue count sample',time+a,b+' items'];
    }
    if (item.events === 'synchronization') {
      const op=operationName(item,id);
      if (kind===82) { const call=decodeQueueCall(b); return ['Synchronization API call',time+a,op+' · '+(SYNC_OPERATIONS[call.operation]||'Unknown API')+' · requested wait '+call.wait+' ticks']; }
      if (kind===83) return ['Synchronization API return',time+a,op+' · '+(b===1?'Success':b===0?'Failure':'Unknown return '+b)];
      if (kind===85) return ['Count sample after API return',time+a,op+' · '+b];
      if (kind===87) return ['Synchronization capacity (application record)',time+a,'Capacity '+b];
      if (kind===88) return ['Observer count sample',time+a,'Count '+b];
      if (kind===95) return ['Application record sample','Not logged',(id===0?'Final observer sample':op+' · recorded under ownership')+' · count '+a+' · checksum '+b];
    }
    if (item.events==='priority-inversion') {
      if(kind===120)return ['Application experiment setup','Not logged',(id===0?'Inversion comparison':'Mutex hold experiment')+' · mode '+a+' · delay '+b+' ticks'];
      if(kind===121)return ['Application capture setup','Not logged','Medium end target '+a+' · capture target '+b];
      if(kind===122)return ['Application resource checkpoint',time+a,tagName(item,id)+' · '+lockPhase(id,b)];
      if(kind===123)return ['Low task priority sample',time+id,'Base '+a+' · effective '+b];
      if(kind===124)return ['Application work checkpoint',time+a,tagName(item,id)+' · '+(PREP_PHASES[b]||'Unknown phase '+b)];
      if(kind===125)return ['High job release / due plan','Planned tick '+a,'Due tick '+b+' · not measured completion'];
      if(kind===126)return ['High job completion checkpoint',time+a,b===1?'On time':b===0?'Late':'Unknown'];
      if(kind===127)return ['Application record snapshot','Not logged',(id===0?'Final observer':tagName(item,id)+' commit')+' · count '+a+' · checksum '+b];
    }
    if(['notifications','event-group'].includes(item.events)) {
      const name=operationName(item,id);
      if(kind===111){const c=decodeQueueCall(b);return ['API call checkpoint',time+a,name+' · '+noticeApi(item.events,c.operation)+' · requested wait '+c.wait+' ticks'];}
      if(kind===112)return ['API return checkpoint',time+a,name+' · actual return '+(item.events==='event-group'?bitMask(b):b)];
      if(kind===113)return ['API argument record','Not logged',name+' · mask '+bitMask(a)+' · policy '+b];
      if(kind===114)return ['Successful notification value',time+a,name+' · flags '+bitMask(b)];
      if(kind===115)return ['Current event-group bits sample',time+a,(id===0?'Observer':name+' after API return')+' · '+bitMask(b)];
    }
    if(item.events==='isr-deferred'){
      const queue=item.scenario.endsWith('-isr-queue-deferred-work');
      if(kind===130)return ['Input fixture setup','Not logged','Event offset '+a+' · background end target '+b];
      if(kind===131)return ['Application capture setup','Not logged','Worker priority '+a+' · capture target '+b];
      if(kind===132)return ['Tick-hook input checkpoint',time+a,b===1?'Begin synthetic input':b===2?'End synthetic input':'Unknown phase'];
      if(kind===133)return ['ISR-safe offer checkpoint',time+a,queue?'Item '+id+' · value '+b:'Notification give (no payload)'];
      if(kind===134)return ['Queue FromISR return',time+a,'Item '+id+' · '+(b===1?'Accepted':b===0?'Rejected':'Unknown status')];
      if(kind===135)return ['Aggregate higher-priority-task-woken flag',time+a,String(b)];
      if(kind===136)return ['Task wait call',time+a,'Attempt '+id+' · requested wait '+b+' ticks'];
      if(kind===137)return ['Task wait return',time+a,'Attempt '+id+' · '+(queue?(b===1?'Success':b===0?'No item':'Unknown status'):'Returned count '+b)];
      if(kind===138)return ['Successful received payload','Not logged','Attempt '+id+' · item '+a+' · value '+b];
      if(kind===139)return ['Task processing checkpoint',time+a,'Attempt '+id+' · result '+b];
      if(kind===140)return ['Background checkpoint',time+a,b===1?'Busy interval start':b===2?'Busy interval end':'Unknown phase'];
      if(kind===141)return ['Bounded diagnostic loop record','Not logged','Iterations '+a+' · target reached '+b];
      if(kind===142)return ['Queue and burst setup','Not logged','Capacity '+a+' · offered items '+b];
      if(kind===143)return ['Final queue occupancy sample',time+a,b+' items'];
    }
    if(item.events==='software-timers'){
      if(kind===150)return ['Compiled timer profile','Not logged','Daemon priority '+a+' · command queue capacity '+b];
      if(kind===151)return ['Timer setup','Not logged',timerName(id)+' · period '+a+' ticks · '+(b===1?'Auto-reload':b===0?'One-shot':'Unknown mode')];
      if(kind===152){const call=decodeQueueCall(b);return ['Timer command call',time+a,timerOperation(id)+' · '+(TIMER_COMMANDS[call.operation]||'Unknown command')+' · requested wait '+call.wait+' ticks'];}
      if(kind===153)return ['Timer command return',time+a,timerOperation(id)+' · '+(b===1?'Accepted':b===0?'Rejected':'Unknown status')];
      if(kind===154)return ['Actual callback invocation',time+a,timerName(id)+' · '+(b===1?'Current task matched daemon handle':b===0?'Daemon handle did not match':'Unknown identity flag')];
      if(kind===155)return ['Actual active-state sample',time+a,timerName(id)+' · '+(b===1?'Active':b===0?'Inactive':'Unknown')];
      if(kind===156)return ['Nominal first-expiry plan','Planned tick '+(a+b),timerName(id)+' · start request tick '+a+' + period '+b+' · not observed expiry'];
      if(kind===157)return ['Application deferred-work checkpoint',time+a,tagName(item,id)+' · '+timerWorkPhase(id,b)];
      if(kind===158)return ['Application notification return',time+a,tagName(item,id)+' · '+(id===2?'Give status ':'Returned count ')+b];
      if(kind===159)return ['Bounded diagnostic loop record','Not logged','Iterations '+a+' · target reached '+b];
    }
    if(item.events==='liveness-locks'){
      if(kind===160)return ['Lock-order fixture setup','Not logged',(id===0?'Opposite':'Common')+' · A second wait '+a+' · B second wait '+b];
      if(kind===161){const c=decodeQueueCall(b);return ['Resource API argument record','Not logged',operationName(item,id)+' · R'+a+' · '+(c.operation===1?'Take':c.operation===2?'Give':'Unknown API')+' · wait '+c.wait];}
      if(kind===162)return ['Resource API call checkpoint',time+a,operationName(item,id)];
      if(kind===163)return ['Resource API return checkpoint',time+a,operationName(item,id)+' · '+recordedStatus(b,'Success','Failure')];
      if(kind===164)return ['Actual availability sample',time+a,'R'+id+' · count '+b];
      if(kind===165)return ['Job-result checkpoint',time+a,tagName(item,id)+' · '+recordedStatus(b,'Both resources acquired','Abandoned')];
    }
    if(item.events==='liveness-retry'){
      if(kind===170)return ['Retry policy setup','Not logged','Mode '+id+' · retry gap '+a+' · window '+b];
      if(kind===171)return ['Aggregate actual retry calls','First / last tick '+a+' / '+b,tagName(item,id)];
      if(kind===172)return ['Aggregate actual retry returns',time+a,tagName(item,id)+' · attempts '+b];
      if(kind===173)return ['Aggregate retry outcome','Not logged','Consumed '+a+' · completed window '+b];
      if(kind===174)return ['Signal producer checkpoint',time+a,tagName(item,id)+' · '+(b===1?'Start':b===2?'Give call':'Unknown phase')];
      if(kind===175)return ['Signal Give return',time+a,recordedStatus(b,'Success','Failure')];
      if(kind===176)return ['Actual signal count sample',time+a,'Count '+b];
      if(kind===177)return ['Retry exit checkpoint',time+a,'Attempt ceiling '+b];
    }
    if(item.events==='snapshot-overload'){
      if(kind===180)return ['Snapshot fixture setup','Not logged',(id===0?'Drop newest':'Overwrite latest')+' · producer gap '+a+' · reading base '+b];
      if(kind===181)return ['Snapshot offer call',time+a,'Sequence '+id+' · offered value '+b];
      if(kind===182)return ['Snapshot offer return',time+a,'Sequence '+id+' · '+recordedStatus(b,'Accepted','Rejected')];
      if(kind===183)return ['Snapshot receive call',time+a,'Attempt '+id+' · wait '+b];
      if(kind===184)return ['Snapshot receive return',time+a,'Attempt '+id+' · '+recordedStatus(b,'Success','No item')];
      if(kind===185)return ['Successful received payload','Not logged','Attempt '+id+' · sequence '+a+' · value '+b];
      if(kind===186)return ['Display update checkpoint',time+a,'Attempt '+id+' · missing before '+b];
      if(kind===187)return ['Actual queue count sample',time+a,'Count '+b];
      if(kind===188)return ['Known fixture gap total','Not logged','Offered '+a+' · missing '+b];
      if(kind===189)return ['Final displayed snapshot','Not logged','Sequence '+a+' · value '+b];
    }
    if (item.events === 'memory-queue' || item.events === 'memory-heap' || item.events === 'memory-stack') {
      const label = {
        230: 'Queue allocation setup (mode / depth / item bytes)',
        231: 'Queue storage sizes (mode / payload bytes / StaticQueue_t bytes)',
        232: 'Heap API sample (stage / free bytes / minimum-ever bytes)',
        233: 'Send result (sequence / value / success)',
        234: 'Received payload (ordinal / sequence / value)',
        235: 'Receive result (ordinal / success / reserved)',
        236: 'Queue cleanup diagnostic (reserved / count before delete / malloc-failed hooks)',
        237: 'Heap allocation setup (block bytes / attempt limit / recovery bytes)',
        238: 'Allocation attempt (ordinal / requested bytes / success)',
        239: 'Allocated endpoint values (ordinal / first byte / last byte)',
        240: 'Post-release heap sample (ordinal / free bytes / minimum-ever bytes)',
        241: 'Allocation stop diagnostic (reserved / malloc-failed hooks / guard)',
        242: 'Recovery endpoints (reserved / first byte / last byte)',
        243: 'Heap statistics (phase / largest free block bytes / total free bytes)',
        244: 'Stack setup (requested words / local elements / word bytes)'
      }[kind];
      if(label)return [label,'Not logged',[id,a,b].join(' / ')];
      if(kind===245)return ['Checked local work',time+a,tagName(item,id)+' · checksum '+b];
      if(kind===246)return ['Stack high-water mark',time+a,'Sample '+id+' · '+b+' minimum unused words'];
    }
    if(item.events==='fragmentation-model'){
      if(kind===247)return ['Model setup','Not a time sample','Release pattern '+id+' · request '+a+' logical slots · capacity '+b];
      if(kind===248)return ['Model slot record','Phase '+id,'Slot '+a+' · group '+b];
      if(kind===249)return ['Model free-space summary','Phase '+id,a+' free slots · largest contiguous run '+b];
      if(kind===250)return ['Model placement result','Not a time sample','Requested '+id+' · success '+a+' · start/sentinel '+b];
      if(kind===100)return ['Model completion marker','Not a time sample','Result '+id+' · remaining free slots '+a+' · phases '+b];
    }
    if(item.events==='observed-response'){
      if(kind===251)return ['Fixture settings','Not logged','Planned hold end offset '+id+' · release offset '+a+' · relative deadline '+b+' ticks'];
      if(kind===252)return ['Origin and diagnostic limit',time+a,'Iteration limit '+b];
      if(kind===253||kind===254)return [kind===253?'Mutex API call':'Mutex API return',time+a,operationName(item,id)+' · '+(id%100===1?'Take':'Give')+' · '+(kind===253?'Wait '+b+' ticks':recordedStatus(b,'Success','Failure'))];
      if(kind===255)return ['Planned and actual release',time+b,tagName(item,id)+' · planned tick '+a];
      if(kind===256||kind===257)return [kind===256?'Base priority sample':'Effective priority sample',time+a,tagName(item,id)+' · priority '+b];
      if(kind===258)return [id===1?'Synthetic work start':'Synthetic work end',time+a,id===1?'Target tick '+b:'Target check reached '+b];
      if(kind===259)return ['Diagnostic iteration guard','Not logged','Iterations '+a+' · target reached '+b];
      if(kind===260)return ['Observed completion',time+a,'Planned due tick '+b];
      if(kind===261)return ['Final mutex count sample',time+a,'Available count '+b];
    }
    if(item.events==='response-calculator'||item.events==='jitter-calculator'){
      const jitter=item.events==='jitter-calculator';
      const task=tagName(item,id);
      if(kind===262||kind===277)return ['Model task settings','Not a time sample',task+' · period '+a+' · demand '+b+' slots'];
      if(kind===263||kind===278)return ['Model deadline and jitter settings','Not a time sample',task+' · deadline '+a+(jitter?' · jitter '+b:'')];
      if(kind===264)return ['Model horizon','Not a time sample',a+' logical slots'];
      if(kind===265)return ['Computed utilization fraction','Not a time sample',a+' / '+b];
      if([266,280].includes(kind))return ['Recurrence input','Not a time sample',task+' · candidate '+a+' · higher-priority allowance '+b];
      if([267,281].includes(kind))return ['Recurrence next candidate','Not a time sample',task+' · '+a+' slots'];
      if(kind===268)return ['Recurrence final candidate','Not a time sample',task+' · '+a+' slots · test pass '+b];
      if(kind===269)return ['Model job release','Slot '+b,'Job '+id+' · '+tagName(item,a)];
      if(kind===270)return ['Model job settings','Not a time sample','Job '+id+' · due slot '+a+' · demand '+b+' slots'];
      if(kind===271)return ['Model unit service','Slot '+id,a?'Job '+a+' · remaining '+b:'Idle'];
      if(kind===272)return ['Model job completion','Slot '+a,'Job '+id+' · completed late '+b];
      if(kind===273)return ['Unfinished model job','Not a time sample','Job '+id+' · remaining '+a+' · category '+b];
      if(kind===274)return ['Model totals','Not a time sample','Jobs '+a+' · idle slots '+b];
      if(kind===275)return ['Model unfinished totals','Not a time sample','Due '+a+' · due later '+b];
      if(kind===276||kind===284)return ['Model test outcome','Not a time sample','High pass '+a+' · Low pass '+b];
      if(kind===279)return ['Hypothetical blocking allowance','Not a time sample',task+' · '+a+' slots'];
      if(kind===282)return ['Calculated allowances','Not a time sample',task+' · actual-release candidate '+a+' · nominal allowance '+b];
      if(kind===283)return ['Conditional test outcome','Not a time sample',task+' · due allowance '+a+' · pass '+b];
      if(jitter&&kind===100)return ['Model completion marker','Not a time sample','High pass '+id+' · Low pass '+a];
    }
    switch (kind) {
      case 1: return ['Kernel switch-in hook', time + a, lifeLabel(life, id) + ' · effective priority ' + b];
      case 2: return ['Application receive', 'Not logged', 'Tag ' + id + ' · count ' + a + ' · value ' + b];
      case 3: return ['Application send attempt', 'Not logged', 'Tag ' + id + ' · count ' + a + ' · value ' + b];
      case 10: return ['Application checkpoint', time + b, 'Checkpoint ' + a + ' · tag ' + id];
      case 11: return ['Application timer-hook checkpoint', time + a, 'mcause ' + hex(b) + ' · tag ' + id];
      case 12: return ['Application ISR notification', 'Not logged', 'Higher-priority task woken flag ' + a + ' · tag ' + id + ' · reserved ' + b];
      case 20: return ['Sensor-reading checkpoint', time + a, 'Ordinal ' + id + ' · value ' + b];
      case 21: return ['Status checkpoint', time + a, 'Ordinal ' + id + ' · value ' + b];
      case 30: return item.events === 'timing' ? ['Planned release and due (application record)', 'Planned tick ' + a, 'Job ' + id + ' · due tick ' + b + ' · not an observed release'] : ['Job release checkpoint', time + a, 'Job ' + id + ' · due tick ' + b];
      case 31: return ['Job start checkpoint', time + a, 'Job ' + id];
      case 32: return ['Job completion checkpoint', time + a, 'Job ' + id];
      case 40: return ['Application task-handle mapping', 'Not logged', lifeLabel(life, id) + ' → ' + tagName(item, a)];
      case 41: return ['Kernel delete hook', time + a, lifeLabel(life, id) + ' · priority ' + b];
      case 42: return ['Kernel create hook', time + a, lifeLabel(life, id) + ' · priority ' + b];
      case 50: return [waiting ? 'Wait start checkpoint' : 'Conversion start checkpoint', time + a, tagName(item, id) + (waiting ? ' · configured wait ' : ' · configured conversion/work duration ') + b + ' ' + units];
      case 51: return [waiting ? 'Wait completion checkpoint' : 'Conversion completion checkpoint', time + a, tagName(item, id)];
      case 52: return ['Synthetic button pending', time + a, tagName(item, id) + (model ? ' · synthetic model input, not an interrupt' : ' · synthetic input, not a separate button/peripheral IRQ')];
      case 53: return ['Button observation checkpoint', time + a, tagName(item, id)];
      case 54: return ['Model dispatch / poll', time + a, tagName(item, id) + ' · modeled duration ' + b + ' slots'];
      case 55: return ['Model state transition', time + a, tagName(item, id) + ' → ' + (b === 1 ? 'WAITING' : b === 2 ? 'DONE' : 'State ' + b)];
      case 60: return ['Accumulator checkpoint', time + a, tagName(item, id) + ' · value ' + b];
      case 61: return ['Application state sample (eTaskGetState)', time + a, lifeLabel(life, id) + ' · ' + (STATE_NAMES[b] || 'Unknown (' + b + ')')];
      case 62: return ['Application action request', time + a, lifeLabel(life, id) + ' · ' + (REQUEST_NAMES[b] || 'Request ' + b)];
      case 63: return ['Worker checkpoint', time + a, tagName(item, id) + ' · ' + phaseMeaning(item, b)];
      case 70: return ['Tick conversion (application record)', time + a, 'Requested ' + id + ' ms · converted ' + b + ' ticks'];
      case 71: return ['Delay API call checkpoint', time + a, 'Job ' + id + ' · requested wake target tick ' + b];
      case 72: return ['Delay API return checkpoint', time + a, 'Job ' + id + ' · ' + delayReturn(b)];
      case 73: return ['Model counter sample', time + a, 'Counter ' + b + ' · naive test: ' + Boolean(id&1) + ' · modular test: ' + Boolean(id&2)];
      case 74: return ['Planned release (application record)', 'Planned tick ' + a, 'Job ' + id + ' · not an observed release'];
      case 90: return ['Capture sealed', time + a, 'Ordinary trace recording ends here; later output is not part of the trace'];
      case 99: return [model ? 'Model assertion or trap marker' : 'Application assertion or trap marker', 'Not logged', 'Code/line ' + a + ' · tag ' + id + ' · extra ' + b];
      case 100: return [model ? 'Model completion marker' : 'Application completion marker', time + b, 'Value A ' + id + ' · value B ' + a];
      default: return ['Unrecognized event ' + kind, 'Not decoded', 'Raw data: ' + [id, a, b].join(', ')];
    }
  }

  function captureHorizon(rows, data, skipped = 0, allowZero = false) {
    const marker = rows.at(-1);
    if (data.status !== 1 || data.error || data.truncated || skipped ||
        !marker || marker[0] !== 100 || !tick(marker[3]) || (!allowZero && marker[3] === 0) ||
        rows.filter(row => row[0] === 100).length !== 1) return null;
    return marker[3];
  }

  function observations(rows, data, skipped = 0) {
    const horizon = captureHorizon(rows, data, skipped);
    const sensor = rows.filter(row => row[0] === 20 && tick(row[2]));
    const status = rows.filter(row => row[0] === 21 && tick(row[2]));
    const markerCount = horizon === null ? null : rows.at(-1)[1];
    const successfulCapture = horizon !== null && sensor.length > 0 &&
      sensor.length === markerCount && new Set(sensor.map(row => row[1])).size === sensor.length &&
      [...sensor, ...status].every(row => row[2] <= horizon);
    return {horizon, sensor, status, markerCount, successfulCapture};
  }

  function deadlineJobs(rows, data, skipped = 0) {
    const horizon = captureHorizon(rows, data, skipped);
    const jobs = new Map();
    rows.forEach((row, sequence) => {
      const [kind, id, time, extra] = row;
      if (![30, 31, 32].includes(kind)) return;
      if (!jobs.has(id)) jobs.set(id, {id, invalid: false});
      const job = jobs.get(id);
      const field = kind === 30 ? 'release' : kind === 31 ? 'start' : 'completion';
      if (job[field] !== undefined || !tick(time)) job.invalid = true;
      else {
        job[field] = time;
        job[field + 'Sequence'] = sequence;
        if (kind === 30) job.due = extra;
      }
      if (kind === 30 && (!tick(extra) || extra < time)) job.invalid = true;
    });
    const result = [...jobs.values()].map(job => {
      const {release, start, completion, due} = job;
      const complete = !job.invalid && tick(release) && tick(start) && tick(completion) &&
        tick(due) && release <= start && start <= completion &&
        job.releaseSequence < job.startSequence && job.startSequence < job.completionSequence &&
        (horizon === null || completion <= horizon);
      return {
        ...job, complete,
        response: complete ? completion - release : null,
        missed: complete ? completion > due : null
      };
    });
    const completed = result.filter(job => job.complete);
    const markerCount = horizon === null ? null : rows.at(-1)[1];
    const successfulCapture = horizon !== null && result.length > 0 &&
      completed.length === result.length && completed.length === markerCount;
    return {
      jobs: result, completed, misses: completed.filter(job => job.missed).length, horizon, markerCount,
      successfulCapture, throughput: successfulCapture ? completed.length / horizon : null
    };
  }

  function metric(list, label, value) {
    const item = el('div', '', 'metric');
    item.append(el('dt', label), el('dd', String(value)));
    list.append(item);
  }

  function renderPeriodic(container, rows, data, skipped) {
    const {horizon, sensor, status, markerCount, successfulCapture} = observations(rows, data, skipped);
    const section = el('section', '', 'observation-section');
    section.id = 'periodic-summary';
    section.dataset.firstReading = sensor.length ? String(sensor[0][3]) : '';
    section.dataset.sensorTicks = sensor.map(row => row[2]).join(',');
    section.dataset.statusTicks = status.map(row => row[2]).join(',');
    section.dataset.sensorCount = String(sensor.length);
    section.dataset.statusCount = String(status.length);
    section.dataset.horizon = horizon === null ? '' : String(horizon);
    section.dataset.successfulCapture = String(successfulCapture);
    section.append(el('h3', 'Observed periodic activity'));
    const summary = el('dl', '', 'metrics');
    metric(summary, 'First sensor reading', sensor.length ? sensor[0][3] : 'Not recorded');
    metric(summary, 'Sensor ticks', sensor.length ? sensor.map(row => row[2]).join(', ') : 'Not recorded');
    metric(summary, 'Status ticks', status.length ? status.map(row => row[2]).join(', ') : 'Not recorded');
    metric(summary, 'Capture horizon', horizon === null ? 'Not completed' : horizon + ' ticks');
    section.append(summary);
    if (!successfulCapture) section.append(el('p',
      'Only observed checkpoints are listed; this capture is incomplete or inconsistent with its application marker.' +
      (markerCount !== null ? ' The marker declares ' + markerCount + ' readings; ' + sensor.length + ' were recorded.' : ''),
      'result-note error'));
    container.append(section);
  }

  function renderDeadlines(container, rows, data, skipped) {
    const stats = deadlineJobs(rows, data, skipped);
    const section = el('section', '', 'observation-section');
    section.id = 'deadline-summary';
    section.dataset.completeJobs = String(stats.completed.length);
    section.dataset.misses = String(stats.misses);
    section.dataset.horizon = stats.horizon === null ? '' : String(stats.horizon);
    section.dataset.successfulCapture = String(stats.successfulCapture);
    if (stats.throughput !== null) section.dataset.throughput = String(stats.throughput);
    section.append(el('h3', 'Job results'));
    const summary = el('dl', '', 'metrics');
    metric(summary, 'Completed jobs', stats.completed.length);
    metric(summary, 'Misses', stats.misses);
    metric(summary, 'Capture horizon', stats.horizon === null ? 'Not completed' : stats.horizon + ' ticks');
    metric(summary, 'Observed throughput', stats.throughput === null
      ? 'Not calculated for incomplete capture'
      : stats.completed.length + '/' + stats.horizon + ' = ' + Number(stats.throughput.toFixed(6)) + ' jobs/tick');
    section.append(summary);
    section.append(el('p', 'Response = completion − release. Miss = completion > due tick. Completion exactly at the due tick is on time.', 'hint'));
    if (!stats.successfulCapture) section.append(el('p',
      'This capture is incomplete or has unmatched job records. Only valid observed release/start/completion triples count as completed jobs; no successful-capture throughput is reported.' +
      (stats.markerCount !== null ? ' The marker declares ' + stats.markerCount + ' jobs; ' + stats.completed.length + ' valid complete jobs were recorded.' : ''),
      'result-note error'));
    if (stats.jobs.length) {
      const table = el('table');
      table.id = 'deadline-table';
      table.append(el('caption', 'Observed job records, in first-record order.'));
      const thead = el('thead'), header = el('tr');
      for (const title of ['Job', 'Release tick', 'Due tick', 'Start tick', 'Completion tick', 'Response (ticks)', 'Outcome']) {
        const th = el('th', title);
        th.scope = 'col';
        header.append(th);
      }
      thead.append(header);
      table.append(thead);
      const body = el('tbody');
      for (const job of stats.jobs) {
        const tr = el('tr');
        Object.assign(tr.dataset, {
          jobId: String(job.id),
          releaseTick: job.release === undefined ? '' : String(job.release),
          dueTick: job.due === undefined ? '' : String(job.due),
          startTick: job.start === undefined ? '' : String(job.start),
          completionTick: job.completion === undefined ? '' : String(job.completion),
          responseTicks: job.response === null ? '' : String(job.response),
          missed: job.missed === null ? '' : String(job.missed),
          state: job.complete ? 'complete' : 'incomplete'
        });
        const outcome = job.complete ? (job.missed ? 'Missed' : 'On time') : 'Incomplete / invalid';
        const outcomeCell = el('td', outcome, job.complete && job.missed ? 'missed' : '');
        [job.id, job.release, job.due, job.start, job.completion, job.response]
          .forEach(value => tr.append(el('td', value === undefined || value === null ? '—' : String(value))));
        tr.append(outcomeCell);
        body.append(tr);
      }
      table.append(body);
      const wrap = el('div', '', 'table-scroll job-scroll');
      wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Scrollable job results table');
      wrap.append(table);
      section.append(el('p', 'Scroll the table horizontally to see every column.', 'hint'), wrap);
    }
    container.append(section);
  }

  function comparisonObservations(rows, data, item, skipped = 0) {
    const horizon = captureHorizon(rows, data, skipped);
    const waiting = item.comparisonKind === 'waiting';
    function single(kind) {
      const matches = rows.map((row, index) => ({row, index})).filter(entry => entry.row[0] === kind);
      return matches.length === 1 && tick(matches[0].row[2]) ? matches[0] : null;
    }
    function pair(start, end) {
      return Boolean(start && end && start.row[1] === end.row[1] &&
        end.index > start.index && end.row[2] >= start.row[2] &&
        (horizon === null || end.row[2] <= horizon));
    }
    const start = single(50), completion = single(51), pending = single(52), observed = single(53);
    const conversion = pair(start, completion);
    const input = pair(pending, observed);
    const delay = input ? observed.row[2] - pending.row[2] : null;
    const waitTicks = conversion ? completion.row[2] - start.row[2] : null;
    const status = rows.filter(row => row[0] === 21 && tick(row[2]));
    const statusBeforeCompletion = conversion ? rows.slice(0, completion.index).filter(row => row[0] === 21 && tick(row[2]) && row[2] < completion.row[2]).length : null;
    let consistent = horizon !== null && rows.at(-1)[1] === 1 && conversion;
    if (waiting) consistent = consistent && status.every(row => row[2] <= horizon);
    else consistent = consistent && input && rows.at(-1)[2] === delay;
    return {
      horizon, successfulCapture: Boolean(consistent), start: start?.row[2] ?? null,
      completion: completion?.row[2] ?? null, pending: pending?.row[2] ?? null,
      observed: observed?.row[2] ?? null, delay, waitTicks, status, statusBeforeCompletion
    };
  }

  function datasetValues(node, values) {
    for (const [key, value] of Object.entries(values))
      node.dataset[key] = value === null || value === undefined ? '' : String(value);
  }

  function renderComparison(container, rows, data, item, skipped) {
    const stats = comparisonObservations(rows, data, item, skipped);
    const model = item.mode === 'concept-model';
    const waiting = item.comparisonKind === 'waiting';
    const unit = model ? 'slots' : 'ticks';
    const show = value => value === null ? 'Not recorded' : String(value);
    const section = el('section', '', 'observation-section');
    section.id = 'comparison-summary';
    datasetValues(section, {
      startTime: stats.start, completionTime: stats.completion, pendingTime: stats.pending,
      observedTime: stats.observed, delay: stats.delay, horizon: stats.horizon,
      timeUnit: unit, successfulCapture: stats.successfulCapture, waitTicks: stats.waitTicks,
      statusTicks: stats.status.map(row => row[2]).join(','), statusBeforeCompletion: stats.statusBeforeCompletion
    });
    section.append(el('h3', waiting ? 'Observed waiting comparison' : 'Observed comparison'));
    const summary = el('dl', '', 'metrics');
    if (waiting) {
      metric(summary, 'Wait start tick', show(stats.start));
      metric(summary, 'Wait completion tick', show(stats.completion));
      metric(summary, 'Wait ticks', show(stats.waitTicks));
      metric(summary, 'Status ticks', stats.status.length ? stats.status.map(row => row[2]).join(', ') : 'None recorded');
      metric(summary, 'Status checkpoints before completion', show(stats.statusBeforeCompletion));
    } else {
      metric(summary, 'Conversion start', stats.start === null ? 'Not recorded' : stats.start + ' ' + unit);
      metric(summary, 'Conversion completion', stats.completion === null ? 'Not recorded' : stats.completion + ' ' + unit);
      metric(summary, 'Button pending', stats.pending === null ? 'Not recorded' : stats.pending + ' ' + unit);
      metric(summary, 'Button observed', stats.observed === null ? 'Not recorded' : stats.observed + ' ' + unit);
      metric(summary, 'Observation delay', stats.delay === null ? 'Not established' : stats.delay + ' ' + unit);
    }
    metric(summary, 'Capture horizon', stats.horizon === null ? 'Not completed' : stats.horizon + ' ' + unit);
    section.append(summary);
    if (!waiting) section.append(el('p', 'Observation delay = recorded observation time − recorded pending time. The input is synthetic, not a measured interrupt.', 'hint'));
    else section.append(el('p', 'A status checkpoint strictly before the wait completion tick is counted as before completion. Same-tick ordering is shown separately in Recorded events.', 'hint'));
    if (model) section.append(el('p', 'Logical slots follow the original C model rules. These are not FreeRTOS scheduler measurements.', 'hint'));
    if (!stats.successfulCapture) section.append(el('p', 'Capture is incomplete or its records disagree with the completion marker; only matched observed records are shown.', 'result-note error'));
    container.append(section);
  }

  function makeTable(id, caption, headers, label) {
    const table = el('table');
    table.id = id;
    table.append(el('caption', caption));
    const thead = el('thead'), header = el('tr');
    for (const title of headers) {
      const th = el('th', title);
      th.scope = 'col';
      header.append(th);
    }
    thead.append(header);
    table.append(thead);
    const body = el('tbody');
    table.append(body);
    const wrap = el('div', '', 'table-scroll observation-table');
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', label);
    wrap.append(table);
    return {body, wrap};
  }

  function appendRow(body, values, dataset) {
    const tr = el('tr');
    datasetValues(tr, dataset);
    values.forEach(value => tr.append(el('td', value === null || value === undefined ? '—' : String(value))));
    body.append(tr);
  }

  function renderAccumulators(container, rows, data, item, skipped) {
    const horizon = captureHorizon(rows, data, skipped);
    const entries = rows.map((row, index) => ({row, index})).filter(entry => entry.row[0] === 60 && tick(entry.row[2]));
    const groups = new Map();
    for (const {row} of entries) {
      if (!groups.has(row[1])) groups.set(row[1], []);
      groups.get(row[1]).push(row);
    }
    const successfulCapture = horizon !== null && entries.length > 0 && entries.length === rows.at(-1)[1] && entries.every(entry => entry.row[2] <= horizon);
    const section = el('section', '', 'observation-section');
    section.id = 'accumulator-summary';
    datasetValues(section, {horizon, successfulCapture, checkpointCount: entries.length});
    section.append(el('h3', 'Observed accumulators'));
    const summary = el('dl', '', 'metrics');
    for (const [tag, records] of groups) {
      metric(summary, tagName(item, tag) + ' values', records.map(row => row[3]).join(', '));
      metric(summary, tagName(item, tag) + ' ticks', records.map(row => row[2]).join(', '));
    }
    metric(summary, 'Capture horizon', horizon === null ? 'Not completed' : horizon + ' ticks');
    section.append(summary);
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete; only observed accumulator checkpoints are shown.', 'result-note error'));
    const table = makeTable('accumulator-table', 'Accumulator checkpoints in capture order.', ['Task', 'Tick', 'Value'], 'Scrollable accumulator checkpoints');
    for (const {row, index} of entries)
      appendRow(table.body, [tagName(item, row[1]), row[2], row[3]], {taskTag: row[1], tick: row[2], value: row[3], sequence: index + 1});
    section.append(table.wrap);
    container.append(section);
  }

  function renderLifecycle(container, rows, data, trace, skipped) {
    const horizon = captureHorizon(rows, data, skipped);
    const samples = rows.map((row, index) => ({row, index})).filter(entry => entry.row[0] === 61);
    const actions = rows.map((row, index) => ({row, index})).filter(entry => [41, 42, 62].includes(entry.row[0]));
    const successfulCapture = horizon !== null && !trace.inconsistent && samples.length > 0 && samples.length === rows.at(-1)[1] &&
      samples.every(({row, index}) => Boolean(trace.contexts[index]?.known && !trace.contexts[index]?.invalid && STATE_NAMES[row[3]] && tick(row[2]) && row[2] <= horizon));
    const section = el('section', '', 'observation-section');
    section.id = 'lifecycle-summary';
    datasetValues(section, {horizon, successfulCapture, sampledStates: samples.length, lifetimeCount: trace.lifetimes.length});
    section.append(el('h3', 'Sampled task states'));
    section.append(el('p', 'Each row is a recorded eTaskGetState sample at a particular tick, not a continuous task-state history. Task labels come from application mappings; lifetime numbers follow kernel create/delete sequence.', 'hint'));
    if (horizon !== null) section.append(el('p', 'Capture horizon: ' + horizon + ' ticks.', 'hint'));
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete or has unmatched lifetime/state records. Unknown identities are not inferred.', 'result-note error'));
    const stateTable = makeTable('state-table', 'State samples in actual capture order.', ['Record', 'Task lifetime', 'Sample tick', 'Observed state'], 'Scrollable sampled task states');
    for (const {row, index} of samples) {
      const life = trace.contexts[index];
      const name = STATE_NAMES[row[3]] || 'Unknown';
      appendRow(stateTable.body, [index + 1, lifeLabel(life, row[1]), row[2], name], {
        sequence: index + 1, taskAddress: row[1], lifetime: life?.id,
        taskTag: life?.tag, tick: row[2], state: name, stateCode: row[3]
      });
    }
    section.append(el('p', 'Scroll the table horizontally to see every column.', 'hint'), stateTable.wrap);
    section.append(el('h3', 'Lifecycle actions'));
    section.append(el('p', 'Create and delete rows are immutable kernel hooks. Suspend/resume/self-delete requests are application checkpoints before API calls, not proof of a transition; compare the recorded samples and subsequent kernel records. Deletion does not measure actual idle cleanup or memory reclamation.', 'hint'));
    const actionTable = makeTable('lifecycle-actions', 'Actual kernel hooks and application requests in capture order.', ['Record', 'Task lifetime', 'Tick', 'Action or hook'], 'Scrollable lifecycle actions');
    for (const {row, index} of actions) {
      const life = trace.contexts[index], kind = row[0];
      const action = kind === 42 ? 'create' : kind === 41 ? 'delete' : (REQUEST_KEYS[row[3]] || 'unknown-request');
      const label = kind === 42 ? 'Kernel create hook' : kind === 41 ? 'Kernel delete hook' : (REQUEST_NAMES[row[3]] || 'Unknown request') + ' (application)';
      appendRow(actionTable.body, [index + 1, lifeLabel(life, row[1]), row[2], label], {
        sequence: index + 1, kind, taskAddress: row[1], lifetime: life?.id, taskTag: life?.tag, tick: row[2], action
      });
    }
    section.append(el('p', 'Scroll the table horizontally to see every column.', 'hint'), actionTable.wrap);
    container.append(section);
  }

  function sealedHorizon(rows, data, skipped, allowZero = false) {
    const horizon = captureHorizon(rows, data, skipped, allowZero);
    const seal = rows.at(-2);
    return horizon !== null && seal?.[0] === 90 && seal[2] === horizon && rows.filter(row => row[0] === 90).length === 1 ? horizon : null;
  }

  function renderScheduling(container, rows, data, item, trace, skipped) {
    const horizon = sealedHorizon(rows, data, skipped);
    const entries = rows.map((row, index) => ({row, index}));
    const samples = entries.filter(entry => entry.row[0] === 61);
    const checkpoints = entries.filter(entry => entry.row[0] === 63);
    const scenario = item.scenario || '';
    const marker = rows.at(-1);
    const validSamples = samples.every(({row,index}) => Boolean(trace.contexts[index]?.known && !trace.contexts[index]?.invalid && STATE_NAMES[row[3]] && row[2] <= horizon));
    const validCheckpoints = checkpoints.every(({row}) => tick(row[2]) && row[2] <= horizon && Object.hasOwn(item.taskLabels || {}, String(row[1])));
    let countsMatch = false;
    if (horizon !== null && scenario.endsWith('-ready-priority-selection')) {
      countsMatch = checkpoints.length === marker[1] && samples.length === marker[2] && checkpoints.length > 0 && samples.length > 0 && checkpoints.every(({row}) => row[3] === 1) && new Set(checkpoints.map(({row}) => row[1])).size === checkpoints.length && new Set(samples.map(({row}) => row[1])).size === samples.length;
    } else if (horizon !== null && scenario.endsWith('-preemption-at-a-release')) {
      // The terminal values count each worker's jobs, not hooks. Each job
      // convention requires one start and one completion in recorded order.
      countsMatch = checkpoints.length === 2 * (marker[1] + marker[2]) && [1,2].every(tag => {
        const group = checkpoints.filter(({row}) => row[1] === tag);
        return marker[tag] > 0 && group.length === 2 * marker[tag] && group.every(({row},i) =>
          row[3] === 10 * (Math.floor(i / 2) + 1) + i % 2 + 1 && (!i || row[2] >= group[i-1].row[2]));
      });
    } else if (horizon !== null && scenario.endsWith('-equal-priority-time-slicing')) {
      countsMatch = checkpoints.length === marker[1] + marker[2] + 4 && [1,2].every(tag => {
        const group = checkpoints.filter(({row}) => row[1] === tag);
        return group.length >= 2 && group[0].row[3] === 0 && group.at(-1).row[3] === 2 &&
          group.slice(1,-1).every(({row},i) => row[3] === 1 && (!i || row[2] > group[i].row[2])) &&
          group.length - 2 === marker[tag] && group.every(({row},i) => !i || row[2] >= group[i-1].row[2]);
      });
    }
    const successfulCapture = horizon !== null && !trace.inconsistent && countsMatch && validCheckpoints && validSamples;
    const section = el('section', '', 'observation-section');
    section.id = 'scheduling-summary';
    datasetValues(section, {horizon, successfulCapture, checkpoints:checkpoints.length, sampledStates:samples.length});
    section.append(el('h3', 'Observed scheduling checkpoints'));
    section.append(el('p', 'Rows show actual application checkpoints and any state samples, in capture order. They do not describe continuous task state or CPU execution demand. Actual switch-in hooks are in the timeline and Recorded events.', 'hint'));
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete or the records disagree with the completion marker. Only observed records are shown.', 'result-note error'));
    const table = makeTable('scheduling-table', 'Scheduling observations (absolute emulated ticks).', ['Record','Task','Tick','Observation'], 'Scrollable scheduling observations');
    for (const {row,index} of [...samples,...checkpoints].sort((a,b) => a.index-b.index)) {
      const [kind,tag,time,phase] = row;
      const task = kind === 61 ? lifeLabel(trace.contexts[index],tag) : tagName(item,tag);
      const label = kind === 61 ? 'Sampled state: ' + (STATE_NAMES[phase] || 'Unknown') : phaseMeaning(item,phase);
      appendRow(table.body, [index+1,task,time,label], {sequence:index+1,kind,tick:time,phase});
    }
    section.append(table.wrap);
    if (horizon !== null) section.append(el('p', 'Capture horizon: tick ' + horizon + '.', 'hint'));
    container.append(section);
  }

  function timingObservations(rows, data, item, skipped) {
    const horizon = sealedHorizon(rows, data, skipped);
    const marker = rows.at(-1);
    const jobs = new Map();
    const conversions = [];
    for (const [index,[kind,id,time,extra]] of rows.entries()) {
      if (kind === 70) { conversions.push({ms:id,start:time,ticks:extra,sequence:index}); continue; }
      if (![30,31,32,71,72,74].includes(kind)) continue;
      if (!jobs.has(id)) jobs.set(id, {id, invalid:false});
      const job = jobs.get(id);
      const field = ({30:'planned',74:'planned',31:'start',32:'completion',71:'call',72:'returned'})[kind];
      if (job[field] !== undefined || !tick(time)) { job.invalid = true; continue; }
      job[field] = time; job[field + 'Sequence'] = index;
      if (kind === 30) job.due = extra;
      if (kind === 71) job.target = extra;
      if (kind === 72) { job.returnCode = extra; if (![0,1,2].includes(extra)) job.invalid = true; }
    }
    const ordered = [...jobs.values()].sort((a,b) => (a.startSequence ?? Number.MAX_SAFE_INTEGER) - (b.startSequence ?? Number.MAX_SAFE_INTEGER));
    const scenario = item.scenario || '';
    const quantization = scenario.endsWith('-tick-quantization');
    const noDue = scenario.endsWith('-relative-vs-periodic');
    const withDue = !quantization && !noDue;
    let consistent = horizon !== null && ordered.length > 0 && ordered.length === marker[1] &&
      ordered.every((job,i) => {
        const pair = tick(job.start) && tick(job.completion) && job.startSequence < job.completionSequence && job.start <= job.completion && job.completion <= horizon;
        if (job.invalid || !pair || job.id !== i+1) return false;
        if (quantization ? job.planned !== undefined : (!tick(job.planned) || job.plannedSequence >= job.startSequence || job.planned > job.start || (withDue ? (!tick(job.due) || job.due < job.planned) : job.due !== undefined))) return false;
        // These lessons record a single task's sequential jobs. Equal tick
        // values are legal, but completion must precede the next start in
        // both capture order and nondecreasing tick time.
        if (i > 0 && (ordered[i-1].completionSequence >= job.startSequence || ordered[i-1].completion > job.start)) return false;
        const expectsCall = quantization ? conversions[0]?.ticks > 0 : i < ordered.length-1;
        if (!expectsCall) return job.call === undefined && job.returned === undefined;
        // Validate observed record order, not the kernel's internal call
        // tick. In particular, an absolute pdFALSE return can legitimately
        // occur when its wake target equals or predates the actual call.
        const callAndReturn = tick(job.call) && tick(job.returned) && tick(job.target) &&
          job.callSequence < job.returnedSequence && job.call <= job.returned && job.returned <= horizon &&
          job.returned >= job.target;
        if (!callAndReturn) return false;
        if (quantization) return job.startSequence < job.callSequence && job.returnedSequence < job.completionSequence &&
          job.call >= job.start && job.returned <= job.completion && job.returnCode === 2 &&
          job.target === job.call + conversions[0].ticks;
        return job.completionSequence < job.callSequence && job.call >= job.completion &&
          job.returnedSequence < ordered[i+1].startSequence && job.returned <= ordered[i+1].start;
      });
    if (quantization) consistent = consistent && conversions.length === 1 && ordered.length === 1 && conversions[0].sequence < ordered[0].startSequence && conversions[0].start === ordered[0].start && conversions[0].ticks === marker[2];
    else if (withDue) consistent = consistent && conversions.length === 0 && ordered.filter(job => job.completion > job.due).length === marker[2];
    else consistent = consistent && conversions.length === 0 && marker[2] === 0;
    return {horizon, conversions, ordered, successfulCapture:Boolean(consistent), quantization, withDue};
  }

  function renderTiming(container, rows, data, item, skipped) {
    const stats = timingObservations(rows, data, item, skipped);
    const {ordered, conversions, successfulCapture, horizon, quantization, withDue} = stats;
    const section = el('section', '', 'observation-section');
    section.id = 'timing-summary';
    datasetValues(section, {horizon, successfulCapture, jobCount:ordered.length, misses: successfulCapture && withDue ? ordered.filter(job => job.completion > job.due).length : null});
    section.append(el('h3', 'Timing observations'));
    section.append(el('p', 'All times are emulated ticks, except requested milliseconds. Planned releases and due times are values from the program, not observed kernel releases. Intervals compare observed starts; elapsed time is not measured CPU execution demand.', 'hint'));
    if (!successfulCapture) section.append(el('p', 'Capture is incomplete or inconsistent. Derived timing calculations are withheld; only recorded fields are shown.', 'result-note error'));
    if (conversions.length) {
      const conversion = makeTable('tick-conversion-table', 'Actual application records of the conversion.', ['Requested ms','Conversion start tick','Converted ticks'], 'Scrollable tick conversion records');
      for (const {ms,start,ticks} of conversions) appendRow(conversion.body, [ms,start,ticks], {requestedMs:ms,startTick:start,convertedTicks:ticks});
      section.append(conversion.wrap);
    }
    const headings = quantization ? ['Job','Start','Completion','Elapsed ticks'] : withDue
      ? ['Job','Planned release','Start','Completion','Due','Elapsed ticks','Response','Start lateness','Start interval','Outcome']
      : ['Job','Planned release','Start','Completion','Elapsed ticks','Start lateness','Start interval'];
    const table = makeTable('timing-table', 'Recorded job fields and calculations from a consistent completed capture.', headings, 'Scrollable timing observations');
    for (const [index,job] of ordered.entries()) {
      const elapsed = successfulCapture ? job.completion-job.start : null;
      const response = successfulCapture && withDue ? job.completion-job.planned : null;
      const lateness = successfulCapture && !quantization ? job.start-job.planned : null;
      const interval = successfulCapture && !quantization && index > 0 ? job.start-ordered[index-1].start : null;
      const outcome = successfulCapture && withDue ? (job.completion > job.due ? 'Missed' : 'Met (equality is on time)') : null;
      const values = quantization ? [job.id,job.start,job.completion,elapsed] : withDue
        ? [job.id,job.planned,job.start,job.completion,job.due,elapsed,response,lateness,interval,outcome]
        : [job.id,job.planned,job.start,job.completion,elapsed,lateness,interval];
      appendRow(table.body, values, {job:job.id,planned:job.planned,start:job.start,completion:job.completion,due:job.due,elapsed,response,lateness,interval,outcome});
    }
    section.append(table.wrap);
    if (ordered.some(job => job.call !== undefined || job.returned !== undefined)) {
      const delay = makeTable('delay-api-table', 'Recorded delay call and return checkpoints.', ['Job','Call tick','Requested wake target','Observed return tick','API return'], 'Scrollable delay API records');
      for (const job of ordered.filter(job => job.call !== undefined || job.returned !== undefined))
        appendRow(delay.body, [job.id,job.call,job.target,job.returned,job.returnCode === undefined ? null : delayReturn(job.returnCode)], {job:job.id,call:job.call,target:job.target,returned:job.returned,returnCode:job.returnCode});
      section.append(delay.wrap);
      section.append(el('p', 'An absolute-delay pdFALSE return means no positive delay was requested; it does not by itself establish a missed deadline.', 'hint'));
    }
    if (horizon !== null) section.append(el('p', 'Capture horizon: tick ' + horizon + '.', 'hint'));
    container.append(section);
  }

  function renderWrap(container, rows, data, skipped) {
    const horizon = captureHorizon(rows,data,skipped);
    const samples = rows.filter(row => row[0] === 73);
    const naive = samples.find(row => row[1]&1)?.[2];
    const safe = samples.find(row => row[1]&2)?.[2];
    const successfulCapture = horizon !== null && horizon < 256 && samples.length === horizon+1 && samples.every((row,i) => row[2] === i && row[1] <= 3 && row[3] <= 255 && (!i || row[3] === (samples[i-1][3]+1)%256)) && naive !== undefined && safe !== undefined && rows.at(-1)[1] === naive && rows.at(-1)[2] === safe;
    const section = el('section', '', 'observation-section');
    section.id = 'wrap-summary';
    datasetValues(section, {horizon, successfulCapture, firstNaive:successfulCapture?naive:null, firstSafe:successfulCapture?safe:null});
    section.append(el('h3', 'Model counter observations'));
    section.append(el('p', 'These are logical slots and unsigned 8-bit model counter values, not kernel ticks. Tests are the results actually calculated by the C model.', 'hint'));
    if (successfulCapture) {
      const summary = el('dl', '', 'metrics');
      metric(summary, 'First slot with naive test true', naive);
      metric(summary, 'First slot with modular test true', safe);
      section.append(summary);
    } else section.append(el('p', 'Capture is incomplete or inconsistent. First-match calculations are withheld; only the observed model samples are shown.', 'result-note error'));
    const table = makeTable('wrap-table', 'Original C model samples in capture order.', ['Logical slot','Counter','Naive test','Modular test'], 'Scrollable model counter observations');
    for (const [,flags,slot,counter] of samples) appendRow(table.body, [slot,counter,Boolean(flags&1),Boolean(flags&2)], {slot,counter,naive:Boolean(flags&1),safe:Boolean(flags&2)});
    section.append(table.wrap);
    container.append(section);
  }

  function renderContexts(container, rows, data, item, trace, skipped) {
    const horizon = sealedHorizon(rows,data,skipped);
    const marker = rows.at(-1);
    const entries = rows.map((row,index) => ({row,index})).filter(({row}) => Object.hasOwn(CONTEXT_PHASES,row[0]));
    const groups = new Map();
    for (const entry of entries) {
      const tag = entry.row[1];
      if (!groups.has(tag)) groups.set(tag,[]);
      groups.get(tag).push(entry);
    }
    const successfulCapture = horizon !== null && !trace.inconsistent && marker[2] === 0 &&
      groups.size === marker[1] && groups.size > 0 && [...groups].every(([tag,group]) =>
        Object.hasOwn(item.taskLabels || {},String(tag)) && trace.lifetimes.some(life => life.tag === tag && life.known && !life.invalid) &&
        group.length === 4 && group.every(({row},i) => row[0] === 75+i && tick(row[2]) && row[2] <= horizon && tick(row[3]) && (!i || row[2] >= group[i-1].row[2])));
    const section = el('section','','observation-section');
    section.id = 'context-summary';
    datasetValues(section,{horizon,successfulCapture,taskCount:groups.size});
    section.append(el('h3','Nested-call observations'));
    section.append(el('p','These are application checkpoints in C source-level call chains. The kernel switch-in hook is separate evidence of selection. No stack addresses, live register values or exact stack usage are inferred from these records.','hint'));
    if (successfulCapture) {
      const summary = el('dl','','metrics');
      for (const [tag,group] of groups) {
        const [outer,before,after,result] = group.map(({row}) => row);
        metric(summary,tagName(item,tag) + ' · outer local and result',outer[3] + ' → ' + result[3]);
        metric(summary,tagName(item,tag) + ' · nested local before / after',before[3] + ' / ' + after[3] + (before[3] === after[3] ? ' (unchanged)' : ' (changed)'));
        metric(summary,tagName(item,tag) + ' · observed delay interval',(after[2] - before[2]) + ' ticks');
      }
      section.append(summary);
    } else section.append(el('p','Capture incomplete or inconsistent with its completion marker. Individual observed checkpoints remain visible; matched-context calculations are withheld.','result-note error'));
    const table = makeTable('context-table','Nested-call checkpoints in actual capture order.',['Record','Task','Tick','Checkpoint','Value'],'Scrollable context checkpoints');
    for (const {row,index} of entries) appendRow(table.body,[index+1,tagName(item,row[1]),row[2],CONTEXT_PHASES[row[0]],row[3]],{sequence:index+1,kind:row[0],taskTag:row[1],tick:row[2],value:row[3]});
    section.append(table.wrap);
    container.append(section);
  }

  function renderReadyModel(container, rows, data, item, skipped) {
    const horizon = captureHorizon(rows,data,skipped);
    const marker = rows.at(-1);
    const records = rows.map((row,index) => ({row,index})).filter(({row}) => [79,80,81].includes(row[0]));
    const groups = new Map();
    for (const {row,index} of records) {
      if (!groups.has(row[1])) groups.set(row[1],{decision:row[1],invalid:false});
      const group = groups.get(row[1]);
      const key = ({79:'membership',80:'selection',81:'cursor'})[row[0]];
      if (group[key]) group.invalid = true;
      else group[key] = {row,index};
    }
    const decisions = [...groups.values()];
    // The model starts each bucket scan at A. Recheck the tie rule using
    // only these observed memberships and the previous recorded cursor of
    // that bucket, never a prerecorded selection sequence.
    const cursorByPriority = [0,1,1,1];
    const valid = decisions.every((entry,i) => {
      const {decision,membership:m,selection:s,cursor:c} = entry;
      if (entry.invalid || decision !== i || !m || !s || !c || m.index >= s.index || s.index >= c.index || (i && decisions[i-1].cursor?.index >= m.index)) return false;
      const mask = m.row[2], packed = m.row[3], selected = s.row[2], priority = s.row[3];
      if (!tick(mask) || mask > 7 || !tick(packed) || packed > 0xfff) return false;
      const priorities = [1,2,3].map(tag => (packed >> (4*(tag-1))) & 15);
      if (priorities.some(p => p < 1 || p > 3) || c.row[2] !== priority) return false;
      if (mask === 0) return selected === 0 && priority === 0 && c.row[3] === 0;
      const eligible = [1,2,3].filter(tag => mask & (1 << (tag-1)));
      const highest = Math.max(...eligible.map(tag => priorities[tag-1]));
      if (priority !== highest || !eligible.includes(selected) || priorities[selected-1] !== priority) return false;
      const scan = [0,1,2].map(offset => ((cursorByPriority[priority]-1+offset)%3)+1);
      const expected = scan.find(tag => eligible.includes(tag) && priorities[tag-1] === highest);
      if (selected !== expected || c.row[3] !== (selected%3)+1) return false;
      cursorByPriority[priority] = c.row[3];
      return true;
    });
    const successfulCapture = horizon !== null && valid && decisions.length === marker[1] && marker[2] === 0 && decisions.length === horizon+1;
    const section = el('section','','observation-section');
    section.id = 'ready-model-summary';
    datasetValues(section,{horizon,successfulCapture,decisionCount:decisions.length});
    section.append(el('h3','Model decisions and ready membership'));
    section.append(el('p','Each row is the original C model’s explicitly recorded membership, selected tag and cursor. Decision indices are a logical sequence, not elapsed time or actual FreeRTOS ready lists. This is not a register/context simulation.','hint'));
    if (successfulCapture) {
      const summary = el('dl','','metrics');
      metric(summary,'Recorded selection order',decisions.map(d => tagName(item,d.selection.row[2])).join(' → '));
      section.append(summary);
    } else section.append(el('p','Capture incomplete or inconsistent with the model event convention. Only the recorded fields are shown.','result-note error'));
    const table = makeTable('ready-model-table','Explicit model membership and selections, in decision-record order.',['Decision','Ready membership (before selection)','Selected','Priority','Next scan starts at'],'Scrollable model decisions');
    for (const {decision,membership:m,selection:s,cursor:c} of decisions) appendRow(table.body,[decision,m?modelMembership(item,m.row[2],m.row[3]):null,s?tagName(item,s.row[2]):null,s?.row[3],c?(c.row[3]?tagName(item,c.row[3]):'Idle fallback'):null],{decision,readyMask:m?.row[2],packedPriorities:m?.row[3],selectedTag:s?.row[2],priority:s?.row[3],nextScanStartTag:c?.row[3]});
    section.append(table.wrap);
    container.append(section);
  }

  function renderKernelSelection(container, rows, data, item, trace, skipped) {
    const horizon = sealedHorizon(rows,data,skipped);
    const marker = rows.at(-1);
    const entries = rows.map((row,index) => ({row,index}));
    const samples = entries.filter(({row}) => row[0] === 61);
    const checkpoints = entries.filter(({row}) => row[0] === 63);
    const groups = new Map();
    for (const entry of checkpoints) {
      if (!groups.has(entry.row[1])) groups.set(entry.row[1],[]);
      groups.get(entry.row[1]).push(entry);
    }
    const sampleTicks = new Map();
    const validSamples = samples.every(({row,index}) => {
      const life = trace.contexts[index], old = sampleTicks.get(row[1]);
      sampleTicks.set(row[1],row[2]);
      return life?.known && !life.invalid && groups.has(life.tag) && tick(row[2]) && row[2] <= horizon && STATE_NAMES[row[3]] && (old === undefined || row[2] >= old);
    });
    const successfulCapture = horizon !== null && !trace.inconsistent && groups.size > 0 && groups.size === marker[1] && samples.length === marker[2] && samples.length > 0 && validSamples && [...groups].every(([tag,group]) =>
      Object.hasOwn(item.taskLabels || {},String(tag)) && group.length === 2 && group[0].row[3] === 1 && group[1].row[3] === 2 && group.every(({row}) => tick(row[2]) && row[2] <= horizon) && group[1].row[2] >= group[0].row[2] &&
      samples.some(({index}) => trace.contexts[index]?.tag === tag) && entries.some(({row,index}) => row[0]===1 && trace.contexts[index]?.tag===tag && index < group[1].index));
    const section = el('section','','observation-section');
    section.id = 'kernel-selection-summary';
    datasetValues(section,{horizon,successfulCapture,checkpointCount:checkpoints.length,sampledStates:samples.length});
    section.append(el('h3','Observed readiness and selection'));
    section.append(el('p','Compare the sampled states with actual kernel switch-in hooks and the application’s before-delay/resume checkpoints. A Ready sample does not mean the task was running; a switch-in records selection and may re-select a task. This does not inspect private ready lists or infer state between samples.','hint'));
    if (!successfulCapture) section.append(el('p','Capture incomplete or inconsistent with the completion marker. Only observed records are shown.','result-note error'));
    const table = makeTable('kernel-selection-table','Application and kernel observations in capture order.',['Record','Task','Tick','Observation'],'Scrollable selection observations');
    for (const {row,index} of entries.filter(({row,index}) => row[0]===61 || row[0]===63 || (row[0]===1 && groups.has(trace.contexts[index]?.tag)))) {
      const [kind,id,tickAt,extra] = row;
      const life = trace.contexts[index];
      const task = kind===63?tagName(item,id):lifeLabel(life,id);
      const label = kind===61?'Sampled state: '+(STATE_NAMES[extra]||'Unknown'):kind===63?phaseMeaning(item,extra):'Kernel switch-in hook · effective priority '+extra;
      appendRow(table.body,[index+1,task,tickAt,label],{sequence:index+1,kind,taskTag:kind===63?id:life?.tag,tick:tickAt,stateCode:kind===61?extra:null,phase:kind===63?extra:null});
    }
    section.append(table.wrap);
    container.append(section);
  }

  function queueObservations(rows,data,item,trace,skipped) {
    // A short sequential queue capture may legitimately finish at tick zero.
    const horizon = sealedHorizon(rows,data,skipped,true);
    const marker = rows.at(-1);
    const pointer = item.scenario.endsWith('-pointer-queue-ownership');
    const sequential = item.scenario.endsWith('-queue-copy-and-capacity');
    const queueIds = pointer ? [1,2] : [0];
    const operations = new Map(), capacities = new Map(), samples = [];
    let valid = horizon !== null && !trace.inconsistent;
    for (const [index,row] of rows.entries()) {
      const [kind,id,a,b] = row;
      if (kind===87) {
        if (!queueIds.includes(id) || capacities.has(id) || !tick(a) || a > horizon || !tick(b) || b===0) valid=false;
        capacities.set(id,{row,index}); continue;
      }
      if (kind===88) { samples.push({row,index,queue:id}); continue; }
      if (![82,83,84,85,86,89].includes(kind)) continue;
      if (!operations.has(id)) operations.set(id,{id,tag:Math.floor(id/100),ordinal:id%100,invalid:false});
      const op = operations.get(id), key=({82:'call',83:'returned',84:'payload',85:'occupancy',86:'slot',89:'retained'})[kind];
      if (op[key]) op.invalid=true;
      else op[key]={row,index};
    }
    if (capacities.size!==queueIds.length || !queueIds.every(id=>capacities.has(id))) valid=false;
    const ordered = [...operations.values()].sort((a,b)=>(a.call?.index??Number.MAX_SAFE_INTEGER)-(b.call?.index??Number.MAX_SAFE_INTEGER));
    const byTask=new Map();
    const validSample = ({row,index,queue}) => {
      const cap=capacities.get(queue);
      return Boolean(cap && cap.index < index && tick(row[2]) && row[2]<=horizon && tick(row[3]) && row[3]<=cap.row[3]);
    };
    if (!samples.every(validSample)) valid=false;
    for (const op of ordered) {
      const {id,call,returned,payload,occupancy,slot,retained}=op;
      if (call) Object.assign(op,decodeQueueCall(call.row[3]));
      if (occupancy) samples.push({...occupancy,queue:op.queue,op});
      if (!byTask.has(op.tag)) byTask.set(op.tag,[]);
      byTask.get(op.tag).push(op);
      const cap=capacities.get(op.queue);
      if (!tick(id) || !op.ordinal || !Object.hasOwn(item.taskLabels||{},String(op.tag)) || op.invalid || !call || !returned || !occupancy || !queueIds.includes(op.queue) || !QUEUE_OPERATIONS[op.operation] || (pointer&&op.operation===3) || !cap || cap.index>=call.index || !validSample({...occupancy,queue:op.queue}) ||
        !tick(call.row[2]) || !tick(returned.row[2]) || call.row[2]>returned.row[2] || returned.row[2]>occupancy.row[2] || returned.row[2]>horizon || call.index>=returned.index || returned.index>=occupancy.index || ![0,1].includes(returned.row[3])) { valid=false; continue; }
      const success=returned.row[3]===1;
      const needsPayload=op.queue!==1&&(op.operation===1||success);
      const needsSlot=pointer&&(op.operation===1||success);
      const bracketOk = record => !record || (tick(record.row[2]) && tick(record.row[3]) && (op.operation===1?call.index<record.index&&record.index<returned.index:returned.index<record.index&&record.index<occupancy.index));
      if (Boolean(payload)!==needsPayload || Boolean(slot)!==needsSlot || !bracketOk(payload) || !bracketOk(slot) ||
          (slot && (slot.row[2]!==0 || slot.row[3]>=cap.row[3])) ||
          Boolean(retained)!==(pointer&&op.queue===2&&op.operation===2&&success) ||
          (retained && (!payload||retained.index<=occupancy.index||retained.row[2]!==payload.row[2]||retained.row[3]!==payload.row[3]))) valid=false;
    }
    for (const group of byTask.values()) {
      if (!group.every((op,i)=> op.ordinal===i+1 && (!i || (group[i-1].occupancy?.index ?? Number.MAX_SAFE_INTEGER)<(op.call?.index??-1)))) valid=false;
    }
    const stateSamples = rows.map((row,index)=>({row,index})).filter(({row})=>row[0]===61);
    if (!stateSamples.every(({row,index})=>trace.contexts[index]?.known&&!trace.contexts[index]?.invalid&&tick(row[2])&&row[2]<=horizon&&STATE_NAMES[row[3]])) valid=false;
    // Verify that initial and final observer values were recorded around the
    // bounded operations. In the timed teaching scenarios, additional
    // observer samples carry the documented task-state observations.
    const observerSamples=queueIds.map(id=>samples.filter(sample=>sample.row[0]===88&&sample.queue===id));
    if (valid && !observerSamples.every((group,i)=>group.length>=2 && group[0].index<Math.min(...ordered.filter(op=>op.queue===queueIds[i]).map(op=>op.call.index)) && group.at(-1).index>Math.max(...ordered.filter(op=>op.queue===queueIds[i]).map(op=>op.occupancy.index)))) valid=false;
    if (valid && !pointer) {
      const observed=observerSamples[0];
      if (observed[0].row[3]!==0) valid=false;
      if (!sequential) {
        const blocking=item.scenario.endsWith('-queue-block-wake-and-timeout');
        const expectedTags=blocking?[1,2]:[1];
        const middle=observed.slice(1,-1);
        if (middle.length<(blocking?2:1) || !middle.every((sample,i)=>expectedTags.every(tag=>stateSamples.some(state=>state.index>(i?middle[i-1].index:observed[0].index) && state.index<sample.index && state.row[2]===sample.row[2] && trace.contexts[state.index]?.tag===tag)))) valid=false;
      }
    }
    const successCount=ordered.filter(op=>op.returned?.row[3]===1).length;
    if (!ordered.length || !marker || ordered.length!==marker[1] || successCount!==marker[2]) valid=false;
    // The initial and final observer counts bracket all calls and returns.
    // Completed successful sends/receives must conserve item counts, even
    // when concurrent operation returns are interleaved. This does not infer
    // intermediate occupancy or claim an API return is the mutation instant.
    if (valid && !queueIds.every((queue,i)=>{
      const success=ordered.filter(op=>op.queue===queue&&op.returned.row[3]===1);
      return observerSamples[i].at(-1).row[3]===observerSamples[i][0].row[3]+success.filter(op=>op.operation===1).length-success.filter(op=>op.operation===2).length;
    })) valid=false;
    const samePayload=(a,b)=>Boolean(a?.payload&&b?.payload&&a.payload.row[2]===b.payload.row[2]&&a.payload.row[3]===b.payload.row[3]&&(!pointer||a.slot?.row[3]===b.slot?.row[3]));
    // Sequential FIFO has no other task operating on this queue. Compare
    // the actual payloads from send/peek/receive with the observed counts.
    // The concurrent cases intentionally do NOT reconstruct occupancy.
    if (sequential && valid) {
      const fifo=[],capacity=capacities.get(0).row[3];
      for (const op of ordered) {
        const success=op.returned.row[3]===1;
        if (op.operation===1) {
          if (success!== (fifo.length<capacity)) valid=false;
          if (success) fifo.push(op);
        } else {
          if (success!== (fifo.length>0) || (success&&!samePayload(op,fifo[0]))) valid=false;
          if (success&&op.operation===2) fifo.shift();
        }
        if (op.occupancy.row[3]!==fifo.length) valid=false;
      }
      if (observerSamples[0].at(-1)?.row[3]!==fifo.length) valid=false;
    }
    if (!sequential && valid) {
      // The canonical concurrent examples have one producer of reading
      // payloads and one receiver. Compare successful API order per task,
      // not global call-return order (a receiver may preempt the sender).
      const q=pointer?2:0;
      const sent=ordered.filter(op=>op.queue===q&&op.operation===1&&op.returned?.row[3]===1);
      const received=ordered.filter(op=>op.queue===q&&op.operation===2&&op.returned?.row[3]===1);
      if (new Set(sent.map(op=>op.tag)).size>1 || new Set(received.map(op=>op.tag)).size>1 || received.length>sent.length || !received.every((op,i)=>samePayload(op,sent[i]))) valid=false;
      if (pointer) {
        if (received.length!==sent.length || successCount!==ordered.length || !sent.length) valid=false;
        const acquired=ordered.filter(op=>op.queue===1&&op.operation===2);
        const released=ordered.filter(op=>op.queue===1&&op.operation===1);
        if (acquired.length!==sent.length || released.length!==received.length || !sent.every((op,i)=>acquired[i]?.tag===op.tag&&acquired[i]?.slot?.row[3]===op.slot?.row[3]&&acquired[i]?.returned.index<op.call.index) || !released.every((op,i)=>received[i]?.tag===op.tag&&received[i]?.slot?.row[3]===op.slot?.row[3]&&received[i]?.retained?.index<op.call.index)) valid=false;
        // Observe one packet lifetime from free-token acquisition through
        // ready publication/acquisition and retained-value sample to the
        // free-token release call. A blocked next acquisition may call
        // earlier and run before that release returns, so compare only its
        // successful return against the preceding release *call*. Never
        // label the interval between them a precise ownership transition.
        if (valid) {
          const previousReleaseBySlot=new Map();
          for (let i=0;i<acquired.length;++i) {
            const take=acquired[i], publish=sent[i], consume=received[i], release=released[i];
            const slot=take.slot.row[3], previous=previousReleaseBySlot.get(slot);
            if (publish.call.index>=consume.returned.index || (previous!==undefined&&previous>=take.returned.index)) { valid=false; break; }
            previousReleaseBySlot.set(slot,release.call.index);
          }
        }
        const free=samples.filter(sample=>sample.row[0]===88&&sample.queue===1),ready=samples.filter(sample=>sample.row[0]===88&&sample.queue===2);
        const depth=capacities.get(1).row[3];
        if (capacities.get(2).row[3]!==depth || free.length<2 || ready.length<2 || free[0].row[3]!==depth || ready[0].row[3]!==0 || free.at(-1).row[3]!==depth || ready.at(-1).row[3]!==0 ||
          free.at(-1).index<=Math.max(...ordered.map(op=>op.occupancy.index)) || ready.at(-1).index<=Math.max(...ordered.map(op=>op.occupancy.index))) valid=false;
      }
    }
    samples.sort((a,b)=>a.index-b.index);
    return {horizon,successfulCapture:Boolean(valid),pointer,sequential,ordered,samples,capacities,stateSamples,successCount};
  }

  function renderQueue(container,rows,data,item,trace,skipped) {
    const {horizon,successfulCapture,pointer,sequential,ordered,samples,capacities,stateSamples,successCount}=queueObservations(rows,data,item,trace,skipped);
    const count=(operation,successOnly=false)=>ordered.filter(op=>op.operation===operation&&(!successOnly||op.returned?.row[3]===1)).length;
    const stats={horizon,successfulCapture,operationCount:ordered.length,successCount:successfulCapture?successCount:null,sendAttempts:successfulCapture?count(1):null,sendsAccepted:successfulCapture?count(1,true):null,receivesCompleted:successfulCapture?count(2,true):null};
    const section=el('section','','observation-section'); section.id='queue-summary'; datasetValues(section,stats);
    section.append(el('h3',pointer?'Observed pool ownership exchanges':'Observed queue operations'));
    section.append(el('p','Calls and returns are actual application checkpoints. A task can preempt the caller before its API returns. Occupancy is sampled separately; these records do not expose queue internal memory or establish continuous occupancy or blocked states.','hint'));
    if (pointer) section.append(el('p','Slot IDs identify static pool objects, not pointer addresses. Publication and acquisition records describe the protocol’s successful API calls; a receiver may acquire before the publishing task records its return. Retained fields are separately sampled after the service delay.','hint'));
    if (successfulCapture) {
      const summary=el('dl','','metrics');
      for (const [id,{row}] of capacities) metric(summary,queueName(id)+' capacity',row[3]+' items');
      // Pool exchanges use two queues; totals count API operations, not
      // application packets. Use queue-specific counts to avoid ambiguity.
      for (const [id] of capacities) {
        const send=ordered.filter(op=>op.queue===id&&op.operation===1), receive=ordered.filter(op=>op.queue===id&&op.operation===2);
        if (send.length) metric(summary,queueName(id)+' · accepted sends',send.filter(op=>op.returned.row[3]===1).length+' / '+send.length);
        if (receive.length) metric(summary,queueName(id)+' · successful receives',receive.filter(op=>op.returned.row[3]===1).length+' / '+receive.length);
      }
      metric(summary,'Completed API pairs',ordered.length);
      section.append(summary);
    } else section.append(el('p','Capture incomplete or inconsistent with the queue event convention. Counts, derived elapsed intervals and packet-transfer conclusions are withheld; recorded fields remain visible.','result-note error'));
    const ops=makeTable('queue-operation-table','Actual API brackets in call-record order; return records may be interleaved.',['Call / return record','Task','Queue and operation','Requested wait (ticks)','Call tick','Return tick','Result','Elapsed ticks'], 'Scrollable queue API observations');
    for (const op of ordered) {
      const ok=op.returned?.row[3];
      appendRow(ops.body,[(op.call?op.call.index+1:'—')+' / '+(op.returned?op.returned.index+1:'—'),operationName(item,op.id),op.call?queueName(op.queue)+' · '+(QUEUE_OPERATIONS[op.operation]||'Unknown'):null,op.wait,op.call?.row[2],op.returned?.row[2],ok===1?'Success':ok===0?'Failure':'Not recorded',successfulCapture?op.returned.row[2]-op.call.row[2]:null],{operationId:op.id,taskTag:op.tag,queueId:op.queue,operation:op.operation,requestedWait:op.wait,callTick:op.call?.row[2],returnTick:op.returned?.row[2],success:ok,callSequence:op.call?op.call.index+1:null,returnSequence:op.returned?op.returned.index+1:null});
    }
    section.append(ops.wrap);
    section.append(el('p','Elapsed intervals are between recorded checkpoint ticks, not measured CPU time or an exact blocked duration. A same-tick call/return can still involve a task switch.','hint'));
    const payloads=makeTable(pointer?'ownership-table':'queue-payload-table',pointer?'Recorded slot and packet-field observations.':'Recorded payload fields, in API-call order. A failed send still records the attempted payload.',['Operation','Queue and operation',...(pointer?['Slot']:[]),'Sequence','Value',...(pointer?['Retained sequence','Retained value']:[])], 'Scrollable queue payload observations');
    for (const op of ordered.filter(op=>op.payload||op.slot||op.retained)) appendRow(payloads.body,[operationName(item,op.id),op.call?queueName(op.queue)+' · '+(QUEUE_OPERATIONS[op.operation]||'Unknown'):null,...(pointer?[op.slot?.row[3]]:[]),op.payload?.row[2],op.payload?.row[3],...(pointer?[op.retained?.row[2],op.retained?.row[3]]:[])],{operationId:op.id,queueId:op.queue,operation:op.operation,success:op.returned?.row[3],slot:op.slot?.row[3],payloadSequence:op.payload?.row[2],value:op.payload?.row[3],retainedSequence:op.retained?.row[2],retainedValue:op.retained?.row[3]});
    section.append(payloads.wrap);
    const occupancy=makeTable('queue-observation-table','Actual queue samples in capture order; no interpolated occupancy.',['Record','Queue','Tick','Sample origin','Items observed'],'Scrollable queue occupancy samples');
    for (const sample of samples) appendRow(occupancy.body,[sample.index+1,sample.queue===undefined?'Queue not established':queueName(sample.queue),sample.row[2],sample.op?'After '+operationName(item,sample.op.id)+' returned':'Observer sample',sample.row[3]],{sequence:sample.index+1,queueId:sample.queue,tick:sample.row[2],count:sample.row[3],operationId:sample.op?.id});
    section.append(occupancy.wrap);
    if (stateSamples.length) {
      const states=makeTable('queue-task-state-table','Actual task-state samples, not continuous task state.',['Record','Task','Tick','Observed state'],'Scrollable queue task-state samples');
      for (const {row,index} of stateSamples) appendRow(states.body,[index+1,lifeLabel(trace.contexts[index],row[1]),row[2],STATE_NAMES[row[3]]||'Unknown'],{sequence:index+1,taskTag:trace.contexts[index]?.tag,tick:row[2],stateCode:row[3]});
      section.append(states.wrap);
    }
    container.append(section);
  }

  // Chapter 8–9 event conventions. Completion validity concerns the actual
  // recorded observation protocol, not whether a learner's prediction was
  // correct or whether an arbitrary program is generally safe.
  function observedRows(rows, kinds) {
    return rows.map((row,index)=>({row,index})).filter(entry=>kinds.includes(entry.row[0]));
  }
  function observeOne(entries, kind, id) {
    const matches=entries.filter(e=>e.row[0]===kind&&(id===undefined||e.row[1]===id));
    return matches.length===1?matches[0]:null;
  }
  function summarySection(container,id,title,hint,horizon,valid,stats={}) {
    const section=el('section','','observation-section');
    section.id=id; datasetValues(section,{horizon,successfulCapture:Boolean(valid),...stats});
    section.append(el('h3',title),el('p',hint,'hint'));
    if (!valid) section.append(el('p','Capture incomplete or inconsistent with the application event convention. Derived summaries are withheld; recorded fields remain visible.','result-note error'));
    container.append(section);
    return section;
  }
  function metrics(section,values) {
    const list=el('dl','','metrics');
    for (const [label,value] of values) metric(list,label,value);
    section.append(list);
  }
  function knownTag(item,trace,tag) {
    return Object.hasOwn(item.taskLabels||{},String(tag)) && trace.lifetimes.some(life=>life.tag===tag&&life.known&&!life.invalid);
  }
  function renderInterleaving(container,rows,data,item,skipped) {
    const horizon=captureHorizon(rows,data,skipped), marker=rows.at(-1);
    const entries=observedRows(rows,[91,92,93]);
    const setup=observeOne(entries,93,0);
    const operations=entries.filter(e=>e.row[0]!==93);
    const groups=new Map();
    for (const entry of operations) {
      const n=entry.row[2], group=groups.get(n)||[];
      group.push(entry);groups.set(n,group);
    }
    // Verify each recorded model operation and its paired values. Rules here
    // only validate consistency of the original C model's declared mode.
    // The display always uses guest-supplied values, never generates them.
    const modes=[[11,21,12,22],[13,23],[14,24,5],[11,12,21,22]];
    let valid=horizon!==null&&setup&&entries.filter(e=>e.row[0]===93).length===1&&
      setup.row[2]<=1000&&Object.hasOwn(modes,setup.row[3])&&marker[1]===groups.size&&marker[3]===groups.size;
    let shared=setup?.row[2], local=[0,0,0], previous=setup?.index??-1;
    if (valid) {
      const sequence=modes[setup.row[3]];
      valid=sequence.length===groups.size&&[...groups].every(([n,group],i)=>{
        const [post,held]=group;
        if (n!==i+1||group.length!==2||post.row[0]!==91||held.row[0]!==92||post.row[1]!==held.row[1]||
            post.row[1]!==sequence[i]||post.index<=previous||held.index!==post.index+1) return false;
        const {actor,operation}=modelOperation(item,post.row[1]);
        let next=shared, snapshot=local[actor];
        if (operation===1) snapshot=shared;
        if (operation===2) next=(snapshot+1)>>>0;
        if (operation===3) snapshot=next=(shared+1)>>>0;
        if (operation===4) snapshot=(snapshot+1)>>>0;
        if (operation===5) { snapshot=(local[1]+local[2])>>>0;next=(shared+snapshot)>>>0; }
        if (post.row[3]!==next||held.row[3]!==snapshot) return false;
        local[actor]=snapshot;shared=next;previous=held.index;
        return true;
      })&&marker[2]===shared;
    }
    const section=summarySection(container,'interleaving-summary','Recorded model operations','This is a standalone C model. Operation indices are logical actions, not ticks; an indivisible modeled update is not a compiler or hardware atomic instruction.',horizon,valid,
      {operationCount:groups.size,finalCount:valid?shared:null});
    if (valid) metrics(section,[['Initial shared value',setup.row[2]],['Final recorded shared value',shared],['Recorded logical operations',groups.size]]);
    const table=makeTable('interleaving-table','Explicit model records in operation order.',['Operation','Actor / action','Local value after','Shared value after'],'Scrollable model operation records');
    for (const [n,group] of groups) {
      const post=group.find(e=>e.row[0]===91),held=group.find(e=>e.row[0]===92),id=post?.row[1]??held?.row[1];
      appendRow(table.body,[n,modelOperation(item,id).label,held?.row[3],post?.row[3]],{operationIndex:n,operationId:id,local:held?.row[3],shared:post?.row[3]});
    }
    section.append(table.wrap);
  }

  function renderSharedUpdate(container,rows,data,item,trace,skipped) {
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1);
    const entries=observedRows(rows,[91,92,93,94]);
    const setup=observeOne(entries,93,0),work=observeOne(entries,94,0);
    const observed=entries.filter(e=>e.row[0]===91||e.row[0]===92);
    let valid=horizon!==null&&!trace.inconsistent&&setup&&work&&entries.length===10&&
      setup.row[2]<=1000&&[0,1].includes(setup.row[3])&&work.row[2]>=10&&work.row[2]<=6000&&work.row[3]>=1&&work.row[3]<=4&&
      setup.index<work.index&&work.index<(observed[0]?.index??-1)&&
      marker[1]===2&&[1,2].every(tag=>{
        const group=observed.filter(e=>e.row[1]===tag);
        return knownTag(item,trace,tag)&&group.length===4&&group[0].row[0]===91&&group[0].row[3]===1&&
          group[1].row[0]===92&&group[1].row[2]===1&&group[2].row[0]===92&&group[2].row[2]===2&&
          group[3].row[0]===91&&group[3].row[3]===2&&group[0].row[2]<=group[3].row[2]&&group[3].row[2]<=horizon&&
          group[2].row[3]===((group[1].row[3]+1)>>>0)&&
          (setup.row[3]===0||(!observed.some(e=>e.row[1]!==tag&&e.index>group[1].index&&e.index<group[2].index&&e.row[0]===92)&&
            !rows.some((row,index)=>row[0]===1&&index>group[1].index&&index<group[2].index&&trace.contexts[index]?.tag!==tag)));
      });
    let final=marker?.[2];
    if (valid) {
      const accesses=observed.filter(e=>e.row[0]===92);
      if (setup.row[3]===1) {
        // In this balanced protected source protocol accesses and markers
        // are both within the region, excluding another participating task.
        let count=setup.row[2];
        for (const {row} of accesses) {
          if (row[2]===1&&row[3]!==count) {valid=false;break;}
          if (row[2]===2) count=row[3];
        }
        if (final!==count||final!==setup.row[2]+2) valid=false;
      } else {
        // An unprotected task can be preempted between its memory access
        // and the following diagnostic marker. Don't reconstruct shared
        // state from marker order. With two bounded increments, a read
        // observes the initial value or the other task's first increment;
        // after both finish, one of their recorded stores is the final value.
        const reads=accesses.filter(e=>e.row[2]===1).map(e=>e.row[3]);
        const initial=setup.row[2];
        // At least one task reads the original counter before either store.
        // If both read it, both stores are initial+1. Otherwise the task
        // observing initial+1 necessarily writes last, irrespective of
        // when its post-store event is recorded.
        if (!reads.includes(initial)||reads.some(value=>![initial,initial+1].includes(value))||
            !accesses.some(e=>e.row[2]===2&&e.row[3]===final)||
            final!==initial+(reads.every(value=>value===initial)?1:2)) valid=false;
      }
    }
    const section=summarySection(container,'shared-update-summary','Observed shared-counter actions','Read and store checkpoints follow capture order; no tick is sampled inside the region. In unprotected code preemption can occur between a memory access and its diagnostic marker, so marker order is not an exact memory-access timeline. Outside-region ticks and actual switch-in hooks are separate evidence. A completed unprotected run without loss is not a guarantee of exclusion.',horizon,valid,{finalCount:valid?final:null});
    if (valid) metrics(section,[['Initial counter',setup.row[2]],['Recorded stores',observed.filter(e=>e.row[0]===92&&e.row[2]===2).length],['Final observed counter',final]]);
    const table=makeTable('shared-update-table','Actual app records in capture order (untimed inner phases).',['Record','Task','Action','Outside-region tick','Value'],'Scrollable shared-update observations');
    for (const {row,index} of observed) appendRow(table.body,[index+1,tagName(item,row[1]),regionPhase(row[0],row[0]===91?row[3]:row[2],false),row[0]===91?row[2]:null,row[0]===92?row[3]:null],{sequence:index+1,taskTag:row[1],kind:row[0],phase:row[0]===91?row[3]:row[2],tick:row[0]===91?row[2]:null,value:row[0]===92?row[3]:null});
    section.append(table.wrap);
  }

  function renderProtection(container,rows,data,item,trace,skipped) {
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1);
    const entries=observedRows(rows,[91,92,93,94]);
    const setup=observeOne(entries,93,0),params=observeOne(entries,94,0);
    const observed=entries.filter(e=>[91,92].includes(e.row[0]));
    const low=observed.filter(e=>e.row[1]===1), highs=observed.filter(e=>e.row[1]===2);
    const [before,entered,finished,returned]=low, high=highs[0];
    const mode=setup?.row[3];
    let valid=horizon!==null&&!trace.inconsistent&&setup&&params&&entries.length===7&&marker[1]===2&&
      Object.hasOwn(PROTECTION_MODES,mode)&&setup.row[2]>=10&&setup.row[2]<=6000&&params.row[2]>=1&&params.row[2]<=4&&params.row[3]===20&&horizon>=params.row[3]&&
      [1,2].every(tag=>knownTag(item,trace,tag))&&low.length===4&&highs.length===1&&
      before.row[0]===91&&before.row[3]===1&&entered.row[0]===92&&entered.row[2]===1&&finished.row[0]===92&&finished.row[2]===2&&returned.row[0]===91&&returned.row[3]===2&&
      high.row[0]===91&&high.row[3]===3&&setup.index<params.index&&params.index<observed[0].index&&
      before.row[2]<=returned.row[2]&&returned.row[2]<=horizon&&high.row[2]<=horizon&&entered.row[3]<=finished.row[3]&&finished.row[3]<10000;
    const delta=valid?finished.row[3]-entered.row[3]:null;
    if (valid&&(delta!==marker[2]||(mode===1&&delta!==0)||(mode!==2&&(
      high.index>entered.index&&high.index<finished.index||
      rows.some((row,index)=>row[0]===1&&index>entered.index&&index<finished.index&&trace.contexts[index]?.tag!==1))))) valid=false;
    const section=summarySection(container,'protection-summary','Observed protection-region checkpoints','Hook-count values are sampled inside the region without reading kernel ticks there. A zero delta alone does not prove a timer opportunity occurred. A reschedule may happen before the suspend/critical API returns; no exact mask duration or physical latency is inferred.',horizon,valid,{mode,hookDelta:valid?delta:null});
    if (valid) {
      metrics(section,[['Region choice',PROTECTION_MODES[mode]],['Hook count just inside entry',entered.row[3]],['Hook count before exit',finished.row[3]],['Observed hook-count change',delta]]);
      if (delta===0) section.append(el('p','No tick-hook call was observed between the two samples. Compare with the same workload in the other mode; this run alone does not establish a timer boundary.','hint'));
    }
    const table=makeTable('protection-table','Actual sampled checkpoints in capture order.',['Record','Task','Action','Outside-region tick','Hook count'],'Scrollable protection-region records');
    for(const {row,index} of observed) appendRow(table.body,[index+1,tagName(item,row[1]),regionPhase(row[0],row[0]===91?row[3]:row[2],true),row[0]===91?row[2]:null,row[0]===92?row[3]:null],{sequence:index+1,taskTag:row[1],kind:row[0],phase:row[0]===91?row[3]:row[2],tick:row[0]===91?row[2]:null,hookCount:row[0]===92?row[3]:null});
    section.append(table.wrap);
  }

  function renderSingleOwner(container,rows,data,item,trace,skipped) {
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1);
    const entries=observedRows(rows,[91,92,93,94,96,97,110]), setup=entries.filter(e=>e.row[0]===110),subtotals=entries.filter(e=>e.row[0]===96),samples=entries.filter(e=>e.row[0]===97);
    const groups=new Map();
    for (const entry of entries.filter(e=>[91,92,93,94].includes(e.row[0]))) {
      const group=groups.get(entry.row[1])||[];group.push(entry);groups.set(entry.row[1],group);
    }
    const items=[...groups].map(([id,group])=>({id,group,call:observeOne(group,91),returned:observeOne(group,92),received:observeOne(group,93),total:observeOne(group,94)}));
    let valid=horizon!==null&&!trace.inconsistent&&setup.length===2&&subtotals.length===2&&samples.length===2&&
      [1,2].every(tag=>knownTag(item,trace,tag)&&observeOne(setup,110,tag)&&observeOne(subtotals,96,tag))&&
      knownTag(item,trace,3)&&marker[1]===items.length&&items.length>0&&items.every(({id,group,call,returned,received,total})=>
        [1,2].includes(Math.floor(id/10))&&id%10>0&&group.length===4&&call&&returned&&received&&total&&
        call.index<returned.index&&call.index<received.index&&received.index<total.index&&
        call.row[2]<=returned.row[2]&&call.row[2]<=received.row[2]&&returned.row[2]<=horizon&&received.row[2]<=horizon&&
        returned.row[3]===1&&call.row[3]===received.row[3]&&received.row[2]===total.row[2]);
    let final=0;
    if (valid) {
      for (const tag of [1,2]) {
        const plan=observeOne(setup,110,tag),actual=observeOne(subtotals,96,tag),group=items.filter(op=>Math.floor(op.id/10)===tag).sort((a,b)=>a.call.index-b.call.index);
        if (!group.length||plan.row[2]<1||plan.row[2]>3||plan.row[3]<1||plan.row[3]>100||plan.row[2]!==group.length||actual.row[2]!==group.length||plan.index>=group[0].call.index||
            actual.index<=group.at(-1).returned.index||!group.every((op,i)=>op.id%10===i+1&&op.call.row[3]===plan.row[3]&&
              (!i||group[i-1].returned.index<op.call.index&&group[i-1].received.index<op.received.index))||
            actual.row[3]!==group.reduce((sum,op)=>(sum+op.received.row[3])>>>0,0)) valid=false;
      }
      if (!samples.every(e=>e.row[1]===0&&e.row[2]<=horizon&&e.row[3]===0)||samples[1].row[2]!==horizon||
          samples[0].index>=Math.min(...items.map(op=>op.call.index))||samples[1].index<=Math.max(...items.map(op=>Math.max(op.returned.index,op.total.index)),...subtotals.map(e=>e.index))) valid=false;
      let previousTotal=-1;
      for (const op of items.slice().sort((a,b)=>a.received.index-b.received.index)) {
        final=(final+op.received.row[3])>>>0;
        if (op.total.row[3]!==final||previousTotal>=op.received.index) valid=false;
        previousTotal=op.total.index;
      }
      if (final!==marker[2]) valid=false;
    }
    const section=summarySection(container,'single-owner-summary','Observed contribution messages','Producers send by-value contributions and record private subtotals. One owner records actual received amounts and cumulative values. A higher-priority receiver can return before the sender returns; no internal queue timeline is reconstructed.',horizon,valid,{receivedCount:valid?items.length:null,total:valid?final:null});
    if (valid) metrics(section,[...subtotals.map(e=>[tagName(item,e.row[1])+' private subtotal',e.row[3]]),['Received items',items.length],['Owner final recorded total',final]]);
    const table=makeTable('single-owner-table','Observed messages and matching checkpoints, ordered by receive record when present.',['Contribution','Send call tick','Send return tick','Send result','Owner receive tick','Received amount','Owner total'],'Scrollable contribution records');
    for (const op of items.slice().sort((a,b)=>(a.received?.index??a.call?.index??0)-(b.received?.index??b.call?.index??0))) appendRow(table.body,[singleOwnerName(item,op.id),op.call?.row[2],op.returned?.row[2],op.returned?.row[3]===1?'Success':op.returned?.row[3]===0?'Failure':'Not recorded',op.received?.row[2],op.received?.row[3],op.total?.row[3]],{itemId:op.id,callTick:op.call?.row[2],returnTick:op.returned?.row[2],receiveTick:op.received?.row[2],amount:op.received?.row[3],total:op.total?.row[3]});
    section.append(table.wrap);
  }

  function synchronizationObservations(rows,data,item,trace,skipped) {
    const horizon=sealedHorizon(rows,data,skipped,true),marker=rows.at(-1);
    const entries=observedRows(rows,[82,83,85,87,88,95]);
    const capacity=observeOne(entries,87,0),samples=entries.filter(e=>e.row[0]===88),recordSamples=entries.filter(e=>e.row[0]===95);
    const stateSamples=observedRows(rows,[61]);
    const groups=new Map();
    for (const entry of entries.filter(e=>[82,83,85].includes(e.row[0]))) {
      const group=groups.get(entry.row[1])||[];group.push(entry);groups.set(entry.row[1],group);
    }
    const ops=[...groups].map(([id,group])=>({id,tag:Math.floor(id/100),ordinal:id%100,group,call:observeOne(group,82),returned:observeOne(group,83),sample:observeOne(group,85)}));
    ops.sort((a,b)=>(a.call?.index??Number.MAX_SAFE_INTEGER)-(b.call?.index??Number.MAX_SAFE_INTEGER));
    for (const op of ops) if(op.call)Object.assign(op,decodeQueueCall(op.call.row[3]));
    const binary=item.scenario.endsWith('-binary-semaphore-signal'),mutex=item.scenario.endsWith('-mutex-ownership-and-timeout');
    const maximum=capacity?.row[3],first=samples[0],last=samples.at(-1);
    let valid=horizon!==null&&!trace.inconsistent&&capacity&&entries.filter(e=>e.row[0]===87).length===1&&maximum>0&&
      ((binary||mutex)?maximum===1:maximum>=2&&maximum<=3)&&capacity.row[2]<=horizon&&horizon-capacity.row[2]>=10&&samples.length>=2&&
      samples.every(e=>e.row[1]===0&&e.row[2]<=horizon&&e.row[3]<=maximum&&e.index>capacity.index)&&
      ops.length===marker[1]&&ops.length>0&&ops.every(op=>{
        const {group,call,returned,sample}=op;
        return group.length===3&&call&&returned&&sample&&op.queue===0&&Object.hasOwn(SYNC_OPERATIONS,op.operation)&&
          knownTag(item,trace,op.tag)&&op.ordinal>0&&(op.operation!==1||op.wait===0)&&
          call.index<returned.index&&returned.index<sample.index&&call.row[2]<=returned.row[2]&&returned.row[2]<=sample.row[2]&&sample.row[2]<=horizon&&
          [0,1].includes(returned.row[3])&&sample.row[3]<=maximum&&first.index<call.index&&last.index>sample.index;
      })&&stateSamples.every(({row,index})=>trace.contexts[index]?.known&&!trace.contexts[index]?.invalid&&row[2]<=horizon&&STATE_NAMES[row[3]]);
    const successful=ops.filter(op=>op.returned?.row[3]===1),gives=successful.filter(op=>op.operation===1),takes=successful.filter(op=>op.operation===2);
    if (valid&&(successful.length!==marker[2]||first.row[3]!== (binary?0:maximum)||last.row[2]!==horizon||last.row[3]!==first.row[3]+gives.length-takes.length)) valid=false;
    if (valid) {
      // Actual observer snapshots of the waiting worker, paired with
      // independently sampled counts at the same recorded tick.
      const middle=samples.slice(1,-1),tag=binary?1:mutex?2:3;
      const expected=binary?3:mutex?1:2;
      if (middle.length!==expected||stateSamples.length!==expected||!middle.every((sample,i)=>
          stateSamples.some(state=>state.index>samples[i].index&&state.index<sample.index&&
            state.row[2]===sample.row[2]&&trace.contexts[state.index]?.tag===tag))) valid=false;
    }
    const tags=[...new Set(ops.map(op=>op.tag))];
    if (valid) {
      const participants=mutex||binary?[1,2]:[1,2,3];
      if(tags.length!==participants.length||!participants.every(tag=>tags.includes(tag)))valid=false;
      if(binary&&(ops.length!==6||ops.filter(op=>op.tag===1&&op.operation===2).length!==3||
          ops.filter(op=>op.tag===2&&op.operation===1).length!==3||
          !ops.every(op=>op.tag!==1||(op.ordinal===1?op.wait===4:op.ordinal===2?op.wait===0:op.wait>=1&&op.wait<=2))))valid=false;
    }
    if (valid) for(const tag of tags) {
      const group=ops.filter(op=>op.tag===tag);
      if(!group.every((op,i)=>op.ordinal===i+1&&(!i||group[i-1].sample.index<op.call.index)))valid=false;
      // A binary signal may be given by another task. In these specific
      // permit/mutex protocols only successful takers later give once.
      if (!binary&&(group[0].operation!==2||group.length!==(group[0].returned.row[3]===1?2:1)||
          (group.length===2&&(group[1].operation!==1||group[1].returned.row[3]!==1)))) valid=false;
    }
    if (valid&&!binary&&(last.row[3]!==maximum||!ops.every(op=>op.operation!==2||
        (mutex&&op.tag===1?op.wait===0&&op.returned.row[3]===1:op.wait>=1&&op.wait<=5)))) valid=false;
    if (valid&&mutex) {
      // The application logs record values under its own successful take.
      // Validate paired observations and transfer ordering; do not claim
      // a hidden holder query or a precise instant of ownership transfer.
      const orderedTakes=takes.slice().sort((a,b)=>a.returned.index-b.returned.index);
      const final=observeOne(recordSamples,95,0);
      if(recordSamples.length!==2*takes.length+1||!final||final.index<=Math.max(...ops.map(op=>op.sample.index))||recordSamples.some(e=>e.row[3]!==2*e.row[2]))valid=false;
      let previousGive=null,previousValues=null;
      for(const take of orderedTakes) {
        const give=gives.find(op=>op.tag===take.tag),before=observeOne(recordSamples,95,take.id),after=give&&observeOne(recordSamples,95,give.id);
        if(!give||!before||!after||take.sample.index>=before.index||before.index>=after.index||after.index>=give.call.index||
           (previousGive&&previousGive.call.index>=take.returned.index)||
           (!previousValues&&before.row[2]!==0)||
           (previousValues&&(before.row[2]!==previousValues.row[2]||before.row[3]!==previousValues.row[3]))||
           after.row[2]-before.row[2]<1||after.row[2]-before.row[2]>8){valid=false;break;}
        previousGive=give;previousValues=after;
      }
      if(!previousValues||!final||final.row[2]!==previousValues.row[2]||final.row[3]!==previousValues.row[3])valid=false;
    } else if (recordSamples.length) valid=false;
    return {horizon,valid:Boolean(valid),maximum,ops,samples,stateSamples,recordSamples,successful,gives,takes};
  }

  function renderSynchronization(container,rows,data,item,trace,skipped) {
    const {horizon,valid,maximum,ops,samples,stateSamples,recordSamples,successful,gives,takes}=synchronizationObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'synchronization-summary','Observed synchronization operations','API call and return checkpoints are separate from count and state samples. A successful give can enable a waiting task before the giver records return. Counts do not identify a holder or continuously measure wait lists.',horizon,valid,{operationCount:ops.length,successCount:valid?successful.length:null,capacity:maximum,acceptedGives:valid?gives.length:null,acceptedTakes:valid?takes.length:null});
    if (valid) metrics(section,[['Recorded capacity',maximum],['Successful gives',gives.length],['Successful takes',takes.length],['Initial / final sampled count',samples[0].row[3]+' / '+samples.at(-1).row[3]]]);
    const table=makeTable('synchronization-table','Actual API brackets in call-record order.',['Call / return record','Task / operation','Requested wait (ticks)','Call tick','Return tick','Result','Elapsed ticks'],'Scrollable synchronization observations');
    for (const op of ops) appendRow(table.body,[(op.call?op.call.index+1:'—')+' / '+(op.returned?op.returned.index+1:'—'),tagName(item,op.tag)+' · '+(SYNC_OPERATIONS[op.operation]||'Unknown'),op.wait,op.call?.row[2],op.returned?.row[2],op.returned?.row[3]===1?'Success':op.returned?.row[3]===0?'Failure':'Not recorded',valid?op.returned.row[2]-op.call.row[2]:null],{operationId:op.id,taskTag:op.tag,operation:op.operation,requestedWait:op.wait,callTick:op.call?.row[2],returnTick:op.returned?.row[2],success:op.returned?.row[3]});
    section.append(table.wrap);
    const counts=[...samples.map(e=>({...e,label:'Observer sample'})),...ops.filter(op=>op.sample).map(op=>({...op.sample,label:'After '+operationName(item,op.id)+' returned'}))].sort((a,b)=>a.index-b.index);
    const countTable=makeTable('semaphore-count-table','Actual count samples in capture order.',['Record','Tick','Sample origin','Count'],'Scrollable synchronization count samples');
    for(const {row,index,label} of counts)appendRow(countTable.body,[index+1,row[2],label,row[3]],{sequence:index+1,tick:row[2],count:row[3]});
    section.append(countTable.wrap);
    if(stateSamples.length){
      const states=makeTable('synchronization-state-table','Actual task-state samples, not continuous state.',['Record','Task','Tick','State'],'Scrollable synchronization state samples');
      for(const {row,index} of stateSamples)appendRow(states.body,[index+1,lifeLabel(trace.contexts[index],row[1]),row[2],STATE_NAMES[row[3]]||'Unknown'],{sequence:index+1,tick:row[2],stateCode:row[3]});
      section.append(states.wrap);
    }
    if(recordSamples.length){
      const recordTable=makeTable('mutex-record-table','Application-record snapshots under the source protocol or after owners finish.',['Record','Observer / operation','Count','Checksum'],'Scrollable protected application record samples');
      for(const {row,index} of recordSamples)appendRow(recordTable.body,[index+1,row[1]===0?'Final observer':operationName(item,row[1]),row[2],row[3]],{sequence:index+1,operationId:row[1],count:row[2],checksum:row[3]});
      section.append(recordTable.wrap);
    }
    section.append(el('p','Elapsed ticks are measured between recorded checkpoints, not exact blocked duration or measured CPU time.','hint'));
  }

  // Chapter 10–11 summaries validate the declared bounded source protocol.
  // Only actual checkpoints, API returns and sampled fields are presented;
  // no continuous private scheduler/notification/flag state is reconstructed.
  function priorityInversionObservations(rows,data,item,trace,skipped) {
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1),hold=item.scenario.endsWith('-shorten-mutex-hold');
    const entries=observedRows(rows,[120,121,122,123,124,125,126,127]);
    const setup=observeOne(entries,120),capture=observeOne(entries,121,0),points=entries.filter(e=>e.row[0]===122);
    const samples=entries.filter(e=>e.row[0]===123),states=observedRows(rows,[61]);
    const work=entries.filter(e=>e.row[0]===124),records=entries.filter(e=>e.row[0]===127),plan=observeOne(entries,125,2),completion=observeOne(entries,126,2);
    const mode=setup?.row[2],delay=setup?.row[3],end=capture?.row[2];
    const phases=tag=>points.filter(e=>e.row[1]===tag);
    const low=phases(1),high=phases(2),medium=phases(3);
    const highWait=high.length>=2 ? high[1].row[2]-high[0].row[2] : null;
    let valid=horizon!==null&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&!trace.inconsistent&&rows.every(row=>[1,40,41,42,61,90,100,120,121,122,123,124,125,126,127].includes(row[0]))&&
      setup&&capture&&setup.index<capture.index&&setup.row[1]===(hold?1:0)&&
      (hold?[0,1].includes(mode)&&delay>=2&&delay<=5&&end===6:[0,1,2].includes(mode)&&delay>=2&&delay<=4&&end>=5&&end<=7)&&
      capture.row[3]===10&&horizon>=10&&[1,2,3,4].every(tag=>knownTag(item,trace,tag))&&
      entries.filter(e=>[120,121].includes(e.row[0])).length===2&&points.length===10&&
      [low,high].every(group=>group.length===4&&group.every((e,i)=>e.row[3]===i+1&&e.row[2]<=horizon&&(!i||e.row[2]>=group[i-1].row[2])))&&
      medium.length===2&&medium[0].row[3]===1&&medium[1].row[3]===3&&medium[0].row[2]<=medium[1].row[2]&&medium[1].row[2]<=horizon&&
      samples.length===4&&states.length===4&&samples.every((sample,i)=>{
        const state=states[i];
        return sample.row[1]===state.row[2]&&sample.row[1]<=horizon&&sample.row[2]===1&&[1,3].includes(sample.row[3])&&
          state.index<sample.index&&(!i||state.index>samples[i-1].index&&state.row[2]>=states[i-1].row[2])&&
          trace.contexts[state.index]?.tag===1&&trace.contexts[state.index]?.known&&!trace.contexts[state.index]?.invalid&&Boolean(STATE_NAMES[state.row[3]]);
      })&&samples[3].row[1]===horizon&&samples[0].row[3]===1&&samples[3].row[3]===1&&
      marker[1]===highWait&&highWait>=0;
    if(valid) {
      const protectedUse=hold||mode!==0,origin=samples[0].row[1];
      if(capture.index>=states[0].index||samples[0].index>=Math.min(low[0].index,high[0].index,medium[0].index)||
        samples[3].index<=Math.max(low[3].index,high[3].index,medium[1].index)||horizon-origin<10||
        high[0].row[2]<origin+1||medium[0].row[2]<origin+2||medium[1].row[2]<origin+end||
        samples[1].row[1]<origin+2||samples[2].row[1]<origin+3||(!hold&&low[2].row[2]-low[1].row[2]<delay))valid=false;
      // A give can wake the other task before its return checkpoint. Check
      // acquire-to-give-call brackets, not an invented instant of handoff.
      if(protectedUse&&!((low[2].index<high[1].index)||(high[2].index<low[1].index)))valid=false;
      if(!protectedUse&&(low[0].row[2]!==low[1].row[2]||highWait!==0))valid=false;
      const canInherit=hold?mode===1:mode===2;
      const lowSwitches=observedRows(rows,[1]).filter(e=>trace.contexts[e.index]?.tag===1);
      const inherited=lowSwitches.filter(e=>e.row[3]===3);
      if(!lowSwitches.length||lowSwitches.some(e=>![1,3].includes(e.row[3]))||
        (!canInherit&&(inherited.length||samples.some(s=>s.row[3]!==1)))||
        inherited.some(e=>e.index<=high[0].index||e.index>=low[2].index)||
        samples.some(s=>s.row[3]===3&&(s.index<=high[0].index||s.index>=high[1].index||!inherited.length))||
        (canInherit&&highWait>0&&samples.some(s=>s.row[1]>high[0].row[2]&&s.index>high[0].index&&s.index<Math.min(low[2].index,high[1].index)&&s.row[3]!==3)))valid=false;
      if(!hold&&(work.length||records.length||entries.some(e=>[125,126].includes(e.row[0]))||marker[2]!==mode))valid=false;
      if(hold){
        const prep=work.filter(e=>e.row[1]===1&&e.row[3]!==3),commits=work.filter(e=>e.row[3]===3);
        const final=observeOne(records,127,0);
        if(work.length!==4||work.some(e=>e.row[2]>horizon)||prep.length!==2||prep[0].row[3]!==1||prep[1].row[3]!==2||prep[1].row[2]<prep[0].row[2]||
          prep[1].row[2]-prep[0].row[2]<delay||(mode===1?(prep[0].index<=low[1].index||prep[1].index>=low[2].index||prep[0].row[2]<low[1].row[2]||prep[1].row[2]>low[2].row[2]):prep[1].index>=low[0].index||prep[1].row[2]>low[0].row[2])||
          commits.length!==2||!plan||!completion||entries.filter(e=>[125,126].includes(e.row[0])).length!==2||plan.row[2]!==origin+1||plan.row[3]!==origin+3||
          plan.index>=high[0].index||completion.index<=high[3].index||completion.row[2]!==high[3].row[2]||completion.row[2]>horizon||completion.row[3]!==Number(completion.row[2]<=plan.row[3])||
          records.length!==3||!final||final.index<=Math.max(low[3].index,high[3].index,medium[1].index)||final.row[2]!==marker[2]||records.some(e=>e.row[3]!==2*e.row[2]))valid=false;
        if(valid){
          let previous=0;
          for(const commit of commits){
            const tag=commit.row[1],group=tag===1?low:tag===2?high:[];
            const record=observeOne(records,127,tag);
            if(!group.length||!record||commit.index<=group[1].index||commit.index>=record.index||record.index>=group[2].index||
              commit.row[2]<group[1].row[2]||commit.row[2]>group[2].row[2]||record.row[2]-previous!==(tag===1?2:3)){valid=false;break;}
            previous=record.row[2];
          }
          if(previous!==final.row[2])valid=false;
        }
      }
    }
    return {horizon,valid:Boolean(valid),hold,mode,delay,highWait,points,samples,states,work,records,plan,completion,low,high,medium};
  }

  function renderPriorityInversion(container,rows,data,item,trace,skipped) {
    const {horizon,valid,hold,mode,delay,highWait,points,samples,states,work,records,plan,completion,low,high,medium}=priorityInversionObservations(rows,data,item,trace,skipped);
    const modes=hold?{0:'Private preparation before mutex',1:'Private preparation inside mutex'}:{0:'No lock',1:'Binary semaphore',2:'Mutex'};
    const section=summarySection(container,'priority-inversion-summary','Observed resource checkpoints and priority samples','The intervals below are measured between application checkpoints, not exact lock ownership, continuous scheduler state or physical time. A give can awaken another task before its own return is recorded. Base and effective priorities are two actual API samples of Low; kernel switch-in hooks are separate evidence.',horizon,valid,{mode,highWait:valid?highWait:null,highCompletion:valid&&hold?completion.row[2]:null,onTime:valid&&hold?Boolean(completion.row[3]):null});
    if(valid)metrics(section,[['Recorded mode',modes[mode]],['High request-to-entry (ticks)',highWait],['Low entry-to-leave checkpoints (ticks)',low[2].row[2]-low[1].row[2]],['Medium busy interval checkpoints',medium[0].row[2]+' → '+medium[1].row[2]],...(hold?[['High planned due tick',plan.row[3]],['High observed completion tick',completion.row[2]],['Deadline result',completion.row[3]?'On time':'Late']]:[])]);
    const phaseTable=makeTable('priority-resource-table','Actual resource checkpoints, in capture order.',['Record','Task','Tick','Checkpoint'],'Scrollable resource checkpoints');
    for(const {row,index} of points)appendRow(phaseTable.body,[index+1,tagName(item,row[1]),row[2],lockPhase(row[1],row[3])],{sequence:index+1,taskTag:row[1],tick:row[2],phase:row[3]});
    section.append(phaseTable.wrap);
    const sampleTable=makeTable('priority-sample-table','Actual Low task samples, not a continuous priority or state history.',['Tick','Base priority','Effective priority','Sampled state'],'Scrollable Low priority samples');
    for(const {row,index} of samples){const state=states.filter(s=>s.row[2]===row[1]&&s.index<index&&trace.contexts[s.index]?.tag===1).at(-1);appendRow(sampleTable.body,[row[1],row[2],row[3],state?STATE_NAMES[state.row[3]]:null],{sequence:index+1,tick:row[1],basePriority:row[2],effectivePriority:row[3],stateCode:state?.row[3]});}
    section.append(sampleTable.wrap);
    if(work.length){const table=makeTable('priority-work-table','Recorded preparation and commit checkpoints.',['Record','Task','Tick','Checkpoint'],'Scrollable preparation checkpoints');for(const {row,index} of work)appendRow(table.body,[index+1,tagName(item,row[1]),row[2],PREP_PHASES[row[3]]||'Unknown'],{sequence:index+1,taskTag:row[1],tick:row[2],phase:row[3]});section.append(table.wrap);}
    if(records.length){const table=makeTable('priority-record-table','Record snapshots under the lesson protocol or after all owners finish.',['Record','Task','Count','Checksum'],'Scrollable committed record samples');for(const {row,index} of records)appendRow(table.body,[index+1,row[1]===0?'Final observer':tagName(item,row[1]),row[2],row[3]],{sequence:index+1,taskTag:row[1],count:row[2],checksum:row[3]});section.append(table.wrap);}
    if(valid&&!hold&&mode===0)section.append(el('p','No lock is configured. These are intended resource-use intervals, not evidence of exclusive ownership. The example has no shared mutable protected payload.','hint'));
  }

  function notificationObservations(rows,data,item,trace,skipped){
    const group=item.events==='event-group',counting=item.scenario.endsWith('-notification-burst-count'),shared=item.scenario.endsWith('-event-group-shared-flags');
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1),entries=observedRows(rows,[111,112,113,114,115]),states=observedRows(rows,[61]);
    const samples=entries.filter(e=>e.row[0]===115),observers=samples.filter(e=>e.row[1]===0),byId=new Map();
    for(const e of entries.filter(e=>e.row[0]!==115||e.row[1]!==0)){const list=byId.get(e.row[1])||[];list.push(e);byId.set(e.row[1],list);}
    const ops=[...byId].map(([id,list])=>({id,tag:Math.floor(id/100),ordinal:id%100,list,call:observeOne(list,111),ret:observeOne(list,112),args:observeOne(list,113),payload:observeOne(list,114),sample:observeOne(list,115)}));
    for(const op of ops){if(op.call)Object.assign(op,decodeQueueCall(op.call.row[3]));op.result=op.ret?.row[3];}
    ops.sort((a,b)=>(a.call?.index??Infinity)-(b.call?.index??Infinity));
    const sends=ops.filter(op=>[1,2].includes(op.operation)),waits=ops.filter(op=>[3,4].includes(op.operation));
    const maskMax=shared?1:3;
    function matched(op){return group?Boolean(op.args&&groupMatched(op.args.row[2],op.args.row[3],op.result)):op.result>0;}
    const successes=waits.filter(matched);
    const tags=shared?[1,2,3,4]:[1,2,3];
    let valid=horizon!==null&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&!trace.inconsistent&&rows.every(row=>[1,40,41,42,61,90,100,111,112,113,114,115].includes(row[0]))&&
      horizon>=(group?(shared?7:6):8)&&tags.every(tag=>knownTag(item,trace,tag))&&
      ops.length===marker[1]&&successes.length===marker[2]&&ops.every(op=>{
        const {call,ret,args,payload,sample,operation,wait,result,list}=op;
        if(!call||!ret||op.queue!==0||!op.ordinal||call.index>=ret.index||call.row[2]>ret.row[2]||ret.row[2]>horizon||
          (args&&args.index>=call.index)||([1,2].includes(operation)&&wait!==0)||
          ([3,4].includes(operation)&&!matched(op)&&ret.row[2]-call.row[2]<wait)||
          list.length!==2+Number(Boolean(args))+Number(Boolean(payload))+Number(Boolean(sample)))return false;
        if(group){
          if(!args||payload||result>maskMax)return false;
          if(operation===2)return (shared?args.row[2]===1:[1,2].includes(args.row[2]))&&args.row[3]===0&&sample&&ret.index<sample.index&&ret.row[2]<=sample.row[2]&&sample.row[2]<=horizon&&sample.row[3]<=maskMax;
          return operation===4&&!sample&&args.row[2]===maskMax&&args.row[3]<=3&&(shared?!(args.row[3]&2)&&wait===(op.id===102?2:5):wait>=3&&wait<=5);
        }
        if(sample)return false;
        if(counting){if(payload)return false;if(operation===1)return !args&&result===1;return operation===3&&wait===1&&args&&args.row[2]===0&&args.row[3]<=1&&result<=4;}
        if(operation===2)return args&&[1,2].includes(args.row[2])&&args.row[3]===0&&result===1&&!payload;
        return operation===4&&wait===2&&args&&args.row[2]<=3&&args.row[3]===0&&[0,1].includes(result)&&
          (result===1?payload&&payload.index>ret.index&&payload.row[2]===ret.row[2]&&payload.row[3]>0&&payload.row[3]<=3:!payload);
      });
    if(valid){
      const participants=shared?[1,2,3]:[1,2];
      for(const tag of participants){const items=ops.filter(op=>op.tag===tag);if(!items.length||!items.every((op,i)=>op.ordinal===i+1&&(!i||Math.max(items[i-1].ret.index,items[i-1].payload?.index??-1,items[i-1].sample?.index??-1)<(op.args?.index??op.call.index))))valid=false;}
      if(ops.some(op=>!participants.includes(op.tag)))valid=false;
      const expectedSendTag=shared?3:2;
      if(sends.some(op=>op.tag!==expectedSendTag)||waits.some(op=>shared?![1,2].includes(op.tag):op.tag!==1))valid=false;
      if(group?(shared?waits.length!==3||waits.filter(op=>op.tag===1).length!==2||sends.length<1||sends.length>2:waits.length!==1||sends.length!==3):counting?waits.length!==4||sends.length<1||sends.length>4:waits.length!==3||sends.length<3||sends.length>4)valid=false;
      if(states.length!==(shared||!counting?2:1)||states.some(({row,index})=>!trace.contexts[index]?.known||trace.contexts[index]?.invalid||!STATE_NAMES[row[3]]||row[2]>horizon))valid=false;
      if(shared?states.filter(s=>trace.contexts[s.index]?.tag===1).length!==1||states.filter(s=>trace.contexts[s.index]?.tag===2).length!==1:states.some(s=>trace.contexts[s.index]?.tag!==1))valid=false;
    }
    if(valid){
      if(group){
        if(observers.length!==3||samples.length!==sends.length+3||observers[0].row[3]!==0||observers[2].row[2]!==horizon||
          observers.some((s,i)=>s.row[2]>horizon||s.row[3]>maskMax||(i&&s.row[2]<observers[i-1].row[2]))||
          ops.some(op=>observers[0].index>=op.call.index||observers[2].index<=Math.max(op.ret.index,op.sample?.index??-1))||
          !states.every(state=>observers.some((sample,i)=>i>0&&state.index<sample.index&&state.row[2]===sample.row[2]&&state.index>observers[i-1].index)))valid=false;
        if(!waits.every(op=>sends.some(s=>s.call.index<op.ret.index)||op.result===0))valid=false;
        // A result can contain only bits offered by an earlier recorded set
        // call. This is a consistency bound, not an inferred group state.
        for(const op of ops){const offered=sends.filter(s=>s.call.index<(op.ret?.index??-1)).reduce((mask,s)=>mask|s.args.row[2],0);if(op.result&~offered)valid=false;}
        for(const sample of samples){const offered=sends.filter(s=>s.call.index<sample.index).reduce((mask,s)=>mask|s.args.row[2],0);if(sample.row[3]&~offered)valid=false;}
        if(!shared&&sends.map(s=>s.args.row[2]).join(',')!=='1,1,2')valid=false;
        if(shared){
          const firstWaits=waits.filter(op=>op.ordinal===1),firstSet=sends[0];
          // In this bounded authored example both first waiters have begun
          // and are sampled Blocked before the single common Set. The Set
          // occurs before their wait budgets expire, and both return the
          // matching snapshot even with collective clear-on-match.
          if(waits.some(op=>op.args.row[3]!==waits[0].args.row[3])||firstWaits.length!==2||
            firstWaits.some(op=>op.call.index>=firstSet.call.index||op.ret.index<=firstSet.call.index||
              firstSet.call.row[2]>=op.call.row[2]+op.wait||!matched(op)||
              !states.some(st=>trace.contexts[st.index]?.tag===op.tag&&st.row[3]===2&&op.call.index<st.index&&st.index<firstSet.call.index&&st.row[2]<firstSet.call.row[2]))||
            sends.length===2&&firstWaits.some(op=>op.ret.index>=sends[1].call.index))valid=false;
        }
        // All operations have finished at the final sample. If a bit was
        // cleared on a matching wait, only a later Set can make it present
        // again. Use recorded Set calls (not their possibly delayed return).
        if(valid){const lastClear=waits.filter(op=>matched(op)&&(op.args.row[3]&1)).sort((a,b)=>a.ret.index-b.ret.index).at(-1);
          if(lastClear&&!shared){const later=sends.filter(op=>op.call.index>lastClear.ret.index).reduce((mask,op)=>mask|op.args.row[2],0);if(observers[2].row[3]!==later)valid=false;}
          else if(lastClear&&shared){const lastSet=sends.at(-1);if(observers[2].row[3]!==Number(lastSet.call.index>lastClear.ret.index))valid=false;}
          else {const offered=sends.reduce((mask,op)=>mask|op.args.row[2],0);if(observers[2].row[3]!==offered)valid=false;}
        }
      } else if(counting){
        // All source-defined offers finish before receiver takes; validate
        // the actual returned count sequence under its recorded policy.
        if(waits.some(op=>op.args.row[3]!==waits[0].args.row[3])||Math.max(...sends.map(s=>s.ret.index))>=waits[0].call.index)valid=false;
        let pending=sends.length;
        for(const op of waits){if(op.result!==pending)valid=false;if(pending)pending=op.args.row[3]?0:pending-1;}
      }else{
        if(waits.some(op=>op.args.row[2]!==waits[0].args.row[2])||sends.at(-1).args.row[2]!==1||sends.at(-2).args.row[2]!==2||sends.slice(0,-2).some(s=>s.args.row[2]!==1))valid=false;
        // The authored receiver consumes a completed initial burst, then
        // performs a wait with no new offer before the later sample set.
        // Compare actual returned values/status against this recorded
        // bracket and policy; never display inferred hidden slot state.
        const later=sends.at(-1),initial=sends.slice(0,-1),firstMask=initial.reduce((mask,s)=>mask|s.args.row[2],0);
        if(initial.some(s=>s.ret.index>=waits[0].call.index)||waits[1].ret.index>=later.call.index||later.call.index>=waits[2].ret.index||
          waits[0].result!==1||waits[0].payload?.row[3]!==firstMask||waits[1].result!==0||waits[2].result!==1||
          waits[2].payload?.row[3]!==((firstMask&~waits[0].args.row[2])|later.args.row[2]))valid=false;
      }
    }
    return {horizon,valid:Boolean(valid),group,counting,shared,ops,sends,waits,successes,samples,states,matched};
  }

  function renderNotificationEvents(container,rows,data,item,trace,skipped){
    const {horizon,valid,group,counting,ops,sends,waits,successes,samples,states,matched}=notificationObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,group?'event-group-summary':'notifications-summary',group?'Observed event-group operations':'Observed notification operations',group?'Set intent, returned bit snapshots and separately sampled current bits are different records. Wait success means the requested condition matches the returned snapshot. A setter may return after a released waiter; the trace does not reconstruct hidden wait lists or a continuous flag state.':counting?'The returned count is the real API result before clearing or decrementing; summing nonzero returns is not a count of occurrences. No hidden notification state is reconstructed.':'Notification wait status, successful value and set-bit intent are separate. A timeout reports no newly received notification even if a value is retained; no failed-wait payload or hidden pending state is inferred.',horizon,valid,{operationCount:ops.length,offerCount:valid?sends.length:null,successCount:valid?successes.length:null,waitCount:valid?waits.length:null});
    if(valid)metrics(section,[[group?'Recorded Set calls':'Accepted notification offers',sends.length],[group?'Wait conditions matched':'Successful takes / waits',successes.length],['Recorded takes / waits',waits.length-successes.length+' not successful / '+waits.length+' total']]);
    const table=makeTable(group?'event-group-table':'notifications-table','Actual API call/return brackets in call-record order.',['Record call / return','Task / API','Input / policy','Requested wait (ticks)','Call tick','Return tick','Actual return','Elapsed ticks'],'Scrollable notification and flag observations');
    const input=op=>{if(op.operation===1)return 'Increment by one';if(!op.args)return '—';const [, ,mask,policy]=op.args.row;if(op.operation===2)return 'Set '+bitMask(mask);if(op.operation===3)return policy?'Clear all pending count':'Decrement one';return group?bitMask(mask)+' · '+(policy&2?'All':'Any')+' · '+(policy&1?'Clear on match':'Keep'):'Clear on exit '+bitMask(mask);};
    const returned=op=>{if(!op.ret)return 'Not recorded';if(group)return bitMask(op.result)+(op.operation===4&&op.args?(matched(op)?' · Condition matched':' · Condition not met'):'');if(op.operation===3)return op.result+' · '+(op.result?'Nonzero count':'No count');if(op.operation===4)return op.result===1?'Success'+(op.payload?' · '+bitMask(op.payload.row[3]):' · value missing'):op.result===0?'No new notification':'Unknown';return op.result===1?'Accepted':op.result===0?'Failed':'Unknown';};
    for(const op of ops)appendRow(table.body,[(op.call?op.call.index+1:'—')+' / '+(op.ret?op.ret.index+1:'—'),tagName(item,op.tag)+' · '+noticeApi(item.events,op.operation),input(op),op.wait,op.call?.row[2],op.ret?.row[2],returned(op),valid?op.ret.row[2]-op.call.row[2]:null],{operationId:op.id,taskTag:op.tag,operation:op.operation,requestedWait:op.wait,callTick:op.call?.row[2],returnTick:op.ret?.row[2],result:op.result,mask:op.args?.row[2],policy:op.args?.row[3],payload:op.payload?.row[3],matched:valid&&[3,4].includes(op.operation)?matched(op):null});
    section.append(table.wrap);
    if(samples.length){const table=makeTable('event-bits-sample-table','Actual current flags sampled separately from set or wait returns.',['Record','Tick','Sample origin','Bits'],'Scrollable current event-group bit samples');for(const {row,index} of samples)appendRow(table.body,[index+1,row[2],row[1]===0?'Observer':operationName(item,row[1])+' after return',bitMask(row[3])],{sequence:index+1,operationId:row[1],tick:row[2],bits:row[3]});section.append(table.wrap);}
    if(states.length){const table=makeTable('notification-state-table','Actual state samples, not continuous state.',['Record','Task','Tick','State'],'Scrollable sampled task states');for(const {row,index} of states)appendRow(table.body,[index+1,lifeLabel(trace.contexts[index],row[1]),row[2],STATE_NAMES[row[3]]||'Unknown'],{sequence:index+1,tick:row[2],taskTag:trace.contexts[index]?.tag,stateCode:row[3]});section.append(table.wrap);}
    section.append(el('p','Elapsed ticks are measured from recorded call to recorded return, not exact blocked duration, CPU time or physical latency.','hint'));
  }

  function uniqueTaskTag(item,trace,tag){return knownTag(item,trace,tag)&&trace.lifetimes.filter(life=>life.tag===tag&&life.known&&!life.invalid).length===1;}
  function selectedTagBefore(switches,trace,index){return trace.contexts[switches.filter(e=>e.index<index).at(-1)?.index]?.tag;}
  function recordedStatus(value,yes,no){return value===1?yes:value===0?no:value===undefined?'Not recorded':'Unknown ('+value+')';}
  // A time sample can be recorded after an intervening preemption. Use
  // compatibility with any relevant earlier selection and its next hook,
  // including equal-tick ambiguity, not the latest hook as an exact lower
  // bound on when the sample was taken. No continuous state is displayed.
  function selectionCompatible(switches,trace,tag,index,time,after=-1){
    return switches.some((e,i)=>e.index>after&&e.index<index&&trace.contexts[e.index]?.tag===tag&&e.row[2]<=time&&
      (!(switches[i+1]?.index<index)||switches[i+1].row[2]>=time));
  }

  // Chapter 12 and 13 bounded diagnostic conventions. Actual app and kernel
  // rows are the only evidence; timing gaps and hidden queues are not drawn.
  function isrDeferredObservations(rows,data,item,trace,skipped){
    const queue=item.scenario.endsWith('-isr-queue-deferred-work'),horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1);
    const app=observedRows(rows,[130,131,132,133,134,135,136,137,138,139,140,141,142,143]),states=observedRows(rows,[61]);
    const setup=observeOne(app,130,queue?1:0),config=observeOne(app,131,0),capacity=observeOne(app,142,0),final=observeOne(app,143,0),flag=observeOne(app,135,0),guard=observeOne(app,141,2);
    const hook=app.filter(e=>e.row[0]===132),background=app.filter(e=>e.row[0]===140),offerRows=app.filter(e=>[133,134].includes(e.row[0])),attemptRows=app.filter(e=>[136,137,138,139].includes(e.row[0]));
    function grouped(entries,kinds){const byId=new Map();for(const e of entries){const list=byId.get(e.row[1])||[];list.push(e);byId.set(e.row[1],list);}return [...byId].map(([id,list])=>({id,list,...Object.fromEntries(kinds.map(([k,name])=>[name,observeOne(list,k)]))})).sort((a,b)=>(a.offer?.index??a.call?.index??Number.MAX_SAFE_INTEGER)-(b.offer?.index??b.call?.index??Number.MAX_SAFE_INTEGER));}
    const offers=grouped(offerRows,[[133,'offer'],[134,'ret']]),attempts=grouped(attemptRows,[[136,'call'],[137,'ret'],[138,'payload'],[139,'processed']]);
    const accepted=offers.filter(o=>queue?o.ret?.row[3]===1:Boolean(o.offer)),processed=attempts.filter(o=>Boolean(o.processed));
    const origin=hook[0]&&setup?hook[0].row[2]-setup.row[2]:null,workerPriority=config?.row[2],eventTick=hook[0]?.row[2],woken=flag?.row[3];
    let valid=horizon!==null&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&!trace.inconsistent&&data.profileId==='freertos-browser'&&
      rows.every(row=>[1,40,41,42,61,90,100,130,131,132,133,134,135,136,137,138,139,140,141,142,143].includes(row[0]))&&
      setup&&config&&flag&&guard&&setup.index<config.index&&hook.length===2&&hook.every((e,i)=>e.row[1]===0&&e.row[3]===i+1&&e.row[2]===eventTick)&&
      hook[0].index<flag.index&&flag.index<hook[1].index&&flag.row[2]===eventTick&&[0,1].includes(woken)&&origin!==null&&origin>=0&&
      [1,2,3].every(tag=>uniqueTaskTag(item,trace,tag))&&[1,3].includes(workerPriority)&&config.row[3]===(queue?10:9)&&horizon-origin>=config.row[3]&&
      (queue?workerPriority===3&&setup.row[2]===2&&setup.row[3]===6&&capacity&&final&&capacity.row[2]>=1&&capacity.row[2]<=3&&capacity.row[3]>=1&&capacity.row[3]<=3:!capacity&&!final&&setup.row[2]>=2&&setup.row[2]<=4&&setup.row[3]>=4&&setup.row[3]<=7&&setup.row[2]<setup.row[3])&&
      app.filter(e=>[130,131,135,141,142,143].includes(e.row[0])).length===(queue?6:4)&&
      background.length===2&&background.every((e,i)=>e.row[1]===2&&e.row[3]===i+1&&e.row[2]<=horizon)&&background[0].row[2]>=origin+1&&background[1].row[2]>=origin+setup.row[3]&&
      background[0].index<hook[0].index&&background[1].index>hook[1].index&&guard.index>background[1].index&&guard.row[2]>0&&guard.row[2]<1000000&&guard.row[3]===1&&
      offers.length===(queue?capacity.row[3]:1)&&offers.every((o,i)=>o.id===i+1&&o.offer&&o.list.length===(queue?2:1)&&o.offer.row[2]===eventTick&&o.offer.row[3]===(queue?o.id*10:0)&&
        o.offer.index>hook[0].index&&o.offer.index<flag.index&&(queue?o.ret&&o.ret.index>o.offer.index&&o.ret.index<flag.index&&o.ret.row[2]===eventTick&&[0,1].includes(o.ret.row[3]):!o.ret)&&(!i||Math.max(offers[i-1].offer.index,offers[i-1].ret?.index??-1)<o.offer.index))&&
      !rows.some((r,i)=>r[0]===1&&i>hook[0].index&&i<hook[1].index)&&
      attempts.length===(queue?3:1)&&attempts.every((o,i)=>{
        const {call,ret,payload,processed:work,list}=o;
        if(o.id!==i+1||!call||!ret||call.index>=ret.index||call.row[2]>ret.row[2]||ret.row[2]>horizon||call.row[3]!==(queue?(i===0?3:2):8)||
          (i&&Math.max(attempts[i-1].ret.index,attempts[i-1].payload?.index??-1,attempts[i-1].processed?.index??-1)>=call.index)||![0,1].includes(ret.row[3])||
          list.length!==2+Number(Boolean(payload))+Number(Boolean(work)))return false;
        if(ret.row[3]===0)return !payload&&!work&&ret.row[2]-call.row[2]>=call.row[3];
        return ret.index>hook[1].index&&ret.row[2]>=eventTick&&work&&work.index>ret.index&&work.row[2]>=ret.row[2]&&work.row[2]<=horizon&&
          (queue?payload&&payload.index>ret.index&&payload.index<work.index&&work.row[3]===payload.row[3]+100:!payload&&work.row[3]===ret.row[3]+100);
      })&&config.index<attempts[0].call.index&&attempts[0].call.index<hook[0].index&&attempts[0].call.row[2]>=origin&&attempts[0].call.row[2]<eventTick&&eventTick<attempts[0].call.row[2]+attempts[0].call.row[3]&&states.length===2&&states.every((st,i)=>
        trace.contexts[st.index]?.tag===1&&trace.contexts[st.index]?.known&&!trace.contexts[st.index]?.invalid&&Boolean(STATE_NAMES[st.row[3]])&&st.row[2]<=horizon&&st.row[2]>=origin+(i?3:1)&&(!i||st.row[2]>=states[0].row[2]))&&
      states[0].index>attempts[0].call.index&&states[0].index<hook[0].index&&states[0].row[3]===2;
    if(valid){
      // The preceding actual switch-in identifies the selected task at the
      // fixture checkpoint; this is not a measured IRQ entry timestamp.
      const switches=observedRows(rows,[1]),lastSwitch=switches.filter(e=>e.index<hook[0].index).at(-1);
      if(attemptRows.some(e=>selectedTagBefore(switches,trace,e.index)!==1||
          e.row[0]!==138&&!selectionCompatible(switches,trace,1,e.index,e.row[2],e.row[0]===137||e.row[0]===139?hook[1].index:-1))||
        [...background,guard].some(e=>selectedTagBefore(switches,trace,e.index)!==2||e.row[0]===140&&!selectionCompatible(switches,trace,2,e.index,e.row[2]))||
        [...states,...(final?[final]:[])].some(e=>selectedTagBefore(switches,trace,e.index)!==3||!selectionCompatible(switches,trace,3,e.index,e.row[2])))valid=false;
      // If a post-input state sample precedes any subsequent worker
      // selection, the still-unexpired waiting worker has been made Ready
      // by the accepted ISR signal. Later states are not inferred.
      if(states.some(st=>st.index>hook[1].index&&st.index<attempts[0].ret.index&&st.row[2]>=eventTick&&
        !switches.some(e=>e.index>hook[1].index&&e.index<st.index&&trace.contexts[e.index]?.tag===1)&&st.row[3]!==1))valid=false;
      if(!lastSwitch||trace.contexts[lastSwitch.index]?.tag!==2||lastSwitch.row[3]!==2||woken!==Number(workerPriority>lastSwitch.row[3]))valid=false;
      const resumed=attempts[0].ret,selected=observedRows(rows,[1]).some(e=>e.index>hook[1].index&&e.index<resumed.index&&trace.contexts[e.index]?.tag===1&&e.row[3]===workerPriority);
      if(!selected||(workerPriority===3?resumed.index>=background[1].index:resumed.index<=background[1].index))valid=false;
      if(queue){
        if(capacity.index>=hook[0].index||accepted.length!==Math.min(capacity.row[2],offers.length)||offers.some((o,i)=>o.ret.row[3]!==Number(i<capacity.row[2]))||
          processed.length!==accepted.length||attempts.filter(o=>o.ret.row[3]===1).length!==accepted.length||
          processed.some((o,i)=>o.payload.row[2]!==accepted[i]?.id||o.payload.row[3]!==accepted[i]?.offer.row[3])||
          final.row[2]!==horizon||final.row[3]!==accepted.length-processed.length||final.index<=Math.max(guard.index,...attempts.map(o=>Math.max(o.ret.index,o.processed?.index??-1)))||
          marker[1]!==accepted.length||marker[2]!==processed.length)valid=false;
      }else if(attempts[0].ret.row[3]!==1||marker[1]!==attempts[0].ret.row[3]||marker[2]!==attempts[0].processed?.row[3])valid=false;
    }
    return {horizon,valid:Boolean(valid),queue,setup,config,capacity,final,flag,guard,hook,background,offers,attempts,accepted,processed,states,eventTick,woken};
  }

  function renderISRDeferred(container,rows,data,item,trace,skipped){
    const {horizon,valid,queue,capacity,final,flag,guard,hook,background,offers,attempts,accepted,processed,states,eventTick,woken}=isrDeferredObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'isr-deferred-summary','Observed tick-hook input and deferred work','The synthetic input is generated inside the actual kernel tick hook. The two hook checkpoints delimit this application fixture, not measured interrupt entry/exit. The actual higher-priority-task-woken flag is a wake request, not proof of immediate execution. Separate task-state samples and immutable kernel switch-in hooks show selected checkpoints; a tick is not physical latency.',horizon,valid,{eventTick:valid?eventTick:null,woken:valid?woken:null,offerCount:valid?offers.length:null,acceptedCount:valid&&queue?accepted.length:null,processedCount:valid?processed.length:null,finalCount:valid&&queue?final.row[3]:null});
    if(valid)metrics(section,[['Synthetic input checkpoint tick',eventTick],['Recorded higher-priority-task-woken flag',woken],...(queue?[['Queue capacity',capacity.row[2]],['Offered / accepted / rejected',offers.length+' / '+accepted.length+' / '+(offers.length-accepted.length)],['Final queue count sample',final.row[3]]]:[['Returned notification count',attempts[0].ret.row[3]]]),['Recorded task processing completions',processed.length]]);
    const hookTable=makeTable('isr-hook-table','Observed input fixture and competing task checkpoints.',['Record','Context','Tick','Checkpoint / value'],'Scrollable tick-hook and background checkpoints');
    const checkpoints=[...hook.map(e=>({...e,context:'Tick hook',desc:e.row[3]===1?'Synthetic input begin':e.row[3]===2?'Synthetic input end':'Unknown phase'})),...(flag?[{...flag,context:'Tick hook',desc:'Aggregate woken flag '+flag.row[3]}]:[]),...background.map(e=>({...e,context:tagName(item,2),desc:e.row[3]===1?'Busy interval start':e.row[3]===2?'Busy interval end':'Unknown phase'}))].sort((a,b)=>a.index-b.index);
    for(const {row,index,context,desc} of checkpoints)appendRow(hookTable.body,[index+1,context,row[2],desc],{sequence:index+1,kind:row[0],tick:row[2],phase:row[3]});
    section.append(hookTable.wrap);
    if(guard)section.append(el('p','Diagnostic loop: '+guard.row[2]+' iterations; recorded elapsed-tick target '+(guard.row[3]===1?'reached':guard.row[3]===0?'not reached':'unknown')+'. This is not a CPU-demand measurement.','hint'));
    const offerTable=makeTable('isr-offer-table',queue?'ISR-safe copied item offers and their actual API return status.':'Notification give checkpoint (void ISR API, no payload or offer status).',['Offer','Tick','Offered value','API return'],'Scrollable ISR-safe offer records');
    for(const op of offers)appendRow(offerTable.body,[op.id,op.offer?.row[2],queue?op.offer?.row[3]:null,queue?recordedStatus(op.ret?.row[3],'Accepted','Rejected'):'Void (no status)'],{offerId:op.id,tick:op.offer?.row[2],value:queue?op.offer?.row[3]:null,accepted:queue?op.ret?.row[3]:null});section.append(offerTable.wrap);
    const table=makeTable('isr-worker-table','Actual task wait calls, returns and processing checkpoints.',['Attempt','Requested wait (ticks)','Call tick','Return tick',queue?'Receive result':'Returned count','Received item / value','Processing tick','Computed result'],'Scrollable deferred worker records');
    for(const op of attempts)appendRow(table.body,[op.id,op.call?.row[3],op.call?.row[2],op.ret?.row[2],queue?recordedStatus(op.ret?.row[3],'Success','No item'):op.ret?.row[3],op.payload?op.payload.row[2]+' / '+op.payload.row[3]:null,op.processed?.row[2],op.processed?.row[3]],{attemptId:op.id,requestedWait:op.call?.row[3],callTick:op.call?.row[2],returnTick:op.ret?.row[2],result:op.ret?.row[3],itemId:op.payload?.row[2],value:op.payload?.row[3],processingTick:op.processed?.row[2],computed:op.processed?.row[3]});section.append(table.wrap);
    const stateTable=makeTable('isr-state-table','Actual worker state samples, not continuous readiness.',['Record','Task','Tick','State'],'Scrollable worker state samples');for(const {row,index} of states)appendRow(stateTable.body,[index+1,lifeLabel(trace.contexts[index],row[1]),row[2],STATE_NAMES[row[3]]||'Unknown'],{sequence:index+1,tick:row[2],taskTag:trace.contexts[index]?.tag,stateCode:row[3]});section.append(stateTable.wrap);
  }

  function softwareTimerObservations(rows,data,item,trace,skipped){
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1),load=item.scenario.endsWith('-timer-callback-under-load'),commands=item.scenario.endsWith('-timer-command-queue');
    const app=observedRows(rows,[150,151,152,153,154,155,156,157,158,159]),setup=observeOne(app,150,0),settings=app.filter(e=>e.row[0]===151),planned=app.filter(e=>e.row[0]===156),callbacks=app.filter(e=>e.row[0]===154),samples=app.filter(e=>e.row[0]===155),phases=app.filter(e=>e.row[0]===157),returns=app.filter(e=>e.row[0]===158),guard=observeOne(app,159,3);
    const groups=new Map();for(const e of app.filter(e=>[152,153].includes(e.row[0]))){const list=groups.get(e.row[1])||[];list.push(e);groups.set(e.row[1],list);}
    const ops=[...groups].map(([id,list])=>({id,timerId:Math.floor(id/100),ordinal:id%100,list,call:observeOne(list,152),ret:observeOne(list,153)})).sort((a,b)=>(a.call?.index??Infinity)-(b.call?.index??Infinity));for(const op of ops)if(op.call)Object.assign(op,decodeQueueCall(op.call.row[3]));
    const starts=ops.filter(o=>o.operation===1),stops=ops.filter(o=>o.operation===2),accepted=starts.filter(o=>o.ret?.row[3]===1),numTimers=commands?5:load?1:2;
    const profilePriority=({'freertos-timers-daemon-1-100hz':1,'freertos-timers-daemon-3-100hz':3})[data.profileId];
    const byTimer=(entries,id)=>entries.filter(e=>e.row[1]===id);
    const phasesFor=tag=>phases.filter(e=>e.row[1]===tag),background=phasesFor(3),worker=phasesFor(4),notify=phasesFor(2),workerReturn=observeOne(returns,158,4),notifyReturn=observeOne(returns,158,2);
    let valid=horizon!==null&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&!trace.inconsistent&&rows.every(row=>[1,40,41,42,90,100,150,151,152,153,154,155,156,157,158,159].includes(row[0]))&&
      setup&&app.filter(e=>e.row[0]===150).length===1&&profilePriority===setup.row[2]&&setup.row[3]===3&&(commands?profilePriority===1:load?[1,3].includes(profilePriority):profilePriority===3)&&
      (load?[1,2,3,4]:commands?[1,2,3]:[1,2]).every(tag=>uniqueTaskTag(item,trace,tag))&&settings.length===numTimers&&settings.every((e,i)=>e.row[1]===i+1&&setup.index<e.index&&
        ((commands||load||i===0)?e.row[2]===3&&e.row[3]===0:e.row[2]>=2&&e.row[2]<=3&&[0,1].includes(e.row[3])))&&
      samples.length===2*numTimers&&samples.every(e=>e.row[1]>=1&&e.row[1]<=numTimers&&e.row[2]<=horizon&&e.row[3]===0)&&
      ops.every(o=>o.list.length===2&&o.call&&o.ret&&o.queue===0&&o.timerId>=1&&o.timerId<=numTimers&&[1,2].includes(o.operation)&&o.ordinal===o.operation&&o.call.index<o.ret.index&&o.call.row[2]<=o.ret.row[2]&&o.ret.row[2]<=horizon&&[0,1].includes(o.ret.row[3])&&
        (commands?o.operation===1&&o.wait>=0&&o.wait<=2&&(o.ret.row[3]===1||o.ret.row[2]-o.call.row[2]>=o.wait):o.wait===0&&o.ret.row[3]===1))&&
      starts.length===(commands?starts.length:load?1:2)&&starts.length>=(commands?2:1)&&starts.length<=numTimers&&starts.every((o,i)=>o.timerId===i+1&&(!i||o.call.index>starts[i-1].ret.index)&&(!commands||o.wait===starts[0].wait))&&
      stops.length===(commands||load?0:2)&&stops.every((o,i)=>o.timerId===i+1&&o.call.index>starts.at(-1).ret.index&&(!i||o.call.index>stops[i-1].ret.index))&&
      planned.length===starts.length&&starts.every(o=>{const plan=observeOne(planned,156,o.timerId),setting=settings[o.timerId-1];return plan&&plan.index<o.call.index&&plan.row[2]===o.call.row[2]&&plan.row[3]===setting.row[2]&&plan.row[2]+plan.row[3]<=horizon;})&&
      marker[1]===accepted.length&&marker[2]===callbacks.length;
    if(valid){
      const switches=observedRows(rows,[1]),commandTag=commands?3:1;
      if(ops.some(o=>[o.call,o.ret].some(e=>selectedTagBefore(switches,trace,e.index)!==commandTag||!selectionCompatible(switches,trace,commandTag,e.index,e.row[2])))||
        planned.some(e=>selectedTagBefore(switches,trace,e.index)!==commandTag||!selectionCompatible(switches,trace,commandTag,e.index,e.row[2]))||
        samples.some(e=>selectedTagBefore(switches,trace,e.index)!==1||!selectionCompatible(switches,trace,1,e.index,e.row[2])))valid=false;
      const initial=samples.slice(0,numTimers),final=samples.slice(numTimers),origin=initial[0].row[2];
      if(horizon-origin<(commands?9:load?12:8)||initial.some((e,i)=>e.row[1]!==i+1||e.index>=starts[0].call.index||e.index<=settings[i].index)||
        final.some((e,i)=>e.row[1]!==i+1||e.row[2]<origin+(commands?9:load?12:8)||e.row[2]<Math.max(...ops.map(o=>o.ret.row[2]),...callbacks.map(cb=>cb.row[2]))||e.index<=Math.max(...ops.map(o=>o.ret.index),...callbacks.map(cb=>cb.index))))valid=false;
      if(callbacks.some(cb=>{
        const start=accepted.find(o=>o.timerId===cb.row[1]),setting=settings[cb.row[1]-1],previous=switches.filter(e=>e.index<cb.index).at(-1);
        return !start||!setting||cb.row[3]!==1||cb.index<=start.call.index||cb.row[2]<start.call.row[2]+setting.row[2]||cb.row[2]>horizon||
          !previous||trace.contexts[previous.index]?.tag!==2||previous.row[3]!==profilePriority||!selectionCompatible(switches,trace,2,cb.index,cb.row[2],start.call.index);
      }))valid=false;
      for(const setting of settings){
        const id=setting.row[1],records=byTimer(callbacks,id),start=starts.find(o=>o.timerId===id),isAccepted=start?.ret.row[3]===1;
        if(!isAccepted&&records.length)valid=false;
        if(isAccepted&&(!records.length||(!setting.row[3]&&records.length!==1)||records.length>8||records.some((cb,i)=>
          cb.row[2]<start.call.row[2]+(i+1)*setting.row[2]||(i&&cb.row[2]<records[i-1].row[2]))))valid=false;
      }
      // The no-wait command lesson is one producer's bounded burst, with
      // all timers dormant and no daemon selection between first call and
      // final return. Validate consistency against the configured capacity;
      // the table displays only recorded statuses, not hidden occupancy.
      if(commands&&starts[0].wait===0){
        const first=starts[0].call.index,last=starts.at(-1).ret.index;
        if(switches.some(e=>e.index>first&&e.index<last&&trace.contexts[e.index]?.tag===2)||
          accepted.length!==Math.min(starts.length,setup.row[3])||starts.some((o,i)=>o.ret.row[3]!==Number(i<setup.row[3])))valid=false;
      }
      if(!commands&&!load){
        // Both Stop requests in this particular fixture occur at offset 7;
        // every strictly earlier nominal auto-reload target has a recorded
        // callback. No assertion about a simultaneous Stop/expiry ordering.
        const first=starts[1],stop=stops[1],period=settings[1].row[2];
        if(stops.some(o=>o.call.row[2]<origin+7)||settings[1].row[3]&&byTimer(callbacks,2).length<Math.floor((stop.call.row[2]-first.call.row[2]-1)/period))valid=false;
      }
      if(!load&&(phases.length||returns.length||app.some(e=>e.row[0]===159)))valid=false;
      if(load){
        const cb=callbacks[0];
        if(phases.length!==5||returns.length!==2||background.length!==2||worker.length!==2||notify.length!==1||!workerReturn||!notifyReturn||!guard||app.filter(e=>e.row[0]===159).length!==1||
          ![background,worker].every(group=>group.every((e,i)=>e.row[3]===i+1&&e.row[2]<=horizon&&(!i||e.row[2]>=group[i-1].row[2])))||
          guard.index<=background[1].index||guard.row[2]<=0||guard.row[2]>=2000000||guard.row[3]!==1||
          !cb||notify[0].row[3]!==1||notify[0].index<=cb.index||notify[0].row[2]<cb.row[2]||notifyReturn.index<=notify[0].index||notifyReturn.row[2]<notify[0].row[2]||notifyReturn.row[2]>horizon||notifyReturn.row[3]!==1||
          worker[0].index>=cb.index||workerReturn.index<=notify[0].index||workerReturn.index<=worker[0].index||workerReturn.row[2]<notify[0].row[2]||workerReturn.row[2]<worker[0].row[2]||workerReturn.row[3]!==1||
          worker[1].index<=workerReturn.index||worker[1].row[2]<workerReturn.row[2]||worker[1].row[2]>horizon||
          final.some(e=>e.index<=Math.max(guard.index,worker[1].index,notifyReturn.index)||e.row[2]<Math.max(background[1].row[2],worker[1].row[2],notifyReturn.row[2])))valid=false;
        if(valid&&([...phases,...returns].some(e=>selectedTagBefore(switches,trace,e.index)!==e.row[1]||
          !selectionCompatible(switches,trace,e.row[1],e.index,e.row[2],e.row[1]===4&&(e.row[0]===158||e.row[3]===2)?notify[0].index:-1))||
          selectedTagBefore(switches,trace,guard.index)!==3||background[0].row[2]<origin+1||background[1].row[2]<origin+2))valid=false;

      }
    }
    return {horizon,valid:Boolean(valid),load,commands,setup,settings,planned,callbacks,samples,phases,returns,guard,ops,starts,stops,accepted,background,worker,workerReturn,notify,notifyReturn};
  }

  function renderSoftwareTimers(container,rows,data,item,trace,skipped){
    const {horizon,valid,load,commands,setup,settings,planned,callbacks,samples,phases,returns,guard,ops,starts,stops,accepted,background,worker,workerReturn,notify,notifyReturn}=softwareTimerObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'software-timers-summary','Observed software timer commands and callbacks','A command return reports acceptance or rejection, not when the daemon processes the command. Nominal targets come from the recorded start request plus configured period; these are plans, not observed expiries. Callback records include the actual daemon-handle comparison. Active-state samples and deferred task checkpoints are separate evidence, not continuous timer or command-queue state.',horizon,valid,{daemonPriority:valid?setup.row[2]:null,queueCapacity:valid?setup.row[3]:null,acceptedStarts:valid?accepted.length:null,callbackCount:valid?callbacks.length:null,workerReturnTick:valid&&load?workerReturn.row[2]:null});
    if(valid)metrics(section,[['Recorded daemon priority',setup.row[2]],['Configured command queue capacity (not occupancy)',setup.row[3]],['Start commands accepted / attempted',accepted.length+' / '+starts.length],['Actual callbacks recorded',callbacks.length],...(load?[['Nominal first-expiry plan',planned[0].row[2]+planned[0].row[3]],['Observed callback tick',callbacks[0].row[2]],['Callback tick − nominal target',callbacks[0].row[2]-(planned[0].row[2]+planned[0].row[3])],['Deferred worker wait return tick',workerReturn.row[2]]]:[])]);
    const table=makeTable('timer-command-table','Actual API brackets and nominal start plans (not daemon processing times).',['Operation','Command','Period / mode','Requested wait (ticks)','Call tick','Return tick','Result','Nominal first expiry'],'Scrollable timer command records');
    for(const op of ops){const setting=settings.find(e=>e.row[1]===op.timerId),plan=op.operation===1?observeOne(planned,156,op.timerId):null;appendRow(table.body,[timerOperation(op.id),TIMER_COMMANDS[op.operation]||'Unknown',setting?setting.row[2]+' / '+(setting.row[3]===1?'Auto-reload':setting.row[3]===0?'One-shot':'Unknown'):null,op.wait,op.call?.row[2],op.ret?.row[2],recordedStatus(op.ret?.row[3],'Accepted','Rejected'),plan?plan.row[2]+plan.row[3]:null],{operationId:op.id,timerId:op.timerId,operation:op.operation,requestedWait:op.wait,callTick:op.call?.row[2],returnTick:op.ret?.row[2],accepted:op.ret?.row[3],nominalTick:plan?plan.row[2]+plan.row[3]:null});}section.append(table.wrap);
    const callTable=makeTable('timer-callback-table','Actual callback invocations, in capture order.',['Record','Timer','Tick','Current task equals daemon handle'],'Scrollable timer callback records');for(const {row,index} of callbacks)appendRow(callTable.body,[index+1,timerName(row[1]),row[2],row[3]===1?'Yes':row[3]===0?'No':'Unknown'],{sequence:index+1,timerId:row[1],tick:row[2],inDaemon:row[3]});section.append(callTable.wrap);
    const activeTable=makeTable('timer-active-table','Actual active-state samples only.',['Record','Timer','Tick','Sampled active state'],'Scrollable timer active-state samples');for(const {row,index} of samples)appendRow(activeTable.body,[index+1,timerName(row[1]),row[2],row[3]===1?'Active':row[3]===0?'Inactive':'Unknown'],{sequence:index+1,timerId:row[1],tick:row[2],active:row[3]});section.append(activeTable.wrap);
    if(phases.length||returns.length){const work=makeTable('timer-deferred-table','Recorded task-context notification and work checkpoints.',['Record','Task','Tick','Checkpoint / value'],'Scrollable timer deferred-work records');for(const {row,index} of [...phases,...returns].sort((a,b)=>a.index-b.index)){const label=row[0]===157?timerWorkPhase(row[1],row[3]):row[1]===2?'Notification give returned '+row[3]:'Notification take returned count '+row[3];appendRow(work.body,[index+1,tagName(item,row[1]),row[2],label],{sequence:index+1,taskTag:row[1],kind:row[0],tick:row[2],value:row[3]});}section.append(work.wrap);}
    if(guard)section.append(el('p','Background diagnostic loop: '+guard.row[2]+' iterations; recorded elapsed-tick target '+(guard.row[3]===1?'reached':guard.row[3]===0?'not reached':'unknown')+'. No CPU-demand or physical timing measurement.','hint'));
  }

  // Chapter 14: validate bounded application conventions against actual
  // recorded returns, state/count samples and immutable task selections.
  // These checks are not a hidden scheduler, ownership or occupancy model.
  function livenessCapture(rows,data,item,trace,skipped,allowed){
    const horizon=sealedHorizon(rows,data,skipped);
    const base=[1,40,41,42,90,100];
    return horizon!==null&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&data.profileId==='freertos-browser'&&!trace.inconsistent&&
      rows.every(row=>base.includes(row[0])||allowed.includes(row[0]))&&[1,2,3].every(tag=>uniqueTaskTag(item,trace,tag))?horizon:null;
  }
  function groupedRecords(entries,kinds,first){
    const map=new Map();for(const e of entries){const list=map.get(e.row[1])||[];list.push(e);map.set(e.row[1],list);}
    return [...map].map(([id,list])=>({id,list,...Object.fromEntries(kinds.map(([kind,key])=>[key,observeOne(list,kind)]))})).sort((a,b)=>(a[first]?.index??Infinity)-(b[first]?.index??Infinity));
  }
  function selectedSample(switches,trace,e,tag,time){return selectedTagBefore(switches,trace,e.index)===tag&&selectionCompatible(switches,trace,tag,e.index,time);}
  function renderLivenessStates(section,id,states,trace,caption){
    const table=makeTable(id,caption,['Record','Task','Tick','Sampled state'],'Scrollable task-state samples');
    for(const {row,index} of states)appendRow(table.body,[index+1,lifeLabel(trace.contexts[index],row[1]),row[2],STATE_NAMES[row[3]]||'Unknown'],{sequence:index+1,taskTag:trace.contexts[index]?.tag,tick:row[2],stateCode:row[3]});section.append(table.wrap);
  }
  function lockCycleObservations(rows,data,item,trace,skipped){
    const horizon=livenessCapture(rows,data,item,trace,skipped,[61,160,161,162,163,164,165]),marker=rows.at(-1),app=observedRows(rows,[160,161,162,163,164,165]),states=observedRows(rows,[61]),switches=observedRows(rows,[1]);
    const setup=observeOne(app,160),samples=app.filter(e=>e.row[0]===164),jobs=app.filter(e=>e.row[0]===165);
    const ops=groupedRecords(app.filter(e=>[161,162,163].includes(e.row[0])),[[161,'args'],[162,'call'],[163,'ret']],'call');
    for(const op of ops){op.tag=Math.floor(op.id/100);op.ordinal=op.id%100;op.resource=op.args?.row[2];if(op.args)Object.assign(op,decodeQueueCall(op.args.row[3]));}
    const mode=setup?.row[1],initial=samples.slice(0,2),final=samples.slice(2),origin=initial[0]?.row[2],a=ops.filter(o=>o.tag===1),b=ops.filter(o=>o.tag===2);
    const releases=ops.filter(o=>o.operation===2&&o.ret?.row[3]===1),completed=jobs.filter(e=>e.row[3]===1).length;
    let cycle=false;
    let valid=horizon!==null&&setup&&[0,1].includes(mode)&&setup.row[2]>=2&&setup.row[2]<=4&&setup.row[3]>=2&&setup.row[3]<=5&&samples.length===4&&origin!==undefined&&horizon-origin>=12&&
      samples.every((e,i)=>e.row[1]===i%2+1&&e.row[3]===1&&e.row[2]<=horizon&&setup.index<e.index&&selectedSample(switches,trace,e,3,e.row[2]))&&
      ops.length>=6&&ops.length<=8&&ops.every(op=>op.list.length===3&&op.args&&op.call&&op.ret&&[1,2].includes(op.tag)&&[1,2].includes(op.resource)&&op.queue===0&&[1,2].includes(op.operation)&&op.ordinal>=1&&op.ordinal<=4&&
        op.args.index<op.call.index&&op.call.index<op.ret.index&&op.call.row[3]===0&&op.call.row[2]>=origin&&op.call.row[2]<=op.ret.row[2]&&op.ret.row[2]<=horizon&&[0,1].includes(op.ret.row[3])&&
        (op.operation===1?op.wait>0&&(op.ret.row[3]===1||op.ret.row[2]-op.call.row[2]>=op.wait):op.wait===0&&op.ret.row[3]===1)&&
        selectedTagBefore(switches,trace,op.args.index)===op.tag&&selectedSample(switches,trace,op.call,op.tag,op.call.row[2])&&selectedSample(switches,trace,op.ret,op.tag,op.ret.row[2]))&&
      initial.every(e=>e.index<ops[0].call.index)&&final.every(e=>e.row[2]>=origin+12&&e.index>Math.max(...ops.map(o=>o.ret.index),...jobs.map(e=>e.index)))&&
      jobs.length===2&&jobs.every(e=>[1,2].includes(e.row[1])&&[0,1].includes(e.row[3])&&e.row[2]<=horizon&&selectedSample(switches,trace,e,e.row[1],e.row[2]))&&
      states.length===2&&states.every((e,i)=>trace.contexts[e.index]?.tag===i+1&&trace.contexts[e.index]?.known&&!trace.contexts[e.index]?.invalid&&[1,2,3].includes(e.row[3])&&e.row[2]>=origin+3&&e.row[2]<=horizon&&e.row[2]===states[0].row[2]&&selectedSample(switches,trace,e,3,e.row[2]))&&
      marker[1]===completed&&marker[2]===releases.length;
    const holds=[];
    if(valid){
      for(const group of [a,b]){
        const tag=group[0]?.tag,first=tag===1||mode===1?1:2,second=3-first;
        const expectedWait=tag===1?setup.row[2]:setup.row[3],job=observeOne(jobs,165,tag);
        if(group.length<3||group.length>4||!group.every((o,i)=>o.ordinal===i+1&&(!i||group[i-1].ret.index<o.args.index))||
          group[0].operation!==1||group[0].resource!==first||group[0].wait!==8||group[0].ret.row[3]!==1||group[0].call.row[2]<origin+(tag===2?1:0)||
          group[1].operation!==1||group[1].resource!==second||group[1].wait!==expectedWait||group[1].call.row[2]<origin+2||!job||job.index<=group.at(-1).ret.index||job.row[2]<group.at(-1).ret.row[2]){valid=false;break;}
        const both=group[1].ret.row[3]===1;
        if(group.length!==(both?4:3)||job.row[3]!==Number(both)||group.slice(2).some(o=>o.operation!==2)||group.at(-1).resource!==first||(both&&group[2].resource!==second)){valid=false;break;}
        holds.push({tag,resource:first,start:group[0].ret,end:group.at(-1).call});
        if(both)holds.push({tag,resource:second,start:group[1].ret,end:group[2].call});
      }
    }
    if(valid){
      // Successful Take returns and subsequent Give calls bound confirmed
      // ownership; one worker can acquire before the other Give returns.
      for(const resource of [1,2]){
        const intervals=holds.filter(h=>h.resource===resource).sort((x,y)=>x.start.index-y.start.index);
        if(intervals.some((h,i)=>i&&intervals[i-1].end.index>=h.start.index))valid=false;
      }
      cycle=mode===0&&a[0].resource!==b[0].resource&&a[1].resource===b[0].resource&&b[1].resource===a[0].resource&&
         Math.max(a[0].ret.index,b[0].ret.index,a[1].call.index,b[1].call.index)<states[0].index&&
         states[1].index<Math.min(a[1].ret.index,b[1].ret.index)&&states.every(e=>e.row[3]===2);
      if(mode===0&&!cycle)valid=false;
      if(mode===1&&!(a[0].ret.index<b[0].call.index&&a.at(-1).call.index<b[0].ret.index))valid=false;
    }
    return {horizon,valid:Boolean(valid),mode,cycle,completed,releases,ops,samples,jobs,states};
  }
  function renderLockCycle(container,rows,data,item,trace,skipped){
    const {horizon,valid,mode,cycle,completed,releases,ops,samples,jobs,states}=lockCycleObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'liveness-locks-summary','Observed lock operations and recovery','The actual first successful Take returns, later second Take calls and sampled states establish the temporary dependency only where consistent. Give calls can release a resource before the giver records return. This is not a private wait-list or continuous ownership history, and a Blocked sample alone does not establish deadlock.',horizon,valid,{mode:valid?mode:null,cycle:valid?cycle:null,completedJobs:valid?completed:null,successfulReleases:valid?releases.length:null});
    if(valid){metrics(section,[['Recorded order',mode===0?'Opposite':'Common R1 then R2'],['Circular dependency at sampled checkpoint',cycle?'Evidenced by both second waits':'No opposing first-lock order'],['Jobs completed with both resources',completed+' / 2'],['Successful Give returns',releases.length],['Final availability samples','R1: '+samples[2].row[3]+' · R2: '+samples[3].row[3]]]);if(cycle)section.append(el('p','A held R1 and requested R2; B held R2 and requested R1, and both were sampled Blocked before either second return. This captured cycle was temporary: the finite wait and release records show recovery.','hint'));}
    const table=makeTable('lock-operation-table','Actual resource API brackets in call-record order.',['Operation','Task','Resource','API','Requested wait (ticks)','Call tick','Return tick','Result'],'Scrollable lock operation records');
    for(const o of ops)appendRow(table.body,[o.id,tagName(item,o.tag),o.resource===undefined?null:'R'+o.resource,({1:'Take',2:'Give'})[o.operation]||'Unknown',o.wait,o.call?.row[2],o.ret?.row[2],recordedStatus(o.ret?.row[3],'Success','Failure')],{operationId:o.id,taskTag:o.tag,resource:o.resource,operation:o.operation,requestedWait:o.wait,callTick:o.call?.row[2],returnTick:o.ret?.row[2],result:o.ret?.row[3]});section.append(table.wrap);
    renderLivenessStates(section,'lock-state-table',states,trace,'Actual task-state samples at the observer checkpoint.');
    const available=makeTable('lock-availability-table','Actual available counts sampled initially and after workers finish.',['Record','Resource','Tick','Available count'],'Scrollable lock availability samples');for(const {row,index} of samples)appendRow(available.body,[index+1,'R'+row[1],row[2],row[3]],{sequence:index+1,resource:row[1],tick:row[2],count:row[3]});section.append(available.wrap);
    const done=makeTable('lock-job-table','Application job-result checkpoints.',['Record','Task','Tick','Both resources acquired'],'Scrollable completed job records');for(const {row,index} of jobs)appendRow(done.body,[index+1,tagName(item,row[1]),row[2],recordedStatus(row[3],'Yes','No')],{sequence:index+1,taskTag:row[1],tick:row[2],completed:row[3]});section.append(done.wrap);
  }

  function retryObservations(rows,data,item,trace,skipped){
    const horizon=livenessCapture(rows,data,item,trace,skipped,[61,170,171,172,173,174,175,176,177]),marker=rows.at(-1),app=observedRows(rows,[170,171,172,173,174,175,176,177]),states=observedRows(rows,[61]),switches=observedRows(rows,[1]);
    const setup=observeOne(app,170),calls=observeOne(app,171,1),count=observeOne(app,172,1),status=observeOne(app,173,1),exit=observeOne(app,177,1),give=observeOne(app,175,2),low=app.filter(e=>e.row[0]===174),samples=app.filter(e=>e.row[0]===176);
    const mode=setup?.row[1],gap=setup?.row[2],window=setup?.row[3],origin=samples[0]?.row[2],attempts=count?.row[3],success=status?.row[2],completedWindow=status?.row[3],exitTick=exit?.row[2];
    let valid=horizon!==null&&app.length===10&&setup&&calls&&count&&status&&exit&&give&&[0,1,2].includes(mode)&&gap>=1&&gap<=2&&window===6&&origin!==undefined&&horizon-origin>=9&&
      samples.length===2&&samples.every(e=>e.row[1]===0&&selectedSample(switches,trace,e,3,e.row[2]))&&samples[0].row[3]===0&&samples[1].row[2]===horizon&&samples[1].row[3]===1-success&&
      setup.index<samples[0].index&&samples[0].index<Math.min(low[0]?.index??-1,calls.index)&&samples[1].index>Math.max(exit.index,give.index)&&
      calls.index<count.index&&count.index<status.index&&status.index<exit.index&&[0,1].includes(success)&&[0,1].includes(completedWindow)&&success+completedWindow===1&&
      attempts>0&&attempts<20000&&(attempts!==1||calls.row[2]===calls.row[3])&&exit.row[3]===20000&&calls.row[2]>=origin&&calls.row[2]<=calls.row[3]&&calls.row[3]<=origin+window&&calls.row[3]<=count.row[2]&&count.row[2]<=exitTick&&exitTick<=horizon&&
      (!completedWindow||exitTick>=origin+window)&&[calls,count,status,exit].every(e=>selectedTagBefore(switches,trace,e.index)===1)&&
      [calls.row[2],calls.row[3],count.row[2],exitTick].every(t=>selectionCompatible(switches,trace,1,exit.index,t))&&
      low.length===2&&low.every((e,i)=>e.row[1]===2&&e.row[3]===i+1&&e.row[2]<=horizon&&selectedSample(switches,trace,e,2,e.row[2]))&&low[1].row[2]>=Math.max(origin+2,low[0].row[2])&&give.index>low[1].index&&give.row[2]>=low[1].row[2]&&give.row[2]<=horizon&&give.row[3]===1&&selectedSample(switches,trace,give,2,give.row[2])&&
      states.length===2&&states.every((e,i)=>trace.contexts[e.index]?.tag===2&&trace.contexts[e.index]?.known&&!trace.contexts[e.index]?.invalid&&[1,2,3].includes(e.row[3])&&e.row[2]>=origin+(i?3:1)&&e.row[2]<=horizon&&selectedSample(switches,trace,e,3,e.row[2]))&&
      marker[1]===attempts&&marker[2]===success;
    if(valid){
      if(mode===0&&(success||low[0].index<=exit.index||low[0].row[2]<exitTick||states.some(e=>e.row[3]!==1)||switches.some(e=>e.index<exit.index&&trace.contexts[e.index]?.tag===2)))valid=false;
      if(mode===1&&(attempts>1+Math.floor((calls.row[3]-calls.row[2])/gap)||!switches.some(e=>e.index<exit.index&&trace.contexts[e.index]?.tag===2)))valid=false;
      if(mode===2&&(attempts!==1||calls.row[2]!==calls.row[3]||!success&&count.row[2]-calls.row[2]<window))valid=false;
      if(success&&(low[1].index>=count.index||low[1].row[2]>count.row[2]||!selectionCompatible(switches,trace,1,count.index,count.row[2],low[1].index)))valid=false;
    }
    return {horizon,valid:Boolean(valid),mode,gap,window,calls,count,status,exit,give,low,samples,states,attempts,success,completedWindow,exitTick};
  }
  function renderRetry(container,rows,data,item,trace,skipped){
    const {horizon,valid,mode,gap,window,calls,count,status,exit,give,low,samples,states,attempts,success,completedWindow,exitTick}=retryObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'liveness-retry-summary','Observed retry and signal checkpoints','High records aggregate actual call endpoints and attempt count, not one event per retry. An unsuccessful zero-wait Take does not imply a blocked task. Low’s actual selection and sampled state provide separate evidence; this finite interval does not prove permanent starvation or physical CPU demand.',horizon,valid,{mode:valid?mode:null,attemptCount:valid?attempts:null,success:valid?success:null,completedWindow:valid?completedWindow:null,exitTick:valid?exitTick:null,finalCount:valid?samples[1].row[3]:null});
    if(valid)metrics(section,[['Retry policy',({0:'Tight retry',1:'Delay between retries',2:'Bounded blocking Take'})[mode]],['Actual Take attempts',attempts],['High consumed signal',success?'Yes':'No'],['Low observed start / Give call',low[0].row[2]+' / '+low[1].row[2]],['High observed exit',exitTick],['Final signal count sample',samples[1].row[3]]]);
    const aggregate=makeTable('retry-summary-table','Actual High aggregate, not a record of each attempt.',['First call','Last call','Last return','Attempts','Consumed','Window completed','Exit tick','Attempt ceiling'],'Scrollable aggregate retry record');
    if(calls||count||status||exit)appendRow(aggregate.body,[calls?.row[2],calls?.row[3],count?.row[2],attempts,recordedStatus(success,'Yes','No'),recordedStatus(completedWindow,'Yes','No'),exitTick,exit?.row[3]],{firstCallTick:calls?.row[2],lastCallTick:calls?.row[3],lastReturnTick:count?.row[2],attemptCount:attempts,success,completedWindow,exitTick,attemptLimit:exit?.row[3]});section.append(aggregate.wrap);
    const signal=makeTable('retry-signal-table','Actual Low signal checkpoints and observed token counts.',['Record','Tick','Checkpoint','Value'],'Scrollable signal checkpoints');
    for(const {row,index} of [...low,...(give?[give]:[]),...samples].sort((a,b)=>a.index-b.index))appendRow(signal.body,[index+1,row[2],row[0]===174?(row[3]===1?'Low start':'Give call'):row[0]===175?'Give return':'Observer count sample',row[0]===175?recordedStatus(row[3],'Success','Failure'):row[0]===176?row[3]:null],{sequence:index+1,kind:row[0],tick:row[2],value:row[3]});section.append(signal.wrap);
    renderLivenessStates(section,'retry-state-table',states,trace,'Actual Low state samples, not continuous readiness.');
  }

  function snapshotOverloadObservations(rows,data,item,trace,skipped){
    const horizon=livenessCapture(rows,data,item,trace,skipped,[180,181,182,183,184,185,186,187,188,189]),marker=rows.at(-1),app=observedRows(rows,[180,181,182,183,184,185,186,187,188,189]),switches=observedRows(rows,[1]);
    const setup=observeOne(app,180),samples=app.filter(e=>e.row[0]===187),missing=observeOne(app,188,0),display=observeOne(app,189,0),policy=setup?.row[1],gap=setup?.row[2],base=setup?.row[3],origin=samples[0]?.row[2];
    const offers=groupedRecords(app.filter(e=>[181,182].includes(e.row[0])),[[181,'call'],[182,'ret']],'call'),attempts=groupedRecords(app.filter(e=>[183,184,185,186].includes(e.row[0])),[[183,'call'],[184,'ret'],[185,'payload'],[186,'processed']],'call');
    const accepted=offers.filter(o=>o.ret?.row[3]===1),received=attempts.filter(o=>o.ret?.row[3]===1),all=[...offers.map(o=>({...o,offer:true})),...attempts.map(o=>({...o,offer:false}))].sort((a,b)=>(a.call?.index??Infinity)-(b.call?.index??Infinity));
    let valid=horizon!==null&&setup&&[0,1].includes(policy)&&gap>=1&&gap<=3&&base<=1000&&samples.length===2&&origin!==undefined&&horizon-origin>=17&&missing&&display&&
      samples.every(e=>e.row[1]===0&&e.row[3]===0&&selectedSample(switches,trace,e,3,e.row[2]))&&samples[1].row[2]===horizon&&setup.index<samples[0].index&&
      app.filter(e=>[180,187,188,189].includes(e.row[0])).length===5&&offers.length===5&&attempts.length===6&&
      offers.every((o,i)=>o.id===i+1&&o.list.length===2&&o.call&&o.ret&&o.call.row[2]>=origin+i*gap&&o.call.row[3]===base+o.id&&o.call.index<o.ret.index&&o.call.row[2]<=o.ret.row[2]&&o.ret.row[2]<=horizon&&[0,1].includes(o.ret.row[3])&&
        (policy===0||o.ret.row[3]===1)&&selectedSample(switches,trace,o.call,1,o.call.row[2])&&selectedSample(switches,trace,o.ret,1,o.ret.row[2]))&&
      attempts.every((o,i)=>{
        const {call,ret,payload,processed,list}=o;
        if(o.id!==i+1||!call||!ret||call.row[2]<origin+i*3||call.row[3]!==0||call.index>=ret.index||call.row[2]>ret.row[2]||ret.row[2]>horizon||![0,1].includes(ret.row[3])||
          !selectedSample(switches,trace,call,2,call.row[2])||!selectedSample(switches,trace,ret,2,ret.row[2])||(!i?false:Math.max(attempts[i-1].ret.index,attempts[i-1].processed?.index??-1)>=call.index))return false;
        return ret.row[3]===1?list.length===4&&payload&&processed&&payload.index>ret.index&&processed.index>payload.index&&processed.row[2]>=ret.row[2]&&processed.row[2]<=horizon&&selectedTagBefore(switches,trace,payload.index)===2&&selectedSample(switches,trace,processed,2,processed.row[2]):list.length===2&&!payload&&!processed;
      })&&all.every((o,i)=>!i||all[i-1].ret.index<o.call.index)&&samples[0].index<all[0].call.index&&samples[1].index>Math.max(...all.map(o=>Math.max(o.ret.index,o.processed?.index??-1)))&&
      samples[1].index<missing.index&&missing.index<display.index&&selectedTagBefore(switches,trace,missing.index)===3&&selectedTagBefore(switches,trace,display.index)===3&&marker[1]===accepted.length&&marker[2]===received.length;
    if(valid){
      // This source convention has length one and non-overlapping recorded
      // API brackets. Validate the observed statuses and payloads for that
      // bounded protocol; do not display inferred internal occupancy or a
      // guessed replaced identity as observed evidence.
      let pending=null,lastSequence=0,lastValue=0,observedGaps=0;
      for(const o of all){
        if(o.offer){const canAccept=policy===1||pending===null;if(o.ret.row[3]!==Number(canAccept)){valid=false;break;}if(canAccept)pending=o;}
        else if(o.ret.row[3]!==Number(pending!==null)){valid=false;break;}
        else if(pending){const seq=o.payload.row[2],value=o.payload.row[3],delta=seq-lastSequence-1;if(seq!==pending.id||value!==pending.call.row[3]||delta<0||o.processed.row[3]!==delta){valid=false;break;}observedGaps+=delta;lastSequence=seq;lastValue=value;pending=null;}
      }
      if(pending!==null||received.length===0||missing.row[2]!==5||missing.row[3]!==observedGaps+5-lastSequence||missing.row[3]!==5-received.length||display.row[2]!==lastSequence||display.row[3]!==lastValue)valid=false;
    }
    return {horizon,valid:Boolean(valid),policy,gap,base,offers,attempts,accepted,received,samples,missing,display};
  }
  function renderSnapshotOverload(container,rows,data,item,trace,skipped){
    const {horizon,valid,policy,gap,base,offers,attempts,accepted,received,samples,missing,display}=snapshotOverloadObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'snapshot-overload-summary','Observed snapshot offers, receipts and sequence gaps','A successful write is not proof of delivery: an accepted length-one overwrite can replace a pending snapshot. Actual received sequence/value records determine observed gaps and display updates. The finite offered total is known here; trailing gaps are not generally detectable in an unknown live stream. No continuous queue occupancy or guessed overwritten identity is displayed.',horizon,valid,{policy:valid?policy:null,offeredCount:valid?offers.length:null,acceptedCount:valid?accepted.length:null,receivedCount:valid?received.length:null,missingCount:valid?missing.row[3]:null,finalSequence:valid?display.row[2]:null,finalValue:valid?display.row[3]:null});
    if(valid)metrics(section,[['Recorded policy',policy===0?'Drop newest':'Overwrite latest snapshot'],['Offered / accepted / rejected',offers.length+' / '+accepted.length+' / '+(offers.length-accepted.length)],['Distinct received snapshots',received.length],['Known fixture sequences missing',missing.row[3]],['Last displayed sequence / absolute value',display.row[2]+' / '+display.row[3]],['Final queue count sample',samples[1].row[3]]]);
    const table=makeTable('snapshot-offer-table','Actual complete-item offers and return status.',['Offer','Value','Call tick','Return tick','Result'],'Scrollable snapshot offers');for(const o of offers)appendRow(table.body,[o.id,o.call?.row[3],o.call?.row[2],o.ret?.row[2],recordedStatus(o.ret?.row[3],'Accepted','Rejected')],{offerId:o.id,callTick:o.call?.row[2],returnTick:o.ret?.row[2],value:o.call?.row[3],accepted:o.ret?.row[3]});section.append(table.wrap);
    const receive=makeTable('snapshot-receive-table','Actual successful received payloads and recorded display updates; failed receives have no payload.',['Attempt','Call tick','Return tick','Result','Sequence / value','Processing tick','Missing before'],'Scrollable snapshot receives');for(const o of attempts)appendRow(receive.body,[o.id,o.call?.row[2],o.ret?.row[2],recordedStatus(o.ret?.row[3],'Success','No item'),o.payload?o.payload.row[2]+' / '+o.payload.row[3]:null,o.processed?.row[2],o.processed?.row[3]],{attemptId:o.id,callTick:o.call?.row[2],returnTick:o.ret?.row[2],result:o.ret?.row[3],itemId:o.payload?.row[2],value:o.payload?.row[3],processingTick:o.processed?.row[2],missingBefore:o.processed?.row[3]});section.append(receive.wrap);
    const counts=makeTable('snapshot-count-table','Actual queue count samples, not reconstructed occupancy.',['Record','Tick','Count'],'Scrollable queue count samples');for(const {row,index} of samples)appendRow(counts.body,[index+1,row[2],row[3]],{sequence:index+1,tick:row[2],count:row[3]});section.append(counts.wrap);
  }

  // Chapter 15: sampled RTOS heap/stack values and explicit C-model slots.
  // Validate the authored bounded observation protocol; never reconstruct a
  // continuous allocator layout, stack pointer, or physical measurement.
  function memoryCapture(rows,data,item,trace,skipped,allowed,tags){
    const horizon=sealedHorizon(rows,data,skipped,true);
    const base=[1,40,42,90,100];
    return horizon!==null&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&data.profileId==='freertos-memory-100hz'&&
      !trace.inconsistent&&rows.every(row=>base.includes(row[0])||allowed.includes(row[0]))&&
      tags.every(tag=>uniqueTaskTag(item,trace,tag))?horizon:null;
  }
  // The C lessons report heap samples after each operation in a single owner.
  // In this fixed 64 KiB RTOS pool the minimum-ever value cannot increase.
  function heapSampleValid(e,previous=null){
    return Boolean(e&&e.row[2]<=65536&&e.row[3]<=e.row[2]&&
      (!previous||e.row[3]===Math.min(previous.row[3],e.row[2])));
  }
  function memoryQueueObservations(rows,data,item,trace,skipped){
    const horizon=memoryCapture(rows,data,item,trace,skipped,[230,231,232,233,234,235,236],[0,1]);
    const app=observedRows(rows,[230,231,232,233,234,235,236]),switches=observedRows(rows,[1]),marker=rows.at(-1);
    const setup=app[0],allocation=app[1],before=app[2],created=app[3],deleted=app[13],finish=app[14];
    const mode=setup?.row[1],depth=setup?.row[2],itemBytes=setup?.row[3],payloadBytes=allocation?.row[2],controlTypeBytes=allocation?.row[3];
    const sends=app.slice(4,7),receives=[0,1,2].map(i=>({ret:app[7+2*i],payload:app[8+2*i]}));
    const valid=horizon!==null&&app.length===15&&setup?.row[0]===230&&[0,1].includes(mode)&&depth>=4&&depth<=6&&itemBytes===8&&
      allocation?.row[0]===231&&allocation.row[1]===mode&&payloadBytes===depth*itemBytes&&controlTypeBytes===72&&
      [before,created,deleted].every((e,i)=>e?.row[0]===232&&e.row[1]===i&&heapSampleValid(e,[null,before,created][i]))&&
      before.row[2]===deleted.row[2]&&(mode===1?created.row[2]===before.row[2]:before.row[2]-created.row[2]>=payloadBytes+controlTypeBytes)&&
      sends.every((e,i)=>e.row[0]===233&&e.row[1]===i+1&&e.row[2]===101+i&&e.row[3]===1)&&
      receives.every(({ret,payload},i)=>ret?.row[0]===235&&ret.row[1]===i+1&&ret.row[2]===1&&ret.row[3]===0&&
        payload?.row[0]===234&&payload.row[1]===i+1&&payload.row[2]===i+1&&payload.row[3]===sends[i].row[2])&&
      finish?.row[0]===236&&finish.row.slice(1).every(v=>v===0)&&marker?.[1]===3&&marker[2]===3&&
      setup.index<switches[0]?.index&&allocation.index<switches[0]?.index&&app.slice(2).every(e=>selectedTagBefore(switches,trace,e.index)===1);
    return {horizon,valid:Boolean(valid),mode,depth,itemBytes,payloadBytes,controlTypeBytes,sends,receives,samples:[before,created,deleted]};
  }
  const QUEUE_HEAP_STAGES=['Before create','After create','After delete'];
  function heapSampleTable(section,id,samples,stageLabel){
    const table=makeTable(id,'Actual RTOS heap API samples in capture order.',['Sample','Free bytes','Minimum-ever free bytes'],'Scrollable heap samples');
    for(const {row} of samples)appendRow(table.body,[stageLabel(row[1]),row[2],row[3]],{stage:row[1],freeBytes:row[2],minimumBytes:row[3]});
    section.append(table.wrap);
  }
  function renderMemoryQueue(container,rows,data,item,trace,skipped){
    const {horizon,valid,mode,depth,itemBytes,payloadBytes,controlTypeBytes,sends,receives,samples}=memoryQueueObservations(rows,data,item,trace,skipped);
    const decrease=valid?samples[0].row[2]-samples[1].row[2]:null;
    const section=summarySection(container,'memory-queue-summary','Queue storage and actual heap samples','The heap samples describe the RTOS pool, not total RAM. Payload bytes exclude control storage and allocator overhead. StaticQueue_t is a type size, not the total dynamic allocation; static storage still uses memory outside this pool. Swipe or scroll across the tables for all columns.',horizon,valid,{mode:valid?mode:null,depth:valid?depth:null,itemBytes:valid?itemBytes:null,payloadBytes:valid?payloadBytes:null,controlTypeBytes:valid?controlTypeBytes:null,sent:valid?sends.length:null,received:valid?receives.length:null,heapDecreaseBytes:decrease});
    if(!valid)return;
    metrics(section,[['Recorded creation mode',mode===1?'Static':'Dynamic'],['Depth / item size',depth+' / '+itemBytes+' bytes'],['Requested payload / control type size',payloadBytes+' / '+controlTypeBytes+' bytes'],['Free heap decrease at creation',decrease+' bytes'],['Successful sends / receives',sends.length+' / '+receives.length]]);
    heapSampleTable(section,'memory-queue-heap-table',samples,i=>QUEUE_HEAP_STAGES[i]);
    const table=makeTable('memory-queue-transfer-table','Actual successful queue sends and received copies.',['Ordinal','Sent value','Send result','Receive result','Received sequence','Received value'],'Scrollable queue transfers');
    sends.forEach(({row},i)=>{const {ret,payload}=receives[i];appendRow(table.body,[row[1],row[2],'Success','Success',payload.row[2],payload.row[3]],{ordinal:row[1],sendValue:row[2],sendSuccess:row[3],receiveSuccess:ret.row[2],receivedSequence:payload.row[2],receivedValue:payload.row[3]});});
    section.append(table.wrap);
  }

  function memoryHeapObservations(rows,data,item,trace,skipped){
    const horizon=memoryCapture(rows,data,item,trace,skipped,[232,237,238,239,240,241,242,243],[0,1]);
    const app=observedRows(rows,[232,237,238,239,240,241,242,243]),switches=observedRows(rows,[1]),marker=rows.at(-1);
    let cursor=0,valid=horizon!==null;
    const next=(kind,id)=>{const e=app[cursor++];if(e?.row[0]!==kind||(id!==undefined&&e.row[1]!==id))valid=false;return e;};
    const setup=next(237),blockBytes=setup?.row[1],limit=setup?.row[2],recoveryBytes=setup?.row[3];
    const before=next(232,0),largestBefore=next(243,0),attempts=[],releases=[];
    let previous=before,failed=0,successes=0;
    if(!(blockBytes>=4096&&blockBytes<=16384&&limit===12&&recoveryBytes===1024&&heapSampleValid(before)))valid=false;
    function largestValid(e,sample){return Boolean(e&&sample&&e.row[2]<=e.row[3]&&e.row[3]===sample.row[2]&&(e.row[3]===0||e.row[2]>0));}
    if(!largestValid(largestBefore,before))valid=false;
    for(let i=1;i<=12&&app[cursor]?.row[0]===238;i++){
      const ret=next(238,i),sample=next(232,i),success=ret?.row[3];
      if(!ret||!sample||ret.row[2]!==blockBytes||![0,1].includes(success)||failed||!heapSampleValid(sample,previous))valid=false;
      const delta=(previous?.row[2]??0)-(sample?.row[2]??0);
      let payload=null;
      if(success===1){
        ++successes;payload=next(239,i);
        if(delta<blockBytes||payload?.row[2]!==i||payload?.row[3]!==i+1)valid=false;
      }else if(success===0){failed=1;if(delta!==0)valid=false;}
      attempts.push({ret,sample,payload,delta});
      previous=sample;
    }
    const hook=next(241,0),hookDelta=hook?.row[2],guard=hook?.row[3],largestAfter=next(243,1);
    if(!attempts.length||attempts.length!==successes+failed||guard!==Number(!failed&&attempts.length===limit)||(!failed&&!guard)||hookDelta!==failed||
      !largestValid(largestAfter,previous)||largestAfter?.row[2]>largestBefore?.row[2])valid=false;
    for(let i=1;i<=successes;i++){
      const release=next(240,i);
      if(!heapSampleValid(release,previous)||release?.row[2]-(previous?.row[2]??0)!==attempts[i-1].delta)valid=false;
      releases.push(release);previous=release;
    }
    const restored=next(232,13),largestRestored=next(243,2),recovery=next(232,14),endpoints=next(242,0),final=next(232,15);
    if(!heapSampleValid(restored,previous)||restored?.row[2]!==previous?.row[2]||restored?.row[2]!==before?.row[2]||
      !largestValid(largestRestored,restored)||largestRestored?.row[2]!==largestBefore?.row[2]||
      !heapSampleValid(recovery,restored)||(restored?.row[2]??0)-(recovery?.row[2]??0)<recoveryBytes||
      endpoints?.row[2]!==17||endpoints?.row[3]!==19||!heapSampleValid(final,recovery)||final?.row[2]!==restored?.row[2]||
      cursor!==app.length||marker?.[1]!==successes||marker[2]!==failed||!(setup?.index<switches[0]?.index)||
      !app.slice(1).every(e=>selectedTagBefore(switches,trace,e.index)===1))valid=false;
    return {horizon,valid:Boolean(valid),blockBytes,attempts,successes,failed,guard,hookDelta,recoveryBytes,before,restored,recovery,final,releases,endpoints,largest:[largestBefore,largestAfter,largestRestored]};
  }
  function renderMemoryHeap(container,rows,data,item,trace,skipped){
    const {horizon,valid,blockBytes,attempts,successes,failed,guard,hookDelta,recoveryBytes,before,restored,recovery,final,releases,endpoints,largest}=memoryHeapObservations(rows,data,item,trace,skipped);
    const section=summarySection(container,'memory-heap-summary','Allocation results and actual recovery samples','The owner checks every allocation before use, then frees only the successful blocks. These are heap_4 API samples, not addresses, a continuous layout, total RAM or an allocation-latency measurement. Reaching the attempt limit is not evidence that allocation failed. Swipe or scroll across the tables for all columns.',horizon,valid,{blockBytes:valid?blockBytes:null,attempts:valid?attempts.length:null,successes:valid?successes:null,failed:valid?failed:null,guard:valid?guard:null,hookDelta:valid?hookDelta:null,recoveryBytes:valid?recoveryBytes:null,restoredFreeBytes:valid?restored.row[2]:null});
    if(!valid)return;
    metrics(section,[['Successful / total attempts',successes+' / '+attempts.length],['Stop reason',failed?'NULL returned':'Finite attempt guard reached'],['Malloc-failed hook calls during attempts',hookDelta],['Free bytes before / after cleanup',before.row[2]+' / '+restored.row[2]],['Recovery allocation / endpoint checksum',recoveryBytes+' bytes / '+(endpoints.row[2]+endpoints.row[3])]]);
    const table=makeTable('memory-heap-attempt-table','Actual request, return and checked endpoint values; failed allocations have no payload.',['Attempt','Requested bytes','Result','First byte','Last byte'],'Scrollable allocation attempts');
    for(const {ret,payload} of attempts)appendRow(table.body,[ret.row[1],ret.row[2],recordedStatus(ret.row[3],'Allocated','NULL'),payload?.row[2],payload?.row[3]],{attempt:ret.row[1],requestBytes:ret.row[2],success:ret.row[3],first:payload?.row[2],last:payload?.row[3]});section.append(table.wrap);
    heapSampleTable(section,'memory-heap-sample-table',[before,...attempts.map(a=>a.sample),restored,recovery,final],i=>({0:'Before attempts',13:'After cleanup',14:'Recovery allocated',15:'Recovery freed'})[i]||'After attempt '+i);
    const release=makeTable('memory-heap-release-table','Actual heap API samples immediately after each owned block was freed.',['Released block','Free bytes','Minimum-ever free bytes'],'Scrollable release samples');
    for(const {row} of releases)appendRow(release.body,[row[1],row[2],row[3]],{ordinal:row[1],freeBytes:row[2],minimumBytes:row[3]});section.append(release.wrap);
    const blocks=makeTable('memory-heap-largest-table','Actual vPortGetHeapStats samples; largest free block is not the guaranteed usable request size.',['Sample','Largest free block (bytes)','Total free bytes'],'Scrollable largest block samples');
    for(const {row} of largest)appendRow(blocks.body,[['Before attempts','After attempts','After cleanup'][row[1]],row[2],row[3]],{phase:row[1],largestFreeBytes:row[2],totalFreeBytes:row[3]});section.append(blocks.wrap);
  }

  function fragmentationObservations(rows,data,item,skipped){
    const horizon=captureHorizon(rows,data,skipped),marker=rows.at(-1),setup=rows[0];
    let valid=horizon===3&&data.profileId==='concept-model'&&rows.length===30&&setup?.[0]===247;
    const pattern=setup?.[1],requested=setup?.[2],phases=[];
    if(![0,1].includes(pattern)||!(requested>=1&&requested<=8)||setup?.[3]!==8)valid=false;
    let cursor=1,attempt=null;
    for(let phase=0;phase<3;phase++){
      if(phase===2){attempt=rows[cursor++];if(attempt?.[0]!==250||attempt[1]!==requested||![0,1].includes(attempt[2]))valid=false;}
      const slots=[];
      for(let slot=0;slot<8;slot++){
        const r=rows[cursor++];if(r?.[0]!==248||r[1]!==phase||r[2]!==slot||r[3]>5)valid=false;
        slots.push(r?.[3]);
      }
      const totals=rows[cursor++];let free=0,run=0,largest=0;
      for(const group of slots){if(group===0){free++;largest=Math.max(largest,++run);}else run=0;}
      if(totals?.[0]!==249||totals[1]!==phase||totals[2]!==free||totals[3]!==largest)valid=false;
      phases.push({slots,totalFree:totals?.[2],largestRun:totals?.[3]});
    }
    const [initial,released,final]=phases;
    let firstFit=8;
    for(let i=0;i+requested<=8;i++){if(released.slots.slice(i,i+requested).every(g=>g===0)){firstFit=i;break;}}
    const success=attempt?.[2],startSlot=attempt?.[3];
    if(initial.slots.some((g,i)=>g!==1+Math.floor(i/2))||
      released.slots.some((g,i)=>g!==(initial.slots[i]===(pattern===0?1:2)||initial.slots[i]===3?0:initial.slots[i]))||
      startSlot!==firstFit||success!==Number(firstFit!==8)||
      final.slots.some((g,i)=>g!==(success&&i>=startSlot&&i<startSlot+requested?5:released.slots[i]))||
      marker?.[1]!==success||marker?.[2]!==final.totalFree||cursor!==rows.length-1)valid=false;
    return {horizon,valid:Boolean(valid),pattern,requested,success,startSlot,phases};
  }
  function renderFragmentation(container,rows,data,item,skipped){
    const {horizon,valid,pattern,requested,success,startSlot,phases}=fragmentationObservations(rows,data,item,skipped);
    const section=summarySection(container,'fragmentation-model-summary','Recorded logical slot layouts (concept model)','Every slot below is a value emitted by the original C model. This is not a map of the FreeRTOS heap, memory addresses or bytes. Empty slots are marked “Free”; letters identify the modeled groups. Phases are logical observations, not time. Swipe or scroll across the tables for all columns.',horizon,valid,{pattern:valid?pattern:null,requested:valid?requested:null,success:valid?success:null,startSlot:valid?startSlot:null,remaining:valid?phases[2].totalFree:null,largestRunBefore:valid?phases[1].largestRun:null});
    if(!valid)return;
    metrics(section,[['Requested logical slots',requested],['Free / largest contiguous run before request',phases[1].totalFree+' / '+phases[1].largestRun],['Recorded request result',success?'Placed at slot '+startSlot:'No adequate contiguous run'],['Free slots after request',phases[2].totalFree]]);
    const layout=makeTable('fragmentation-layout-table','Actual C model records: zero-based logical slot indices.',['Phase',...Array.from({length:8},(_,i)=>String(i)),'Free slots','Largest run'],'Scrollable logical slot layouts');
    phases.forEach(({slots,totalFree,largestRun},phase)=>{
      const tr=el('tr');datasetValues(tr,{phase,totalFree,largestRun});tr.append(el('td',['Initial groups','After releases','After request'][phase]));
      slots.forEach((group,slot)=>{const td=el('td',group===0?'Free':'ABCDE'[group-1],group===0?'model-slot-free':'model-slot-used');datasetValues(td,{slot,group});tr.append(td);});
      tr.append(el('td',String(totalFree)),el('td',String(largestRun)));layout.body.append(tr);
    });section.append(layout.wrap);
  }

  function memoryStackObservations(rows,data,item,trace,skipped){
    const horizon=memoryCapture(rows,data,item,trace,skipped,[61,244,245,246],[0,1,2]);
    const app=observedRows(rows,[61,244,245,246]),switches=observedRows(rows,[1]),marker=rows.at(-1);
    const [setup,stateBefore,before,work,stateAfter,after]=app,stackWords=setup?.row[1],localWords=setup?.row[2],wordBytes=setup?.row[3],checksum=work?.row[3];
    const samples=[{state:stateBefore,sample:before},{state:stateAfter,sample:after}];
    const valid=horizon!==null&&app.length===6&&setup?.row[0]===244&&setup.index<switches[0]?.index&&stackWords>=384&&stackWords<=512&&localWords>=16&&localWords<=64&&wordBytes===4&&
      work?.row[0]===245&&work.row[1]===1&&checksum===localWords*(localWords+1)/2&&selectedSample(switches,trace,work,1,work.row[2])&&
      samples.every(({state,sample},i)=>state?.row[0]===61&&trace.contexts[state.index]?.tag===1&&state.row[3]===2&&sample?.row[0]===246&&sample.row[1]===i+1&&
        state.row[2]===sample.row[2]&&sample.row[3]>0&&sample.row[3]<stackWords&&selectedSample(switches,trace,state,2,state.row[2])&&selectedSample(switches,trace,sample,2,sample.row[2]))&&
      before.row[2]>=1&&work.row[2]>=2&&before.row[2]<work.row[2]&&after.row[2]>=4&&work.row[2]<after.row[2]&&after.row[2]<=horizon&&
      after.row[3]<=before.row[3]&&marker?.[1]===before.row[3]&&marker[2]===after.row[3];
    return {horizon,valid:Boolean(valid),stackWords,localWords,wordBytes,checksum,samples};
  }
  function renderMemoryStack(container,rows,data,item,trace,skipped){
    const {horizon,valid,stackWords,localWords,wordBytes,checksum,samples}=memoryStackObservations(rows,data,item,trace,skipped);
    const beforeWords=valid?samples[0].sample.row[3]:null,afterWords=valid?samples[1].sample.row[3]:null;
    const section=summarySection(container,'memory-stack-summary','Observed stack high-water marks','The Observer samples a live, blocked Worker before and after checked local work. These pattern-derived minimum unused words are not current free space, exact frame size, proof of overflow safety, or physical board measurements. Swipe or scroll across the tables for all columns.',horizon,valid,{stackWords:valid?stackWords:null,localWords:valid?localWords:null,wordBytes:valid?wordBytes:null,beforeWords,afterWords,checksum:valid?checksum:null});
    if(!valid)return;
    metrics(section,[['Requested Worker stack',stackWords+' words / '+stackWords*wordBytes+' bytes'],['Local elements / checked checksum',localWords+' / '+checksum],['Before / after minimum unused words',beforeWords+' / '+afterWords]]);
    const table=makeTable('memory-stack-sample-table','Actual uxTaskGetStackHighWaterMark values and paired task-state samples.',['Sample','Tick','Worker state','Unused words','Unused bytes'],'Scrollable stack watermark samples');
    for(const {sample,state} of samples){const [,phase,time,words]=sample.row;appendRow(table.body,[phase===1?'Before work':'After work',time,STATE_NAMES[state.row[3]],words,words*wordBytes],{phase,tick:time,watermarkWords:words,watermarkBytes:words*wordBytes,stateCode:state.row[3]});}section.append(table.wrap);
  }

  // Chapter 16. Actual call and return checkpoints are not continuous mutex
  // ownership, measured CPU demand, WCET, or physical timing.
  function observedResponseObservations(rows,data,item,trace,skipped){
    const horizon=sealedHorizon(rows,data,skipped),marker=rows.at(-1);
    const app=observedRows(rows,[251,252,253,254,255,256,257,258,259,260,261]),states=observedRows(rows,[61]),switches=observedRows(rows,[1]);
    const setup=observeOne(app,251),anchor=observeOne(app,252,0),release=observeOne(app,255,2),base=observeOne(app,256,1),effective=observeOne(app,257,1);
    const start=observeOne(app,258,1),end=observeOne(app,258,2),guard=observeOne(app,259,2),completion=observeOne(app,260,2),available=observeOne(app,261,0);
    const holdEnd=setup?.row[1],releaseOffset=setup?.row[2],deadline=setup?.row[3],origin=anchor?.row[2],limit=anchor?.row[3],
      releaseTick=release?.row[2],actualRelease=release?.row[3],dueTick=releaseTick+deadline,workStart=start?.row[2],workEnd=end?.row[2],reached=end?.row[3],iterations=guard?.row[2];
    const ops=[101,102,201,202].map(id=>({id,tag:Math.floor(id/100),call:observeOne(app,253,id),ret:observeOne(app,254,id)}));
    const [lt,lg,ht,hg]=ops;
    const ordered=(...entries)=>entries.every((e,i)=>!!e&&(i===0||entries[i-1].index<e.index));
    const knownTime=t=>Number.isInteger(t)&&t>=origin&&t<=horizon;
    const selected=(e,tag,t)=>{
      if(!e||!knownTime(t)||!selectedSample(switches,trace,e,tag,t))return false;
      const later=switches.find(sw=>sw.index>e.index);
      return !later||t<=later.row[2]; // A checkpoint cannot be sampled beyond a subsequent immutable selection.
    };
    const rowKinds=[1,40,42,61,90,100,251,252,253,254,255,256,257,258,259,260,261];
    let protocolValid=horizon!==null&&data.profileId==='freertos-browser'&&!trace.inconsistent&&rows.at(-2)[1]===0&&rows.at(-2)[3]===0&&
      rows.every(r=>rowKinds.includes(r[0]))&&[0,1,2,3].every(tag=>uniqueTaskTag(item,trace,tag))&&
      app.length===(reached===1?18:17)&&states.length===4&&setup?.index<switches[0]?.index&&
      holdEnd>=2&&holdEnd<=5&&releaseOffset===1&&deadline===3&&Number.isInteger(origin)&&origin<=0xffffffff-9&&limit>=1&&limit<=100000&&horizon>=origin+9&&
      selected(anchor,3,origin)&&releaseTick===origin+releaseOffset&&actualRelease>=releaseTick&&selected(release,2,actualRelease)&&
      [0,1].includes(reached)&&guard?.row[3]===reached&&iterations>=0&&iterations<=limit&&
      start?.row[3]===workStart+1&&selected(start,2,workStart)&&selected(end,2,workEnd)&&selectedTagBefore(switches,trace,guard?.index)===2&&workEnd>=workStart&&
      marker?.[1]===reached&&marker[2]===workEnd&&available?.row[3]===1&&selected(available,3,available.row[2]);
    if(protocolValid){
      protocolValid=ops.every(op=>ordered(op.call,op.ret)&&op.call.row[3]===(op.id===201?8:0)&&op.ret.row[3]===1&&
        selected(op.call,op.tag,op.call.row[2])&&selected(op.ret,op.tag,op.ret.row[2])&&op.ret.row[2]>=op.call.row[2])&&
        ordered(anchor,lt.call,lt.ret,release,ht.call,base,effective,states[0],states[1],lg.call,ht.ret,hg.call,hg.ret,start,end,guard,lg.ret,states[2],states[3],available)&&
        lt.ret.row[2]<=actualRelease&&ht.call.row[2]>=actualRelease&&lg.call.row[2]>=origin+holdEnd&&lg.call.row[2]>=ht.call.row[2]&&
        ht.ret.row[2]>=lg.call.row[2]&&ht.ret.row[2]-ht.call.row[2]<=8&&hg.call.row[2]>=ht.ret.row[2]&&workStart>=hg.ret.row[2]&&lg.ret.row[2]>=workEnd&&
        switches.some(e=>e.index>lg.call.index&&e.index<ht.ret.index&&trace.contexts[e.index]?.tag===2&&e.row[3]===3)&&
        switches.some(e=>e.index<lg.call.index&&trace.contexts[e.index]?.tag===1&&e.row[3]===3&&e.row[2]>=ht.call.row[2]&&e.row[2]<=lg.call.row[2])&&
        base.row[2]===origin+2&&effective.row[2]===base.row[2]&&base.row[3]===1&&effective.row[3]===3&&
        selected(base,3,base.row[2])&&selected(effective,3,effective.row[2])&&
        states.every((e,i)=>trace.contexts[e.index]?.tag===(i%2)+1&&selected(e,3,e.row[2])&&
          e.row[2]===(i<2?base.row[2]:available.row[2])&&e.row[3]===(i===0&&holdEnd===2?1:2))&&
        available.row[2]>=origin+9&&available.row[2]===horizon;
      if(reached===1)protocolValid=protocolValid&&iterations<limit&&workEnd>=start.row[3]&&ordered(guard,completion,lg.ret)&&
        completion.row[2]===workEnd&&completion.row[3]===dueTick&&selected(completion,2,completion.row[2]);
      else protocolValid=protocolValid&&iterations===limit&&completion===null;
    }
    return {horizon,valid:Boolean(protocolValid&&reached===1),protocolValid:Boolean(protocolValid),holdEnd,origin,releaseTick,actualRelease,dueTick,workStart,workEnd,reached,iterations,ops,states,base,effective,completion,limit};
  }
  function renderObservedResponse(container,rows,data,item,trace,skipped){
    const r=observedResponseObservations(rows,data,item,trace,skipped),v=r.valid,p=r.protocolValid;
    const completionTick=v?r.completion.row[2]:null,nominalResponse=v?completionTick-r.releaseTick:null,actualResponse=v?completionTick-r.actualRelease:null,miss=v?Number(completionTick>r.dueTick):null;
    const section=summarySection(container,'observed-response-summary','Observed response and mutex checkpoints','The due tick is planned, not an event. Measured call/return intervals and elapsed-tick work checkpoints do not establish exact blocked duration, CPU demand or WCET. Give can release a higher-priority task before the giver returns. Swipe or scroll across tables for all columns.',r.horizon,v,{holdEnd:p?r.holdEnd:null,releaseTick:p?r.releaseTick:null,actualRelease:p?r.actualRelease:null,dueTick:p?r.dueTick:null,workStart:p?r.workStart:null,workEnd:p?r.workEnd:null,reached:p?r.reached:null,iterations:p?r.iterations:null,completionTick,nominalResponse,actualResponse,miss});
    if(!p)return;
    if(v)metrics(section,[['Planned / actual release tick',r.releaseTick+' / '+r.actualRelease],['Planned due / observed completion',r.dueTick+' / '+completionTick],['Responses from planned / actual release',nominalResponse+' / '+actualResponse+' ticks'],['Observed deadline outcome',miss?'Miss':'On time (including equality)']]);
    else section.append(el('p','The bounded work guard exhausted after '+r.iterations+' iterations. Recorded work checkpoints remain available, but job completion, response and deadline outcome are not established.','result-note error'));
    metrics(section,[['Planned hold end / Low Give call',r.origin+r.holdEnd+' / '+r.ops[1].call.row[2]+' ticks'],['Observed High Take call-to-return interval',r.ops[2].ret.row[2]-r.ops[2].call.row[2]+' ticks'],['Synthetic work start / end checkpoints',r.workStart+' / '+r.workEnd+' ticks'],['Diagnostic iterations',r.iterations+' (not CPU demand)']]);
    if(!v)return;
    const table=makeTable('observed-response-operation-table','Actual successful API call/return checkpoints, in call-record order.',['Record call / return','Task / API','Requested wait (ticks)','Call tick','Return tick','Result'],'Scrollable mutex call and return observations');
    for(const o of [...r.ops].sort((a,b)=>a.call.index-b.call.index))appendRow(table.body,[o.call.index+1+' / '+(o.ret.index+1),tagName(item,o.tag)+' · '+(o.id%100===1?'Take':'Give'),o.call.row[3],o.call.row[2],o.ret.row[2],'Success'],{operationId:o.id,callTick:o.call.row[2],returnTick:o.ret.row[2],wait:o.call.row[3],success:o.ret.row[3]});
    section.append(table.wrap);
    renderLivenessStates(section,'observed-response-state-table',r.states,trace,'Actual task-state samples, not a continuous state history.');
    const priorities=makeTable('observed-response-priority-table','Actual Low base and effective priority queries.',['Task','Sample tick','Base priority','Effective priority'],'Scrollable priority sample');
    appendRow(priorities.body,[tagName(item,1),r.base.row[2],r.base.row[3],r.effective.row[3]],{tick:r.base.row[2],basePriority:r.base.row[3],effectivePriority:r.effective.row[3]});section.append(priorities.wrap);
  }

  // Model tables reproduce only C-emitted values. The bounded arithmetic
  // and scheduling checks below validate this authored model's convention;
  // they never substitute predicted rows for absent or inconsistent ones.
  function calculatorInput(rows,data,item,skipped,jitter){
    const horizon=captureHorizon(rows,data,skipped,jitter),marker=rows.at(-1);
    let cursor=0,valid=horizon!==null&&data.profileId==='concept-model';
    function next(kind,id){
      const r=rows[cursor++];
      if(r?.[0]!==kind||(id!==undefined&&r[1]!==id))valid=false;
      return r||[];
    }
    function equal(row,fields){
      if(row.length!==fields.length||fields.some((v,i)=>row[i]!==v))valid=false;
    }
    const tasks=[1,2].map(tag=>{
      const setting=next(jitter?277:262,tag),due=next(jitter?278:263,tag);
      const T=setting[2],C=setting[3],D=due[2],J=jitter?due[3]:0;
      if(!(T>=(tag===1?2:7)&&T<=(tag===1?6:10)&&C>=1&&C<=T&&D>=1&&D<=T&&J>=0&&J<T)||(!jitter&&due[3]!==0))valid=false;
      return {tag,T,C,D,J,B:0,steps:[]};
    });
    const [H,L]=tasks;
    let numerator=null,denominator=null;
    if(jitter){const b=next(279,2);L.B=b[2];if(!(L.B>=0&&L.B<=L.T)||b[3]!==0||horizon!==0)valid=false;}
    else{
      const window=next(264,0),util=next(265,0);numerator=util[2];denominator=util[3];
      if(!(horizon>=1&&horizon<=60)||window[2]!==horizon||window[3]!==0||numerator!==H.C*L.T+L.C*H.T||denominator!==H.T*L.T)valid=false;
    }
    const ceil=(a,b)=>Math.floor(a/b)+(a%b!==0?1:0);
    // Bound even malformed inputs: no division or loop over unqualified
    // sizes; missing rows leave the capture invalid and visible as raw.
    if(valid)for(const task of tasks){
      let candidate=task.C+task.B,pass=0,finished=false;
      for(let i=0;i<=60;i++){
        if(candidate+task.J>task.D){finished=true;break;}
        const arrivals=task.tag===1?0:ceil(candidate+H.J,H.T),expected=task.C+task.B+arrivals*H.C;
        const now=next(jitter?280:266,task.tag),after=next(jitter?281:267,task.tag);
        equal(now,[jitter?280:266,task.tag,candidate,arrivals]);
        equal(after,[jitter?281:267,task.tag,expected,0]);
        task.steps.push({taskTag:task.tag,candidate:now[2],arrivals:now[3],next:after[2]});
        if(expected===candidate){pass=1;finished=true;break;}
        if(expected<candidate){valid=false;break;}
        candidate=expected;
      }
      if(!finished)valid=false;
      if(jitter){
        const result=next(282,task.tag),outcome=next(283,task.tag);
        equal(result,[282,task.tag,candidate,candidate+task.J]);
        equal(outcome,[283,task.tag,task.D,pass]);
        task.result={taskTag:task.tag,actualCandidate:result[2],nominalAllowance:result[3],due:outcome[2],pass:outcome[3]};
      }else{
        const result=next(268,task.tag);equal(result,[268,task.tag,candidate,pass]);
        task.result={taskTag:task.tag,actualCandidate:result[2],due:task.D,pass:result[3]};
      }
    }
    return {horizon,marker,tasks,numerator,denominator,next,equal,valid:()=>valid,done:()=>cursor===rows.length-1,fail:()=>{valid=false;}};
  }
  function responseCalculatorObservations(rows,data,item,skipped){
    const m=calculatorInput(rows,data,item,skipped,false),{horizon,marker,tasks,next,equal,numerator,denominator}=m;
    const jobs=[],service=[];let done=0,late=0,overdue=0,censored=0,idleSlots=0;
    if(m.valid()){
      // Validate the actual bounded model convention, including multiple
      // outstanding jobs. Queueing/backlog is explicit, never overwritten.
      for(let slot=0;slot<horizon;slot++){
        for(const task of tasks)if(slot%task.T===0){
          const jobId=jobs.length+1,release=next(269,jobId),due=next(270,jobId);
          equal(release,[269,jobId,task.tag,slot]);equal(due,[270,jobId,slot+task.D,task.C]);
          jobs.push({jobId:release[1],taskTag:release[2],release:release[3],due:due[2],demand:due[3],remaining:task.C,modelTag:task.tag,modelDue:slot+task.D});
        }
        const chosen=jobs.reduce((best,j)=>j.remaining&&(!best||j.modelTag<best.modelTag)?j:best,null);
        const record=next(271,slot);
        if(chosen){
          chosen.remaining--;
          equal(record,[271,slot,jobs.indexOf(chosen)+1,chosen.remaining]);
          if(!chosen.remaining){
            const complete=next(272,jobs.indexOf(chosen)+1),miss=Number(slot+1>chosen.modelDue);
            equal(complete,[272,jobs.indexOf(chosen)+1,slot+1,miss]);done++;late+=miss;
            chosen.completion=complete[2];chosen.miss=complete[3];chosen.remaining=0;
          }
        }else{equal(record,[271,slot,0,0]);idleSlots++;}
        service.push({slot:record[1],jobId:record[2],remaining:record[3]});
      }
      for(let i=0;i<jobs.length;i++){
        const j=jobs[i];
        if(j.remaining){
          const record=next(273,i+1),category=j.modelDue<=horizon?1:2;
          equal(record,[273,i+1,j.remaining,category]);j.category=record[3];j.remaining=record[2];
          if(category===1)overdue++;else censored++;
        }
      }
      equal(next(274,0),[274,0,jobs.length,idleSlots]);
      equal(next(275,0),[275,0,overdue,censored]);
      equal(next(276,0),[276,0,tasks[0].result.pass,tasks[1].result.pass]);
      equal(marker,[100,done,late,horizon]);
      if(!m.done()||done+overdue+censored!==jobs.length)m.fail();
    }
    return {horizon,valid:m.valid(),tasks,numerator,denominator,jobs,service,done,late,overdue,censored,idleSlots};
  }
  function recurrenceTable(section,id,tasks,item){
    const table=makeTable(id,'Actual integer recurrence records; a candidate exceeding a deadline allowance stops the test without certifying it.',['Task','Current candidate (slots)','Higher-priority job allowance','Next candidate (slots)'],'Scrollable response recurrence');
    for(const task of tasks)for(const r of task.steps)appendRow(table.body,[tagName(item,r.taskTag),r.candidate,r.arrivals,r.next],r);
    section.append(table.wrap);
  }
  function renderResponseCalculator(container,rows,data,item,skipped){
    const r=responseCalculatorObservations(rows,data,item,skipped),v=r.valid;
    const section=summarySection(container,'response-calculator-summary','Conditional analysis and recorded finite model schedule','Concept model: one ideal unit-service core, independent fixed-priority tasks, zero blocking, jitter and overhead. Utilization and recurrence apply only under those assumptions; the separately recorded finite schedule is not FreeRTOS or a general proof. Swipe or scroll across tables for all columns.',r.horizon,v,{numerator:v?r.numerator:null,denominator:v?r.denominator:null,highPass:v?r.tasks[0].result.pass:null,lowPass:v?r.tasks[1].result.pass:null,totalJobs:v?r.jobs.length:null,done:v?r.done:null,late:v?r.late:null,overdue:v?r.overdue:null,censored:v?r.censored:null,idleSlots:v?r.idleSlots:null});
    if(!v)return;
    metrics(section,[['Exact utilization fraction',r.numerator+' / '+r.denominator+(r.numerator>r.denominator?' (over capacity)':'')],['High / Low recurrence outcome',r.tasks.map(t=>t.result.pass?'Arithmetic test passes':'Does not pass').join(' / ')],['Completed / completed late',r.done+' / '+r.late],['Unfinished: due by horizon / due after horizon',r.overdue+' / '+r.censored],['Recorded idle slots',r.idleSlots]]);
    recurrenceTable(section,'response-calculator-recurrence-table',r.tasks,item);
    const results=makeTable('response-calculator-result-table','Final C-computed candidates and test outcomes under stated assumptions.',['Task','Period','Demand','Due allowance','Final candidate','Result'],'Scrollable response test outcomes');
    for(const t of r.tasks)appendRow(results.body,[tagName(item,t.tag),t.T,t.C,t.D,t.result.actualCandidate,t.result.pass?'Arithmetic test passes':'Does not pass'],{taskTag:t.tag,period:t.T,demand:t.C,due:t.D,actualCandidate:t.result.actualCandidate,pass:t.result.pass});section.append(results.wrap);
    const jobs=makeTable('response-calculator-job-table','Actual emitted logical job records. Distinct releases of the same task retain separate job IDs. Missing completion is not a completed miss.',['Job','Task','Release slot','Due slot','Demand (service slots)','Completion slot','Outcome','Unserved slots'],'Scrollable model job records');
    for(const j of r.jobs)appendRow(jobs.body,[j.jobId,tagName(item,j.taskTag),j.release,j.due,j.demand,j.completion,j.completion!==undefined?(j.miss?'Completed late':'Completed on time'):j.category===1?'Unfinished, due by horizon':'Unfinished, due later (censored)',j.remaining],{jobId:j.jobId,taskTag:j.taskTag,release:j.release,due:j.due,demand:j.demand,completion:j.completion,miss:j.miss,remaining:j.remaining,category:j.category});section.append(jobs.wrap);
    const service=makeTable('response-calculator-service-table','Actual C-emitted service for each logical unit slot; 0 means Idle, not a kernel state.',['Slot','Selected job / task','Remaining after service (slots)'],'Scrollable modeled service slots');
    for(const row of r.service){const j=r.jobs[row.jobId-1];appendRow(service.body,[row.slot,row.jobId===0?'Idle':row.jobId+' · '+tagName(item,j.taskTag),row.remaining],row);}section.append(service.wrap);
  }

  function jitterCalculatorObservations(rows,data,item,skipped){
    const m=calculatorInput(rows,data,item,skipped,true),{horizon,marker,tasks,next,equal}=m;
    if(m.valid()){
      const highPass=tasks[0].result.pass,lowPass=tasks[1].result.pass;
      equal(next(284,0),[284,0,highPass,lowPass]);equal(marker,[100,highPass,lowPass,0]);if(!m.done())m.fail();
    }
    return {horizon,valid:m.valid(),tasks};
  }
  function renderJitterCalculator(container,rows,data,item,skipped){
    const r=jitterCalculatorObservations(rows,data,item,skipped),v=r.valid,highPass=v?r.tasks[0].result.pass:null,lowPass=v?r.tasks[1].result.pass:null,certifies=v?Number(highPass&&lowPass):null;
    const section=summarySection(container,'jitter-calculator-summary','Conditional blocking and jitter analysis','Concept model: one ideal fixed-priority core, bounded hypothetical demand, blocking once, and nominal-release jitter allowances. The actual-release response candidate plus own jitter is the nominal allowance. This arithmetic has no execution schedule or observed miss; a failed bound means this test cannot certify the workload. Swipe or scroll across tables for all columns.',null,v,{highPass,lowPass,certifies});
    if(!v)return;
    metrics(section,[['High / Low test outcome',r.tasks.map(t=>t.result.pass?'Arithmetic test passes':'Does not pass').join(' / ')],['Workload test',certifies?'Both arithmetic tests pass under assumptions':'Not certified by this test']]);
    if(!highPass)section.append(el('p','The High task fails its own nominal deadline test. A passing Low arithmetic result alone does not establish a response bound or certify the workload under these assumptions.','hint'));
    recurrenceTable(section,'jitter-calculator-recurrence-table',r.tasks,item);
    const table=makeTable('jitter-calculator-result-table','Actual calculated final candidates and deadline allowances, not measured response.',['Task','Period / demand','Blocking / jitter','Actual-release candidate','Nominal allowance','Deadline allowance','Result'],'Scrollable blocking and jitter results');
    for(const t of r.tasks){const o=t.result;appendRow(table.body,[tagName(item,t.tag),t.T+' / '+t.C,t.B+' / '+t.J,o.actualCandidate,o.nominalAllowance,o.due,o.pass?'Arithmetic test passes':'Does not pass'],o);}section.append(table.wrap);
  }

  function timelinePoints(rows, item, trace) {
    const model = item.mode === 'concept-model';
    const schema = item.events;
    const waiting = item.comparisonKind === 'waiting';
    const lanes = new Map();
    const queueCalls = new Map();
    function point(key, lane, time, mark, label, sequence, derived = false) {
      if (!tick(time)) return;
      if (!lanes.has(key)) lanes.set(key, {label: lane, points: []});
      lanes.get(key).points.push({time, mark, label, sequence, derived});
    }
    function lifeLane(life, addr, prefix) {
      const label = life?.label && !life.invalid ? life.label : 'unmapped ' + hex(addr);
      return prefix + label + (life?.known ? ' #' + life.ordinal : '');
    }
    rows.forEach(([kind, id, a, b], index) => {
      const seq = index + 1;
      const life = trace.contexts[index];
      if (model && !MODEL_KINDS.has(kind)) return;
      if (kind === 1 || (!model && [41,42].includes(kind) && ['lifecycle','accumulators','scheduling','timing','contexts','kernel-selection','queue','shared-update','context-protection','single-owner','synchronization','priority-inversion','notifications','event-group','isr-deferred','software-timers','liveness-locks','liveness-retry','snapshot-overload','memory-queue','memory-heap','memory-stack','observed-response'].includes(schema))) {
        const mark = kind === 1 ? 'K' : kind === 42 ? '+' : '−';
        const what = kind === 1 ? 'Kernel switch-in' : kind === 42 ? 'Kernel create hook' : 'Kernel delete hook';
        point('kernel:' + (life?.id || hex(id)), lifeLane(life, id, 'Kernel: '), a, mark,
          what + ', ' + lifeLabel(life, id) + ', priority ' + b, seq);
      } else if (kind === 20) point('sensor', 'Sensor app checkpoints', a, 'R', 'Sensor reading ' + id + ': ' + b, seq);
      else if (kind === 21) point('status', 'Status app checkpoints', a, 'U', 'Status update ' + id + ': ' + b, seq);
      else if (kind === 30) {
        if (schema === 'timing') {
          point('planned-jobs', 'Planned job times', a, 'P', 'Job ' + id + ' planned release (not observed)', seq, true);
          point('planned-jobs', 'Planned job times', b, 'D', 'Job ' + id + ' due tick (from plan record)', seq, true);
        } else {
          point('sensor', 'Sensor app checkpoints', a, 'R', 'Job ' + id + ' release', seq);
          point('sensor', 'Sensor app checkpoints', b, 'D', 'Job ' + id + ' due tick (from release record)', seq, true);
        }
      } else if (kind === 31) point('sensor', schema === 'timing' ? 'Observed jobs' : 'Sensor app checkpoints', a, 'S', 'Job ' + id + ' start', seq);
      else if (kind === 32) point('sensor', schema === 'timing' ? 'Observed jobs' : 'Sensor app checkpoints', a, 'C', 'Job ' + id + ' completion', seq);
      else if (kind === 50 || kind === 51)
        point('conversion', waiting ? 'Wait checkpoints' : 'Conversion checkpoints', a, kind === 50 ? 'S' : 'C',
          (waiting ? 'Wait ' : 'Conversion ') + (kind === 50 ? 'start' : 'completion') + ' · ' + tagName(item,id), seq);
      else if (kind === 52 || kind === 53)
        point('button', 'Synthetic button checkpoints', a, kind === 52 ? 'P' : 'O',
          (kind === 52 ? 'Button pending' : 'Button observed') + ' · ' + tagName(item,id), seq);
      else if (model && kind === 54)
        point('dispatch', 'Model poll / dispatch', a, 'F', tagName(item,id) + ' · modeled duration ' + b + ' slots', seq);
      else if (model && kind === 55)
        point('model-state', 'Model state transitions', a, 'T', tagName(item,id) + ' → ' + (b === 1 ? 'WAITING' : b === 2 ? 'DONE' : 'State ' + b), seq);
      else if (kind === 60)
        point('accumulator:' + id, 'Accumulator: ' + tagName(item,id), a, 'V', 'Value ' + b, seq);
      else if (kind === 61)
        point('state:' + (life?.id || hex(id)), lifeLane(life, id, 'State samples: '), a, 'Q',
          'eTaskGetState sample: ' + (STATE_NAMES[b] || 'Unknown') + ' · ' + lifeLabel(life,id), seq);
      else if (kind === 62)
        point('actions:' + (life?.id || hex(id)), lifeLane(life,id,'Requests: '), a, 'A',
          (REQUEST_NAMES[b] || 'Unknown request') + ' · ' + lifeLabel(life,id), seq);
      else if (kind === 63)
        point('worker:' + id, 'Worker checkpoints: ' + tagName(item,id), a, 'W', phaseMeaning(item,b), seq);
      else if (schema === 'timing' && kind === 70)
        point('convert', 'Tick conversion', a, 'V', id + ' ms converted to ' + b + ' ticks', seq);
      else if (schema === 'timing' && kind === 71)
        point('delay-api', 'Delay API checkpoints', a, 'L', 'Job ' + id + ' call; requested wake tick ' + b, seq);
      else if (schema === 'timing' && kind === 72)
        point('delay-api', 'Delay API checkpoints', a, 'E', 'Job ' + id + ' observed return; ' + delayReturn(b), seq);
      else if (schema === 'timing' && kind === 74)
        point('planned-jobs', 'Planned job times', a, 'P', 'Job ' + id + ' planned release (not observed)', seq, true);
      else if (schema === 'contexts' && Object.hasOwn(CONTEXT_PHASES,kind))
        point('context:'+id,'Context: '+tagName(item,id),a,({75:'O',76:'B',77:'A',78:'R'})[kind],CONTEXT_PHASES[kind]+': '+b,seq);
      else if (schema === 'ready-model' && kind === 79)
        point('model-ready','Model ready membership',id,'M',modelMembership(item,a,b),seq);
      else if (schema === 'ready-model' && kind === 80)
        point('model-selection','Model selection',id,'S',tagName(item,a)+' · priority '+b,seq);
      else if (schema === 'ready-model' && kind === 81)
        point('model-cursor','Model cursor',id,'N',b?'Priority '+a+' · next scan starts at '+tagName(item,b):'Idle fallback',seq);
      else if (schema === 'queue' && kind === 82) {
        const call=decodeQueueCall(b);
        queueCalls.set(id,call);
        point('queue-task:'+Math.floor(id/100),'Queue APIs: '+tagName(item,Math.floor(id/100)),a,'C',operationName(item,id)+' · '+(QUEUE_OPERATIONS[call.operation]||'Unknown API')+' on '+queueName(call.queue)+' · requested wait '+call.wait,seq);
      } else if (schema === 'queue' && kind === 83)
        point('queue-task:'+Math.floor(id/100),'Queue APIs: '+tagName(item,Math.floor(id/100)),a,'R',operationName(item,id)+' · '+(b===1?'Success':b===0?'Failure':'Unknown result'),seq);
      else if (schema === 'queue' && [85,87,88].includes(kind)) {
        const queue=kind===85?queueCalls.get(id)?.queue:id;
        const label=queue===undefined?'Queue not established':queueName(queue);
        point('queue-samples:'+queue,'Samples: '+label,a,kind===87?'B':'Q',kind===87?'Capacity '+b:('Occupancy sample '+b+' · '+(kind===85?'After '+operationName(item,id)+' returned':'Observer sample')),seq);
      }
      else if (schema === 'interleaving-model' && kind===91)
        point('model-shared','Model operations',a,'V',modelOperation(item,id).label+' · shared after '+b,seq);
      else if (['shared-update','context-protection'].includes(schema)&&kind===91)
        point('region:'+id,'Outside checkpoints: '+tagName(item,id),a,'W',regionPhase(kind,b,schema==='context-protection'),seq);
      else if (schema==='single-owner'&&[91,92].includes(kind))
        point('contribution:'+Math.floor(id/10),'Producer: '+tagName(item,Math.floor(id/10)),a,kind===91?'C':'R',singleOwnerName(item,id)+(kind===91?' · offered '+b:' · '+(b===1?'Success':'Failure')),seq);
      else if (schema==='single-owner'&&[93,94].includes(kind))
        point('owner','Owner receipts and totals',a,kind===93?'V':'T',singleOwnerName(item,id)+(kind===93?' · received '+b:' · total '+b),seq);
      else if (schema==='single-owner'&&kind===97)
        point('owner-queue','Observer queue samples',a,'Q','Count '+b,seq);
      else if (schema==='synchronization'&&kind===82) {
        const call=decodeQueueCall(b);
        point('sync:'+Math.floor(id/100),'API: '+tagName(item,Math.floor(id/100)),a,'C',operationName(item,id)+' · '+(SYNC_OPERATIONS[call.operation]||'Unknown')+' · wait '+call.wait+' ticks',seq);
      } else if (schema==='synchronization'&&kind===83)
        point('sync:'+Math.floor(id/100),'API: '+tagName(item,Math.floor(id/100)),a,'R',operationName(item,id)+' · '+(b===1?'Success':'Failure'),seq);
      else if (schema==='synchronization'&&[85,87,88].includes(kind))
        point('sync-count','Count samples',a,kind===87?'B':'Q',kind===87?'Capacity '+b:'Count '+b+' · '+(kind===85?'after '+operationName(item,id)+' returned':'observer sample'),seq);
      else if(schema==='priority-inversion'&&kind===122)
        point('resource:'+id,'Resource: '+tagName(item,id),a,'W',lockPhase(id,b),seq);
      else if(schema==='priority-inversion'&&kind===123)
        point('priority-sample','Low priority samples',id,'P','Base '+a+' · effective '+b,seq);
      else if(schema==='priority-inversion'&&kind===124)
        point('work:'+id,'Work: '+tagName(item,id),a,'W',PREP_PHASES[b]||'Unknown work phase',seq);
      else if(schema==='priority-inversion'&&kind===125){
        point('high-plan','Planned high job',a,'R','Planned release (not observed)',seq,true);
        point('high-plan','Planned high job',b,'D','Planned due (not observed)',seq,true);
      } else if(schema==='priority-inversion'&&kind===126)
        point('high-completion','High completion',a,'C','High completion · '+(b===1?'On time':'Late'),seq);
      else if(['notifications','event-group'].includes(schema)&&kind===111){
        const call=decodeQueueCall(b);queueCalls.set(id,call);
        point('notify:'+Math.floor(id/100),'API: '+tagName(item,Math.floor(id/100)),a,'C',operationName(item,id)+' · '+noticeApi(schema,call.operation)+' · wait '+call.wait,seq);
      }else if(['notifications','event-group'].includes(schema)&&kind===112)
        point('notify:'+Math.floor(id/100),'API: '+tagName(item,Math.floor(id/100)),a,'R',operationName(item,id)+' · returned '+(schema==='event-group'?bitMask(b):b),seq);
      else if(schema==='notifications'&&kind===114)
        point('notify:'+Math.floor(id/100),'API: '+tagName(item,Math.floor(id/100)),a,'V',operationName(item,id)+' · successful notification mask '+bitMask(b),seq);
      else if(schema==='event-group'&&kind===115)
        point('event-bits-samples','Current bits samples',a,'Q',(id===0?'Observer':operationName(item,id)+' after return')+' · '+bitMask(b),seq);
      else if(schema==='isr-deferred'&&kind===132)
        point('tick-input','Tick-hook fixture',a,'I',b===1?'Synthetic input begin':b===2?'Synthetic input end':'Unknown fixture phase',seq);
      else if(schema==='isr-deferred'&&kind===133)
        point('tick-input','Tick-hook fixture',a,'O',item.scenario.endsWith('-isr-queue-deferred-work')?'Offered item '+id+' · value '+b:'Notification give (void, no payload)',seq);
      else if(schema==='isr-deferred'&&kind===134)
        point('tick-input','Tick-hook fixture',a,'R','Queue offer '+id+' · '+(b===1?'Accepted':b===0?'Rejected':'Unknown'),seq);
      else if(schema==='isr-deferred'&&kind===135)
        point('tick-input','Tick-hook fixture',a,'F','Actual aggregate woken flag '+b,seq);
      else if(schema==='isr-deferred'&&[136,137,139].includes(kind))
        point('isr-worker','Worker app checkpoints',a,kind===136?'C':kind===137?'R':'W',kind===136?'Wait call '+id+' · requested '+b+' ticks':kind===137?'Wait return '+id+' · result '+b:'Processing '+id+' · result '+b,seq);
      else if(schema==='isr-deferred'&&kind===140)
        point('isr-background','Background app checkpoints',a,'W',b===1?'Busy interval start':b===2?'Busy interval end':'Unknown phase',seq);
      else if(schema==='isr-deferred'&&kind===143)
        point('isr-samples','Queue count sample',a,'Q','Final observed queue count '+b,seq);
      else if(schema==='software-timers'&&kind===152){
        const call=decodeQueueCall(b);point('timer:'+Math.floor(id/100),timerName(Math.floor(id/100))+' records',a,'C',timerOperation(id)+' · '+(TIMER_COMMANDS[call.operation]||'Unknown')+' call, wait '+call.wait,seq);
      }else if(schema==='software-timers'&&kind===153)
        point('timer:'+Math.floor(id/100),timerName(Math.floor(id/100))+' records',a,'R',timerOperation(id)+' · '+(b===1?'Accepted':b===0?'Rejected':'Unknown'),seq);
      else if(schema==='software-timers'&&kind===154)
        point('timer:'+id,timerName(id)+' records',a,'V','Actual callback · daemon match '+b,seq);
      else if(schema==='software-timers'&&kind===155)
        point('timer:'+id,timerName(id)+' records',a,'Q','Active-state sample '+b,seq);
      else if(schema==='software-timers'&&kind===156)
        point('timer-plan:'+id,timerName(id)+' nominal plan',a+b,'P','Nominal first-expiry target (not observed expiry)',seq,true);
      else if(schema==='software-timers'&&kind===157)
        point('timer-work:'+id,'Work: '+tagName(item,id),a,'W',timerWorkPhase(id,b),seq);
      else if(schema==='software-timers'&&kind===158)
        point('timer-work:'+id,'Work: '+tagName(item,id),a,'R',id===2?'Callback give returned '+b:'Worker take returned count '+b,seq);
      else if(schema==='liveness-locks'&&kind===161)queueCalls.set(id,{resource:a,...decodeQueueCall(b)});
      else if(schema==='liveness-locks'&&[162,163].includes(kind)){
        const call=queueCalls.get(id),tag=Math.floor(id/100);point('lock:'+tag,'Resource APIs: '+tagName(item,tag),a,kind===162?'C':'R',operationName(item,id)+' · '+(call?((call.operation===1?'Take':'Give')+' R'+call.resource):'Unknown API')+' · '+(kind===162?'Call':recordedStatus(b,'Success','Failure')),seq);
      }else if(schema==='liveness-locks'&&kind===164)
        point('lock-availability','Sampled availability',a,'Q','R'+id+' available count '+b,seq);
      else if(schema==='liveness-locks'&&kind===165)
        point('lock:'+id,'Resource APIs: '+tagName(item,id),a,'W','Job result · '+recordedStatus(b,'Completed','Abandoned'),seq);
      else if(schema==='liveness-retry'&&kind===171){
        point('retry-aggregate','High aggregate endpoints',a,'C','First actual Take call (from aggregate)',seq);
        point('retry-aggregate','High aggregate endpoints',b,'C','Last actual Take call (from aggregate)',seq);
      }else if(schema==='liveness-retry'&&kind===172)
        point('retry-aggregate','High aggregate endpoints',a,'R','Last Take return · total attempts '+b,seq);
      else if(schema==='liveness-retry'&&kind===177)
        point('retry-aggregate','High aggregate endpoints',a,'W','Retry exit checkpoint · ceiling '+b,seq);
      else if(schema==='liveness-retry'&&[174,175].includes(kind))
        point('retry-low','Low signal checkpoints',a,kind===175?'R':b===1?'W':'C',kind===175?'Give returned · '+recordedStatus(b,'Success','Failure'):b===1?'Low start':'Give call',seq);
      else if(schema==='liveness-retry'&&kind===176)
        point('retry-count','Signal count samples',a,'Q','Observed count '+b,seq);
      else if(schema==='snapshot-overload'&&[181,182].includes(kind))
        point('snapshot-producer','Snapshot offers',a,kind===181?'C':'R','Sequence '+id+' · '+(kind===181?'Offered value '+b:recordedStatus(b,'Accepted','Rejected')),seq);
      else if(schema==='snapshot-overload'&&[183,184,186].includes(kind))
        point('snapshot-consumer','Receive and display checkpoints',a,kind===183?'C':kind===184?'R':'W','Attempt '+id+' · '+(kind===183?'Receive call':kind===184?recordedStatus(b,'Success','No item'):'Display updated, missing before '+b),seq);
      else if(schema==='snapshot-overload'&&kind===187)
        point('snapshot-count','Queue count samples',a,'Q','Observed count '+b,seq);
      else if(schema==='observed-response'&&[253,254].includes(kind))
        point('response-api:'+Math.floor(id/100),'Mutex APIs: '+tagName(item,Math.floor(id/100)),a,kind===253?'C':'R',operationName(item,id)+' · '+(id%100===1?'Take':'Give')+' · '+(kind===253?'Call':recordedStatus(b,'Success','Failure')),seq);
      else if(schema==='observed-response'&&kind===255){
        point('response-job','High release and completion',a,'P','Planned release (not observed)',seq,true);
        point('response-job','High release and completion',b,'S','Actual release checkpoint',seq);
      }else if(schema==='observed-response'&&kind===258)
        point('response-work','Synthetic work checkpoints',a,id===1?'S':'E',id===1?'Start (target '+b+')':'End (target check '+b+')',seq);
      else if(schema==='observed-response'&&kind===260){
        point('response-job','High release and completion',a,'C','Observed completion',seq);
        point('response-job','High release and completion',b,'D','Planned due tick (not observed)',seq,true);
      }
      else if (schema === 'wrap-model' && kind === 73)
        point('model-counter', 'Model counter samples', a, 'V', 'Counter ' + b + ' · naive: ' + Boolean(id&1) + ' · modular: ' + Boolean(id&2), seq);
    });
    // Checkpoints first, then kernel lanes. Preserve capture order inside each
    // lane and preserve each distinct observed kernel lifetime.
    return [...lanes.entries()].sort(([a], [b]) => Number(a.startsWith('kernel:')) - Number(b.startsWith('kernel:'))).map(([, lane]) => lane);
  }

  function svg(tag, attrs = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderTimeline(container, rows, data, item, trace, skipped) {
    const schema = item.events;
    if(['fragmentation-model','response-calculator','jitter-calculator'].includes(schema))return;
    if(schema==='observed-response'&&!observedResponseObservations(rows,data,item,trace,skipped).protocolValid)return;
    const model = item.mode === 'concept-model';
    const unit = schema === 'ready-model' ? 'decision' : schema==='interleaving-model'?'operation':model ? 'slot' : 'tick';
    const unitUpper = schema === 'ready-model' ? 'Decision' : schema==='interleaving-model'?'Operation':model ? 'Slot' : 'Tick';
    const allLanes = timelinePoints(rows, item, trace);
    const lanes = allLanes.slice(0, 24);
    if (!lanes.length) return;
    const horizon = captureHorizon(rows, data, skipped, ['queue','synchronization','memory-queue','memory-heap'].includes(schema));
    const maximum = Math.max(1, horizon ?? 0, ...lanes.flatMap(lane => lane.points.map(point => point.time)));
    const width = 880, start = 255, end = 850, height = 42 + lanes.length * 48;
    const x = time => start + (end - start) * time / maximum;
    const section = el('section', '', 'observation-section');
    section.id = 'event-timeline';
    section.append(el('h3', schema === 'ready-model' ? 'Recorded decisions' : schema==='interleaving-model'?'Model operation timeline':['comparison','wrap-model','queue','synchronization','single-owner','priority-inversion','notifications','event-group','isr-deferred','software-timers','liveness-locks','liveness-retry','snapshot-overload','observed-response'].includes(schema) ? 'Activity timeline' : 'Task timeline'));
    section.dataset.timeUnit = unit + 's';
    section.append(el('p', model
      ? (['ready-model','interleaving-model'].includes(schema) ? 'Markers show original C model records at explicit '+unit+' indices, not elapsed time. No kernel hook or FreeRTOS task state is represented. Record order is in Recorded events.' : 'Markers show original C model records at explicit logical slots; no kernel hook or FreeRTOS task state is represented. Same-slot order is in Recorded events.')
      : 'Markers show observed checkpoints and actual kernel hooks at emulated ticks, not continuous running or blocked durations. Kernel lane names use application task-handle mappings; lifetime numbers follow actual create/delete records. Unmapped tasks remain unnamed. Same-tick order is in Recorded events.',
      'hint'));
    const legends = {
      deadlines: 'R release · S start · C completion · D due tick from release data (not an observed event) · U status update · K kernel switch-in',
      periodic: 'R sensor reading · U status update · K kernel switch-in',
      comparison: model
        ? 'S conversion start · C conversion completion · P button pending · O button observed · F model poll/dispatch · T model state transition'
        : 'S start · C completion · P synthetic button pending · O button observed · U status checkpoint · K kernel switch-in',
      accumulators: 'V accumulator checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      lifecycle: 'Q sampled state · A application action request · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      scheduling: 'Q sampled state · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      timing: 'P planned release · D due (planned, not observed events) · S observed start · C observed completion · V conversion · L delay call · E delay return · W worker checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      'wrap-model': 'V observed model counter sample and calculated tests',
      contexts: 'O outer local · B nested before delay · A nested after delay · R outer result · K kernel switch-in · + kernel create · − kernel delete',
      'kernel-selection': 'Q sampled state · W before-delay / resume checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      'ready-model': 'M model ready membership snapshot · S model selection · N model cursor after selection',
      queue: 'C API call · R API return · Q occupancy sample (or state sample on state lanes) · B queue capacity · K kernel switch-in · + kernel create · − kernel delete',
      'interleaving-model':'V recorded shared value after logical operation; local values are in the table',
      'shared-update':'W observed outside-region tick checkpoint · K kernel switch-in · + kernel create · − kernel delete; untimed read/store records are in the table',
      'context-protection':'W observed outside-region tick checkpoint · K kernel switch-in · + kernel create · − kernel delete; untimed hook-count snapshots are in the table',
      'single-owner':'C send call · R send return · V receive · T owner total · Q sampled count · K kernel switch-in · + kernel create · − kernel delete',
      synchronization:'C API call · R API return · Q count or task-state sample · B capacity · K kernel switch-in · + kernel create · − kernel delete',
      'priority-inversion':'W worker checkpoint · P base/effective priority sample · Q task-state sample · R planned release · D planned due · C completion · K kernel switch-in · + kernel create · − kernel delete',
      notifications:'C API call · R API return · V successful notification value · Q task-state sample · K kernel switch-in · + kernel create · − kernel delete',
      'event-group':'C API call · R API return · Q current bits or task-state sample · K kernel switch-in · + kernel create · − kernel delete',
      'isr-deferred':'I synthetic input checkpoints · O ISR-safe offer · F actual woken flag · C task wait call · R API return · W work checkpoint · Q state or count sample · K kernel switch-in · + kernel create · − kernel delete',
      'software-timers':'C command call · R API return · P nominal first target (not observed expiry) · V actual callback · Q active-state sample · W work checkpoint · K kernel switch-in · + kernel create · − kernel delete',
      'liveness-locks':'C resource API call · R API return · W job result · Q availability or task-state sample · K kernel switch-in · + kernel create · − kernel delete',
      'liveness-retry':'C first/last aggregate call or Give call · R last aggregate return or Give return · W start/exit checkpoint · Q count or task-state sample · K kernel switch-in · + kernel create · − kernel delete',
      'snapshot-overload':'C API call · R API return · W display update · Q sampled count · K kernel switch-in · + kernel create · − kernel delete',
      'observed-response':'C API call / completion · R API return · P planned release · D planned due (not observed) · S actual release / work start · E work end · Q sampled state · K kernel switch-in · + kernel create · − kernel delete'
    };
    section.append(el('p', legends[schema], 'timeline-legend'));
    const wrap = el('div', '', 'timeline-scroll');
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Scrollable activity timeline');
    const graphic = svg('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img',
      'aria-label': (model ? 'Concept-model timeline' : 'Task timeline') + ' from recorded events. Equivalent event values and order are in Recorded events below.',
      class: 'timeline-graphic'});
    graphic.append(svg('title', {}, 'Recorded activity by ' + unit));
    const ticks = new Set([0, maximum]);
    const step = Math.max(1, Math.ceil(maximum / 8));
    for (let i = step; i < maximum; i += step) ticks.add(i);
    for (const t of [...ticks].sort((a,b) => a-b)) {
      graphic.append(svg('line', {x1:x(t), x2:x(t), y1:22, y2:height-10, class:'timeline-grid'}));
      graphic.append(svg('text', {x:x(t), y:16, 'text-anchor':'middle', class:'timeline-axis'}, t));
    }
    if (horizon !== null) {
      graphic.append(svg('line', {x1:x(horizon),x2:x(horizon),y1:22,y2:height-10,class:'timeline-horizon'}));
    }
    let omitted = 0;
    const plottedGroups = [];
    let selectedMarker;
    const selector = el('select');
    selector.id = 'timeline-marker-select';
    const prompt = el('option', 'Choose ' + (unit === 'operation' ? 'an ' : 'a ') + unit + ' and lane');
    prompt.value = '';
    selector.append(prompt);
    const selectedRecords = el('p', 'Select a marker to inspect its recorded fields.', 'hint selected-records');
    selectedRecords.id = 'timeline-selected-records';
    selectedRecords.setAttribute('role', 'status');
    function selectMarker(index) {
      selectedMarker?.classList.remove('selected');
      if (index === '') {
        selectedMarker = undefined;
        selectedRecords.textContent = 'Select a marker to inspect its recorded fields.';
        return;
      }
      const chosen = plottedGroups[Number(index)];
      if (!chosen) return;
      selector.value = String(index);
      selectedMarker = chosen.marker;
      selectedMarker.classList.add('selected');
      selectedRecords.textContent = chosen.lane + ' · ' + unitUpper + ' ' + chosen.time + ': ' +
        chosen.group.map(point => (point.derived ? (point.mark === 'P' ? 'Planned release from record ' : 'Due from record ') : 'Record ') + point.sequence + ' — ' + point.label).join('; ');
    }
    selector.addEventListener('change', () => selectMarker(selector.value));
    for (const [index, lane] of lanes.entries()) {
      const y = 48 + index * 48;
      graphic.append(svg('text', {x:6,y:y+3,class:'timeline-label'}, lane.label));
      graphic.append(svg('line',{x1:start,x2:end,y1:y,y2:y,class:'timeline-lane'}));
      const groups = new Map();
      for (const point of lane.points) {
        if (!groups.has(point.time)) groups.set(point.time, []);
        groups.get(point.time).push(point);
      }
      let plotted = 0;
      for (const [time, group] of groups) {
        if (++plotted > 240) { omitted++; continue; }
        const text = group.length > 3 ? '×' + group.length : group.map(point => point.mark).join('/');
        const markWidth = Math.max(16, text.length * 7 + 6);
        const g = svg('g',{class:'timeline-marker' + (group.every(point => point.derived) ? ' derived' : ''),
          [schema === 'ready-model' ? 'data-decision' : schema==='interleaving-model'?'data-operation':model ? 'data-slot' : 'data-tick']:time});
        g.append(svg('title', {}, group.map(point => (point.derived ? (point.mark === 'P' ? 'Planned release from record ' : 'Due from record ') : 'Record ') + point.sequence + ': ' + point.label).join('\n')));
        g.append(svg('rect',{x:x(time)-markWidth/2,y:y-11,width:markWidth,height:22,rx:4}));
        g.append(svg('text',{x:x(time),y:y+4,'text-anchor':'middle'},text));
        const option = el('option', lane.label + ' · ' + unitUpper + ' ' + time + ' · ' + text);
        const choice = String(plottedGroups.length);
        option.value = choice;
        selector.append(option);
        plottedGroups.push({lane: lane.label, time, group, marker: g});
        g.addEventListener('click', () => selectMarker(choice));
        graphic.append(g);
      }
    }
    wrap.append(graphic);
    section.append(el('p', 'Scroll the timeline horizontally if needed, or use the marker selector below.', 'hint'), wrap);
    const selection = el('div', '', 'field timeline-selection');
    const selectLabel = el('label', 'Select a timeline marker');
    selectLabel.htmlFor = selector.id;
    selection.append(selectLabel, selector, selectedRecords);
    section.append(selection);
    if (horizon !== null) section.append(el('p', 'Completion marker: ' + unit + ' ' + horizon + '.', 'hint'));
    if (omitted || allLanes.length > lanes.length) section.append(el('p', 'Timeline display limited; ' + omitted + ' ' + unit + ' groups and ' + (allLanes.length - lanes.length) + ' lanes are omitted. Recorded events includes every returned record.', 'hint'));
    container.append(section);
  }

  globalThis.CourseObservations = Object.freeze({
    traceContext, formatEvent, captureHorizon, observations, deadlineJobs, comparisonObservations,
    renderPeriodic, renderDeadlines, renderComparison, renderAccumulators, renderLifecycle, renderScheduling, timingObservations, renderTiming, renderWrap, renderContexts, renderReadyModel, renderKernelSelection, queueObservations, renderQueue, renderInterleaving, renderSharedUpdate, renderProtection, renderSingleOwner, synchronizationObservations, renderSynchronization, priorityInversionObservations, renderPriorityInversion, notificationObservations, renderNotificationEvents, isrDeferredObservations, renderISRDeferred, softwareTimerObservations, renderSoftwareTimers, lockCycleObservations, renderLockCycle, retryObservations, renderRetry, snapshotOverloadObservations, renderSnapshotOverload, memoryQueueObservations, renderMemoryQueue, memoryHeapObservations, renderMemoryHeap, fragmentationObservations, renderFragmentation, memoryStackObservations, renderMemoryStack, observedResponseObservations, renderObservedResponse, responseCalculatorObservations, renderResponseCalculator, jitterCalculatorObservations, renderJitterCalculator, renderTimeline
  });
})();
