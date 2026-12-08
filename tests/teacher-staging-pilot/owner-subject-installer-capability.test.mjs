import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import {createCluster,createServiceLogin} from './cluster.mjs';

test('pinned S1 retains its original preflight and source bytes', async()=>{
  const source=await readFile(new URL('../../docs/owner-subject-catalog.review.sql',import.meta.url));
  assert.equal(createHash('sha256').update(source).digest('hex'),'001536021f2aebf80291ead0b26b8d3a2d6d74d221a90c5b3bd434b536ec8e97');
  assert.match(source.toString(),/rolname=current_user AND rolsuper/);
});

test('non-superuser installer capability and transactional denial (isolated PostgreSQL)',{timeout:90000},async t=>{
  const cluster=await createCluster({expandCabinetId:false}),{admin}=cluster;
  t.after(()=>cluster.close());
  await admin.query(`
    CREATE ROLE fx_ddl_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
    CREATE ROLE fx_ddl_definer NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
    CREATE ROLE fx_ddl_caller NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
    CREATE SCHEMA fx_ddl AUTHORIZATION fx_ddl_owner;
    ALTER DEFAULT PRIVILEGES FOR ROLE fx_ddl_definer REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  `);
  const url=await createServiceLogin(cluster,'fx_ddl_install',[{role:'fx_ddl_owner',inherit:false,set:true}]);
  const db=new pg.Client({connectionString:url,connectionTimeoutMillis:4000,statement_timeout:5000});
  await db.connect();
  try{
    const one=async (conn,query)=>(await conn.query(query)).rows[0];
    const begin=()=>db.query('BEGIN; SET LOCAL ROLE fx_ddl_owner');
    const absent=async()=>assert.deepEqual(await one(admin,`SELECT
      to_regclass('fx_ddl.catalog') IS NULL AS absent_catalog,
      to_regprocedure('fx_ddl.probe()') IS NULL AS absent_function,
      NOT has_schema_privilege('fx_ddl_definer','fx_ddl','CREATE') AS no_create`),
      {absent_catalog:true,absent_function:true,no_create:true});
    assert.deepEqual(await one(db,`SELECT rolsuper,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user`),
      {rolsuper:false,rolcreaterole:false,rolbypassrls:false});
    await begin();
    await db.query('CREATE TABLE fx_ddl.catalog(id integer); GRANT CREATE, USAGE ON SCHEMA fx_ddl TO fx_ddl_definer');
    await assert.rejects(db.query('SET LOCAL ROLE fx_ddl_definer'),{code:'42501'});
    await db.query('ROLLBACK');
    await absent();
    await admin.query('GRANT fx_ddl_definer TO fx_ddl_install WITH INHERIT FALSE, SET TRUE, ADMIN FALSE');
    await begin();
    await db.query('CREATE TABLE fx_ddl.catalog(id integer); SET LOCAL ROLE fx_ddl_definer');
    await assert.rejects(db.query('CREATE FUNCTION fx_ddl.probe() RETURNS int LANGUAGE sql AS $$SELECT 1$$'),{code:'42501'});
    await db.query('ROLLBACK');
    await absent();
    await begin();
    await db.query(`
      CREATE TABLE fx_ddl.catalog(id integer);
      ALTER TABLE fx_ddl.catalog ENABLE ROW LEVEL SECURITY;
      ALTER TABLE fx_ddl.catalog FORCE ROW LEVEL SECURITY;
      GRANT CREATE, USAGE ON SCHEMA fx_ddl TO fx_ddl_definer;
      GRANT USAGE ON SCHEMA fx_ddl TO fx_ddl_caller;
      SET LOCAL ROLE fx_ddl_definer;
      CREATE FUNCTION fx_ddl.probe() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT 1$$;
      REVOKE ALL ON FUNCTION fx_ddl.probe() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION fx_ddl.probe() TO fx_ddl_caller;
      SET LOCAL ROLE fx_ddl_owner;
      REVOKE CREATE ON SCHEMA fx_ddl FROM fx_ddl_definer;
      COMMIT
    `);
    assert.equal((await one(db,'SELECT current_user AS role')).role,'fx_ddl_install');
    await admin.query('REVOKE fx_ddl_definer, fx_ddl_owner FROM fx_ddl_install');
    assert.deepEqual(await one(admin,`SELECT
      pg_get_userbyid(p.proowner) AS owner,p.prosecdef AS definer,
      NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS no_public,
      has_function_privilege('fx_ddl_caller',p.oid,'EXECUTE') AS caller_exec,
      has_function_privilege('fx_ddl_install',p.oid,'EXECUTE') AS installer_exec,
      has_schema_privilege('fx_ddl_definer','fx_ddl','CREATE') AS definer_create,
      has_table_privilege('fx_ddl_caller','fx_ddl.catalog','INSERT') AS caller_insert,
      pg_has_role('fx_ddl_install','fx_ddl_definer','SET') AS installer_set
      FROM pg_proc p WHERE p.oid='fx_ddl.probe()'::regprocedure`),
      {owner:'fx_ddl_definer',definer:true,no_public:true,caller_exec:true,installer_exec:false,definer_create:false,caller_insert:false,installer_set:false});
  }finally{await db.end();}
});
