import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeMatchingQuestion, scoreMatchingQuestion, projectMatchingQuestion } from '../../packages/test-content/matching-question.mjs';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const txt = markdown => ({type:'text',markdown});
const validateBlock = block => block.type !== 'text' || block.markdown.length > 0;
const fixture = () => ({
  type:'matching',version:1,id:id(99),
  prompt_blocks:[txt('Bitta umumiy matn'),{type:'image',asset_id:id(91),alt:'Umumiy grafik',caption:'1-rasm'}],
  choices:[...'ABCDEF'].map((label,i)=>({id:id(i+1),label,blocks:i===5 ? [{type:'formula',latex:'x',display:'inline'}] : [txt(label+' mazmuni')]})),
  items:[0,1,2].map((_,i)=>({id:id(20+i),position:i+1,prompt_blocks:[txt('Savol '+(i+1))],
    correct_choice_id:id(i===2 ? 5 : 2)})),
});
const project = blocks => blocks.map(block => block.type==='image'
  ? {type:'image',alt:block.alt,...(block.caption === undefined ? {} : {caption:block.caption}),asset:{asset_id:block.asset_id,url:'/synthetic/image',expires_at:'2030-01-01T00:00:00Z',content_type:'image/png'}}
  : {...block});
const answer = (i,choice) => ({item_id:id(20+i),choice_id:choice===null ? null : id(choice)});

test('keeps one common passage and graph, stable A–F and ordered items without aliasing', () => {
  const input=fixture();
  const baseline=structuredClone(input);
  const normalized=normalizeMatchingQuestion(input,validateBlock);
  assert.deepEqual(normalized,baseline);
  normalized.prompt_blocks[0].markdown='different';
  normalized.choices.reverse();
  assert.deepEqual(input,baseline);
  const learner=projectMatchingQuestion(input,validateBlock,project);
  assert.equal(learner.prompt_blocks.length,2);
  assert.equal(learner.prompt_blocks[1].caption,'1-rasm');
  assert.deepEqual(learner.choices[5].blocks,[{type:'formula',latex:'x',display:'inline'}]);
  assert.deepEqual(learner.choices.map(choice=>choice.label),[...'ABCDEF']);
  assert.deepEqual(learner.items.map(item=>item.position),[1,2,3]);
  assert.deepEqual(learner.items.map(item=>Object.keys(item)),Array.from({length:3},()=>['id','position','prompt_blocks']));
  assert(!JSON.stringify(learner).includes('correct_choice_id'));
});
test('same choice can score independently twice; blank, missing, and wrong are not correct', () => {
  const g=fixture();
  assert.deepEqual(scoreMatchingQuestion(g,[answer(0,2),answer(1,2),answer(2,2)],validateBlock),{correct:2,maximum:3});
  assert.deepEqual(scoreMatchingQuestion(g,[answer(0,2),answer(2,null)],validateBlock),{correct:1,maximum:3});
  assert.deepEqual(scoreMatchingQuestion(g,[answer(0,2),answer(1,2),answer(2,5)],validateBlock),{correct:3,maximum:3});
  assert.deepEqual(scoreMatchingQuestion(g,[],validateBlock),{correct:0,maximum:3});
});
test('rejects noncanonical structures and keys instead of repairing or changing ordinary questions', () => {
  const changes = [
    g=>{g.version='1';},g=>{g.items[0].correct_choice_id='B';},g=>{g.items[0].correct_choice_id=id(98);},
    g=>{g.choices[0].label='B';},g=>{g.items[0].position=2;},g=>{g.items[0].id=g.choices[0].id;},
    g=>{g.choices[1].id=g.choices[0].id;},g=>{g.id='A'+g.id.slice(1);},g=>{delete g.items[1];},
    g=>{g.prompt_blocks[0].correct_choice_id=id(2);},g=>{g.prompt_blocks[0].markdown='';},g=>{g.feedback=true;},
  ];
  for (const change of changes) {
    const g=fixture(); change(g);
    assert.throws(()=>normalizeMatchingQuestion(g,validateBlock),TypeError);
  }
  const ordinary={text:'Eski savol',options:['A','B','C','D'],correctIndex:1};
  const saved=structuredClone(ordinary);
  assert.throws(()=>normalizeMatchingQuestion(ordinary,validateBlock),TypeError);
  assert.deepEqual(ordinary,saved);
});
test('rejects duplicate or unknown answers and label/undefined coercion', () => {
  for (const list of [[answer(0,2),answer(0,2)],[answer(9,2)],[answer(0,91)],
    [{item_id:id(20),choice_id:'B'}],[{item_id:id(20),choice_id:undefined}],[{...answer(0,2),score:1}]]) {
    assert.throws(()=>scoreMatchingQuestion(fixture(),list,validateBlock),TypeError);
  }
});
test('allowlists learner render fields recursively, rejecting contaminated projector output', () => {
  for (const contaminate of [
    block=>{block.feedback='key';},
    block=>{block.asset.correct_choice_id=id(2);},
    block=>{block.asset.asset_id=id(92);},
  ]) {
    assert.throws(()=>projectMatchingQuestion(fixture(),validateBlock,blocks=>{
      const out=project(blocks);
      const image=out.find(block=>block.type==='image');
      if (image) contaminate(image);
      return out;
    }),TypeError);
  }
  assert.throws(()=>projectMatchingQuestion(fixture(),validateBlock,blocks=>project(blocks).map(block=>
    block.type==='text' ? {...block,markdown:'unexpected replacement'} : block)),TypeError);
  const held = [];
  const view=projectMatchingQuestion(fixture(),validateBlock,blocks=>{
    const out=project(blocks); held.push(...out); return out;
  });
  held[0].markdown='later mutation';
  held[1].asset.url='/later';
  assert.equal(view.prompt_blocks[0].markdown,'Bitta umumiy matn');
  assert.equal(view.prompt_blocks[1].asset.url,'/synthetic/image');
  assert.throws(()=>projectMatchingQuestion(fixture(),validateBlock,blocks=>{blocks[0].markdown='leak';}),TypeError);
});
