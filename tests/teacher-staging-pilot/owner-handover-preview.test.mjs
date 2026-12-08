import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {PGlite} from '../account-deletion/tooling/node_modules/@electric-sql/pglite/dist/index.js';
import {previewGroupTransfer,previewTeacherRevocation} from '../../runtime/owner-handover-preview.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,source,dest,wrong,group,assignment,attempt,student,pending]=[1,2,3,4,5,6,7,8,9].map(id);
const sq=s=>"'"+s+"'";
const db=new PGlite();
const tx={client:db,personIds:[owner]};
const transfer=()=>previewGroupTransfer(tx,owner,group,dest);
const revoke=(teacher=source)=>previewTeacherRevocation(tx,owner,teacher);

before(async()=>{
  await db.waitReady;
  await db.exec(`CREATE SCHEMA ua_private; CREATE SCHEMA ua_cabinet;
  CREATE TABLE ua_private.people_registration(id uuid PRIMARY KEY, enabled boolean, roles text[], profile jsonb);
  CREATE TABLE ua_private.staff_access(person_id uuid PRIMARY KEY, approved boolean, all_groups boolean, all_subjects boolean);
  CREATE TABLE ua_private.staff_audit(actor_id uuid,target_id uuid,action text);
  CREATE TABLE ua_private.groups(id uuid PRIMARY KEY, revision bigint,status text);
  CREATE TABLE ua_cabinet.group_requests(id uuid PRIMARY KEY, active_group_id uuid, teacher_id uuid, subject_id text, name text);
  CREATE TABLE ua_private.staff_group_scope(person_id uuid,group_id uuid,revoked_at_ms bigint);
  CREATE TABLE ua_private.staff_subject_scope(person_id uuid,subject_id text,revoked_at_ms bigint);
  CREATE TABLE ua_private.teacher_subject_approvals(person_id uuid,subject_id text,approved boolean,revoked_at_ms bigint);
  CREATE TABLE ua_private.assignments(id uuid PRIMARY KEY, group_id uuid,record jsonb);
  CREATE TABLE ua_private.attempts(id uuid PRIMARY KEY,assignment_id uuid,person_id uuid,body jsonb);
  CREATE TABLE ua_private.exam_series(current_attempt_id uuid,person_id uuid);
  INSERT INTO ua_private.people_registration VALUES
    (${sq(owner)},true,ARRAY['owner'],'{}'),(${sq(source)},true,ARRAY['teacher'],'{}'),
    (${sq(dest)},true,ARRAY['teacher'],'{"first_name":"Ali","last_name":"Ustoz"}'),
    (${sq(wrong)},true,ARRAY['teacher'],'{}');
  INSERT INTO ua_private.staff_access SELECT id,true,false,false FROM ua_private.people_registration;
  INSERT INTO ua_private.groups VALUES (${sq(group)},9223372036854775806,'active');
  INSERT INTO ua_cabinet.group_requests VALUES (${sq(group)},${sq(group)},${sq(source)},'physics','7-A');
  INSERT INTO ua_private.staff_group_scope VALUES (${sq(source)},${sq(group)},NULL);
  INSERT INTO ua_private.staff_subject_scope VALUES (${sq(dest)},'physics',NULL),(${sq(wrong)},'math',NULL);
  INSERT INTO ua_private.teacher_subject_approvals VALUES (${sq(dest)},'physics',true,NULL),(${sq(wrong)},'math',true,NULL);`);
});
after(()=>db.close());
async function withRows(fn){
  await db.exec('BEGIN');
  try{await fn();}finally{await db.exec('ROLLBACK');}
}
const reason=(code)=>({code});

test('signed-in approved owner gets only group metadata and destination in a read-only transaction',async()=>{
  await db.exec('BEGIN READ ONLY');
  try{
    assert.deepEqual(await transfer(),{group:{id:group,name:'7-A',subjectId:'physics',sourceTeacherId:source,revision:'9223372036854775806'},
      destination:{id:dest,name:'Ali Ustoz'},eligible:true,reason:null});
  } finally {await db.exec('ROLLBACK');}
});

test('deny role mismatch, missing transaction identity, unapproved owner, invalid input and absent group',async()=>{
  await assert.rejects(previewGroupTransfer({client:db,personIds:[source]},source,group,dest),reason('FORBIDDEN'));
  await assert.rejects(previewGroupTransfer({client:db,personIds:[]},owner,group,dest),reason('FORBIDDEN'));
  await assert.rejects(previewGroupTransfer(tx,owner,'bad',dest),reason('VALIDATION_ERROR'));
  await assert.rejects(previewGroupTransfer(tx,owner,id(99),dest),reason('NOT_FOUND'));
  await withRows(async()=>{
    await db.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[owner]);
    await assert.rejects(transfer(),reason('FORBIDDEN'));
    await assert.rejects(revoke(),reason('FORBIDDEN'));
  });
});

test('reject same teacher, other subject, withdrawn subject, broad access and account removal requests',async()=>{
  assert.equal((await previewGroupTransfer(tx,owner,group,source)).reason,'SAME_TEACHER');
  const bad=await previewGroupTransfer(tx,owner,group,wrong);
  assert.equal(bad.reason,'TEACHER_NOT_ELIGIBLE');
  assert.equal(bad.destination,null);
  for(const sql of [
    'UPDATE ua_private.staff_subject_scope SET revoked_at_ms=1 WHERE person_id=$1',
    'UPDATE ua_private.staff_access SET all_subjects=true WHERE person_id=$1',
    'UPDATE ua_private.people_registration SET enabled=false WHERE id=$1',
    "INSERT INTO ua_private.staff_audit VALUES ($1,$1,'requestAccountDeletion')",
  ]) await withRows(async()=>{
    await db.query(sql,[dest]);
    assert.equal((await transfer()).reason,'TEACHER_NOT_ELIGIBLE');
  });
});

test('archived group and ambiguous or withdrawn group authority are never eligible',async()=>{
  await withRows(async()=>{
    await db.query("UPDATE ua_private.groups SET status='archived' WHERE id=$1",[group]);
    assert.equal((await transfer()).reason,'GROUP_NOT_ACTIVE');
  });
  await withRows(async()=>{
    await db.query('INSERT INTO ua_private.staff_group_scope VALUES($1,$2,NULL)',[wrong,group]);
    assert.equal((await transfer()).reason,'GROUP_SCOPE_INCONSISTENT');
  });
  await withRows(async()=>{
    await db.query('UPDATE ua_private.staff_group_scope SET revoked_at_ms=1 WHERE group_id=$1',[group]);
    assert.equal((await transfer()).reason,'GROUP_SCOPE_INCONSISTENT');
  });
});

test('scheduled or malformed assignment and in-progress attempt block, completed or cancelled history does not',async()=>{
  await withRows(async()=>{
    const future=Date.now()+600_000;
    await db.query('INSERT INTO ua_private.assignments VALUES($1,$2,$3)',[assignment,group,{admission:{opensAt:future-1000,closesAt:future}}]);
    assert.equal((await transfer()).reason,'OPEN_OR_SCHEDULED_TEST');
    await db.query('UPDATE ua_private.assignments SET record=$2 WHERE id=$1',[assignment,{}]);
    assert.equal((await transfer()).reason,'OPEN_OR_SCHEDULED_TEST');
    for(const record of [
      {admission:{opensAt:future,closesAt:future-1}},
      {cancelled:'true',admission:{opensAt:future-10000,closesAt:future-9000}},
    ]){
      await db.query('UPDATE ua_private.assignments SET record=$2 WHERE id=$1',[assignment,record]);
      assert.equal((await transfer()).reason,'OPEN_OR_SCHEDULED_TEST');
    }
    await db.query('UPDATE ua_private.assignments SET record=$2 WHERE id=$1',[assignment,{cancelled:true}]);
    assert.equal((await transfer()).eligible,true);
    await db.query('INSERT INTO ua_private.attempts VALUES($1,$2,$3,$4)',[attempt,assignment,student,{status:'in_progress',deadlineAt:future}]);
    await db.query('INSERT INTO ua_private.exam_series VALUES($1,$2)',[attempt,student]);
    assert.equal((await transfer()).reason,'ACTIVE_TEST_ATTEMPT');
    await db.query('UPDATE ua_private.attempts SET body=$2 WHERE id=$1',[attempt,{status:'submitted'}]);
    assert.equal((await transfer()).eligible,true);
  });
});

test('teacher access cannot be removed before active or pending groups and historic access are resolved',async()=>{
  assert.equal((await revoke()).reason,'TEACHER_HAS_OPEN_GROUPS');
  assert.equal((await revoke(dest)).eligible,true);
  await assert.rejects(revoke(owner),reason('NOT_FOUND'));
  await withRows(async()=>{
    await db.query("UPDATE ua_private.groups SET status='archived' WHERE id=$1",[group]);
    assert.equal((await revoke()).reason,'TEACHER_HAS_ARCHIVED_GROUPS');
    await db.query("INSERT INTO ua_cabinet.group_requests VALUES ($1,NULL,$2,'physics','Pending')",[pending,source]);
    assert.equal((await revoke()).reason,'TEACHER_HAS_OPEN_GROUPS');
  });
  await withRows(async()=>{
    await db.query('INSERT INTO ua_private.staff_group_scope VALUES($1,$2,NULL)',[dest,group]);
    assert.equal((await revoke(dest)).reason,'TEACHER_SCOPE_REVIEW_REQUIRED');
  });
});
