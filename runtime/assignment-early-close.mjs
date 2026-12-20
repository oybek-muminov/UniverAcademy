import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const query=async(tx,text,values=[])=>(await tx.client.query({text,values})).rows;
const installed=new WeakMap();
export async function earlyCloseInstalled(tx){
  if(!installed.has(tx)){
    const [row]=await query(tx,"SELECT to_regclass('ua_cabinet.assignment_early_closures') IS NOT NULL AS installed");
    installed.set(tx,row?.installed===true);
  }
  return installed.get(tx);
}
// Existing closures remain effective even when creation of new markers is disabled.
export async function isEarlyClosed(tx,assignmentId){
  if(!await earlyCloseInstalled(tx))return false;
  return (await query(tx,'SELECT 1 FROM ua_cabinet.assignment_early_closures WHERE assignment_id=$1',[assignmentId])).length!==0;
}
// Must run before the attempt path acquires any SHARE lock on this group/assignment.
export async function lockEarlyCloseSubmit(tx,person,attemptId,enabled=false){
  if(enabled!==true)return null;
  if(!await earlyCloseInstalled(tx))fail('SERVICE_UNAVAILABLE',503);
  try{
    const [row]=await query(tx,`SELECT g.id FROM ua_private.groups g JOIN ua_private.assignments a ON a.group_id=g.id
      JOIN ua_private.attempts t ON t.assignment_id=a.id AND t.person_id=$1 AND t.id=$2
      WHERE g.status='active' FOR UPDATE OF g NOWAIT`,[person,attemptId]);
    return row?.id??null;
  }catch(e){if(e?.code==='55P03')fail('MEMBERSHIP_BUSY',409);throw e;}
}
// Call only under the existing exclusive group lock. A complete, nonempty, current
// roster is required; never infer a submission from an expired/forced attempt.
// Disabled/incomplete people conservatively remain blockers until submitted.
export async function closeCompletedAssignment(tx,groupId,assignmentId){
  if(!await earlyCloseInstalled(tx))fail('SERVICE_UNAVAILABLE',503);
  const [row]=await query(tx,`WITH at AS (SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms),
    candidate AS (SELECT a.id,at.ms FROM ua_private.assignments a CROSS JOIN at
      WHERE a.id=$1 AND a.group_id=$2 AND NOT COALESCE(a.record->'cancelled'='true'::jsonb,false)
      AND jsonb_typeof(a.record#>'{admission,opensAt}')='number'
      AND jsonb_typeof(a.record#>'{admission,closesAt}')='number'
      AND (a.record#>>'{admission,opensAt}')::numeric<=at.ms AND (a.record#>>'{admission,closesAt}')::numeric>at.ms),
    roster AS (SELECT g.person_id,COALESCE(t.body->>'status'='submitted' AND es.recovery_state='none',false) AS submitted
      FROM ua_private.grants g JOIN ua_private.memberships m ON m.person_id=g.person_id
      JOIN ua_private.people p ON p.id=m.person_id JOIN ua_private.assignments a ON a.id=g.assignment_id
      LEFT JOIN ua_private.exam_series es ON es.person_id=g.person_id AND es.demo_id=a.demo_id
      LEFT JOIN ua_private.attempts t ON t.id=es.current_attempt_id AND t.person_id=g.person_id AND t.assignment_id=a.id
      WHERE g.assignment_id=$1 AND g.rostered AND m.active AND m.affinity_group_id=$2 AND m.epoch=g.grant_epoch)
    INSERT INTO ua_cabinet.assignment_early_closures(assignment_id,closed_at_ms)
    SELECT id,ms FROM candidate WHERE EXISTS(SELECT 1 FROM roster) AND NOT EXISTS(SELECT 1 FROM roster WHERE NOT submitted)
    ON CONFLICT DO NOTHING RETURNING closed_at_ms`,[assignmentId,groupId]);
  return row!==undefined;
}
