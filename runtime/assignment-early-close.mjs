import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const query=async(tx,text,values=[])=>(await tx.client.query({text,values})).rows;
// The open-groups preflight can supply this value for the same transaction.
export async function earlyCloseInstalled(tx){
  if(tx.earlyCloseAvailable===undefined){
    const [row]=await query(tx,"SELECT to_regclass('ua_cabinet.assignment_early_closures') IS NOT NULL AS installed");
    tx.earlyCloseAvailable=row?.installed===true;
  }
  return tx.earlyCloseAvailable;
}
// Existing closures remain effective even when creation of new markers is disabled.
export async function isEarlyClosed(tx,assignmentId){
  if(!await earlyCloseInstalled(tx))return false;
  return (await query(tx,'SELECT 1 FROM ua_cabinet.assignment_early_closures WHERE assignment_id=$1',[assignmentId])).length!==0;
}
// Submissions can share a roster. An enrollment still needs the exclusive
// group lock, so it cannot change the roster while a result is being saved.
export async function lockEarlyCloseSubmit(tx,person,attemptId,enabled=false){
  if(enabled!==true)return null;
  if(!await earlyCloseInstalled(tx))fail('SERVICE_UNAVAILABLE',503);
  try{
    const [row]=await query(tx,`SELECT g.id FROM ua_private.groups g JOIN ua_private.assignments a ON a.group_id=g.id
      JOIN ua_private.attempts t ON t.assignment_id=a.id AND t.person_id=$1 AND t.id=$2
      WHERE g.status='active' FOR SHARE OF g NOWAIT`,[person,attemptId]);
    return row?.id??null;
  }catch(e){if(e?.code==='55P03')fail('MEMBERSHIP_BUSY',409);throw e;}
}
// Serialize only the last roster check, not grading. Use a separate statement
// so READ COMMITTED sees other submissions committed while we waited.
// A hash collision only serializes extra checks; the UUID still scopes the read.
export async function finishSubmittedAssignment(tx,groupId,assignmentId,attemptId){
  if(tx.queueEarlyClose===true){
    // Commit the job and the grade together. A replay never needs a second job.
    await query(tx,`INSERT INTO ua_cabinet.assignment_close_jobs(attempt_id,assignment_id,group_id)
      VALUES($1,$2,$3) ON CONFLICT (attempt_id) DO NOTHING`,[attemptId,assignmentId,groupId]);
    return;
  }
  try{
    await query(tx,`WITH bounded AS MATERIALIZED (
      SELECT set_config('lock_timeout',CASE WHEN current_setting('lock_timeout')::interval
        BETWEEN interval '1 millisecond' AND interval '1 second'
        THEN current_setting('lock_timeout') ELSE '1s' END,true)
    ) SELECT pg_advisory_xact_lock(1430348621,hashtext($1::text)) FROM bounded`,[assignmentId]);
  }catch(e){if(e?.code==='55P03')fail('MEMBERSHIP_BUSY',409);throw e;}
  return closeCompletedAssignment(tx,groupId,assignmentId);
}
// Requires the submit locks above or the exclusive enrollment lock. A nonempty, current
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
