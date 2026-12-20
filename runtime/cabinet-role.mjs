// The Owner surface: bounded reads and two appointment commands, on its own site.
export const ownerGroupReadPath='/api/v1/owner/pilot/groups';
// The whole-cabinet read for the Owner page (read-only).
export const ownerSnapshotPath='/api/v1/owner/pilot/snapshot';
// One test's questions with the answer key, and its images, for the Owner only (read-only).
export const ownerQuestionsPath='/api/v1/owner/pilot/questions';
// One person's current Telegram username, asked from Telegram (read-only).
export const ownerTelegramPath='/api/v1/owner/pilot/telegram';
const ownerMedia=/^\/api\/v1\/owner\/pilot\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function cabinetRole(path,method) {
  if((path==='/api/v1/owner/pilot/dashboard'||path===ownerGroupReadPath||path===ownerSnapshotPath||path===ownerQuestionsPath||path===ownerTelegramPath||ownerMedia.test(path)) && (method==='GET'||method==='OPTIONS')) return 'owner';
  if(/^\/api\/v1\/owner\/pilot\/commands\/(findStudent|assignTeacher|addSubject|assignTest|addMember|removeMember|moveMember|deleteGroup|deleteTest|approveGroup|setStudentAccess|releaseTeacher|removeTeacher|changeTeacherSubject|setGroupSupervisor|clearGroupSupervisor|attachGroupTeacher|detachGroupTeacher|createGroup|setPlatformSetting|checkRequiredChannel|addRequiredChannel|removeRequiredChannel|setGroupJoinOpen|listFeedback|reviewFeedback)$/.test(path) && (method==='POST'||method==='OPTIONS')) return 'owner';
  return /^\/api\/v1\/(teacher|admin|student)\/pilot\//.exec(path)?.[1];
}

export const isFeedbackRoute = path => /^\/api\/v1\/(?:student|teacher|owner|admin)\/pilot\/commands\/(?:submitFeedback|listFeedback|reviewFeedback)$/.test(path);
