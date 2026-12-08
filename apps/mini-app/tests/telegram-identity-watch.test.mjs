import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramIdentityWatch } from '../src/telegram-identity-watch.ts';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('identity watch: an unchanged proof never calls the server, even repeatedly', async () => {
  let calls = 0;
  const watch = createTelegramIdentityWatch({ verify: async () => { calls++; return true; } });
  watch.accept('raw-A');
  assert.equal(await watch.check('raw-A'), 'none');
  assert.equal(await watch.check('raw-A'), 'none');
  assert.equal(await watch.check(undefined), 'none');
  assert.equal(await watch.check(null), 'none');
  assert.equal(calls, 0);
});
test('identity watch: before any admission, nothing is ever checked', async () => {
  let calls = 0;
  const watch = createTelegramIdentityWatch({ verify: async () => { calls++; return true; } });
  assert.equal(await watch.check('raw-A'), 'none');
  assert.equal(calls, 0);
});
test('identity watch: a changed proof that the server accepts moves the baseline silently', async () => {
  const seen = [];
  const watch = createTelegramIdentityWatch({ verify: async raw => { seen.push(raw); return true; } });
  watch.accept('raw-A');
  assert.equal(await watch.check('raw-B'), 'confirmed');
  assert.deepEqual(seen, ['raw-B']);
  // The new raw is now the baseline: checking it again makes no further call.
  assert.equal(await watch.check('raw-B'), 'none');
  assert.deepEqual(seen, ['raw-B']);
});
test('identity watch: a changed proof the server rejects is reported as a mismatch', async () => {
  const watch = createTelegramIdentityWatch({ verify: async () => false });
  watch.accept('raw-A');
  assert.equal(await watch.check('raw-B'), 'mismatch');
});
test('identity watch: a server/network failure is inconclusive, never treated as a mismatch', async () => {
  const watch = createTelegramIdentityWatch({ verify: async () => { throw new Error('offline'); } });
  watch.accept('raw-A');
  assert.equal(await watch.check('raw-B'), 'inconclusive');
});
test('identity watch: reset clears the baseline so a later admission starts fresh, and a reset mid-flight cancels the pending outcome', async () => {
  const watch = createTelegramIdentityWatch({ verify: async () => true });
  watch.accept('raw-A'); watch.reset();
  assert.equal(await watch.check('raw-A'), 'none');
  const gate = deferred();
  const watch2 = createTelegramIdentityWatch({ verify: () => gate.promise });
  watch2.accept('raw-A');
  const pending = watch2.check('raw-B');
  watch2.reset();
  gate.resolve(true);
  assert.equal(await pending, 'none');
});
test('identity watch: concurrent checks never overlap; only the first in flight calls the server', async () => {
  let calls = 0; const gate = deferred();
  const watch = createTelegramIdentityWatch({ verify: async () => { calls++; return gate.promise; } });
  watch.accept('raw-A');
  const first = watch.check('raw-B'), second = watch.check('raw-B');
  assert.equal(await second, 'none');
  gate.resolve(true);
  assert.equal(await first, 'confirmed');
  assert.equal(calls, 1);
});
