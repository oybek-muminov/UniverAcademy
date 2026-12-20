import type {PgClient,PgPool} from './postgres-transaction.ts';
import {StorageUnavailable} from './postgres-transaction.ts';
import {canonicalPersonId,resetTrustedServerContext,setTrustedPhase,setTrustedClerk,setTrustedPeople,closeTrustedServerContext} from './trusted-server-context.ts';
import {clerkIdentityKey} from '../clerk-auth.ts';
import {proofHash} from '../student-state.ts';

export type StaffCabinet='owner'|'admin'|'teacher';
/** What a silent renewal may do for this Telegram ID. Decided only from rows.
 * session_ended: kept for identity-side refusals; family state (logged out,
 * superseded by a newer login, still running, or expired) no longer blocks a
 * renewal — the signed Telegram launch itself is the credential (owner
 * decision 2026-12-14, variant 1 without a migration).
 * replayed: this Telegram launch was already used for a renewal. */
export type RenewTarget={kind:'none'}|{kind:'disabled'}|{kind:'no_identity'}|{kind:'session_ended'}|{kind:'replayed'}|{kind:'clerk';userId:string;staff:StaffCabinet|null};
/** A renewal is recorded in the existing replay table under its own derived digest
 * (like "telegram-login:"), so the atomic entry can still consume the launch itself once. */
export const renewReplayDigest=(replayDigest:string)=>proofHash('telegram-renew:'+replayDigest);
const staffOrder:StaffCabinet[]=['owner','admin','teacher'];

const q=(c:PgClient,name:string,text:string,values:readonly unknown[]=[])=>c.query({name,text,values});
const unavailable=():never=>{throw new StorageUnavailable('not_committed');};

/** Quick-registration pre-checks. Each check runs in its own short
 * transaction that is always ROLLED BACK: nothing is written here. It uses the
 * same trusted-context functions, in the same order, as the atomic entry
 * (TelegramClerkEntryRows), which remains the authoritative, locking guard. */
export class TelegramRegisterRows{
  private readonly o:{pool:PgPool;issuer:string;signal?:AbortSignal};
  constructor(o:{pool:PgPool;issuer:string;signal?:AbortSignal}){this.o=o;}
  private async inspect<T>(work:(c:PgClient)=>Promise<T>):Promise<T>{
    return this.transact(async c=>({value:await work(c),commit:false}));
  }
  /** commit is true only for the one renewal write; every other path rolls back. */
  private async transact<T>(work:(c:PgClient)=>Promise<{value:T;commit:boolean}>):Promise<T>{
    if(this.o.signal?.aborted)unavailable();
    let c:PgClient;try{c=await this.o.pool.connect();}catch{return unavailable();}
    let began=false,discard=false,committing=false;
    try{
      await q(c,'ua_register_begin','BEGIN');began=true;
      await resetTrustedServerContext(c);await setTrustedPhase(c,'auth');
      const {value,commit}=await work(c);
      if(this.o.signal?.aborted)unavailable();
      if(commit){committing=true;await q(c,'ua_register_commit','COMMIT');}else await q(c,'ua_register_rollback','ROLLBACK');
      began=false;return value;
    }catch{
      if(committing){discard=true;return unavailable();}
      if(began){try{await q(c,'ua_register_rollback','ROLLBACK');}catch{discard=true;}}else discard=true;
      return unavailable();
    }finally{closeTrustedServerContext(c);try{c.release(discard);}catch{}}
  }
  /** Any row means a cabinet already owns this Telegram ID (enabled or not). */
  telegramLinked(telegramUserId:number):Promise<boolean>{
    return this.inspect(async c=>{
      const r=await q(c,'ua_register_telegram','SELECT person_id::text FROM ua_private.locate_telegram_return($1::bigint,$2::text)',[telegramUserId,this.o.issuer]);
      if(r.rows.length>2||r.rows.some(row=>!canonicalPersonId(row.person_id)))unavailable();
      return r.rows.length>0;
    });
  }
  /** Silent renewal. Same gates and order as the Telegram resume (Clerk advisory ->
   * Telegram advisory -> Clerk mapping lock -> people lock) and the same identity
   * answers. For students the launch is recorded once (committed) so one
   * init_data yields at most one ticket. Family state (self-logout,
   * superseded by a newer login, still running, or naturally expired) does not
   * block renewal; hard gates remain enabled account, enabled Clerk identity,
   * active Clerk user and the tg external-id match in the caller. */
  renewTarget(telegramUserId:number,replayDigest:string,options:{studentOnly?:boolean;readOnly?:boolean;expectedUserId?:string;expectedPersonId?:string}={}):Promise<RenewTarget & {personId?:string}>{
    const done=(value:RenewTarget & {personId?:string},commit=false)=>({value,commit});
    return this.transact<RenewTarget & {personId?:string}>(async c=>{
      if(typeof replayDigest!=='string'||!/^[a-f0-9]{64}$/.test(replayDigest))unavailable();
      const owners=async(name:string)=>{
        const r=await q(c,name,'SELECT person_id::text,person_enabled,issuer,subject,identity_enabled FROM ua_private.locate_telegram_return($1::bigint,$2::text)',[telegramUserId,this.o.issuer]);
        if(r.rows.length>2)unavailable();
        const ids=new Set<string>();
        for(const row of r.rows){if(!canonicalPersonId(row.person_id)||typeof row.person_enabled!=='boolean')unavailable();ids.add(row.person_id as string);}
        if(ids.size>1)unavailable();
        return r.rows;
      };
      const first=await owners('ua_register_renew_owner');
      if(!first.length)return done({kind:'none'});
      if(first.some(row=>!row.person_enabled))return done({kind:'disabled'});
      const owned=first.filter(row=>row.subject!==null);
      // As in resume: no Clerk identity is a revoked identity; two are an invariant failure.
      if(!owned.length)return done({kind:'no_identity'});
      if(owned.length!==1)unavailable();
      const row=owned[0],subject=row.subject as string;
      if(row.issuer!==this.o.issuer||typeof subject!=='string'||!/^user_[A-Za-z0-9]+$/.test(subject))unavailable();
      if(row.identity_enabled!==true)return done({kind:'no_identity'});
      const personId=row.person_id as string;
      await q(c,'ua_register_renew_clerk_gate','SELECT pg_advisory_xact_lock(1430348620,hashtext($1))',[clerkIdentityKey({issuer:this.o.issuer,userId:subject})]);
      await q(c,'ua_register_renew_gate','SELECT pg_advisory_xact_lock($1::bigint)',[(-BigInt(telegramUserId)).toString()]);
      const current=await owners('ua_register_renew_owner_again');
      if(current.length!==first.length||current.some((r,i)=>r.person_id!==first[i].person_id||r.subject!==first[i].subject))unavailable();
      await setTrustedClerk(c,this.o.issuer,subject);
      const mapped=await q(c,'ua_register_renew_mapping','SELECT person_id::text,enabled FROM ua_private.lock_clerk_identity($1::text,$2::text)',[this.o.issuer,subject]);
      if(!mapped.rows.length)return done({kind:'no_identity'});
      if(mapped.rows.length!==1||mapped.rows[0].person_id!==personId||typeof mapped.rows[0].enabled!=='boolean')unavailable();
      if(!mapped.rows[0].enabled)return done({kind:'no_identity'});
      await setTrustedPeople(c,[personId]);
      const locked=await q(c,'ua_register_renew_lock','SELECT id::text FROM ua_private.lock_people($1::uuid[]) ORDER BY id',[[personId]]);
      if(locked.rows.length!==1||locked.rows[0].id!==personId)unavailable();
      const person=await q(c,'ua_register_renew_person','SELECT enabled,roles,telegram_id::text FROM ua_private.people WHERE id=$1',[personId]);
      if(person.rows.length!==1||typeof person.rows[0].enabled!=='boolean'||!Array.isArray(person.rows[0].roles))unavailable();
      if(!person.rows[0].enabled)return done({kind:'disabled'});
      if(person.rows[0].telegram_id!==String(telegramUserId))unavailable();
      const roles=person.rows[0].roles as unknown[],staff=staffOrder.find(role=>roles.includes(role))??null;
      if(options.studentOnly&&(staff||!roles.includes('student')))return done({kind:'no_identity'});
      if((options.expectedUserId&&options.expectedUserId!==subject)||(options.expectedPersonId&&options.expectedPersonId!==personId))return done({kind:'no_identity'});
      if(options.readOnly)return done({kind:'clerk',userId:subject,staff,...(options.studentOnly?{personId}:{})});
      // Staff renewals record no replay: the init_data_replays insert policy is
      // student-only, and the minted ticket itself is single-use and short-lived
      // behind the shared 5-per-10-minutes limit.
      if(staff)return done({kind:'clerk',userId:subject,staff});
      const clock=await q(c,'ua_register_renew_clock','SELECT floor(extract(epoch FROM clock_timestamp())*1000)::text AS now_ms');
      const now=Number(clock.rows[0]?.now_ms);if(!Number.isSafeInteger(now)||now<=0)unavailable();
      await setTrustedPhase(c,'exchange');
      const digest=await renewReplayDigest(replayDigest);
      const used=await q(c,'ua_register_renew_replay','INSERT INTO ua_private.init_data_replays(digest,person_id,consumed_at_ms) VALUES($1,$2,$3) ON CONFLICT(digest) DO NOTHING RETURNING digest',[digest,personId,now]);
      if(used.rowCount===0)return done({kind:'replayed'});
      if(used.rows.length!==1||used.rows[0].digest!==digest)unavailable();
      return done({kind:'clerk',userId:subject,staff:null,...(options.studentOnly?{personId}:{})},true);
    });
  }
  /** true when the Clerk user already maps to a cabinet. */
  clerkMapped(userId:string):Promise<boolean>{
    return this.inspect(async c=>{
      await setTrustedClerk(c,this.o.issuer,userId);
      const r=await q(c,'ua_register_mapping','SELECT person_id::text FROM ua_private.lock_clerk_identity($1::text,$2::text)',[this.o.issuer,userId]);
      if(r.rows.length>1||r.rows.some(row=>!canonicalPersonId(row.person_id)))unavailable();
      return r.rows.length===1;
    });
  }
}
