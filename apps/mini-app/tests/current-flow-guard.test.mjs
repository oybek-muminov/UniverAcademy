import {isStrictlyWithin} from './path-containment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync, existsSync, lstatSync, symlinkSync, mkdirSync, mkdtempSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const source = fileURLToPath(new URL('../../../', import.meta.url));
const guard = 'apps/mini-app/tests/verify-backend-targets.mjs';
const unifiedAssessmentInputs=JSON.parse(readFileSync(join(source,'apps/mini-app/tests/fixtures/teacher-unified-assessment-overlay.json'),'utf8')).files.map(file=>file.path);
const matchingAfLegacyReplayOverlay = 'apps/mini-app/tests/fixtures/matching-af-legacy-replay-overlay.json';
const matchingAfOverlay = 'apps/mini-app/tests/fixtures/matching-af-overlay.json';
const matchingAfFiles = JSON.parse(readFileSync(join(source, matchingAfOverlay), 'utf8')).files;
const current = 'apps/mini-app/tests/fixtures/backend-final-content-9bca9654-manifest.json';
const staffBrowserOverlay = 'apps/mini-app/tests/fixtures/staff-browser-entry-overlay.json';
const staffBrowserFiles = JSON.parse(readFileSync(join(source, staffBrowserOverlay), 'utf8')).files;
const quickRegisterOverlay = 'apps/mini-app/tests/fixtures/telegram-quick-register-overlay.json';
const sessionRecoveryOverlay = 'apps/mini-app/tests/fixtures/telegram-session-recovery-overlay.json';
const sessionRecoveryFiles = JSON.parse(readFileSync(join(source, sessionRecoveryOverlay), 'utf8')).files;
const entryErrorsOverlay = 'apps/mini-app/tests/fixtures/telegram-entry-errors-overlay.json';
const quickRegisterFiles = JSON.parse(readFileSync(join(source, quickRegisterOverlay), 'utf8')).files;
const entryErrorsFiles = JSON.parse(readFileSync(join(source, entryErrorsOverlay), 'utf8')).files;
const localWorkMergeOverlay = 'apps/mini-app/tests/fixtures/local-work-merge-20261208-overlay.json';
const localWorkMergeFiles = JSON.parse(readFileSync(join(source, localWorkMergeOverlay), 'utf8')).files;
const silentRenewOverlay = 'apps/mini-app/tests/fixtures/telegram-silent-renew-overlay.json';
const silentRenewFiles = JSON.parse(readFileSync(join(source, silentRenewOverlay), 'utf8')).files;
const studentEnvAllowlistOverlay = 'apps/mini-app/tests/fixtures/student-env-allowlist-overlay.json';
const studentEnvAllowlistFiles = JSON.parse(readFileSync(join(source, studentEnvAllowlistOverlay), 'utf8')).files;
const studentMixedSkipOverlay = 'apps/mini-app/tests/fixtures/student-mixed-skip-overlay.json';
const studentMixedSkipFiles = JSON.parse(readFileSync(join(source, studentMixedSkipOverlay), 'utf8')).files;
const studentPilotClockOverlay = 'apps/mini-app/tests/fixtures/student-pilot-clock-overlay.json';
const studentPilotClockFiles = JSON.parse(readFileSync(join(source, studentPilotClockOverlay), 'utf8')).files;
const teacherGlassDesignOverlay = 'apps/mini-app/tests/fixtures/teacher-glass-design-overlay.json';
const teacherGlassDesignFiles = JSON.parse(readFileSync(join(source, teacherGlassDesignOverlay), 'utf8')).files;
const studentTestWindowOverlay = 'apps/mini-app/tests/fixtures/student-test-window-overlay.json';
const studentTestWindowFiles = JSON.parse(readFileSync(join(source, studentTestWindowOverlay), 'utf8')).files;
const studentCabinetBOverlay = 'apps/mini-app/tests/fixtures/student-cabinet-b-overlay.json';
const studentCabinetBFiles = JSON.parse(readFileSync(join(source, studentCabinetBOverlay), 'utf8')).files;
const auditAnswersOverlay = 'apps/mini-app/tests/fixtures/audit-answers-overlay.json';
const auditAnswersFiles = JSON.parse(readFileSync(join(source, auditAnswersOverlay), 'utf8')).files;
const ownerCabinetV2Overlay = 'apps/mini-app/tests/fixtures/owner-cabinet-v2-overlay.json';
const ownerCabinetV2Files = JSON.parse(readFileSync(join(source, ownerCabinetV2Overlay), 'utf8')).files;
const ownerQuestionsOverlay = 'apps/mini-app/tests/fixtures/owner-questions-overlay.json';
const ownerQuestionsFiles = JSON.parse(readFileSync(join(source, ownerQuestionsOverlay), 'utf8')).files;
const ownerActionsOverlay = 'apps/mini-app/tests/fixtures/owner-actions-overlay.json';
const ownerActionsFiles = JSON.parse(readFileSync(join(source, ownerActionsOverlay), 'utf8')).files;
const ownerSubjectsOverlay = 'apps/mini-app/tests/fixtures/owner-subjects-overlay.json';
const ownerSubjectsFiles = JSON.parse(readFileSync(join(source, ownerSubjectsOverlay), 'utf8')).files;
const ownerConfirmOverlay = 'apps/mini-app/tests/fixtures/owner-confirm-overlay.json';
const ownerConfirmFiles = JSON.parse(readFileSync(join(source, ownerConfirmOverlay), 'utf8')).files;
const ownerStaffOverlay = 'apps/mini-app/tests/fixtures/owner-staff-overlay.json';
const ownerStaffFiles = JSON.parse(readFileSync(join(source, ownerStaffOverlay), 'utf8')).files;
const ownerSubjectTestsOverlay = 'apps/mini-app/tests/fixtures/owner-subject-tests-overlay.json';
const ownerSubjectTestsFiles = JSON.parse(readFileSync(join(source, ownerSubjectTestsOverlay), 'utf8')).files;
const ownerProfileInfoOverlay = 'apps/mini-app/tests/fixtures/owner-profile-info-overlay.json';
const ownerProfileInfoFiles = JSON.parse(readFileSync(join(source, ownerProfileInfoOverlay), 'utf8')).files;
const ownerGroupSupervisorOverlay = 'apps/mini-app/tests/fixtures/owner-group-supervisor-overlay.json';
const ownerGroupSupervisorFiles = JSON.parse(readFileSync(join(source, ownerGroupSupervisorOverlay), 'utf8')).files;
const egaAcceptanceOverlay = 'apps/mini-app/tests/fixtures/ega-acceptance-overlay.json';
const egaAcceptanceFiles = JSON.parse(readFileSync(join(source, egaAcceptanceOverlay), 'utf8')).files;
const ownerAssignOverlay = 'apps/mini-app/tests/fixtures/owner-assign-overlay.json';
const ownerAssignFiles = JSON.parse(readFileSync(join(source, ownerAssignOverlay), 'utf8')).files;
const egaCabinetOverlay = 'apps/mini-app/tests/fixtures/ega-cabinet-overlay.json';
const egaCabinetFiles = JSON.parse(readFileSync(join(source, egaCabinetOverlay), 'utf8')).files;
const browserLinkOverlay = 'apps/mini-app/tests/fixtures/telegram-browser-link-overlay.json';
const browserLinkFiles = JSON.parse(readFileSync(join(source, browserLinkOverlay), 'utf8')).files;
const telegramSignInOverlay = 'apps/mini-app/tests/fixtures/telegram-sign-in-overlay.json';
const telegramSignInFiles = JSON.parse(readFileSync(join(source, telegramSignInOverlay), 'utf8')).files;
const singleRoleOverlay = 'apps/mini-app/tests/fixtures/single-role-overlay.json';
const singleRoleFiles = JSON.parse(readFileSync(join(source, singleRoleOverlay), 'utf8')).files;
const cabinetFixesOverlay = 'apps/mini-app/tests/fixtures/student-cabinet-fixes-overlay.json';
const cabinetFixesFiles = JSON.parse(readFileSync(join(source, cabinetFixesOverlay), 'utf8')).files;
const channelGateOverlay = 'apps/mini-app/tests/fixtures/teacher-channel-gate-overlay.json';
const channelGateFiles = JSON.parse(readFileSync(join(source, channelGateOverlay), 'utf8')).files;
const archiveHiddenOverlay = 'apps/mini-app/tests/fixtures/teacher-archive-hidden-overlay.json';
const archiveHiddenFiles = JSON.parse(readFileSync(join(source, archiveHiddenOverlay), 'utf8')).files;
const deleteArchiveOverlay = 'apps/mini-app/tests/fixtures/teacher-delete-archive-overlay.json';
const deleteArchiveFiles = JSON.parse(readFileSync(join(source, deleteArchiveOverlay), 'utf8')).files;
const cabinetProfileOverlay = 'apps/mini-app/tests/fixtures/teacher-cabinet-profile-overlay.json';
const cabinetProfileFiles = JSON.parse(readFileSync(join(source, cabinetProfileOverlay), 'utf8')).files;
const cabinetMembersOverlay = 'apps/mini-app/tests/fixtures/teacher-cabinet-members-overlay.json';
const cabinetMembersFiles = JSON.parse(readFileSync(join(source, cabinetMembersOverlay), 'utf8')).files;
const cabinetComfortOverlay = 'apps/mini-app/tests/fixtures/teacher-cabinet-comfort-overlay.json';
const cabinetComfortFiles = JSON.parse(readFileSync(join(source, cabinetComfortOverlay), 'utf8')).files;
const cabinetMenuOverlay = 'apps/mini-app/tests/fixtures/teacher-cabinet-menu-overlay.json';
const cabinetMenuFiles = JSON.parse(readFileSync(join(source, cabinetMenuOverlay), 'utf8')).files;
const staffLinksOverlay = 'apps/mini-app/tests/fixtures/staff-direct-links-overlay.json';
const staffLinksFiles = JSON.parse(readFileSync(join(source, staffLinksOverlay), 'utf8')).files;
const staffAutoOpenOverlay = 'apps/mini-app/tests/fixtures/staff-browser-auto-open-overlay.json';
const staffAutoOpenFiles = JSON.parse(readFileSync(join(source, staffAutoOpenOverlay), 'utf8')).files;
const performanceReleaseOverlay = 'apps/mini-app/tests/fixtures/platform-performance-overlay.json';
const performanceReleaseFiles = JSON.parse(readFileSync(join(source, performanceReleaseOverlay), 'utf8')).files;
const teacherScheduleOverlay = 'apps/mini-app/tests/fixtures/teacher-test-schedule-overlay.json';
const teacherScheduleFiles = JSON.parse(readFileSync(join(source, teacherScheduleOverlay), 'utf8')).files;
const teacherDraftOverlay = 'apps/mini-app/tests/fixtures/teacher-draft-edit-overlay.json';
const teacherDraftFiles = JSON.parse(readFileSync(join(source, teacherDraftOverlay), 'utf8')).files;
const teacherGroupCreationOverlay = 'apps/mini-app/tests/fixtures/teacher-group-creation-overlay.json';
const teacherGroupCreationFiles = JSON.parse(readFileSync(join(source, teacherGroupCreationOverlay), 'utf8')).files;
const teacherEntryOverlay = 'apps/mini-app/tests/fixtures/teacher-default-cabinet-overlay.json';
const teacherEntryFiles = JSON.parse(readFileSync(join(source, teacherEntryOverlay), 'utf8')).files;
const liveOverlay = 'apps/mini-app/tests/fixtures/teacher-live-overlay.json';
const liveFiles = JSON.parse(readFileSync(join(source, liveOverlay), 'utf8')).files;
const workerCabinetOverlay = 'apps/mini-app/tests/fixtures/teacher-worker-overlay.json';
const workerCabinetFiles = JSON.parse(readFileSync(join(source, workerCabinetOverlay), 'utf8')).files;
const profileReleaseOverlay = 'apps/mini-app/tests/fixtures/profile-release-order-overlay.json';
const profileReleaseFiles = JSON.parse(readFileSync(join(source,profileReleaseOverlay),'utf8')).files;
const registrationOverlay = 'apps/mini-app/tests/fixtures/registration-storage-overlay.json';
const registrationFiles = JSON.parse(readFileSync(join(source,registrationOverlay),'utf8')).files;
const stagingOverlay = 'apps/mini-app/tests/fixtures/teacher-staging-overlay.json';
const stagingManifest = JSON.parse(readFileSync(join(source,stagingOverlay), 'utf8'));
const brandOverlay = 'apps/mini-app/tests/fixtures/univeracademy-id-overlay.json';
const brandManifest = JSON.parse(readFileSync(join(source,brandOverlay), 'utf8'));
const deletionOverlay='apps/mini-app/tests/fixtures/backend-account-deletion-review-manifest.json';
const deletionManifest=JSON.parse(readFileSync(join(source,deletionOverlay),'utf8'));
const currentRuntime = 'apps/mini-app/tests/fixtures/backend-clerk-runtime-overlay-20261116.json';
const previousContentBase = 'apps/mini-app/tests/fixtures/backend-accepted-fixtures-14f0b074-manifest.json';
const previousAssembly = 'apps/mini-app/tests/fixtures/backend-telegram-return-assembly-manifest.json';
const previousClean = 'apps/mini-app/tests/fixtures/backend-d54d19c-clean-manifest.json';
const lab208 = 'apps/mini-app/tests/fixtures/backend-d54d19c-manifest.json';
// Exact release sources used only to reconstruct immutable pre-rebrand negative fixtures.
const historicStudentState = 'apps/mini-app/tests/fixtures/student-state-d62adb0.ts.txt';
const historicListener = 'apps/mini-app/tests/fixtures/review-listener-d62adb0.mjs.txt';
const historicalAttempts = 'apps/mini-app/tests/fixtures/attempts-8a750ee.ts.txt';
const copies = ['student-client.ts', 'student-types.d.ts'].map(name => 'apps/mini-app/src/owner-client/' + name);
const attempts = 'supabase/functions/univeracademy-api/attempts.ts';
const sha = value => createHash('sha256').update(value).digest('hex');
const previousContentBaseRaw = readFileSync(join(source, previousContentBase));
assert.equal(previousContentBaseRaw.length, 30195);
assert.equal(sha(previousContentBaseRaw), '41bfcbdf18e321185648dd43def4ae4f72a6fe27d5d1f544b3c4f191d5985dfc');
const previousAssemblyRaw = readFileSync(join(source, previousAssembly));
assert.equal(previousAssemblyRaw.length, 25929);
assert.equal(sha(previousAssemblyRaw), '6bba769c22d8fbe2463957542f66b17f6b879586c614a13fdd93b92fb40ec882');

const manifest = JSON.parse(readFileSync(join(source, current), 'utf8'));
const currentRuntimeRaw = readFileSync(join(source, currentRuntime));
assert.equal(sha(currentRuntimeRaw), 'b74bc8cd91daf50660d41b748e605a3e538c746662986bf747072e1151026f92');
const currentRuntimeManifest = JSON.parse(currentRuntimeRaw);
const previousCleanRaw = readFileSync(join(source, previousClean));
assert.equal(previousCleanRaw.length, 19964);
assert.equal(sha(previousCleanRaw), 'e3a6e0c368b957cd243fe9b2dedc7786d34d451d76737cd8542fbb6b198d0fd4');
const lab208Raw = readFileSync(join(source, lab208));
assert.equal(lab208Raw.length, 42473);
assert.equal(sha(lab208Raw), '5372551a2ca45bb2505a4f198445e9867273411b74ce998c4611851c1cb2005e');
// Opaque historical byte fixture: its JSON target rows are never traversed.
const manifestErrors = new Map([['MATCHING_AF_OVERLAY_MISMATCH',matchingAfOverlay],['SESSION_RECOVERY_OVERLAY_MISMATCH',sessionRecoveryOverlay],['ENTRY_ERRORS_OVERLAY_MISMATCH',entryErrorsOverlay],['QUICK_REGISTER_OVERLAY_MISMATCH',quickRegisterOverlay],['OWNER_ASSIGN_OVERLAY_MISMATCH',ownerAssignOverlay],['LOCAL_WORK_MERGE_OVERLAY_MISMATCH',localWorkMergeOverlay],['SILENT_RENEW_OVERLAY_MISMATCH',silentRenewOverlay],['STUDENT_ENV_ALLOWLIST_OVERLAY_MISMATCH',studentEnvAllowlistOverlay],['STUDENT_MIXED_SKIP_OVERLAY_MISMATCH',studentMixedSkipOverlay],['STUDENT_PILOT_CLOCK_OVERLAY_MISMATCH',studentPilotClockOverlay],['TEACHER_GLASS_DESIGN_OVERLAY_MISMATCH',teacherGlassDesignOverlay],['STUDENT_TEST_WINDOW_OVERLAY_MISMATCH',studentTestWindowOverlay],['STUDENT_CABINET_B_OVERLAY_MISMATCH',studentCabinetBOverlay],['AUDIT_ANSWERS_OVERLAY_MISMATCH',auditAnswersOverlay],['OWNER_CABINET_V2_OVERLAY_MISMATCH',ownerCabinetV2Overlay],['OWNER_QUESTIONS_OVERLAY_MISMATCH',ownerQuestionsOverlay],['OWNER_ACTIONS_OVERLAY_MISMATCH',ownerActionsOverlay],['OWNER_SUBJECTS_OVERLAY_MISMATCH',ownerSubjectsOverlay],['OWNER_CONFIRM_OVERLAY_MISMATCH',ownerConfirmOverlay],['OWNER_STAFF_OVERLAY_MISMATCH',ownerStaffOverlay],['OWNER_SUBJECT_TESTS_OVERLAY_MISMATCH',ownerSubjectTestsOverlay],['OWNER_PROFILE_INFO_OVERLAY_MISMATCH',ownerProfileInfoOverlay],['OWNER_GROUP_SUPERVISOR_OVERLAY_MISMATCH',ownerGroupSupervisorOverlay],['EGA_ACCEPTANCE_OVERLAY_MISMATCH',egaAcceptanceOverlay],['EGA_CABINET_OVERLAY_MISMATCH',egaCabinetOverlay],['TEACHER_BROWSER_LINK_OVERLAY_MISMATCH',browserLinkOverlay],['TEACHER_TELEGRAM_SIGN_IN_OVERLAY_MISMATCH',telegramSignInOverlay],['TEACHER_SINGLE_ROLE_OVERLAY_MISMATCH',singleRoleOverlay],['TEACHER_CABINET_FIXES_OVERLAY_MISMATCH',cabinetFixesOverlay],['TEACHER_CHANNEL_GATE_OVERLAY_MISMATCH',channelGateOverlay],['TEACHER_ARCHIVE_HIDDEN_OVERLAY_MISMATCH',archiveHiddenOverlay],['TEACHER_DELETE_ARCHIVE_OVERLAY_MISMATCH',deleteArchiveOverlay],['TEACHER_CABINET_PROFILE_OVERLAY_MISMATCH',cabinetProfileOverlay],['TEACHER_CABINET_MEMBERS_OVERLAY_MISMATCH',cabinetMembersOverlay],['TEACHER_CABINET_COMFORT_OVERLAY_MISMATCH',cabinetComfortOverlay],['TEACHER_CABINET_MENU_OVERLAY_MISMATCH',cabinetMenuOverlay],['STAFF_DIRECT_LINKS_OVERLAY_MISMATCH',staffLinksOverlay],['STAFF_BROWSER_AUTO_OPEN_OVERLAY_MISMATCH',staffAutoOpenOverlay],['STAFF_BROWSER_ENTRY_OVERLAY_MISMATCH',staffBrowserOverlay],['PLATFORM_PERFORMANCE_OVERLAY_MISMATCH',performanceReleaseOverlay],['TEACHER_TEST_SCHEDULE_OVERLAY_MISMATCH',teacherScheduleOverlay],['TEACHER_DRAFT_EDIT_OVERLAY_MISMATCH',teacherDraftOverlay],['TEACHER_GROUP_CREATION_OVERLAY_MISMATCH',teacherGroupCreationOverlay],['TEACHER_ENTRY_OVERLAY_MISMATCH', teacherEntryOverlay],['WORKER_CABINET_OVERLAY_MISMATCH', workerCabinetOverlay],['LIVE_OVERLAY_MISMATCH', liveOverlay],['PROFILE_RELEASE_OVERLAY_MISMATCH', profileReleaseOverlay],['REGISTRATION_OVERLAY_MISMATCH', registrationOverlay],['STAGING_OVERLAY_MISMATCH', stagingOverlay],['RUNTIME_MANIFEST_MISMATCH', current], ['HISTORICAL_ATTEMPTS_FIXTURE_MISMATCH', historicalAttempts], ['CURRENT_RUNTIME_OVERLAY_MISMATCH', currentRuntime], ['ACCOUNT_DELETION_OVERLAY_MISMATCH',deletionOverlay], ['BRAND_OVERLAY_MISMATCH',brandOverlay]]);
// Follow newly pinned transitions too. The verifier still validates each independent digest.
const transitions = [...readFileSync(join(source,guard),'utf8').matchAll(/^applySourceTransition\('([a-z0-9-]+\.json)'/gm)]
  .flatMap(([,name])=>{
    const path='apps/mini-app/tests/fixtures/'+name;
    const {files}=JSON.parse(readFileSync(join(source,path),'utf8'));
    return [path,...files.map(row=>{
      assert(isStrictlyWithin(source,join(source,row.path)), 'INVALID_FIXTURE_INPUT');
      return row.path;
    })];
  });
// Keep one isolated copy for the serial checks. Each verifier still runs in a fresh process.
function prepareFixture() {
  const root = mkdtempSync(join(tmpdir(), 'ua-current-guard-'));
  const inputs = [...new Set([guard, ...transitions, 'apps/mini-app/tests/fixtures/teacher-unified-assessment-overlay.json', ...unifiedAssessmentInputs, 'apps/mini-app/tests/fixtures/teacher-matching-preview-overlay.json', 'apps/mini-app/tests/fixtures/matching-af-authoring-overlay.json', matchingAfLegacyReplayOverlay, matchingAfOverlay, ...matchingAfFiles.map(file => file.path), 'apps/mini-app/tests/fixtures/ustoz-formula-scroll-overlay.json', sessionRecoveryOverlay, ...sessionRecoveryFiles.map(file => file.path), entryErrorsOverlay, ...entryErrorsFiles.map(file => file.path), quickRegisterOverlay, ...quickRegisterFiles.map(file => file.path), ownerAssignOverlay, ...ownerAssignFiles.map(file => file.path), localWorkMergeOverlay, ...localWorkMergeFiles.map(file => file.path), silentRenewOverlay, ...silentRenewFiles.map(file => file.path), studentEnvAllowlistOverlay, ...studentEnvAllowlistFiles.map(file => file.path), studentMixedSkipOverlay, ...studentMixedSkipFiles.map(file => file.path), studentPilotClockOverlay, ...studentPilotClockFiles.map(file => file.path), teacherGlassDesignOverlay, ...teacherGlassDesignFiles.map(file => file.path), studentTestWindowOverlay, ...studentTestWindowFiles.map(file => file.path), studentCabinetBOverlay, ...studentCabinetBFiles.map(file => file.path), auditAnswersOverlay, ...auditAnswersFiles.map(file => file.path), ownerCabinetV2Overlay, ...ownerCabinetV2Files.filter(file => file.removed !== true).map(file => file.path), ownerQuestionsOverlay, ...ownerQuestionsFiles.filter(file => file.removed !== true).map(file => file.path), ownerActionsOverlay, ...ownerActionsFiles.filter(file => file.removed !== true).map(file => file.path), ownerSubjectsOverlay, ...ownerSubjectsFiles.filter(file => file.removed !== true).map(file => file.path), ownerConfirmOverlay, ...ownerConfirmFiles.filter(file => file.removed !== true).map(file => file.path), ownerStaffOverlay, ...ownerStaffFiles.filter(file => file.removed !== true).map(file => file.path), ownerSubjectTestsOverlay, ...ownerSubjectTestsFiles.filter(file => file.removed !== true).map(file => file.path), ownerProfileInfoOverlay, ...ownerProfileInfoFiles.map(file => file.path), ownerGroupSupervisorOverlay, ...ownerGroupSupervisorFiles.map(file => file.path), egaAcceptanceOverlay, ...egaAcceptanceFiles.map(file => file.path), egaCabinetOverlay, ...egaCabinetFiles.filter(file => file.removed !== true).map(file => file.path), browserLinkOverlay, ...browserLinkFiles.map(file => file.path), telegramSignInOverlay, ...telegramSignInFiles.map(file => file.path), singleRoleOverlay, ...singleRoleFiles.map(file => file.path), cabinetFixesOverlay, ...cabinetFixesFiles.map(file => file.path), channelGateOverlay, ...channelGateFiles.map(file => file.path), archiveHiddenOverlay, ...archiveHiddenFiles.map(file => file.path), deleteArchiveOverlay, ...deleteArchiveFiles.map(file => file.path), cabinetProfileOverlay, ...cabinetProfileFiles.map(file => file.path), cabinetMembersOverlay, ...cabinetMembersFiles.map(file => file.path), cabinetComfortOverlay, ...cabinetComfortFiles.map(file => file.path), cabinetMenuOverlay, ...cabinetMenuFiles.map(file => file.path), staffLinksOverlay, ...staffLinksFiles.map(file => file.path), staffAutoOpenOverlay, ...staffAutoOpenFiles.map(file => file.path), staffBrowserOverlay, ...staffBrowserFiles.map(file => file.path), performanceReleaseOverlay, ...performanceReleaseFiles.map(file => file.path), teacherScheduleOverlay, ...teacherScheduleFiles.map(file => file.path), teacherDraftOverlay, ...teacherDraftFiles.map(file => file.path), teacherGroupCreationOverlay, ...teacherGroupCreationFiles.map(file => file.path), teacherEntryOverlay, ...teacherEntryFiles.map(file => file.path), workerCabinetOverlay, ...workerCabinetFiles.map(file => file.path), liveOverlay, ...liveFiles.map(file => file.path), profileReleaseOverlay, ...profileReleaseFiles.map(file => file.path), registrationOverlay, ...registrationFiles.map(file => file.path), stagingOverlay, ...stagingManifest.files.map(file => file.path), brandOverlay, ...brandManifest.files.map(file => file.path), 'runtime/contract-paths.mjs', 'apps/mini-app/tests/path-containment.mjs', deletionOverlay, ...deletionManifest.files.map(f=>f.path), current, currentRuntime, previousContentBase, previousAssembly, previousClean, lab208, historicalAttempts, historicStudentState, historicListener, ...copies, ...manifest.files.map(file => file.path), ...currentRuntimeManifest.files.map(file => file.path)])].filter(name => existsSync(join(source, name))); // removed by a reviewed overlay: no longer an input
  const before = new Map();
  for (const name of inputs) {
    const path = join(root, name); mkdirSync(dirname(path), { recursive: true });
    const bytes = readFileSync(join(source, name));
    writeFileSync(path, bytes); before.set(name, { bytes, hash: sha(bytes), executable: lstatSync(path).mode & 0o111 });
  }
  return {root,inputs,before};
}
let fixture=prepareFixture();
test.after(()=>rmSync(fixture.root,{recursive:true,force:true}));
let pristinePassed = false;

function check(mutate, expected, { rebindDigest = false } = {}) {
  assert(!rebindDigest || expected, "TEST_DIGEST_REBIND_REQUIRES_NEGATIVE");
  if (expected) assert(pristinePassed, 'PRISTINE_GUARD_CONTROL_REQUIRED');
  const {root,inputs,before}=fixture;
  let changed;
  try {
    mutate?.(root);
    if (rebindDigest) {
      const original = readFileSync(join(root, guard), 'utf8'), literal = /const ACTIVE_MANIFEST_SHA256 = '[a-f0-9]{64}';/g;
      assert.equal([...original.matchAll(literal)].length, 1, 'ONE_TEST_COPY_DIGEST_LITERAL_REQUIRED');
      writeFileSync(join(root, guard), original.replace(literal, "const ACTIVE_MANIFEST_SHA256 = '" + sha(readFileSync(join(root, current))) + "';"));
    }
    changed = inputs.filter(name => !existsSync(join(root, name)) || lstatSync(join(root, name)).isSymbolicLink() ||
      sha(readFileSync(join(root, name))) !== before.get(name).hash ||
      (lstatSync(join(root, name)).mode & 0o111) !== before.get(name).executable);
    assert.equal(changed.length, rebindDigest ? 2 : expected ? 1 : 0, 'CONTROL_MUST_CHANGE_ONLY_ITS_DELIBERATE_TARGET');
    const result = spawnSync(process.execPath, [guard], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, expected ? 1 : 0, result.stderr);
    if (expected) {
      assert(result.stderr.includes(expected), result.stderr);
      const suffix = expected.split(': ')[1];
      const target = rebindDigest ? current : expected === 'ENOENT' ? changed[0] :
        expected.startsWith('OWNER_CLIENT_') ? 'apps/mini-app/src/owner-client/' + suffix :
        expected.startsWith('BACKEND_TARGET_') || expected.startsWith('CURRENT_RUNTIME_MODE_') ? suffix : manifestErrors.get(expected);
      assert.deepEqual(changed.slice().sort(), rebindDigest ? [guard, target].sort() : [target], 'DIAGNOSTIC_MUST_IDENTIFY_THE_DELIBERATE_TARGET');
      if (rebindDigest) assert(!result.stderr.includes('AssertionError [ERR_ASSERTION]: RUNTIME_MANIFEST_MISMATCH'), 'METADATA_PROBE_MUST_REACH_VALIDATION');
      if (expected === 'ENOENT') assert(result.stderr.replaceAll('\\','/').includes(target), result.stderr);
    } else pristinePassed = true;
    if (process.env.UA_MINI_PIN_GUARD_TRACE_PATH) appendFileSync(process.env.UA_MINI_PIN_GUARD_TRACE_PATH,
      JSON.stringify({ control: expected ? 'negative' : 'pristine_positive', target: changed[0] ?? null,
        expected: expected ?? null, status: result.status, deliberate_target_verified: true,
        test_only_digest_rebound: rebindDigest, metadata_validation_reached: rebindDigest, stderr_sha256: sha(Buffer.from(result.stderr)) }) + '\n');
  } finally {
    // Restore only the deliberate mutations. A broken setup gets a fresh fixture.
    if (!changed) {
      rmSync(root,{recursive:true,force:true});
      fixture=prepareFixture();
    } else for (const name of changed) {
      const path=join(root,name);
      rmSync(path,{force:true});
      writeFileSync(path,before.get(name).bytes);
    }
  }
}

function oldAttempts(root) {
  const raw = readFileSync(join(root, historicalAttempts), 'utf8');
  assert.equal(Buffer.byteLength(raw), 9616, 'HISTORICAL_ATTEMPTS_FIXTURE_MISMATCH');
  const added = '// Internal maintenance transition. HTTP callers still require current staff auth,\n'
    + '// target visibility and transaction locks before loading/passing this record.\n'
    + 'export function expireForMembershipGuard(record: AttemptRecord, now: number): AttemptRecord {\n'
    + '  return expire(record, now);\n}\n\n';
  assert.equal(sha(Buffer.from(raw)), 'b4bc54e39fef6799b6ff83a4be3c474471afd2e4c76e888767e999064a4d9e20', 'HISTORICAL_ATTEMPTS_FIXTURE_MISMATCH');
  const old = Buffer.from(raw.replace(added, ''));
  assert.equal(old.length, 9327);
  assert.equal(sha(old), 'acf2906760018be9eafa7b9a7b0d57bcc1e0486d4142a6acadc62a6515a01060');
  if (process.env.UA_MINI_PIN_GUARD_TRACE_PATH) appendFileSync(process.env.UA_MINI_PIN_GUARD_TRACE_PATH,
    JSON.stringify({ control: 'historical_fixture_preparation', source: historicalAttempts,
      source_bytes: Buffer.byteLength(raw), source_sha256: sha(Buffer.from(raw)),
      derived_bytes: old.length, derived_sha256: sha(old), status: 'PASS' }) + '\n');
  return old; // Exact historical bytes; never executed or written over owner source.
}

test('current guard accepts exact corrected types base plus two Backend corrections and both owner copies', () => check());
test('the live cabinet transition pins its selected files', () => check(root => {
  appendFileSync(join(root, liveOverlay), '\n');
}, 'LIVE_OVERLAY_MISMATCH'));
test('the Worker cabinet transition pins its selected files', () => check(root => {
  appendFileSync(join(root, workerCabinetOverlay), '\n');
}, 'WORKER_CABINET_OVERLAY_MISMATCH'));
test('editing the quick register manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, quickRegisterOverlay), '\n');
}, 'QUICK_REGISTER_OVERLAY_MISMATCH'));
test('editing the entry errors manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, entryErrorsOverlay), '\n');
}, 'ENTRY_ERRORS_OVERLAY_MISMATCH'));
test('editing the Owner assignment manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerAssignOverlay), '\n');
}, 'OWNER_ASSIGN_OVERLAY_MISMATCH'));
test('editing the local work merge manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, localWorkMergeOverlay), '\n');
}, 'LOCAL_WORK_MERGE_OVERLAY_MISMATCH'));
test('editing the silent renewal manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, silentRenewOverlay), '\n');
}, 'SILENT_RENEW_OVERLAY_MISMATCH'));
test('editing the student env allow-list manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, studentEnvAllowlistOverlay), '\n');
}, 'STUDENT_ENV_ALLOWLIST_OVERLAY_MISMATCH'));
test('editing the student mixed-test skip manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, studentMixedSkipOverlay), '\n');
}, 'STUDENT_MIXED_SKIP_OVERLAY_MISMATCH'));
test('editing the student pilot clock manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, studentPilotClockOverlay), '\n');
}, 'STUDENT_PILOT_CLOCK_OVERLAY_MISMATCH'));
test('editing the teacher glass design manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, teacherGlassDesignOverlay), '\n');
}, 'TEACHER_GLASS_DESIGN_OVERLAY_MISMATCH'));
test('editing the student test window manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, studentTestWindowOverlay), '\n');
}, 'STUDENT_TEST_WINDOW_OVERLAY_MISMATCH'));
test('editing the student cabinet B manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, studentCabinetBOverlay), '\n');
}, 'STUDENT_CABINET_B_OVERLAY_MISMATCH'));
test('editing the audit answers manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, auditAnswersOverlay), '\n');
}, 'AUDIT_ANSWERS_OVERLAY_MISMATCH'));
test('editing the owner cabinet v2 manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerCabinetV2Overlay), '\n');
}, 'OWNER_CABINET_V2_OVERLAY_MISMATCH'));
test('editing the owner questions manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerQuestionsOverlay), '\n');
}, 'OWNER_QUESTIONS_OVERLAY_MISMATCH'));
test('editing the owner actions manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerActionsOverlay), '\n');
}, 'OWNER_ACTIONS_OVERLAY_MISMATCH'));
test('editing the owner subjects manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerSubjectsOverlay), '\n');
}, 'OWNER_SUBJECTS_OVERLAY_MISMATCH'));
test('editing the owner confirm manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerConfirmOverlay), '\n');
}, 'OWNER_CONFIRM_OVERLAY_MISMATCH'));
test('editing the owner staff manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerStaffOverlay), '\n');
}, 'OWNER_STAFF_OVERLAY_MISMATCH'));
test('editing the owner subject tests manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerSubjectTestsOverlay), '\n');
}, 'OWNER_SUBJECT_TESTS_OVERLAY_MISMATCH'));
test('editing the owner profile info manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerProfileInfoOverlay), '\n');
}, 'OWNER_PROFILE_INFO_OVERLAY_MISMATCH'));
test('editing the owner group supervisor manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, ownerGroupSupervisorOverlay), '\n');
}, 'OWNER_GROUP_SUPERVISOR_OVERLAY_MISMATCH'));
test('editing the Ega acceptance manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, egaAcceptanceOverlay), '\n');
}, 'EGA_ACCEPTANCE_OVERLAY_MISMATCH'));
test('editing the Ega cabinet manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, egaCabinetOverlay), '\n');
}, 'EGA_CABINET_OVERLAY_MISMATCH'));
test('editing the browser link manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, browserLinkOverlay), '\n');
}, 'TEACHER_BROWSER_LINK_OVERLAY_MISMATCH'));
test('editing the Telegram sign-in manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, telegramSignInOverlay), '\n');
}, 'TEACHER_TELEGRAM_SIGN_IN_OVERLAY_MISMATCH'));
test('editing the single role manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, singleRoleOverlay), '\n');
}, 'TEACHER_SINGLE_ROLE_OVERLAY_MISMATCH'));
test('editing the student cabinet fixes manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, cabinetFixesOverlay), '\n');
}, 'TEACHER_CABINET_FIXES_OVERLAY_MISMATCH'));
test('editing the channel membership manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, channelGateOverlay), '\n');
}, 'TEACHER_CHANNEL_GATE_OVERLAY_MISMATCH'));
test('editing the teacher archive hiding manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, archiveHiddenOverlay), '\n');
}, 'TEACHER_ARCHIVE_HIDDEN_OVERLAY_MISMATCH'));
test('editing the teacher delete and archive manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, deleteArchiveOverlay), '\n');
}, 'TEACHER_DELETE_ARCHIVE_OVERLAY_MISMATCH'));
test('editing the teacher cabinet profile manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, cabinetProfileOverlay), '\n');
}, 'TEACHER_CABINET_PROFILE_OVERLAY_MISMATCH'));
test('editing the teacher cabinet members manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, cabinetMembersOverlay), '\n');
}, 'TEACHER_CABINET_MEMBERS_OVERLAY_MISMATCH'));
test('editing the teacher cabinet comfort manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, cabinetComfortOverlay), '\n');
}, 'TEACHER_CABINET_COMFORT_OVERLAY_MISMATCH'));
test('editing the teacher cabinet menu manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, cabinetMenuOverlay), '\n');
}, 'TEACHER_CABINET_MENU_OVERLAY_MISMATCH'));
test('editing the staff direct links manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, staffLinksOverlay), '\n');
}, 'STAFF_DIRECT_LINKS_OVERLAY_MISMATCH'));
test('editing the staff browser auto-open manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, staffAutoOpenOverlay), '\n');
}, 'STAFF_BROWSER_AUTO_OPEN_OVERLAY_MISMATCH'));
test('editing the staff browser manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, staffBrowserOverlay), '\n');
}, 'STAFF_BROWSER_ENTRY_OVERLAY_MISMATCH'));
test('editing the platform performance manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, performanceReleaseOverlay), '\n');
}, 'PLATFORM_PERFORMANCE_OVERLAY_MISMATCH'));
test('editing the teacher schedule manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, teacherScheduleOverlay), '\n');
}, 'TEACHER_TEST_SCHEDULE_OVERLAY_MISMATCH'));
test('editing the teacher draft manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, teacherDraftOverlay), '\n');
}, 'TEACHER_DRAFT_EDIT_OVERLAY_MISMATCH'));
test('the teacher group creation manifest pins immediate activation and student selection', () => check(root => {
  appendFileSync(join(root, teacherGroupCreationOverlay), '\n');
}, 'TEACHER_GROUP_CREATION_OVERLAY_MISMATCH'));

test('a modified teacher entry manifest fails its independent digest', () => check(root => {
  appendFileSync(join(root, teacherEntryOverlay), '\n');
}, 'TEACHER_ENTRY_OVERLAY_MISMATCH'));

test('the mixed-release client manifest is fixed by its reviewed digest', () => check(root => {
  appendFileSync(join(root, profileReleaseOverlay), '\n');
}, 'PROFILE_RELEASE_OVERLAY_MISMATCH'));
test('registration storage overlay is fixed by its release pin', () => check(root => {
  appendFileSync(join(root, registrationOverlay), '\n');
}, 'REGISTRATION_OVERLAY_MISMATCH'));
test('registration acceptance source cannot change under the approved storage overlay', () => check(root => {
  appendFileSync(join(root, 'tests/telegram-entry/native-registration-phases.test.mjs'), '\n');
}, 'BACKEND_TARGET_SIZE_MISMATCH: tests/telegram-entry/native-registration-phases.test.mjs'));
test('staging candidate overlay is fixed by the release pin', () => check(root => {
  appendFileSync(join(root, stagingOverlay), '\n');
}, 'STAGING_OVERLAY_MISMATCH'));
test('profile contract overlay is fixed by the release pin', () => check(root => {
  appendFileSync(join(root, brandOverlay), '\n');
}, 'BRAND_OVERLAY_MISMATCH'));
test('a modified profile response adapter fails verification', () => check(root => {
  appendFileSync(join(root, 'supabase/functions/univeracademy-api/student-response.ts'), '\n');
}, 'BACKEND_TARGET_SIZE_MISMATCH: supabase/functions/univeracademy-api/student-response.ts'));
test('stale source claim for historical 194-target checkpoint is rejected', () => check(root => {
  mutateCurrentManifest(root, value => { value.source_commit = '8a750ee01eed794bda1942bc1bd0e89829c3a704'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('historical attempts byte-fixture tampering is rejected before fixture preparation', () => check(root => {
  const path = join(root, historicalAttempts), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'HISTORICAL_ATTEMPTS_FIXTURE_MISMATCH'));
test('exact historical accepted 8a attempts source is rejected as current d54 source', () => check(root => {
  writeFileSync(join(root, attempts), readFileSync(join(root, historicalAttempts)));
}, 'BACKEND_TARGET_SIZE_MISMATCH: ' + attempts));
function mutateCurrentManifest(root, mutate) {
  const path = join(root, current), value = JSON.parse(readFileSync(path, 'utf8'));
  mutate(value); writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}
const requiredAuthority = 'supabase/functions/univeracademy-api/removal-authority.ts';
test('omitted required authority row is rejected by the immutable manifest boundary', () => check(root => {
  mutateCurrentManifest(root, value => { value.files = value.files.filter(file => file.path !== requiredAuthority); });
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('extra non-base target row is rejected by the immutable manifest boundary', () => check(root => {
  mutateCurrentManifest(root, value => value.files.push({ path: 'runtime/not-a-d54-target.mjs', bytes: 0, sha256: sha(Buffer.alloc(0)) }));
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('duplicate target row is rejected by the immutable manifest boundary', () => check(root => {
  mutateCurrentManifest(root, value => value.files.push({ ...value.files[0] }));
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('required authority path substitution is rejected by the immutable manifest boundary', () => check(root => {
  mutateCurrentManifest(root, value => { value.files.find(file => file.path === requiredAuthority).path = 'runtime/not-a-d54-target.mjs'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
for (const target of [
  'supabase/functions/univeracademy-api/attempts.ts',
  'supabase/functions/univeracademy-api/membership-activity.ts',
  'supabase/functions/univeracademy-api/membership-effects.ts',
  'supabase/functions/univeracademy-api/staff-state.ts',
  'supabase/functions/univeracademy-api/storage/postgres-transaction.ts',
  'runtime/production-options.mjs',
  'supabase/functions/univeracademy-api/membership-preflight.ts',
  'supabase/functions/univeracademy-api/membership-removal-http.ts',
  'supabase/functions/univeracademy-api/membership-removal.ts',
  requiredAuthority,
  'supabase/functions/univeracademy-api/storage/membership-preflight-port.ts',
  'supabase/functions/univeracademy-api/storage/membership-protection-contract.ts',
]) {
  test('missing changed/new d54 runtime source is rejected: ' + target, () => check(root => {
    rmSync(join(root, target));
  }, 'ENOENT'));
  test('changed/new d54 runtime source wrong size is rejected: ' + target, () => check(root => {
    const path = join(root, target); writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from('\n')]));
  }, 'BACKEND_TARGET_SIZE_MISMATCH: ' + target));
  test('changed/new d54 runtime source same-size corruption is rejected: ' + target, () => check(root => {
    const path = join(root, target), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
  }, 'BACKEND_TARGET_HASH_MISMATCH: ' + target));
}
test('stale source claim for historical 191-target checkpoint is rejected', () => check(root => {
  mutateCurrentManifest(root, value => { value.source_commit = 'fa82166a5eaaa05a8ae254913039771e03e20bfb'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
for (const target of [
  'supabase/functions/univeracademy-api/membership-activity.ts',
  'tests/membership/removal-active.test.mjs',
]) {
  test('missing newly pinned target is rejected: ' + target, () => check(root => {
    rmSync(join(root, target));
  }, 'ENOENT'));
  test('newly pinned target wrong size is rejected: ' + target, () => check(root => {
    const path = join(root, target); writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from('\n')]));
  }, 'BACKEND_TARGET_SIZE_MISMATCH: ' + target));
  test('newly pinned target same-size corruption is rejected: ' + target, () => check(root => {
    const path = join(root, target), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
  }, 'BACKEND_TARGET_HASH_MISMATCH: ' + target));
}
test('same-size corruption of new attempts bytes is rejected', () => check(root => {
  const path = join(root, attempts), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: ' + attempts));
test('exact historical 9327-byte attempts is rejected', () => check(root => {
  writeFileSync(join(root, attempts), oldAttempts(root));
}, 'BACKEND_TARGET_SIZE_MISMATCH: ' + attempts));
test('historical attempts padded to new length is rejected', () => check(root => {
  const old = oldAttempts(root), currentBytes = readFileSync(join(root,attempts)).length;
  writeFileSync(join(root, attempts), Buffer.concat([old, Buffer.alloc(currentBytes - old.length, 32)]));
}, 'BACKEND_TARGET_HASH_MISMATCH: ' + attempts));
test('another dependency same-size corruption is rejected', () => check(root => {
  const path = join(root, 'package.json'), raw = readFileSync(path, 'utf8');
  const changed = raw.replace('"name"', '"namo"'); assert.notEqual(changed, raw); writeFileSync(path, changed);
}, 'BACKEND_TARGET_HASH_MISMATCH: package.json'));
test('another dependency wrong size is rejected', () => check(root => {
  const path = join(root, 'package.json'); writeFileSync(path, readFileSync(path, 'utf8') + '\n');
}, 'BACKEND_TARGET_SIZE_MISMATCH: package.json'));
test('current manifest tampering is rejected', () => check(root => {
  const path = join(root, current); writeFileSync(path, readFileSync(path, 'utf8') + '\n');
}, 'RUNTIME_MANIFEST_MISMATCH'));

test('browser production client same-size corruption is rejected', () => check(root => {
  const path = join(root, copies[0]), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'OWNER_CLIENT_HASH_MISMATCH: student-client.ts'));
test('browser stale-size local-only client is rejected', () => check(root => {
  const path = join(root, copies[0]); writeFileSync(path, readFileSync(path).subarray(0, 6968));
}, 'OWNER_CLIENT_SIZE_MISMATCH: student-client.ts'));
test('browser types same-size corruption is rejected', () => check(root => {
  const path = join(root, copies[1]), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'OWNER_CLIENT_HASH_MISMATCH: student-types.d.ts'));

test('new local CORS target same-size corruption is rejected', () => check(root => {
  const path = join(root, 'runtime/local-cors.mjs'), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: runtime/local-cors.mjs'));
test('updated configured HTTP target same-size corruption is rejected', () => check(root => {
  const path = join(root, 'supabase/functions/univeracademy-api/configured-http.ts'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: supabase/functions/univeracademy-api/configured-http.ts'));
test('missing new local CORS dependency fails closed', () => check(root => {
  rmSync(join(root, 'runtime/local-cors.mjs'));
}, 'ENOENT'));

test('new Vercel transport same-size corruption is rejected', () => check(root => {
  const path = join(root, 'runtime/vercel-node.mjs'), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: runtime/vercel-node.mjs'));
test('missing new transaction-pool dependency fails closed', () => check(root => {
  rmSync(join(root, 'supabase/functions/univeracademy-api/storage/transaction-pool-port.ts'));
}, 'ENOENT'));

test('new Clerk HTTP target same-size corruption is rejected', () => check(root => {
  const path = join(root, 'supabase/functions/univeracademy-api/clerk-http.ts'), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: supabase/functions/univeracademy-api/clerk-http.ts'));
test('new Clerk verifier target same-size corruption is rejected', () => check(root => {
  const path = join(root, 'supabase/functions/univeracademy-api/clerk-auth.ts'), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: supabase/functions/univeracademy-api/clerk-auth.ts'));
test('Clerk proposal wrong size is rejected', () => check(root => {
  const path = join(root, 'contracts/clerk-auth.proposal.patch.json'); writeFileSync(path, readFileSync(path, 'utf8') + '\n');
}, 'BACKEND_TARGET_SIZE_MISMATCH: contracts/clerk-auth.proposal.patch.json'));
test('missing Clerk fixture dependency fails closed', () => check(root => {
  rmSync(join(root, 'tests/clerk-auth/fixture.mjs'));
}, 'ENOENT'));

const studentState = 'supabase/functions/univeracademy-api/student-state.ts';
function oldStudentState(root) {
  const raw = readFileSync(join(root, historicStudentState), 'utf8');
  assert.equal(sha(Buffer.from(raw)), '208f220a3b72a572a37ab0ffba6763193b67beb3732aebe521f2295039333f72');
  const provenance = '  // Existing standalone handlers may omit it. The Clerk candidate requires\n'
    + '  // explicit provenance for every active family; missing is never "telegram".\n'
    + '  authProvider?: "clerk" | "telegram";\n';
  const old = Buffer.from(raw.replace(provenance, ''));
  assert.equal(old.length, 7338);
  assert.equal(sha(old), '9f8404d4caf65744d781eebd2931e27f2407fc3669a53b7afbfb522ad13183a1');
  return old; // Exact pre-F1 bytes, used only in the temporary negative control.
}

test('F1 student state same-size corruption is rejected', () => check(root => {
  const path = join(root, studentState), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: ' + studentState));
test('exact pre-F1 unmarked student state is rejected', () => check(root => {
  writeFileSync(join(root, studentState), oldStudentState(root));
}, 'BACKEND_TARGET_SIZE_MISMATCH: ' + studentState));
test('pre-F1 student state padded to the current length is rejected', () => check(root => {
  const old = oldStudentState(root); writeFileSync(join(root, studentState), Buffer.concat([old, Buffer.alloc(lstatSync(join(root, studentState)).size - old.length, 32)]));
}, 'BACKEND_TARGET_HASH_MISMATCH: ' + studentState));
test('missing F1 family-context regression dependency fails closed', () => check(root => {
  rmSync(join(root, 'tests/clerk-auth/family-context.test.mjs'));
}, 'ENOENT'));

test('Clerk review schema same-size corruption is rejected', () => check(root => {
  const path = join(root, 'contracts/clerk-review.openapi.json'), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: contracts/clerk-review.openapi.json'));
test('missing Clerk review TCP listener fails closed', () => check(root => {
  rmSync(join(root, 'runtime/clerk-review-server.mjs'));
}, 'ENOENT'));

test('stale source claim for historical 133-target checkpoint is rejected', () => check(root => {
  mutateCurrentManifest(root, value => { value.source_commit = 'b9efa5978498d9150db43531da89820e80dc51ee'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('new Clerk provider same-size corruption is rejected', () => check(root => {
  const path = join(root, 'supabase/functions/univeracademy-api/clerk-provider.ts'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: supabase/functions/univeracademy-api/clerk-provider.ts'));
test('missing new Clerk provider dependency fails closed', () => check(root => {
  rmSync(join(root, 'supabase/functions/univeracademy-api/clerk-provider.ts'));
}, 'ENOENT'));

test('stale source claim for historical 149-target checkpoint is rejected', () => check(root => {
  mutateCurrentManifest(root, value => { value.source_commit = 'a36d41ac52c2b12eda4f191020d7420edb5dd23f'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('new scoped Clerk storage same-size corruption is rejected', () => check(root => {
  const path = join(root, 'supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts'));
test('missing new Clerk SDK worker dependency fails closed', () => check(root => {
  rmSync(join(root, 'runtime/clerk-sdk-worker.mjs'));
}, 'ENOENT'));

test('stale source claim for historical 163-target checkpoint is rejected', () => check(root => {
  mutateCurrentManifest(root, value => { value.source_commit = '6f2dbee78ba5545bd07ce759a9f0a6dde5514e60'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('SDK-CANCEL-1 fixed bindings same-size corruption is rejected', () => check(root => {
  const path = join(root, 'runtime/clerk-sdk-bindings.mjs'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: runtime/clerk-sdk-bindings.mjs'));
test('SDK-CANCEL-1 fixed worker same-size corruption is rejected', () => check(root => {
  const path = join(root, 'runtime/clerk-sdk-worker.mjs'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: runtime/clerk-sdk-worker.mjs'));
test('missing SDK-CANCEL-1 regression dependency fails closed', () => check(root => {
  rmSync(join(root, 'tests/clerk-auth/sdk-cancel.test.mjs'));
}, 'ENOENT'));


test('stale source claim for historical 172-target checkpoint is rejected', () => check(root => {
  mutateCurrentManifest(root, value => { value.source_commit = 'c78c293acdf9162080c2da796bd0a5d34e4b8c90'; });
}, 'RUNTIME_MANIFEST_MISMATCH'));
test('new TCP abort bridge same-size corruption is rejected', () => check(root => {
  const path = join(root, 'runtime/node-request-abort.mjs'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: runtime/node-request-abort.mjs'));
test('new Clerk domain writer same-size corruption is rejected', () => check(root => {
  const path = join(root, 'supabase/functions/univeracademy-api/storage/clerk-domain.ts'), bytes = readFileSync(path);
  bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: supabase/functions/univeracademy-api/storage/clerk-domain.ts'));
test('missing new domain regression target fails closed', () => check(root => {
  rmSync(join(root, 'tests/clerk-auth/domain-http.test.mjs'));
}, 'ENOENT'));

test('exact same-provenance lab208 manifest cannot replace clean manifest', () => check(root => {
  writeFileSync(join(root, current), lab208Raw);
}, 'RUNTIME_MANIFEST_MISMATCH'));

// Mutations below are rejected at the raw digest boundary. No structural-branch claim.
test('target symlink escaping the clean layout is rejected', () => check(root => {
  const path = join(root, attempts); rmSync(path); symlinkSync(join(source, attempts), path);
}, 'BACKEND_TARGET_PATH_ESCAPE: ' + attempts));

for (const [label, mutate] of [
  ['absolute path', value => { value.files[0].path = '/etc/passwd'; }],
  ['parent traversal', value => { value.files[0].path = '../outside.ts'; }],
  ['backslash path', value => { value.files[0].path = 'runtime\\outside.mjs'; }],
  ['URL path', value => { value.files[0].path = 'https://example.invalid/source.ts'; }],
  ['normalized duplicate', value => { value.files[1].path = './' + value.files[0].path; }],
  ['empty path', value => { value.files[0].path = ''; }],
  ['double separator', value => { value.files[0].path = 'api//index.mjs'; }],
  ['fractional size', value => { value.files[0].bytes += 0.5; }],
  ['negative size', value => { value.files[0].bytes = -1; }],
  ['uppercase hash', value => { value.files[0].sha256 = value.files[0].sha256.toUpperCase(); }],
  ['unsorted rows', value => { value.files.reverse(); }],
  ['wrong repository', value => { value.source_repository = 'other/repository'; }],
  ['wrong tree', value => { value.source_tree = '0'.repeat(40); }],
  ['wrong layout', value => { value.layout = 'lab-workspace'; }],
  ['wrong target count', value => { value.target_count--; }],
  ['wrong target bytes', value => { value.target_bytes--; }],
  ['extra row property', value => { value.files[0].fallback = true; }],
  ['non-array rows', value => { value.files = {}; }],
]) {
  test('manifest digest rejects ' + label, () => check(root => mutateCurrentManifest(root, mutate),
    'RUNTIME_MANIFEST_MISMATCH'));
}

test('exact previous clean111 inventory is historical, never an active fallback', () => check(root => {
  writeFileSync(join(root, current), previousCleanRaw);
}, 'RUNTIME_MANIFEST_MISMATCH'));
// Every selected input has its own isolated deliberate target diagnostics.
// A file removed by a reviewed overlay (its absence is enforced by verify-backend-targets) is no longer a target.
for (const { path: target } of manifest.files.filter(file => existsSync(join(source, file.path)))) {
  test('selected target missing: ' + target, () => check(root => rmSync(join(root, target)), 'ENOENT'));
  test('selected target wrong size: ' + target, () => check(root => {
    const path = join(root, target); writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from('\n')]));
  }, 'BACKEND_TARGET_SIZE_MISMATCH: ' + target));
  test('selected target same-size corruption: ' + target, () => check(root => {
    const path = join(root, target), b = readFileSync(path); b[0] ^= 1; writeFileSync(path, b);
  }, 'BACKEND_TARGET_HASH_MISMATCH: ' + target));
}
const metadataCases = [];
function metadataCase(label, mutate, diagnostic) { metadataCases.push([label, mutate, diagnostic]); }
for (const key of ['format_version','source_repository','source_commit','source_tree','layout','selection_policy','target_count','target_bytes'])
  metadataCase('wrong ' + key, value => { value[key] = typeof value[key] === 'number' ? value[key] - 1 : 'wrong'; }, 'ASSEMBLY_METADATA_MISMATCH: ' + key);
for (const key of ['repository','commit','tree','parent'])
  metadataCase('wrong corrected type base ' + key, value => { value.application_base[key] = 'wrong'; }, 'ASSEMBLY_METADATA_MISMATCH: application_base');
metadataCase('missing correction layer', value => { value.backend_overlays.pop(); }, 'ASSEMBLY_METADATA_MISMATCH: backend_overlays');
metadataCase('extra correction layer', value => { value.backend_overlays.push(structuredClone(value.backend_overlays[0])); }, 'ASSEMBLY_METADATA_MISMATCH: backend_overlays');
for (const key of ['repository','commit','tree','parent','prefix'])
  metadataCase('wrong correction ' + key, value => { value.backend_overlays[0][key] = 'wrong'; }, 'ASSEMBLY_METADATA_MISMATCH: backend_overlays[0].' + key);
for (const [label, mutate, code] of [
  ['omitted correction', l => l.files.pop(), 'ASSEMBLY_MAPPING_COUNT_MISMATCH'],
  ['extra correction', l => l.files.push(structuredClone(l.files[0])), 'ASSEMBLY_MAPPING_COUNT_MISMATCH'],
  ['duplicate correction', l => { l.files[1] = structuredClone(l.files[0]); }, 'ASSEMBLY_MAPPING_DUPLICATE'],
  ['wrong source prefix', l => { l.files[0].source_path = 'wrong/source.ts'; }, 'ASSEMBLY_MAPPING_PATH_MISMATCH'],
  ['path escape', l => { l.files[0].source_path = l.files[0].application_path = '../escape.ts'; }, 'ASSEMBLY_MAPPING_PATH_MISMATCH'],
  ['unsupported mode', l => { l.files[0].mode = '100755'; }, 'ASSEMBLY_MAPPING_MODE_MISMATCH'],
  ['unexpected collision', l => { l.files[0].source_path = l.files[0].application_path = 'package.json'; }, 'ASSEMBLY_UNEXPECTED_COLLISION'],
  ['wrong preimage', l => { l.files[0].preimage.sha256 = '0'.repeat(64); }, 'ASSEMBLY_PREIMAGE_MISMATCH'],
  ['missing preimage', l => { l.files[0].preimage = null; }, 'ASSEMBLY_PREIMAGE_MISMATCH'],
  ['wrong final correction hash', l => { l.files[0].sha256 = '0'.repeat(64); }, 'ASSEMBLY_MAPPING_MISMATCH'],
  ['reordered corrections', l => { l.files.reverse(); }, 'ASSEMBLY_MAPPING_MISMATCH'],
]) metadataCase(label, value => mutate(value.backend_overlays[0]), code + ': backend_overlays[0]');
for (const [label, mutate, diagnostic] of metadataCases)
  test('test-only rebound metadata validator: ' + label, () => check(root => mutateCurrentManifest(root, mutate), diagnostic, { rebindDigest: true }));
for (const [label, mutate, diagnostic] of [
  ['absolute path', v => { v.files[0].path = '/outside'; }, 'RUNTIME_TARGET_PATH_MISMATCH'],
  ['traversal', v => { v.files[0].path = '../outside'; }, 'RUNTIME_TARGET_PATH_MISMATCH'],
  ['URL', v => { v.files[0].path = 'https://outside.test/file'; }, 'RUNTIME_TARGET_PATH_MISMATCH'],
  ['duplicate', v => { v.files[1] = { ...v.files[0] }; }, 'RUNTIME_TARGET_DUPLICATE'],
  ['omitted input', v => { v.files.pop(); }, 'RUNTIME_TARGET_COUNT_MISMATCH'],
  ['extra input', v => { v.files.push({ ...v.files[0] }); }, 'RUNTIME_TARGET_COUNT_MISMATCH'],
  ['substitution', v => { v.files[0].path = 'api/unknown.mjs'; }, 'RUNTIME_TARGET_SET_MISMATCH'],
  ['fractional bytes', v => { v.files[0].bytes += 0.5; }, 'RUNTIME_TARGET_SIZE_SHAPE_MISMATCH'],
  ['upper hash', v => { v.files[0].sha256 = v.files[0].sha256.toUpperCase(); }, 'RUNTIME_TARGET_HASH_SHAPE_MISMATCH'],
  ['row order', v => { v.files.reverse(); }, 'RUNTIME_TARGET_ORDER_MISMATCH'],
  ['total bytes', v => { v.files[0].bytes++; }, 'RUNTIME_TARGET_BYTES_MISMATCH'],
]) test('test-only rebound target validator: ' + label, () => check(root => mutateCurrentManifest(root, mutate), diagnostic, { rebindDigest: true }));

test('previous accepted133 manifest is historical and cannot replace fixture-aligned authority', () => check(root => {
  writeFileSync(join(root, current), previousAssemblyRaw);
}, 'RUNTIME_MANIFEST_MISMATCH'));
for (const index of [1, 2]) {
  const label = 'backend_overlays[' + index + ']';
  for (const key of ['repository','commit','tree','parent','prefix'])
    test('fixture layer metadata rejects '+label+'.'+key, () => check(root => mutateCurrentManifest(root, value => {
      value.backend_overlays[index][key] = 'wrong';
    }), 'ASSEMBLY_METADATA_MISMATCH: '+label+'.'+key, { rebindDigest: true }));
  for (const [name, mutate, diagnostic] of [
    ['missing fixture', layer => layer.files.pop(), 'ASSEMBLY_MAPPING_COUNT_MISMATCH'],
    ['extra fixture', layer => layer.files.push(structuredClone(layer.files[0])), 'ASSEMBLY_MAPPING_COUNT_MISMATCH'],
    ['duplicate fixture', layer => { layer.files[1] = structuredClone(layer.files[0]); }, 'ASSEMBLY_MAPPING_DUPLICATE'],
    ['wrong fixture preimage', layer => { layer.files.find(f => f.preimage).preimage.sha256 = '0'.repeat(64); }, 'ASSEMBLY_PREIMAGE_MISMATCH'],
    ['fixture path escape', layer => { layer.files[0].source_path = layer.files[0].application_path = '../outside.mjs'; }, 'ASSEMBLY_MAPPING_PATH_MISMATCH'],
    ['fixture unsupported mode', layer => { layer.files[0].mode = '100755'; }, 'ASSEMBLY_MAPPING_MODE_MISMATCH'],
    ['fixture stale digest', layer => { layer.files[0].sha256 = '0'.repeat(64); }, 'ASSEMBLY_MAPPING_MISMATCH'],
  ]) test('fixture layer rejects '+label+' '+name, () => check(root => mutateCurrentManifest(root, value => mutate(value.backend_overlays[index])), diagnostic+': '+label, { rebindDigest: true }));
}
test('final fixture layer cannot pretend to precede the first accepted fixture layer', () => check(root => {
  mutateCurrentManifest(root, value => { [value.backend_overlays[1], value.backend_overlays[2]] = [value.backend_overlays[2], value.backend_overlays[1]]; });
}, 'ASSEMBLY_METADATA_MISMATCH: backend_overlays[1].commit', { rebindDigest: true }));

const protectedContentPath = "tests/membership/protection-postgres-transaction.test.mjs";
const reverseContentEdits = [
  [
    "  assert.deepEqual(h.ledger.filter(e=>['query.entry','prepare.entry','work.entry','gate.entry'].includes(e.event)).map(e=>e.name??e.event),\n    ['ua_begin','ua_context_reset','ua_context_phase','prepare.entry','trusted_authorization_anchor','ua_people_context','ua_people_lock','ua_clock','work.entry','ua_test_flush','gate.entry','ua_commit']);\n  const reset=h.ledger.find(e=>e.event==='query.entry'&&e.name==='ua_context_reset'),auth=h.ledger.find(e=>e.event==='query.entry'&&e.name==='ua_context_phase');\n  assert.equal(reset.text,\"SELECT set_config('ua.phase',$1,true),set_config('ua.person_id',$2,true),set_config('ua.person_ids',$3,true),set_config('ua.clerk_issuer',$4,true),set_config('ua.clerk_subject',$5,true),set_config('ua.telegram_id',$6,true)\");\n  assert.deepEqual(reset.values,['deny','','[]','','','']);\n  assert.equal(auth.text,\"SELECT set_config('ua.phase',$1,true)\");assert.deepEqual(auth.values,['auth']);\n  const gateReturn=h.ledger.findIndex(e=>e.event==='gate.return');assert.equal(h.ledger[gateReturn+1].name,'ua_commit');\n",
    "  assert.deepEqual(h.ledger.filter(e=>['query.entry','prepare.entry','work.entry','gate.entry'].includes(e.event)).map(e=>e.name??e.event),\n    ['ua_begin','prepare.entry','trusted_authorization_anchor','ua_people_context','ua_people_lock','ua_clock','work.entry','ua_test_flush','gate.entry','ua_commit']);\n  const gateReturn=h.ledger.findIndex(e=>e.event==='gate.return');assert.equal(h.ledger[gateReturn+1].name,'ua_commit');\n"
  ],
  [
    "});\nfor(const name of ['ua_context_reset','ua_context_phase','ua_people_context','ua_people_lock','ua_clock'])checked('B09-query-fault-'+name,'rollback',async()=>{\n  const error=Error(name),h=harness({queryFailure:name,error,model:false});await assert.rejects(h.run(),e=>e===error);rolledBack(h);assert.equal(h.gateCalls,0);\n  if(name==='ua_context_reset'||name==='ua_context_phase'){\n    assert.equal(h.prepareCalls,0);assert.equal(h.workCalls,0);assert.equal(entries(h,'ua_people_context'),0);assert.equal(entries(h,'ua_people_lock'),0);\n    assert.equal(entries(h,'ua_context_reset'),1);assert.equal(entries(h,'ua_context_phase'),name==='ua_context_phase'?1:0);assert.equal(h.writes.length,0);\n  }\n});\n",
    "});\nfor(const name of ['ua_people_context','ua_people_lock','ua_clock'])checked('B09-query-fault-'+name,'rollback',async()=>{\n  const error=Error(name),h=harness({queryFailure:name,error,model:false});await assert.rejects(h.run(),e=>e===error);rolledBack(h);assert.equal(h.gateCalls,0);\n});\n"
  ],
  [
    "  assert.equal(value,'legacy');assert.equal(h.prepareCalls,0);assert.equal(h.gateCalls,0);assert.equal(h.observerCalls,0);\n  assert.deepEqual(h.ledger.filter(e=>e.event==='query.entry').map(e=>e.name),['ua_begin','ua_context_reset','ua_context_phase','ua_people_context','ua_people_lock','ua_clock','legacy_work','ua_commit']);\n});\n",
    "  assert.equal(value,'legacy');assert.equal(h.prepareCalls,0);assert.equal(h.gateCalls,0);assert.equal(h.observerCalls,0);\n  assert.deepEqual(h.ledger.filter(e=>e.event==='query.entry').map(e=>e.name),['ua_begin','ua_people_context','ua_people_lock','ua_clock','legacy_work','ua_commit']);\n});\n"
  ],
  [
    "  },async tx=>{own(tx,P);assert.throws(()=>own(tx,Q),isFault('NOT_FOUND',404));return 'identity';}),'identity');\n  assert.deepEqual(h.ledger.filter(e=>e.event==='query.entry').map(e=>e.name),['ua_begin','ua_context_reset','ua_context_phase','ua_telegram_identity_lock','ua_telegram_identity_context','ua_clock','ua_people_context','ua_people_lock','ua_clock','ua_commit']);\n  assert.equal(h.gateCalls,0);assert.equal(h.observerCalls,0);\n",
    "  },async tx=>{own(tx,P);assert.throws(()=>own(tx,Q),isFault('NOT_FOUND',404));return 'identity';}),'identity');\n  assert.deepEqual(h.ledger.filter(e=>e.event==='query.entry').map(e=>e.name),['ua_begin','ua_telegram_identity_lock','ua_telegram_identity_context','ua_clock','ua_people_context','ua_people_lock','ua_clock','ua_commit']);\n  assert.equal(h.gateCalls,0);assert.equal(h.observerCalls,0);\n"
  ],
  [
    "  assert.deepEqual(workIds,[P]);assert.equal(h.workCalls,1);assert.equal(entries(h,'ua_commit'),1);assert.equal(entries(h,'ua_rollback'),0);\n  assert.deepEqual(h.ledger.find(e=>e.name==='ua_people_context').values,[P,JSON.stringify([P])]);\n  assert.deepEqual(h.ledger.find(e=>e.name==='ua_people_lock').values,[[P]]);\n",
    "  assert.deepEqual(workIds,[P]);assert.equal(h.workCalls,1);assert.equal(entries(h,'ua_commit'),1);assert.equal(entries(h,'ua_rollback'),0);\n  assert.deepEqual(h.ledger.find(e=>e.name==='ua_people_context').values,[JSON.stringify([P])]);\n  assert.deepEqual(h.ledger.find(e=>e.name==='ua_people_lock').values,[[P]]);\n"
  ]
];
function staleProtectedContent(root) {
  let text = readFileSync(join(root, protectedContentPath), 'utf8');
  assert.equal(Buffer.byteLength(text), 34385, 'CONTENT_FIXTURE_PREPARATION_MISMATCH');
  assert.equal(sha(Buffer.from(text)), "1d7205d9f0ce90e7f75030a7fa8049b314e3c951cec970f27dafcaffb60ac4a8", 'CONTENT_FIXTURE_PREPARATION_MISMATCH');
  for (const [from, to] of reverseContentEdits) {
    assert.equal(text.split(from).length, 2, 'CONTENT_FIXTURE_PREPARATION_MISMATCH');
    text = text.replace(from, to);
  }
  const raw = Buffer.from(text);
  assert.equal(raw.length, 33274, 'CONTENT_FIXTURE_PREPARATION_MISMATCH');
  assert.equal(sha(raw), "49db7421e71cd71966bbf1bd24e952539b8f5062f0621fd349db38f22eca6beb", 'CONTENT_FIXTURE_PREPARATION_MISMATCH');
  if (process.env.UA_MINI_PIN_GUARD_TRACE_PATH) appendFileSync(process.env.UA_MINI_PIN_GUARD_TRACE_PATH,
    JSON.stringify({control:'content_fixture_preparation',source_bytes:34385,result_bytes:raw.length,result_sha256:sha(raw),status:'PASS'})+'\n');
  return raw;
}
test('format3 content-base manifest cannot replace format4 authority', () => check(root => {
  writeFileSync(join(root,current),previousContentBaseRaw);
}, 'RUNTIME_MANIFEST_MISMATCH'));
for (const padded of [false,true]) test('actual stale protected content is rejected; padded='+padded, () => check(root => {
  const raw=staleProtectedContent(root);
  writeFileSync(join(root,protectedContentPath),padded?Buffer.concat([raw,Buffer.alloc(1111,32)]):raw);
}, (padded?'BACKEND_TARGET_HASH_MISMATCH: ':'BACKEND_TARGET_SIZE_MISMATCH: ')+protectedContentPath));
const contentCases=[
 ['missing',v=>{v.content_overlays=[];},'COUNT'],
 ['extra',v=>{v.content_overlays.push({...v.content_overlays[0],path:'extra.mjs'});},'COUNT'],
 ['duplicate',v=>{v.content_overlays.push(structuredClone(v.content_overlays[0]));},'COUNT'],
 ['wrong path',v=>{v.content_overlays[0].path='runtime/local-cors.mjs';},'PATH'],
 ['wrong base',v=>{v.content_overlays[0].base_commit='0'.repeat(40);},'BASE'],
 ['wrong patch',v=>{v.content_overlays[0].patch_sha256='0'.repeat(64);},'PATCH'],
 ['extra entry field',v=>{v.content_overlays[0].fallback=true;},'SHAPE'],
 ['null entry',v=>{v.content_overlays[0]=null;},'SHAPE'],
 ['wrong target binding',v=>{v.files.find(f=>f.path===protectedContentPath).sha256='0'.repeat(64);},'TARGET'],
];
for(const part of ['preimage','result'])for(const key of ['mode','bytes','sha256'])
 contentCases.push([part+' '+key,v=>{const x=v.content_overlays[0][part];x[key]=key==='mode'?'100755':key==='bytes'?x.bytes-1:'0'.repeat(64);},key==='mode'?'MODE':part.toUpperCase()]);
for(const [label,mutate,code] of contentCases)test('content overlay metadata rejects '+label,()=>check(root=>mutateCurrentManifest(root,mutate),'CONTENT_OVERLAY_'+code+'_MISMATCH',{rebindDigest:true}));

const listenerContentPath = "tests/clerk-auth/review-listener.test.mjs";
const reverseListenerEdit = [
  "  const base = JSON.parse(readFileSync(new URL(\"../../contracts/review-only.openapi.json\", import.meta.url)));\n  const canonicalRaw = readFileSync(new URL(\"../../contracts/telegram-return.openapi.json\", import.meta.url));\n  const canonical = JSON.parse(canonicalRaw);\n  assert.equal(createHash(\"sha256\").update(canonicalRaw).digest(\"hex\"), STUDENT_CONTRACT_SHA256);\n  assert.equal(canonical.info.version, STUDENT_CONTRACT_VERSION);\n  assert.equal(canonical['x-status'], STUDENT_CONTRACT_REVIEW_STATUS);\n  assert.equal(canonical['x-telegram-return-review'].base_file, \"contracts/clerk-review.openapi.json\");\n  assert.equal(createHash(\"sha256\").update(raw).digest(\"hex\"), canonical['x-telegram-return-review'].base_sha256);\n  assert.equal(review.info.version, \"0.3.0-clerk-exchange-review.1\");\n  assert.equal(review['x-status'], \"PROVISIONAL / NOT ACCEPTED\");\n",
  "  const base = JSON.parse(readFileSync(new URL(\"../../contracts/review-only.openapi.json\", import.meta.url)));\n  assert.equal(createHash(\"sha256\").update(raw).digest(\"hex\"), STUDENT_CONTRACT_SHA256);\n  assert.equal(review.info.version, STUDENT_CONTRACT_VERSION);\n  assert.equal(review['x-status'], STUDENT_CONTRACT_REVIEW_STATUS);\n  assert.equal(review['x-status'], \"PROVISIONAL / NOT ACCEPTED\");\n"
];
function staleListenerContent(root) {
  const text = readFileSync(join(root, historicListener), 'utf8');
  assert.equal(Buffer.byteLength(text), 11661, 'LISTENER_FIXTURE_PREPARATION_MISMATCH');
  assert.equal(sha(Buffer.from(text)), "095432668b0a0cac2b6e31df574e9da0ddb490a79f9ebbc3dc1bbff8e2a44c78", 'LISTENER_FIXTURE_PREPARATION_MISMATCH');
  const [from,to]=reverseListenerEdit;
  assert.equal(text.split(from).length, 2, 'LISTENER_FIXTURE_PREPARATION_MISMATCH');
  const raw=Buffer.from(text.replace(from,to));
  assert.equal(raw.length,11200,'LISTENER_FIXTURE_PREPARATION_MISMATCH');
  assert.equal(sha(raw),"f78c5b7f2994369043757366cb3a0218174ed7fa52f632dc0c89e7e8a53a6cdb",'LISTENER_FIXTURE_PREPARATION_MISMATCH');
  if(process.env.UA_MINI_PIN_GUARD_TRACE_PATH)appendFileSync(process.env.UA_MINI_PIN_GUARD_TRACE_PATH,
    JSON.stringify({control:'listener_fixture_preparation',source_bytes:11661,result_bytes:raw.length,result_sha256:sha(raw),status:'PASS'})+'\n');
  return raw;
}
for(const padded of [false,true])test('actual stale listener content rejected; padded='+padded,()=>check(root=>{
 const raw=staleListenerContent(root);
 writeFileSync(join(root,listenerContentPath),padded?Buffer.concat([raw,Buffer.alloc(lstatSync(join(root,listenerContentPath)).size - raw.length,32)]):raw);
},(padded?'BACKEND_TARGET_HASH_MISMATCH: ':'BACKEND_TARGET_SIZE_MISMATCH: ')+listenerContentPath));
const listenerCases=[
 ['missing second',v=>{v.content_overlays.pop();},'COUNT'],
 ['missing first',v=>{v.content_overlays.shift();},'COUNT'],
 ['duplicate within fixed count',v=>{v.content_overlays[1]=structuredClone(v.content_overlays[0]);},'PATH'],
 ['reordered',v=>{v.content_overlays.reverse();},'PATH'],
 ['wrong path',v=>{v.content_overlays[1].path='runtime/local-cors.mjs';},'PATH'],
 ['wrong base',v=>{v.content_overlays[1].base_commit='0'.repeat(40);},'BASE'],
 ['wrong patch',v=>{v.content_overlays[1].patch_sha256='0'.repeat(64);},'PATCH'],
 ['extra field',v=>{v.content_overlays[1].fallback=true;},'SHAPE'],
 ['null entry',v=>{v.content_overlays[1]=null;},'SHAPE'],
 ['wrong target',v=>{v.files.find(f=>f.path===listenerContentPath).sha256='0'.repeat(64);},'TARGET'],
];
for(const part of ['preimage','result'])for(const key of ['mode','bytes','sha256'])
 listenerCases.push([part+' '+key,v=>{const x=v.content_overlays[1][part];x[key]=key==='mode'?'100755':key==='bytes'?x.bytes-1:'0'.repeat(64);},key==='mode'?'MODE':part.toUpperCase()]);
for(const [label,mutate,code] of listenerCases)test('listener content metadata rejects '+label,()=>check(root=>mutateCurrentManifest(root,mutate),'CONTENT_OVERLAY_'+code+'_MISMATCH',{rebindDigest:true}));

test('Clerk runtime overlay distinguishes frozen directory history from actual main preimage', () => {
  const directory = currentRuntimeManifest.files.find(file => file.path === 'runtime/cloudflare-telegram-directory.mjs');
  assert.equal(directory.historical_preimage.bytes, 4719);
  assert.equal(directory.historical_preimage.sha256, '10cf4faa60c2a2105f1076a56ff5dbcb76d5e08251b08375b298f46c949b416e');
  assert.deepEqual(directory.preimage, { path: directory.path, bytes: 5689,
    sha256: '4541bf6ab3b185defd8042c4cac620b52ae83172f8f64710fac7bc08ddd6df5e' });
  assert.equal(directory.result.bytes, 5561);
  const helper = currentRuntimeManifest.files.find(file => file.path === 'runtime/hyperdrive-connection-string.mjs');
  assert.equal(helper.preimage, null);
  assert.equal(helper.historical_preimage, null);
  assert.equal(helper.result.bytes, 850);
});
test('current runtime overlay is required in the scratch harness', () => check(root => {
  rmSync(join(root, currentRuntime));
}, 'ENOENT'));
test('current runtime overlay tampering fails closed', () => check(root => {
  appendFileSync(join(root, currentRuntime), '\n');
}, 'CURRENT_RUNTIME_OVERLAY_MISMATCH'));
for (const file of currentRuntimeManifest.files) test('current runtime exact hash remains required: ' + file.path, () => check(root => {
  const path = join(root, file.path), bytes = readFileSync(path); bytes[0] ^= 1; writeFileSync(path, bytes);
}, 'BACKEND_TARGET_HASH_MISMATCH: ' + file.path));
const requiredHelper = 'runtime/hyperdrive-connection-string.mjs';
test('required Hyperdrive helper cannot be omitted', () => check(root => {
  rmSync(join(root, requiredHelper));
}, 'ENOENT'));
test('required Hyperdrive helper size is pinned', () => check(root => {
  appendFileSync(join(root, requiredHelper), '\n');
}, 'BACKEND_TARGET_SIZE_MISMATCH: ' + requiredHelper));
test('required Hyperdrive helper Git executable bit is rejected', () => check(root => {
  chmodSync(join(root, requiredHelper), 0o755);
}, 'CURRENT_RUNTIME_MODE_MISMATCH: ' + requiredHelper));
test('required Hyperdrive helper cannot escape the scratch root through a symlink', () => check(root => {
  rmSync(join(root, requiredHelper)); symlinkSync(join(source, requiredHelper), join(root, requiredHelper));
}, 'BACKEND_TARGET_PATH_ESCAPE: ' + requiredHelper));

test('account deletion overlay tampering is rejected',()=>check(root=>{
 const path=join(root,deletionOverlay);appendFileSync(path,' ');
},'ACCOUNT_DELETION_OVERLAY_MISMATCH'));
for(const file of deletionManifest.files){
 test('account deletion candidate source pinned: '+file.path,()=>check(root=>{appendFileSync(join(root,file.path),' ');},'BACKEND_TARGET_SIZE_MISMATCH: '+file.path));
}
test('public recovery host entry bytes are pinned',()=>check(root=>{
 appendFileSync(join(root,'apps/mini-app/src/main.tsx'),' ');
},'BACKEND_TARGET_SIZE_MISMATCH: apps/mini-app/src/main.tsx'));

test('A-F transition bytes are enforced',()=>check(root=>appendFileSync(join(root,matchingAfOverlay),' '),'MATCHING_AF_OVERLAY_MISMATCH'));
