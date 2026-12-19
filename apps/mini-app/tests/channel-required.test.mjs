import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChannels } from '../src/channel-required.ts';

test('the channel screen accepts only t.me links with a title', () => {
  const a = { url: 'https://t.me/PhysicsHubUZ', title: 'Physics Hub UZ' }, b = { url: 'https://t.me/MathHubUZ', title: 'Math Hub UZ' };
  assert.deepEqual(parseChannels({ channels: [a, b] }), [a, b]);
  assert.deepEqual(parseChannels({ channels: [a, { url: 'https://evil.example/x', title: 'x' }, { url: b.url, title: '' }] }), [a]);
  for (const bad of [null, {}, { channels: [] }, { channels: 'x' }, { channels: [{ url: 'javascript:alert(1)', title: 'x' }] }])
    assert.equal(parseChannels(bad), null);
});
