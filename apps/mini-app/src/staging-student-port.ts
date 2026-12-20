import { StudentFailure } from './transport.ts';
import {decodeMixedAnswer,decodeMixedAttempt,MATCHING_ACCEPT,MATCHING_FORMAT,UNIFIED_MATCHING_ACCEPT} from './staging-matching.ts';
import type {MixedCommands} from './staging-matching.ts';
import type {FailureKind} from './transport.ts';

export type QuestionBlock = {type:'text'; markdown:string} | {type:'formula'; latex:string; display:'block'|'inline'} |
  {type:'image'; asset:{asset_id:string;url:string}; alt:string; caption?:string};
export type PilotAttempt = {
  id:string; status:string; deadlineAt:string; serverNow?:number;
  questions:{id:string;prompt_blocks:QuestionBlock[];options:{id:string;blocks:QuestionBlock[]}[]}[];
  answers:{questionId:string;optionId:string|null;revision:number}[];
};
export type PilotResult = {attemptId?:string; title?:string; earned:string; maximum:string; percentage:string; analysisAvailable?:boolean};
export type ReviewMark = 'correct'|'wrong'|'blank';
export type AttemptReview = {earned:string; maximum:string; percentage:string; items:{label:string;result:ReviewMark}[]; analysisAvailable:boolean};
type AnalysisAnswer = {label:string|null; blocks:QuestionBlock[]};
export type AttemptAnalysis = {items:{label:string;result:ReviewMark;group_prompt_blocks:QuestionBlock[];prompt_blocks:QuestionBlock[];
  your_answer:AnalysisAnswer;correct_answer:AnalysisAnswer;explanation_blocks:QuestionBlock[]}[]};
export type OpenGroup = {id:string;name:string;subjects:{id:string;title:string}[];teachers:{name:string;subjectId:string}[];memberCount:number;description?:string};
export type OpenGroupPage = {groups:OpenGroup[];nextAfter:string|null};
export type PilotDashboard = {
  feedbackEnabled?:boolean; openGroupsEnabled?:boolean;
  role:'student'; person_id:string; univeracademy_id:string; name:string; group:{id:string;name:string;status:string}|null;
  serverNow?:number;
  assignments:{id:string;title:string;attemptId:string|null;status:string;subjectId?:string|null;subjectName?:string|null;opensAt?:number;closesAt?:number;format?:typeof MATCHING_FORMAT;durationSeconds?:number;questionCount?:number}[]; results:PilotResult[];
  // Bot invitations still open for a student without a group (absent when there are none).
  invites?:{token:string;groupName:string;teacherName:string;expiresAt:number}[];
};
export type EntryGroupDashboard = {dashboard:PilotDashboard; receivedAt:number};
export type PilotCommands = {
  acceptInvite:[{token:string},{id:string;name:string}];
  joinOpenGroup:[{groupId:string},{id:string;name:string;status:'active';openTestsGranted?:number}];
  startAttempt:[{assignmentId:string},PilotAttempt]; resumeAttempt:[{attemptId:string},PilotAttempt];
  saveAnswer:[{attemptId:string;questionId:string;optionId:string;expectedRevision:number},PilotAttempt['answers'][number]];
  submitAttempt:[{attemptId:string},PilotResult];
  reviewAttempt:[{attemptId:string},AttemptReview]; attemptAnalysis:[{attemptId:string},AttemptAnalysis];
};
export type SubmitRetry = {canRetry():boolean;signal:AbortSignal};
type Access = <T>(action:(access:string)=>Promise<T>,mutation?:boolean)=>Promise<T>;
const actions: ReadonlySet<string> = new Set(['acceptInvite','joinOpenGroup','startAttempt','resumeAttempt','saveAnswer','submitAttempt','reviewAttempt','attemptAnalysis']);
const failures:Record<number,FailureKind> = {401:'auth',403:'forbidden',404:'missing',409:'conflict',410:'conflict',422:'validation',429:'limited'};
class MembershipBusyFailure extends StudentFailure {}
export const isMembershipBusyFailure = (error:unknown):boolean => error instanceof MembershipBusyFailure;
const invalid = () => new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
const uuid = (value:unknown):value is string => typeof value==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const nonempty = (value:unknown):value is string => typeof value==='string' && value.trim().length>0;
// The URL is an invitation intent. Membership is established by the authenticated server.
export function readStagingInvite(url = globalThis.location?.href):string|null {
  if (!url) return null;
  const values = new URL(url).searchParams.getAll('invite');
  const token = values[0];
  return values.length === 1 && token.length === 36 && /^grp_[A-Za-z0-9_-]{32}$/.test(token) ? token : null;
}
export function createStagingStudentPort(config: {
  baseUrl:string; person:string; mixedV1?:boolean; mixedV2?:boolean; current:()=>string|null; access:Access; fetcher:(request:Request)=>Promise<Response>;
}) {
  const base = new URL(config.baseUrl);
  if (base.protocol !== 'https:' || base.pathname !== '/api/v1' || base.username || base.password || base.search || base.hash) throw invalid();
  const unified=Object.getOwnPropertyDescriptor(config,'mixedV2')?.value===true;
  const matching=unified||Object.getOwnPropertyDescriptor(config,'mixedV1')?.value===true;
  const prefix = base.origin + '/api/v1/student/pilot/';
  const check = () => { if (!config.person || config.current() !== config.person) throw new StudentFailure('auth','ACCESS_SUPERSEDED'); };
  async function call<T>(path:string, decode:(response:Response)=>Promise<T>, body?:object,key?:string,signal?:AbortSignal) {
    check();
    return config.access(async bearer => {
      check();
      const headers = new Headers({Authorization: 'Bearer ' + bearer, Accept: unified&&(path==='dashboard'||body&&Object.hasOwn(body,'format'))?UNIFIED_MATCHING_ACCEPT:path==='dashboard'&&matching?MATCHING_ACCEPT:'application/json'});
      if (body) { headers.set('Content-Type','application/json'); headers.set('Idempotency-Key',key!); }
      const timeout = AbortSignal.timeout(15000);
      const response = await config.fetcher(new Request(prefix + path, {method: body ? 'POST' : 'GET',headers,
        body:body ? JSON.stringify(body) : undefined, credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
        signal: signal ? AbortSignal.any([signal,timeout]) : timeout}));
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        const code = typeof error?.error?.code === 'string' ? error.error.code : 'UNCONFIRMED';
        // A misconfigured optional gateway must not revoke a working ordinary session.
        const kind = response.status === 401 && !['SESSION_REVOKED','CLERK_SESSION_REVOKED','APP_SESSION_EXPIRED'].includes(code)
          ? 'forbidden' : failures[response.status] ?? 'temporary';
        if(response.status===409&&code==='MEMBERSHIP_BUSY')throw new MembershipBusyFailure(kind,code);
        throw new StudentFailure(kind,code);
      }
      const data = await decode(response);
      check();
      return data;
    }, !!body);
  }
  async function retryBusySubmit<T>(send:()=>Promise<T>, retry?:SubmitRetry):Promise<T> {
    if(!retry)return send();
    const backoffs=[150,300,600];
    for(let i=0;;i++){
      retry.signal.throwIfAborted();
      try{return await send();}
      catch(error){
        if(!isMembershipBusyFailure(error)||i>=backoffs.length||!retry.canRetry())throw error;
        await new Promise<void>((resolve,reject)=>{
          const abort=()=>{clearTimeout(timer);reject(retry.signal.reason);};
          const timer=setTimeout(()=>{retry.signal.removeEventListener('abort',abort);resolve();},backoffs[i]);
          retry.signal.addEventListener('abort',abort,{once:true});
          if(retry.signal.aborted)abort();
        });
        retry.signal.throwIfAborted();
        if(!retry.canRetry())throw error;
        check();
      }
    }
  }
  async function json<T>(response: Response):Promise<T> {
    const envelope = await response.json();
    if (!envelope?.data || typeof envelope.data !== 'object') throw invalid();
    return envelope.data;
  }
  return {
    async dashboard() {
      const value = await call('dashboard',json<PilotDashboard>);
      if (value.role !== 'student' || value.person_id !== config.person || !Array.isArray(value.assignments) || !Array.isArray(value.results)) throw invalid();
      if (value.group !== null && (!value.group || typeof value.group.id !== 'string' || !value.group.id ||
          typeof value.group.name !== 'string' || !value.group.name || typeof value.group.status !== 'string')) throw invalid();
      const validTime = (ms:unknown) => typeof ms === 'number' && Number.isSafeInteger(ms) && Math.abs(ms) <= 8.64e15;
      if (value.serverNow !== undefined && !validTime(value.serverNow)) throw invalid();
      if (value.assignments.some(row => !row || typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' ||
          typeof row.status !== 'string' || (row.format!==undefined&&(!matching||row.format!==MATCHING_FORMAT)) || ((row.opensAt !== undefined || row.status === 'scheduled') && !validTime(row.opensAt)) ||
          (row.closesAt !== undefined && (!validTime(row.closesAt) || (row.opensAt !== undefined && row.closesAt <= row.opensAt))) ||
          !(row.attemptId === null || typeof row.attemptId === 'string') ||
          (row.subjectId !== undefined && row.subjectId !== null && typeof row.subjectId !== 'string') ||
          (row.subjectName !== undefined && row.subjectName !== null && typeof row.subjectName !== 'string') ||
          [row.durationSeconds,row.questionCount].some(n => n !== undefined && !(Number.isSafeInteger(n) && n! > 0))) ||
          value.results.some(row => !row || typeof row.earned !== 'string' || typeof row.maximum !== 'string' || typeof row.percentage !== 'string' ||
          (row.title !== undefined && typeof row.title !== 'string') || (row.attemptId !== undefined && typeof row.attemptId !== 'string'))) throw invalid();
      if (value.openGroupsEnabled !== undefined && typeof value.openGroupsEnabled !== 'boolean') throw invalid();
      if (value.feedbackEnabled !== undefined && typeof value.feedbackEnabled !== 'boolean') throw invalid();
      if (value.invites !== undefined && (!Array.isArray(value.invites) || value.invites.some(row => !row ||
          typeof row.token !== 'string' || !/^grp_[A-Za-z0-9_-]{32}$/.test(row.token) || typeof row.groupName !== 'string' || !row.groupName ||
          typeof row.teacherName !== 'string' || !validTime(row.expiresAt)))) throw invalid();
      return value;
    },
    async submitFeedback(value:import('./feedback-form.ts').FeedbackPayload,key:string):Promise<{id:string}> {
      const result=await call('commands/submitFeedback',json<{id:string}>,value,key);
      if(!uuid(result.id))throw invalid();return result;
    },
    async openGroups(after:string|null=null):Promise<OpenGroupPage> {
      if(after!==null&&!uuid(after))throw invalid();
      const value=await call('open-groups'+(after===null?'':'?after='+after),json<OpenGroupPage>);
      if(!Array.isArray(value.groups)||value.groups.length>100||!(value.nextAfter===null||uuid(value.nextAfter))||value.nextAfter===after&&after!==null||
        new Set(value.groups.map(g=>g?.id)).size!==value.groups.length||value.groups.some(g=>!g||!uuid(g.id)||!nonempty(g.name)||!Array.isArray(g.subjects)||
          g.subjects.some(s=>!s||!nonempty(s.id)||!nonempty(s.title))||!Array.isArray(g.teachers)||g.teachers.some(t=>!t||!nonempty(t.name)||!nonempty(t.subjectId))||
          !Number.isSafeInteger(g.memberCount)||g.memberCount<0||g.description!==undefined&&(typeof g.description!=='string'||g.description.length>500)))throw invalid();
      return {groups:value.groups.map(g=>({id:g.id,name:g.name,subjects:g.subjects.map(s=>({id:s.id,title:s.title})),teachers:g.teachers.map(t=>({name:t.name,subjectId:t.subjectId})),memberCount:g.memberCount,...(g.description===undefined?{}:{description:g.description})})),nextAfter:value.nextAfter};
    },
    command<K extends keyof PilotCommands>(action:K, body:PilotCommands[K][0], key:string, retry?:SubmitRetry):Promise<PilotCommands[K][1]> {
      if (!actions.has(action) || !key || retry&&action!=='submitAttempt') throw invalid();
      if(action==='joinOpenGroup') {
        const join=body as PilotCommands['joinOpenGroup'][0];
        if(!join||Object.keys(join).length!==1||!uuid(join.groupId))throw invalid();
        return call('commands/'+action,async response=>{
          const value=await json<PilotCommands['joinOpenGroup'][1]>(response);
          if(value.id!==join.groupId||!nonempty(value.name)||value.status!=='active'||value.openTestsGranted!==undefined&&(!Number.isSafeInteger(value.openTestsGranted)||value.openTestsGranted<0))throw invalid();
          return value as PilotCommands[K][1];
        },join,key);
      }
      return retryBusySubmit(()=>call('commands/' + action,json<PilotCommands[K][1]>,body,key,retry?.signal),retry);
    },
    async mixedCommand<K extends keyof MixedCommands>(action:K, body:MixedCommands[K][0], key:string, retry?:SubmitRetry):Promise<MixedCommands[K][1]> {
      if(!matching||['acceptInvite','joinOpenGroup'].includes(String(action))||!actions.has(action)||!key||retry&&action!=='submitAttempt')throw invalid();
      return retryBusySubmit(()=>call('commands/'+action,async response=>{
        const value=await json<unknown>(response);
        if(action==='saveAnswer')return decodeMixedAnswer(value,body as MixedCommands['saveAnswer'][0]) as MixedCommands[K][1];
        const attempt=decodeMixedAttempt(value,'attemptId' in body ? body.attemptId : undefined,unified);
        if(action==='submitAttempt'&&attempt.status==='in_progress')throw invalid();
        return attempt as MixedCommands[K][1];
      },{...body,format:MATCHING_FORMAT},key,retry?.signal),retry);
    },
    async media(block: Extract<QuestionBlock,{type:'image'}>, signal:AbortSignal) {
      const id = block.asset?.asset_id;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || typeof block.asset.url !== 'string' ||
          new URL(block.asset.url, base.origin).href !== prefix + 'media/' + id) throw invalid();
      return call('media/' + id,async response => {
        if (response.headers.get('content-type')?.split(';')[0] !== 'image/png') throw invalid();
        const blob = await response.blob();
        if (blob.size === 0 || blob.size > 8 * 1024 * 1024) throw invalid();
        return blob;
      },undefined,undefined,signal);
    },
  };
}
export type StagingStudentPort = ReturnType<typeof createStagingStudentPort>;
