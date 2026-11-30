import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {matchingAttemptSchemaReady} from '../../runtime/teacher-matching-schema.mjs';

const file=await readFile(new URL('../../supabase/proposals/teacher-mixed-attempts.review.sql',import.meta.url),'utf8');
const bodies=[...file.matchAll(/AS \$function\$([\s\S]*?)\$function\$/g)].map(m=>m[1]);
assert.equal(bodies.length,2);
const projection=bodies[0],history=bodies[1];
const catalog=(rows)=>({client:{async query({text,values}){
  assert.deepEqual(values,[]);
  assert.match(text,/pg_catalog\.pg_trigger/);
  assert.match(text,/pg_catalog\.pg_policy/);
  assert.match(text,/pg_catalog\.has_column_privilege/);
  assert.doesNotMatch(text,/\b(?:INSERT|UPDATE|DELETE)\b/i);
  return {rows};
}}});

test('schema requires reviewed functions and active catalog conditions, not a boolean marker alone',async()=>{
  const trusted={ready:true,projection,history};
  assert.equal(await matchingAttemptSchemaReady(catalog([trusted])),true);
  assert.equal(await matchingAttemptSchemaReady(catalog([{...trusted,projection:projection.replace(/\r?\n/g,'\r\n')}])),true);
  for(const rows of [[],[trusted,trusted],[{...trusted,ready:false}],[{...trusted,ready:'true'}],
    [{...trusted,projection:projection+'-- drift'}],[{...trusted,history:null}]]){
    assert.equal(await matchingAttemptSchemaReady(catalog(rows)),false);
  }
});
