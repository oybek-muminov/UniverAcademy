import { normalizeMatchingQuestion } from '../../../packages/test-content/matching-question.mjs';

const maxBytes = 512 * 1024;
const maxDepth = 32;
const format = 'univeracademy-matching-preview';
const fail = () => { throw new TypeError('Invalid matching preview file'); };

function checkJson(source) {
  const spaces = /[\u0009\u000a\u000d\u0020]*/y;
  const string = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y;
  const primitive = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
  const escapes = {b:'\b',f:'\f',n:'\n',r:'\r',t:'\t'};
  let cursor = 0;
  function token(pattern) {
    pattern.lastIndex = cursor;
    const result = pattern.exec(source);
    if (!result) fail();
    cursor = pattern.lastIndex;
    return result[0];
  }
  const ws = () => token(spaces);
  function key() {
    return token(string).slice(1,-1).replace(/\\(?:u([\da-fA-F]{4})|(["\\/bfnrt]))/g,
      (_, hex, escape) => hex ? String.fromCharCode(Number.parseInt(hex,16)) : (escapes[escape] ?? escape));
  }
  function value(depth) {
    if (depth > maxDepth) fail();
    ws();
    const ch = source[cursor];
    if (ch !== '{' && ch !== '[') {
      token(ch === '"' ? string : primitive);
      return;
    }
    cursor++;
    ws();
    const object = ch === '{', end = object ? '}' : ']';
    const seen = object ? new Set() : null;
    if (source[cursor] === end) { cursor++; return; }
    for (;;) {
      if (object) {
        const name = key();
        if (seen.has(name)) fail();
        seen.add(name);
        ws();
        if (source[cursor++] !== ':') fail();
      }
      value(depth+1);
      ws();
      const next = source[cursor++];
      if (next === end) return;
      if (next !== ',') fail();
      ws();
    }
  }
  value(1);
  ws();
  if (cursor !== source.length) fail();
}

const length = (value, max) => [...value].length <= max;
function validateBlock(block) {
  if (block.type === 'text') return Boolean(block.markdown.trim()) && length(block.markdown,20000);
  if (block.type === 'formula') return Boolean(block.latex.trim()) && length(block.latex,10000);
  return block.type === 'image' && length(block.alt,1000) &&
    (block.caption === undefined || length(block.caption,2000));
}

function previewBlocks(blocks) {
  return blocks.map(block => {
    if (block.type === 'text') return {type:'text',markdown:block.markdown};
    if (block.type === 'formula') return {type:'formula',latex:block.latex,display:block.display};
    return {type:'image',asset_id:block.asset_id,alt:block.alt,
      ...(block.caption === undefined ? {} : {caption:block.caption}),status:'not-rendered'};
  });
}

// Returns only a read-only preview model. An image reference is not a renderable
// learner asset: no URL, authorization, fetch, score or storage is supplied here.
export function readMatchingFilePreview(bytes) {
  try {
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > maxBytes) fail();
    const source = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    checkJson(source);
    const input = JSON.parse(source);
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== 3 || !Object.hasOwn(input,'group') ||
        input.format !== format || input.version !== 1) fail();
    const group = normalizeMatchingQuestion(input.group,validateBlock);
    return {format,version:1,group:{
      id:group.id,prompt_blocks:previewBlocks(group.prompt_blocks),choice_reuse:true,
      choices:group.choices.map(choice=>({id:choice.id,label:choice.label,blocks:previewBlocks(choice.blocks)})),
      items:group.items.map(item=>({id:item.id,position:item.position,prompt_blocks:previewBlocks(item.prompt_blocks)})),
    }};
  } catch {
    return fail();
  }
}
