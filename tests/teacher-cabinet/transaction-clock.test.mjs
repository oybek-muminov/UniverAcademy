import assert from 'node:assert/strict';
import test from 'node:test';
import { createClerkPersonTransactions } from '../../supabase/functions/univeracademy-api/teacher-browser-pilot-postgres.ts';

const personId='00000000-0000-4000-8000-000000000001';
const choices=[
  {label:'equal clocks',host:[1000,1001,1001],db:[1000,1001]},
  {label:'host ahead',host:[1000,1001,1002],db:[1000,1001]},
  {label:'one millisecond DB lead',host:[1000,1000,1000],db:[1000,1001]},
  {label:'two millisecond DB lead',host:[1000,1000,1000],db:[1000,1002]},
  {label:'large DB lead no longer refuses; expiry still uses the later clock',host:[1000,1000,1000],db:[1000,1050]},
  {label:'large DB lead reaching the provider lease still revokes',host:[1000,1000,1000],db:[1000,1050],lease:1040,error:'CLERK_SESSION_REVOKED'},
  {label:'host regression despite allowed skew',host:[1000,1001,1000],db:[1000,1001],error:'SERVICE_UNAVAILABLE'},
  {label:'database regression despite close host',host:[1000,1001,1001],db:[1001,1000],error:'SERVICE_UNAVAILABLE'},
  {label:'one millisecond before provider lease expiry',host:[1000,1000,1000],db:[1000,1001],lease:1002},
  {label:'database reaches provider lease expiry',host:[1000,1000,1000],db:[1000,1001],lease:1001,error:'CLERK_SESSION_REVOKED'},
  {label:'host reaches provider lease expiry at commit',host:[1000,1001,1002],db:[1000,1001],lease:1002,error:'CLERK_SESSION_REVOKED'},
  {label:'host reaches proof expiry at commit',host:[1000,1001,1002],db:[1000,1001],expiry:1002,error:'CLERK_TOKEN_INVALID'},
  {label:'database reaches proof expiry',host:[1000,1000,1000],db:[1000,1001],expiry:1001,error:'CLERK_TOKEN_INVALID'},
  {label:'invalid final host clock',host:[1000,1001,NaN],db:[1000,1001],error:'SERVICE_UNAVAILABLE'},
  {label:'abort before commit rolls back',host:[1000,1001,1001],db:[1000,1001],abort:true,error:'AbortError'},
];

for(const c of choices)test(c.label,async()=>{
  const host=[...c.host], db=[...c.db], events=[];
  const signal=new AbortController();
  const port=createClerkPersonTransactions({
    verifier:{now:()=>{assert.ok(host.length,'unexpected host clock sample');return host.shift();}},
    pool:{async connect(){return {
      async query({name,text}){
        if(name==='ua_clock'){
          assert.ok(db.length,'unexpected database clock sample');
          return {rows:[{now_ms:String(db.shift())}]};
        }
        if(name==='ua_clerk_locate')return {rows:[{person_id:personId,enabled:true}]};
        if(name==='ua_teacher_browser_identity_v1')return {rows:[{person_id:personId}]};
        if(name==='ua_people_lock')return {rows:[{id:personId}]};
        if(text==='BEGIN'||text==='COMMIT'||text==='ROLLBACK')events.push(text);
        return {rows:[]};
      },
      release(discard){events.push(discard?'discard':'release');},
    };}},
  });
  const proof={kind:'clerk_verified',issuer:'https://auth.example.test',userId:'user_Fixture',
    sessionId:'sess_Fixture',notBefore:900,expiresAt:c.expiry??1100};
  const run=port.run(proof,signal.signal,async scope=>{
    assert.deepEqual(scope.tx.personIds,[personId]);
    if(c.lease)scope.restrictLease(c.lease);
    if(c.abort)signal.abort();
    return 'synthetic ok';
  });
  if(c.error){
    await assert.rejects(run,error=>(error.code===c.error||error.name===c.error));
    assert.deepEqual(events,['BEGIN','ROLLBACK','release']);
  }else{
    assert.equal(await run,'synthetic ok');
    assert.deepEqual(events,['BEGIN','COMMIT','release']);
  }
});
