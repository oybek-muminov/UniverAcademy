import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {STUDENT_PROFILE_ACCEPT} from '../../packages/api-client/student-client.ts';
import {TELEGRAM_RECOVERY_PATH,TELEGRAM_RECOVERY_CONFIRMATION} from '../../runtime/telegram-clerk-entry-http.mjs';
const fragment=JSON.parse(readFileSync(new URL('../../contracts/telegram-atomic-entry.review.openapi.json',import.meta.url)));
test('atomic entry contract accepts only raw launch and explicit confirmation under Clerk bearer',()=>{
 assert.deepEqual(Object.keys(fragment.paths),['/api/v1/auth/telegram/entry']);
 const post=fragment.paths['/api/v1/auth/telegram/entry'].post;
 assert.deepEqual(post.security,[{ClerkBearer:[]}]);
 const schema=post.requestBody.content['application/json'].schema;
 assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,['init_data','confirmation']);
 assert.deepEqual(Object.keys(schema.properties),['init_data','confirmation']);
 assert.equal(schema.properties.confirmation.const,'link-telegram-account-v1');
 assert.deepEqual(Object.keys(post.responses['200'].content),[STUDENT_PROFILE_ACCEPT]);
 assert.equal(post.responses['200'].content[STUDENT_PROFILE_ACCEPT].schema.$ref,'./telegram-return.openapi.json#/components/schemas/SuccessSession');
});
test('recovery review contract matches the server path and explicit confirmation',()=>{
 const spec=JSON.parse(readFileSync(new URL('../../contracts/telegram-recovery.review.openapi.json',import.meta.url)));
 assert.deepEqual(Object.keys(spec.paths),[TELEGRAM_RECOVERY_PATH]);
 const post=spec.paths[TELEGRAM_RECOVERY_PATH].post,schema=post.requestBody.content['application/json'].schema;
 assert.deepEqual(post.security,[{ClerkBearer:[]}]);
 assert.equal(schema.additionalProperties,false);assert.deepEqual(schema.required,['init_data','confirmation']);
 assert.equal(schema.properties.confirmation.const,TELEGRAM_RECOVERY_CONFIRMATION);
 assert.equal(post.responses['200'].content[STUDENT_PROFILE_ACCEPT].schema.$ref,'./telegram-return.openapi.json#/components/schemas/SuccessSession');
});
