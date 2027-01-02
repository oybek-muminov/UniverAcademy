import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { createCabinetApi } from '../../runtime/teacher-cabinet-api.mjs';
import { createCluster, createServiceLogin } from './cluster.mjs';
import { ownerParty, party, provisionStaff, provisionStudent, testClerk } from './credentials.mjs';
import { apiOrigin, good, rejected, routes, studentOrigin } from './requests.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The whole 3.1 story over HTTP with group-teachers/001 installed: a physics teacher opens a group
// (no subject is asked), the Owner attaches a mathematics teacher, both give their own subject's
// test to the same group, the student solves both, and each teacher sees only their own results.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const plainTest = title => {
  const options = ['1', '2', '3', '4'].map(markdown => ({ id: randomUUID(), blocks: [{ type: 'text', markdown }] }));
  return { title, duration_seconds: 300, questions: [{ id: randomUUID(), position: 1, expected_revision: 0, prompt_blocks: [{ type: 'text', markdown: '2+2?' }],
    options, correct_option_id: options[3].id, explanation_blocks: [] }] };
};
async function bad(reply, status, code) {
  const r = await reply, body = await r.json();
  assert.equal(r.status, status, JSON.stringify(body));
  if (code) assert.equal(body.error?.code, code, JSON.stringify(body));
}

test('open group candidate uses restricted cabinet role and defaults private', { timeout: 240000 }, async t => {
  const cluster = await createCluster(), db = cluster.admin;
  let pool;
  t.after(async () => { try { await pool?.end(); } finally { await cluster.close(); } });
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db, 'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for (const table of ['group_requests', 'test_owners', 'media', 'assignment_media', 'invites', 'redemptions', 'private_starts', 'invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.' + table + ' OWNER TO ua_owner');
  await db.query(await migration('teacher-staging/draft-edit/001_up.sql'));
  await db.query(await migration('teacher-staging/delete-archive/001_up.sql'));
  await db.query(await migration('teacher-staging/delete-archive/002_up.sql'));
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  await db.query(`CREATE ROLE managed_operator NOLOGIN BYPASSRLS NOSUPERUSER NOINHERIT;
    GRANT pg_read_all_data TO managed_operator WITH INHERIT TRUE,SET FALSE;
    GRANT ua_owner,ua_access_locator_owner,ua_deletion_executor TO managed_operator WITH ADMIN TRUE,INHERIT FALSE,SET FALSE`);
  const asOperator = async file => {
    await db.query('SET SESSION AUTHORIZATION managed_operator');
    try { await db.query(await migration(file)); } finally { await db.query('RESET SESSION AUTHORIZATION'); }
  };
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql',
    'owner-staff/001_up.sql', 'group-supervisor/001_up.sql', 'group-teachers/001_up.sql']) await asOperator(file);

  const login = await createServiceLogin(cluster, 'qa_open_groups', [
    { role: 'ua_api_login', inherit: true, set: false }, { role: 'ua_cabinet_stage', inherit: false, set: true }]);
  pool = new pg.Pool({ connectionString: login, max: 4 });
  let statements;
  pool.on('connect',client=>{
    const query=client.query.bind(client);
    client.query=(sql,...args)=>{
      statements?.push(typeof sql==='string'?sql:sql.text);
      return query(sql,...args);
    };
  });
  async function measure(request){
    statements=[];
    try{return {data:await good(request()),sql:statements};}
    finally{statements=undefined;}
  }
  const clerk = await testClerk();
  const createApi = (openGroupsEnabled=false) => createCabinetApi({ enabled: true, pool, teacherOrigin: party, ownerOrigin: ownerParty, studentOrigin, apiOrigin,
    verifier: clerk.verifier, liveness: clerk.liveness, allowLegacyTelegram: false,openGroupsEnabled,earlyCloseEnabled:true }, async () => { throw new Error('no media'); });
  const api=createApi(true);

  const owner = await provisionStaff(db, 'Loyiha egasi', 'owner');
  const a = await provisionStaff(db, 'Fizika A', 'teacher');
  const b = await provisionStaff(db, 'Matematika B', 'teacher');
  await db.query("INSERT INTO ua_cabinet.subjects(id,title) VALUES('math','Matematika') ON CONFLICT DO NOTHING");
  await db.query("UPDATE ua_private.teacher_subject_approvals SET subject_id='math' WHERE person_id=$1", [b.id]);
  await db.query("UPDATE ua_private.staff_subject_scope SET subject_id='math' WHERE person_id=$1", [b.id]);
  const pupil = await provisionStudent(db, 'Talaba', '0101000091', 712300091, { clerk });
  const second = await provisionStudent(db, 'Ikkinchi', '0101000092', 712300092, { clerk });
  const third = await provisionStudent(db, 'Uchinchi', '0101000093', 712300093, { clerk });
  const ega = routes(api, 'owner', await clerk.sign(owner.subject, { azp: ownerParty }));
  const ta = routes(api, 'teacher', await clerk.sign(a.subject));
  const tb = routes(api, 'teacher', await clerk.sign(b.subject));
  const student = routes(api, 'student', pupil.token);
  const late = routes(api, 'student', second.token);
  const other = routes(api, 'student', third.token);
  const group = await good(ta.command('createGroup', { name:'A group' }));
  const group2 = await good(ta.command('createGroup', { name:'B group' }));

  await t.test('migration absent and default option off have no endpoint or control',async()=>{
    await bad(student.call('open-groups'),404);
    assert.equal((await good(student.dashboard())).openGroupsEnabled,undefined);
    await asOperator('open-groups/001_up.sql');
    assert.equal((await good(student.dashboard())).openGroupsEnabled,undefined);
    await asOperator('assignment-early-close/001_up.sql');
    const disabled=routes(createApi(false),'student',pupil.token);
    await bad(disabled.call('open-groups'),404);
    assert.equal((await good(disabled.dashboard())).openGroupsEnabled,undefined);
    assert.equal((await good(student.dashboard())).openGroupsEnabled,true);
    assert.deepEqual(await good(student.call('open-groups')),{groups:[],nextAfter:null});
    await bad(student.command('joinOpenGroup',{groupId:group.id}),404);
    const [privilege]=(await db.query("SELECT has_column_privilege('ua_cabinet_stage','ua_cabinet.group_requests','self_join_open','UPDATE') AS stage_update,has_column_privilege('ua_cabinet_stage','ua_cabinet.group_requests','name','UPDATE') AS name_update,has_column_privilege('ua_cabinet_delivery','ua_cabinet.group_requests','self_join_open','UPDATE') AS delivery_update")).rows;
    assert.deepEqual(privilege,{stage_update:true,name_update:false,delivery_update:false});
  });
  await t.test('the supervisor and Owner toggle existing groups; ordinary subject teacher cannot',async()=>{
    await good(ega.command('attachGroupTeacher',{groupId:group.id,teacherId:b.id}));
    await bad(tb.command('setGroupJoinOpen',{groupId:group.id,open:true}),403,'NOT_GROUP_SUPERVISOR');
    await bad(ta.command('setGroupJoinOpen',{groupId:group.id,open:'true'}),422);
    const commandKey=randomUUID();
    const opened=await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:true},commandKey));
    assert.deepEqual(opened,{id:group.id,open:true});
    assert.deepEqual(await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:true},commandKey)),opened);
    await bad(ta.command('setGroupJoinOpen',{groupId:group.id,open:false},commandKey),409,'IDEMPOTENCY_CONFLICT');
    assert.equal((await good(ta.dashboard())).groups.find(g=>g.id===group.id).selfJoinOpen,true);
    assert.equal((await good(tb.dashboard())).groups.find(g=>g.id===group.id).selfJoinOpen,undefined);
    assert.equal((await good(ega.call('snapshot'))).groups.find(g=>g.id===group.id).selfJoinOpen,true);
    assert.deepEqual(await good(ega.command('setGroupJoinOpen',{groupId:group2.id,open:true})),{id:group2.id,open:true});
    const listing=await good(student.call('open-groups'));
    assert.equal(listing.groups.length,2);
    const row=listing.groups.find(g=>g.id===group.id);
    assert.deepEqual(Object.keys(row).sort(),['id','memberCount','name','subjects','teachers']);
    assert.equal(row.memberCount,0);
    assert.deepEqual(row.subjects.map(s=>s.id).sort(),['math','physics']);
    assert.ok(row.teachers.every(t=>Object.keys(t).sort().join(',')==='name,subjectId'));
    assert.equal((await good(student.call('open-groups?after='+listing.groups[0].id))).groups.length,1);
    await bad(student.command('setGroupJoinOpen',{groupId:group.id,open:true}),404);
    await bad(student.command('joinOpenGroup',{groupId:group.id,studentId:second.id}),422);
  });
  await t.test('optional group descriptions are role-scoped plain text and old clients preserve them',async()=>{
    assert.equal((await good(ta.dashboard())).groups.find(g=>g.id===group.id).selfJoinDescription,undefined);
    await bad(ta.command('setGroupJoinOpen',{groupId:group.id,open:true,description:'not yet migrated'}),422);
    await asOperator('open-groups/002_up.sql');
    const [privilege]=(await db.query("SELECT has_column_privilege('ua_cabinet_stage','ua_cabinet.group_requests','self_join_description','UPDATE') AS stage_update,has_column_privilege('ua_cabinet_stage','ua_cabinet.group_requests','name','UPDATE') AS name_update,has_column_privilege('ua_cabinet_delivery','ua_cabinet.group_requests','self_join_description','UPDATE') AS delivery_update")).rows;
    assert.deepEqual(privilege,{stage_update:true,name_update:false,delivery_update:false});
    assert.equal((await good(ta.dashboard())).groups.find(g=>g.id===group.id).selfJoinDescription,'');
    assert.equal((await good(student.call('open-groups'))).groups.find(g=>g.id===group.id).description,'');
    await bad(tb.command('setGroupJoinOpen',{groupId:group.id,open:true,description:'unauthorized'}),403,'NOT_GROUP_SUPERVISOR');
    for(const description of [null,false,{},'x'.repeat(501),'😀'.repeat(251),'abc\0def'])await bad(ta.command('setGroupJoinOpen',{groupId:group.id,open:true,description}),422);
    const plain='<script>alert(1)</script>\nFizika';
    const key=randomUUID();
    const saved=await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:false,description:'  '+plain+'  '},key));
    assert.deepEqual(saved,{id:group.id,open:false,description:plain});
    assert.deepEqual(await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:false,description:'  '+plain+'  '},key)),saved);
    await bad(ta.command('setGroupJoinOpen',{groupId:group.id,open:false,description:'different'},key),409,'IDEMPOTENCY_CONFLICT');
    assert.equal((await good(ta.dashboard())).groups.find(g=>g.id===group.id).selfJoinDescription,plain);
    assert.equal((await good(tb.dashboard())).groups.find(g=>g.id===group.id).selfJoinDescription,undefined);
    assert.equal((await good(ega.call('snapshot'))).groups.find(g=>g.id===group.id).selfJoinDescription,plain);
    assert.ok(!(await good(student.call('open-groups'))).groups.some(g=>g.id===group.id));
    // Existing frontend sends only groupId and open. It must never erase the description.
    assert.deepEqual(await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:true})),{id:group.id,open:true,description:plain});
    assert.equal((await good(student.call('open-groups'))).groups.find(g=>g.id===group.id).description,plain);
    const max='x'.repeat(500); // Embedded Windows cluster uses WIN1252; excessive emoji still rejected above before SQL.
    assert.deepEqual(await good(ega.command('setGroupJoinOpen',{groupId:group.id,open:true,description:max})),{id:group.id,open:true,description:max});
    assert.equal((await good(student.call('open-groups'))).groups.find(g=>g.id===group.id).description,max);
    assert.deepEqual(await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:true,description:' '})),{id:group.id,open:true,description:''});
  });
  await t.test('adding a group costs no extra dashboard queries and keeps teacher lists scoped',async()=>{
    const admin=await provisionStaff(db,'Admin','admin');
    const staff=routes(api,'admin',await clerk.sign(admin.subject));
    const sample=async()=>{
      const teacher=await measure(()=>ta.dashboard());
      const roster=await measure(()=>staff.dashboard());
      for(const {data} of [teacher,roster]){
        assert.deepEqual(data.groups.find(g=>g.id===group.id).teachers.map(t=>t.subjectId),['math','physics']);
        assert.deepEqual(data.groups.find(g=>g.id===group2.id).teachers.map(t=>t.subjectId),['physics']);
      }
      assert.equal(teacher.sql.filter(s=>s.includes("to_regclass('ua_cabinet.assignment_early_closures')")).length,1);
      assert.equal(roster.sql.some(s=>s.includes('self_join_open')),false);
      return [teacher.sql.length,roster.sql.length];
    };
    const before=await sample();
    await good(ta.command('createGroup',{name:'Private group'}));
    assert.deepEqual(await sample(),before);
    assert.deepEqual((await good(tb.dashboard())).groups.map(g=>g.id),[group.id]);
  });
  await t.test('a join affects only the authenticated pupil, and can be retried after closing',async()=>{
    const joined=await good(student.command('joinOpenGroup',{groupId:group.id}));
    assert.equal(joined.id,group.id);assert.equal(joined.status,'active');
    await bad(student.command('joinOpenGroup',{groupId:group2.id}),409,'GROUP_MEMBERSHIP_CONFLICT');
    await bad(student.call('open-groups'),409);
    await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:false}));
    assert.equal((await good(student.command('joinOpenGroup',{groupId:group.id}))).id,group.id);
    await bad(late.command('joinOpenGroup',{groupId:group.id}),404);
    assert.equal((await good(late.dashboard())).group,null);
    assert.equal((await good(student.dashboard())).group.id,group.id);
  });
  await t.test('join and close serialize; one simultaneous target wins',async()=>{
    await good(ta.command('setGroupJoinOpen',{groupId:group.id,open:true}));
    const [x,y]=await Promise.all([late.command('joinOpenGroup',{groupId:group.id}),late.command('joinOpenGroup',{groupId:group2.id})]);
    assert.equal([x,y].filter(r=>r.ok).length,1);
    const actual=(await good(late.dashboard())).group.id;
    assert.ok([group.id,group2.id].includes(actual));
    const [join,close]=await Promise.all([other.command('joinOpenGroup',{groupId:group2.id}),ta.command('setGroupJoinOpen',{groupId:group2.id,open:false})]);
    assert.ok(close.ok);assert.ok(join.ok||join.status===404);
    assert.equal((await good(other.dashboard())).group?.id??null,join.ok?group2.id:null);
  });
  await t.test('early closure is durable and a new member gets no closed assignment grant',async()=>{
    const g=await good(ta.command('createGroup',{name:'Closure group'}));
    await good(ta.command('setGroupJoinOpen',{groupId:g.id,open:true}));
    const old=await provisionStudent(db,'Old','0101000094',712300094,{clerk});
    const newcomer=await provisionStudent(db,'New','0101000095',712300095,{clerk});
    const oldRoute=routes(api,'student',old.token),newRoute=routes(api,'student',newcomer.token);
    await good(oldRoute.command('joinOpenGroup',{groupId:g.id}));
    const d=await good(ta.command('importTest',plainTest('Closure exam')));
    await good(ta.command('publishTest',{testId:d.id}));
    const assignment=await good(ta.command('assignTest',{groupId:g.id,testId:d.id}));
    const staffBefore=(await good(ta.dashboard())).assignments.find(a=>a.id===assignment.id);
    const ownerBefore=(await good(ega.call('snapshot'))).assignments.find(a=>a.id===assignment.id);
    const overviewBefore=(await good(ega.dashboard())).overview;
    assert.equal(staffBefore.closedEarlyAt,undefined);assert.equal(ownerBefore.closedEarlyAt,undefined);
    const attempt=await good(oldRoute.command('startAttempt',{assignmentId:assignment.id}));
    const q=attempt.questions[0];
    const answer=await measure(()=>oldRoute.command('saveAnswer',{attemptId:attempt.id,questionId:q.id,
      optionId:q.options[0].id,expectedRevision:0}));
    assert.equal(answer.sql.some(s=>s.includes('assignment_early_closures')),false);
    await good(oldRoute.command('submitAttempt',{attemptId:attempt.id}));
    const marker=await db.query('SELECT closed_at_ms FROM ua_cabinet.assignment_early_closures WHERE assignment_id=$1',[assignment.id]);
    assert.equal(marker.rowCount,1);
    const at=Number(marker.rows[0].closed_at_ms);
    const staffAfter=(await good(ta.dashboard())).assignments.find(a=>a.id===assignment.id);
    const ownerAfter=(await good(ega.call('snapshot'))).assignments.find(a=>a.id===assignment.id);
    const overviewAfter=(await good(ega.dashboard())).overview;
    assert.deepEqual(staffAfter,{...staffBefore,closedEarlyAt:at});
    assert.deepEqual(ownerAfter,{...ownerBefore,closedEarlyAt:at});
    assert.equal(overviewAfter.openAssignments,overviewBefore.openAssignments-1);
    assert.equal(overviewAfter.groupsWithoutUpcomingAssignment,overviewBefore.groupsWithoutUpcomingAssignment+1);
    const oldHome=await good(oldRoute.dashboard());
    assert.equal(oldHome.assignments.find(a=>a.id===assignment.id).status,'submitted');
    assert.equal(oldHome.assignments.find(a=>a.id===assignment.id).closesAt,assignment.closesAt);
    assert.equal(oldHome.results.find(r=>r.attemptId===attempt.id).analysisAvailable,undefined);
    assert.equal((await good(newRoute.command('joinOpenGroup',{groupId:g.id}))).openTestsGranted,0);
    assert.equal((await db.query('SELECT 1 FROM ua_private.grants WHERE person_id=$1 AND assignment_id=$2',[newcomer.id,assignment.id])).rowCount,0);
    assert.equal((await db.query('SELECT closed_at_ms FROM ua_cabinet.assignment_early_closures WHERE assignment_id=$1',[assignment.id])).rows[0].closed_at_ms,marker.rows[0].closed_at_ms);
    const saved=(await db.query('SELECT exact_result FROM ua_private.ordinary_results WHERE attempt_id=$1',[attempt.id])).rows;
    assert.equal((await good(ta.command('deleteGroup',{groupId:g.id}))).outcome,'archived');
    assert.equal((await good(newRoute.dashboard())).group,null);
    assert.ok(!(await good(newRoute.call('open-groups'))).groups.some(row=>row.id===g.id));
    await bad(newRoute.command('joinOpenGroup',{groupId:g.id}),409,'GROUP_ARCHIVED');
    assert.deepEqual((await db.query('SELECT exact_result FROM ua_private.ordinary_results WHERE attempt_id=$1',[attempt.id])).rows,saved);
  });
  await t.test('previous grant epochs and submitted results are not rewritten on a rejoin',async()=>{
    const g=await good(ta.command('createGroup',{name:'Rejoin group'}));
    await good(ta.command('setGroupJoinOpen',{groupId:g.id,open:true}));
    const users=[]; // provisioning is sequential on the same admin connection
    for(let i=0;i<3;i++)users.push(await provisionStudent(db,'Replay'+i,'010100010'+i,712300100+i,{clerk}));
    const members=users.map(u=>routes(api,'student',u.token));
    for(const student of members)await good(student.command('joinOpenGroup',{groupId:g.id}));
    const d=await good(ta.command('importTest',plainTest('Rejoin exam')));
    await good(ta.command('publishTest',{testId:d.id}));
    const assignment=await good(ta.command('assignTest',{groupId:g.id,testId:d.id}));
    const attempt=await good(members[0].command('startAttempt',{assignmentId:assignment.id}));
    await good(members[0].command('submitAttempt',{attemptId:attempt.id}));
    const grants=async()=> (await db.query('SELECT person_id,grant_epoch FROM ua_private.grants WHERE assignment_id=$1 ORDER BY person_id',[assignment.id])).rows;
    const result=async()=> (await db.query('SELECT exact_result FROM ua_private.ordinary_results WHERE attempt_id=$1',[attempt.id])).rows;
    const before=await grants(),previousResult=await result();
    for(const i of [0,1]){
      await good(ta.command('removeMember',{groupId:g.id,univeracademy_id:users[i].cabinetId}));
      await good(members[i].command('joinOpenGroup',{groupId:g.id}));
      // Existing behavior is intentionally not changed: stale epochs do not restore exam access.
      await bad(members[i].command('startAttempt',{assignmentId:assignment.id}),403,'EXAM_ACCESS_REVOKED');
    }
    assert.deepEqual(await grants(),before);
    assert.deepEqual(await result(),previousResult);
  });
  await t.test('concurrent last submit versus first join has a single admission outcome',async()=>{
    const g=await good(ta.command('createGroup',{name:'Racing closure group'}));
    await good(ta.command('setGroupJoinOpen',{groupId:g.id,open:true}));
    const old=await provisionStudent(db,'Racer','0101000111',712300111,{clerk});
    const newcomer=await provisionStudent(db,'RacerTwo','0101000112',712300112,{clerk});
    const oldRoute=routes(api,'student',old.token),newRoute=routes(api,'student',newcomer.token);
    await good(oldRoute.command('joinOpenGroup',{groupId:g.id}));
    const d=await good(ta.command('importTest',plainTest('Racing exam')));
    await good(ta.command('publishTest',{testId:d.id}));
    const assignment=await good(ta.command('assignTest',{groupId:g.id,testId:d.id}));
    const attempt=await good(oldRoute.command('startAttempt',{assignmentId:assignment.id}));
    const submitKey=randomUUID();
    const [joined,submitted]=await Promise.all([newRoute.command('joinOpenGroup',{groupId:g.id}),oldRoute.command('submitAttempt',{attemptId:attempt.id},submitKey)]);
    assert.ok(joined.ok,await joined.clone().text());
    if(!submitted.ok){
      assert.equal(submitted.status,409,await submitted.clone().text());
      assert.equal((await submitted.json()).error?.code,'MEMBERSHIP_BUSY');
      await good(oldRoute.command('submitAttempt',{attemptId:attempt.id},submitKey));
    }
    const marker=(await db.query('SELECT 1 FROM ua_cabinet.assignment_early_closures WHERE assignment_id=$1',[assignment.id])).rowCount;
    const grant=(await db.query('SELECT 1 FROM ua_private.grants WHERE person_id=$1 AND assignment_id=$2',[newcomer.id,assignment.id])).rowCount;
    assert.equal(marker+grant,1);
    assert.equal((await joined.json()).data.openTestsGranted,grant);
    if(grant===1)await good(newRoute.command('startAttempt',{assignmentId:assignment.id}));
    else await bad(newRoute.command('startAttempt',{assignmentId:assignment.id}),404);
  });
  await t.test('archiving or deleting an open group prevents self-join',async()=>{
    const g=await good(ta.command('createGroup',{name:'Retiring group'}));
    await good(ta.command('setGroupJoinOpen',{groupId:g.id,open:true}));
    const newcomer=await provisionStudent(db,'RacerThree','0101000113',712300113,{clerk});
    const newRoute=routes(api,'student',newcomer.token);
    const [joined,retired]=await Promise.all([newRoute.command('joinOpenGroup',{groupId:g.id}),ta.command('deleteGroup',{groupId:g.id})]);
    // The existing deletion path either serializes after the learner joins (releasing membership) or wins first.
    assert.ok(retired.ok || retired.status===409);
    if(!retired.ok)await good(ta.command('deleteGroup',{groupId:g.id}));
    if(!joined.ok)assert.ok([404,409].includes(joined.status));
    assert.equal((await good(newRoute.dashboard())).group,null);
    assert.ok(!(await good(newRoute.call('open-groups'))).groups.some(row=>row.id===g.id));
    await bad(newRoute.command('joinOpenGroup',{groupId:g.id}),404);
  });
  await t.test('first join grants only current and scheduled noncancelled assignments',async()=>{
    const g=await good(ta.command('createGroup',{name:'Window group'}));
    await good(ta.command('setGroupJoinOpen',{groupId:g.id,open:true}));
    const old=await provisionStudent(db,'Existing','0101000114',712300114,{clerk});
    const newcomer=await provisionStudent(db,'Fresh','0101000115',712300115,{clerk});
    await good(routes(api,'student',old.token).command('joinOpenGroup',{groupId:g.id}));
    const assigned=[];
    for(const title of ['Current','Scheduled','Boundary','Cancelled']){
      const d=await good(ta.command('importTest',plainTest(title)));
      await good(ta.command('publishTest',{testId:d.id}));
      assigned.push(await good(ta.command('assignTest',{groupId:g.id,testId:d.id,...(title==='Scheduled'?{startsAt:Date.now()+60_000}:{})})));
    }
    // Native fixture only: make existing persisted records expire/cancel.
    await db.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
    try {
      await db.query("UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb(floor(extract(epoch FROM clock_timestamp())*1000)::bigint)) WHERE id=$1",[assigned[2].id]);
      await db.query("UPDATE ua_private.assignments SET record=jsonb_set(record,'{cancelled}','true'::jsonb) WHERE id=$1",[assigned[3].id]);
    } finally {await db.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');}
    const r=routes(api,'student',newcomer.token);
    assert.equal((await good(r.command('joinOpenGroup',{groupId:g.id}))).openTestsGranted,2);
    const roster=(await db.query('SELECT assignment_id FROM ua_private.grants WHERE person_id=$1 ORDER BY assignment_id',[newcomer.id])).rows;
    assert.deepEqual(roster.map(row=>row.assignment_id),[assigned[0].id,assigned[1].id].sort());
    const home=await good(r.dashboard());
    assert.equal(home.assignments.find(a=>a.id===assigned[1].id).status,'scheduled');
    await bad(r.command('startAttempt',{assignmentId:assigned[1].id}),409);
  });
  await t.test('rollback hides controls without changing membership',async()=>{
    const before=(await good(student.dashboard())).group;
    await asOperator('open-groups/002_down.sql');
    assert.equal((await good(student.dashboard())).openGroupsEnabled,true);
    assert.equal((await good(ta.dashboard())).groups.find(g=>g.id===group.id).selfJoinDescription,undefined);
    await asOperator('open-groups/001_down.sql');
    assert.equal((await good(student.dashboard())).openGroupsEnabled,undefined);
    assert.deepEqual((await good(student.dashboard())).group,before);
    await bad(other.call('open-groups'),404);
  });
});
