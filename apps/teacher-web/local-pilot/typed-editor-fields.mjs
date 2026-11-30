import {matchingChoiceLabels,matchingPartLimit,assessmentLayout} from '../../../packages/test-content/assessment-layout.mjs';
import {normalizeMatchingQuestion} from '../../../packages/test-content/matching-question.mjs';
import {normalizeWrittenRecord} from '../../../packages/test-content/written-question.mjs';

const blank=()=>[{type:'text',markdown:''}];
const id=()=>crypto.randomUUID();
const option=(label)=>({id:id(),label,blocks:blank()});
const item=(position)=>({id:id(),position,prompt_blocks:blank(),correct_choice_id:''});
const answer=()=>({id:id(),label:'',unit:'',mode:'number',accepted:['']});
const part=(i)=>({id:id(),label:'abcdefgh'[i],prompt_blocks:blank(),fields:[answer()]});
export function newTypedEditorQuestion(type){
  const key=id();
  if(type==='matching')return {type,version:1,id:key,position:1,group:{
    type,version:1,id:key,prompt_blocks:blank(),choices:[option('A'),option('B')],items:[item(1)]}};
  if(type==='written')return {type,version:1,id:key,position:1,prompt_blocks:blank(),parts:[part(0)]};
  throw TypeError('Noma’lum savol turi.');
}
export function editorLayout(questions){
  return assessmentLayout(questions.map((record,i)=>({id:record.id,position:i+1,record})));
}
export function buildTypedEditorQuestion(question,position,populated){
  const blocks=list=>{
    const result=populated(list);
    if(result.some(b=>b.type==='image'&&!b.alt.trim()))throw Error('Rasm tavsifini yozing.');
    return result;
  };
  if(question.type==='matching'){
    const {group}=question;
    try{
      const next=normalizeMatchingQuestion({...group,prompt_blocks:blocks(group.prompt_blocks),
        choices:group.choices.map(c=>({...c,blocks:blocks(c.blocks)})),
        items:group.items.map(x=>({...x,prompt_blocks:blocks(x.prompt_blocks)}))},()=>true);
      return {type:'matching',version:1,id:question.id,position,group:next};
    }catch{throw Error('Umumiy shart, barcha variantlar va bandlarning to‘g‘ri javoblarini to‘ldiring.');}
  }
  if(question.type==='written'){
    try{return normalizeWrittenRecord({...question,position,prompt_blocks:blocks(question.prompt_blocks),
      parts:question.parts.map(p=>({...p,prompt_blocks:blocks(p.prompt_blocks),fields:p.fields.map(f=>({
        ...f,label:f.label.trim(),unit:f.mode==='number'?f.unit.trim():'',accepted:f.accepted.map(v=>v.trim()),
      }))}))},()=>true);}
    catch{throw Error('Yozma band matnini va kutilgan javobni kiriting. Bir nechta katak bo‘lsa, ularning nomlarini yozing.');}
  }
  throw TypeError('Noma’lum savol turi.');
}

export function typedEditorFields(question,first,{node,button,labelled,blockGroup,changed,draw}){
  const doc=document;
  const rerender=()=>{changed();draw();};
  const action=(title,handler,isDisabled=false)=>{const e=button(title,handler);e.disabled=isDisabled;return e;};
  const field=(title,value,update)=>{const e=doc.createElement('input');e.value=value;e.oninput=()=>{update(e.value);changed();};return labelled(title,e);};
  const choice=(title,values,value,update)=>{
    const e=doc.createElement('select');
    for(const [key,text] of values){const o=doc.createElement('option');o.value=key;o.textContent=text;e.append(o);}
    e.value=value;e.onchange=()=>{update(e.value);changed();};return labelled(title,e);
  };
  const out=[];
  if(question.type==='matching'){
    const g=question.group;
    out.push(blockGroup(question,g.prompt_blocks,'Umumiy shart'));
    g.choices.forEach((c,i)=>{
      const pane=blockGroup(question,c.blocks,c.label+' varianti');
      pane.append(action('Variantni olib tashlash',()=>{
        g.choices.splice(i,1);g.choices.forEach((c,k)=>{c.label=matchingChoiceLabels[k];});
        for(const band of g.items)if(band.correct_choice_id===c.id)band.correct_choice_id='';
        rerender();
      },g.choices.length<=2));
      out.push(pane);
    });
    out.push(action('Variant qo‘shish',()=>{
      g.choices.push(option(matchingChoiceLabels[g.choices.length]));rerender();
    },g.choices.length>=matchingChoiceLabels.length));
    g.items.forEach((band,i)=>{
      const pane=blockGroup(question,band.prompt_blocks,(first+i)+'-savol');
      pane.append(choice('To‘g‘ri variant',[['','Tanlang'],...g.choices.map(c=>[c.id,c.label])],
        band.correct_choice_id,val=>{band.correct_choice_id=val;}),
        action('Bandni olib tashlash',()=>{g.items.splice(i,1);g.items.forEach((b,k)=>{b.position=k+1;});rerender();},g.items.length<=1));
      out.push(pane);
    });
    out.push(action('Band qo‘shish',()=>{g.items.push(item(g.items.length+1));rerender();},g.items.length>=matchingPartLimit));
    return out;
  }
  out.push(blockGroup(question,question.prompt_blocks,'Umumiy shart (ixtiyoriy)'));
  question.parts.forEach((p,i)=>{
    const pane=blockGroup(question,p.prompt_blocks,first+'('+p.label+') savol');
    for(const [j,f] of p.fields.entries()){
      const box=doc.createElement('fieldset');
      box.append(node('legend',(j+1)+'-javob katagi'),
        field('Katak nomi',f.label,v=>{f.label=v;}),
        choice('Javob turi',[['number','Son'],['text','Qisqa matn']],f.mode,v=>{f.mode=v;draw();}));
      if(f.mode==='number')box.append(field('Birlik',f.unit,v=>{f.unit=v;}));
      for(const [k,val] of f.accepted.entries()){
        box.append(field(k===0?'To‘g‘ri javob':'Qabul qilinadigan boshqa javob',val,v=>{f.accepted[k]=v;}),
          action('Javob shaklini olib tashlash',()=>{f.accepted.splice(k,1);rerender();},f.accepted.length<=1));
      }
      box.append(action('Muqobil javob qo‘shish',()=>{f.accepted.push('');rerender();},f.accepted.length>=12),
        action('Katakni olib tashlash',()=>{p.fields.splice(j,1);rerender();},p.fields.length<=1));
      pane.append(box);
    }
    pane.append(action('Javob katagi qo‘shish',()=>{p.fields.push(answer());rerender();},p.fields.length>=6),
      action('Bandni olib tashlash',()=>{question.parts.splice(i,1);question.parts.forEach((p,k)=>{p.label='abcdefgh'[k];});rerender();},question.parts.length<=1));
    out.push(pane);
  });
  out.push(action('Band qo‘shish',()=>{question.parts.push(part(question.parts.length));rerender();},question.parts.length>=8));
  return out;
}
