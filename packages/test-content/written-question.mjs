const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const bad = () => { throw new TypeError('INVALID_WRITTEN_QUESTION'); };
const exact = (v, keys) => v !== null && typeof v === 'object' &&
  [Object.prototype,null].includes(Object.getPrototypeOf(v)) && Reflect.ownKeys(v).length === keys.length &&
  keys.every(k => {
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d?.enumerable && Object.hasOwn(d,'value');
  });
const dense = (v,min,max) => Array.isArray(v) && Object.getPrototypeOf(v)===Array.prototype &&
  v.length>=min && v.length<=max && Reflect.ownKeys(v).length===v.length+1 &&
  Array.from({length:v.length},(_,i)=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,i)??{},'value')).every(Boolean);
function label(value,max,optional=false){
  if(typeof value!=='string'||value!==value.trim()||(!optional&&!value)||
    [...value].length>max||/[\p{Cc}\p{Cf}]/u.test(value))bad();
  return value;
}

// Exact decimal arithmetic by canonical text. No floating-point rounding or interpreted input.
export function canonicalWrittenAnswer(value,mode){
  if(typeof value!=='string'||value.length>160||/[\p{Cc}\p{Cf}]/u.test(value))return null;
  const text=value.normalize('NFKC').trim();
  if(!text||text.length>160)return null;
  if(mode==='text')return text.replace(/\s+/gu,' ').toLowerCase();
  if(mode!=='number')return null;
  const m=/^([+-]?)(?:(\d+)(?:[.,](\d*))?|[.,](\d+))(?:[eE]([+-]?\d{1,3}))?$/.exec(text.replace(/^−/u,'-'));
  if(!m)return null;
  const frac=m[3]??m[4]??'', e=Number(m[5]??0);
  const digits=((m[2]??'')+frac).replace(/^0+/,'');
  if(!digits)return '0';
  const trimmed=digits.replace(/0+$/,'');
  return (m[1]==='-'?'-':'')+trimmed+'e'+(e-frac.length+digits.length-trimmed.length);
}

// Called after the shared block and asset validator has checked the whole authored draft.
export function normalizeWrittenRecord(value,validateBlock){
  if(!exact(value,['type','version','id','position','prompt_blocks','parts'])||
    value.type!=='written'||value.version!==1||!uuid(value.id)||!Number.isSafeInteger(value.position)||value.position<1||
    typeof validateBlock!=='function'||!dense(value.parts,1,8))bad();
  const ids=new Set([value.id]);
  const id=x=>{if(!uuid(x)||ids.has(x))bad();ids.add(x);return x;};
  const blocks=(list,min)=>{
    if(!dense(list,min,128))bad();
    return Object.freeze(list.map(b=>{
      if(validateBlock(b)!==true)bad();
      return Object.freeze({...b});
    }));
  };
  const parts=value.parts.map((part,i)=>{
    if(!exact(part,['id','label','prompt_blocks','fields'])||part.label!=='abcdefgh'[i]||!dense(part.fields,1,6))bad();
    return Object.freeze({id:id(part.id),label:part.label,prompt_blocks:blocks(part.prompt_blocks,1),fields:Object.freeze(part.fields.map(field=>{
      if(!exact(field,['id','label','mode','unit','accepted'])||!['text','number'].includes(field.mode)||
        !dense(field.accepted,1,12)||field.mode==='text'&&field.unit!=='')bad();
      const accepted=field.accepted.map(answer=>{
        const v=label(answer,160);
        if(canonicalWrittenAnswer(v,field.mode)===null)bad();
        return v;
      });
      if(new Set(accepted.map(x=>canonicalWrittenAnswer(x,field.mode))).size!==accepted.length)bad();
      return Object.freeze({id:id(field.id),label:label(field.label,100,part.fields.length===1),mode:field.mode,
        unit:label(field.unit,32,true),accepted:Object.freeze(accepted)});
    }))});
  });
  return Object.freeze({type:'written',version:1,id:value.id,position:value.position,
    prompt_blocks:blocks(value.prompt_blocks,0),parts:Object.freeze(parts)});
}

export function projectWrittenRecord(record,render){
  return {id:record.id,position:record.position,type:'written',version:1,prompt_blocks:render(record.prompt_blocks),
    parts:record.parts.map(p=>({id:p.id,label:p.label,prompt_blocks:render(p.prompt_blocks),
      fields:p.fields.map(f=>({id:f.id,label:f.label,mode:f.mode,unit:f.unit}))}))};
}

// One point per written part, including parts that explicitly require more than one answer.
export function checkWrittenPart(part,answers){
  if(!dense(answers,part.fields.length,part.fields.length))return false;
  return part.fields.every((field,index)=>{
    const answer=answers[index];
    if(!exact(answer,['field_id','value'])||answer.field_id!==field.id)return false;
    const value=canonicalWrittenAnswer(answer.value,field.mode);
    return value!==null && field.accepted.some(x=>canonicalWrittenAnswer(x,field.mode)===value);
  });
}
