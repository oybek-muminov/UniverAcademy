import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {publishMatchingInTransaction} from '../../runtime/teacher-staging-content.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const version=id(1),demo=id(2),teacher=id(3),graphId=id(4);
const actor={personId:teacher,role:'teacher',approvedSubjectIds:['physics']};
const input={format:'mixed-v1',testId:version,expectedRevision:7};
const text=markdown=>({type:'text',markdown});
const choices=[...'ABCDEF'].map((label,i)=>({id:id(11+i),label,blocks:[text(label)]}));
const group={type:'matching',version:1,id:id(9),prompt_blocks:[text('Shared'),{type:'image',asset_id:graphId,alt:'Graph'}],choices,
 items:[1,2,3].map(n=>({id:id(20+n),position:n,prompt_blocks:[text(String(n))],correct_choice_id:choices[0].id}))};
const row={id:group.id,position:'1',record:{id:group.id,position:1,type:'matching',version:1,group}};

function fixture(){
 const calls=[], flags={};
 let state={version:{id:version,revision:'7',status:'draft',title:'Test',subject_id:'physics',published_snapshot:null,
   wire:{id:version,demo_id:demo,revision:7,status:'draft',version_no:1,duration_seconds:100,instructions_blocks:[text("Read carefully")],
     grading_config:{individual_enabled:false}}},receipt:null,audit:null};
 async function run(body,key){
   const working=structuredClone(state);
   const tx={now:1000,personIds:[teacher],client:{database:'publication-fixture',async query({text,values}){
     const q=text.replace(/\s+/g,' ');
     const ret=(...rows)=>({rows});
     if(q.includes('transaction_isolation'))return ret({role:'ua_cabinet_stage',isolation:'read committed'});
     if(q.includes('to_regclass'))return ret({ready:true});
     if(q.includes('FOR UPDATE OF v')){
       calls.push('lock-version');assert.deepEqual(values,[version,teacher,['physics']]);
       return flags.foreign?ret():ret(working.version);
     }
     if(q.includes('pg_advisory_xact_lock')){calls.push('lock-receipt');return ret();}
     if(q.startsWith('SELECT payload,response')){calls.push('prior');return working.receipt?.key===values[1]?ret(working.receipt):ret();}
     if(q.includes('FROM ua_private.draft_questions')){calls.push('questions');return ret(row);}
     if(q.includes('FROM ua_cabinet.media')){calls.push('media');assert.deepEqual(values,[teacher,[graphId]]);return flags.lostGraph?ret():ret({id:graphId});}
     if(q.startsWith('UPDATE ua_private.test_versions')){
       calls.push('publish');
       assert.deepEqual(values.slice(0,2),[version,8]); assert.equal(values[4],7);
       if(flags.cas)return ret();
       Object.assign(working.version,{status:'published',revision:'8',wire:values[2],published_snapshot:values[3]});
       return ret({id:version});
     }
     if(q.startsWith('INSERT INTO ua_private.staff_audit')){
       calls.push('audit');assert.deepEqual(values.slice(1),[teacher,'publishMatching',version,8,1000]);
       working.audit=values[0];return flags.audit?ret():ret({command_key:values[0]});
     }
     if(q.startsWith('INSERT INTO ua_private.staff_receipts')){
       calls.push('receipt');assert.equal(values[1],working.audit);
       working.receipt={key:values[1],payload:values[2],response:values[3]};
       return flags.receipt?ret():ret({key:values[1]});
     }
     assert.fail('Unexpected statement '+q);
   }}};
   const response=await publishMatchingInTransaction(tx,actor,body,key);
   state=working;
   return response;
 }
 return {calls,run,flags,state:()=>state};
}

test('isolated typed publication pins private graph exam once and returns a safe replay',async()=>{
 const f=fixture(),key=randomUUID();
 const response=await f.run(input,key);
 assert.deepEqual(response,{format:'mixed-v1',id:version,revision:8,status:'published',questionCount:3});
 assert.deepEqual(f.calls,['lock-version','lock-receipt','prior','questions','media','publish','audit','receipt']);
 assert.deepEqual(f.state().version.published_snapshot.learner_asset_ids,[graphId]);
 assert.equal(f.state().version.published_snapshot.content.rows[0].record.group.items[0].correct_choice_id,choices[0].id);
 assert.doesNotMatch(JSON.stringify(response),/asset|question[s"]|correct/);
 f.calls.length=0;
 assert.deepEqual(await f.run(input,key),response);
 assert.deepEqual(f.calls,['lock-version','lock-receipt','prior']);
 await assert.rejects(f.run({...input,expectedRevision:6},key),{code:'IDEMPOTENCY_CONFLICT'});
 await assert.rejects(f.run(input,randomUUID()),{code:'VERSION_FROZEN'});
 f.flags.foreign=true;
 await assert.rejects(f.run(input,key),{code:'NOT_FOUND'});
});

test('unavailable graph or failing writes return no commit in the scripted transaction',async()=>{
 for(const [flag,code] of [['lostGraph','NOT_FOUND'],['cas','RESOURCE_REVISION_CONFLICT'],
    ['audit','SERVICE_UNAVAILABLE'],['receipt','SERVICE_UNAVAILABLE']]){
  const f=fixture();f.flags[flag]=true;
  await assert.rejects(f.run(input,randomUUID()),{code});
  assert.equal(f.state().version.status,'draft');
  assert.equal(f.state().version.published_snapshot,null);
  assert.equal(f.state().receipt,null);
  assert.equal(f.state().audit,null);
 }
});