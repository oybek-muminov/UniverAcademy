import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ApiFault,fail} from '../../supabase/functions/univeracademy-api/fault.ts';
import {logCabinetFault,normalizeCabinetStage} from '../../runtime/cabinet-stage-log.mjs';
import {createWorkerCabinetHandler} from '../../runtime/cloudflare-cabinet.mjs';
import {createMixedDraftPostgresPort} from '../../runtime/teacher-mixed-draft-postgres.mjs';
import {runMixedDraftTransport} from '../../runtime/teacher-staging-content.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const txt=markdown=>({type:'text',markdown});
const image=n=>({type:'image',asset_id:id(n),alt:'Rasm'});
const teacher=id(301),version=id(302),demo=id(303),subject='physics';
const actor={personId:teacher,approvedSubjectIds:[subject]};

function harness(){
  const commands=[],flags={badMode:false,badWire:false};
  const wire={id:version,demo_id:demo,revision:4,version_no:1,status:'draft',duration_seconds:120,
    instructions_blocks:[txt('Ko‘rsatma')],grading_config:{individual_enabled:false}};
  const options=[0,1,2,3].map(j=>({id:id(10+j),blocks:[txt(String(j))]}));
  const rows=[
    {id:id(1),position:'1',record:{id:id(1),position:1,prompt_blocks:[image(401)],options,
      correct_option_id:id(10),explanation_blocks:[]}},
  ];
  const group={type:'matching',version:1,id:id(501),prompt_blocks:[txt('Umumiy shart')],
    choices:[...'ABCDEF'].map((label,i)=>({id:id(510+i),label,blocks:[txt(label)]})),
    items:[0,1,2].map(i=>({id:id(520+i),position:i+1,prompt_blocks:[txt(String(i+1))],correct_choice_id:id(510)}))};
  rows.push({id:group.id,position:'2',record:{id:group.id,position:2,type:'matching',version:1,group}});
  const owned=new Set([id(401)]);
  const tx={personIds:[teacher],now:1000,client:{async query({text,values}){
    const q=text.replace(/\s+/g,' ').trim(),reply=(...found)=>({rows:found});
    if(q.includes('to_regclass'))return reply({ready:true});
    if(q.includes('FROM ua_private.test_versions v JOIN ua_cabinet.test_owners')){
      commands.push('lock');
      return reply({id:version,revision:String(wire.revision),
        wire:flags.badWire?{...wire,revision:wire.revision+1}:wire,
        subject_id:subject,title:'Sinov',status:'draft',published:false});
    }
    if(q.includes('current_user::text AS role'))return reply(flags.badMode
      ?{role:'postgres',isolation:'read committed'}:{role:'ua_cabinet_stage',isolation:'read committed'});
    if(q.startsWith('SELECT id::text,position::text,record')){commands.push('read-rows');return reply(...structuredClone(rows));}
    if(q.startsWith('SELECT id::text FROM ua_cabinet.media')){
      commands.push('verify-assets');return reply(...values[1].filter(a=>owned.has(a)).map(a=>({id:a})));
    }
    throw Error('Unexpected query: '+q);
  }}};
  return {tx,rows,owned,flags,commands,port:createMixedDraftPostgresPort()};
}
const read=(h,port)=>runMixedDraftTransport(h.tx,actor,'readDraft',{format:'mixed-v1',testId:version},randomUUID(),port??h.port);
const stageIs=stage=>error=>error instanceof ApiFault&&error.code==='SERVICE_UNAVAILABLE'&&error.stage===stage&&error.context?.testId===version;

test('stage metadata is allowlisted and carries only opaque identifiers',()=>{
  assert.equal(normalizeCabinetStage('image_access'),'image_access');
  assert.equal(normalizeCabinetStage('DROP TABLE'),'server_config');
  try{fail('SERVICE_UNAVAILABLE',503,'image_access',{testId:version,revision:4});}
  catch(error){
    assert.ok(error instanceof ApiFault);
    assert.equal(error.stage,'image_access');
    assert.equal(error.context.testId,version);
  }
});

test('fault journal excludes prompts, answers, media and secrets',()=>{
  const lines=[],sink={warn:line=>lines.push(line)};
  const record=logCabinetFault({requestId:randomUUID(),route:'/api/v1/teacher/pilot/commands/readDraft',
    action:'readDraft',stage:'image_access',code:'SERVICE_UNAVAILABLE',status:503,durationMs:1460,
    context:{testId:version,revision:4,prompt:'MAXFIY_SAVOL',correct_option_id:id(10),secret:'secret-key'},
    input:{answer:'MAXFIY_JAVOB',image:'data:image/png;base64,QUJD'}},sink);
  assert.equal(record.stage,'image_access');
  assert.equal(record.test_id,version);
  assert.equal(record.revision,4);
  assert.equal(lines.length,1);
  assert.doesNotMatch(lines[0],/MAXFIY|secret|base64|correct_option|answer/);
  assert.deepEqual(Object.keys(JSON.parse(lines[0])).sort(),
    ['action','code','duration_ms','event','request_id','revision','route','stage','status','test_id'].sort());
});

test('readDraft 503 identifies its failing stage without mutating rows',async()=>{
  {
    const h=harness();h.owned.clear();
    await assert.rejects(read(h),stageIs('image_access'));
    assert.equal(h.rows.length,2);
    assert.deepEqual(h.commands,['lock','lock','read-rows','verify-assets']);
  }
  {
    const h=harness();
    h.rows.find(row=>row.record.type==='matching').record.group.items[2].correct_choice_id=id(599);
    await assert.rejects(read(h),stageIs('question_format'));
    assert.equal(h.rows.length,2);
    assert.ok(!h.commands.includes('verify-assets'));
  }
  {
    const h=harness();h.flags.badWire=true;
    await assert.rejects(read(h),stageIs('draft_read'));
    assert.deepEqual(h.commands,['lock']);
  }
  {
    const h=harness();h.flags.badMode=true;
    await assert.rejects(read(h),stageIs('db_connect'));
    assert.deepEqual(h.commands,['lock']);
  }
  {
    const h=harness();
    const wrapped=async context=>({...await h.port(context),revision:99});
    await assert.rejects(read(h,wrapped),stageIs('response_validation'));
    assert.ok(!h.commands.includes('verify-assets'));
  }
});

test('worker adapter logs config faults with a correlated request id',async()=>{
  const lines=[],log={warn:line=>lines.push(line)};
  const teacherOrigin='https://teacher.example.com';
  const env={UA_CABINET_STAGING_ENABLED:'true',UA_CABINET_RUNTIME:'worker',
    UA_CABINET_TEACHER_ORIGIN:teacherOrigin,UA_CABINET_STUDENT_ORIGIN:'https://mini.example.com',
    UA_API_ORIGIN:'https://api.example.com',UA_CLERK_SECRET_KEY:'unit-test-only',
    UA_CLERK_PROVIDER_SETTINGS:JSON.stringify({authorizedParties:['https://mini.example.com'],timeoutMs:100})};
  const handler=createWorkerCabinetHandler({createApi:()=>({fetch:async()=>Response.json({})}),
    makeClerk:()=>({verifier:{},liveness:async()=>{},close(){}}),loadClient:async()=>class {},log});
  const response=await handler.fetch(new Request(teacherOrigin+'/api/v1/teacher/pilot/dashboard'),env);
  assert.equal(response.status,503);
  assert.match(response.headers.get('x-ua-request-id'),/^[0-9a-f-]{36}$/i);
  assert.equal(lines.length,1);
  assert.equal(JSON.parse(lines[0]).stage,'server_config');
  assert.doesNotMatch(lines[0],/unit-test-only|hyperdrive|postgresql/i);
});
