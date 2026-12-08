import { FAULT_STAGES } from '../supabase/functions/univeracademy-api/fault.ts';

const stages = new Set(FAULT_STAGES);
export const cabinetStages = FAULT_STAGES;

export function normalizeCabinetStage(stage) {
  return typeof stage === 'string' && stages.has(stage) ? stage : 'server_config';
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const requestId = /^[A-Za-z0-9_.:-]{1,128}$/;
const ray = /^[0-9a-f-]{1,64}$/i;
const action = /^[A-Za-z]{1,32}$/;
const code = /^[A-Z_]{1,64}$/;
const safe = (value, pattern, max) => typeof value === 'string' && value.length <= max && pattern.test(value);

// Only opaque identifiers survive this boundary. No SQL, payload, prompt,
// option, image byte, URL, token, secret or arbitrary error property is copied.
export function cabinetFaultContext(error, input) {
  const source = error && typeof error === 'object' && !Array.isArray(error) && error.context
    && typeof error.context === 'object' && !Array.isArray(error.context) ? error.context : {};
  const payload = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const testId = source.testId ?? payload.testId;
  const revision = source.revision ?? payload.revision ?? payload.expectedRevision;
  const outcome = source.outcome ?? (error && typeof error === 'object' ? error.outcome : undefined);
  return {
    ...(safe(testId, uuid, 36) ? { test_id: String(testId).toLowerCase() } : {}),
    ...(Number.isSafeInteger(revision) && revision >= 0 ? { revision } : {}),
    ...(outcome === 'not_committed' || outcome === 'commit_unknown' ? { outcome } : {}),
  };
}

export function logCabinetFault(entry, sink = console) {
  const record = {
    event: 'UA_CABINET_FAULT',
    request_id: safe(entry?.requestId, requestId, 128) ? entry.requestId : undefined,
    cf_ray: safe(entry?.cfRay, ray, 64) ? entry.cfRay : undefined,
    route: typeof entry?.route === 'string' && entry.route.startsWith('/') && entry.route.length <= 200 ? entry.route : undefined,
    action: safe(entry?.action, action, 32) ? entry.action : undefined,
    stage: normalizeCabinetStage(entry?.stage),
    code: safe(entry?.code, code, 64) ? entry.code : 'SERVICE_UNAVAILABLE',
    status: entry?.status === 503 ? 503 : undefined,
    duration_ms: Number.isSafeInteger(entry?.durationMs) && entry.durationMs >= 0 && entry.durationMs <= 30000
      ? entry.durationMs : undefined,
    ...cabinetFaultContext({ context: entry?.context }, entry?.input),
  };
  try {
    const usable = sink && typeof sink.warn === 'function' ? sink : console;
    usable.warn.call(usable, JSON.stringify(record));
  } catch { /* A broken log sink must not change the failure path. */ }
  return record;
}
