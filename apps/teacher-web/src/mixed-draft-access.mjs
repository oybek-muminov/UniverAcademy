// Read-only access to mixed (A–F) drafts from the ordinary teacher cabinet.
// The server stays authoritative: every projection is verified against an
// authenticated readDraft response and learner-visible fields only.
const format = 'mixed-v1';

export function fallbackToOrdinary(error) {
  return error?.status === 404 || error?.status === 422;
}

function block(value) {
  if (value?.type === 'text') return { type: 'text', markdown: value.markdown };
  if (value?.type === 'formula') return { type: 'formula', latex: value.latex, display: value.display };
  if (value?.type === 'image') return { type: 'image', asset_id: value.asset_id, alt: value.alt,
    ...(typeof value.caption === 'string' ? { caption: value.caption } : {}) };
  throw Error('Savol mazmunini ko‘rsatib bo‘lmadi.');
}
const blocks = values => values.map(block);

function checked(packet, expectedId) {
  const draft = packet?.draft;
  if (packet?.format !== format || packet.id !== expectedId ||
    !Number.isSafeInteger(packet.revision) || packet.revision < 0 ||
    !Array.isArray(draft?.rows) || !draft.rows.length ||
    !Array.isArray(draft.instructions_blocks) ||
    draft.grading_config?.individual_enabled !== false ||
    !draft.rows.some(row => row.record?.type === 'matching' || row.record?.type === 'written')) return undefined;
  return draft;
}

export function mixedStudentPreview(packet, expectedId) {
  const draft = checked(packet, expectedId);
  if (!draft) throw Error('Qoralamani ko‘rib bo‘lmadi.');
  const questions = draft.rows.map(({ record: q }) => {
    if (q.type === 'matching') return { type: 'matching',
      prompt_blocks: blocks(q.group.prompt_blocks),
      choices: q.group.choices.map(choice => ({ id: choice.id, label: choice.label, blocks: blocks(choice.blocks) })),
      items: q.group.items.map(item => ({ prompt_blocks: blocks(item.prompt_blocks) })) };
    if (q.type === 'written') return { type: 'written',
      prompt_blocks: blocks(q.prompt_blocks),
      parts: q.parts.map(part => ({ label: part.label, prompt_blocks: blocks(part.prompt_blocks),
        fields: part.fields.map(field => ({ mode: field.mode, unit: field.unit })) })) };
    if (Object.hasOwn(q, 'type') || !Array.isArray(q.options) || q.options.length !== 4)
      throw Error('Savol turi qo‘llanmaydi.');
    return { prompt_blocks: blocks(q.prompt_blocks), options: q.options.map(option => ({ blocks: blocks(option.blocks) })) };
  });
  return { title: draft.title, instructions_blocks: blocks(draft.instructions_blocks), questions };
}

export function mixedPublishInput(packet, expectedId) {
  const draft = checked(packet, expectedId);
  if (!draft) throw Error('Nashr qilinadigan qoralama tasdiqlanmadi.');
  return { format, testId: expectedId, expectedRevision: packet.revision };
}

export const mixedReadInput = testId => ({ format, testId });
