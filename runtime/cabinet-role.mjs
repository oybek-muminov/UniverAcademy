// The Owner surface: bounded reads and two appointment commands, on its own site.
export const ownerGroupReadPath='/api/v1/owner/pilot/groups';
export function cabinetRole(path,method) {
  if((path==='/api/v1/owner/pilot/dashboard'||path===ownerGroupReadPath) && (method==='GET'||method==='OPTIONS')) return 'owner';
  if(/^\/api\/v1\/owner\/pilot\/commands\/(findStudent|assignTeacher)$/.test(path) && (method==='POST'||method==='OPTIONS')) return 'owner';
  return /^\/api\/v1\/(teacher|admin|student)\/pilot\//.exec(path)?.[1];
}
