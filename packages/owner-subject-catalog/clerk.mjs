// Internal adapter. resolveOwner must read database authority, never token claims.
import { checkClerkProof, createClerkVerifier, requireLiveClerk } from '../../supabase/functions/univeracademy-api/clerk-auth.ts';
import { ApiFault, fail } from '../../supabase/functions/univeracademy-api/fault.ts';

export function createOwnerSubjectClerkAuth({ verifier, ownerParty, liveness, resolveOwner }={}) {
  if (typeof ownerParty!=='string' || !Array.isArray(verifier?.authorizedParties) ||
      !verifier.authorizedParties.includes(ownerParty) ||
      typeof liveness!=='function' || typeof resolveOwner!=='function') fail('SERVICE_UNAVAILABLE',503);
  const verify=createClerkVerifier({...verifier,authorizedParties:[ownerParty]});
  const issued=new WeakSet();
  function sampleTime(previous=0) {
    const current=verifier.now();
    if (!Number.isSafeInteger(current) || current<previous) fail('SERVICE_UNAVAILABLE',503);
    return current;
  }
  return Object.freeze({
    async authenticate(token,signal) {
      signal?.throwIfAborted();
      const proof=await verify(token);
      signal?.throwIfAborted();
      // Resolver must release its transaction before the subject transaction begins.
      const trustedOwner=await resolveOwner(proof,signal);
      signal?.throwIfAborted();
      checkClerkProof(proof,sampleTime());
      issued.add(proof);
      return {proof,trustedOwner};
    },
    async checkLive(proof,signal) {
      if (!issued.has(proof)) return false;
      signal?.throwIfAborted();
      const start=sampleTime();
      try {
        checkClerkProof(proof,start);
        const expiry=await requireLiveClerk(proof,start,(identity,now)=>liveness(identity,now,{signal}));
        signal?.throwIfAborted();
        const end=sampleTime(start);
        checkClerkProof(proof,end);
        return end<expiry;
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof ApiFault && error.status===401) return false;
        throw error;
      }
    }
  });
}