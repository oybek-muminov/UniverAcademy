import assert from 'node:assert/strict';
import test from 'node:test';
import {encodeMatchingDraftRecord, decodeMatchingDraftRecord, projectMatchingDraftPreview} from '../../packages/test-content/matching-draft-record.mjs';
import {scoreMatchingQuestion} from '../../packages/test-content/matching-question.mjs';

const uuid = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const txt = markdown => ({type:'text',markdown});
const valid = block => block.type !== 'text' || Boolean(block.markdown);
const fixture = () => ({
  type:'matching',version:1,id:uuid(90),
  prompt_blocks:[txt('Shared prompt'),{type:'image',asset_id:uuid(91),alt:'Shared graph',caption:'Graph 1'}],
  choices:[...'ABCDEF'].map((label,i)=>({id:uuid(10+i),label,blocks:[i===5
    ? {type:'formula',latex:'x^2',display:'inline'} : txt(label)]})),
  items:[0,1,2].map(i=>({id:uuid(20+i),position:i+1,prompt_blocks:[txt('Item '+i)],
    correct_choice_id:uuid(i===2 ? 14 : 11)})),
});
const row = (group=fixture(),position=2) => ({id:group.id,position,
  record:JSON.parse(JSON.stringify(encodeMatchingDraftRecord(group,position,valid)))});
const project = list => list.map(block => {
  if (block.type!=='image') return {...block};
  const {asset_id,...rest}=block;
  return {...rest,asset:{asset_id,url:'/synthetic/graph',expires_at:'2030-01-01T00:00:00Z',content_type:'image/png'}};
});

test('round trips one matching record with stable position, A-F labels, graph and scoring metadata', () => {
  const original=fixture();
  const before=structuredClone(original);
  const source=row(original);
  const restored=decodeMatchingDraftRecord(source,valid);
  assert.equal(restored.id,original.id);
  assert.equal(restored.position,2);
  assert.deepEqual(restored.group,before);
  assert.deepEqual(restored.group.choices.map(x=>x.label),[...'ABCDEF']);
  assert.deepEqual(scoreMatchingQuestion(restored.group,[{item_id:uuid(20),choice_id:uuid(11)},
    {item_id:uuid(21),choice_id:uuid(11)}],valid),{correct:2,maximum:3});
  assert.equal(Object.isFrozen(restored.group.prompt_blocks[1]),true);
  source.record.group.prompt_blocks[1].alt='Changed';
  assert.deepEqual(restored.group,before);
  assert.deepEqual(original,before);
});

test('rejects coercion, unsupported records and inconsistent outer, record or group metadata', () => {
  const corruptions=[
    r=>{r.id=uuid(92);},r=>{r.position='2';},r=>{r.position=0;},r=>{r.position=Number.MAX_SAFE_INTEGER+1;},
    r=>{r.record.id=uuid(92);},r=>{r.record.position=3;},r=>{r.record.group.id=uuid(92);},
    r=>{r.record.type='ordinary';},r=>{r.record.version='1';},r=>{r.record.group.version=2;},
    r=>{r.record.unexpected=true;},r=>{r.record.group.choices.reverse();},
    r=>{Object.defineProperty(r,'record',{get(){throw new Error('getter must not run');}});},
  ];
  for (const corrupt of corruptions) {
    const source=row();
    corrupt(source);
    assert.throws(()=>decodeMatchingDraftRecord(source,valid),TypeError);
  }
  assert.throws(()=>encodeMatchingDraftRecord(fixture(),1.1,valid),TypeError);
});

test('safe preview keeps graph and options but exposes no private item answer mapping', () => {
  const source=row(), before=structuredClone(source);
  const preview=projectMatchingDraftPreview(source,valid,project);
  assert.equal(preview.position,2);
  assert.equal(preview.prompt_blocks[1].asset.asset_id,uuid(91));
  assert.deepEqual(preview.choices.map(x=>x.label),[...'ABCDEF']);
  assert.deepEqual(preview.items,source.record.group.items.map(({id,position,prompt_blocks})=>({id,position,prompt_blocks})));
  const json=JSON.stringify(preview);
  assert.doesNotMatch(json,/correct_choice_id|correct_option_id|answer_key/);
  assert.throws(()=>projectMatchingDraftPreview(source,valid,
    blocks=>project(blocks).map(block=>({...block,correct_choice_id:uuid(11)}))),TypeError);
  assert.deepEqual(source,before);
});

test('caller can preserve mixed row ordering and ordinary four-option bytes untouched', () => {
  function ordinary(n,position) {
    const id=uuid(n), options=Array.from({length:4},(_,i)=>({id:uuid(n*10+i),blocks:[txt('Choice '+i)]}));
    return {id,position,record:{id,position,prompt_blocks:[txt('Ordinary')],options,
      correct_option_id:options[1].id,explanation_blocks:[]}};
  }
  const rows=[ordinary(1,1),row(),ordinary(3,3)];
  const ordinaryBytes=[rows[0],rows[2]].map(x=>JSON.stringify(x));
  assert.throws(()=>decodeMatchingDraftRecord(rows[0],valid),TypeError);
  const records=rows.map(r=>r.record.type==='matching' ? decodeMatchingDraftRecord(r,valid) : r.record);
  assert.deepEqual(records.map(x=>x.position),[1,2,3]);
  assert.deepEqual([records[0],records[2]], [rows[0].record,rows[2].record]);
  assert.deepEqual([rows[0],rows[2]].map(x=>JSON.stringify(x)),ordinaryBytes);
  assert.equal(records[0].options.length,4);
});
