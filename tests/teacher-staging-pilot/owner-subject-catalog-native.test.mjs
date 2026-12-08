import {createOwnerSubjectPostgresTransactor} from '../../packages/owner-subject-catalog/postgres.mjs';
import {createOwnerMathSubjectService} from '../../packages/owner-subject-catalog/service.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import {createCluster, createServiceLogin} from './cluster.mjs';
import {provisionStaff,testClerk,ownerParty} from './credentials.mjs';
import {createRequire} from 'node:module';
import {createOwnerMathCatalogPanel} from '../../apps/mini-app/owner-entrance/owner-subject-panel.mjs';
import {createOwnerTransport} from '../../apps/mini-app/owner-entrance/owner-transport.mjs';
const {JSDOM}=createRequire(new URL('../teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
import {createOwnerSubjectClerkAuth} from '../../packages/owner-subject-catalog/clerk.mjs';

const baseline = new URL('../../supabase/migrations/teacher-staging/up.sql', import.meta.url);
const candidate = new URL('../../docs/owner-subject-catalog.review.sql', import.meta.url);
const command = 'SELECT ua_cabinet.owner_add_subject($1,$2,$3,$4) AS result';
const fault = (code,message) => e => e.code === code && (!message || e.message === message);
const one = async (db,sql,args=[]) => (await db.query(sql,args)).rows[0];

test('subject catalog review slice uses only a native synthetic fixture', {timeout:90000}, async t => {
  const cluster = await createCluster(), {admin} = cluster, clients = [];
  t.after(async () => {
    try { await Promise.allSettled(clients.map(c => c.end())); }
    finally { await cluster.close(); }
  });
  await cluster.installDeletion();
  await admin.query(await readFile(baseline,'utf8'));
  const ownerAccount = await provisionStaff(admin,'Ega','owner');
  const owner = ownerAccount.id;
  const teacherAccount = await provisionStaff(admin,'Ustoz','teacher');
  const teacher = teacherAccount.id;
  const privileges = () => one(admin,`SELECT
    (SELECT count(*)::int FROM ua_private.staff_subject_scope) AS scopes,
    (SELECT count(*)::int FROM ua_private.teacher_subject_approvals) AS approvals`);
  const before = await privileges();
  await admin.query(await readFile(candidate,'utf8'));
  const serviceUrl = await createServiceLogin(cluster,'qa_subject_gateway',[]);
  async function connect(application_name, connectionString=serviceUrl) {
    const c = new pg.Client({connectionString,application_name,connectionTimeoutMillis:5000,statement_timeout:7000});
    clients.push(c); await c.connect(); return c;
  }
  const a = await connect('subject-a'), b = await connect('subject-b');
  const revoker = await connect('subject-revoker',cluster.adminUrl);
  const k = randomUUID(), conflict = 'SUBJECT_CATALOG_KEY_CONFLICT', duplicate = 'SUBJECT_CATALOG_DUPLICATE', denied = 'SUBJECT_CATALOG_FORBIDDEN';
  const call = async (db,actor,key,id,title) => (await one(db,command,[actor,key,id,title])).result;
  async function begin(db,actor) {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    if (actor) await db.query(`SELECT set_config('ua.phase','domain',true), set_config('ua.person_id',$1,true)`,[actor]);
  }
  async function tx(db,actor,fn) {
    try { await begin(db,actor); const value = await fn(); await db.query('COMMIT'); return value; }
    catch(e) { await db.query('ROLLBACK').catch(()=>{}); throw e; }
  }
  async function waitForLock(blocker,event) {
    const end = Date.now()+3000;
    const {pid} = await one(blocker,'SELECT pg_backend_pid() AS pid');
    for (;;) {
      if (await one(admin,`SELECT 1 FROM pg_stat_activity WHERE application_name='subject-b'
        AND wait_event_type='Lock' AND ($2::text IS NULL OR wait_event=$2)
        AND $1::int=ANY(pg_blocking_pids(pid))`,[pid,event])) return;
      assert.ok(Date.now()<end,'expected subject-b to wait for the holder');
      await delay(20);
    }
  }
  assert.deepEqual(await one(admin,`SELECT
    has_function_privilege('ua_cabinet_stage','ua_cabinet.owner_add_subject(uuid,uuid,text,text)','EXECUTE') AS stage_exec,
    has_function_privilege('ua_api_login','ua_cabinet.owner_add_subject(uuid,uuid,text,text)','EXECUTE') AS api_exec,
    has_table_privilege('ua_cabinet_stage','ua_cabinet.subject_catalog','INSERT') AS stage_insert`),
    {stage_exec:false,api_exec:false,stage_insert:false});
  await admin.query('GRANT USAGE ON SCHEMA ua_cabinet TO qa_subject_gateway');
  await assert.rejects(tx(a,owner,()=>call(a,owner,k,'math','Matematika')),fault('42501'));
  await assert.rejects(a.query("INSERT INTO ua_cabinet.subject_catalog(subject_id,title) VALUES('math','Matematika')"),fault('42501'));
  // This grant and manually-set actor context exist only in this fixture.
  await admin.query('GRANT EXECUTE ON FUNCTION ua_cabinet.owner_add_subject(uuid,uuid,text,text) TO qa_subject_gateway');
  await assert.rejects(tx(a,null,()=>call(a,owner,k,'math','Matematika')),fault('42501',denied));
  await assert.rejects(tx(a,teacher,()=>call(a,teacher,k,'math','Matematika')),fault('42501',denied));
  await assert.rejects(tx(a,teacher,()=>call(a,owner,k,'math','Matematika')),fault('42501',denied));
  await admin.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[owner]);
  await assert.rejects(tx(a,owner,()=>call(a,owner,k,'math','Matematika')),fault('42501',denied));
  await admin.query('UPDATE ua_private.staff_access SET approved=true WHERE person_id=$1',[owner]);
  await admin.query('UPDATE ua_private.people SET enabled=false WHERE id=$1',[owner]);
  await assert.rejects(tx(a,owner,()=>call(a,owner,k,'math','Matematika')),fault('42501',denied));
  await admin.query('UPDATE ua_private.people SET enabled=true WHERE id=$1',[owner]);
  await assert.rejects(tx(a,owner,()=>call(a,owner,k,'mathematics','Matematika')),fault('22023','SUBJECT_CATALOG_INPUT'));
  await assert.rejects(tx(a,owner,()=>call(a,owner,k,'not-math','Matematika')),fault('22023','SUBJECT_CATALOG_INPUT'));

  await begin(revoker,null);
  await revoker.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[owner]);
  const revoked = tx(b,owner,()=>call(b,owner,k,'math','Matematika'));
  void revoked.catch(()=>{});
  try { await waitForLock(revoker,null); }
  finally { await revoker.query('COMMIT'); }
  await assert.rejects(revoked,fault('42501',denied));
  await admin.query('UPDATE ua_private.staff_access SET approved=true WHERE person_id=$1',[owner]);

  const expected = {subjectId:'math',title:'Matematika'};

  // Verify a signed synthetic Ega session against the existing Clerk verifier and
  // check the actual fixture identity/staff rows before the real catalogue write.
  // The privileged fixture reader is not the production resolver or gateway.
  const clerk=await testClerk();
  let checks=0,provisional=0;
  const auth=createOwnerSubjectClerkAuth({verifier:clerk.verifier,ownerParty,
    resolveOwner:async proof=>{
      const row=await one(admin,`SELECT p.id::text AS "personId",p.roles,p.enabled,s.approved
        FROM ua_private.clerk_identities i
        JOIN ua_private.people p ON p.id=i.person_id
        JOIN ua_private.staff_access s ON s.person_id=p.id
        WHERE i.issuer=$1 AND i.subject=$2 AND i.enabled`,[proof.issuer,proof.userId]);
      return row && {personId:row.personId,role:row.roles.length===1?row.roles[0]:null,
        approved:row.approved,enabled:row.enabled};
    },
    liveness:async identity=>{
      const row=await clerk.liveness(identity);
      return ++checks===2?{...row,status:'revoked'}:row;
    }});
  const runForOwner=createOwnerMathSubjectService({enabled:true,...auth,
    transact:(_,run)=>tx(a,owner,()=>run({addForVerifiedClerk:async ({issuer,userId,actorId,commandKey,subjectId,title})=>{
      assert.equal(issuer,clerk.verifier.issuer);
      assert.equal(userId,ownerAccount.subject);
      assert.equal(actorId,owner);
      const result=await call(a,owner,commandKey,subjectId,title);
      assert.deepEqual(result,expected);
      provisional++;
      return result;
    }}))});
  const request=async subject=>({authorization:'Bearer '+await clerk.sign(subject,{azp:ownerParty}),commandKey:k,input:expected});
  await assert.rejects(runForOwner(await request(teacherAccount.subject)),{status:403});
  assert.equal(provisional,0);
  assert.equal(checks,0);
  await assert.rejects(runForOwner(await request(ownerAccount.subject)),{status:403});
  assert.equal(provisional,1);
  assert.equal(checks,2);
  const counts=()=>one(admin, "SELECT (SELECT count(*)::int FROM ua_cabinet.subject_catalog WHERE subject_id='math') AS subject_count,(SELECT count(*)::int FROM ua_cabinet.subject_catalog_add_receipt) AS receipt_count");
  assert.deepEqual(await counts(),{subject_count:0,receipt_count:0});
  await begin(a,owner);
  assert.deepEqual(await call(a,owner,k,'math','Matematika'),expected);
  const pending = tx(b,owner,()=>call(b,owner,k,'math',' matematika '));
  void pending.catch(()=>{});
  try { await waitForLock(a,'advisory'); }
  finally { await a.query('COMMIT'); }
  assert.deepEqual(await pending,expected);
  assert.deepEqual(await runForOwner(await request(ownerAccount.subject)),expected);
  assert.deepEqual(await tx(a,owner,()=>call(a,owner,k,'math','Matematika')),expected);
  await assert.rejects(tx(a,owner,()=>call(a,owner,k,'history','Tarix')),fault('23505',conflict));
  await assert.rejects(tx(a,owner,()=>call(a,owner,randomUUID(),'math','matematika')),fault('23505',duplicate));
  await assert.rejects(tx(a,owner,()=>call(a,owner,randomUUID(),'physics','Mechanika')),fault('23505',duplicate));
  await assert.rejects(tx(a,owner,()=>call(a,owner,randomUUID(),'physical','fizika')),fault('23505',duplicate));
  await begin(a,owner);
  await call(a,owner,randomUUID(),'history','Tarix');
  await a.query('ROLLBACK');
  await admin.query(`CREATE FUNCTION ua_cabinet.subject_test_break_receipt() RETURNS trigger
    LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'SYNTHETIC_RECEIPT_FAILURE'; END;$$;
    CREATE TRIGGER subject_test_break_receipt BEFORE INSERT ON ua_cabinet.subject_catalog_add_receipt
    FOR EACH ROW EXECUTE FUNCTION ua_cabinet.subject_test_break_receipt()`);
  await assert.rejects(tx(a,owner,()=>call(a,owner,randomUUID(),'history','Tarix')),fault('P0001','SYNTHETIC_RECEIPT_FAILURE'));
  await admin.query('DROP TRIGGER subject_test_break_receipt ON ua_cabinet.subject_catalog_add_receipt; DROP FUNCTION ua_cabinet.subject_test_break_receipt()');
  assert.deepEqual((await admin.query('SELECT subject_id,title FROM ua_cabinet.subject_catalog ORDER BY subject_id')).rows,
    [{subject_id:'math',title:'Matematika'},{subject_id:'physics',title:'Fizika'}]);
  assert.deepEqual((await admin.query('SELECT actor,command_key,subject_id,title FROM ua_cabinet.subject_catalog_add_receipt')).rows,
    [{actor:owner,command_key:k,subject_id:'math',title:'Matematika'}]);
  assert.deepEqual(await privileges(),before);
});

// Fixture-only gateway: verifies the real connection and transaction boundary with native PostgreSQL.
// This is not the production Clerk-to-Owner identity resolver.
test('dedicated native connection commits only a confirmed catalogue transaction', {timeout:90000}, async t=>{
  const cluster=await createCluster(),{admin}=cluster;
  t.after(()=>cluster.close());
  await admin.query(`
    CREATE SCHEMA ua_cabinet;
    CREATE ROLE ua_subject_gateway_caller NOLOGIN NOINHERIT;
    GRANT USAGE ON SCHEMA ua_cabinet TO ua_subject_gateway_caller;
    CREATE TABLE ua_cabinet.subject_port_fixture(id text PRIMARY KEY, title text NOT NULL);
    CREATE FUNCTION ua_cabinet.owner_add_subject_for_clerk(issuer text, subject text, actor uuid, receipt uuid, id text, title text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
    BEGIN
      IF issuer<>'https://clerk.stage-classroom.example.com' OR subject<>'user_fixture' THEN RAISE EXCEPTION 'Fixture mismatch'; END IF;
      IF actor IS DISTINCT FROM '00000000-0000-0000-0000-000000000002'::uuid THEN
        RAISE EXCEPTION 'SUBJECT_GATEWAY_FORBIDDEN' USING ERRCODE='42501';
      END IF;
      INSERT INTO ua_cabinet.subject_port_fixture VALUES(id,title);
      RETURN jsonb_build_object('subjectId',id,'title',title);
    END; $fixture$;
    REVOKE ALL ON FUNCTION ua_cabinet.owner_add_subject_for_clerk(text,text,uuid,uuid,text,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION ua_cabinet.owner_add_subject_for_clerk(text,text,uuid,uuid,text,text) TO ua_subject_gateway_caller;
  `);
  const url=await createServiceLogin(cluster,'ua_subject_gateway',[{role:'ua_subject_gateway_caller',inherit:false,set:true}]);
  const pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000});
  try{
    const transact=createOwnerSubjectPostgresTransactor({connect:()=>pool.connect()});
    const args={issuer:'https://clerk.stage-classroom.example.com',userId:'user_fixture',actorId:'00000000-0000-0000-0000-000000000002',commandKey:randomUUID(),subjectId:'math',title:'Matematika'};
    const rows=async()=>(await admin.query('SELECT id,title FROM ua_cabinet.subject_port_fixture')).rows;
    await assert.rejects(pool.query('SELECT * FROM ua_cabinet.subject_port_fixture'),{code:'42501'});
    await assert.rejects(transact(undefined,p=>p.addForVerifiedClerk({...args,actorId:randomUUID()})),
      {code:'42501',message:'SUBJECT_GATEWAY_FORBIDDEN'});
    assert.deepEqual(await rows(),[]);
    const simulatedDenial=new Error('fixture session ended before commit');
    await assert.rejects(transact(undefined,async p=>{await p.addForVerifiedClerk(args);throw simulatedDenial;}),simulatedDenial);
    assert.deepEqual(await rows(),[]);
    const clerk=await testClerk();
    const identity={generation:1,userId:args.userId};
    const signal=new AbortController().signal;
    const dom=new JSDOM('<main></main>',{url:ownerParty});
    const oldLocation=Object.getOwnPropertyDescriptor(globalThis,'location');
    Object.defineProperty(globalThis,'location',{configurable:true,value:dom.window.location});
    try {
      let requestCount=0, pending;
      const auth=createOwnerSubjectClerkAuth({verifier:clerk.verifier,ownerParty,
        resolveOwner:async proof=>{
          assert.equal(proof.userId,args.userId);
          return {personId:args.actorId,role:'owner',approved:true,enabled:true};
        },liveness:(identity)=>clerk.liveness(identity)});
      const run=createOwnerMathSubjectService({enabled:true,...auth,transact});
      const transport=createOwnerTransport({origin:ownerParty,expected:identity,identity:{current:()=>identity},signal,
        getCurrentClerkToken:()=>clerk.sign(identity.userId,{azp:ownerParty}),onDenied:()=>assert.fail('Owner denied'),
        async fetch(url,options) {
          requestCount++;
          const req=new Request(url,options);
          assert.equal(req.url,ownerParty+'/api/v1/owner/pilot/commands/addSubject');
          assert.equal(req.method,'POST');
          assert.equal(req.headers.get('Idempotency-Key'),args.commandKey);
          const data=await run({authorization:req.headers.get('Authorization'),commandKey:req.headers.get('Idempotency-Key'),
            input:await req.json(),signal:req.signal});
          // In-process fixture HTTP boundary; does not mount the production route.
          const res=Response.json({data},{headers:{'Cache-Control':'no-store'}});
          Object.defineProperty(res,'url',{value:url});
          return res;
        }});
      const panel=createOwnerMathCatalogPanel(dom.window.document,{enabled:true,signal,isCurrent:()=>true,
        makeKey:()=>args.commandKey,addSubject:(...p)=>{pending=transport.addSubject(...p);return pending;}});
      dom.window.document.querySelector('main').append(panel);
      const click=label=>[...panel.querySelectorAll('button')].find(b=>label.test(b.textContent)).click();
      click(/^Matematika fanini qo.shish$/u);
      click(/^Bekor qilish$/u);
      assert.equal(requestCount,0);
      assert.deepEqual(await rows(),[]);
      click(/^Matematika fanini qo.shish$/u);
      click(/^Qo.shishni tasdiqlash$/u);
      assert.ok(pending);
      await pending;
      assert.equal(requestCount,1);
      assert.match(panel.querySelector('[role=status]').textContent,/^Matematika fani qo.shildi[.]$/u);
    } finally {
      if(oldLocation)Object.defineProperty(globalThis,'location',oldLocation);
      else delete globalThis.location;
      dom.window.close();
    }
    assert.deepEqual(await rows(),[{id:'math',title:'Matematika'}]);
    assert.equal(pool.totalCount,0);
  }finally{await pool.end();}
});
