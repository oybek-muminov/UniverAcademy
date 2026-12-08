// Pure reference for a server-side transaction, not wired to a live route.
// The roster must be read before admission while holding the assignment lock.
export function groupTestAdmission({now,opensAt,closesAt,cancelled,closedEarlyAt,participants}={}) {
  const timestamp=value=>Number.isSafeInteger(value)&&value>=0;
  if(![now,opensAt,closesAt].every(timestamp)||opensAt>=closesAt||typeof cancelled!=='boolean'||
    (closedEarlyAt!==null&&(!timestamp(closedEarlyAt)||closedEarlyAt<opensAt||closedEarlyAt>=closesAt||closedEarlyAt>now))||
    !Array.isArray(participants)||participants.some(x=>!['not_started','in_progress','submitted','expired','forced','cancelled','recovery_ready'].includes(x)))
    throw new TypeError('Invalid group test admission state');
  if(cancelled||closedEarlyAt!==null||now>=closesAt) return {kind:'closed',enroll:false};
  if(now<opensAt) return {kind:'scheduled',enroll:true};
  // Empty rosters are not finished. An unresolved recovery blocks early close.
  if(participants.length>0&&participants.every(x=>x==='submitted')) return {kind:'close_early',enroll:false,closedEarlyAt:now};
  return {kind:'open',enroll:true};
}