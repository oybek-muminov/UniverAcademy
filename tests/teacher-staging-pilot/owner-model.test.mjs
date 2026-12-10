import assert from 'node:assert/strict';
import test from 'node:test';
import { PER_PAGE, average, bucketOf, buildModel, cleanSnapshot, distribution, goodShare, hueFor, overview, page } from '../../apps/mini-app/owner-entrance/owner-model.mjs';

test('result buckets and the 70% share use the exact edges', () => {
  assert.deepEqual([0, 29.99, 30, 49.99, 50, 69.99, 70, 89.99, 90, 100].map(bucketOf), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual(distribution([10, 35, 70, 95, 95]), [1, 1, 0, 1, 2]);
  assert.equal(goodShare([69.99, 70, 100]), 67); assert.equal(goodShare([]), null);
  assert.equal(average([84, 62]), 73); assert.equal(average([]), null);
});

test('subject colours never repeat for the first twenty subjects', () => {
  const used = [];
  for (let i = 0; i < 20; i++) used.push(hueFor(i, used.slice()));
  assert.equal(new Set(used).size, 20);
});

test('paging keeps 50 rows, clamps the page and searches case-insensitively, ignoring a leading @', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ n: 'Ism ' + i }));
  const fields = [r => r.n];
  assert.equal(page(rows, { fields }).rows.length, PER_PAGE);
  assert.deepEqual(page(rows, { fields, pageIndex: 99 }).index, 2);
  assert.equal(page(rows, { fields, pageIndex: 2 }).rows.length, 20);
  assert.equal(page(rows, { q: '@ISM 11', fields }).total, 11);
});

test('the overview counts registered students only, and a pending group is not active', () => {
  const g = { id: crypto.randomUUID(), name: 'A', subjectId: 'physics', teacherId: crypto.randomUUID(), status: 'active', createdAt: 1, teacherIds: [] };
  const pending = { ...g, id: crypto.randomUUID(), status: 'pending' };
  const s = (groupId, more = {}) => ({ id: crypto.randomUUID(), cabinetId: '0100000001', name: 'X', telegramId: null, enabled: true, registered: true, groupId, ...more });
  const m = buildModel(cleanSnapshot({ serverNow: 10, teachers: [], groups: [g, pending], students: [s(g.id), s(null), s(pending.id), s(null, { registered: false }), s(null, { enabled: false })],
    tests: [], assignments: [], results: [], live: [], history: [] }));
  const o = overview(m);
  assert.deepEqual([o.freeStudents, o.inGroups, o.allStudents, o.groups, o.pendingGroups], [2, 1, 3, 1, 1]);
});
