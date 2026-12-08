// Server-side composition boundary. No route or provider binding imports this yet.
// authenticate and checkLive must be wired to the existing Clerk verification and session-liveness
// path. transact must use the dedicated subject gateway and roll back if its callback rejects.
import {createOwnerAddSubjectAdapter} from './command.mjs';
const fault=(status,code)=>Object.assign(new Error(code),{status,code});
export function createOwnerMathSubjectService({enabled=false,authenticate,checkLive,transact}={}) {
  return async function run({authorization,commandKey,input,signal}={}) {
    if(enabled!==true)throw fault(404,'NOT_FOUND');
    if(typeof authenticate!=='function'||typeof checkLive!=='function'||typeof transact!=='function')
      throw fault(503,'SERVICE_UNAVAILABLE');
    if(typeof authorization!=='string'||!authorization.startsWith('Bearer ')||authorization.length===7||/[^!-~]/.test(authorization.slice(7))||authorization.length>8192)
      throw fault(401,'AUTH_REQUIRED');
    signal?.throwIfAborted();
    const auth=await authenticate(authorization.slice(7),signal);
    signal?.throwIfAborted();
    if(auth?.trustedOwner?.role!=='owner'||auth.trustedOwner.approved!==true||auth.trustedOwner.enabled!==true)
      throw fault(403,'FORBIDDEN');
    const proof=auth.proof;
    if(proof?.kind!=='clerk_verified'||typeof proof.issuer!=='string'||typeof proof.userId!=='string'||typeof proof.sessionId!=='string')
      throw fault(401,'AUTH_REQUIRED');
    // Validate the HTTP payload before opening the dedicated database transaction.
    // Keep the final provider check inside that transaction, after the DB's own Owner check.
    // A failed final check rejects the callback, so a provisional write must roll back.
    const command=createOwnerAddSubjectAdapter({enabled:true,rpc:async validated=>{
      if(validated.subjectId!=='math'||validated.title!=='Matematika')
        throw Object.assign(new Error('SUBJECT_CATALOG_INPUT'),{code:'22023'});
      return await transact(signal,async db=>{
        signal?.throwIfAborted();
        if(await checkLive(proof,signal)!==true)throw Object.assign(new Error('SUBJECT_CATALOG_FORBIDDEN'),{code:'42501'});
        const result=await db.addForVerifiedClerk({issuer:proof.issuer,userId:proof.userId,actorId:validated.actorId,
          commandKey:validated.commandKey,subjectId:validated.subjectId,title:validated.title});
        signal?.throwIfAborted();
        if(result?.subjectId!=='math'||result?.title!=='Matematika')throw fault(503,'SERVICE_UNAVAILABLE');
        if(await checkLive(proof,signal)!==true)throw Object.assign(new Error('SUBJECT_CATALOG_FORBIDDEN'),{code:'42501'});
        signal?.throwIfAborted();
        return {subjectId:'math',title:'Matematika'};
      });
    }});
    return command({trustedOwner:auth.trustedOwner,commandKey,input});
  };
}
