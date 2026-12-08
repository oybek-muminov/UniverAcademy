import assert from 'node:assert/strict';
import test from 'node:test';
import {createOwnerSubjectPostgresTransactor} from '../../packages/owner-subject-catalog/postgres.mjs';
const login='ua_subject_gateway', caller='ua_subject_gateway_caller';
const args={issuer:'https://fixture.invalid',userId:'user_fixture',actorId:'00000000-0000-0000-0000-000000000002',commandKey:'00000000-0000-0000-0000-000000000001',subjectId:'math',title:'Matematika'};
function harness(options={}){
 let role=options.role??login;
 const events=[];
 const tx=createOwnerSubjectPostgresTransactor({connect:async()=>({
  async query(sql,values){
   events.push({sql,values});
   if(sql.startsWith('SELECT session_user'))return {rows:[{login:options.login??login,role}]};
   if(sql.startsWith('SET LOCAL ROLE')){role=caller;return {};}
   if(sql.startsWith('SELECT ua_cabinet.owner_add_subject_for_clerk'))return {rows:[{result:{subjectId:options.bad?'physics':'math',title:'Matematika'}}]};
   if(sql==='COMMIT')return {command:options.commit??'COMMIT'};
   return {};
  },
  release(discard){events.push({sql:'RELEASE',values:discard});}
 })});
 return {tx,events,steps:()=>events.map(e=>e.sql)};
}
test('uses only the dedicated connection, a fixed parameterized command, then discards the connection',async()=>{
 const s=harness();
 assert.deepEqual(await s.tx(undefined,c=>c.addForVerifiedClerk(args)),{subjectId:'math',title:'Matematika'});
 const call=s.events.find(e=>e.sql.includes('owner_add_subject_for_clerk'));
 assert.deepEqual(call.values,[args.issuer,args.userId,args.actorId,args.commandKey,'math','Matematika']);
 assert.deepEqual(s.steps().slice(-2),['COMMIT','RELEASE']);
 assert.equal(s.events.at(-1).values,true);
});
test('wrong or inherited connection authority never opens a transaction',async()=>{
 for(const cfg of [{login:'ua_api_login'},{role:caller}]){
  const s=harness(cfg);await assert.rejects(s.tx(undefined,()=>assert.fail()),/UNAVAILABLE/);
  assert.equal(s.steps().includes('BEGIN ISOLATION LEVEL READ COMMITTED'),false);
  assert.equal(s.events.at(-1).values,true);
 }
});
test('late cancellation, failed authorization or an unexpected transaction result does not report success',async()=>{
 const a=harness();const c=new AbortController();
 await assert.rejects(a.tx(c.signal,async port=>{await port.addForVerifiedClerk(args);c.abort();}),{name:'AbortError'});
 assert.deepEqual(a.steps().slice(-2),['ROLLBACK','RELEASE']);
 const b=harness({bad:true});
 await assert.rejects(b.tx(undefined,p=>p.addForVerifiedClerk(args)),/UNAVAILABLE/);
 assert.equal(b.steps().includes('COMMIT'),false);assert.equal(b.events.at(-1).values,true);
 const d=harness({commit:'ROLLBACK'});
 await assert.rejects(d.tx(undefined,p=>p.addForVerifiedClerk(args)),/UNAVAILABLE/);
 assert.equal(d.events.at(-1).values,true);
});
