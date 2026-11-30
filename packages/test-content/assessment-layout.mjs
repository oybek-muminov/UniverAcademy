export const MAX_ASSESSMENT_SCORE_SLOTS=600;
export const matchingChoiceLabels='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const matchingPartLimit=26;

// One sequence through the whole draft. Written subparts do not consume new question numbers.
export function assessmentLayout(rows){
  if(!Array.isArray(rows)||rows.length>200)throw TypeError('INVALID_ASSESSMENT_LAYOUT');
  const ordered=[...rows].sort((a,b)=>a.position-b.position);
  let number=0, points=0;
  const items=ordered.map((row,index)=>{
    const r=row?.record;
    if(!r||!Number.isSafeInteger(row.position)||row.position<1||
      index>0&&ordered[index-1].position===row.position)throw TypeError('INVALID_ASSESSMENT_LAYOUT');
    const count=r.type==='matching'?r.group?.items?.length:1;
    const slots=r.type==='written'?r.parts?.length:count;
    if(!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(slots)||slots<1)throw TypeError('INVALID_ASSESSMENT_LAYOUT');
    const firstNumber=number+1;
    number+=count;points+=slots;
    if(points>MAX_ASSESSMENT_SCORE_SLOTS)throw TypeError('INVALID_ASSESSMENT_LAYOUT');
    return Object.freeze({id:row.id,firstNumber,lastNumber:number,scoreSlots:slots});
  });
  return Object.freeze({items:Object.freeze(items),questionCount:number,scoreSlots:points});
}
