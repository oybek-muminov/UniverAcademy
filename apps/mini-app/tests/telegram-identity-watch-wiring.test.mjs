import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Rendering this component needs a real Clerk provider and browser DOM, neither available to a
// plain node:test run (see clerk-prebuilt-browser.mjs/.py for the real browser check). This proves
// the wiring is actually present and in the right order, as a companion to the pure logic already
// covered end-to-end in telegram-identity-watch.test.mjs.
test('the legacy prebuilt entry wires the identity watch: visibilitychange recheck, immediate block outside an exam, a non-dismissable dialog during one',async()=>{
  const source=await readFile(new URL('../src/clerk-prebuilt-entry.tsx',import.meta.url),'utf8');
  assert.match(source,/createTelegramIdentityWatch/);
  // The watch only ever sees the current admitted flow's own port, never a stale or foreign one.
  assert.match(source,/latest\.current\.flow\?\.port\.verifyTelegram/);
  // Accepted on admission, reset the moment the cabinet is no longer shown.
  assert.match(source,/watch\.accept\(raw\)/);
  assert.match(source,/watch\.reset\(\)/);
  // Two independent return-to-the-app signals, never a timer/poll: the page's own
  // visibilitychange, and Telegram's own 'activated' lifecycle event when the host provides it
  // (covers a Mini App reopened from the bot after an account switch without ever going "hidden").
  assert.match(source,/addEventListener\('visibilitychange', ?onVisible\)/);
  assert.match(source,/bridge\?\.onEvent\?\.\('activated', ?recheck\)/);
  assert.match(source,/bridge\?\.offEvent\?\.\('activated', ?recheck\)/);
  assert.match(source,/watch\.check\(raw\)/);
  // Outside an exam a confirmed mismatch blocks the render before the background sign-out settles.
  assert.match(source,/mismatch && !examActive/);
  // During an exam the cabinet stays on screen with a dialog, and the dialog cannot be escaped
  // without the explicit confirmation that actually ends the session.
  assert.match(source,/mismatch && examActive/);
  assert.match(source,/onCancel=\{event => event\.preventDefault\(\)\}/);
  assert.ok(source.indexOf('createTelegramIdentityWatch')<source.indexOf('onCancel={event => event.preventDefault()}'));
});
