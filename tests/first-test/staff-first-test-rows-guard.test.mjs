import test from "node:test";
import assert from "node:assert/strict";
import {StaffFirstTestRows} from "../../supabase/functions/univeracademy-api/storage/staff-first-test-rows.ts";

const versionId="10000000-0000-4000-8000-000000000001";
const actorId="10000000-0000-4000-8000-000000000002";
const demoId="10000000-0000-4000-8000-000000000003";
const questionId="10000000-0000-4000-8000-000000000004";
const taggedId="10000000-0000-4000-8000-000000000005";
const base="/admin/versions/"+versionId;
const commands=[
  ["PUT",base+"/questions/"+questionId,"QuestionWrite"],
  ["PATCH",base,"VersionPatch"],
  ["POST",base+"/publish","Publish"],
];
const ordinary={id:questionId,position:1,options:["A","B","C","D"].map(id=>({id,blocks:[]})),correct_option_id:"A"};
const prefix=["ua_first_version_lock","ua_clock"];
const response={status:200,data:{revision:3}};
const key="synthetic-existing-receipt";
const secret="PRIVATE_SYNTHETIC_ANSWER";
const row={id:versionId,demo_id:demoId,revision:"3",status:"draft",subject_id:"physics",
  title:"Synthetic physics draft",published_snapshot:null,wire:{id:versionId,demo_id:demoId,revision:3,status:"draft"}};

function setup([method,path,schema],records,approved=true) {
  const events=[];
  const receiptKey=actorId+"/"+method+"/"+path+"/"+key;
  const request=new Request("https://synthetic.invalid/api/v1"+path,{method,
    headers:{"content-type":"application/json","idempotency-key":key},body:"{}"});
  const repository=new StaffFirstTestRows(request,(name,body)=>{
    assert.equal(name,schema);assert.deepEqual(body,{});return true;
  });
  const actor={personId:actorId,roles:["teacher"],approvedSubjectIds:approved?["physics"]:[]};
  const tx={personIds:[actorId],client:{async query({name,text,values}) {
    events.push(name);
    let rows;
    switch(name) {
      case "ua_first_version_lock":
        assert.match(text,/FOR UPDATE OF v/);assert.deepEqual(values,[versionId]);rows=[row];break;
      case "ua_clock": rows=[{now_ms:"1000"}];break;
      case "ua_first_questions":
        assert.deepEqual(values,[versionId]);rows=records.map(record=>({id:record.id,record}));break;
      case "ua_first_receipt":
        assert.deepEqual(values,[actorId,receiptKey]);rows=[{payload:"{}",response}];break;
      default: assert.fail("Unexpected statement: "+name);
    }
    return {rows:structuredClone(rows),rowCount:rows.length};
  }}};
  return {repository,actor,tx,events,receiptKey};
}

for (const command of commands) {
  const [method]=command;
  test(method+" ordinary record reaches the authorized existing receipt",async()=>{
    const f=setup(command,[ordinary]);
    await f.repository.lock(f.tx,actorId);
    const loaded=await f.repository.load(f.tx,f.actor);
    assert.deepEqual(loaded.versions[versionId].questions[questionId],ordinary);
    assert.deepEqual(loaded.receipts[f.receiptKey],{...response,payload:"{}"});
    assert.deepEqual(f.events,[...prefix,"ua_first_questions","ua_first_receipt"]);
  });

  test(method+" rejects typed records before receipt, regardless of declared version",async()=>{
    for (const variant of [{type:"matching",version:1},{type:"matching",version:99},{type:"matching"},{type:"future"},{version:1}]) {
      const tagged={id:taggedId,position:2,...variant,group:{correctOptionId:secret}};
      const f=setup(command,[ordinary,tagged]);
      await f.repository.lock(f.tx,actorId);
      await assert.rejects(f.repository.load(f.tx,f.actor),error=>{
        assert.equal(error.status,422);assert.equal(error.code,"VALIDATION_ERROR");
        assert.ok(!String(error).includes(secret));return true;
      });
      assert.deepEqual(f.events,[...prefix,"ua_first_questions"]);
    }
  });

  test(method+" denies an unapproved subject before inspecting stored questions",async()=>{
    const f=setup(command,[ordinary,{id:taggedId,position:2,type:"matching"}],false);
    await f.repository.lock(f.tx,actorId);
    await assert.rejects(f.repository.load(f.tx,f.actor),{code:"NOT_FOUND",status:404});
    assert.deepEqual(f.events,prefix);
  });
}
