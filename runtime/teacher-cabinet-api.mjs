import { cabinetRole,ownerGroupReadPath,isFeedbackRoute } from './cabinet-role.mjs';
import { availableStudentsGroup,cabinetQueryAllowed,ownerGroupsQuery,ownerQuestionsTest,ownerTelegramPerson,studentOpenGroupsQuery,studentOpenGroupsPath } from './teacher-student-directory.mjs';
import { randomUUID } from 'node:crypto';
import { createClerkVerifier, requireLiveClerk } from '../supabase/functions/univeracademy-api/clerk-auth.ts';
import { guardBoundFamily } from '../supabase/functions/univeracademy-api/clerk-http.ts';
import { ApiFault,fail } from '../supabase/functions/univeracademy-api/fault.ts';
import { bearer,prepareStudentProof } from '../supabase/functions/univeracademy-api/student-state.ts';
import { ClerkAuthRows } from '../supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts';
import { combined } from '../supabase/functions/univeracademy-api/storage/clerk-domain.ts';
import { PostgresTransactions } from '../supabase/functions/univeracademy-api/storage/postgres-transaction.ts';
import { locateStudentAccessOnClient } from '../supabase/functions/univeracademy-api/storage/student-scope.ts';
import { setTrustedPhase } from '../supabase/functions/univeracademy-api/storage/trusted-server-context.ts';
import { transactionPoolPort } from '../supabase/functions/univeracademy-api/storage/transaction-pool-port.ts';
import { createClerkPersonTransactions } from '../supabase/functions/univeracademy-api/teacher-browser-pilot-postgres.ts';
import { imageLimits } from '../packages/test-content/image-policy.mjs';
import { CommittedAttemptError } from './teacher-staging-attempts.mjs';
import { runStagingPilot } from './teacher-staging-store.mjs';
import {openGroupsReady,projectOpenGroups} from './open-groups.mjs';

const actions={
  teacher:new Set(['createGroup','addMember','removeMember','deleteGroup','deleteTest','requestAccountDeletion','updateName','addEmail','createInvite','sendInvite','importTest','readDraft','updateDraft','appendMatching','removeMatching','publishMatching','assignMatching','previewTest','publishTest','assignTest','setGroupJoinOpen','submitFeedback']),
  student:new Set(['acceptInvite','joinOpenGroup','startAttempt','resumeAttempt','saveAnswer','submitAttempt','reviewAttempt','attemptAnalysis','submitFeedback']),
  admin:new Set(['approveGroup']),
  owner:new Set(['findStudent','assignTeacher','addSubject','assignTest','addMember','removeMember','moveMember','deleteGroup','deleteTest','approveGroup','setStudentAccess','releaseTeacher','removeTeacher','changeTeacherSubject','setGroupSupervisor','clearGroupSupervisor','attachGroupTeacher','detachGroupTeacher','createGroup','setPlatformSetting','checkRequiredChannel','addRequiredChannel','removeRequiredChannel','setGroupJoinOpen','listFeedback','reviewFeedback']),
};
async function bodyBytes(request,max) {
  if (Number(request.headers.get('content-length'))>max) fail('FILE_TOO_LARGE',413);
  const reader=request.body?.getReader(); if (!reader) fail('VALIDATION_ERROR',422);
  const chunks=[]; let count=0;
  try {
    for (;;) {
      const {value,done}=await reader.read(); if(done) break;
      count+=value.length;
      if (count>max) {await reader.cancel();fail('FILE_TOO_LARGE',413);}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  return Buffer.concat(chunks,count);
}
async function inputJson(req,max=512*1024) {
  if (req.headers.get('content-type')?.split(';')[0].trim()!=='application/json') fail('JSON_REQUIRED',415);
  const bytes=await bodyBytes(req,max);
  try {
    const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (!input||typeof input!=='object'||Array.isArray(input)) throw Error();
    return input;
  } catch {fail('INVALID_JSON',400);}
}
const databaseTime='floor(extract(epoch FROM clock_timestamp())*1000)::text AS now';
function checkedTime(tx,row) {
  const at=Number(row?.now);
  if (!Number.isSafeInteger(at)||at<tx.now) fail('SERVICE_UNAVAILABLE',503,'db_connect');
  return at;
}
async function inDomainRole(tx,work,student) {
  const [{initial,began,now}]=(await tx.client.query({text:student?
    // Capture the original role before switching, regardless of target-list evaluation order.
    `WITH original AS MATERIALIZED (SELECT current_user::text AS initial)
     SELECT initial,ceil(extract(epoch FROM transaction_timestamp())*1000)::text AS began,
       ${databaseTime}, set_config('role','ua_cabinet_stage',true) FROM original`:
    'SELECT current_user::text AS initial',values:[]})).rows;
  if(student){
    tx.now=checkedTime(tx,{now});
    if(tx.now>=student.expiry)fail('SESSION_REVOKED',401);
  }
  const queuedMs=student?.queuedMs;
  // Keep the deadline in database time. BEGIN follows pool acquisition, so
  // subtract only elapsed server time up to acquisition, never a client clock.
  if(queuedMs!==undefined&&Number.isSafeInteger(queuedMs)&&queuedMs>=0&&Number.isSafeInteger(Number(began)))
    tx.receivedAt=Number(began)-queuedMs;
  if(!student)await tx.client.query({text:'SET LOCAL ROLE ua_cabinet_stage',values:[]});
  const value=await work();
  // A failure aborts the entire transaction; its transaction-local role is reset by ROLLBACK.
  const restored=await tx.client.query({text:"SELECT set_config('role',$1,true)"+(student?','+databaseTime:''),values:[initial]});
  if(student)student.checked=checkedTime(tx,restored.rows[0]);
  return value;
}
/** Worker and database clocks are separate integer clocks; live, the database often
 * runs a few milliseconds ahead of the Worker, which made every student pilot read
 * fail with 401 SESSION_REVOKED. The later of the two governs expiry, so a session
 * is never extended; a missing or invalid host clock still refuses. */
export function studentCommitAllowed({completed,host,database,expiry}) {
  if (completed!==true||!Number.isSafeInteger(host)||host<0||!Number.isSafeInteger(database)||!Number.isSafeInteger(expiry)) return false;
  return Math.max(host,database)<expiry;
}
async function studentTransaction(options,pool,request,operation,received) {
  const {digest,check}=await prepareStudentProof(bearer(request));
  let expiry=0,checked=0,completed=false;
  let queuedMs;
  const timedPool=received===undefined?pool:{async connect(){
    const client=await pool.connect();
    queuedMs=Math.floor(performance.now()-received);
    return client;
  }};
  return new PostgresTransactions(timedPool).runPrepared({
    prepare:async client=>[(await locateStudentAccessOnClient(client,digest)).personId],
    beforeCommit:()=>{
      request.signal.throwIfAborted();
      if (!studentCommitAllowed({completed,host:options.verifier.now(),database:checked,expiry})) fail('SESSION_REVOKED',401);
    },
  },async tx=>{
    const personId=tx.personIds[0];
    const {state,familyId,checkedAt}=await new ClerkAuthRows().loadSession({client:tx.client,personId,now:tx.now,existing:true},{kind:'access',digest},false,{singleStatement:true});
    const materialized=combined(state),family=state.families[familyId],entry=state.access[digest];
    if (!entry||!family) fail('SESSION_REVOKED',401);
    checked=checkedTime(tx,{now:checkedAt}); tx.now=checked;
    const identity=check(materialized.domain.student,checked);
    if (identity.personId!==personId || identity.familyId!==familyId) fail('SESSION_REVOKED',401);
    expiry=Math.min(family.expiresAt,entry.expiresAt);
    if (family.authProvider==='telegram') {
      if (options.allowLegacyTelegram!==true||state.familyBindings[familyId]) fail('FORBIDDEN',403);
    } else {
      if (family.authProvider!=='clerk') fail('SESSION_REVOKED',401);
      await guardBoundFamily({state:materialized,now:()=>tx.now,restrictProviderExpiry:value=>{expiry=Math.min(expiry,value);}},request,'',{
        verifier:options.verifier,liveness:(identity,now)=>options.liveness(identity,now,{signal:request.signal})});
    }
    await setTrustedPhase(tx.client,'domain');
    const student={queuedMs,expiry};
    const result=await inDomainRole(tx,()=>operation(tx,{personId,role:'student'}),student);
    checked=student.checked;
    check(materialized.domain.student,checked);
    if (checked>=expiry) fail('SESSION_REVOKED',401);
    completed=true;return result;
  });
}
function httpsOrigin(origin) {
  try { const u=new URL(origin);return u.origin===origin&&u.protocol==='https:'; }catch{return false;}
}
export function createCabinetApi(options, normalizeImage) {
  const configured=options.enabled===true;
  return {async fetch(req){
    const responseHeaders=new Headers({'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});
    if (typeof options.requestId==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.requestId))
      responseHeaders.set('x-ua-request-id',options.requestId);
    const reply=(status,body)=>Response.json(body,{status,headers:responseHeaders});
    // Declared outside the try so the fault logger can read the rejected request safely.
    let input={},key,action;
    try {
      if (!configured) fail('NOT_FOUND',404);
      const url=new URL(req.url);
      const feedbackRoute=isFeedbackRoute(url.pathname),feedbackEnabled=options.feedbackEnabled===true;
      if(feedbackRoute&&!feedbackEnabled)fail('NOT_FOUND',404);
      if(url.pathname===ownerGroupReadPath&&['GET','OPTIONS'].includes(req.method)&&options.ownerGroupReadEnabled!==true)
        fail('NOT_FOUND',404);
      if (!httpsOrigin(options.teacherOrigin)||!httpsOrigin(options.studentOrigin)||!options.pool||
          !options.verifier?.authorizedParties?.includes(options.teacherOrigin)||typeof options.liveness!=='function') fail('SERVICE_UNAVAILABLE',503,'server_config');
      const role=cabinetRole(url.pathname,req.method);
      if(!role) fail('NOT_FOUND',404);
      const tail=url.pathname.slice(('/api/v1/'+role+'/pilot/').length);
      const match=/^(dashboard|snapshot|questions|telegram|import-preview|media(?:\/([0-9a-f-]{36}))?|commands\/([A-Za-z]+))$/.exec(tail);
      const groupId=availableStudentsGroup(url.pathname);
      const publicGroupQuery=studentOpenGroupsQuery(url,req.method);
      const isOpenGroupRoute=url.pathname===studentOpenGroupsPath||['joinOpenGroup','setGroupJoinOpen'].includes(match?.[3]);
      const openGroupsEnabled=Object.getOwnPropertyDescriptor(options,'openGroupsEnabled')?.value===true;
      if(isOpenGroupRoute&&!openGroupsEnabled)fail('NOT_FOUND',404);
      const ownerGroups=ownerGroupsQuery(url,req.method);
      if((!match&&!groupId&&!ownerGroups&&!publicGroupQuery)||!cabinetQueryAllowed(url,req.method)||url.hash||url.username||url.password) fail('NOT_FOUND',404);
      const path=match?.[1],mediaId=match?.[2],command=match?.[3];
      const origin=req.headers.get('origin');
      // Owner and staff never share an origin: the Owner cabinet is reachable only from its own site.
      if (role==='owner'&&!httpsOrigin(options.ownerOrigin)) fail('NOT_FOUND',404);
      const publicOrigin=role==='student'?options.studentOrigin:role==='owner'?options.ownerOrigin:options.teacherOrigin;
      const staffParty=role==='owner'?options.ownerOrigin:options.teacherOrigin;
      if (role==='owner'&&!options.verifier.authorizedParties.includes(staffParty)) fail('SERVICE_UNAVAILABLE',503,'server_config');
      if (url.origin!==publicOrigin && !(role==='student'&&url.origin===options.apiOrigin)) fail('NOT_FOUND',404);
      if (origin!==null && origin!==publicOrigin) fail('FORBIDDEN',403);
      if (origin) {responseHeaders.set('access-control-allow-origin',origin);responseHeaders.set('vary','Origin');}
      if (req.method==='OPTIONS') {
        const methods=publicGroupQuery||ownerGroups||path==='questions'||path==='telegram'||(role==='owner'&&mediaId)?['GET']:['GET','POST'];
        if(!origin||!methods.includes(req.headers.get('access-control-request-method'))) fail('FORBIDDEN',403);
        responseHeaders.set('access-control-allow-methods',methods.join(', '));
        responseHeaders.set('access-control-allow-headers','authorization, content-type, idempotency-key, accept');
        return new Response(null,{status:204,headers:responseHeaders});
      }
      const authorization=req.headers.get('authorization');
      if (!authorization||authorization.length>8192||!/^Bearer [^\s]+$/i.test(authorization)) fail('AUTH_REQUIRED',401);
      if (req.method==='GET' && path==='dashboard') action='dashboard';
      else if (req.method==='GET' && path==='snapshot' && role==='owner') action='ownerSnapshot';
      else if (req.method==='GET' && path==='questions' && role==='owner') {action='ownerQuestions';input={testId:ownerQuestionsTest(url)};}
      else if (req.method==='GET' && path==='telegram' && role==='owner') {action='ownerTelegram';input={personId:ownerTelegramPerson(url)};}
      else if (req.method==='GET' && publicGroupQuery) {action='openGroups';input=publicGroupQuery;}
      else if (req.method==='GET' && ownerGroups) {action='ownerGroups';input=ownerGroups;}
      else if (req.method==='GET' && groupId) {action='availableStudents';input={groupId,after:url.searchParams.get('after')};}
      else if (req.method==='GET' && mediaId && role!=='admin') {action='readMedia';input={id:mediaId};}
      else if (req.method==='POST'&&command&&actions[role].has(command)) {
        action=command;key=req.headers.get('idempotency-key');
        if (typeof key!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(key)) fail('IDEMPOTENCY_KEY_REQUIRED',400);
        input=await inputJson(req,feedbackRoute?8192:undefined);
      } else if (req.method==='POST' && role==='teacher' && path==='import-preview') {
        action='previewText';input=await inputJson(req);
      } else if (req.method==='POST' && role==='teacher' && path==='media') {
        const type=req.headers.get('content-type')?.split(';')[0].trim();
        if (!Object.hasOwn(imageLimits,type)) fail('IMAGE_TYPE_REQUIRED',415);
        action='putMedia';input={raw:await bodyBytes(req,imageLimits[type]),type};
      } else fail('NOT_FOUND',404);
      // Only a fully received command qualifies. Session, roster and access
      // checks still run against current state, including the pre-commit check.
      const received=role==='student'&&(action==='submitAttempt'||action==='saveAnswer')?performance.now():undefined;
      let mixedDraftPort,mixedPublishPort,mixedAttemptPort,mixedAssignPort;
      const attemptReady=Object.getOwnPropertyDescriptor(options,'mixedAttemptEnabled')?.value===true&&
        typeof Object.getOwnPropertyDescriptor(options,'mixedAttemptPort')?.value==='function';
      const configuredAssignPort=Object.getOwnPropertyDescriptor(options,'mixedAssignPort')?.value;
      const assignmentReady=attemptReady&&Object.getOwnPropertyDescriptor(options,'mixedAssignEnabled')?.value===true&&
        typeof configuredAssignPort==='function';
      const mixedOwnerAssignPort=role==='owner'&&action==='assignTest'&&assignmentReady?
        Object.getOwnPropertyDescriptor(options,'mixedOwnerAssignPort')?.value:undefined;
      if(action==='assignMatching'){
        if(!assignmentReady)fail('NOT_FOUND',404);
        mixedAssignPort=configuredAssignPort;
      }
      if(role==='student'&&['startAttempt','resumeAttempt','saveAnswer','submitAttempt'].includes(action)&&Object.hasOwn(input,'format')){
        if(input.format!=='mixed-v1')fail('VALIDATION_ERROR',422);
        if(Object.getOwnPropertyDescriptor(options,'mixedAttemptEnabled')?.value!==true)fail('NOT_FOUND',404);
        mixedAttemptPort=Object.getOwnPropertyDescriptor(options,'mixedAttemptPort')?.value;
        if(typeof mixedAttemptPort!=='function')fail('NOT_FOUND',404);
      }
      if(action==='publishMatching'){
        if(Object.getOwnPropertyDescriptor(options,'mixedPublishEnabled')?.value!==true)fail('NOT_FOUND',404);
        mixedPublishPort=Object.getOwnPropertyDescriptor(options,'mixedPublishPort')?.value;
        if(typeof mixedPublishPort!=='function')fail('NOT_FOUND',404);
      }
      const appendScope=Object.getOwnPropertyDescriptor(options,'mixedAppendScope')?.value;
      const draftAuthoring=Object.getOwnPropertyDescriptor(options,'mixedDraftAuthoringEnabled')?.value===true;
      const unifiedAuthoring=Object.getOwnPropertyDescriptor(options,'unifiedEditorAuthoringEnabled')?.value===true;
      if(role==='teacher'&&(['appendMatching','removeMatching'].includes(action)||(['updateDraft','readDraft','importTest'].includes(action)&&Object.hasOwn(input,'format')))){
        if(input.format!=='mixed-v1')fail('VALIDATION_ERROR',422);
        if(appendScope&&(!['appendMatching','readDraft'].includes(action)||input.testId!==appendScope.testId))fail('NOT_FOUND',404);
        if(Object.getOwnPropertyDescriptor(options,'mixedDraftEnabled')?.value!==true)fail('NOT_FOUND',404);
        if(action==='importTest'&&Object.getOwnPropertyDescriptor(options,'mixedImportEnabled')?.value!==true)fail('NOT_FOUND',404);
        if(action==='removeMatching'&&!draftAuthoring)fail('NOT_FOUND',404);
        if(action==='appendMatching'&&Object.getOwnPropertyDescriptor(options,'mixedAppendEnabled')?.value!==true)fail('NOT_FOUND',404);
        mixedDraftPort=Object.getOwnPropertyDescriptor(options,'mixedDraftPort')?.value;
        if(typeof mixedDraftPort!=='function')fail('NOT_FOUND',404);
      }
      const matchingAccept=req.headers.get('accept');
      const unifiedStudent=matchingAccept==='application/json; ua-matching=v2';
      const matchingDashboard=role==='student'&&action==='dashboard'&&attemptReady&&
        (unifiedStudent||!unifiedAuthoring&&matchingAccept==='application/json; ua-matching=v1');
      const pool=transactionPoolPort(options.pool);
      const operation=async(tx,actor)=>{
        if(feedbackRoute){tx.feedbackEnabled=feedbackEnabled;return runStagingPilot(tx,actor,action,input,key);}
        if(appendScope&&mixedDraftPort&&actor.personId!==appendScope.teacherId)fail('NOT_FOUND',404);
        // Owner channel commands: the Telegram check.
        tx.checkChannel=Object.getOwnPropertyDescriptor(options,'checkChannel')?.value;
        if(action==='putMedia') input={id:randomUUID(),contentType:'image/png',bytes:await normalizeImage(input.raw,input.type)};
        tx.earlyCloseEnabled=Object.getOwnPropertyDescriptor(options,'earlyCloseEnabled')?.value===true;
        tx.queueEarlyClose=typeof closeWorker?.wake==='function';
        const needsOpenGroups=isOpenGroupRoute||action==='ownerSnapshot'||
          (action==='dashboard'&&(actor.role==='teacher'||actor.role==='student'));
        const groupFeatureReady=openGroupsEnabled && tx.earlyCloseEnabled && needsOpenGroups && await openGroupsReady(tx);
        if(isOpenGroupRoute&&!groupFeatureReady)fail('NOT_FOUND',404);
        tx.openGroupsReady=groupFeatureReady;
        let data=await runStagingPilot(tx,actor,action,input,key,mixedDraftPort,mixedPublishPort,mixedAttemptPort,matchingDashboard,mixedAssignPort,assignmentReady,unifiedAuthoring,unifiedStudent?'unified':'legacy',mixedOwnerAssignPort);
        if(groupFeatureReady&&(action==='dashboard'||action==='ownerSnapshot'))data=await projectOpenGroups(tx,actor.role,action,data);
        if(action==='dashboard'&&draftAuthoring&&actor.role==='teacher')return {...data,matchingDraftAuthoringEnabled:true,...(unifiedAuthoring?{unifiedEditorAuthoringEnabled:true}:{})};
        if(action==='dashboard'&&appendScope&&actor.role==='teacher'&&actor.personId===appendScope.teacherId&&
          data.tests?.some(row=>row.id===appendScope.testId&&row.status==='draft'))return {...data,matchingAppendTestId:appendScope.testId};
        if(action==='createInvite'||action==='sendInvite') return {...data,telegramUrl:'https://t.me/univeracademybot?start='+encodeURIComponent(data.token)};
        return data;
      };
      const closeWorker=role==='student'&&action==='submitAttempt'?
        Object.getOwnPropertyDescriptor(options,'closeWorker')?.value:undefined;
      let result,staffUserId;
      if (role==='student') result=await studentTransaction(options,pool,req,operation,received);
      else {
        const verifier=options.verifier;
        const proof=await createClerkVerifier({...verifier,authorizedParties:[staffParty]})(authorization.slice(7));
        staffUserId=proof.userId;
        result=await createClerkPersonTransactions({pool,verifier}).run(proof,req.signal,async scope=>{
          const {tx}=scope;
          const validUntil=await requireLiveClerk(proof,await scope.clock(),(identity,now)=>options.liveness(identity,now,{signal:req.signal}));
          scope.restrictLease(validUntil);
          tx.now=await scope.clock();if(tx.now>=validUntil) fail('CLERK_SESSION_REVOKED',401);
          return inDomainRole(tx,()=>operation(tx,{personId:tx.personIds[0],role}));
        });
      }
      if (result instanceof CommittedAttemptError) throw result.error;
      // The job is durable already. A missed wake is recovered by the idle poll.
      if(typeof closeWorker?.wake==='function')try{closeWorker.wake();}catch{}
      // Clerk is written only after the transaction proved a live, enabled teacher; the account is the token's own.
      if (action==='addEmail') {
        const add=Object.getOwnPropertyDescriptor(options,'addClerkEmail')?.value;
        if(typeof add!=='function')fail('NOT_FOUND',404);
        const id=await add(staffUserId,result.email);
        if(id==='taken')fail('EMAIL_TAKEN',409);
        return reply(200,{data:{id}});
      }
      // The username is asked from Telegram after the database transaction has ended.
      if (action==='ownerTelegram') {
        const lookup=Object.getOwnPropertyDescriptor(options,'telegramUsername')?.value;
        return reply(200,{data:{telegramId:result.telegramId===null?null:String(result.telegramId),
          username:typeof lookup==='function'&&result.telegramId!==null?await lookup(result.telegramId):null}});
      }
      // The channel itself lives in Worker settings; the Owner sees which one and its Worker switch.
      if (action==='ownerSnapshot') return reply(200,{data:{...result,channel:Object.getOwnPropertyDescriptor(options,'channelGate')?.value??null,...(feedbackEnabled?{feedbackEnabled:true}:{})}});
      if(action==='dashboard'&&feedbackEnabled&&['student','teacher'].includes(role))return reply(200,{data:{...result,feedbackEnabled:true}});
      if (action==='readMedia') {
        responseHeaders.set('content-type','image/png');
        return new Response(result.bytes,{status:200,headers:responseHeaders});
      }
      return reply(200,{data:result});
    }catch(error){
      const known=error instanceof ApiFault || (error?.status===422&&['INVALID_FORMULA','INVALID_TEXT_IMPORT','INVALID_IMAGE','INVALID_TEST_FILE'].includes(error?.code));
      const status=known?error.status:500;
      const code=known?error.code:'INTERNAL_ERROR';
      if (status===503 && known && typeof options.logStage==='function' && error?.logged!==true) {
        error.logged=true;
        const context=error?.context&&typeof error.context==='object'&&!Array.isArray(error.context)
          ? error.context
          : {testId:input?.testId,revision:input?.revision??input?.expectedRevision};
        options.logStage({stage:error?.stage??'server_config',code:'SERVICE_UNAVAILABLE',status,
          action:typeof action==='string'?action:undefined,context});
      }
      return reply(status,{error:{code,message:typeof error?.detail==='string'?error.detail.slice(0,300):code}});
    }
  }};
}
