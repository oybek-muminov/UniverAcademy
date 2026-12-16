import {createStagingStudentPort,readStagingInvite} from './staging-student-port.ts';
import {createDeletionHttpPort} from './account-deletion-candidate/http-port.ts';
import {createPublicRecoveryStatus} from './account-deletion-candidate/recovery-status-port.ts';
import type {DeletionPort} from './account-deletion-candidate/controller.ts';
import { createProductionTelegramAtomicClient, TELEGRAM_ATOMIC_CONTRACT_SHA256, createProductionTelegramRecoveryClient, TELEGRAM_RECOVERY_CONTRACT_SHA256 } from './owner-client/telegram-atomic-client.ts';
import { createLocalStudentClient, createProductionStudentClient, STUDENT_CONTRACT_SHA256, StudentApiError, StudentClientProtocolError } from './owner-client/student-client.ts';
import type { StudentSchema, StudentClient } from './owner-client/student-client.ts';
import { createStudentTransport, StudentFailure } from './transport.ts';
import type { FailureKind } from './transport.ts';
import { createWireMap } from './wire-map.ts';
import { staffPriority } from './staff-cabinets.ts';
import type { Exam, StudentPort } from './flow.ts';
import type { EntryGroupDashboard } from './staging-student-port.ts';

// Shared UI adapter. Backend owns all operations, DTOs and constructor guards.
// No server implementation, fixture identity or signing key is imported here.
type Client = StudentClient;
// Canonical operation signatures and DTOs remain Backend-owned.
// Keep the runtime capability boundary fail-closed for stale JavaScript copies.
function returnClient(client: Client): Client {
  if (typeof client.linkTelegramIdentity !== 'function' || typeof client.resumeTelegramSession !== 'function'
      || typeof client.verifyTelegramIdentity !== 'function')
    throw new StudentFailure('protocol', 'TELEGRAM_RETURN_CLIENT_REQUIRED');
  return client;
}
type View = { title: string; groupLabel: string; startAllowed: boolean };
export type OwnerPortOptions = {
  mode: 'local_fixture' | 'production'; contractSha256: string; baseUrl: string;
  loginMethod?: 'telegram' | 'clerk' | 'telegram_resume' | 'telegram_atomic' | 'telegram_recover'; loginSignal?: AbortSignal; atomicInitData?: string;
  fetcher(request: Request): Promise<Response>; view(assignmentId: string, metadata?: StudentSchema['Meta']): View; assetUrl(value: string): string;
  now?: () => number; stagingPilotEnabled?: boolean;
  logoutReceiptPolicy?: { retentionMs: number; monotonicNow?: () => number };
};
export function createOwnerPort(options: OwnerPortOptions) {
  if (!['local_fixture', 'production'].includes(options.mode) || options.contractSha256 !== STUDENT_CONTRACT_SHA256) throw new Error('CONTRACT_HASH_MISMATCH');
  if (options.loginMethod !== undefined && !['telegram', 'clerk', 'telegram_resume', 'telegram_atomic', 'telegram_recover'].includes(options.loginMethod)) throw new Error('LOGIN_METHOD_INVALID');
  // Native browser fetch must not receive the options object as its receiver.
  const fetcher = options.fetcher;
  const mapper = createWireMap({ assetUrl: options.assetUrl });
  async function call<T>(action: (client: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    let retryAfterMs: number | null = null;
    // Per-operation context preserves Retry-After/abort without shared mutable
    // response state. Session refresh single-flight remains in StudentTransport.
    const requestTransport = async (request: Request) => {
        const reply = await fetcher(new Request(request, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error' }));
        const retry = reply.headers.get('Retry-After');
        if (reply.status === 429 && retry) {
          const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - (options.now?.() ?? Date.now());
          if (Number.isFinite(ms)) retryAfterMs = Math.max(0, ms);
        }
        if (signal && reply.ok && reply.status !== 200) throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED', null, true);
        return reply;
      };
    const client = options.mode === 'production'
      ? createProductionStudentClient({ mode: 'production', contractSha256: options.contractSha256, baseUrl: options.baseUrl, transport: requestTransport })
      : createLocalStudentClient({ mode: 'local_fixture', contractSha256: options.contractSha256, baseUrl: options.baseUrl, transport: requestTransport });
    try { return await action(client); }
    catch (error) {
      if (error instanceof StudentApiError) {
        const kind: FailureKind = error.status === 401 ? 'auth' : error.status === 403 ? 'forbidden'
          : error.status === 404 ? 'missing' : error.status === 409 ? 'conflict' : error.status === 422 ? 'validation'
          : error.status === 429 ? 'limited' : error.status >= 500 ? 'temporary' : 'protocol';
        throw new StudentFailure(kind, error.code, retryAfterMs, error.status >= 500);
      }
      if (error instanceof StudentClientProtocolError) throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED', null, true);
      throw error;
    }
  }
  async function atomicEntry(clerkJwt:string) {
    if(options.mode!=='production'||!options.atomicInitData)throw new StudentFailure('protocol','ATOMIC_CONFIG_REQUIRED');
    try {
      const config={mode:'production' as const,baseUrl:options.baseUrl,
        transport:(request:Request)=>fetcher(new Request(request,{signal:options.loginSignal?AbortSignal.any([request.signal,options.loginSignal]):request.signal,cache:'no-store',credentials:'omit',redirect:'error'}))};
      if(options.loginMethod==='telegram_recover')return await createProductionTelegramRecoveryClient({...config,contractSha256:TELEGRAM_RECOVERY_CONTRACT_SHA256})
        .enter(clerkJwt,{init_data:options.atomicInitData,confirmation:'recover-telegram-account-v1'});
      return await createProductionTelegramAtomicClient({...config,contractSha256:TELEGRAM_ATOMIC_CONTRACT_SHA256})
        .enter(clerkJwt,{init_data:options.atomicInitData,confirmation:'link-telegram-account-v1'});
    }catch(error){
      if(error instanceof StudentApiError)throw new StudentFailure(error.status===401?'auth':error.status===409?'conflict':'protocol',error.code,null,error.status>=500);
      throw error;
    }
  }
  function projectSession(value: StudentSchema['Session']) {
    if (value.token_type !== 'Bearer') throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED');
    return { access: value.access_token, refresh: value.refresh_token, expiresAt: Date.parse(value.expires_at), person: mapper.profile(value.profile).person };
  }
  const transport = createStudentTransport({
    // Only owner operations execute HTTP. The legacy route executor is disabled.
    origin: options.mode === 'production' ? options.baseUrl : 'https://local.invalid/api/v1', now: options.now,
    fetcher: async () => { throw new Error('Use Backend-owned client operations'); },
    logoutReceiptPolicy: options.logoutReceiptPolicy,
    loginFailurePolicy: options.loginMethod === 'telegram_resume' ? 'telegram_return' : undefined,
    sessions: {
      login: async raw => (options.loginMethod === 'telegram_atomic' || options.loginMethod === 'telegram_recover')
        ? projectSession((await atomicEntry(raw)).data)
        : projectSession((await call(client => options.loginMethod === 'clerk'
        ? client.exchangeClerkSession(raw) : options.loginMethod === 'telegram_resume'
          ? returnClient(client).resumeTelegramSession({ init_data: raw })
          : client.telegramLogin({ init_data: raw }), options.loginSignal)).data),
      rotate: async refresh => projectSession((await call(client => client.refresh({ refresh_token: refresh }))).data),
      logout: async (refresh, signal) => {
        const ack = (await call(client => client.logoutByRefresh({ refresh_token: refresh }), signal)).data;
        if (!ack || ack.ok !== true) throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED', null, true);
      },
    },
  });
  // Keep only this connection's last authorized membership hint. It can avoid
  // a pilot discovery request, and cannot authorize any group read or write.
  let ungroupedPerson:string|null = null, groupedPerson:string|null = null;
  // This response belongs only to the list load which needed the group fallback.
  // A delayed first render reads the server again, as do all explicit group refreshes.
  let entryDashboard: (EntryGroupDashboard & {exams:Exam[]; sessionVersion:number}) | undefined;
  function projectProfile(profile:StudentSchema['Profile']) {
    entryDashboard = undefined;
    ungroupedPerson = transport.person() === profile.person_id && profile.active_group_id === null ? profile.person_id : null;
    groupedPerson = transport.person() === profile.person_id && profile.active_group_id !== null ? profile.person_id : null;
    // Only the authenticated app profile selects a landing page. Ustoz authorizes independently.
    const staffCabinet = options.mode === 'production' && transport.person() === profile.person_id && profile.registration_complete
      ? staffPriority.find(role => profile.roles.includes(role)) : undefined;
    return {...mapper.profile(profile), activeGroupId: profile.active_group_id, ...(staffCabinet ? {staffCabinet} : {})};
  }
  const context = (assignmentId: string, metadata?: StudentSchema['Meta']) => ({ assignmentId, ...options.view(assignmentId, metadata) });
  const stagingPilot = options.mode === 'production' && options.stagingPilotEnabled ?
    (person:string) => createStagingStudentPort({baseUrl:options.baseUrl, person, current:transport.person, access:transport.withAccess, fetcher,mixedV2:true}) : undefined;
  const port: StudentPort = {
    ...(stagingPilot ? {stagingPilot} : {}),
    profile: () => transport.withAccess(async access => (await call(client => client.me(access))).data).then(projectProfile),
    // Read-only: never retries, rotates or revokes anything; a stale/expired session simply fails closed.
    verifyTelegram: (raw: string) => transport.withAccess(async access =>
      (await call(client => returnClient(client).verifyTelegramIdentity(access, { init_data: raw }))).data.match),
    register: (firstName, lastName) => transport.withAccess(async access =>
      (await call(client => client.updateProfile(access, { first_name: firstName, last_name: lastName }))).data, true).then(projectProfile),
    takeEntryDashboard(exams, person) {
      const entry = entryDashboard;
      if (!entry || entry.exams !== exams) return;
      entryDashboard = undefined;
      if (entry.sessionVersion === transport.sessionVersion() && transport.person() === person &&
          entry.dashboard.person_id === person && performance.now() - entry.receivedAt < 5000)
        return {dashboard:entry.dashboard, receivedAt:entry.receivedAt};
    },
    async exams() {
      entryDashboard = undefined;
      const person = transport.person();
      const sessionVersion = transport.sessionVersion();
      // A grouped student's panel needs the dashboard as well: read it alongside the list, not after it.
      const early = stagingPilot && person && groupedPerson === person
        ? stagingPilot(person).dashboard().then(dashboard => ({dashboard, receivedAt:performance.now()})) : undefined;
      early?.catch(() => {}); // On failure the panel reads the dashboard itself.
      try {
        const exams = await transport.withAccess(async access => (await call(client => client.exams(access))).data
          .map(meta => mapper.exam(meta, context(meta.assignment_id, meta))));
        const ready = await early?.catch(() => undefined);
        if (ready) entryDashboard = {exams, ...ready, sessionVersion};
        return exams;
      } catch (error) {
        // Registration-only deployments can lack GET /exams. A signed-in pilot
        // participant or invitee can still reach the separate group panel.
        if (!stagingPilot || !person || !(error instanceof StudentFailure) || error.kind !== 'missing' || error.code !== 'NOT_FOUND') throw error;
        if (ungroupedPerson === person && !readStagingInvite()) throw error;
        const {dashboard, receivedAt} = await (early ?? stagingPilot(person).dashboard().then(dashboard => ({dashboard, receivedAt:performance.now()})));
        if (dashboard.group?.status === 'active' || readStagingInvite()) {
          const exams:Exam[] = [];
          entryDashboard = {exams, dashboard, sessionVersion, receivedAt};
          return exams;
        }
        throw error;
      }
    },
    current: assignmentId => transport.withAccess(async access => {
      const meta = (await call(client => client.exam(access, assignmentId))).data;
      const attemptId = meta.series.current_attempt_id;
      return attemptId === null ? null : mapper.attempt((await call(client => client.resumeAttempt(access, attemptId))).data,
        { ...context(assignmentId, meta), attemptId });
    }),
    start: (assignmentId, key) => transport.withAccess(async access => {
      const attempt = (await call(client => client.startAttempt(access, assignmentId, { confirmed: true }, key))).data;
      return mapper.attempt(attempt, { ...context(assignmentId), attemptId: attempt.id });
    }, true),
    // One request each. The server already requires the attempt to be this person's current attempt and
    // generation (409 ATTEMPT_SUPERSEDED otherwise), so a client-side read first only added a round trip.
    save: intent => transport.withAccess(async access =>
      mapper.answer((await call(client => client.saveAnswer(access, intent.attemptId, intent.questionId,
        { selected_option_id: intent.optionId, expected_revision: intent.expectedRevision }))).data, intent.questionId), true),
    submit: (attemptId, _generation, key) => transport.withAccess(async access => {
      const result = mapper.result((await call(client => client.submitAttempt(access, attemptId, key))).data, attemptId);
      if (result === null) throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED');
    }, true),
    result: (assignmentId, attemptId) => transport.withAccess(async access => {
      const current = (await call(client => client.resumeAttempt(access, attemptId))).data;
      if (current.assignment_id !== assignmentId) throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED');
      return mapper.result((await call(client => client.result(access, attemptId))).data, attemptId);
    }),
    history: assignmentId => transport.withAccess(async access =>
      mapper.history((await call(client => client.history(access, assignmentId))).data, context(assignmentId))),
  };
  return { port, auth: { login: transport.login, logout: transport.logout, person: transport.person,
    requireTelegramReturn: () => call(async client => { returnClient(client); }, options.loginSignal),
    async linkTelegramIdentity(clerkJwt: string, raw: string, person: string) {
      if (!person || transport.person() !== person) throw new StudentFailure('auth', 'ACCESS_SUPERSEDED');
      const result = await call(client => returnClient(client).linkTelegramIdentity(clerkJwt, { init_data: raw }), options.loginSignal);
      if (transport.person() !== person) throw new StudentFailure('auth', 'ACCESS_SUPERSEDED', null, true);
      if (!result?.data || result.data.ok !== true || Object.keys(result.data).length !== 1)
        throw new StudentFailure('protocol', 'RESPONSE_INVARIANT_FAILED', null, true);
    },
    createDeletionPort(expectedPerson:string):DeletionPort {
      const check=()=>{if(!expectedPerson||transport.person()!==expectedPerson)throw new StudentFailure('auth','ACCESS_SUPERSEDED',null,true)};
      check();
      const apiOrigin=new URL(options.baseUrl).origin;
      const http:typeof fetch=(input,init)=>fetcher(new Request(input,init));
      return{
        async submit(request){
          check();
          const outcome=await transport.withAccess(async access=>{
            check();
            try{return{ok:true as const,value:await createDeletionHttpPort({apiOrigin,appBearer:access,fetch:http}).submit(request)}}
            catch(error){return{ok:false as const,error}}
          },true);
          check();
          if(!outcome.ok)throw outcome.error;
          return outcome.value;
        },
        status:createPublicRecoveryStatus({apiOrigin,fetch:http}),
      };
    },
    clearMatching(expectedPerson:string){if(transport.person()===expectedPerson)transport.clear()},
    clear: transport.clear,
    logoutReceipt: transport.logoutReceipt, retryLogoutReceipt: transport.retryLogoutReceipt, cancelLogoutReceipt: transport.cancelLogoutReceipt } };
}
