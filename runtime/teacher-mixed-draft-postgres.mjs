import {createHash} from 'node:crypto';
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const type='mixed-v1';
const sha=s=>createHash('sha256').update(s).digest('hex');
const canonical=value=>JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
const query=async(tx,text,values=[]) => (await tx.client.query({text,values})).rows;
const number=value=>{
  if(typeof value!=='string' || !/^(?:0|[1-9][0-9]*)$/.test(value) ||
    !Number.isSafeInteger(Number(value)) || String(Number(value))!==value) fail('SERVICE_UNAVAILABLE',503,'draft_read');
  return Number(value);
};
const summary=(id,revision)=>({format:type,id,revision});

/**
 * Private SQL port, never registered here. The caller supplies a frozen
 * transaction-local validateStoredDraft closure after scoped metadata locking.
 */
async function createImportedDraft(tx,{actorId,subjectId,commandKey,wire,draft}){
  const key=actorId+'/staging/importTest/mixed-v1/'+sha(commandKey);
  const digest=sha(canonical({format:type,subjectId,draft}));
  await query(tx,'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ua.teacher.mixed-receipt:'+key]);
  const prior=await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actorId,key]);
  if(prior.length>1)fail('RESPONSE_INVARIANT_FAILED',500);
  if(prior.length){
    if(prior[0].payload!==digest)fail('IDEMPOTENCY_CONFLICT',409);
    return {kind:'replay',result:prior[0].response};
  }
  const same=(rows,field,id)=>{
    if(rows.length!==1||rows[0][field]!==id)fail('RESPONSE_INVARIANT_FAILED',500);
  };
  same(await query(tx,'INSERT INTO ua_private.demos(id,subject_id,title) VALUES($1,$2,$3) RETURNING id::text',
    [wire.demo_id,subjectId,draft.title]),'id',wire.demo_id);
  same(await query(tx,`INSERT INTO ua_private.test_versions(id,demo_id,revision,status,wire,published_snapshot)
    VALUES($1,$2,0,'draft',$3,NULL) RETURNING id::text`,[wire.id,wire.demo_id,wire]),'id',wire.id);
  same(await query(tx,'INSERT INTO ua_cabinet.test_owners(version_id,teacher_id) VALUES($1,$2) RETURNING version_id::text',
    [wire.id,actorId]),'version_id',wire.id);
  const rows=await query(tx,`INSERT INTO ua_private.draft_questions(version_id,id,position,record)
    SELECT $1,(v->>'id')::uuid,(v->>'position')::bigint,v->'record'
    FROM jsonb_array_elements($2::jsonb) v RETURNING id::text`,[wire.id,JSON.stringify(draft.rows)]);
  const ids=new Set(draft.rows.map(row=>row.id));
  if(rows.length!==ids.size||new Set(rows.map(row=>row.id)).size!==ids.size||
    rows.some(row=>!ids.has(row.id)))fail('RESPONSE_INVARIANT_FAILED',500);
  const result=summary(wire.id,0);
  same(await query(tx,`INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms)
    VALUES($1,$2,'importTest',$3,0,$4) RETURNING command_key`,[key,actorId,wire.id,tx.now]),'command_key',key);
  same(await query(tx,`INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response)
    VALUES($1,$2,$3,$4) RETURNING key`,[actorId,key,digest,result]),'key',key);
  return {kind:'fresh',result};
}
async function changeMatching(tx,row,{action,actorId,testId,lockedRevision,expectedRevision,commandKey,group,groupId,plan,currentRows}){
  const remove=action==='removeMatching';
  const key=actorId+'/staging/'+action+'/mixed-v1/'+sha(commandKey);
  const digest=sha(canonical({format:type,testId,expectedRevision,...(remove?{groupId}:{group})}));
  await query(tx,'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ua.teacher.mixed-receipt:'+key]);
  const prior=await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actorId,key]);
  if(prior.length>1)fail('RESPONSE_INVARIANT_FAILED',500);
  if(prior.length===1){
    if(prior[0].payload!==digest)fail('IDEMPOTENCY_CONFLICT',409);
    return {kind:'replay',result:prior[0].response};
  }
  if(lockedRevision!==expectedRevision)fail('RESOURCE_REVISION_CONFLICT',409);
  let numbers;
  if(remove){
    // The version is locked. Remove only the selected last matching block, never ordinary rows.
    const deleted=await query(tx,"DELETE FROM ua_private.draft_questions q WHERE q.version_id=$1 AND q.id=$2 AND q.record->>'type'='matching' AND q.record->'version'='1'::jsonb AND q.position=(SELECT max(p.position) FROM ua_private.draft_questions p WHERE p.version_id=$1) AND EXISTS(SELECT 1 FROM ua_private.draft_questions p WHERE p.version_id=$1 AND p.id<>$2) RETURNING q.id::text",[testId,groupId]);
    if(deleted.length!==1||deleted[0].id!==groupId)fail('MATCHING_REMOVE_UNAVAILABLE',409);
    numbers={groupId};
  }else{
    const {appendedRow,firstNumber,lastNumber}=plan(await currentRows());
    if(appendedRow?.id!==group.id)fail('RESPONSE_INVARIANT_FAILED',500);
    const inserted=await query(tx,'INSERT INTO ua_private.draft_questions(version_id,id,position,record) VALUES($1,$2,$3,$4) RETURNING id::text',[testId,appendedRow.id,appendedRow.position,appendedRow.record]);
    if(inserted.length!==1||inserted[0].id!==appendedRow.id)fail('RESPONSE_INVARIANT_FAILED',500);
    numbers={firstNumber,lastNumber};
  }
  const next=lockedRevision+1;
  const updated=await query(tx,`UPDATE ua_private.test_versions SET revision=$2,wire=$3
    WHERE id=$1 AND revision=$4 AND status='draft' AND (published_snapshot IS NULL OR published_snapshot='null'::jsonb) RETURNING id::text`,
    [testId,next,{...row.wire,revision:next},lockedRevision]);
  if(updated.length!==1||updated[0].id!==testId)fail('RESOURCE_REVISION_CONFLICT',409);
  const result={...summary(testId,next),...numbers};
  const audit=await query(tx,`INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING command_key`,[key,actorId,action,testId,next,tx.now]);
  if(audit.length!==1||audit[0].command_key!==key)fail('RESPONSE_INVARIANT_FAILED',500);
  const receipt=await query(tx,`INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response)
    VALUES($1,$2,$3,$4) RETURNING key`,[actorId,key,digest,result]);
  if(receipt.length!==1||receipt[0].key!==key)fail('RESPONSE_INVARIANT_FAILED',500);
  return {kind:'fresh',result};
}
export function createMixedDraftPostgresPort() {
  return async function run({action,tx,actorId,testId,subjectId,lockedRevision,commandKey,expectedRevision,draft,validateStoredDraft,wire:importWire,group,groupId,plan,unified=false}) {
    if(!tx?.personIds?.includes(actorId) || !['readDraft','updateDraft','importTest','appendMatching','removeMatching'].includes(action)) fail('FORBIDDEN',403);
    const unavailable=(stage='server_config',context)=>fail('SERVICE_UNAVAILABLE',503,stage,context);
    const mode=await query(tx,"SELECT current_user::text AS role,current_setting('transaction_isolation') AS isolation");
    if(mode.length!==1 || mode[0].role!=='ua_cabinet_stage' || mode[0].isolation!=='read committed') unavailable('db_connect',{testId});
    if(action==='importTest')return createImportedDraft(tx,{actorId,subjectId,commandKey,wire:importWire,draft});
    if(action!=='removeMatching'&&typeof (action==='appendMatching'?plan:validateStoredDraft)!=='function') unavailable();
    // The caller's current approved scope and version lock are prerequisites.
    // Repeat the bound metadata check, never perform a raw lookup by version alone.
    const metadata=await query(tx,`SELECT v.id::text,v.revision::text,v.status,v.wire,d.subject_id,d.title
      FROM ua_private.test_versions v JOIN ua_cabinet.test_owners o ON o.version_id=v.id
      JOIN ua_private.demos d ON d.id=v.demo_id
      WHERE v.id=$1 AND o.teacher_id=$2 AND d.subject_id=$3 AND v.status='draft'
      AND (v.published_snapshot IS NULL OR v.published_snapshot='null'::jsonb) AND NOT EXISTS(SELECT 1 FROM ua_cabinet.test_archive a WHERE a.version_id=v.id)
      FOR UPDATE OF v`,[testId,actorId,subjectId]);
    if(metadata.length!==1) fail('NOT_FOUND',404);
    const row=metadata[0];
    if(row.id!==testId || row.subject_id!==subjectId || number(row.revision)!==lockedRevision ||
      row.wire?.id!==testId || row.wire.revision!==lockedRevision || row.wire.status!=='draft')
      fail('RESPONSE_INVARIANT_FAILED',500);
    const currentRows=async(limit=null)=> (await query(tx,`SELECT id::text,position::text,record
      FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position${limit===200?' LIMIT 200':''}`,[testId]))
      .map(q=>({id:q.id,position:number(q.position),record:q.record}));
    if(['appendMatching','removeMatching'].includes(action))return changeMatching(tx,row,{action,actorId,testId,lockedRevision,expectedRevision,commandKey,group,groupId,plan,
      currentRows:()=>currentRows(200)});
    const authored=async()=> {
      const value={title:row.title,duration_seconds:row.wire.duration_seconds,
        instructions_blocks:row.wire.instructions_blocks,grading_config:row.wire.grading_config,rows:await currentRows()};
      try { return validateStoredDraft(value); }
      catch { return unavailable('question_format',{testId}); }
    };
    if(action==='readDraft') return {...summary(testId,lockedRevision),draft:await authored()};

    // Incoming update data was canonicalized by the trusted command boundary.
    const checked=draft;
    const before=await authored(); // Do not replay or replace corrupt stored rows.
    const key=actorId+'/staging/updateDraft/mixed-v1/'+sha(commandKey);
    const digest=sha(canonical({format:type,testId,expectedRevision,draft:checked}));
    await query(tx,'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ua.teacher.mixed-receipt:'+key]);
    const prior=await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actorId,key]);
    if(prior.length>1) fail('RESPONSE_INVARIANT_FAILED',500);
    if(prior.length===1) {
      if(prior[0].payload!==digest) fail('IDEMPOTENCY_CONFLICT',409);
      return {kind:'replay',result:prior[0].response};
    }
    if(lockedRevision!==expectedRevision) fail('RESOURCE_REVISION_CONFLICT',409);
    // Titles belong to the demo, so lock it before renaming and refuse shared siblings.
    if(checked.title!==row.title){
      if(!unified)fail('DEMO_TITLE_SHARED',409);
      const demoId=row.wire.demo_id;
      const demo=await query(tx,'SELECT id FROM ua_private.demos WHERE id=$1 FOR UPDATE',[demoId]);
      if(demo.length!==1)fail('DEMO_TITLE_SHARED',409);
      const update=await query(tx,'UPDATE ua_private.demos d SET title=$2 WHERE d.id=$1 AND NOT EXISTS (SELECT 1 FROM ua_private.test_versions v WHERE v.demo_id=d.id AND v.id<>$3) RETURNING id',[demoId,checked.title,testId]);
      if(update.length!==1)fail('DEMO_TITLE_SHARED',409);
    }
    const next=lockedRevision+1;
    if(!Number.isSafeInteger(next)) fail('RESPONSE_INVARIANT_FAILED',500);
    const wire={...row.wire,revision:next,duration_seconds:checked.duration_seconds,
      instructions_blocks:checked.instructions_blocks,grading_config:checked.grading_config};
    const updated=await query(tx,`UPDATE ua_private.test_versions SET revision=$2,wire=$3
      WHERE id=$1 AND revision=$4 AND status='draft' AND (published_snapshot IS NULL OR published_snapshot='null'::jsonb) RETURNING id::text`,
      [testId,next,wire,lockedRevision]);
    if(updated.length!==1 || updated[0].id!==testId) fail('RESOURCE_REVISION_CONFLICT',409);
    const beforeById=new Map(before.rows.map(q=>[q.id,q]));
    const afterById=new Map(checked.rows.map(q=>[q.id,q]));
    const difference=(entries,other)=>entries.filter(q=>!other.has(q.id)||canonical(q)!==canonical(other.get(q.id)));
    const toDelete=unified?difference(before.rows,afterById):before.rows;
    const toInsert=unified?difference(checked.rows,beforeById):checked.rows;
    const oldIds=new Set(toDelete.map(q=>q.id));
    const removed=unified?(oldIds.size?await query(tx,'DELETE FROM ua_private.draft_questions WHERE version_id=$1 AND id=ANY($2::uuid[]) RETURNING id::text',[testId,[...oldIds]]):[]):
      await query(tx,'DELETE FROM ua_private.draft_questions WHERE version_id=$1 RETURNING id::text',[testId]);
    if(removed.length!==oldIds.size || new Set(removed.map(q=>q.id)).size!==oldIds.size ||
      removed.some(q=>!oldIds.has(q.id))) fail('RESOURCE_REVISION_CONFLICT',409);
    const inserted=toInsert.length?await query(tx,`INSERT INTO ua_private.draft_questions(version_id,id,position,record)
      SELECT $1,(v->>'id')::uuid,(v->>'position')::bigint,v->'record'
      FROM jsonb_array_elements($2::jsonb) v RETURNING id::text`,[testId,JSON.stringify(toInsert)]):[];
    const newIds=new Set(toInsert.map(q=>q.id));
    if(inserted.length!==newIds.size || new Set(inserted.map(q=>q.id)).size!==newIds.size ||
      inserted.some(q=>!newIds.has(q.id))) fail('RESPONSE_INVARIANT_FAILED',500);
    const result=summary(testId,next);
    // The receipt and its audit record are linked by deferred constraints.
    const audit=await query(tx,`INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING command_key`,[key,actorId,'updateDraft',testId,next,tx.now]);
    if(audit.length!==1 || audit[0].command_key!==key) fail('RESPONSE_INVARIANT_FAILED',500);
    const receipt=await query(tx,`INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response)
      VALUES($1,$2,$3,$4) RETURNING key`,[actorId,key,digest,result]);
    if(receipt.length!==1 || receipt[0].key!==key) fail('RESPONSE_INVARIANT_FAILED',500);
    return {kind:'fresh',result};
  };
}
