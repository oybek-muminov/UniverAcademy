import assert from 'node:assert/strict';
import test from 'node:test';
import {planMixedAnswerSave,readMixedExamPublication,prepareMixedExamPublication,createMixedPublishedContent,projectMixedPublishedContent,scoreMixedPublishedContent} from '../../packages/test-content/mixed-published-test.mjs';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text = markdown => ({type:'text',markdown});
const formula = {type:'formula',latex:'x^2',display:'block'};
const version = id(100);
const validators = {individualEnabled:false,validateOrdinary:()=>true,validateBlock:()=>true,
  ownsAsset:()=>false,validateFormula:()=>true,projectBlocks:blocks=>blocks.map(b=>({...b}))};

function fixture(){
  const ordinary={id:id(1),position:1,prompt_blocks:[text('Oddiy savol')],
    options:[2,3,4,5].map(n=>({id:id(n),blocks:[text(String(n))]})),
    correct_option_id:id(2),explanation_blocks:[text('PRIVATE_EXPLANATION')]};
  const group={type:'matching',version:1,id:id(20),prompt_blocks:[text('Umumiy savol'),formula],
    choices:[...'ABCDEF'].map((label,i)=>({id:id(i+21),label,blocks:[text(label)]})),
    items:[31,32,33].map((n,i)=>({id:id(n),position:i+1,prompt_blocks:[text('Band '+(i+1))],
      correct_choice_id:id(i===2?26:21)}))};
  return [{id:id(20),position:2,record:{type:'matching',version:1,id:id(20),position:2,group}},
    {id:id(1),position:1,record:ordinary}];
}
const answer=(q,item,choice)=>({question_id:id(q),item_id:item===null?null:id(item),choice_id:choice===null?null:id(choice)});
const make=()=>createMixedPublishedContent(version,fixture(),validators);

test('private publication pins an immutable version and can safely project deserialized content for a learner',()=>{
  const rows=fixture(), content=createMixedPublishedContent(version,rows,validators);
  rows[0].record.group.items[0].correct_choice_id=id(26);
  assert.throws(()=>{content.rows[1].record.group.items[0].correct_choice_id=id(26);},TypeError);
  const roundTrip=JSON.parse(JSON.stringify(content));
  assert.equal(roundTrip.rows[1].record.group.items[0].correct_choice_id,id(21));
  const [ordinary,matching]=projectMixedPublishedContent(roundTrip,version,validators);
  assert.equal(ordinary.options.length,4);
  assert.deepEqual(matching.choices.map(choice=>choice.label),[...'ABCDEF']);
  assert.deepEqual(matching.items.map(item=>item.position),[1,2,3]);
  assert.deepEqual(matching.prompt_blocks[1],formula);
  assert.doesNotMatch(JSON.stringify([ordinary,matching]),/correct_choice_id|correct_option_id|PRIVATE_EXPLANATION|individual_points/);
});

test('each subitem earns its own point, identical choices are reusable, blanks and wrong answers earn zero',()=>{
  const score=answers=>scoreMixedPublishedContent(make(),version,answers,validators);
  assert.deepEqual(score([answer(20,31,21),answer(20,32,21),answer(20,33,26),answer(1,null,2)]),{correct:4,maximum:4});
  assert.deepEqual(score([answer(20,31,21),answer(20,32,21),answer(20,33,21)]),{correct:2,maximum:4});
  assert.deepEqual(score([answer(1,null,null),answer(20,31,null)]),{correct:0,maximum:4});
  assert.deepEqual(score([]),{correct:0,maximum:4});
});

test('invalid and duplicate answer identities never receive a score',()=>{
  const content=make();
  const sparse=Array(1), accessor=[];
  Object.defineProperty(accessor,0,{enumerable:true,get(){assert.fail('getter invoked');}});
  for(const answers of [[answer(20,31,21),answer(20,31,22)],[answer(20,31,2)],[answer(1,null,21)],
    [answer(20,null,21)],[answer(1,31,2)],[answer(20,34,21)],[answer(199,31,21)],
    [{...answer(20,31,21),choice_id:'A'}],[{...answer(20,31,21),score:1}],sparse,accessor]) {
    assert.throws(()=>scoreMixedPublishedContent(content,version,answers,validators),/INVALID_MIXED_ANSWER/);
  }
});

test('wrong version, unsupported tag, ordinary-only and individual grading are refused',()=>{
  const content=make();
  for(const bad of [{...content,format:'mixed-published-v2'},{...content,extra:true},{...content,version_id:id(101)}]){
    assert.throws(()=>projectMixedPublishedContent(bad,version,validators),/INVALID_MIXED_PUBLICATION/);
  }
  assert.throws(()=>createMixedPublishedContent(version+'\n',fixture(),validators),/INVALID_MIXED_PUBLICATION/);
  assert.throws(()=>createMixedPublishedContent(version,[fixture()[1]],validators),/INVALID_MIXED_PUBLICATION/);
  assert.throws(()=>createMixedPublishedContent(version,fixture(),{...validators,individualEnabled:true}),/INVALID_MIXED_PUBLICATION/);
});

test('prepares immutable publication with deduped visible graphs and excludes private explanation assets',()=>{
  const rows=fixture(), g=rows[0].record.group;
  const graph={type:'image',asset_id:id(401),alt:'Grafik'};
  const privateGraph={type:'image',asset_id:id(402),alt:'Izoh grafigi'};
  g.prompt_blocks.push(graph);g.choices[1].blocks.push(graph);g.items[0].prompt_blocks.push(graph);
  rows[1].record.explanation_blocks.push(privateGraph);
  const meta={version_id:version,demo_id:id(250),draft_revision:7,title:'Fizika test-1',duration_seconds:120,
    instructions_blocks:[{...graph}]};
  const seen=new Set(), cfg={...validators,ownsAsset:asset=>{seen.add(asset);return asset===id(401)||asset===id(402);}};
  const out=prepareMixedExamPublication(meta,rows,cfg);
  assert.deepEqual(out.learner_asset_ids,[id(401)]);
  assert.deepEqual([...seen].sort(),[id(401),id(402)]);
  assert.equal(out.revision,8);assert.equal(out.question_count,4);assert.equal(out.content.version_id,version);
  assert.equal(out.format,'mixed-exam-publication-v1');
  assert.equal(Object.isFrozen(out.instructions_blocks[0]),true);
  rows[0].record.group.prompt_blocks[2].alt='Changed';
  assert.equal(out.content.rows[1].record.group.prompt_blocks[2].alt,'Grafik');
  assert.throws(()=>prepareMixedExamPublication(meta,rows,{...cfg,ownsAsset:asset=>asset!==id(402)}));
  assert.throws(()=>prepareMixedExamPublication({...meta,extra:true},rows,cfg));
  assert.throws(()=>prepareMixedExamPublication({...meta,draft_revision:Number.MAX_SAFE_INTEGER},rows,cfg));
  assert.throws(()=>prepareMixedExamPublication({...meta,instructions_blocks:[{...graph,url:'https://example.invalid'}]},rows,cfg));
});
test('reads stored publication only with exact pinned identity, count and visible manifest',()=>{
  const rows=fixture();
  const graph={type:'image',asset_id:id(401),alt:'Graph'};
  rows[0].record.group.prompt_blocks.push(graph);
  rows[1].record.explanation_blocks.push({...graph,asset_id:id(402)});
  const cfg={...validators,ownsAsset:()=>true};
  const expected={versionId:version,demoId:id(250),revision:8};
  const prepared=prepareMixedExamPublication({version_id:version,demo_id:expected.demoId,draft_revision:7,
    title:'Fizika test-1',duration_seconds:120,instructions_blocks:[graph]},rows,cfg);
  const stored=JSON.parse(JSON.stringify(prepared));
  assert.deepEqual(readMixedExamPublication(stored,expected,cfg),prepared);
  const accessor=[];
  Object.defineProperty(accessor,'0',{enumerable:true,get(){assert.fail('getter invoked');}});
  for(const change of [{revision:7},{version_id:id(999)},{demo_id:id(999)},{question_count:3},
    {learner_asset_ids:[]},{learner_asset_ids:[id(402)]},{learner_asset_ids:[id(401),id(402)]},
    {learner_asset_ids:accessor},{content:{...stored.content,format:'mixed-published-v2'}},
    {content:{...stored.content,version_id:id(999)}},{format:'legacy'},{extra:null}]){
    assert.throws(()=>readMixedExamPublication({...stored,...change},expected,cfg),/INVALID_MIXED_PUBLICATION/);
  }
});

test('36th answer is not needed: 32 ordinary rows plus three matching slots save independently and grade out of 35',()=>{
  const [matching,ordinary]=fixture();
  const rows=Array.from({length:32},(_,i)=>{
    const questionId=id(i+1000),position=i+1;
    return {...ordinary,id:questionId,position,record:{...ordinary.record,id:questionId,position}};
  });
  rows.push({...matching,position:33,record:{...matching.record,position:33}});
  const exam=createMixedPublishedContent(version,rows,validators);
  const commands=[answer(1000,null,2),answer(20,31,21),answer(20,32,21),answer(20,33,26)];
  let state=[];
  for(const item of commands)state=planMixedAnswerSave(exam,version,state,{...item,expected_revision:0},validators).answers;
  const refresh=JSON.parse(JSON.stringify(state));
  assert.throws(()=>planMixedAnswerSave(exam,version,refresh,{...commands[1],expected_revision:0},validators),
    /MIXED_ANSWER_REVISION_CONFLICT/);
  assert.throws(()=>planMixedAnswerSave(exam,version,refresh,{...answer(20,31,2),expected_revision:1},validators),
    /INVALID_MIXED_ANSWER/);
  assert.throws(()=>planMixedAnswerSave(exam,version,[...refresh,refresh[0]],{...commands[1],expected_revision:1},validators),
    /INVALID_MIXED_ANSWER/);
  const result=planMixedAnswerSave(exam,version,refresh,{...answer(20,31,null),expected_revision:1},validators);
  assert.deepEqual(result.answer,{...answer(20,31,null),revision:2});
  assert.equal(refresh[1].choice_id,id(21));
  assert.deepEqual(result.answers[2],refresh[2]);
  assert.deepEqual(scoreMixedPublishedContent(exam,version,result.answers.map(({revision,...a})=>a),validators),
    {correct:3,maximum:35});
});
