// Pure adapter. The future gateway must supply trust after session, role and approval verification.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const subjectPattern=/^[a-z][a-z0-9-]{0,39}$/;
const titlePattern=/^[A-Za-z][A-Za-z0-9 '-]{0,63}$/;
const uuidValid=v=>typeof v==='string' && uuid.test(v) && v.length===36;
const error=(status,code)=>Object.assign(new Error(code),{status,code});
function inspect(value,keys) {
  if (!value || typeof value!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) return null;
  const own=Reflect.ownKeys(value);
  if (own.length!==keys.length || !keys.every(key=>own.includes(key))) return null;
  const result={};
  for (const key of keys) {
    const descriptor=Object.getOwnPropertyDescriptor(value,key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor,'value')) return null;
    result[key]=descriptor.value;
  }
  return result;
}
function values(value,keys) {
  try { return inspect(value,keys); }
  catch { return null; }
}
function normalize(subjectId,title) {
  if (typeof subjectId!=='string' || subjectId!==subjectId.trim() || !subjectPattern.test(subjectId) ||
      subjectId==='mathematics' || typeof title!=='string') return null;
  // Match PostgreSQL btrim(text): remove ASCII spaces only, then enforce the ASCII alphabet.
  const canonical=title.replace(/^ +| +$/g,'');
  if (!titlePattern.test(canonical) || /[^A-Za-z0-9 '-]/.test(canonical) ||
      (subjectId==='math')!==(canonical.toLowerCase()==='matematika')) return null;
  return {subjectId,title:canonical};
}
function nativeError(cause) {
  if (cause?.code==='23505' && cause.message==='SUBJECT_CATALOG_DUPLICATE') return error(409,'SUBJECT_ALREADY_EXISTS');
  if (cause?.code==='23505' && cause.message==='SUBJECT_CATALOG_KEY_CONFLICT') return error(409,'IDEMPOTENCY_CONFLICT');
  if (cause?.code==='42501' && ['SUBJECT_CATALOG_FORBIDDEN','SUBJECT_GATEWAY_FORBIDDEN'].includes(cause.message)) return error(403,'FORBIDDEN');
  if (cause?.code==='22023' && cause.message==='SUBJECT_CATALOG_INPUT') return error(422,'VALIDATION_ERROR');
  return error(503,'SERVICE_UNAVAILABLE');
}
export function createOwnerAddSubjectAdapter({enabled=false,rpc}={}) {
  return async function execute(request) {
    if (enabled!==true) throw error(404,'NOT_FOUND');
    const params=values(request,['trustedOwner','commandKey','input']);
    if (!params) throw error(422,'VALIDATION_ERROR');
    // This private envelope is not a claim verifier and must never be populated from request data.
    const actor=values(params.trustedOwner,['personId','role','approved','enabled']);
    if (!actor || !uuidValid(actor.personId) || actor.role!=='owner' || actor.approved!==true || actor.enabled!==true)
      throw error(403,'FORBIDDEN');
    const body=values(params.input,['subjectId','title']);
    const subject=body && normalize(body.subjectId,body.title);
    if (!subject || !uuidValid(params.commandKey)) throw error(422,'VALIDATION_ERROR');
    if (typeof rpc!=='function') throw error(503,'SERVICE_UNAVAILABLE');
    let response;
    try {
      response=await rpc(Object.freeze({actorId:actor.personId,commandKey:params.commandKey,...subject}));
    } catch (cause) {
      let translated;
      try { translated=nativeError(cause); }
      catch { translated=error(503,'SERVICE_UNAVAILABLE'); }
      throw translated;
    }
    const row=values(response,['subjectId','title']);
    const checked=row && normalize(row.subjectId,row.title);
    if (!checked || checked.subjectId!==subject.subjectId || checked.title!==row.title ||
        checked.title.toLowerCase()!==subject.title.toLowerCase()) throw error(503,'SERVICE_UNAVAILABLE');
    return Object.freeze(checked);
  };
}
