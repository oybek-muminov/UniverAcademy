import assert from 'node:assert/strict';
import test from 'node:test';
import { fallbackToOrdinary, mixedPublishInput, mixedReadInput, mixedStudentPreview } from '../src/mixed-draft-access.mjs';

const id = '11111111-2222-4333-8444-555555555555';
const packet = () => ({
  format: 'mixed-v1', id, revision: 7,
  draft: {
    title: 'Fizika', grading_config: { individual_enabled: false },
    instructions_blocks: [{ type: 'text', markdown: 'Ko‘rsatma' }],
    rows: [
      { id: 'a', position: 1, record: { prompt_blocks: [{ type: 'text', markdown: 'Oddiy' }],
        options: [{ blocks: [{ type: 'text', markdown: 'A' }] }, { blocks: [{ type: 'text', markdown: 'B' }] },
          { blocks: [{ type: 'text', markdown: 'C' }] }, { blocks: [{ type: 'text', markdown: 'D' }] }],
        correct_option: 'A' } },
      { id: 'b', position: 2, record: { type: 'matching', group: {
        prompt_blocks: [{ type: 'text', markdown: 'Moslashtir' }],
        choices: [{ id: 'c1', label: 'A', blocks: [{ type: 'text', markdown: 'Birinchi' }] }],
        items: [{ prompt_blocks: [{ type: 'formula', latex: 'x^2', display: 'block' }], correct_choice_id: 'c1' }] } } },
    ],
  },
});

test('mixed student preview keeps only learner-visible fields', () => {
  const view = mixedStudentPreview(packet(), id);
  assert.equal(view.title, 'Fizika');
  assert.deepEqual(view.instructions_blocks, [{ type: 'text', markdown: 'Ko‘rsatma' }]);
  assert.equal(view.questions.length, 2);
  assert.equal(view.questions[1].type, 'matching');
  assert.deepEqual(view.questions[1].items, [{ prompt_blocks: [{ type: 'formula', latex: 'x^2', display: 'block' }] }]);
  const text = JSON.stringify(view);
  assert.equal(text.includes('correct_option'), false);
  assert.equal(text.includes('correct_choice_id'), false);
  assert.equal(view.questions[1].choices[0].blocks[0].markdown, 'Birinchi');
});

test('mixed read and publish inputs are bound to the authenticated draft', () => {
  assert.deepEqual(mixedReadInput(id), { format: 'mixed-v1', testId: id });
  assert.deepEqual(mixedPublishInput(packet(), id), { format: 'mixed-v1', testId: id, expectedRevision: 7 });
  assert.throws(() => mixedPublishInput(packet(), 'other-id'), /tasdiqlanmadi/);
});

test('mixed packet is rejected without matching rows or with the wrong grading mode', () => {
  const ordinaryOnly = packet();
  ordinaryOnly.draft.rows = ordinaryOnly.draft.rows.slice(0, 1);
  assert.throws(() => mixedStudentPreview(ordinaryOnly, id), /ko‘rib bo‘lmadi/);
  const graded = packet();
  graded.draft.grading_config.individual_enabled = true;
  assert.throws(() => mixedStudentPreview(graded, id), /ko‘rib bo‘lmadi/);
  const stale = packet();
  stale.revision = -1;
  assert.throws(() => mixedStudentPreview(stale, id), /ko‘rib bo‘lmadi/);
  assert.throws(() => mixedStudentPreview({ ...packet(), format: 'other' }, id), /ko‘rib bo‘lmadi/);
});

test('only format/ownership refusals fall back to the ordinary route', () => {
  assert.equal(fallbackToOrdinary({ status: 404 }), true);
  assert.equal(fallbackToOrdinary({ status: 422 }), true);
  assert.equal(fallbackToOrdinary({ status: 503 }), false);
  assert.equal(fallbackToOrdinary({ status: 409 }), false);
  assert.equal(fallbackToOrdinary(undefined), false);
});
