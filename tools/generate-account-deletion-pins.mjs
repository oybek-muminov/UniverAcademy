// Reproduce the immutable account-deletion release from its reviewed inputs.
// Later releases can replace files only through an exact, root-pinned transition.
import {readFileSync,readdirSync,lstatSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const base='3d4afd1a55918775eb3cbd2da7a004e19d37a6b8';
const manifest='apps/mini-app/tests/fixtures/backend-account-deletion-review-manifest.json';
const guard='apps/mini-app/tests/verify-backend-targets.mjs';
const manifests='apps/mini-app/tests/fixtures/';
const guardSource=readFileSync(guard,'utf8');
const hash=b=>createHash('sha256').update(b).digest('hex');
function walk(p){return readdirSync(p,{withFileTypes:true}).flatMap(e=>e.name==='node_modules'?[]:e.isDirectory()?walk(p+'/'+e.name):[p+'/'+e.name]);}
const paths=[
'apps/mini-app/src/student-app.tsx','apps/mini-app/src/clerk-app-session.ts','apps/mini-app/src/account-dashboard.tsx','apps/mini-app/src/dashboard-profile.ts','apps/mini-app/src/dashboard.css',
...walk('apps/mini-app/tests').filter(p=>p.includes('/dashboard-')), 
'runtime/cloudflare-entry.mjs','runtime/cloudflare-worker.mjs','runtime/telegram-menu-completion.mjs','contracts/account-deletion.review.openapi.json','apps/mini-app/src/main.tsx','apps/mini-app/package.json','apps/mini-app/package-lock.json','apps/mini-app/src/clerk-prebuilt-entry.tsx','apps/mini-app/src/common-production-runtime.ts','apps/mini-app/src/owner-port.ts','apps/mini-app/src/production-connection.ts',
...walk('runtime').filter(p=>p.startsWith('runtime/telegram-clerk-entry-')),'contracts/telegram-atomic-entry.review.openapi.json','supabase/functions/univeracademy-api/storage/telegram-clerk-entry-rows.ts',
...walk('tests/telegram-entry').filter(p=>!p.endsWith('.md')),
...walk('runtime').filter(p=>p.startsWith('runtime/account-deletion-')),
'supabase/functions/univeracademy-api/account-deletion.ts','supabase/functions/univeracademy-api/storage/account-deletion-rows.ts',
'supabase/proposals/account-deletion-rebuild.review.sql',
...walk('tests/account-deletion').filter(p=>!p.endsWith('.md')),
'packages/api-client/telegram-atomic-client.ts','apps/mini-app/src/owner-client/telegram-atomic-client.ts',
...walk('apps/mini-app/src').filter(p=>p.startsWith('apps/mini-app/src/telegram-atomic-')&&!p.endsWith('.md')),
...walk('apps/mini-app/tests').filter(p=>p.startsWith('apps/mini-app/tests/telegram-atomic-')),
...walk('apps/mini-app/src/account-deletion-candidate').filter(p=>!p.endsWith('.md')),
...walk('apps/mini-app/tests').filter(p=>p.startsWith('apps/mini-app/tests/account-deletion-'))].sort();

function readPinned(path, pattern) {
  const raw = readFileSync(path);
  const match = guardSource.match(pattern);
  assert(match, 'Missing release pin for ' + path);
  assert.equal(hash(raw), match[1], 'Unreviewed release manifest: ' + path);
  return JSON.parse(raw);
}
const previous = readPinned(manifest, /const ACCOUNT_DELETION_OVERLAY_SHA256 = '([a-f0-9]{64})';/);
const transitions = [
  readPinned(manifests+'univeracademy-id-overlay.json', /const BRAND_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-staging-overlay.json', /const STAGING_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'registration-storage-overlay.json', /const REGISTRATION_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'profile-release-order-overlay.json', /const PROFILE_RELEASE_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-live-overlay.json', /const LIVE_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-worker-overlay.json', /const WORKER_CABINET_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-default-cabinet-overlay.json', /const TEACHER_ENTRY_OVERLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'platform-performance-overlay.json', /const PLATFORM_PERFORMANCE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'staff-browser-entry-overlay.json', /const STAFF_BROWSER_ENTRY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'staff-browser-auto-open-overlay.json', /const STAFF_BROWSER_AUTO_OPEN_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'staff-direct-links-overlay.json', /const STAFF_DIRECT_LINKS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-channel-gate-overlay.json', /const TEACHER_CHANNEL_GATE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-cabinet-fixes-overlay.json', /const TEACHER_CABINET_FIXES_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'single-role-overlay.json', /const TEACHER_SINGLE_ROLE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-sign-in-overlay.json', /const TEACHER_TELEGRAM_SIGN_IN_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-browser-link-overlay.json', /const TEACHER_BROWSER_LINK_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'ega-cabinet-overlay.json', /const EGA_CABINET_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'ega-acceptance-overlay.json', /const EGA_ACCEPTANCE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-assign-overlay.json', /const OWNER_ASSIGN_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-quick-register-overlay.json', /const QUICK_REGISTER_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-entry-errors-overlay.json', /const ENTRY_ERRORS_SHA256 = '([a-f0-9]{64})';/),
  // Same order as the transition chain in verify-backend-targets.mjs.
  readPinned(manifests+'telegram-session-recovery-overlay.json', /applySourceTransition\('telegram-session-recovery-overlay\.json', '([a-f0-9]{64})'/),
  readPinned(manifests+'ustoz-formula-scroll-overlay.json', /const USTOZ_FORMULA_SCROLL_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'matching-af-overlay.json', /const MATCHING_AF_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'matching-af-legacy-replay-overlay.json', /const MATCHING_AF_LEGACY_REPLAY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'matching-af-authoring-overlay.json', /const MATCHING_AF_AUTHORING_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-matching-preview-overlay.json', /const MATCHING_DRAFT_PREVIEW_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-unified-assessment-overlay.json', /const UNIFIED_ASSESSMENT_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'local-work-merge-20261208-overlay.json', /const LOCAL_WORK_MERGE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-silent-renew-overlay.json', /const SILENT_RENEW_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-env-allowlist-overlay.json', /const STUDENT_ENV_ALLOWLIST_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-mixed-skip-overlay.json', /const STUDENT_MIXED_SKIP_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-pilot-clock-overlay.json', /const STUDENT_PILOT_CLOCK_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'teacher-glass-design-overlay.json', /const TEACHER_GLASS_DESIGN_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-test-window-overlay.json', /const STUDENT_TEST_WINDOW_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-cabinet-b-overlay.json', /const STUDENT_CABINET_B_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'audit-answers-overlay.json', /const AUDIT_ANSWERS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-cabinet-v2-overlay.json', /const OWNER_CABINET_V2_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-questions-overlay.json', /const OWNER_QUESTIONS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-actions-overlay.json', /const OWNER_ACTIONS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-subjects-overlay.json', /const OWNER_SUBJECTS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-confirm-overlay.json', /const OWNER_CONFIRM_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-staff-overlay.json', /const OWNER_STAFF_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-subject-tests-overlay.json', /const OWNER_SUBJECT_TESTS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-profile-info-overlay.json', /const OWNER_PROFILE_INFO_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-group-supervisor-overlay.json', /const OWNER_GROUP_SUPERVISOR_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'group-teachers-overlay.json', /const GROUP_TEACHERS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-reentry-overlay.json', /const TELEGRAM_REENTRY_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'telegram-bot-confirmation-overlay.json', /const TELEGRAM_BOT_CONFIRMATION_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'open-groups-early-close-overlay.json', /const OPEN_GROUPS_EARLY_CLOSE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'open-group-description-overlay.json', /const OPEN_GROUP_DESCRIPTION_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-mixed-assignment-overlay.json', /const OWNER_MIXED_ASSIGNMENT_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'group-visibility-labels-overlay.json', /const GROUP_VISIBILITY_LABELS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-group-supervisor-list-overlay.json', /const OWNER_GROUP_SUPERVISOR_LIST_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-group-detail-layout-overlay.json', /const OWNER_GROUP_DETAIL_LAYOUT_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-group-detail-action-coverage-overlay.json', /const OWNER_GROUP_DETAIL_ACTION_COVERAGE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-group-detail-polish-overlay.json', /const OWNER_GROUP_DETAIL_POLISH_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'owner-list-alignment-overlay.json', /const OWNER_LIST_ALIGNMENT_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'feedback-text-inbox-overlay.json', /const FEEDBACK_TEXT_INBOX_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'feedback-modal-overlay.json', /const FEEDBACK_MODAL_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-winter-overlay.json', /const STUDENT_WINTER_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-snowfall-overlay.json', /const STUDENT_SNOWFALL_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-snowfall-scope-overlay.json', /const STUDENT_SNOWFALL_SCOPE_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-snow-banks-overlay.json', /const STUDENT_SNOW_BANKS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'student-winter-cards-overlay.json', /const STUDENT_WINTER_CARDS_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'question-order-overlay.json', /const QUESTION_ORDER_SHA256 = '([a-f0-9]{64})';/),
  readPinned(manifests+'cabinet-query-budget-overlay.json', /const CABINET_QUERY_BUDGET_SHA256 = '([a-f0-9]{64})';/),
].map(release => new Map(release.files.map(file => [file.path,file])));
const previousFiles = new Map(previous.files.map(file => [file.path, file]));
const rows = [];
for (const path of paths) {
  assert(lstatSync(path).isFile(), 'Regular source required: ' + path);
  const old = previousFiles.get(path);
  let selected = old?.result;
  for (const layer of transitions) {
    const next = layer.get(path);
    if (!next) continue;
    assert.equal(next.previous_sha256, selected?.sha256 ?? null, 'Account deletion predecessor mismatch: ' + path);
    selected = next;
  }
  assert(selected, 'Unreviewed account-deletion input: ' + path);
  const bytes = readFileSync(path);
  assert.equal(bytes.length, selected.bytes, 'ACCOUNT_DELETION_PINS_STALE: ' + path);
  assert.equal(hash(bytes), selected.sha256, 'ACCOUNT_DELETION_PINS_STALE: ' + path);
  if (old) rows.push(old);
}
const output = JSON.stringify({format_version:1,base_commit:base,status:'local-review-only-not-deployed',files:rows},null,2)+'\n';
assert.equal(hash(output), hash(readFileSync(manifest)), 'ACCOUNT_DELETION_PINS_STALE: keep historical pins and review a new overlay');
// With no arguments this also verifies reproducibility. Generate to stdout on
// explicit request so reproducing an old release cannot repin any newer source.
if (process.argv.includes('--print')) process.stdout.write(output);
