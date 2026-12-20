import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {join,posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import {entryEnvironmentKeys} from '../../runtime/cloudflare-entry.mjs';

// Live failure 2026-12-09: three teacher-cabinet flags were set on the API Worker but were
// missing from the entry allow-list, so every student route (resume, register, /me) failed
// closed with 503 while the teacher cabinet kept working. Any binding name read by code that
// runs inside this Worker must be in the allow-list.
const root=fileURLToPath(new URL('../..',import.meta.url));
function workerFiles(){
  const seen=new Set(),queue=['runtime/cloudflare-worker.mjs'];
  while(queue.length){
    const file=queue.pop();if(seen.has(file))continue;seen.add(file);
    const source=readFileSync(join(root,file),'utf8');
    for(const m of source.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.{1,2}\/[^'"]+\.(?:mjs|ts))['"]/g)){
      const next=posix.join(posix.dirname(file),m[1]);
      if(next.startsWith('runtime/')&&existsSync(join(root,next)))queue.push(next);
    }
  }
  return [...seen].sort();
}
const reads=source=>new Set([...source.matchAll(/getOwnPropertyDescriptor\(\s*env[^,]*,\s*['"]([A-Z][A-Z0-9_]+)['"]/g),
  ...source.matchAll(/\benv\??\.([A-Z][A-Z0-9_]+)\b/g),...source.matchAll(/own\(env,\s*['"]([A-Z][A-Z0-9_]+)['"]/g)].map(m=>m[1]));

test('every binding read by code in the API Worker is allowed by the entry',()=>{
  const files=workerFiles();
  assert.ok(files.includes('runtime/cloudflare-entry.mjs')&&files.includes('runtime/cloudflare-cabinet-composition.mjs'),files.join());
  const allowed=new Set(entryEnvironmentKeys),missing=[];
  for(const file of files)for(const key of reads(readFileSync(join(root,file),'utf8')))if(!allowed.has(key))missing.push(file+': '+key);
  assert.deepEqual(missing,[]);
});
test('the teacher authoring flags live on 2026-12-09 are allowed',()=>{
  for(const key of ['UA_MATCHING_DRAFT_AUTHORING','UA_UNIFIED_EDITOR_AUTHORING','UA_UNIFIED_EXAMS_ENABLED'])assert.ok(entryEnvironmentKeys.includes(key),key);
});

test('bot confirmation flag is allowlisted',()=>assert.ok(entryEnvironmentKeys.includes('UA_TELEGRAM_BOT_CONFIRM_ENABLED')));

test('open group and early close flags are allowlisted',()=>{for(const key of ['UA_ASSIGNMENT_EARLY_CLOSE_ENABLED','UA_OPEN_GROUPS_ENABLED'])assert.ok(entryEnvironmentKeys.includes(key),key);});
