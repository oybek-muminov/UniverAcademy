import assert from 'node:assert/strict';
import test from 'node:test';
import { readMatchingFilePreview } from '../../apps/teacher-web/local-pilot/matching-file-preview.mjs';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text = markdown => ({type:'text',markdown});
const encode = value => new TextEncoder().encode(value);
const fixture = () => ({
  format:'univeracademy-matching-preview',version:1,group:{
    type:'matching',version:1,id:id(99),
    prompt_blocks:[text('Matn va grafik'),{type:'image',asset_id:id(91),alt:'Grafik',caption:'1-rasm'}],
    choices:[...'ABCDEF'].map((label,i)=>({id:id(i+1),label,blocks:[text(label)]})),
    items:[0,1,2].map(i=>({id:id(20+i),position:i+1,prompt_blocks:[text('Savol '+(i+1))],
      correct_choice_id:id(i === 2 ? 1 : 2)})),
  },
});
const bytes = value => encode(JSON.stringify(value));
const neutral = {name:'TypeError',message:'Invalid matching preview file'};

test('preview uses one shared prompt with an inert graph, ordered A–F, choice reuse and no keys', () => {
  const input=fixture(), view=readMatchingFilePreview(bytes(input));
  assert.deepEqual(view.group.prompt_blocks,[text('Matn va grafik'),
    {type:'image',asset_id:id(91),alt:'Grafik',caption:'1-rasm',status:'not-rendered'}]);
  assert.equal(view.group.choice_reuse,true);
  assert.deepEqual(view.group.choices.map(choice=>choice.label),[...'ABCDEF']);
  assert.deepEqual(view.group.items.map(item=>item.position),[1,2,3]);
  assert.deepEqual(view.group.items.map(item=>Object.keys(item)),Array.from({length:3},()=>['id','position','prompt_blocks']));
  assert.doesNotMatch(JSON.stringify(view),/correct_choice_id|"url"|expires_at|content_type/);
  view.group.choices[0].blocks[0].markdown='local change';
  assert.equal(readMatchingFilePreview(bytes(input)).group.choices[0].blocks[0].markdown,'A');
});

test('rejects duplicate decoded names at every object depth, including escaped aliases', () => {
  const raw=JSON.stringify(fixture());
  for (const source of [
    raw.replace('"format":','"format":"hidden","format":'),
    raw.replace('"format":','"f\\u006frmat":"hidden","format":'),
    raw.replace('"asset_id":','"asset_id":"hidden","\\u0061sset_id":'),
    raw.replace('"correct_choice_id":','"correct_choice_id":"hidden","correct_choice_id":'),
    '{"\\uD83D\\uDE00":1,"😀":2}',
  ]) assert.throws(()=>readMatchingFilePreview(encode(source)),neutral);
  const uniqueEscapes=raw.replace('"format":','"f\\u006frmat":')
    .replace('"Matn va grafik"','"Matn [{ \\" \\u0061 }]"');
  assert.equal(readMatchingFilePreview(encode(uniqueEscapes)).group.prompt_blocks[0].markdown,'Matn [{ " a }]');
});

test('rejects invalid JSON, invalid UTF-8, excessive depth and true byte count', () => {
  const raw=JSON.stringify(fixture());
  for (const source of [
    raw+'{}', raw.replace('"version":1','"version":01'),raw.replace('"version":1','"version":1.'),
    raw.replace('"version":1','"version":1,'), '['.repeat(33)+'0'+']'.repeat(33),
    raw+'é'.repeat(300000), '\ufeff'+raw,
  ]) assert.throws(()=>readMatchingFilePreview(encode(source)),neutral);
  const malformed=Uint8Array.from([123,34,255,34,58,49,125]);
  for (const input of [malformed,new Uint8Array(0),raw]) {
    assert.throws(()=>readMatchingFilePreview(input),neutral);
  }
  const atLimit=raw+' '.repeat(512*1024-encode(raw).byteLength);
  assert.equal(readMatchingFilePreview(encode(atLimit)).group.id,id(99));
  assert.throws(()=>readMatchingFilePreview(encode(atLimit+' ')),neutral);
});

test('rejects ordinary, unversioned or polluted inputs and invalid media without echoing content', () => {
  for (const value of [{title:'Old',questions:[]},
    {...fixture(),version:2},{...fixture(),format:'matching'},{...fixture(),secret:'do not echo'}]) {
    assert.throws(()=>readMatchingFilePreview(bytes(value)),neutral);
  }
  for (const mutate of [
    g=>{g.prompt_blocks[0].markdown=' ';},
    g=>{g.prompt_blocks[1].asset_id='not-an-id';},
    g=>{g.prompt_blocks[1].url='https://example.invalid/private';},
    g=>{g.items[0].correct_choice_id=id(91);},
    g=>{g.choices[0].blocks[0].markdown='x'.repeat(20001);},
    g=>{g.choices[1].blocks=[{type:'formula',latex:'',display:'inline'}];},
  ]) {
    const bad=fixture(); mutate(bad.group);
    assert.throws(()=>readMatchingFilePreview(bytes(bad)),neutral);
  }
});
