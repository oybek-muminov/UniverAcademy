// TXT test import format v2 (owner template): titled sections for ordinary
// multiple-choice, matching and written questions, closed by an answer key.
// Pure text in, structured draft out; the server still owns every save gate.
import { randomUUID } from 'node:crypto';
import { secondsFromHours } from './duration.mjs';
import { validatePilotFormulas } from './validate-formula.mjs';
import { canonicalWrittenAnswer } from './written-question.mjs';
import { assessmentLayout, matchingChoiceLabels } from './assessment-layout.mjs';

const MAX_TITLE = 160;
export function invalidText(line, reason) {
  const detail = `${line}-qator: ${reason}`;
  throw Object.assign(new Error(detail), { status: 422, code: 'INVALID_TEXT_IMPORT', detail });
}
const implicitInvalid = (line, reason) => invalidText(line, reason);

// Split plain text into text/formula blocks: $...$ inline, $$...$$ block,
// \$ is a literal dollar, **bold** markers from Word are dropped.
export function splitTextBlocks(text) {
  const blocks = [];
  const pushText = value => { const clean = value.replace(/\*\*/g, ''); if (clean) blocks.push({ type: 'text', markdown: clean }); };
  const pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\$/g;
  let last = 0, match;
  while ((match = pattern.exec(text)) !== null) {
    pushText(text.slice(last, match.index));
    if (match[0] === '\\$') pushText('$');
    else if (match[1] !== undefined) blocks.push({ type: 'formula', latex: match[1], display: 'block' });
    else blocks.push({ type: 'formula', latex: match[2], display: 'inline' });
    last = pattern.lastIndex;
  }
  pushText(text.slice(last));
  // An unmatched $ is a formula the teacher forgot to close.
  if (blocks.some(b => b.type === 'text' && b.markdown.includes('$'))) return { blocks, unclosed: true };
  return { blocks: blocks.length ? blocks : [{ type: 'text', markdown: '' }] };
}
function checkedBlocks(text, line, invalid) {
  const { blocks, unclosed } = splitTextBlocks(text);
  if (unclosed) invalid(line, 'Formula yopilmagan ($ belgisi).');
  for (const block of blocks) {
    if (block.type !== 'formula') continue;
    try { validatePilotFormulas([{ prompt_blocks: [block], options: [], explanation_blocks: [] }]); }
    catch { invalid(line, `Formula o‘qilmadi: $${block.latex}$`); }
  }
  return blocks;
}
export function textToBlocks(text, invalid = implicitInvalid, line = 1) {
  return checkedBlocks(text, line, invalid);
}
const plainText = blocks => blocks.map(b => b.type === 'formula' ? '$' + b.latex + '$' : b.markdown).join('');

const normalizeSubject = v => String(v).toLowerCase().replace(/[‘’'`ʻ]/g, "'").replace(/\s+/g, ' ').trim();

// Shared preview shape for already-parsed ordinary files (legacy TXT / JSON).
export function ordinaryPreview(file, { subjectName = null, durationDefaulted = false } = {}) {
  const questions = (file.questions ?? []).map((q, i) => ({
    number: i + 1, kind: 'variant', text: String(q.text ?? ''),
    answer: Number.isInteger(q.correctIndex) && Array.isArray(q.options)
      ? `${'ABCD'[q.correctIndex] ?? ''}) ${q.options[q.correctIndex] ?? ''}` : '',
  }));
  return {
    title: file.title ?? '', subjectName, durationSeconds: file.duration_seconds ?? null, durationDefaulted,
    questionCount: questions.length, scoreSlots: questions.length, warnings: [], questions,
  };
}
const roman = new Map(Object.entries({ I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }));
function sectionOf(text) {
  const t = text.toLowerCase();
  if (/variant/.test(t)) return 'ordinary';
  if (/moslash/.test(t)) return 'matching';
  if (/yozma/.test(t)) return 'written';
  return null;
}
function checkedDuration(seconds, line) {
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400)
    invalidText(line, 'Davomiylikni 24 soatgacha kiriting. Masalan, «Vaqt: 40 daqiqa» yoki «Vaqt: 1,5 soat».');
  return seconds;
}
function parseVaqt(value, line) {
  let m;
  if ((m = /^Vaqt\s*\(\s*soat\s*\)\s*:\s*(.+)$/i.exec(value))) return checkedDuration(secondsFromHours(m[1]), line);
  if ((m = /^Vaqt\s*\(\s*soniya\s*\)\s*:\s*(\d+)$/i.exec(value))) return checkedDuration(Number(m[1]), line);
  if ((m = /^Vaqt\s*:\s*(.+)$/i.exec(value))) {
    const unit = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(daqiqa|soat|daq\.?|min)\.?$/i.exec(m[1].trim());
    if (!unit) invalidText(line, 'Vaqtni «40 daqiqa» yoki «1,5 soat» shaklida yozing.');
    const isHours = /^soat$/i.test(unit[2]);
    return checkedDuration(isHours ? secondsFromHours(unit[1]) : Math.round(Number(unit[1].replace(',', '.')) * 60), line);
  }
  return invalidText(line, 'Vaqtni «Vaqt: 40 daqiqa» shaklida yozing.');
}
const keyOf = (number, label) => label ? `${number}(${label})` : `${number}`;

export function parseTestTextV2(text, { subjectName = null, defaultSeconds = 1800, allowWritten = false } = {}) {
  if (typeof text !== 'string') invalidText(1, 'UTF-8 matn yuboring.');
  const source = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  // Lines starting with # are notes for the teacher (the sample's guide) and are never read as test content.
  const lines = source.map((value, index) => ({ value: value.trim(), line: index + 1 })).filter(row => row.value.length > 0 && !row.value.startsWith('#'));
  const warnings = [];
  if (lines.some(row => /\[rasm/i.test(row.value) || /\.(png|jpe?g|svg)\b/i.test(row.value)))
    warnings.push('Rasmlarni saqlagandan keyin muharrirda qo‘shing.');
  let cursor = 0;
  const peek = () => lines[cursor];
  const isSection = v => /^[IVXLCDM]+\.\s*.+$/.test(v);
  const isKeyHeading = v => /^Javoblar\s+kaliti\s*:?\s*$/i.test(v) || /^Javoblar\s*:\s*$/i.test(v);
  const isNumbered = v => /^\d+[.)]\s*/.test(v);
  const isPart = (v, n) => new RegExp('^' + n + '\\([a-z]\\)[.)]\\s*').test(v);
  const isOptionStart = v => /^[A-Za-z][.)]\s*/.test(v) || /^[-*]\s*/.test(v);

  // Header: title is the first non-empty line; Fan/Vaqt/Ko‘rsatma follow in any order.
  let title = null, titleLine = 1, fan = null, fanLine = 0, durationSeconds = null, instructionsText = '';
  while (cursor < lines.length) {
    const row = lines[cursor];
    if (title === null) {
      if (/^(Fan|Vaqt)\b/i.test(row.value) || /^Ko‘rsatma\b|^Ko'rsatma\b|^Ko’rsatma\b/i.test(row.value))
        invalidText(row.line, 'Test nomini birinchi qatorga yozing.');
      title = row.value.replace(/^Nomi:\s*/i, '').trim();
      titleLine = row.line;
      cursor += 1;
      continue;
    }
    let m;
    if ((m = /^Fan\s*:\s*(.+)$/i.exec(row.value))) { fan = m[1].trim(); fanLine = row.line; cursor += 1; continue; }
    if (/^Vaqt\b/i.test(row.value)) { durationSeconds = parseVaqt(row.value, row.line); cursor += 1; continue; }
    if ((m = /^Ko['‘’ʻ]rsatma\s*:\s*(.*)$/i.exec(row.value))) {
      const parts = m[1] ? [m[1]] : [];
      cursor += 1;
      while (cursor < lines.length) {
        const next = lines[cursor].value;
        if (isSection(next) || isKeyHeading(next) || isNumbered(next) || /^Fan\s*:|^Vaqt\b/i.test(next)) break;
        parts.push(next);
        cursor += 1;
      }
      instructionsText = parts.join(' ');
      continue;
    }
    break;
  }
  if (!title) invalidText(1, 'Test nomini birinchi qatorga yozing.');
  if ([...title].length > MAX_TITLE) invalidText(titleLine, 'Sarlavha 160 belgigacha bo‘lishi kerak.');
  if (fan !== null && subjectName && normalizeSubject(fan) !== normalizeSubject(subjectName))
    invalidText(fanLine, `faylda «${fan}» yozilgan, siz «${subjectName}» fanini tanlagansiz.`);
  const durationDefaulted = durationSeconds === null;
  if (durationDefaulted) durationSeconds = defaultSeconds;
  if (durationDefaulted) warnings.push(`Vaqt yozilmagan — standart ${Math.round(durationSeconds / 60)} daqiqa qo‘yildi.`);

  const blocksOf = (value, line) => checkedBlocks(value, line, invalidText);
  const expectNumber = at => {
    const row = lines[cursor];
    const m = row && /^(\d+)[.)]\s*(.+)$/.exec(row.value);
    if (!m || Number(m[1]) !== expected) invalidText(row?.line ?? source.length, `Savol raqami ${expected} bo‘lishi kerak edi (topildi: ${m ? m[1] : '—'}).`);
    cursor += 1;
    return { row, text: m[2].trim() };
  };
  let expected = 1;
  const rawQuestions = []; // {kind, number(s), stem..., options, items, parts, line}
  let sectionType = null, sectionLine = 0, sectionRange = null, sectionFirst = null, sectionLast = null;
  const closeSection = () => {
    if (sectionRange && sectionFirst !== null && (sectionFirst !== sectionRange[0] || sectionLast !== sectionRange[1]))
      invalidText(sectionLine, `Bo‘lim sarlavhasidagi (${sectionRange[0]}–${sectionRange[1]}) raqamlari savollar bilan mos kelmadi (${sectionFirst}–${sectionLast}).`);
  };
  const noteNumber = n => { if (sectionFirst === null) sectionFirst = n; sectionLast = n; };

  function parseOrdinary() {
    const { row, text } = expectNumber();
    const stemParts = [text];
    while (cursor < lines.length) {
      const v = lines[cursor].value;
      if (isOptionStart(v) || isSection(v) || isKeyHeading(v) || isNumbered(v)) break;
      stemParts.push(v); cursor += 1;
    }
    const options = [];
    let inlineCorrect = null;
    let letterMode = null;
    while (cursor < lines.length) {
      const v = lines[cursor].value;
      const letter = /^([A-Za-z])[.)]\s*(.+)$/.exec(v);
      const star = /^([-*])\s*(.+)$/.exec(v);
      if (letter && letterMode !== 'star') {
        letterMode = 'letter';
        const want = 'ABCD'[options.length];
        if (want && letter[1].toUpperCase() !== want) invalidText(lines[cursor].line, `${expected}-savolda variantlar A), B), C), D) ketma-ketligida yozing.`);
        options.push(letter[2].trim());
        cursor += 1;
      } else if (star && letterMode !== 'letter') {
        letterMode = 'star';
        if (star[1] === '*') {
          if (inlineCorrect !== null) invalidText(lines[cursor].line, 'Faqat bitta to‘g‘ri javobni * bilan belgilang.');
          inlineCorrect = options.length;
        }
        options.push(star[2].trim());
        cursor += 1;
      } else if (/^Javob:\s*([ABCD])$/i.test(v)) {
        const letterAnswer = /^Javob:\s*([ABCD])$/i.exec(v)[1].toUpperCase();
        if (inlineCorrect !== null) invalidText(lines[cursor].line, 'To‘g‘ri javob ikki marta yozilgan.');
        inlineCorrect = 'ABCD'.indexOf(letterAnswer);
        cursor += 1;
        break;
      } else break;
      // Continuation lines belong to the current option.
      while (cursor < lines.length) {
        const v2 = lines[cursor].value;
        if (isOptionStart(v2) || isSection(v2) || isKeyHeading(v2) || isNumbered(v2) || /^Javob:\s*[ABCD]$/i.test(v2)) break;
        options[options.length - 1] += ' ' + v2;
        cursor += 1;
      }
    }
    if (options.length !== 4) invalidText(row.line, `${expected}-savolda ${options.length} ta variant bor, 4 ta bo‘lishi kerak.`);
    const item = { kind: 'ordinary', number: expected, line: row.line, stem: stemParts.join(' '), options, inlineCorrect };
    noteNumber(expected);
    expected += 1;
    return item;
  }

  function parseMatching() {
    const startLine = lines[cursor]?.line ?? source.length;
    let common = '';
    if (/^Umumiy\s+shart\s*:/i.test(lines[cursor]?.value ?? '')) {
      common = lines[cursor].value.replace(/^Umumiy\s+shart\s*:\s*/i, '');
      cursor += 1;
      while (cursor < lines.length && !/^[A-Z][.)]\s*/.test(lines[cursor].value) && !isNumbered(lines[cursor].value) && !isSection(lines[cursor].value)) {
        common += ' ' + lines[cursor].value;
        cursor += 1;
      }
    }
    const options = [];
    while (cursor < lines.length) {
      const v = lines[cursor].value;
      const m = /^([A-Z])[.)]\s*(.+)$/.exec(v);
      if (!m) break;
      if (options.length >= 26) invalidText(lines[cursor].line, 'Variantlar 26 tadan oshmasligi kerak.');
      const want = matchingChoiceLabels[options.length];
      if (m[1] !== want) invalidText(lines[cursor].line, `Variantlar ${want}) bilan boshlanishi kerak edi (topildi: ${m[1]}).`);
      options.push(m[2].trim());
      cursor += 1;
      while (cursor < lines.length && !/^[A-Z][.)]\s*/.test(lines[cursor].value) && !isNumbered(lines[cursor].value) && !isSection(lines[cursor].value) && !isKeyHeading(lines[cursor].value)) {
        options[options.length - 1] += ' ' + lines[cursor].value;
        cursor += 1;
      }
    }
    if (options.length < 2) invalidText(startLine, 'Moslashtirishda kamida 2 ta variant yozing.');
    const items = [];
    while (cursor < lines.length && isNumbered(lines[cursor].value) && !isSection(lines[cursor].value)) {
      const { row, text } = expectNumber();
      const parts = [text];
      cursor += 0;
      while (cursor < lines.length && !isNumbered(lines[cursor].value) && !isSection(lines[cursor].value) && !isKeyHeading(lines[cursor].value)) {
        parts.push(lines[cursor].value);
        cursor += 1;
      }
      items.push({ number: expected, line: row.line, text: parts.join(' ') });
      noteNumber(expected);
      expected += 1;
    }
    if (!items.length) invalidText(startLine, 'Moslashtirishda kamida bitta band yozing.');
    return { kind: 'matching', common, line: startLine, options, items };
  }

  function parseWritten() {
    const { row, text } = expectNumber();
    if (!allowWritten) invalidText(row.line, 'Yozma javobli savollar hozir bu kabinetda yoqilmagan.');
    const number = expected;
    const stemParts = [text];
    while (cursor < lines.length) {
      const v = lines[cursor].value;
      if (isPart(v, number) || isNumbered(v) || isSection(v) || isKeyHeading(v)) break;
      stemParts.push(v); cursor += 1;
    }
    const parts = [];
    while (cursor < lines.length && isPart(lines[cursor].value, number)) {
      const m = new RegExp('^' + number + '\\(([a-z])\\)[.)]\\s*(.+)$').exec(lines[cursor].value);
      const want = 'abcdefgh'[parts.length];
      if (m[1] !== want) invalidText(lines[cursor].line, `${number}-savol qismlari a), b), ... ketma-ketligida yozing.`);
      const partLine = lines[cursor].line;
      const partParts = [m[2].trim()];
      cursor += 1;
      while (cursor < lines.length && !isPart(lines[cursor].value, number) && !isNumbered(lines[cursor].value) && !isSection(lines[cursor].value) && !isKeyHeading(lines[cursor].value)) {
        partParts.push(lines[cursor].value);
        cursor += 1;
      }
      parts.push({ label: want, line: partLine, text: partParts.join(' ') });
    }
    if (!parts.length) parts.push({ label: 'a', line: row.line, text: stemParts.join(' '), solo: true });
    noteNumber(number);
    expected += 1;
    return { kind: 'written', number, line: row.line, stem: parts[0].solo ? '' : stemParts.join(' '), parts };
  }

  while (cursor < lines.length) {
    const v = lines[cursor].value;
    if (isSection(v)) {
      closeSection();
      const text = v.replace(/^[IVXLCDM]+\.\s*/, '');
      sectionType = sectionOf(text);
      sectionLine = lines[cursor].line;
      const range = /\((\d+)\s*[–—-]\s*(\d+)\)/.exec(text);
      sectionRange = range ? [Number(range[1]), Number(range[2])] : null;
      sectionFirst = null; sectionLast = null;
      if (!sectionType) invalidText(lines[cursor].line, 'Bo‘lim sarlavhasiga savol turini yozing (variantli, moslashtirish yoki yozma).');
      cursor += 1;
      continue;
    }
    if (isKeyHeading(v)) break;
    if (sectionType === 'matching' || (!sectionType && /^Umumiy\s+shart\s*:/i.test(v))) { rawQuestions.push(parseMatching()); continue; }
    if (sectionType === 'written') { rawQuestions.push(parseWritten()); continue; }
    if (sectionType === 'ordinary') { rawQuestions.push(parseOrdinary()); continue; }
    // No heading: infer from the shape ahead.
    const ahead = lines.slice(cursor, cursor + 8).map(r => r.value);
    const numbered = /^(\d+)[.)]\s*/.exec(v);
    if (!numbered) invalidText(lines[cursor].line, 'Savol raqamini yozing (masalan, «1. ...»).');
    const n = Number(numbered[1]);
    if (ahead.some(x => isPart(x, n))) { sectionType = 'written'; rawQuestions.push(parseWritten()); continue; }
    if (ahead.some(x => /^[A-Da-d][.)]\s*/.test(x) || /^[-*]\s*/.test(x))) { sectionType = 'ordinary'; rawQuestions.push(parseOrdinary()); continue; }
    sectionType = 'written';
    rawQuestions.push(parseWritten());
  }
  closeSection();
  if (!rawQuestions.length) invalidText(source.length, 'Kamida bitta savol kiriting.');

  // Answer key.
  const answers = new Map(); // key -> {value, line}
  let keyLine = lines[cursor]?.line ?? source.length;
  if (cursor < lines.length && isKeyHeading(lines[cursor].value)) {
    keyLine = lines[cursor].line;
    cursor += 1;
    while (cursor < lines.length) {
      const row = lines[cursor];
      const m = /^(\d+(?:\([a-h]\))?)\s*(?::|\)|[-–—])\s*(.+)$/.exec(row.value);
      if (!m) invalidText(row.line, 'Kalit qatorini «1: B» shaklida yozing.');
      const key = m[1].toLowerCase();
      if (answers.has(key)) invalidText(row.line, `Kalitda ${m[1]} takrorlangan.`);
      answers.set(key, { value: m[2].trim(), line: row.line });
      cursor += 1;
    }
  }
  const keyOptions = [];
  const rows = [];
  const previewQuestions = [];
  let position = 0;
  const takeKey = (key, line) => {
    const found = answers.get(key.toLowerCase());
    if (!found) { keyOptions.push(key); return null; }
    answers.delete(key.toLowerCase());
    return found;
  };
  for (const q of rawQuestions) {
    position += 1;
    if (q.kind === 'ordinary') {
      const key = takeKey(keyOf(q.number), q.line);
      let correctIndex = q.inlineCorrect;
      if (key) {
        if (!/^[A-Za-z]$/.test(key.value)) invalidText(key.line, `${q.number}-savol kaliti bitta harf bo‘lishi kerak.`);
        const fromKey = 'ABCD'.indexOf(key.value.toUpperCase());
        if (fromKey < 0) invalidText(key.line, `${q.number}-savol uchun «${key.value.toUpperCase()}» varianti yo‘q.`);
        if (correctIndex !== null && correctIndex !== fromKey) invalidText(key.line, `${q.number}-savolda to‘g‘ri javob ikki marta zid yozilgan.`);
        correctIndex = fromKey;
      }
      if (correctIndex === null || correctIndex === undefined) { keyOptions.push(String(q.number)); continue; }
      const id = randomUUID();
      const options = q.options.map((text, i) => ({ id: randomUUID(), blocks: blocksOf(text, q.line) }));
      rows.push({ id, position, record: { id, position, prompt_blocks: blocksOf(q.stem, q.line), options,
        correct_option_id: options[correctIndex].id, explanation_blocks: [] } });
      previewQuestions.push({ number: q.number, kind: 'variant', text: plainText(blocksOf(q.stem, q.line)),
        answer: `${'ABCD'[correctIndex]}) ${plainText(options[correctIndex].blocks)}` });
    } else if (q.kind === 'matching') {
      const groupId = randomUUID();
      const choices = q.options.map((text, i) => ({ id: randomUUID(), label: matchingChoiceLabels[i], blocks: blocksOf(text, q.line) }));
      const items = [];
      for (const [index, item] of q.items.entries()) {
        const key = takeKey(keyOf(item.number), item.line);
        if (!key) continue;
        if (!/^[A-Za-z]$/.test(key.value)) invalidText(key.line, `${item.number}-band kaliti bitta harf bo‘lishi kerak.`);
        const choiceIndex = matchingChoiceLabels.indexOf(key.value.toUpperCase());
        if (choiceIndex < 0 || choiceIndex >= choices.length) invalidText(key.line, `${item.number}-band uchun «${key.value.toUpperCase()}» varianti yo‘q.`);
        items.push({ id: randomUUID(), position: index + 1, prompt_blocks: blocksOf(item.text, item.line), correct_choice_id: choices[choiceIndex].id, _number: item.number, _letter: key.value.toUpperCase() });
      }
      if (items.length !== q.items.length) continue;
      const cleanItems = items.map(({ _number, _letter, ...rest }) => rest);
      rows.push({ id: groupId, position, record: { type: 'matching', version: 1, id: groupId, position,
        group: { type: 'matching', version: 1, id: groupId, prompt_blocks: blocksOf(q.common || 'Har bir bandga mos variantni tanlang.', q.line), choices, items: cleanItems } } });
      for (const item of items)
        previewQuestions.push({ number: item._number, kind: 'moslashtirish', text: plainText(blocksOf(q.items.find(i => i.number === item._number).text, item.line)),
          answer: `${item._number} → ${item._letter}) ${plainText(choices[matchingChoiceLabels.indexOf(item._letter)].blocks)}` });
    } else {
      const id = randomUUID();
      const parts = [];
      let missing = false;
      for (const part of q.parts) {
        const key = takeKey(keyOf(q.number, part.label), part.line);
        if (!key) { missing = true; continue; }
        const alternatives = key.value.split('|').map(s => s.trim()).filter(Boolean);
        if (!alternatives.length || alternatives.length > 12) invalidText(key.line, `${q.number}${'(' + part.label} kalitida 1–12 ta javob yozing.`);
        let mode = null, unit = '', accepted = [];
        for (const alt of alternatives) {
          const num = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/.exec(alt);
          const isNumber = num && canonicalWrittenAnswer(num[1], 'number') !== null;
          const altMode = isNumber ? 'number' : 'text';
          if (mode === null) mode = altMode;
          if (altMode !== mode) invalidText(key.line, `${q.number}(${part.label}) javoblari bitta turda bo‘lishi kerak.`);
          if (isNumber) {
            const altUnit = num[2].trim();
            if (accepted.length && altUnit !== unit) invalidText(key.line, `${q.number}(${part.label}) javob birliklari bir xil bo‘lishi kerak.`);
            unit = altUnit;
            accepted.push(num[1].trim());
          } else {
            if ([...alt].length > 160) invalidText(key.line, `${q.number}(${part.label}) javobi 160 belgidan uzun.`);
            accepted.push(alt);
          }
        }
        if (new Set(accepted.map(a => canonicalWrittenAnswer(a, mode))).size !== accepted.length)
          invalidText(key.line, `${q.number}(${part.label}) javoblari takrorlangan.`);
        parts.push({ id: randomUUID(), label: part.label, prompt_blocks: blocksOf(part.text, part.line),
          fields: [{ id: randomUUID(), label: '', mode, unit, accepted }] });
        previewQuestions.push({ number: q.number, label: part.label, kind: 'yozma', text: plainText(blocksOf(part.text, part.line)),
          answer: `${q.number}(${part.label}): ${accepted.map(a => mode === 'number' && unit ? `${a} ${unit}` : a).join(' | ')}` });
      }
      if (missing) continue;
      rows.push({ id, position, record: { type: 'written', version: 1, id, position,
        prompt_blocks: q.stem ? blocksOf(q.stem, q.line) : [], parts } });
    }
  }
  // A question can be reported twice (no key line, then no answer): name each once.
  if (keyOptions.length) invalidText(keyLine, `Kalitda yetishmayapti: ${[...new Set(keyOptions)].join(', ')}.`);
  if (answers.size) invalidText([...answers.values()][0].line, `Kalitda ortiqcha yozuv: ${[...answers.keys()][0]}.`);
  if (!rows.length) invalidText(source.length, 'Kamida bitta to‘liq savol kiriting.');

  let layout;
  try { layout = assessmentLayout(rows); }
  catch { invalidText(source.length, 'Test juda katta: savollar yoki ball kataklari chegaradan oshdi.'); }
  const instructions_blocks = instructionsText ? blocksOf(instructionsText, titleLine) : undefined;
  const preview = {
    title, subjectName: fan, durationSeconds, durationDefaulted,
    questionCount: layout.questionCount, scoreSlots: layout.scoreSlots, warnings,
    questions: previewQuestions,
  };
  const hasTyped = rows.some(row => row.record.type === 'matching' || row.record.type === 'written');
  if (!hasTyped) {
    const file = { title, duration_seconds: durationSeconds, questions: rows.map(row => row.record).map((record, i) => ({
      text: plainText(record.prompt_blocks), options: record.options.map(o => plainText(o.blocks)),
      correctIndex: record.options.findIndex(o => o.id === record.correct_option_id),
    })) };
    if (instructions_blocks) file.instructions_blocks = instructions_blocks;
    return { kind: 'ordinary', file, preview };
  }
  return { kind: 'mixed', draft: { title, duration_seconds: durationSeconds,
    instructions_blocks: instructions_blocks ?? [{ type: 'text', markdown: 'Har bir savolga uning turiga mos javob bering.' }],
    grading_config: { individual_enabled: false }, rows }, preview };
}
