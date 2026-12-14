import assert from 'node:assert/strict';
import test from 'node:test';
import { teacherGroupView } from '../src/workspace.mjs';

const teachers = [
  { teacherId: 'a', subjectId: 'physics', name: 'Ali Valiyev', supervisor: true },
  { teacherId: 'b', subjectId: 'math', name: 'Bobur Karimov', supervisor: false },
];

test('an older server without a teachers list keeps every control', () => {
  assert.deepEqual(teacherGroupView({ id: 'g', subjectId: 'physics' }), { manage: true, deletable: true, roles: '' });
});

test('the supervisor manages the roster but cannot delete a shared group', () => {
  const view = teacherGroupView({ teachers, mySubjectId: 'physics', iAmSupervisor: true }, [{ id: 'physics', title: 'Fizika' }]);
  assert.equal(view.manage, true);
  assert.equal(view.deletable, false);
  assert.equal(view.roles, 'Sizning faningiz: Fizika · Nazoratchi. Boshqa ustozlar: Bobur Karimov (Matematika).');
});

test('a subject teacher only teaches: no roster, no delete, and a clear note', () => {
  const view = teacherGroupView({ teachers, mySubjectId: 'math', iAmSupervisor: false });
  assert.equal(view.manage, false);
  assert.equal(view.deletable, false);
  assert.equal(view.roles, 'Sizning faningiz: Matematika. Boshqa ustozlar: Ali Valiyev (Fizika, nazoratchi). O‘quvchilarni guruh nazoratchisi qo‘shadi va chiqaradi.');
});

test('the sole supervisor may delete the group', () => {
  assert.equal(teacherGroupView({ teachers: [teachers[0]], mySubjectId: 'physics', iAmSupervisor: true }).deletable, true);
});
