import assert from 'node:assert/strict';
import test from 'node:test';
import {encodeMatchingDraftRecord} from '../../packages/test-content/matching-draft-record.mjs';
import {projectMixedDraftPreview,validateMixedDraftRows} from '../../packages/test-content/mixed-draft-preview.mjs';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const image = {type:'image',asset_id:id(30),alt:'Grafik',caption:'Umumiy grafik'};
const formula = {type:'formula',latex:'x^2',display:'block'};
const text = markdown => ({type:'text',markdown});
const yes = () => true;
const options = {individualEnabled:false,validateOrdinary:yes,validateBlock:yes,
  ownsAsset:assetId=>assetId===image.asset_id,validateFormula:block=>block.latex===formula.latex,
  projectBlocks:blocks=>blocks.map(block=>block.type==='image'
    ? {type:'image',alt:block.alt,caption:block.caption,asset:{asset_id:block.asset_id,
      url:'https://example.invalid/signed-graph',expires_at:'2030-01-01T00:00:00Z',content_type:'image/png'}}
    : {...block})};
function fixture() {
  const group={type:'matching',version:1,id:id(1),prompt_blocks:[image,formula],
    choices:[...'ABCDEF'].map((label,i)=>({id:id(i+3),label,blocks:[text(label)]})),
    items:[0,1,2].map(i=>({id:id(i+10),position:i+1,prompt_blocks:[text('Band '+i)],correct_choice_id:id(3)}))};
  const ordinary={id:id(2),position:8,prompt_blocks:[text('Oddiy savol'),formula],
    options:[0,1,2,3].map(i=>({id:id(i+20),blocks:[text('Variant '+i)]})),correct_option_id:id(20),
    explanation_blocks:[text('HIDDEN_EXPLANATION'),image,formula],individual_points:'2'};
  return [{id:ordinary.id,position:ordinary.position,record:ordinary},
    {id:group.id,position:2,record:structuredClone(encodeMatchingDraftRecord(group,2,yes))}];
}
const invalid = /INVALID_MIXED_DRAFT/;

test('mixed draft validation sorts without changing caller bytes or nested private answers',()=>{
  const rows=fixture(), original=JSON.stringify(rows);
  const checked=validateMixedDraftRows(rows,options);
  assert.deepEqual(checked.map(row=>row.position),[2,8]);
  assert.equal(JSON.stringify(rows),original);
  assert.notEqual(checked[1].record,rows[0].record);
  assert.equal(Object.isFrozen(checked[0].record.group.choices[0].blocks),true);
  assert.deepEqual(checked[0].record.group.items.map(item=>item.correct_choice_id),[id(3),id(3),id(3)]);
  assert.equal(checked[1].record.correct_option_id,id(20));
  assert.equal(checked[1].record.individual_points,'2');
  assert.ok(validateMixedDraftRows([rows[0]],{...options,individualEnabled:true}));
});

test('both public projections preserve content and order without nested grading data',()=>{
  const [matching,ordinary]=projectMixedDraftPreview(fixture(),options);
  assert.deepEqual(matching.choices.map(choice=>choice.label),[...'ABCDEF']);
  assert.equal(matching.items.length,3);
  assert.deepEqual(matching.prompt_blocks[1],formula);
  assert.equal(matching.prompt_blocks[0].asset.asset_id,image.asset_id);
  assert.equal(matching.prompt_blocks[0].caption,image.caption);
  assert.deepEqual(ordinary.options.map(choice=>choice.id),[20,21,22,23].map(id));
  assert.deepEqual(ordinary.prompt_blocks,[text('Oddiy savol'),formula]);
  assert.doesNotMatch(JSON.stringify([matching,ordinary]),/correct_choice_id|correct_option_id|explanation_blocks|HIDDEN_EXPLANATION|individual_points/);
});

test('duplicate, mismatched, unknown, and unsupported records fail closed',()=>{
  const rows=fixture();
  for (const bad of [
    [...rows,rows[0]],
    [rows[0],{...rows[1],position:8}],
    [rows[0],{...rows[1],id:id(19)}],
    [rows[0],{...rows[1],record:{...rows[1].record,version:2}}],
    [rows[0],{...rows[1],record:{...rows[1].record,type:'unsupported'}}],
    [{...rows[0],record:{...rows[0].record,correct_option_id:id(31)}}],
    [{...rows[0],record:{...rows[0].record,individual_points:' '}}],
    [{...rows[0],record:{...rows[0].record,prompt_blocks:[{type:'formula',latex:'x^2',display:true}]}}],
    [{...rows[0],record:{...rows[0].record,prompt_blocks:[{type:'formula',latex:'x^2',display:'modal'}]}}],
  ]) assert.throws(()=>validateMixedDraftRows(bad,options),invalid);
  assert.throws(()=>validateMixedDraftRows(rows,{...options,individualEnabled:true}),invalid);
});

test('literal true only, checks every hidden image and formula; caller data is frozen to callbacks',()=>{
  const rows=fixture();
  for (const check of [
    {validateOrdinary:()=>1}, {validateBlock:()=>false}, {ownsAsset:()=>Promise.resolve(true)},
    {validateFormula:()=>{throw Error('formula');}}, {validateBlock:()=>({then(){}})},
    {validateOrdinary:record=>{record.options.push({});return true;}},
  ]) assert.throws(()=>validateMixedDraftRows(rows,{...options,...check}),invalid);
  let images=0, formulas=0;
  validateMixedDraftRows([rows[0]],{...options,ownsAsset:()=>{images++;return true;},
    validateFormula:()=>{formulas++;return true;}});
  assert.equal(images,1);
  assert.equal(formulas,2);
  assert.equal(rows[0].record.options.length,4);
});

test('malicious or faulty nested projection cannot change content, asset identity, or expose keys',()=>{
  const rows=fixture();
  for (const projector of [
    blocks=>Promise.resolve(blocks),
    blocks=>options.projectBlocks(blocks).map(block=>({...block,correct_option_id:'LEAK'})),
    blocks=>options.projectBlocks(blocks).map(block=>block.type==='image'?{...block,asset:{...block.asset,asset_id:id(29)}}:block),
    blocks=>options.projectBlocks(blocks).map(block=>block.type==='image'?{...block,asset:{...block.asset,answer:'LEAK'}}:block),
    blocks=>options.projectBlocks(blocks).map(block=>block.type==='image'?{...block,asset:{...block.asset,content_type:'image/svg+xml'}}:block),
    blocks=>options.projectBlocks(blocks).map(block=>block.type==='formula'?{...block,latex:'y'}:block),
    blocks=>options.projectBlocks(blocks).reverse(),
    blocks=>{blocks.splice(0,1);return blocks;},
  ]) assert.throws(()=>projectMixedDraftPreview(rows,{...options,projectBlocks:projector}),invalid);
});

test('matching choice and item private blocks each validate media ownership and formula',()=>{
  for (const lane of ['choice','item']) {
    for (const kind of ['image','formula']) {
      const [,matching] = fixture();
      const group = matching.record.group;
      group.prompt_blocks = [text('Umumiy savol')];
      if (lane === 'choice') group.choices[2].blocks = [kind==='image' ? image : formula];
      else group.items[1].prompt_blocks = [kind==='image' ? image : formula];
      const row={...matching,record:encodeMatchingDraftRecord(group,matching.position,yes)};
      const calls=[];
      const check = value=>{calls.push(value);return false;};
      assert.throws(()=>validateMixedDraftRows([row],{...options,
        ...(kind==='image' ? {ownsAsset:check} : {validateFormula:check})}),invalid);
      assert.deepEqual(calls,[kind==='image' ? image.asset_id : formula],lane+' '+kind+' must pass the exact input');
    }
  }
});

test('ordinary-only nested projection rejects grading field injection in an option',()=>{
  const [ordinary]=fixture();
  const attempted=[];
  assert.throws(()=>projectMixedDraftPreview([ordinary],{...options,projectBlocks:blocks=>
    options.projectBlocks(blocks).map(block=>{
      if (block.markdown!=='Variant 2') return block;
      const injected={...block,correct_option_id:'LEAK'};
      attempted.push({input:block,injected});
      return injected;
    })}),invalid);
  assert.deepEqual(attempted,[{input:text('Variant 2'),injected:{...text('Variant 2'),correct_option_id:'LEAK'}}]);
});

test('partial and null matching tags fail closed and never fall through to ordinary validation',()=>{
  const [,matching]=fixture();
  const {type,version,...untagged}=matching.record;
  let ordinaryCalls=0;
  for (const record of [
    {...matching.record,type:null},
    {...untagged,version},
    {...untagged,type},
    untagged,
  ]) assert.throws(()=>validateMixedDraftRows([{...matching,record}],{...options,
    validateOrdinary:()=>{ordinaryCalls++;return true;}}),invalid);
  assert.equal(ordinaryCalls,0);
});

test('ordinary authored individual points omission, null, and decimal survive only under the correct grading mode',()=>{
  const [base,matching]=fixture();
  const {individual_points:unused,...withoutPoints}=base.record;
  const ordinary=points=>points===undefined ? {...base,record:withoutPoints} :
    {...base,record:{...withoutPoints,individual_points:points}};
  // Explicitly supply the adapter contract of the pinned generated QuestionWrite schema.
  // This is a pure-layer test: actual generated-validator integration belongs to the next adapter slice.
  const decimal=/^(?:(?:0|[1-9]|[12][0-9])(?:\.[0-9]{1,3})?|30(?:\.0{1,3})?)$/;
  const seen=[];
  const policy={...options,validateOrdinary:record=>{
    const points=record.individual_points;
    seen.push({present:Object.hasOwn(record,'individual_points'),points});
    return points===undefined || points===null || (typeof points==='string' && decimal.test(points) && Number(points)>0);
  }};
  for (const points of [undefined,null,'2','30.000']) {
    const row=ordinary(points);
    const [retained]=validateMixedDraftRows([row],policy);
    assert.deepEqual(retained,row);
    assert.equal(Object.hasOwn(retained.record,'individual_points'),points!==undefined);
    const [visible]=projectMixedDraftPreview([row],policy);
    assert.equal(Object.hasOwn(visible,'individual_points'),false);
  }
  assert.ok(seen.some(a=>!a.present&&a.points===undefined));
  assert.ok(seen.some(a=>a.present&&a.points===null));
  const individual={...policy,individualEnabled:true};
  for (const points of [undefined,null,'',' ','0','30.001','1.0000','+2',2]) {
    assert.throws(()=>validateMixedDraftRows([ordinary(points)],individual),invalid);
    assert.throws(()=>projectMixedDraftPreview([ordinary(points)],individual),invalid);
  }
  for (const points of ['',' ','0','30.001','1.0000','+2',2])
    assert.throws(()=>validateMixedDraftRows([ordinary(points)],policy),invalid);
  assert.equal(validateMixedDraftRows([ordinary('2.500')],individual)[0].record.individual_points,'2.500');
  assert.equal(Object.hasOwn(projectMixedDraftPreview([ordinary('2.500')],individual)[0],'individual_points'),false);
  assert.throws(()=>validateMixedDraftRows([matching,ordinary('2')],individual),invalid);
});
