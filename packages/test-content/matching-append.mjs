import { validateMixedDraftRows } from './mixed-draft-preview.mjs';

const invalid = () => { throw new TypeError('INVALID_MATCHING_APPEND'); };
const itemCount = row => row.record.type === 'matching' ? row.record.group.items.length : 1;

// Pure append plan. The caller supplies the canonical rows under the target draft's lock.
// Persist only appendedRow and the new revision; never rewrite the existing rows.
export function planMatchingAppend(existingRows, group, validators) {
  if (!Array.isArray(existingRows) || existingRows.length >= 200 || validators?.individualEnabled !== false) invalid();
  const existing = validateMixedDraftRows(existingRows,validators);
  const position = (existing.at(-1)?.position ?? 0) + 1;
  if (!Number.isSafeInteger(position)) invalid();
  const groupId = group && Object.getOwnPropertyDescriptor(group,'id');
  if (!groupId?.enumerable || !Object.hasOwn(groupId,'value')) invalid();
  const id = groupId.value;
  const candidate = {id,position,record:{type:'matching',version:1,id,position,group}};
  const rows = validateMixedDraftRows([...existing,candidate],validators);
  const appendedRow = rows.at(-1);
  const firstNumber = 1 + existing.reduce((total,row)=>total+itemCount(row),0);
  const lastNumber = firstNumber + itemCount(appendedRow) - 1;
  return Object.freeze({appendedRow,firstNumber,lastNumber,rows});
}
