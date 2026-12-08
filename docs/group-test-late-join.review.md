# Group test admission: late joins and early closure

Local policy and isolated tests only. No production schema, API, release or real data change.

## Rules

The backend uses the assignment's original opening and closing times. A new eligible group member joins every currently open test for that group; give scheduled tests a roster entry without allowing an early start. At the exact scheduled close or after it, after cancellation, or after an irreversible early close, never grant new access. The original deadline and existing submitted work never change. Close early only after all currently eligible participants have submitted, with a nonempty roster, and no open attempt/recovery. Do not treat a cancelled or expired attempt as a submission without an explicit decision. A persisted closure stays closed after membership changes. Existing result/attempt rights and review-gate timing are separate from admission.

## Evidence and implementation gates

- Group invite and teacher add-by-ID both call enroll in runtime/teacher-staging-store.mjs. It currently updates membership/profile only. Ordinary assign and assignMatching snapshot grants with the membership epoch at assignment creation. The learner dashboard and start require that grant and matching epoch.
- The inspected local paths did not expose a durable early-close state. Do not substitute the review barrier or infer closure from the number of visible rows. Introduce a durable assignment-scoped marker, keep the original window, and expose the marker consistently to normal and mixed dashboard/start before enabling grants.
- Both join paths and the ordinary/mixed terminal-submission paths must use one compatible serialization order with canonical server time and a fresh complete roster read. The old roster is evaluated before inserting the newcomer. If the final submission commits first, early close wins; if the join commits first, the newcomer is included in the roster. Do not automatically backfill historical assignments or change a pre-existing attempt. Confirm membership generation and avoid resetting earlier attempts when rejoining.
- Prove effective database grants and established lock order before deploying; don't relax row policies to get tests passing. Integration matrix: teacher add/invite, ordinary/mixed, opened/scheduled/expired/early-closed/cancelled, exact cutoff, wrong group, duplicate join, group leave/rejoin, and two witnessed join-versus-final-submit races. Then regression-check that legacy tests, deadlines and results stay unchanged.
Lock review: ordinary and mixed attempts presently take shared assignment, grant, group and membership locks. Do not upgrade an already acquired shared assignment lock on final submit; simultaneous submits can deadlock. Pick an ordered guard before shared readers in both writer paths, prove ordering with existing group/person locks, and run the real integration races before enabling writes.
