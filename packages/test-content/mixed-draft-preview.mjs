import {decodeMatchingDraftRecord, projectMatchingDraftPreview} from './matching-draft-record.mjs';

import {normalizeWrittenRecord,projectWrittenRecord} from './written-question.mjs';
import {assessmentLayout} from './assessment-layout.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const owns = (object,key) => Object.hasOwn(object,key);
const bad = () => { throw new TypeError('INVALID_MIXED_DRAFT'); };
const isId = value => typeof value === 'string' && uuid.test(value);

function copy(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
  if (typeof value !== 'object' || ancestors.has(value)) bad();
  const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : ![Object.prototype,null].includes(proto)) bad();
  ancestors.add(value);
  const fields = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(fields).filter(key => !array || key !== 'length');
  if (array && (keys.length !== value.length || keys.some((key,index) => key !== String(index)))) bad();
  const entries = keys.map(key => {
    const descriptor = fields[key];
    if (typeof key !== 'string' || !owns(descriptor,'value') || !descriptor.enumerable) bad();
    return [key,copy(descriptor.value,ancestors)];
  });
  ancestors.delete(value);
  return Object.freeze(array ? entries.map(pair => pair[1]) : Object.fromEntries(entries));
}

function exact(value, required, optional=[]) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => owns(value,key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function approved(check, value) {
  if (check(value) !== true) bad();
}

function authored(block, options) {
  if (block?.type === 'text') {
    if (!exact(block,['type','markdown']) || typeof block.markdown !== 'string') bad();
  } else if (block?.type === 'formula') {
    if (!exact(block,['type','latex','display']) || typeof block.latex !== 'string' || !['inline','block'].includes(block.display)) bad();
    approved(options.validateFormula,block);
  } else if (block?.type === 'image') {
    if (!exact(block,['type','asset_id','alt'],['caption']) || !isId(block.asset_id) || typeof block.alt !== 'string' ||
      (owns(block,'caption') && typeof block.caption !== 'string')) bad();
    approved(options.ownsAsset,block.asset_id);
  } else bad();
  approved(options.validateBlock,block);
  return true;
}

function checkOptions(options, needsProjection) {
  if (!options || typeof options.individualEnabled !== 'boolean' ||
    ['validateOrdinary','validateBlock','ownsAsset','validateFormula',...(needsProjection ? ['projectBlocks'] : [])]
      .some(key => typeof options[key] !== 'function')) bad();
}

function validate(rows, options) {
  const safe = copy(rows);
  if (!Array.isArray(safe)) bad();
  const ids = new Set(), positions = new Set();
  for (const row of safe) {
    if (!exact(row,['id','position','record']) || !isId(row.id) || !Number.isSafeInteger(row.position) ||
      row.position < 1 || ids.has(row.id.toLowerCase()) || positions.has(row.position)) bad();
    ids.add(row.id.toLowerCase());
    positions.add(row.position);
    const record = row.record;
    if (!record || typeof record !== 'object' || Array.isArray(record)) bad();
    if (owns(record,'type') || owns(record,'version')) {
      if(record.type==='written'&&options.allowWritten===true&&!options.individualEnabled){
        if(record.id!==row.id||record.position!==row.position)bad();
        normalizeWrittenRecord(record,block=>authored(block,options));
        continue;
      }
      if (options.individualEnabled || record.type !== 'matching' || record.version !== 1) bad();
      decodeMatchingDraftRecord(row,block => authored(block,options));
      continue;
    }
    if (!exact(record,['id','position','prompt_blocks','options','correct_option_id','explanation_blocks'],['individual_points']) ||
      record.id !== row.id || record.position !== row.position || !Array.isArray(record.options) ||
      record.options.length !== 4 || !Array.isArray(record.prompt_blocks) || !Array.isArray(record.explanation_blocks)) bad();
    const choices = new Set();
    for (const option of record.options) {
      if (!exact(option,['id','blocks']) || !isId(option.id) || choices.has(option.id.toLowerCase()) || !Array.isArray(option.blocks)) bad();
      choices.add(option.id.toLowerCase());
      for (const block of option.blocks) authored(block,options);
    }
    const hasPoints=owns(record,'individual_points'), points=record.individual_points;
    // Existing QuestionWrite accepts omission or null in ordinary non-individual mode.
    // Decimal precision/range for present strings remains with the injected QuestionWrite validator.
    if (!record.options.some(option => option.id === record.correct_option_id) ||
      options.individualEnabled && (!hasPoints || points === null) ||
      hasPoints && points !== null && (typeof points !== 'string' || !points.trim())) bad();
    for (const block of [...record.prompt_blocks,...record.explanation_blocks]) authored(block,options);
    approved(options.validateOrdinary,record);
  }
  assessmentLayout(safe);
  return Object.freeze([...safe].sort((a,b)=>a.position-b.position));
}

function project(source, projectBlocks) {
  const result = copy(projectBlocks(source));
  if (!Array.isArray(result) || result.length !== source.length) bad();
  for (const [index,b] of result.entries()) {
    const before = source[index];
    if (b?.type !== before.type) bad();
    if (b.type === 'text') {
      if (!exact(b,['type','markdown']) || b.markdown !== before.markdown) bad();
    } else if (b.type === 'formula') {
      if (!exact(b,['type','latex','display']) || b.latex !== before.latex || b.display !== before.display) bad();
    } else if (b.type === 'image') {
      if (!exact(b,['type','asset','alt'],['caption']) || b.alt !== before.alt || owns(b,'caption') !== owns(before,'caption') ||
        b.caption !== before.caption || !exact(b.asset,['asset_id','url','expires_at','content_type']) ||
        b.asset.asset_id !== before.asset_id || !['url','expires_at'].every(key => typeof b.asset[key] === 'string' && b.asset[key]) ||
        !['image/png','image/jpeg','image/webp'].includes(b.asset.content_type)) bad();
    } else bad();
  }
  return result;
}

/** Pure, synchronous draft validation. Callbacks must return literal true, not coercible values. */
export function validateMixedDraftRows(rows, options) {
  try { checkOptions(options,false); return validate(rows,options); }
  catch { return bad(); }
}

/** Pure learner-style preview, with no grading fields or answer keys. */
export function projectMixedDraftPreview(rows, options) {
  try {
    checkOptions(options,true);
    const validated = validate(rows,options);
    const render = blocks => project(copy(blocks),options.projectBlocks);
    return Object.freeze(validated.map(row => {
      const {id,position,record} = row;
      if (record.type === 'matching') return copy(projectMatchingDraftPreview(row,block=>authored(block,options),render));
      if(record.type==='written')return copy(projectWrittenRecord(record,render));
      return copy({id,position,prompt_blocks:render(record.prompt_blocks),
        options:record.options.map(option=>({id:option.id,blocks:render(option.blocks)}))});
    }));
  } catch { return bad(); }
}
