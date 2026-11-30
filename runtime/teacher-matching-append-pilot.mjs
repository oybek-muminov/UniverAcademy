import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {createMixedDraftPostgresPort} from './teacher-mixed-draft-postgres.mjs';

const uuid=x=>typeof x==='string'&&x.length===36&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);

// This optional, server-side binding names exactly one author and one draft.
export function matchingAppendPilot(env,makePort=createMixedDraftPostgresPort){
  if(Object.getOwnPropertyDescriptor(env??{},'UA_UNIFIED_EDITOR_AUTHORING')?.value==='true')return {
    mixedDraftEnabled:true,mixedAppendEnabled:true,mixedDraftAuthoringEnabled:true,unifiedEditorAuthoringEnabled:true,mixedImportEnabled:true,
    mixedDraftPort:makePort(),
  };
  if(Object.getOwnPropertyDescriptor(env??{},'UA_MATCHING_DRAFT_AUTHORING')?.value==='true'){
    const inner=makePort();
    return {mixedDraftEnabled:true,mixedAppendEnabled:true,mixedDraftAuthoringEnabled:true,async mixedDraftPort(context){
      if(!['readDraft','appendMatching','removeMatching'].includes(context.action))fail('NOT_FOUND',404);
      return inner(context);
    }};
  }
  const binding=Object.getOwnPropertyDescriptor(env??{},'UA_MATCHING_APPEND_PILOT')?.value;
  if(typeof binding!=='string'||binding.length>160)return {};
  let scope;
  try{scope=JSON.parse(binding);}catch{return {};}
  if(!scope||typeof scope!=='object'||Array.isArray(scope)||Object.keys(scope).length!==2||
     !uuid(scope.teacherId)||!uuid(scope.testId))return {};
  const inner=makePort();
  const mixedAppendScope=Object.freeze({teacherId:scope.teacherId,testId:scope.testId});
  return {mixedDraftEnabled:true,mixedAppendEnabled:true,mixedAppendScope,async mixedDraftPort(context){
    if(!['readDraft','appendMatching'].includes(context.action)||context.actorId!==mixedAppendScope.teacherId||
       context.testId!==mixedAppendScope.testId)fail('NOT_FOUND',404);
    if(context.action==='readDraft')return inner(context);
    const result=await inner(Object.freeze({...context,plan(rows){
      if(!Array.isArray(rows)||rows.length!==32||rows.some(row=>!row?.record||Object.hasOwn(row.record,'type')))
        fail('MATCHING_APPEND_WRONG_POSITION',409);
      const next=context.plan(rows);
      if(next?.firstNumber!==33||next.lastNumber!==35)fail('MATCHING_APPEND_WRONG_POSITION',409);
      return next;
    }}));
    // Exact replay remains possible after the base 32 already has the one matching block.
    if(result?.result?.firstNumber!==33||result.result.lastNumber!==35)fail('MATCHING_APPEND_WRONG_POSITION',409);
    return result;
  }};
}
