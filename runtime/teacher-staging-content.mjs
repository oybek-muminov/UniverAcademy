import {matchingAttemptSchemaReady} from './teacher-matching-schema.mjs';
import {assignmentSchedule,cabinetTimezone} from './teacher-assignment-schedule.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {prepareMixedExamPublication,readMixedExamPublication} from '../packages/test-content/mixed-published-test.mjs';
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {encodePublished,decodePublished} from '../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
import {publishDraft} from '../supabase/functions/univeracademy-api/staff-content.ts';
import {createTeacherPilotAssignment} from '../supabase/functions/univeracademy-api/pilot-provisioning.ts';
import {blocksWire} from '../supabase/functions/univeracademy-api/student-wire.ts';
import {cleanText,importDraft,replaceDraft,verifyTeacherImage} from './teacher-pilot-import.mjs';
import {validateMixedDraftRows,projectMixedDraftPreview} from '../packages/test-content/mixed-draft-preview.mjs';
import {planMatchingAppend} from '../packages/test-content/matching-append.mjs';
import {normalizeMatchingQuestion} from '../packages/test-content/matching-question.mjs';
import {validatePilotFormulas} from '../packages/test-content/validate-formula.mjs';
import {validate} from './teacher-staging-contract.mjs';
import {installed as groupTeachersInstalled,roleIn as groupRoleIn} from './group-teachers.mjs';

export const uuid=id=>typeof id==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
export const needId=id=>{if(!uuid(id))fail('NOT_FOUND',404);return id;};
export const groupView=row=>{
  const view={id:row.id,name:row.name,status:row.status,subjectId:row.subject_id??null};
  if(row.teachersForView){
    view.teachers=row.teachersForView.map(({teacherId,subjectId,name,active,supervisor})=>
      ({teacherId,subjectId,name:name??null,active:active===true,supervisor:supervisor===true}));
    view.mySubjectId=row.actorSubjectId??null;
    view.iAmSupervisor=row.actorIsSupervisor===true;
    view.subjectId=row.actorSubjectId??(view.teachers.length===1?view.teachers[0].subjectId:null);
  }
  return view;
};
export const query=async(tx,sql,args=[])=> (await tx.client.query({text:sql,values:args})).rows;
export const need=rows=>{if(!rows.length) fail('NOT_FOUND',404);return rows[0];};
function context(){return {versions:{},demos:{},receipts:{},audit:[],pilot:{media:{}}};}
function summary(t,title){return {id:t.wire.id,revision:t.wire.revision,title,status:t.wire.status,duration_seconds:t.wire.duration_seconds,questionCount:t.questionIds.length,subjectId:t.subjectId};}
function imageIds(questions,instructions=[]) {
  const ids=new Set();
  const visit=bs=>{if(Array.isArray(bs))for(const b of bs)if(b?.type==='image' && uuid(b.asset_id)) ids.add(b.asset_id);};
  visit(instructions);
  if(Array.isArray(questions))for(const q of questions){
    visit(q?.prompt_blocks);visit(q?.explanation_blocks);
    if(Array.isArray(q?.options))for(const o of q.options)visit(o?.blocks);
  }
  return [...ids];
}
async function ownImages(tx,state,teacherId,ids){
  if(!ids.length)return;
  for(const asset of await query(tx,'SELECT id FROM ua_cabinet.media WHERE teacher_id=$1 AND id=ANY($2::uuid[])',[teacherId,ids]))
    state.pilot.media[asset.id]={teacherPersonId:teacherId};
}
export async function createDraft(tx,actor,file,subjectId){
  const s=context();
  await ownImages(tx,s,actor.personId,imageIds(file.questions,file.instructions_blocks));
  const t=importDraft(s,actor,file,tx.now,subjectId),w=t.wire,title=s.demos[w.demo_id].title;
  await query(tx,'INSERT INTO ua_private.demos(id,subject_id,title) VALUES($1,$2,$3)',[w.demo_id,subjectId,title]);
  await query(tx,'INSERT INTO ua_private.test_versions(id,demo_id,revision,status,wire,published_snapshot) VALUES($1,$2,$3,$4,$5,NULL)',[w.id,w.demo_id,w.revision,w.status,w]);
  await query(tx,'INSERT INTO ua_cabinet.test_owners(version_id,teacher_id) VALUES($1,$2)',[w.id,actor.personId]);
  await insertQuestions(tx,w.id,t.questions);
  return summary(t,title);
}
async function insertQuestions(tx,id,questions){
  await query(tx,`INSERT INTO ua_private.draft_questions(version_id,id,position,record)
    SELECT $1,(v->>'id')::uuid,(v->>'position')::bigint,v FROM jsonb_array_elements($2::jsonb) v`,
    [id,JSON.stringify(Object.values(questions))]);
}
function rejectTypedDraftRows(questions){
  // The ordinary editor cannot preserve the structure of typed question records.
  if(questions.some(q=>q!==null&&typeof q==='object'&&(Object.hasOwn(q,'type')||Object.hasOwn(q,'version'))))fail('VALIDATION_ERROR',422);
}
export async function saveDraft(tx,actor,loaded,input){
  const {s,t,title,qs}=loaded,{testId,expectedRevision,draft}=input;
  rejectTypedDraftRows(qs);
  await ownImages(tx,s,actor.personId,imageIds(draft?.questions,draft?.instructions_blocks));
  replaceDraft(s,actor,t,draft,expectedRevision,tx.now);
  const w=t.wire,newTitle=s.demos[w.demo_id].title;
  if(newTitle!==title){
    // A demo title belongs to all its versions. Never rename a published or independently owned sibling.
    // Block concurrent sibling inserts (their foreign key needs a key-share lock).
    const demo=await query(tx,'SELECT id FROM ua_private.demos WHERE id=$1 FOR UPDATE',[w.demo_id]);
    if(!demo.length)fail('DEMO_TITLE_SHARED',409);
    const renamed=await query(tx,`UPDATE ua_private.demos d SET title=$2 WHERE d.id=$1 AND NOT EXISTS(
      SELECT 1 FROM ua_private.test_versions v WHERE v.demo_id=d.id AND v.id<>$3) RETURNING id`,[w.demo_id,newTitle,testId]);
    if(!renamed.length)fail('DEMO_TITLE_SHARED',409);
  }
  const removed=await query(tx,'DELETE FROM ua_private.draft_questions WHERE version_id=$1 RETURNING id',[testId]);
  if(removed.length!==qs.length)fail('RESOURCE_REVISION_CONFLICT',409);
  await insertQuestions(tx,testId,t.questions);
  need(await query(tx,"UPDATE ua_private.test_versions SET revision=$2,wire=$3 WHERE id=$1 AND revision=$4 AND status='draft' RETURNING id",
    [testId,w.revision,w,expectedRevision]));
  return summary(t,newTitle);
}
// Archived tests are hidden from every teacher action. A database installed before the archive existed has no
// archive table yet, so the filter is only added once the table is there. The answer is remembered per database:
// "yes" for good, "not yet" for half a minute (so a freshly applied migration is picked up without a restart).
const archiveKnown=new Map();
const notArchived=async(tx,alias)=>{
  const where=[tx.client.host,tx.client.port,tx.client.database].join('/'),known=archiveKnown.get(where),at=Date.now();
  let ready=known?.ready===true||known!==undefined&&at-known.at<30000?known.ready:undefined;
  if(ready===undefined){
    ready=(await query(tx,"SELECT to_regclass('ua_cabinet.test_archive') IS NOT NULL AS ready"))[0].ready;
    archiveKnown.set(where,{ready,at});
  }
  return ready?' AND NOT EXISTS(SELECT 1 FROM ua_cabinet.test_archive x WHERE x.version_id='+alias+'.id)':'';
};
export const archivedFilter=notArchived;
const ownerScope=async tx=>` FROM ua_private.test_versions v JOIN ua_cabinet.test_owners t ON t.version_id=v.id JOIN ua_private.demos d ON d.id=v.demo_id
  WHERE v.id=$1 AND t.teacher_id=$2 AND d.subject_id=ANY($3::text[])`+await notArchived(tx,'v');
function requireOrdinarySnapshot(snapshot){
  if(snapshot!==null&&typeof snapshot==='object'&&Object.hasOwn(snapshot,'format'))
    fail('TEST_FORMAT_UNSUPPORTED',409);
}
export async function requireOwnedTest(tx,actor,id,{ordinaryOnly=false,rejectTypedDraft=false}={}){
  const select=ordinaryOnly?`SELECT v.id,v.published_snapshot IS NOT NULL AS has_snapshot,
    COALESCE(jsonb_typeof(v.published_snapshot)='object' AND v.published_snapshot ? 'format',false) AS typed_publication`:'SELECT v.id';
  const row=need(await query(tx,select+await ownerScope(tx)+(ordinaryOnly?' FOR UPDATE OF v':''),
    [needId(id),actor.personId,actor.approvedSubjectIds]));
  if(ordinaryOnly&&row.typed_publication!==false)fail('TEST_FORMAT_UNSUPPORTED',409);
  // The version lock is held. Inspect only the discriminator, not the authored questions.
  // This must precede receipt lookup; an old receipt cannot bypass the typed-draft fence.
  if(rejectTypedDraft&&row.has_snapshot===false&&(await query(tx,`SELECT 1 FROM ua_private.draft_questions
    WHERE version_id=$1 AND (record ? 'type' OR record ? 'version') LIMIT 1`,[id])).length)
    fail('VALIDATION_ERROR',422);
}

const MIXED_FORMAT='mixed-v1';
const MIXED_BYTES=256*1024;
const mixedBytes=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
const closed=(value,fields)=>value!==null&&typeof value==='object'&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value))&&Reflect.ownKeys(value).length===fields.length&&
  fields.every(key=>{const d=Object.getOwnPropertyDescriptor(value,key);return d?.enumerable&&Object.hasOwn(d,'value');});
const safeRev=n=>Number.isSafeInteger(n)&&n>=0;
const canonicalId=value=>uuid(value)&&value.length===36;
const mixedInputError=()=>fail('VALIDATION_ERROR',422);
const unavailable=(stage='server_config',context)=>fail('SERVICE_UNAVAILABLE',503,stage,context);

// Check the whole authored material before expensive grammar checks or a port call.
function mixedTree(value,invalid,bound,allowImages=false){
  let nodes=0,blocks=0;
  function visit(x,depth){
    if(++nodes>60000||depth>16)bound();
    if(x===null||typeof x==='string'||typeof x==='boolean'||Number.isFinite(x))return;
    if(typeof x!=='object')invalid();
    const array=Array.isArray(x),proto=Object.getPrototypeOf(x);
    if(array?proto!==Array.prototype:![Object.prototype,null].includes(proto))invalid();
    const keys=Reflect.ownKeys(x).filter(key=>!array||key!=='length');
    if(array&&(keys.length!==x.length||keys.some((key,index)=>key!==String(index))))invalid();
    const type=Object.getOwnPropertyDescriptor(x,'type')?.value;
    if(type==='image'&&!allowImages)invalid();
    if((type==='text'||type==='formula'||type==='image')&&++blocks>2048)bound();
    for(const key of keys){
      const d=Object.getOwnPropertyDescriptor(x,key);
      if(typeof key!=='string'||!d?.enumerable||!Object.hasOwn(d,'value'))invalid();
      visit(d.value,depth+1);
    }
  }
  visit(value,0);
}
function mixedBlock(block){
  if(block?.type==='text')return closed(block,['type','markdown'])&&typeof block.markdown==='string'&&[...block.markdown].length<=20000;
  return block?.type==='formula'&&closed(block,['type','latex','display'])&&typeof block.latex==='string'&&
    block.latex.length<=10000&&['inline','block'].includes(block.display);
}
function mixedFormula(block){
  try{validatePilotFormulas([],[block]);return true;}catch{return false;}
}
function mixedImage(block){
  return closed(block,Object.hasOwn(block,'caption')?['type','asset_id','alt','caption']:['type','asset_id','alt'])&&
    block.type==='image'&&canonicalId(block.asset_id)&&typeof block.alt==='string'&&[...block.alt].length<=1000&&
    (!Object.hasOwn(block,'caption')||typeof block.caption==='string'&&[...block.caption].length<=2000);
}
function privateMixedBlock(block){return block?.type==='image'?mixedImage(block):mixedBlock(block);}
function matchingImages(group){
  return [...group.prompt_blocks,...group.choices.flatMap(choice=>choice.blocks),
    ...group.items.flatMap(item=>item.prompt_blocks)].filter(block=>block.type==='image').map(block=>block.asset_id);
}
function draftImageIds(draft){
  const ordinary=draft.rows.filter(row=>!Object.hasOwn(row.record,'type')).map(row=>row.record);
  const typed=draft.rows.filter(row=>Object.hasOwn(row.record,'type')).flatMap(({record})=>record.type==='matching'?
    matchingImages(record.group):[...record.prompt_blocks,...record.parts.flatMap(part=>part.prompt_blocks)]
      .filter(b=>b.type==='image').map(b=>b.asset_id));
  return [...imageIds(ordinary,draft.instructions_blocks),...typed];
}
async function requireMixedAssets(tx,actor,assetIds,onDenied){
  const ids=[...new Set(assetIds)];
  if(!ids.length)return new Set();
  const found=await query(tx,'SELECT id::text FROM ua_cabinet.media WHERE teacher_id=$1 AND id=ANY($2::uuid[])',[actor.personId,ids]);
  const permitted=new Set(found.map(row=>row.id));
  if(found.length!==ids.length||permitted.size!==ids.length||!ids.every(id=>permitted.has(id)))onDenied();
  return permitted;
}
function canonicalMixedDraft(draft,locked,invalid,allowImageRefs=false,allowWritten=false){
  const blockAllowed=allowImageRefs?privateMixedBlock:mixedBlock;
  try{
    if(!closed(draft,['title','duration_seconds','instructions_blocks','grading_config','rows'])||
       cleanText(draft.title,160)!==draft.title||!safeRev(draft.duration_seconds)||
       draft.duration_seconds<1||draft.duration_seconds>86400||
       !Array.isArray(draft.instructions_blocks)||
       !closed(draft.grading_config,['individual_enabled'])||typeof draft.grading_config.individual_enabled!=='boolean'||
       !Array.isArray(draft.rows)||draft.rows.length<1||draft.rows.length>200)invalid();
    if(!draft.instructions_blocks.every(b=>blockAllowed(b)&&(b.type!=='formula'||mixedFormula(b)))||
       !validate('Version',{...locked.wire,duration_seconds:draft.duration_seconds,
         instructions_blocks:draft.instructions_blocks,grading_config:draft.grading_config}))invalid();
    const rows=validateMixedDraftRows(draft.rows,{
      individualEnabled:draft.grading_config.individual_enabled,allowWritten,
      validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),
      validateBlock:blockAllowed,ownsAsset:()=>allowImageRefs,validateFormula:mixedFormula,
    });
    return Object.freeze({title:draft.title,duration_seconds:draft.duration_seconds,
      instructions_blocks:Object.freeze(draft.instructions_blocks.map(b=>Object.freeze({...b}))),
      grading_config:Object.freeze({...draft.grading_config}),rows});
  }catch{return invalid();}
}
async function lockMixedDraft(tx,actor,id){
  const row=need(await query(tx,`SELECT v.id::text,v.revision::text,v.status,v.wire,d.subject_id,d.title,(v.published_snapshot IS NOT NULL AND v.published_snapshot <> 'null'::jsonb) AS published`+
    await ownerScope(tx)+' FOR UPDATE OF v',[id,actor.personId,actor.approvedSubjectIds]));
  if(row.status!=='draft'||row.published===true)fail('VERSION_FROZEN',409);
  const revision=Number(row.revision);
  if(row.id!==id||row.published!==false||row.wire?.id!==id||row.wire.status!==row.status||
     typeof row.revision!=='string'||String(revision)!==row.revision||!safeRev(revision)||row.wire.revision!==revision||
     !actor.approvedSubjectIds.includes(row.subject_id)||!validate('Version',row.wire))unavailable('draft_read',{testId:id});
  return {revision,subjectId:row.subject_id,wire:row.wire,title:row.title};
}
// Private writer: the teacher command injects it explicitly in isolated configurations.
export async function publishMatchingInTransaction(tx,actor,input,key){
  if(!tx?.personIds?.includes(actor?.personId)||actor.role!=='teacher')fail('FORBIDDEN',403);
  if(!closed(input,['format','testId','expectedRevision'])||input.format!==MIXED_FORMAT||
     !canonicalId(input.testId)||!canonicalId(key)||!safeRev(input.expectedRevision)||
     input.expectedRevision===Number.MAX_SAFE_INTEGER)mixedInputError();
  const setup=await query(tx,"SELECT current_user::text AS role,current_setting('transaction_isolation') AS isolation");
  if(setup.length!==1||setup[0].role!=='ua_cabinet_stage'||setup[0].isolation!=='read committed')unavailable('db_connect');
  const row=need(await query(tx,`SELECT v.id::text,v.revision::text,v.status,v.wire,v.published_snapshot,d.subject_id,d.title`+
    await ownerScope(tx)+' FOR UPDATE OF v',[input.testId,actor.personId,actor.approvedSubjectIds]));
  const revision=Number(row.revision), wire=row.wire, id=input.testId;
  if(row.id!==id||!safeRev(revision)||String(revision)!==row.revision||!validate('Version',wire)||
    wire.id!==id||wire.revision!==revision||wire.status!==row.status)unavailable('draft_read',{testId:id});
  const sha=value=>createHash('sha256').update(value).digest('hex');
  const receiptKey=actor.personId+'/staging/publishMatching/mixed-v1/'+sha(key);
  const payload=sha(JSON.stringify([MIXED_FORMAT,id,input.expectedRevision]));
  await query(tx,'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ua.teacher.mixed-receipt:'+receiptKey]);
  const prior=await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actor.personId,receiptKey]);
  if(prior.length>1)unavailable('response_validation');
  const next=input.expectedRevision+1;
  const view=count=>({format:MIXED_FORMAT,id,revision:next,status:'published',questionCount:count});
  if(prior.length===1){
    if(prior[0].payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);
    const stored=row.published_snapshot,p=prior[0].response,count=stored?.question_count;
    if(row.status!=='published'||revision!==next||stored?.format!=='mixed-exam-publication-v1'||
       stored.version_id!==id||stored.demo_id!==wire.demo_id||stored.revision!==revision||
       !Number.isInteger(count)||count<1||count>600||
       !closed(p,['format','id','revision','status','questionCount'])||
       p.format!==MIXED_FORMAT||p.id!==id||p.revision!==next||p.status!=='published'||p.questionCount!==count)unavailable('response_validation');
    return view(count);
  }
  if(row.status!=='draft'||row.published_snapshot!==null)fail('VERSION_FROZEN',409);
  if(revision!==input.expectedRevision)fail('RESOURCE_REVISION_CONFLICT',409);
  if(wire.grading_config.individual_enabled!==false)mixedInputError();
  const rows=(await query(tx,`SELECT id::text,position::text,record FROM ua_private.draft_questions
    WHERE version_id=$1 ORDER BY position LIMIT 201`,[id])).map(q=>({id:q.id,position:Number(q.position),record:q.record}));
  const raw={title:row.title,duration_seconds:wire.duration_seconds,instructions_blocks:wire.instructions_blocks,
    grading_config:wire.grading_config,rows};
  mixedTree(raw,()=>unavailable('question_format'),()=>unavailable('question_format'),true);
  if(mixedBytes(raw)>MIXED_BYTES)unavailable('question_format');
  const draft=canonicalMixedDraft(raw,{wire},()=>unavailable('question_format'),true,true);
  const assets=await requireMixedAssets(tx,actor,draftImageIds(draft),()=>fail('NOT_FOUND',404));
  let snapshot;
  try{snapshot=prepareMixedExamPublication({version_id:id,demo_id:wire.demo_id,draft_revision:revision,
    title:draft.title,duration_seconds:draft.duration_seconds,instructions_blocks:draft.instructions_blocks},draft.rows,{
      individualEnabled:false,allowWritten:true,validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),
      validateBlock:privateMixedBlock,validateFormula:mixedFormula,ownsAsset:id=>assets.has(id)});
  }catch{return mixedInputError();}
  const changed=await query(tx,`UPDATE ua_private.test_versions SET revision=$2,status='published',wire=$3,published_snapshot=$4
    WHERE id=$1 AND revision=$5 AND status='draft' AND (published_snapshot IS NULL OR published_snapshot='null'::jsonb)
    RETURNING id::text`,[id,next,{...wire,status:'published',revision:next},snapshot,revision]);
  if(changed.length!==1||changed[0].id!==id)fail('RESOURCE_REVISION_CONFLICT',409);
  const response=view(snapshot.question_count);
  const check=(result,field)=>{if(result.length!==1||result[0][field]!==receiptKey)unavailable('response_validation');};
  check(await query(tx,`INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING command_key`,[receiptKey,actor.personId,'publishMatching',id,next,tx.now]),'command_key');
  check(await query(tx,`INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response)
    VALUES($1,$2,$3,$4) RETURNING key`,[actor.personId,receiptKey,payload,response]),'key');
  return response;
}
export async function runMixedDraftImport(tx,actor,subjectId,input,key,port,unified=false){
  const invalid=mixedInputError;
  const bound=()=>fail('BODY_TOO_LARGE',413);
  if(!closed(input,unified&&Object.hasOwn(input,'subjectId')?['format','draft','subjectId']:['format','draft'])||input.format!==MIXED_FORMAT||!canonicalId(key))invalid();
  mixedTree(input,invalid,bound,unified);
  if(mixedBytes(input)>MIXED_BYTES)bound();
  const ids={id:randomUUID(),demo_id:randomUUID(),version_no:1,status:'draft',revision:0};
  const draft=canonicalMixedDraft(input.draft,{wire:ids},invalid,unified,unified);
  if(!draft.rows.some(row=>row.record.type==='matching'||unified&&row.record.type==='written'))invalid();
  if(unified)await requireMixedAssets(tx,actor,draftImageIds(draft),()=>fail('NOT_FOUND',404));
  if(mixedBytes({format:MIXED_FORMAT,id:ids.id,revision:0,draft})>MIXED_BYTES)bound();
  const wire=Object.freeze({...ids,duration_seconds:draft.duration_seconds,
    instructions_blocks:draft.instructions_blocks,grading_config:draft.grading_config});
  const validSummary=out=>closed(out,['format','id','revision'])&&out.format===MIXED_FORMAT&&
    canonicalId(out.id)&&out.revision===0;
  const authorizeReplay=async out=>{
    if(!validSummary(out))unavailable('response_validation');
    if((await lockMixedDraft(tx,actor,out.id)).subjectId!==subjectId)fail('NOT_FOUND',404);
  };
  const receipt=await port(Object.freeze({action:'importTest',tx,actorId:actor.personId,subjectId,commandKey:key,
    wire,draft}));
  if(!closed(receipt,['kind','result'])||!['fresh','replay'].includes(receipt.kind)||!validSummary(receipt.result)||
    (receipt.kind==='fresh'&&receipt.result.id!==wire.id))unavailable('response_validation');
  if(receipt.kind==='replay')await authorizeReplay(receipt.result);
  return {format:MIXED_FORMAT,id:receipt.result.id,revision:0};
}
export async function runMixedDraftAppend(tx,actor,input,key,port){
  const invalid=mixedInputError, bound=()=>fail('BODY_TOO_LARGE',413);
  if(!closed(input,['format','testId','expectedRevision','group'])||input.format!==MIXED_FORMAT||
     !canonicalId(input.testId)||!canonicalId(key)||!safeRev(input.expectedRevision)||
     input.expectedRevision===Number.MAX_SAFE_INTEGER)invalid();
  mixedTree(input,invalid,bound,true);
  if(mixedBytes(input)>MIXED_BYTES)bound();
  let group;
  try{group=normalizeMatchingQuestion(input.group,b=>privateMixedBlock(b)&&(b.type!=='formula'||mixedFormula(b)));}
  catch{return invalid();}
  const locked=await lockMixedDraft(tx,actor,input.testId);
  if(locked.wire.grading_config.individual_enabled!==false)invalid();
  await requireMixedAssets(tx,actor,matchingImages(group),()=>fail('NOT_FOUND',404));
  const plan=rows=>{
    try{
      // Existing references remain untouched; all new group references were checked in the scoped lock.
      const next=planMatchingAppend(rows,group,{individualEnabled:false,
        validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),
        validateBlock:privateMixedBlock,ownsAsset:()=>true,validateFormula:mixedFormula});
      const draft={title:locked.title,duration_seconds:locked.wire.duration_seconds,instructions_blocks:locked.wire.instructions_blocks,
        grading_config:locked.wire.grading_config,rows:next.rows};
      mixedTree(draft,invalid,invalid,true);
      if(mixedBytes(draft)>MIXED_BYTES||mixedBytes({format:MIXED_FORMAT,id:input.testId,revision:locked.revision+1,draft})>MIXED_BYTES)invalid();
      return next;
    }catch{return invalid();}
  };
  const receipt=await port(Object.freeze({action:'appendMatching',tx,actorId:actor.personId,testId:input.testId,
    subjectId:locked.subjectId,lockedRevision:locked.revision,expectedRevision:input.expectedRevision,commandKey:key,group,plan}));
  const out=receipt?.result;
  if(!closed(receipt,['kind','result'])||!['fresh','replay'].includes(receipt.kind)||
     !closed(out,['format','id','revision','firstNumber','lastNumber'])||out.format!==MIXED_FORMAT||
     out.id!==input.testId||out.revision!==input.expectedRevision+1||
     !safeRev(out.firstNumber)||out.firstNumber<1||out.lastNumber!==out.firstNumber+group.items.length-1||out.lastNumber>600||
     (receipt.kind==='fresh'?input.expectedRevision!==locked.revision:out.revision>locked.revision))
    unavailable('response_validation',{testId:input.testId});
  return {format:MIXED_FORMAT,id:out.id,revision:out.revision,firstNumber:out.firstNumber,lastNumber:out.lastNumber};
}
export async function runMixedDraftRemove(tx,actor,input,key,port){
  if(!closed(input,['format','testId','expectedRevision','groupId'])||input.format!==MIXED_FORMAT||
    !canonicalId(input.testId)||!canonicalId(input.groupId)||!canonicalId(key)||!safeRev(input.expectedRevision)||
    input.expectedRevision===Number.MAX_SAFE_INTEGER)mixedInputError();
  const locked=await lockMixedDraft(tx,actor,input.testId);
  const receipt=await port(Object.freeze({action:'removeMatching',tx,actorId:actor.personId,testId:input.testId,
    subjectId:locked.subjectId,lockedRevision:locked.revision,expectedRevision:input.expectedRevision,
    commandKey:key,groupId:input.groupId}));
  const out=receipt?.result;
  if(!closed(receipt,['kind','result'])||!['fresh','replay'].includes(receipt.kind)||
    !closed(out,['format','id','revision','groupId'])||out.format!==MIXED_FORMAT||out.id!==input.testId||
    out.groupId!==input.groupId||out.revision!==input.expectedRevision+1||
    (receipt.kind==='fresh'?input.expectedRevision!==locked.revision:out.revision>locked.revision))
    fail('SERVICE_UNAVAILABLE',503);
  return out;
}
export async function runMixedDraftTransport(tx,actor,action,input,key,port,unified=false){
  const update=action==='updateDraft', invalid=mixedInputError;
  const bound=()=>fail('BODY_TOO_LARGE',413);
  if(!closed(input,update?['format','testId','expectedRevision','draft']:['format','testId'])||
     input.format!==MIXED_FORMAT||!canonicalId(input.testId)||
     (update&&(!safeRev(input.expectedRevision)||input.expectedRevision===Number.MAX_SAFE_INTEGER||!canonicalId(key))))invalid();
  const locked=await lockMixedDraft(tx,actor,input.testId);
  // The native port may validate stored rows only against this authenticated, locked draft.
  const validateStoredDraft=value=>{
    mixedTree(value,()=>unavailable('question_format',{testId:input.testId}),()=>unavailable('question_format',{testId:input.testId}),unified||!update);
    if(mixedBytes(value)>MIXED_BYTES)unavailable('question_format',{testId:input.testId});
    const checked=canonicalMixedDraft(value,locked,()=>unavailable('question_format',{testId:input.testId}),unified||!update,unified);
    if(mixedBytes(checked)>MIXED_BYTES)unavailable('question_format',{testId:input.testId});
    return checked;
  };
  const context={action,tx,actorId:actor.personId,testId:input.testId,subjectId:locked.subjectId,lockedRevision:locked.revision,validateStoredDraft,...(unified?{unified:true}:{})};
  if(update){
    mixedTree(input,invalid,bound,unified);
    if(mixedBytes(input)>MIXED_BYTES)bound();
    const draft=canonicalMixedDraft(input.draft,locked,invalid,unified,unified);
    if(unified){
      if(mixedBytes({format:MIXED_FORMAT,id:input.testId,revision:input.expectedRevision+1,draft})>MIXED_BYTES)bound();
      await requireMixedAssets(tx,actor,draftImageIds(draft),()=>fail('NOT_FOUND',404));
    }
    const receipt=await port(Object.freeze({...context,commandKey:key,expectedRevision:input.expectedRevision,draft}));
    if(!closed(receipt,['kind','result'])||!['fresh','replay'].includes(receipt.kind))unavailable('response_validation',{testId:input.testId});
    const out=receipt.result;
    if(!closed(out,['format','id','revision'])||out.format!==MIXED_FORMAT||out.id!==input.testId||
       !safeRev(out.revision)||out.revision!==input.expectedRevision+1||
       (receipt.kind==='fresh'?input.expectedRevision!==locked.revision:out.revision>locked.revision))
      unavailable('response_validation',{testId:input.testId});
    return {format:MIXED_FORMAT,id:input.testId,revision:out.revision};
  }
  const out=await port(Object.freeze(context));
  if(!closed(out,['format','id','revision','draft'])||out.format!==MIXED_FORMAT||out.id!==input.testId||
     out.revision!==locked.revision)unavailable('response_validation',{testId:input.testId});
  mixedTree(out,()=>unavailable('response_validation',{testId:input.testId}),()=>unavailable('response_validation',{testId:input.testId}),true);
  if(mixedBytes(out)>MIXED_BYTES)unavailable('response_validation',{testId:input.testId});
  const draft=canonicalMixedDraft(out.draft,locked,()=>unavailable('response_validation',{testId:input.testId}),true,unified);
  await requireMixedAssets(tx,actor,draftImageIds(draft),
    ()=>unavailable('image_access',{testId:input.testId}));
  const normalized={format:MIXED_FORMAT,id:input.testId,revision:locked.revision,draft};
  if(mixedBytes(normalized)>MIXED_BYTES)unavailable('response_validation',{testId:input.testId});
  return normalized;
}

export async function ownedTest(tx,actor,id,lock=false,{rejectTyped=false,typedDraftPreview=false}={}){
  const row=need(await query(tx,'SELECT v.wire,v.published_snapshot,d.subject_id,d.title'+await ownerScope(tx)+(lock?' FOR UPDATE OF v':''),
    [needId(id),actor.personId,actor.approvedSubjectIds]));
  requireOrdinarySnapshot(row.published_snapshot);
  // Publication pins the validated authored questions. Reopening/assigning a published version
  // can reuse that same snapshot; drafts still read the editable canonical rows.
  const qs=row.published_snapshot?.questions??(await query(tx,'SELECT record FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position',[id])).map(q=>q.record);
  if(rejectTyped&&!row.published_snapshot)rejectTypedDraftRows(qs);
  const s=context(),t={subjectId:row.subject_id,teacherPersonId:actor.personId,wire:row.wire,questionIds:qs.map(q=>q.id),questions:Object.fromEntries(qs.map(q=>[q.id,q]))};
  if(row.published_snapshot)t.publishedSnapshot={...row.published_snapshot,test:decodePublished(row.published_snapshot.test)};
  s.versions[id]=t;s.demos[t.wire.demo_id]={title:row.title,subjectId:t.subjectId};
  if(typedDraftPreview&&qs.some(q=>Object.hasOwn(q,'type'))){
    const rows=qs.map(record=>({id:record.id,position:record.position,record}));
    await ownImages(tx,s,actor.personId,draftImageIds({rows,instructions_blocks:t.wire.instructions_blocks}));
  }else await ownImages(tx,s,actor.personId,imageIds(qs,t.wire.instructions_blocks));
  return {s,t,qs,title:row.title};
}
export async function publish(tx,actor,id,loaded){
  const {s,t,title,qs}=loaded??await ownedTest(tx,actor,id,true,{rejectTyped:true});
  if(t.wire.status!=='published'){
    rejectTypedDraftRows(qs);
    const rev=t.wire.revision;
    publishDraft(s,t,{expected_revision:rev,reason:'O‘qituvchi nashri'},'publish','publish',actor.personId,tx.now,validate,
      asset=>verifyTeacherImage(s,actor,asset));
    const snapshot={...t.publishedSnapshot,test:encodePublished(t.publishedSnapshot.test)};
    need(await query(tx,"UPDATE ua_private.test_versions SET revision=$2,status='published',wire=$3,published_snapshot=$4 WHERE id=$1 AND revision=$5 AND status='draft' RETURNING id",
      [id,t.wire.revision,t.wire,snapshot,rev]));
  }
  return summary(t,title);
}
function visibleText(blocks){return blocks.map(b=>b.markdown??b.latex??b.alt).join('\n');}
export async function preview(tx,actor,id,{withAnswers=false}={}){
  if(withAnswers){
    if(actor.role!=='teacher')fail('FORBIDDEN',403);
    const row=need(await query(tx,"SELECT v.id::text,v.demo_id::text,v.revision::text,v.status,v.published_snapshot,d.subject_id"+await ownerScope(tx),[needId(id),actor.personId,actor.approvedSubjectIds]));
    if(row.published_snapshot?.format==='mixed-exam-publication-v1'){
      const snapshot=validateMixedAssignmentPublication(row,row.subject_id,Number(row.revision));
      const permitted=await requireMixedAssets(tx,actor,snapshot.learner_asset_ids,()=>fail('NOT_FOUND',404));
      const project=asset=>{if(!permitted.has(asset))fail('NOT_FOUND',404);return {asset_id:asset,content_type:'image/png',expires_at:new Date(tx.now+86400000).toISOString(),url:'/api/v1/teacher/pilot/media/'+asset};};
      const projected=projectMixedDraftPreview(snapshot.content.rows,{individualEnabled:false,allowWritten:true,validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),validateBlock:privateMixedBlock,validateFormula:mixedFormula,ownsAsset:asset=>permitted.has(asset),projectBlocks:list=>blocksWire(list,project)});
      return {id,title:snapshot.title,status:row.status,duration_seconds:snapshot.duration_seconds,questionCount:snapshot.question_count,instructions_blocks:blocksWire(snapshot.instructions_blocks,project),rows:projected.map(record=>({id:record.id,position:record.position,record:record.type==='matching'?{type:'matching',group:{prompt_blocks:record.prompt_blocks,choices:record.choices,items:record.items}}:record})),answers:answerKey(snapshot.content.rows.map(r=>r.record))};
    }
  }
  const {s,t,qs,title}=await ownedTest(tx,actor,id,false,{typedDraftPreview:true});
  const project=asset=>{verifyTeacherImage(s,actor,asset);return {asset_id:asset,content_type:'image/png',expires_at:new Date(tx.now+86400000).toISOString(),url:'/api/v1/teacher/pilot/media/'+asset};};
  if(qs.some(q=>Object.hasOwn(q,'type'))){
    const rows=qs.map(record=>({id:record.id,position:record.position,record}));
    const projected=projectMixedDraftPreview(rows,{individualEnabled:false,allowWritten:true,
      validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),validateBlock:privateMixedBlock,
      validateFormula:mixedFormula,ownsAsset:id=>{verifyTeacherImage(s,actor,id);return true;},
      projectBlocks:list=>blocksWire(list,project)});
    return {...summary(t,title),...(withAnswers?{answers:answerKey(qs)}:{}),instructions_blocks:blocksWire(t.wire.instructions_blocks,project),rows:projected.map(record=>({
      id:record.id,position:record.position,record:record.type==='matching'?{type:'matching',group:{
        prompt_blocks:record.prompt_blocks,choices:record.choices,items:record.items}}:record
    }))};
  }
  return {...summary(t,title),...(withAnswers?{answers:answerKey(qs)}:{}),instructions_blocks:blocksWire(t.wire.instructions_blocks,project),questions:qs.map(q=>{
    const blocks=blocksWire(q.prompt_blocks,project);
    return {id:q.id,text:visibleText(blocks),blocks,prompt_blocks:blocks,options:q.options.map(o=>{
      const blocks=blocksWire(o.blocks,project);return {id:o.id,blocks,text:visibleText(blocks)};
    })};
  })};
}
// Correct answers by the id the preview shows: the question (choice), each written field, each matching item.
export function answerKey(qs){
  const answers={};
  for(const q of qs){
    if(typeof q.correct_option_id==='string')answers[q.id]=[q.correct_option_id];
    else if(q.type==='written')for(const p of q.parts??[])for(const f of p.fields??[])answers[f.id]=[...f.accepted];
    else if(q.type==='matching')for(const item of q.group?.items??[])answers[item.id]=[item.correct_choice_id];
  }
  return answers;
}
// The Owner sees a test exactly as its author previews it, plus the answer key, with image
// addresses on the Owner's own surface. `author` is the test's teacher, loaded by the caller.
export async function ownerTestView(tx,author,id){
  const view=await preview(tx,author,id);
  const {qs}=await ownedTest(tx,author,id,false,{typedDraftPreview:true});
  const answers=answerKey(qs);
  const owned=JSON.parse(JSON.stringify(view).replaceAll('"/api/v1/teacher/pilot/media/','"/api/v1/owner/pilot/media/'));
  return {...owned,answers};
}
// `source` reads the test as its author; by default that is the assigning teacher. When the Owner gives another
// author's test of the same subject, the assignment still belongs to the group's teacher (`actor`).
export async function assign(tx,actor,g,testId,startsAt,source=actor,endsAt){
  const {s,t,title}=await ownedTest(tx,source,testId,true);
  if(source!==actor)t.teacherPersonId=actor.personId;
  if(t.wire.status!=='published')fail('TEST_NOT_PUBLISHED',409);
  const subject=g.actorSubjectId??g.subject_id;
  if(subject!==t.subjectId)fail('NOT_FOUND',404);
  const roster=await query(tx,`SELECT p.id,p.profile,m.epoch FROM ua_private.memberships m JOIN ua_private.people p ON p.id=m.person_id
    WHERE m.active AND m.affinity_group_id=$1 AND p.enabled AND 'student'=ANY(p.roles)
    AND p.profile->>'registration_complete'='true' ORDER BY p.id FOR SHARE OF m,p NOWAIT`,[g.id]);
  if(!roster.length)fail('EMPTY_GROUP',409);
  const saved=await query(tx,'SELECT id FROM ua_private.assignments WHERE group_id=$1 AND demo_id=$2',[g.id,t.wire.demo_id]);
  if(saved.length)fail('ASSIGNMENT_CONFLICT',409);
  s.groups={[g.id]:{id:g.id,status:'active',teacherPersonId:actor.personId,subjectId:subject}};
  s.memberships={};s.student={people:{},grants:{},assignments:{}};
  for(const p of roster){
    s.memberships[p.id]={active:true,epoch:Number(p.epoch),affinityGroupId:g.id};
    s.student.people[p.id]={enabled:true,profile:p.profile};
  }
  const window=assignmentSchedule(tx.now,startsAt,endsAt);
  const spec={group_id:g.id,version_id:testId,demo_id:t.wire.demo_id,student_ids:roster.map(p=>p.id),...window,
    review_policy:'teacher_approval',reminder_lead_seconds:null};
  const a=createTeacherPilotAssignment(s,actor,spec,'assign','assign',tx.now,randomUUID);
  const record=s.student.assignments[a.id];
  await query(tx,'INSERT INTO ua_private.assignments(id,group_id,demo_id,version_id,revision,record) VALUES($1,$2,$3,$4,0,$5)',[a.id,g.id,t.wire.demo_id,testId,{...record,published:encodePublished(record.published)}]);
  await query(tx,`INSERT INTO ua_private.grants(person_id,assignment_id,rostered,grant_epoch)
    SELECT m.person_id,$1,true,m.epoch FROM ua_private.memberships m WHERE m.person_id=ANY($2::uuid[])`,[a.id,roster.map(p=>p.id)]);
  const ids=imageIds(t.publishedSnapshot.questions.map(({prompt_blocks,options})=>({prompt_blocks,options})));
  if(ids.length)await query(tx,'INSERT INTO ua_cabinet.assignment_media SELECT $1,unnest($2::uuid[])',[a.id,ids]);
  return {id:a.id,title,groupId:g.id,testId,opensAt:record.admission.opensAt,closesAt:record.admission.closesAt,timezone:a.timezone};
}

/** Private, not routed: assign an immutable matching publication using the current server roster. */
export async function assignMatchingInTransaction(tx,actor,input,key,{unified=false}={}){
  if(actor?.role!=='teacher'||!tx?.personIds?.includes(actor.personId))fail('FORBIDDEN',403);
  const fields=['format','testId','groupId','expectedRevision'];
  if(input&&Object.hasOwn(input,'startsAt'))fields.push('startsAt');
  if(input&&Object.hasOwn(input,'endsAt'))fields.push('endsAt');
  if(!closed(input,fields)||input.format!==MIXED_FORMAT||!canonicalId(input.testId)||!canonicalId(input.groupId)||
    !canonicalId(key)||!safeRev(input.expectedRevision)||input.expectedRevision<1||
    (fields.includes('startsAt')&&!Number.isSafeInteger(input.startsAt))||(fields.includes('endsAt')&&!Number.isSafeInteger(input.endsAt)))mixedInputError();
  const setup=await query(tx,"SELECT current_user::text AS role,current_setting('transaction_isolation') AS isolation");
  if(setup.length!==1||setup[0].role!=='ua_cabinet_stage'||setup[0].isolation!=='read committed')unavailable('db_connect');
  if(!await matchingAttemptSchemaReady(tx,{unified}))fail('MATCHING_SCHEMA_UNAVAILABLE',503,'db_connect');
  const {groupId,testId,expectedRevision,startsAt,endsAt}=input;
  // Match the cabinet's lock order: group request, active group, then version.
  const request=need(await query(tx,`SELECT id::text,name,teacher_id,subject_id FROM ua_cabinet.group_requests
    WHERE id=$1 AND active_group_id=id FOR UPDATE`,[groupId]));
  const group=need(await query(tx,"SELECT status FROM ua_private.groups WHERE id=$1 FOR UPDATE",[request.id]));
  if(group.status!=='active')fail('GROUP_ARCHIVED',409);
  let actorSubjectId;
  if(await groupTeachersInstalled(tx)){
    const role=await groupRoleIn(tx,request.id,actor.personId);
    if(!role)fail('NOT_FOUND',404);
    actorSubjectId=role.subjectId;
  }else{
    if(request.teacher_id!==actor.personId||!actor.approvedSubjectIds.includes(request.subject_id))fail('NOT_FOUND',404);
    need(await query(tx,`SELECT 1 FROM ua_private.staff_group_scope
      WHERE person_id=$1 AND group_id=$2 AND revoked_at_ms IS NULL FOR SHARE`,[actor.personId,request.id]));
    actorSubjectId=request.subject_id;
  }
  const row=need(await query(tx,`SELECT v.id::text,v.demo_id::text,v.revision::text,v.status,v.published_snapshot,d.subject_id`+
    await ownerScope(tx)+' FOR UPDATE OF v',[testId,actor.personId,actor.approvedSubjectIds]));
  const snapshot=validateMixedAssignmentPublication(row,actorSubjectId,expectedRevision);
  const sha=value=>createHash('sha256').update(value).digest('hex');
  const receiptKey=actor.personId+'/staging/assignMatching/mixed-v1/'+sha(key);
  const payload=sha(JSON.stringify([MIXED_FORMAT,groupId,testId,expectedRevision,startsAt??null,...(endsAt===undefined?[]:[endsAt])]));
  await query(tx,'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ua.teacher.mixed-receipt:'+receiptKey]);
  const prior=await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actor.personId,receiptKey]);
  if(prior.length>1)unavailable('response_validation');
  if(prior.length===1&&prior[0].payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);
  const saved=await existingMixedAssignment(tx,request.id,row.demo_id);
  const view=(id,opensAt,closesAt,timezone)=>({format:MIXED_FORMAT,id,title:snapshot.title,groupId,testId,
    publicationRevision:expectedRevision,opensAt,closesAt,timezone});
  if(prior.length===1){
    const a=saved[0], p=prior[0].response;
    if(saved.length!==1||a.format!=='mixed-assignment-v1'||a.version_id!==testId||a.revision!==expectedRevision||
      !canonicalId(a.id)||!safeRev(a.opensAt)||!safeRev(a.closesAt)||a.opensAt>=a.closesAt||a.timezone!==cabinetTimezone)unavailable('response_validation');
    const result=view(a.id,a.opensAt,a.closesAt,a.timezone);
    if(!closed(p,Object.keys(result))||Object.keys(result).some(k=>result[k]!==p[k]))unavailable('response_validation');
    return result;
  }
  if(saved.length)fail('ASSIGNMENT_CONFLICT',409);
  const result=await insertMixedAssignment(tx,actor,request,row,snapshot,expectedRevision,startsAt,endsAt);
  checkMixedRows(await query(tx,`INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms)
    VALUES($1,$2,$3,$4,0,$5) RETURNING command_key`,[receiptKey,actor.personId,'assignMatching',result.id,tx.now]),'command_key',[receiptKey]);
  checkMixedRows(await query(tx,`INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response)
    VALUES($1,$2,$3,$4) RETURNING key`,[actor.personId,receiptKey,payload,result]),'key',[receiptKey]);
  return result;
}

function validateMixedAssignmentPublication(row,subjectId,expectedRevision){
  if(row.subject_id!==subjectId)fail('NOT_FOUND',404);
  if(row.status!=='published')fail('TEST_NOT_PUBLISHED',409);
  if(row.published_snapshot?.format!=='mixed-exam-publication-v1')fail('TEST_FORMAT_UNSUPPORTED',409);
  if(!safeRev(expectedRevision)||expectedRevision<1||row.revision!==String(expectedRevision))fail('RESOURCE_REVISION_CONFLICT',409);
  try {
    mixedTree(row.published_snapshot,()=>unavailable('question_format'),()=>unavailable('question_format'),true);
    if(mixedBytes(row.published_snapshot)>MIXED_BYTES+4096)unavailable('question_format');
    return readMixedExamPublication(row.published_snapshot,{versionId:row.id,demoId:row.demo_id,revision:expectedRevision},{
      individualEnabled:false,allowWritten:true,validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),
      validateBlock:privateMixedBlock,validateFormula:mixedFormula,ownsAsset:()=>true});
  }catch{return unavailable('question_format');}
}
const existingMixedAssignment=(tx,groupId,demoId)=>query(tx,`SELECT id::text,version_id::text,record->>'format' AS format,
    record#>'{published,revision}' AS revision,record#>'{admission,opensAt}' AS "opensAt",
    record#>'{admission,closesAt}' AS "closesAt",record#>>'{reviewGate,timezone}' AS timezone
    FROM ua_private.assignments WHERE group_id=$1 AND demo_id=$2`,[groupId,demoId]);
function checkMixedRows(rows,field,expected){
  const ids=new Set(expected);
  if(rows.length!==ids.size||new Set(rows.map(r=>r[field])).size!==ids.size||
    rows.some(r=>!ids.has(r[field])))unavailable('response_validation');
}
// The authenticated caller has already locked the group then immutable publication.
// Source is solely the actual publication author for asset validation; no identity is changed.
async function insertMixedAssignment(tx,source,request,row,snapshot,expectedRevision,startsAt,endsAt){
  const testId=row.id;
  const {opens_at,closes_at,timezone}=assignmentSchedule(tx.now,startsAt,endsAt);
  const roster=await query(tx,`SELECT p.id::text FROM ua_private.memberships m JOIN ua_private.people p ON p.id=m.person_id
    WHERE m.active AND m.affinity_group_id=$1 AND p.enabled AND 'student'=ANY(p.roles)
    AND p.profile->'registration_complete'='true'::jsonb AND p.profile->>'active_group_id'=$1::uuid::text
    ORDER BY p.id FOR SHARE OF m,p NOWAIT`,[request.id]);
  if(!roster.length)fail('EMPTY_GROUP',409);
  const ids=roster.map(p=>p.id);
  if(ids.some(id=>!canonicalId(id))||new Set(ids).size!==ids.length)unavailable('response_validation');
  const visible=await requireMixedAssets(tx,source,snapshot.learner_asset_ids,()=>unavailable('image_access'));
  const id=randomUUID(), opensAt=Date.parse(opens_at), closesAt=Date.parse(closes_at);
  const record={format:'mixed-assignment-v1',cancelled:false,
    published:{format:'mixed-publication-pointer-v1',demoId:row.demo_id,versionId:testId,revision:expectedRevision},
    admission:{assignmentId:id,groupId:request.id,opensAt,closesAt},
    reviewGate:{id:randomUUID(),status:'blocked',revision:0,barrier_revision:0,barrier_complete:false,
      eligible_unresolved_count:ids.length,active_count:0,recovery_ready_count:0,timezone,
      first_opened_at:null,opens_at:null,closes_at:null}};
  // The assignment points at the publication row; it does not duplicate private answer keys.
  checkMixedRows(await query(tx,`INSERT INTO ua_private.assignments(id,group_id,demo_id,version_id,revision,record)
    VALUES($1,$2,$3,$4,0,$5) RETURNING id::text`,[id,request.id,row.demo_id,testId,record]),'id',[id]);
  checkMixedRows(await query(tx,`INSERT INTO ua_private.grants(person_id,assignment_id,rostered,grant_epoch)
    SELECT m.person_id,$1,true,m.epoch FROM ua_private.memberships m WHERE m.person_id=ANY($2::uuid[])
    RETURNING person_id::text`,[id,ids]),'person_id',ids);
  if(visible.size)checkMixedRows(await query(tx,`INSERT INTO ua_cabinet.assignment_media(assignment_id,asset_id)
    SELECT $1,unnest($2::uuid[]) RETURNING asset_id::text`,[id,[...visible]]),'asset_id',[...visible]);
  return {format:MIXED_FORMAT,id,title:snapshot.title,groupId:request.id,testId,
    publicationRevision:expectedRevision,opensAt,closesAt,timezone};
}

/** Called only by authenticated Owner assignTest after group/teacher scope locks. Owner receipt is external. */
export async function assignOwnerMixedInTransaction(tx,owner,teacher,request,source,input,{unified=false}={}){
  if(owner?.role!=='owner'||!tx?.personIds?.includes(owner.personId)||teacher?.role!=='teacher'||request?.status!=='active')fail('FORBIDDEN',403);
  const fields=['testId','groupId'];
  if(Object.hasOwn(input,'startsAt'))fields.push('startsAt');
  if(Object.hasOwn(input,'endsAt'))fields.push('endsAt');
  if(!closed(input,fields)||!canonicalId(input.testId)||input.groupId!==request.id||
    (fields.includes('startsAt')&&!Number.isSafeInteger(input.startsAt))||(fields.includes('endsAt')&&!Number.isSafeInteger(input.endsAt)))mixedInputError();
  const setup=await query(tx,"SELECT current_user::text AS role,current_setting('transaction_isolation') AS isolation");
  if(setup.length!==1||setup[0].role!=='ua_cabinet_stage'||setup[0].isolation!=='read committed')unavailable('db_connect');
  if(!await matchingAttemptSchemaReady(tx,{unified}))fail('MATCHING_SCHEMA_UNAVAILABLE',503,'db_connect');
  const row=need(await query(tx,`SELECT v.id::text,v.demo_id::text,v.revision::text,v.status,v.published_snapshot,d.subject_id`+
    await ownerScope(tx)+' FOR UPDATE OF v',[input.testId,source.personId,source.approvedSubjectIds]));
  const subjectId=request.actorSubjectId??request.subject_id;
  if(!teacher.approvedSubjectIds.includes(subjectId))fail('NOT_FOUND',404);
  const revision=Number(row.revision);
  const snapshot=validateMixedAssignmentPublication(row,subjectId,revision);
  if((await existingMixedAssignment(tx,request.id,row.demo_id)).length)fail('ASSIGNMENT_CONFLICT',409);
  return insertMixedAssignment(tx,source,request,row,snapshot,revision,input.startsAt,input.endsAt);
}

/** Read only the immutable published version selected by an already scoped assignment. */
// A published snapshot is written once, from a draft, and never changes under the same revision. So its checked,
// frozen form is kept per Worker and every answer no longer re-validates the whole test. The row is still read
// each time, so an archived or missing version is refused exactly as before.
const checkedPublications=new Map();
export async function readMatchingPublicationForAttempt(tx,pin){
  const key=pin.versionId+'/'+pin.demoId+'/'+pin.revision, cached=checkedPublications.get(key);
  const rows=await query(tx,`SELECT ${cached?'1 AS ok':'published_snapshot'} FROM ua_private.test_versions
    WHERE id=$1 AND demo_id=$2 AND revision=$3 AND status='published'`,[pin.versionId,pin.demoId,pin.revision]);
  if(rows.length!==1)unavailable('draft_read',{testId:pin.versionId});
  if(cached)return cached;
  const stored=rows[0].published_snapshot;
  const validators={individualEnabled:false,allowWritten:true,validateOrdinary:q=>validate('QuestionWrite',{...q,expected_revision:0}),
    validateBlock:privateMixedBlock,validateFormula:mixedFormula,ownsAsset:()=>true};
  try{
    mixedTree(stored,()=>unavailable('question_format',{testId:pin.versionId}),()=>unavailable('question_format',{testId:pin.versionId}),true);
    if(mixedBytes(stored)>MIXED_BYTES+4096)unavailable('question_format',{testId:pin.versionId});
    const checked={snapshot:readMixedExamPublication(stored,pin,validators),validators};
    if(checkedPublications.size>=20)checkedPublications.delete(checkedPublications.keys().next().value);
    checkedPublications.set(key,checked);
    return checked;
  }catch{return unavailable('question_format',{testId:pin.versionId});}
}
