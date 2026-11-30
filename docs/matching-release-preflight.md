# A–F release preflight (staging plan)

Status: local candidate only. Do not run the review SQL or enable these options on the live service. The existing 32 authored questions and real draft are outside this rehearsal.

## Before enabling assignment

1. Use a dedicated test Mini App/bot and HTTPS staging URLs, test-only authentication, and an empty or synthetic-only PostgreSQL instance. Keep bot credentials, browser origins, signing keys, private media and database bindings separate from live ones. Do not export production data or secrets.
2. Review a forward database migration independently. `supabase/proposals/teacher-mixed-attempts.review.sql` is guarded for a disposable fixture; it is not a production migration. Pin the approved SQL bodies and verify both projection triggers, history trigger, RLS, and the invariant role's restricted column access before making the teacher capability visible.
3. In the staging composition, configure the learner handler first. The teacher assignment handler remains closed without the paired learner handler and verified database guards. Enable only the exact staging host/client settings, not URL-derived switches. Start with one teacher, one synthetic group and separate learners for submit, expiry and denied access.

## Release evidence

- On loopback PostgreSQL, verify database guards missing/disabled => no assignment or roster grant. With the guards present, publish 32+3 and assign once, repeat the exact request, and reject the wrong revision, unauthorized learner and unsupported client.
- Run the local browser tests for teacher assignment and learner layout. Then use the approved staging Mini App link on a phone inside Telegram: open a 35-question attempt, see one readable graph and one shared A–F list for 33–35, select A twice, leave 35 blank, minimize/reopen, and verify restored answers and remaining time. Submit once; verify expiry with a different learner.
- Check the old four-option flow before release and once again on the same approved staging target. Save evidence without chat tokens, real profiles or answer keys.

## Stop and recovery

- If a check fails, switch off new A–F assignments first. Keep the compatible attempt handler and schema available for already active mixed attempts; do not revert storage to the old format or delete attempts, grants or receipts. Finish or resolve existing attempts before a separately reviewed retirement.
- Live write, release, bot changes and access overrides are separate owner decisions. No live action or student testing has been performed in this plan.

References: [Telegram test environment](https://core.telegram.org/bots/webapps#using-bots-in-the-test-environment) and [Bot API WebAppInfo](https://core.telegram.org/bots/api#webappinfo).

## Existing live site: limited pilot option

Owner preference: use the existing site and bot, not a separate Telegram environment. This chooses the test venue only; it does not authorize a push, a database change, or publishing the real draft.

1. Reconcile the A-F-only changes against the current main revision and keep unrelated Owner and Telegram entry changes out of the release. Avoid merging the dirty worktree as a whole. No extra branch or clone is required for planning.
2. Resolve the existing pilot group and teacher to stable server-side identifiers. The existing app and bot keep their URLs and credentials. First ship code with A-F closed, after review of the forward migration and a separate approval for the exact push and production migration.
3. Before enabling the pilot, enforce the exact teacher/group on the server: append and publish only a named synthetic version, assign only to the existing pilot group, admit only its intended test accounts, and do not reveal or open any mixed assignment to other accounts. Do not accept a group name, browser flag, header or query parameter as authorization. Decline rollout if these boundaries cannot be enforced.
4. Verify ordinary tests after the closed deployment; open A-F only for the configured pilot, using a synthetic 35-question exam. Keep the user's 32-question draft untouched. Test through the existing Telegram Mini App on a phone. Close access to new A-F assignments after the check and retain compatibility for already started attempts. No delete or rewrite of live records.
