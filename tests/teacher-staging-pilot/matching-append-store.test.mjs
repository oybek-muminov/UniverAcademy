import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createMixedDraftPostgresPort} from '../../runtime/teacher-mixed-draft-postgres.mjs';
import {runMixedDraftAppend,runMixedDraftTransport} from '../../runtime/teacher-staging-content.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const txt=markdown=>({type:'text',markdown});
const teacher=id(301),version=id(302),demo=id(303),subjectId='physics';
const actor={personId:teacher,approvedSubjectIds:[subjectId]};
const body={format:'mixed-v1',testId:version,expectedRevision:4,group:{
  type:'matching',version:1,id:id(501),prompt_blocks:[txt('Umumiy shart')],
  choices:[...'ABCDEF'].map((label,i)=>({id:id(510+i),label,blocks:[txt(label)]})),
  items:[0,1,2].map(i=>({id:id(520+i),position:i+1,prompt_blocks:[txt(String(i+1))],correct_choice_id:id(510)}))}};
const old=Array.from({length:32},(_,i)=>{
  const position=i+1,q=id(position),options=[0,1,2,3].map(j=>({id:id(800+position*4+j),blocks:[txt(String(j))]}));
  const prompt_blocks=i===6?[{type:'image',asset_id:id(401),alt:'Old image'},txt('Savol')]:[txt('Savol')];
  return {id:q,position:String(position),record:{id:q,position,options,prompt_blocks,correct_option_id:options[0].id,explanation_blocks:[]}};
});
function harness(){
  const commands=[], receipts=new Map(), audit=[];
  const wire={id:version,demo_id:demo,revision:4,version_no:1,status:'draft',duration_seconds:120,
    instructions_blocks:[txt('Instructions')],grading_config:{individual_enabled:false}};
  const rows=structuredClone(old), flags={}, owned=new Set([id(401),id(402)]);
  const tx={personIds:[teacher],now:1000,client:{async query({text,values}){
    const q=text.replace(/\s+/g,' ').trim();
    const reply=(...rows)=>({rows});
    if(q.includes('to_regclass'))return reply({ready:true});
    if(q.includes('FROM ua_private.test_versions v JOIN ua_cabinet.test_owners')){
      commands.push('lock');
      assert.equal(values[0],version);assert.equal(values[1],teacher);
      if(flags.foreign)return reply();
      return reply({id:version,revision:String(wire.revision),wire,subject_id:subjectId,title:'Sinov',
        status:flags.published?'published':'draft',published:!!flags.published});
    }
    if(q.startsWith('SELECT id::text FROM ua_cabinet.media')){
      assert.equal(values[0],teacher);assert.equal(q,'SELECT id::text FROM ua_cabinet.media WHERE teacher_id=$1 AND id=ANY($2::uuid[])');
      commands.push('verify-assets');return reply(...values[1].filter(asset=>owned.has(asset)).map(id=>({id})));
    }
    if(q.includes('transaction_isolation'))return reply({role:'ua_cabinet_stage',isolation:'read committed'});
    if(q.includes('pg_advisory_xact_lock')){commands.push('key-lock');return reply();}
    if(q.startsWith('SELECT payload,response')){commands.push('receipt-read');return receipts.has(values[1])?reply(receipts.get(values[1])):reply();}
    if(q.startsWith('SELECT id::text,position')){commands.push('read-rows');return reply(...structuredClone(rows));}
    if(q.startsWith('INSERT INTO ua_private.draft_questions')){
      commands.push('insert-row');const [target,newId,position,record]=values;
      assert.equal(target,version);
      rows.push({id:newId,position:String(position),record});
      return reply({id:newId});
    }
    if(q.startsWith('UPDATE ua_private.test_versions')){
      commands.push('revision');assert.equal(values[3],wire.revision);assert.equal(values[1],wire.revision+1);
      assert.deepEqual(values[2],{...wire,revision:values[1]});wire.revision=values[1];return reply({id:version});
    }
    if(q.startsWith('INSERT INTO ua_private.staff_audit')){
      commands.push('audit');assert.deepEqual(values.slice(1),[teacher,'appendMatching',version,5,1000]);
      audit.push(values[0]);return reply({command_key:values[0]});
    }
    if(q.startsWith('INSERT INTO ua_private.staff_receipts')){
      commands.push('receipt-write');assert.equal(values[0],teacher);assert.equal(values[1],audit.at(-1));
      receipts.set(values[1],{payload:values[2],response:values[3]});return reply({key:values[1]});
    }
    assert.fail('Unexpected query shape: '+q);
  }}};
  const port=createMixedDraftPostgresPort();
  return {commands,rows,wire,flags,audit,receipts,owned,run:(data,key)=>runMixedDraftAppend(tx,actor,data,key,port),
    read:()=>runMixedDraftTransport(tx,actor,'readDraft',{format:'mixed-v1',testId:version},randomUUID(),port),
    update:data=>runMixedDraftTransport(tx,actor,'updateDraft',data,randomUUID(),port)};
}

test('append binds owner and version, inserts exactly one row including old-image drafts, and replays exact result',async()=>{
  const h=harness(), key=randomUUID();
  const expected={format:'mixed-v1',id:version,revision:5,firstNumber:33,lastNumber:35};
  assert.deepEqual(await h.run(body,key),expected);
  assert.deepEqual(h.commands,['lock','lock','key-lock','receipt-read','read-rows','insert-row','revision','audit','receipt-write']);
  assert.deepEqual(h.rows.slice(0,32),old);
  assert.equal(h.rows[32].record.group.id,body.group.id);
  assert.equal(h.audit.length,1);
  const before=h.commands.length;
  assert.deepEqual(await h.run(body,key),expected);
  assert.deepEqual(h.commands.slice(before),['lock','lock','key-lock','receipt-read']);
  await assert.rejects(h.run({...body,group:{...body.group,prompt_blocks:[txt('Changed')]}},key),{code:'IDEMPOTENCY_CONFLICT'});
  await assert.rejects(h.run(body,randomUUID()),{code:'RESOURCE_REVISION_CONFLICT'});
  assert.equal(h.rows.length,33);assert.equal(h.receipts.size,1);
});

test('current scoped editability and format are checked before any write or receipt replay',async()=>{
  for(const [flag,code] of [['foreign','NOT_FOUND'],['published','VERSION_FROZEN']]){
    const h=harness();h.flags[flag]=true;
    await assert.rejects(h.run(body,randomUUID()),{code});
    assert.deepEqual(h.commands,['lock']);assert.deepEqual(h.rows,old);
  }
  const h=harness();
  h.wire.grading_config={individual_enabled:true};
  await assert.rejects(h.run(body,randomUUID()),{code:'VALIDATION_ERROR'});
  assert.deepEqual(h.commands,['lock']);assert.deepEqual(h.rows,old);
  h.commands.length=0;
  await assert.rejects(h.run({...body,group:{...body.group,prompt_blocks:[{type:'image',asset_id:id(401),alt:'URL is not supported',url:'https://example.invalid'}]}},randomUUID()),{code:'VALIDATION_ERROR'});
  assert.deepEqual(h.commands,[]);
});

test('same-exam graph append checks private ownership before receipts and reads references back without fetching bytes',async()=>{
  const h=harness(),key=randomUUID();
  const graph={type:'image',asset_id:id(402),alt:'F va x grafigi',caption:'Grafik'};
  const input=structuredClone(body);
  input.group.prompt_blocks.push(graph);
  input.group.choices[2].blocks.push(graph);
  input.group.items[0].prompt_blocks.push(graph);
  assert.equal((await h.run(input,key)).firstNumber,33);
  assert.equal(h.commands.indexOf('verify-assets'),1);
  assert(h.commands.indexOf('verify-assets')<h.commands.indexOf('receipt-read'));
  assert.deepEqual(h.rows.slice(0,32),old);
  const read=await h.read();
  assert.deepEqual(read.draft.rows.at(-1).record.group,input.group);
  assert.doesNotMatch(JSON.stringify(read), /https?:|base64|data:image/);
  const mediaFree=structuredClone(read.draft);
  for(const row of mediaFree.rows){
    if(row.record.type==='matching')row.record.group=structuredClone(body.group);
    else row.record.prompt_blocks=row.record.prompt_blocks.filter(b=>b.type!=='image');
  }
  await assert.rejects(h.update({format:'mixed-v1',testId:version,expectedRevision:5,draft:read.draft}),{code:'VALIDATION_ERROR'});
  await assert.rejects(h.update({format:'mixed-v1',testId:version,expectedRevision:5,draft:mediaFree}),{code:'SERVICE_UNAVAILABLE'});
  h.owned.delete(id(402));
  const before=h.commands.length;
  await assert.rejects(h.run(input,key),{code:'NOT_FOUND'});
  assert.deepEqual(h.commands.slice(before),['lock','verify-assets']);
  await assert.rejects(h.read(),{code:'SERVICE_UNAVAILABLE'});
  assert.equal(h.rows.length,33);
  assert.equal(h.receipts.size,1);
});
