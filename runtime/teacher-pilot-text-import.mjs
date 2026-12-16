// Small, explicit file format for the first physics pilot. It produces a staff draft only.
// Legacy format (Nomi: + */- or A-D + Javob:) stays supported; anything else goes to v2.
import { secondsFromHours, normalizeFileDuration } from '../packages/test-content/duration.mjs';
import { parseTestTextV2, ordinaryPreview, invalidText } from '../packages/test-content/text-import-v2.mjs';
import { checkTestFile } from './teacher-pilot-import.mjs';

const labels = ['A', 'B', 'C', 'D'];
function invalid(line, reason) {
  throw Object.assign(new Error(reason), {
    status: 422, code: 'INVALID_TEXT_IMPORT', detail: line + '-qator. ' + reason,
  });
}
function checkedDuration(seconds, line) {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400) return null;
  return seconds;
}
function parseVaqt(value, line) {
  let m;
  if ((m = /^Vaqt\s*\(\s*soat\s*\)\s*:\s*(.+)$/i.exec(value))) return checkedDuration(secondsFromHours(m[1]), line);
  if ((m = /^Vaqt\s*\(\s*soniya\s*\)\s*:\s*(\d+)$/i.exec(value))) return checkedDuration(Number(m[1]), line);
  if ((m = /^Vaqt\s*:\s*(.+)$/i.exec(value))) {
    const unit = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(daqiqa|soat|daq\.?|min)\.?$/i.exec(m[1].trim());
    if (!unit) return null;
    return checkedDuration(/^soat$/i.test(unit[2]) ? secondsFromHours(unit[1]) : Math.round(Number(unit[1].replace(',', '.')) * 60), line);
  }
  return null;
}
const isNumberedLine = v => /^\d+[.)]\s*/.test(v);
const letterOption = v => /^([A-Za-z])[.)]\s*(.+)$/.exec(v);
const starOption = v => /^([-*])\s*(.+)$/.exec(v);

export function parseTeacherTestText(text) {
  if (typeof text !== 'string') invalid(1, 'UTF-8 matn yuboring.');
  const source = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const lines = source.map((value, index) => ({ value: value.trim(), line: index + 1 }))
    .filter(row => row.value.length > 0);
  let cursor = 0;
  function take(pattern, note) {
    const row = lines[cursor];
    const match = row && pattern.exec(row.value);
    if (!match) invalid(row?.line ?? source.length, note);
    cursor += 1;
    return { row, value: match[1].trim() };
  }
  function answers(number, stemLine) {
    const first = lines[cursor]?.value ?? '';
    const starMode = /^[-*]/.test(first);
    const options = [];
    let correctIndex = -1;
    while (cursor < lines.length) {
      const row = lines[cursor];
      const letter = letterOption(row.value);
      const star = starOption(row.value);
      if (!starMode && letter) {
        const want = labels[options.length];
        if (want && letter[1].toUpperCase() !== want)
          invalid(row.line, `${number}-savolda variantlar A), B), C), D) ketma-ketligida yozing.`);
        options.push(letter[2].trim());
      } else if (starMode && star) {
        if (star[1] === '*') {
          if (correctIndex !== -1) invalid(row.line, 'Faqat bitta to‘g‘ri javobni * bilan belgilang.');
          correctIndex = options.length;
        }
        options.push(star[2].trim());
      } else break;
      cursor += 1;
      while (cursor < lines.length) {
        const next = lines[cursor].value;
        if (letterOption(next) || starOption(next) || isNumberedLine(next) || /^Javob:\s*[ABCD]$/i.test(next)) break;
        options[options.length - 1] += ' ' + next;
        cursor += 1;
      }
    }
    if (!starMode && /^Javob:\s*[ABCD]$/i.test(lines[cursor]?.value ?? '')) {
      correctIndex = labels.indexOf(/^Javob:\s*([ABCD])$/i.exec(lines[cursor].value)[1].toUpperCase());
      cursor += 1;
    }
    if (options.length !== 4)
      invalid(stemLine, `${number}-savolda ${options.length} ta variant bor, 4 ta bo‘lishi kerak.`);
    if (correctIndex === -1)
      invalid(lines[cursor - 1]?.line ?? stemLine, starMode
        ? 'To‘g‘ri javobni * bilan belgilang.'
        : number + '-savol oxirida «Javob: A», B, C yoki D yozing.');
    return { options, correctIndex };
  }
  const title = take(/^Nomi:\s*(.+)$/iu, 'Test sarlavhasini «Nomi: …» shaklida yozing.').value;
  if (title.length > 160) invalid(lines[0].line, 'Sarlavhani 160 belgigacha qisqartiring.');
  let duration_seconds;
  if (/^Vaqt\b/iu.test(lines[cursor]?.value ?? '')) {
    const row = lines[cursor++];
    duration_seconds = parseVaqt(row.value, row.line) ?? undefined;
    if (duration_seconds === undefined)
      invalid(row.line, 'Davomiylikni 24 soatgacha kiriting. Masalan, «Vaqt: 40 daqiqa» yoki «Vaqt (soat): 0,5».');
  }
  const questions = [];
  while (cursor < lines.length) {
    const number = questions.length + 1;
    const row = lines[cursor];
    const question = /^(\d+)[.)]\s*(.+)$/u.exec(row.value);
    if (!question) invalid(row.line, 'Navbatdagi savolni «' + number + '. …» shaklida yozing.');
    if (Number(question[1]) !== number)
      invalid(row.line, `Savol raqami ${number} bo‘lishi kerak edi (topildi: ${question[1]}).`);
    cursor += 1;
    const stemParts = [question[2].trim()];
    while (cursor < lines.length) {
      const next = lines[cursor].value;
      if (letterOption(next) || starOption(next) || isNumberedLine(next)) break;
      stemParts.push(next);
      cursor += 1;
    }
    questions.push({ text: stemParts.join(' '), ...answers(number, row.line) });
  }
  if (!questions.length) invalid(source.length, 'Sarlavhadan so‘ng kamida bitta savol kiriting.');
  return { title, ...(duration_seconds !== undefined ? { duration_seconds } : {}), questions };
}

// Format detection (plan 4.2): a legacy file starts with "Nomi:" and uses
// */- markers or a Javob: line. Anything else is parsed as v2; when neither
// parses, the v2 error is the one shown.
export function parseTeacherTestTextAny(text, { subjectName = null, defaultSeconds = 1800, allowWritten = false } = {}) {
  if (typeof text !== 'string') invalid(1, 'UTF-8 matn yuboring.');
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  if (trimmed.startsWith('{')) {
    let file;
    try { file = normalizeFileDuration(JSON.parse(trimmed)); }
    catch { invalidText(1, 'JSON tuzilishi xato. Faylni namunadagi shaklda yozing.'); }
    if (!file || typeof file !== 'object' || Array.isArray(file) || !Array.isArray(file.questions))
      invalidText(1, 'JSON faylda title va questions maydonlari bo‘lishi kerak.');
    // Same checks as saving, so a broken question is named in the preview, not after "Saqlash".
    checkTestFile(file);
    const defaulted = file.duration_seconds === undefined;
    if (defaulted) file = { ...file, duration_seconds: defaultSeconds };
    return { kind: 'ordinary', file, preview: ordinaryPreview(file, { subjectName, durationDefaulted: defaulted }) };
  }
  const firstLine = trimmed.split(/\r\n|\n|\r/).map(v => v.trim()).find(v => v.length > 0) ?? '';
  const legacy = /^Nomi:/i.test(firstLine) && (/\n\s*[-*]\s/m.test(text) || /^Javob:/im.test(text));
  if (legacy) {
    const file = parseTeacherTestText(text);
    const defaulted = file.duration_seconds === undefined;
    if (defaulted) file.duration_seconds = defaultSeconds;
    const preview = ordinaryPreview(file, { subjectName, durationDefaulted: defaulted });
    if (defaulted) preview.warnings = [`Vaqt yozilmagan — standart ${Math.round(defaultSeconds / 60)} daqiqa qo‘yildi.`];
    return { kind: 'ordinary', file, preview };
  }
  return parseTestTextV2(text, { subjectName, defaultSeconds, allowWritten });
}
