import {MATCHING_FORMAT, mixedProtocolError} from './staging-matching.ts';
import type {MixedAnswer, MixedAttempt, MixedSaveCommand, WrittenValue} from './staging-matching.ts';
import type {PilotAttempt, StagingStudentPort} from './staging-student-port.ts';

export type OpenAttempt = (PilotAttempt & {format?:undefined}) | MixedAttempt;
export type Edit = {questionId:string; itemId:string|null} &
  ({optionId:string|null; writtenValues?:never} | {writtenValues:WrittenValue[]; optionId?:never});
type Save = Edit & {key:string; expectedRevision:number};
const same = (a:Edit,b:Edit) => a.questionId === b.questionId && a.itemId === b.itemId;
const matches = (a:MixedAnswer,b:Edit) => a.question_id === b.questionId && a.item_id === b.itemId;

function current(a:OpenAttempt, edit:Edit) {
  if (a.format === MATCHING_FORMAT) {
    const row = a.answers.find(x=>matches(x,edit));
    return {revision:row?.revision ?? 0, equals:edit.writtenValues
      ? row?.written_values?.length === edit.writtenValues.length && row.written_values.every((v,i)=>
          v.field_id === edit.writtenValues![i].field_id && v.value === edit.writtenValues![i].value)
      : row?.choice_id === edit.optionId};
  }
  const row = a.answers.find(x=>x.questionId === edit.questionId);
  return {revision:row?.revision ?? 0, equals:row?.optionId === edit.optionId};
}

// Treat browser storage as untrusted. Only rebuild commands for slots in this authorized attempt.
function valid(a:OpenAttempt, s:Save) {
  if (!s || typeof s.key !== 'string' || !/^[a-f0-9-]{36}$/.test(s.key) ||
      !Number.isSafeInteger(s.expectedRevision) || s.expectedRevision < 0) return false;
  if (a.format !== MATCHING_FORMAT) return s.itemId === null && s.writtenValues === undefined &&
    a.questions.find(q=>q.id===s.questionId)?.options.some(o=>o.id===s.optionId);
  const q = a.questions.find(x=>x.id===s.questionId);
  if (!q) return false;
  if (q.type === 'written') {
    const fields = q.parts.find(p=>p.id===s.itemId)?.fields;
    return fields && s.optionId === undefined && Array.isArray(s.writtenValues) &&
      fields.length === s.writtenValues.length && fields.every((f,i)=>{
        const v=s.writtenValues![i];
        return v?.field_id===f.id && (v.value===null || (typeof v.value==='string' && v.value.length<=160));
      });
  }
  if (s.writtenValues !== undefined) return false;
  return q.type === 'matching' ? q.items.some(i=>i.id===s.itemId) &&
    (s.optionId===null || q.choices.some(c=>c.id===s.optionId)) :
    s.itemId===null && q.options.some(o=>o.id===s.optionId);
}

function apply(a:OpenAttempt, s:Save):OpenAttempt {
  const revision = s.expectedRevision + 1;
  if (a.format !== MATCHING_FORMAT) return {...a,answers:[
    ...a.answers.filter(x=>x.questionId!==s.questionId),{questionId:s.questionId,optionId:s.optionId!,revision}]};
  const row = {question_id:s.questionId,item_id:s.itemId,revision};
  return {...a,answers:[...a.answers.filter(x=>!matches(x,s)),s.writtenValues
    ? {...row,written_values:s.writtenValues} : {...row,choice_id:s.optionId}]};
}

export class PendingAnswers {
  private storage?:Storage;
  private name:string;
  private raw:string|null = null;
  private sent?:string;
  private saves:Save[] = [];
  confirmed:OpenAttempt;
  conflict = false;
  paused = false;
  volatile = false;

  constructor(person:string, attempt:OpenAttempt, previous?:PendingAnswers) {
    this.confirmed = attempt;
    this.name = 'ua.pending.v1:'+JSON.stringify([person,attempt.id,attempt.format]);
    try {
      this.storage = window.localStorage;
      this.raw = this.storage.getItem(this.name);
    } catch { this.volatile = true; }
    if (attempt.status !== 'in_progress') { this.persist(); return; }
    try {
      const rows = previous?.name === this.name && previous.volatile ? previous.saves :
        this.raw === null ? [] : JSON.parse(this.raw);
      if (!Array.isArray(rows) || !rows.every(s=>valid(attempt,s))) throw Error();
      for (const row of rows) {
        const remote = current(attempt,row);
        if (remote.revision===row.expectedRevision+1 && remote.equals) continue; // Lost receipt
        const expected = remote.revision + this.saves.filter(x=>same(x,row)).length;
        if (row.expectedRevision!==expected) this.conflict = true;
        this.saves.push(row);
      }
      this.sent = this.saves[0]?.key;
      if (!this.conflict && rows.length!==this.saves.length) this.persist();
    } catch { this.conflict = true; }
  }

  get size() { return this.saves.length; }
  get view() { return this.saves.reduce(apply,this.confirmed); }
  pending(questionId:string,itemId?:string) {
    return this.saves.some(s=>s.questionId===questionId && (itemId===undefined || itemId===s.itemId));
  }
  changedElsewhere() {
    try { return !!this.storage && this.storage.getItem(this.name)!==this.raw; }
    catch { return false; }
  }
  private persist() {
    if (!this.storage) return;
    try {
      if (this.storage.getItem(this.name)!==this.raw) { this.conflict=true; return; }
      const value = this.size ? JSON.stringify(this.saves) : null;
      if (value) this.storage.setItem(this.name,value);
      else this.storage.removeItem(this.name);
      this.raw = value;
      this.volatile = false;
    } catch { this.volatile = true; }
  }
  keepServer() {
    this.saves = [];
    this.conflict = false;
    this.paused = false;
    this.persist();
  }
  record(edit:Edit) {
    // Never change an operation that might already have reached the server.
    this.saves = this.saves.filter(s=>s.key===this.sent || !same(s,edit));
    const expectedRevision = current(this.confirmed,edit).revision + this.saves.filter(s=>same(s,edit)).length;
    this.saves.push({...edit,expectedRevision,key:crypto.randomUUID()});
    this.persist();
  }
  async sendNext(port:StagingStudentPort, live:()=>boolean) {
    const s = this.saves[0];
    if (!s || this.conflict || this.paused || !live()) return;
    this.sent = s.key;
    const base = {attemptId:this.confirmed.id,questionId:s.questionId,expectedRevision:s.expectedRevision};
    if (this.confirmed.format===MATCHING_FORMAT) {
      // mixedCommand validates every field and revision in decodeMixedAnswer.
      const change = s.writtenValues ? {writtenValues:s.writtenValues.map(({field_id,value})=>({field_id,value}))}
        : {optionId:s.optionId};
      await port.mixedCommand('saveAnswer',{...base,itemId:s.itemId,...change} as MixedSaveCommand,s.key);
    } else {
      const ack = await port.command('saveAnswer',{...base,optionId:s.optionId!},s.key);
      if (ack?.questionId!==s.questionId || ack.optionId!==s.optionId || ack.revision!==s.expectedRevision+1)
        throw mixedProtocolError();
    }
    if (!live()) return;
    this.confirmed = apply(this.confirmed,s);
    this.saves.shift();
    this.sent = undefined;
    this.persist();
  }
}
