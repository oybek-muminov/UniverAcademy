// Offline matching contract; live import, media authorization and attempt wiring are separate.
import {matchingChoiceLabels as choicesLabels,matchingPartLimit} from './assessment-layout.mjs';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const string = value => typeof value === 'string';
const invalid = scope => { throw new TypeError('Invalid matching ' + scope); };

function record(value, required, optional = []) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  return required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key =>
    typeof key === 'string' && (required.includes(key) || optional.includes(key)) &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

function dense(list, expectedLength) {
  return Array.isArray(list) && Object.getPrototypeOf(list) === Array.prototype && list.length === expectedLength &&
    Reflect.ownKeys(list).length === list.length + 1 &&
    Array.from({length:list.length}, (_, i) =>
      Object.hasOwn(Object.getOwnPropertyDescriptor(list, i) ?? {}, 'value')).every(Boolean);
}

function blocks(value, map) {
  if (!Array.isArray(value) || !value.length || !dense(value, value.length)) invalid('blocks');
  return value.map(map);
}

function copyBlock(value, learner) {
  if (record(value, ['type','markdown']) && value.type === 'text' && string(value.markdown)) {
    return {type:'text',markdown:value.markdown};
  }
  if (record(value, ['type','latex','display']) && value.type === 'formula' && string(value.latex) &&
      (value.display === 'inline' || value.display === 'block')) {
    return {type:'formula',latex:value.latex,display:value.display};
  }
  if (record(value, ['type',learner ? 'asset' : 'asset_id','alt'], ['caption']) && value.type === 'image' &&
      string(value.alt) && (!Object.hasOwn(value,'caption') || string(value.caption))) {
    const text = {alt:value.alt,...(Object.hasOwn(value,'caption') ? {caption:value.caption} : {})};
    if (!learner && uuid(value.asset_id)) return {type:'image',asset_id:value.asset_id,...text};
    if (learner && record(value.asset, ['asset_id','url','expires_at','content_type'])) {
      const a = value.asset;
      if (uuid(a.asset_id) && string(a.url) && string(a.expires_at) &&
          ['image/png','image/jpeg','image/webp'].includes(a.content_type)) {
        return {type:'image',asset:{asset_id:a.asset_id,url:a.url,expires_at:a.expires_at,content_type:a.content_type},...text};
      }
    }
  }
  return invalid(learner ? 'learner block' : 'authored block');
}

export function normalizeMatchingQuestion(value, validateBlock) {
  if (typeof validateBlock !== 'function' ||
      !record(value, ['type','version','id','prompt_blocks','choices','items']) ||
      value.type !== 'matching' || value.version !== 1 || !dense(value.choices,value.choices?.length) ||
      value.choices.length<2 || value.choices.length>choicesLabels.length ||
      !dense(value.items,value.items?.length) || value.items.length<1 || value.items.length>matchingPartLimit) {
    invalid('group');
  }
  const ids = new Set();
  const id = value => {
    if (!uuid(value) || ids.has(value)) invalid('id');
    ids.add(value);
    return value;
  };
  const authored = value => blocks(value, block => {
    const copy = copyBlock(block, false);
    if (validateBlock(Object.freeze({...copy})) !== true) invalid('authored block');
    return copy;
  });
  const groupId = id(value.id);
  const prompt = authored(value.prompt_blocks);
  const choices = value.choices.map((choice,index) => {
    if (!record(choice,['id','label','blocks']) || choice.label !== choicesLabels[index]) invalid('choice');
    return {id:id(choice.id),label:choicesLabels[index],blocks:authored(choice.blocks)};
  });
  const choiceIds = new Set(choices.map(choice=>choice.id));
  const items = value.items.map((item,index) => {
    if (!record(item,['id','position','prompt_blocks','correct_choice_id']) || item.position !== index+1 ||
        !choiceIds.has(item.correct_choice_id)) invalid('item');
    return {id:id(item.id),position:index+1,prompt_blocks:authored(item.prompt_blocks),correct_choice_id:item.correct_choice_id};
  });
  return {type:'matching',version:1,id:groupId,prompt_blocks:prompt,choices,items};
}

export function scoreMatchingQuestion(value, answers, validateBlock) {
  const group = normalizeMatchingQuestion(value, validateBlock);
  if (!Array.isArray(answers) || answers.length > group.items.length || !dense(answers,answers.length)) invalid('answers');
  const keys = new Map(group.items.map(item=>[item.id,item.correct_choice_id]));
  const choices = new Set(group.choices.map(choice=>choice.id));
  const seen = new Set();
  let correct = 0;
  for (const answer of answers) {
    if (!record(answer,['item_id','choice_id']) || !keys.has(answer.item_id) || seen.has(answer.item_id) ||
        (answer.choice_id !== null && !choices.has(answer.choice_id))) invalid('answer');
    seen.add(answer.item_id);
    if (answer.choice_id === keys.get(answer.item_id)) correct++;
  }
  return {correct,maximum:group.items.length};
}

export function projectMatchingQuestion(value, validateBlock, projectBlocks) {
  const group = normalizeMatchingQuestion(value, validateBlock);
  if (typeof projectBlocks !== 'function') invalid('projector');
  const learnerBlocks = list => {
    const projected = projectBlocks(Object.freeze(list.map(block=>Object.freeze({...block}))));
    if (!dense(projected,list.length)) invalid('learner blocks');
    return projected.map((block,index) => {
      const copy = copyBlock(block,true);
      const source = list[index];
      if (copy.type !== source.type ||
          (copy.type === 'text' && copy.markdown !== source.markdown) ||
          (copy.type === 'formula' && (copy.latex !== source.latex || copy.display !== source.display)) ||
          (copy.type === 'image' && (copy.asset.asset_id !== source.asset_id ||
            copy.alt !== source.alt || copy.caption !== source.caption))) invalid('learner block');
      return copy;
    });
  };
  return {type:'matching',version:1,id:group.id,prompt_blocks:learnerBlocks(group.prompt_blocks),
    choices:group.choices.map(choice=>({id:choice.id,label:choice.label,blocks:learnerBlocks(choice.blocks)})),
    items:group.items.map(item=>({id:item.id,position:item.position,prompt_blocks:learnerBlocks(item.prompt_blocks)}))};
}
