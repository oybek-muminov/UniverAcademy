import type {PgClient,PgPool} from './postgres-transaction.ts';
import {StorageUnavailable} from './postgres-transaction.ts';
import {canonicalPersonId,resetTrustedServerContext,setTrustedPhase,setTrustedClerk,setTrustedPeople,closeTrustedServerContext} from './trusted-server-context.ts';

export type StaffCabinet='owner'|'admin'|'teacher';
/** What a silent renewal may do for this Telegram ID. Decided only from rows. */
export type RenewTarget={kind:'none'}|{kind:'disabled'}|{kind:'no_identity'}|{kind:'clerk';userId:string;staff:StaffCabinet|null};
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
    if(this.o.signal?.aborted)unavailable();
    let c:PgClient;try{c=await this.o.pool.connect();}catch{return unavailable();}
    let began=false,discard=false;
    try{
      await q(c,'ua_register_begin','BEGIN');began=true;
      await resetTrustedServerContext(c);await setTrustedPhase(c,'auth');
      const result=await work(c);
      began=false;await q(c,'ua_register_rollback','ROLLBACK');
      return result;
    }catch{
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
  /** Silent renewal: which enabled Clerk identity owns this Telegram cabinet,
   * and whether that person is staff (staff never get a Telegram-only ticket). */
  renewTarget(telegramUserId:number):Promise<RenewTarget>{
    return this.inspect(async c=>{
      const r=await q(c,'ua_register_telegram_owner','SELECT person_id::text,person_enabled,issuer,subject,identity_enabled FROM ua_private.locate_telegram_return($1::bigint,$2::text)',[telegramUserId,this.o.issuer]);
      if(r.rows.length>2)unavailable();
      if(!r.rows.length)return {kind:'none'} as RenewTarget;
      const ids=new Set<string>();
      for(const row of r.rows){if(!canonicalPersonId(row.person_id)||typeof row.person_enabled!=='boolean')unavailable();ids.add(row.person_id as string);}
      if(ids.size!==1)unavailable();
      if(r.rows.some(row=>!row.person_enabled))return {kind:'disabled'} as RenewTarget;
      const owned=r.rows.filter(row=>row.subject!==null);
      if(owned.length!==1)return {kind:'no_identity'} as RenewTarget;
      const row=owned[0];
      const subject=row.subject;
      if(row.issuer!==this.o.issuer||typeof subject!=='string'||!/^user_[A-Za-z0-9]+$/.test(subject))unavailable();
      if(row.identity_enabled!==true)return {kind:'disabled'} as RenewTarget;
      const personId=row.person_id as string;
      // Same trusted-context order as the atomic entry; the transaction is rolled back.
      await setTrustedClerk(c,this.o.issuer,subject as string);
      const mapped=await q(c,'ua_register_renew_mapping','SELECT person_id::text,enabled FROM ua_private.lock_clerk_identity($1::text,$2::text)',[this.o.issuer,subject]);
      if(mapped.rows.length!==1||mapped.rows[0].person_id!==personId)unavailable();
      if(mapped.rows[0].enabled!==true)return {kind:'disabled'} as RenewTarget;
      await setTrustedPeople(c,[personId]);
      const locked=await q(c,'ua_register_renew_lock','SELECT id::text FROM ua_private.lock_people($1::uuid[]) ORDER BY id',[[personId]]);
      if(locked.rows.length!==1||locked.rows[0].id!==personId)unavailable();
      const person=await q(c,'ua_register_renew_person','SELECT enabled,roles,telegram_id::text FROM ua_private.people WHERE id=$1',[personId]);
      if(person.rows.length!==1||typeof person.rows[0].enabled!=='boolean'||!Array.isArray(person.rows[0].roles))unavailable();
      if(!person.rows[0].enabled)return {kind:'disabled'} as RenewTarget;
      if(person.rows[0].telegram_id!==String(telegramUserId))unavailable();
      const roles=person.rows[0].roles as unknown[];
      return {kind:'clerk',userId:subject as string,staff:staffOrder.find(role=>roles.includes(role))??null} as RenewTarget;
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
