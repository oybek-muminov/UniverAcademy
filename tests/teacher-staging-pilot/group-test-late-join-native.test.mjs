import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {createCluster} from './cluster.mjs';
import {groupTestAdmission} from '../../runtime/group-test-admission-policy.mjs';

// Disposable fixture only: tests the required lock/read/write ordering, not app routing or RLS.
test('late admission and final submission serialize on a durable assignment row',{timeout:45000},async t=>{
  const cluster=await createCluster({expandCabinetId:false});
  const db=cluster.admin, clients=[];
  t.after(async()=>{try{await Promise.allSettled(clients.map(c=>c.end()));}finally{await cluster.close();}});
  await db.query(`CREATE TABLE public.admission_fixture(id int PRIMARY KEY, closed_at int);
    CREATE TABLE public.roster_fixture(assignment int REFERENCES public.admission_fixture, person int,
        status text NOT NULL, PRIMARY KEY(assignment,person));
    INSERT INTO public.admission_fixture VALUES(1,NULL),(2,NULL),(3,NULL);
    INSERT INTO public.roster_fixture VALUES(1,1,'in_progress'),(2,1,'in_progress'),(3,1,'in_progress');`);
  async function connect(){
    const c=new pg.Client({connectionString:cluster.adminUrl,statement_timeout:7000,connectionTimeoutMillis:3000});
    await c.connect();clients.push(c);return c;
  }
  const a=await connect(), b=await connect();
  const one=async(c,sql,p)=> (await c.query(sql,p)).rows[0];
  const begin=c=>c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  const commit=c=>c.query('COMMIT');
  const rollback=c=>c.query('ROLLBACK');
  const lock=(c,id)=>one(c,'SELECT closed_at FROM public.admission_fixture WHERE id=$1 FOR UPDATE',[id]);
  async function decide(c,id,operation){
    const {closed_at:closedEarlyAt}=await lock(c,id);
    if(operation==='submit') await c.query("UPDATE public.roster_fixture SET status='submitted' WHERE assignment=$1 AND person=1",[id]);
    const participants=(await c.query('SELECT status FROM public.roster_fixture WHERE assignment=$1 ORDER BY person',[id])).rows.map(x=>x.status);
    const result=groupTestAdmission({now:150,opensAt:100,closesAt:200,cancelled:false,closedEarlyAt,participants});
    if(result.kind==='close_early') await c.query('UPDATE public.admission_fixture SET closed_at=$2 WHERE id=$1',[id,result.closedEarlyAt]);
    if(operation==='join'&&result.enroll)
      await c.query("INSERT INTO public.roster_fixture VALUES($1,2,'not_started') ON CONFLICT DO NOTHING",[id]);
    return result;
  }
  async function blocked(holder,waiter){
    const {pid}=await one(holder,'SELECT pg_backend_pid() AS pid');
    const deadline=Date.now()+4000;
    for(;;){
      const {waiting}=await one(db,'SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS waiting',[pid,waiter.processID]);
      if(waiting)return;
      assert.ok(Date.now()<deadline,'expected second operation to wait for assignment lock');
      await delay(20);
    }
  }
  const roster=async id=>(await db.query('SELECT person,status FROM public.roster_fixture WHERE assignment=$1 ORDER BY person',[id])).rows;
  async function race(id,first,second,settle){
    await begin(a);await begin(b);
    try {
      const settled=await decide(a,id,first);
      const pending=decide(b,id,second);void pending.catch(()=>{});
      await blocked(a,b);
      await settle(a);
      const next=await pending;
      await commit(b);
      return [settled.kind,next.kind];
    } finally {await Promise.allSettled([rollback(a),rollback(b)]);}
  }
  await t.test('final submission commits first: late join cannot reopen',async()=>{
    assert.deepEqual(await race(1,'submit','join',commit),['close_early','closed']);
    assert.deepEqual(await roster(1),[{person:1,status:'submitted'}]);
    assert.equal((await one(db,'SELECT closed_at FROM public.admission_fixture WHERE id=1')).closed_at,150);
  });
  await t.test('join commits first: the new participant keeps the test open',async()=>{
    assert.deepEqual(await race(2,'join','submit',commit),['open','open']);
    assert.deepEqual(await roster(2),[{person:1,status:'submitted'},{person:2,status:'not_started'}]);
    assert.equal((await one(db,'SELECT closed_at FROM public.admission_fixture WHERE id=2')).closed_at,null);
  });
  await t.test('rolled-back final submission leaves no closure',async()=>{
    assert.deepEqual(await race(3,'submit','join',rollback),['close_early','open']);
    assert.deepEqual(await roster(3),[{person:1,status:'in_progress'},{person:2,status:'not_started'}]);
    assert.equal((await one(db,'SELECT closed_at FROM public.admission_fixture WHERE id=3')).closed_at,null);
  });
});