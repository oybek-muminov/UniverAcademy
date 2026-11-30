import {normalizeMatchingQuestion, projectMatchingQuestion} from './matching-question.mjs';

const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const ordinal = value => Number.isSafeInteger(value) && value > 0;
const invalid = () => { throw new TypeError('Invalid matching draft record'); };

function hasDataFields(value, fields) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  return Reflect.ownKeys(value).length === fields.length && fields.every(key =>
    Object.hasOwn(Object.getOwnPropertyDescriptor(value,key) ?? {}, 'value'));
}

function freezeOwned(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freezeOwned(item);
    return Object.freeze(value);
  }
  return value;
}

export function encodeMatchingDraftRecord(group, position, validateBlock) {
  if (!ordinal(position)) invalid();
  const copy = normalizeMatchingQuestion(group, validateBlock);
  return freezeOwned({type:'matching',version:1,id:copy.id,position,group:copy});
}

export function decodeMatchingDraftRecord(row, validateBlock) {
  if (!hasDataFields(row,['id','position','record']) || !uuid(row.id) || !ordinal(row.position)) invalid();
  const record = row.record;
  if (!hasDataFields(record,['type','version','id','position','group']) ||
      record.type !== 'matching' || record.version !== 1 ||
      record.id !== row.id || record.position !== row.position) invalid();
  const decoded = encodeMatchingDraftRecord(record.group, record.position, validateBlock);
  if (decoded.id !== row.id) invalid();
  return decoded;
}

export function projectMatchingDraftPreview(row, validateBlock, projectBlocks) {
  const record = decodeMatchingDraftRecord(row, validateBlock);
  return freezeOwned({...projectMatchingQuestion(record.group,validateBlock,projectBlocks),position:record.position});
}
