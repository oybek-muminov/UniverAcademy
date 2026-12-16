// Local import envelope; validated questions use the existing staff write schema.
import { randomUUID } from 'node:crypto';
import { fail } from '../supabase/functions/univeracademy-api/fault.ts';
import { nextRevision } from '../supabase/functions/univeracademy-api/staff-state.ts';
import { writeDraftQuestion } from '../supabase/functions/univeracademy-api/staff-content.ts';
import { validate } from './teacher-staging-contract.mjs';
import { normalizeFileDuration } from '../packages/test-content/duration.mjs';
import { validatePilotFormulas } from '../packages/test-content/validate-formula.mjs';
import { splitTextBlocks } from '../packages/test-content/text-import-v2.mjs';

// Plain-text questions get the same $...$ formula splitting as TXT imports;
// unmatched dollars stay literal text (formula blocks are KaTeX-checked by
// validatePilotFormulas in buildDraft).
const blocks = markdown => splitTextBlocks(markdown).blocks;
export function cleanText(value, maximum, code = 'VALIDATION_ERROR') {
  if (typeof value !== 'string' || !value.trim() || [...value].length > maximum ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value)) fail(code, 422);
  return value.trim();
}
// A refused file names the question and the reason; the cabinet shows this text to the teacher.
function invalidFile(detail) {
  throw Object.assign(new Error(detail), {status:422, code:'INVALID_TEST_FILE', detail});
}
function checkedText(value, maximum, where) {
  try { return cleanText(value, maximum, 'INVALID_TEST_FILE'); }
  catch { invalidFile(where + ': matn bo‘sh yoki ' + maximum + ' belgidan uzun.'); }
}
function exact(input, keys) {
  return input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(key => keys.includes(key));
}
export function verifyTeacherImage(state, staff, id) {
  const asset=state.pilot.media[id];
  if (!asset || asset.teacherPersonId!==staff.personId) fail('INVALID_TEST_FILE',422);
}
function importQuestion(input, index, keepIds) {
  let question;
  const where = (index+1) + '-savol';
  if (exact(input, ['text','options','correctIndex'])) {
    if (!Array.isArray(input.options) || input.options.length !== 4)
      invalidFile(where + ': aniq 4 ta variant bo‘lishi kerak' + (Array.isArray(input.options) ? ' (topildi: ' + input.options.length + ').' : '.'));
    if (!Number.isInteger(input.correctIndex) || input.correctIndex < 0 || input.correctIndex > 3)
      invalidFile(where + ': to‘g‘ri javob (correctIndex) 0, 1, 2 yoki 3 bo‘lishi kerak.');
    const options = input.options.map((value,i) => ({id:randomUUID(),blocks:blocks(checkedText(value,4000,where + ', ' + 'ABCD'[i] + ' variant'))}));
    question = {id:randomUUID(),position:index+1,expected_revision:0,
      prompt_blocks:blocks(checkedText(input.text,4000,where + ' matni')),options,correct_option_id:options[input.correctIndex].id,
      explanation_blocks:[]};
  } else {
    if (!input || typeof input !== 'object' || Array.isArray(input)) invalidFile(where + ': savol {text, options, correctIndex} ko‘rinishida bo‘lishi kerak.');
    const supplied = {...input,expected_revision:0};
    if (!validate('QuestionWrite',supplied) || new Set(supplied.options.map(o=>o.id)).size !== 4)
      invalidFile(where + ': maydonlar namunaga mos emas. Oddiy savol uchun text, options (4 ta) va correctIndex yozing.');
    const correct = supplied.options.findIndex(o=>o.id === supplied.correct_option_id);
    if (correct < 0) invalidFile(where + ': to‘g‘ri javob variantlar orasida topilmadi.');
    if(keepIds)question=supplied;
    else {
      const options = supplied.options.map(o=>({...o,id:randomUUID()}));
      question = {...supplied,id:randomUUID(),options,correct_option_id:options[correct].id};
    }
  }
  if (!validate('QuestionWrite', question)) invalidFile(where + ': savol tekshiruvdan o‘tmadi. Matn va variantlarni namunaga solishtiring.');
  return question;
}
const fileKeys=['title','duration_seconds','questions','instructions_blocks','grading_config'];
/** Envelope and per-question checks that need no saved state; the preview runs them before anything is stored. */
export function checkTestFile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalidFile('Fayl JSON obyekt bo‘lishi kerak: { "title": ..., "questions": [...] }.');
  const extra=Object.keys(input).filter(key => !fileKeys.includes(key));
  if (extra.length) invalidFile('Faylda ortiqcha maydon bor: ' + extra.slice(0,3).join(', ') + '. Ruxsat etilganlar: ' + fileKeys.join(', ') + '.');
  if (!Array.isArray(input.questions) || input.questions.length === 0 || input.questions.length > 200)
    invalidFile('Testda 1 tadan 200 tagacha savol bo‘lishi kerak' + (Array.isArray(input.questions) ? ' (topildi: ' + input.questions.length + ').' : '.'));
  const title=checkedText(input.title,160,'Test nomi (title)'), duration=input.duration_seconds ?? 1800;
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > 86400) invalidFile('Vaqt (duration_seconds) 1 dan 86400 soniyagacha butun son bo‘lishi kerak.');
  return {title,duration,questions:input.questions.map((q,index)=>importQuestion(q,index,false))};
}
function buildDraft(state, staff, input, now, subjectId, original) {
  const {title,duration}=checkTestFile(input);
  const id=original?.id??randomUUID(), demo=original?.demo_id??randomUUID();
  const wire={id,demo_id:demo,version_no:original?.version_no??1,duration_seconds:duration,
    instructions_blocks:input.instructions_blocks ?? blocks('Har bir savolga bitta javobni tanlang.'),
    status:'draft',revision:0,grading_config:input.grading_config ?? {individual_enabled:false}};
  if (!validate('Version',wire)) fail('INVALID_TEST_FILE',422);
  for (const block of wire.instructions_blocks) {
    if (block.type==='image') verifyTeacherImage(state,staff,block.asset_id);
  }
  const questions=input.questions.map((q,index)=>importQuestion(q,index,Boolean(original)));
  if(new Set(questions.map(q=>q.id)).size!==questions.length)fail('INVALID_TEST_FILE',422);
  validatePilotFormulas(questions,wire.instructions_blocks);
  const positions=new Set();
  for (const q of questions) {
    if (positions.has(q.position)) invalidFile(q.position + '-savol: savol tartib raqami takrorlangan.');
    if (wire.grading_config.individual_enabled && q.individual_points == null) invalidFile(q.position + '-savol: alohida ball (individual_points) ko‘rsatilmagan.');
    positions.add(q.position);
  }
  const record={wire,subjectId,teacherPersonId:staff.personId,questionIds:[]};
  state.demos[demo]={title,subjectId};
  state.versions[id]=record;
  for (const question of questions) {
    const q={...question,expected_revision:record.wire.revision};
    writeDraftQuestion(state,record,q,'pilot-question/'+id+'/'+q.id,JSON.stringify(q),staff.personId,now,assetId=>verifyTeacherImage(state,staff,assetId));
  }
  return record;
}

export function importDraft(state,staff,input,now,subjectId='physics'){
  return buildDraft(state,staff,normalizeFileDuration(input),now,subjectId);
}

export function requireEditable(record){
  if(record.wire.status!=='draft'||record.publishedSnapshot)fail('VERSION_FROZEN',409);
}
export function editableDraft(state,record){
  requireEditable(record);
  const {id,demo_id,revision,duration_seconds,instructions_blocks,grading_config}=record.wire;
  return {id,revision,draft:structuredClone({title:state.demos[demo_id].title,duration_seconds,instructions_blocks,grading_config,
    questions:record.questionIds.map(qid=>({...record.questions[qid],expected_revision:0})).sort((a,b)=>a.position-b.position)})};
}
export function replaceDraft(state,staff,record,input,expectedRevision,now){
  requireEditable(record);
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)fail('VALIDATION_ERROR',422);
  if(expectedRevision!==record.wire.revision)fail('RESOURCE_REVISION_CONFLICT',409);
  // Validate the complete replacement before changing the editor's existing record.
  const checked={demos:{},versions:{},receipts:{},audit:[],pilot:state.pilot};
  const fresh=buildDraft(checked,staff,input,now,record.subjectId,record.wire);
  fresh.wire.revision=nextRevision(record.wire.revision);
  state.demos[record.wire.demo_id].title=checked.demos[record.wire.demo_id].title;
  Object.assign(record,fresh);
  return record;
}
