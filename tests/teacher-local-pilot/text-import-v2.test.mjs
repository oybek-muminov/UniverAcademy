import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseTestTextV2 } from '../../packages/test-content/text-import-v2.mjs';
import { parseTeacherTestTextAny } from '../../runtime/teacher-pilot-text-import.mjs';
import { validateMixedDraftRows } from '../../packages/test-content/mixed-draft-preview.mjs';
import { validatePilotFormulas } from '../../packages/test-content/validate-formula.mjs';
import { validate } from '../../runtime/teacher-staging-contract.mjs';

const rawSample = () => readFile(new URL('../../apps/teacher-web/local-pilot/sample-v2.txt', import.meta.url), 'utf8');
// The sample opens with a teacher's guide in # lines; edits below target the test itself, so drop the guide first.
const sample = async () => (await rawSample()).replace(/^#.*\n/gm, '');
const opts = { subjectName: 'Fizika', defaultSeconds: 5400, allowWritten: true };
const formulaOk = block => { try { validatePilotFormulas([{ prompt_blocks: [block], options: [], explanation_blocks: [] }]); return true; } catch { return false; } };
const throwsLine = (fn, pattern) => assert.throws(fn, e => e.code === 'INVALID_TEXT_IMPORT' && pattern.test(e.detail));

test('owner template parses to a mixed draft: 6 numbers, 7 score slots, formula blocks', async () => {
  const r = parseTestTextV2(await sample(), opts);
  assert.equal(r.kind, 'mixed');
  assert.equal(r.draft.duration_seconds, 900);
  assert.equal(r.preview.questionCount, 6);
  assert.equal(r.preview.scoreSlots, 7);
  const rows = validateMixedDraftRows(r.draft.rows, {
    individualEnabled: false, allowWritten: true,
    validateOrdinary: q => validate('QuestionWrite', { ...q, expected_revision: 0 }),
    validateBlock: b => ['text', 'formula'].includes(b.type),
    validateFormula: formulaOk, ownsAsset: () => true,
  });
  assert.equal(rows.length, 4);
  const second = r.draft.rows[1].record;
  assert.deepEqual(second.prompt_blocks.map(b => b.type), ['text', 'formula', 'text']);
  const written = r.draft.rows.at(-1).record;
  assert.deepEqual(written.parts.map(p => [p.fields[0].mode, p.fields[0].unit, p.fields[0].accepted]),
    [['number', 'm/s', ['10']], ['number', 'm', ['25']]]);
  assert.match(r.preview.questions.find(q => q.text.includes('Nyuton qonuni')).answer, /^C\) 6 N$/);
});

test('Word-flavoured variant (BOM, CRLF, bold marks) parses to the same result', async () => {
  const word = '\uFEFF' + (await sample()).replace(/\r?\n/g, '\r\n').replace('3. Kuch', '3. **Kuch**');
  const a = parseTestTextV2(await sample(), opts);
  const b = parseTestTextV2(word, opts);
  assert.deepEqual(b.preview.questions, a.preview.questions);
  assert.equal(b.preview.questionCount, a.preview.questionCount);
});

test('ordinary-only v2 file stays on the classic import path', () => {
  const text = ['Sinov', 'Fan: Fizika', 'Vaqt: 1,5 soat', '', '1. Birinchi savol matni', 'A) bir', 'B) ikki', 'C) uch', 'D) to‘rt', '', 'Javoblar kaliti', '1: C'].join('\n');
  const r = parseTestTextV2(text, opts);
  assert.equal(r.kind, 'ordinary');
  assert.equal(r.file.duration_seconds, 5400);
  assert.deepEqual(r.file.questions, [{ text: 'Birinchi savol matni', options: ['bir', 'ikki', 'uch', 'to‘rt'], correctIndex: 2 }]);
});

test('errors name the line: key problems, numbering, option counts, formula, subject', async () => {
  const base = await sample();
  throwsLine(() => parseTestTextV2(base.replace('5: B\n', ''), opts), /Kalitda yetishmayapti: 5\./, 'each missing question is named once');
  throwsLine(() => parseTestTextV2(base + '\n9: A', opts), /ortiqcha/);
  throwsLine(() => parseTestTextV2(base.replace('1: B', '1: E'), opts), /varianti yo‘q/);
  throwsLine(() => parseTestTextV2(base.replace('\n2. 2 kg', '\n9. 2 kg'), opts), /Savol raqami 2 bo‘lishi kerak edi/);
  throwsLine(() => parseTestTextV2(base.replace('D) 9 N\n', ''), opts), /ta variant bor, 4 ta bo‘lishi kerak/);
  throwsLine(() => parseTestTextV2(base.replace('D) 12 m/s', 'D) 12 m/s\nE) ortiqcha'), opts), /ta variant bor, 4 ta bo‘lishi kerak/);
  throwsLine(() => parseTestTextV2(base.replace('$F = ma$', '$\\frac{1}$'), opts), /Formula o‘qilmadi/);
  throwsLine(() => parseTestTextV2(base.replace('Fan: Fizika', 'Fan: Kimyo'), opts), /faylda «Kimyo» yozilgan, siz «Fizika»/);
  throwsLine(() => parseTestTextV2(base.replace('6(b).', '6(i).'), opts), /ketma-ketligida/);
  const many = ['T', '', 'II. Moslashtirish', '', 'Umumiy shart: X', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(l => `${l}) variant`), 'A) ortiqcha', '1. Band', '', 'Javoblar kaliti', '1: A'].join('\n');
  throwsLine(() => parseTestTextV2(many, opts), /26 tadan oshmasligi/);
});

test('duration: missing Vaqt falls back to the supplied default, never 300s', async () => {
  const noTime = (await sample()).replace('Vaqt: 15 daqiqa\n', '');
  const r = parseTestTextV2(noTime, opts);
  assert.equal(r.draft.duration_seconds, 5400);
  assert.equal(r.preview.durationDefaulted, true);
  assert.match(r.preview.warnings[0], /standart 90 daqiqa/);
  assert.equal(parseTestTextV2(noTime, { ...opts, defaultSeconds: 1800 }).draft.duration_seconds, 1800);
});

test('written questions require the unified gate at preview time', async () => {
  const text = await sample();
  throwsLine(() => parseTestTextV2(text, { ...opts, allowWritten: false }),
    /Yozma javobli savollar hozir bu kabinetda yoqilmagan/);
});

test('legacy sample.txt and sample.json still parse through the wrapper', async () => {
  const txt = await readFile(new URL('../../apps/teacher-web/local-pilot/sample.txt', import.meta.url), 'utf8');
  const legacy = parseTeacherTestTextAny(txt, { defaultSeconds: 5400 });
  assert.equal(legacy.kind, 'ordinary');
  assert.ok(legacy.preview.questionCount >= 1);
  const json = await readFile(new URL('../../apps/teacher-web/local-pilot/sample.json', import.meta.url), 'utf8');
  const fromJson = parseTeacherTestTextAny(json, { defaultSeconds: 5400 });
  assert.equal(fromJson.kind, 'ordinary');
  assert.ok(fromJson.preview.questionCount >= 1);
  assert.match(fromJson.preview.questions[0].answer, /^[A-D]\) /);
});

test('legacy fixes: multiline stems, spaceless markers, daqiqa time, clear count errors', () => {
  const text = ['Nomi: Eski format', 'Vaqt: 40 daqiqa', '', '1. Birinchi qator',
    'ikkinchi qator ham shu savolga tegishli', '-bir', '-ikki', '*uch', '-to‘rt', '',
    '2. Ikkinchi savol', 'A) a', 'B) b', 'C) c', 'D) d', 'Javob: B'].join('\n');
  const file = parseTeacherTestTextAny(text, { defaultSeconds: 5400 }).file;
  assert.equal(file.duration_seconds, 2400);
  assert.equal(file.questions[0].text, 'Birinchi qator ikkinchi qator ham shu savolga tegishli');
  assert.equal(file.questions[0].correctIndex, 2);
  assert.throws(() => parseTeacherTestTextAny(text.replace('Javob: B', 'E) ortiqcha\nJavob: B'), {}),
    e => /2-savolda 5 ta variant bor/.test(e.detail ?? e.message));
  const noTime = parseTeacherTestTextAny(text.replace('2. Ikkinchi savol', '2. Ikkinchi savol').replace('Vaqt: 40 daqiqa\n', '').replace('E) ortiqcha\n', ''), { defaultSeconds: 5400 });
  assert.equal(noTime.file.duration_seconds, 5400, 'absent Vaqt resolves to the supplied default, not 300');
});

test('a broken JSON file is refused at preview, naming the question and the reason', () => {
  const detail = file => { try { parseTeacherTestTextAny(JSON.stringify(file), { defaultSeconds: 5400 }); return 'accepted'; }
    catch (error) { assert.equal(error.code, 'INVALID_TEST_FILE'); assert.equal(error.status, 422); return error.detail; } };
  const ok = { text: '1+1', options: ['1', '2', '3', '4'], correctIndex: 1 };
  assert.equal(detail({ title: 'T', questions: [ok, { ...ok, options: ['1', '2', '3'] }] }), '2-savol: aniq 4 ta variant bo‘lishi kerak (topildi: 3).');
  assert.match(detail({ title: 'T', questions: [{ ...ok, correctIndex: 4 }] }), /^1-savol: to‘g‘ri javob/);
  assert.match(detail({ title: 'T', questions: [{ ...ok, options: ['1', ' ', '3', '4'] }] }), /^1-savol, B variant: matn bo‘sh/);
  assert.match(detail({ title: ' ', questions: [ok] }), /^Test nomi \(title\)/);
  assert.match(detail({ title: 'T', questions: [ok], extra: 1 }), /ortiqcha maydon bor: extra/);
  assert.match(detail({ title: 'T', questions: [] }), /1 tadan 200 tagacha savol.*topildi: 0/);
  assert.equal(detail({ title: 'T', questions: [ok] }), 'accepted');
});

test('a file with no answer key names each unanswered question once', () => {
  const text = 'Kalitsiz test\n\nFan: Fizika\nVaqt: 10 daqiqa\n\n1. Birinchi?\nA) a\nB) b\nC) c\nD) d\n\n2. Ikkinchi?\nA) a\nB) b\nC) c\nD) d\n';
  throwsLine(() => parseTestTextV2(text, opts), /Kalitda yetishmayapti: 1, 2\.$/);
});

test('the downloadable sample with its # guide reads exactly as the bare test, with no warning', async () => {
  const shape = r => ({ title: r.preview.title, questionCount: r.preview.questionCount, scoreSlots: r.preview.scoreSlots, warnings: r.preview.warnings,
    questions: r.preview.questions.map(({ number, label, kind, text, answer }) => ({ number, label, kind, text, answer })) });
  const raw = await rawSample();
  assert.ok(raw.split('\n').filter(line => line.startsWith('#')).length > 40, 'the guide is in the sample');
  assert.match(raw, /\.docx\) YUKLANMAYDI/); assert.match(raw, /RASMLAR — DIQQAT/);
  assert.deepEqual(shape(parseTestTextV2(raw, opts)), shape(parseTestTextV2(await sample(), opts)));
  assert.deepEqual(parseTestTextV2(raw, opts).preview.warnings, []);
});

test('AI guide example is importable and preserves exact numeric values, units and score slots', async () => {
  const guide = await readFile(new URL('../../apps/teacher-web/local-pilot/ai-guide.txt', import.meta.url), 'utf8');
  const example = /(?:^|\n)BEGIN_TEST\r?\n([\s\S]*?)\r?\nEND_TEST(?:\r?\n|$)/.exec(guide)?.[1];
  assert.ok(example, 'guide has a runnable example');
  const r = parseTeacherTestTextAny(example, opts);
  assert.equal(r.kind, 'mixed');
  assert.equal(r.preview.questionCount, 7);
  assert.equal(r.preview.scoreSlots, 9);
  assert.equal(r.preview.durationSeconds, 900);
  const parts = r.draft.rows.filter(row => row.record.type === 'written').flatMap(row => row.record.parts);
  assert.deepEqual(parts.map(p => [p.fields[0].mode, p.fields[0].unit, p.fields[0].accepted]),
    [['number', 'm', ['0.5']], ['number', 'm/s', ['3e8']], ['number', 'm', ['-5']], ['text', '', ['amper']]]);
  const { checkWrittenPart } = await import('../../packages/test-content/written-question.mjs');
  for (const [index, value] of ['0,5', '300000000', '-5', 'AMPER'].entries()) {
    const part = parts[index];
    assert.ok(checkWrittenPart(part, [{ field_id: part.fields[0].id, value }]));
  }
  assert.equal(checkWrittenPart(parts[0], [{ field_id: parts[0].fields[0].id, value: '1' }]), false);
  assert.equal(checkWrittenPart(parts[1], [{ field_id: parts[1].fields[0].id, value: '3' }]), false);
  const workspace = await readFile(new URL('../../apps/teacher-web/src/workspace.html', import.meta.url), 'utf8');
  const staff = await readFile(new URL('../../apps/mini-app/teacher-entrance/staff-views.mjs', import.meta.url), 'utf8');
  const local = await readFile(new URL('../../runtime/teacher-local-pilot.mjs', import.meta.url), 'utf8');
  assert.match(workspace, /href="\.\/ai-guide\.txt" download="ai-promt\.txt">AI uchun<\/a>/);
  assert.match(workspace, /href="\.\/sample-v2\.txt" download="yuklash-namunasi\.txt">Namuna<\/a>/);
  assert.match(staff, /ai-guide\.txt\?url&no-inline/);
  assert.match(local, /'sample-v2\.txt', 'ai-guide\.txt'/);
});
