import {fail} from "./fault.ts";

/** Quick Telegram registration (default-off). The server, never the client,
 * creates the student's Clerk account from a signed Telegram launch and hands
 * back only a short-lived one-time Clerk sign-in ticket. The cabinet itself is
 * still created by the existing atomic entry (/auth/telegram/entry), which
 * consumes the same init_data. This operation therefore never records a
 * Telegram replay and never creates, links or reads a cabinet session. */
export type TelegramRegisterInput={init_data:string;first_name:string;last_name:string};
export type StaffCabinet="owner"|"admin"|"teacher";
/** Unchanged since the first release: Mini Apps already in students' hands
 * understand exactly these two answers. */
export type TelegramRegisterResult={status:"already_registered"}|{status:"ticket";ticket:string};
/** Silent renewal (separate route and flag). "staff": the Mini App opens the
 * browser cabinet instead of a student ticket; it also receives a short-lived
 * one-time ticket for the browser entrance (query handoff, cleared after
 * one use), because a
 * Telegram-only staff account has no email for the browser entrance form. */
export type TelegramRenewResult={status:"ticket";ticket:string}|{status:"staff";cabinet:StaffCabinet;ticket:string};
export type RenewTarget={kind:"none"}|{kind:"disabled"}|{kind:"no_identity"}|{kind:"session_ended"}|{kind:"replayed"}|{kind:"clerk";userId:string;staff:StaffCabinet|null};
/** hasUsername: Clerk refuses a sign-in ticket for a user with no identifier
 * (no email, phone or username). Every quick-registered account gets a username. */
export type ClerkRegisterUser={id:string;hasUsername:boolean};
export type TelegramRegisterPorts={
  /** Verifies HMAC and freshness only. Must not consume the replay digest. */
  verifyLaunch(raw:string):Promise<{telegramUserId:number;replayDigest:string}>;
  /** true when this Telegram ID already belongs to a cabinet. */
  telegramLinked(telegramUserId:number):Promise<boolean>;
  /** Who owns this Telegram ID's cabinet ("none" for a new student). When the
   * answer allows a ticket, this launch has been recorded as used for renewal. */
  renewTarget(telegramUserId:number,replayDigest:string):Promise<RenewTarget>;
  /** true when this Clerk user is already mapped to any cabinet. */
  clerkMapped(userId:string):Promise<boolean>;
  clerk:{
    findByExternalId(externalId:string):Promise<ClerkRegisterUser[]>;
    /** "exists": this external_id was taken (double tap); "username_taken": pick another username. */
    createUser(input:{externalId:string;firstName:string;lastName:string;username:string}):Promise<ClerkRegisterUser|"exists"|"username_taken">;
    /** Adds a username to an existing account; "taken" when another account holds it. */
    setUsername(userId:string,username:string):Promise<"ok"|"taken">;
    /** null: no such Clerk user. active=false: banned, locked or deprovisioned.
     * externalId: "tg:<id>" only for accounts this service created from Telegram. */
    getUser(userId:string):Promise<{active:boolean;hasUsername:boolean;externalId:string|null}|null>;
    createSignInToken(userId:string,expiresInSeconds:number):Promise<string>;
  };
  /** Returns false when the caller exceeded its budget. */
  allow(telegramUserId:number):boolean|Promise<boolean>;
};
export const REGISTER_TICKET_SECONDS=180;
const NAME_MAX=64;
const APOSTROPHES="'‘’ʻʼ";
// Letters (any script, including combining marks), single inner spaces,
// hyphens and the apostrophes used in Uzbek Latin: ' ‘ ’ ʻ ʼ.
const NAME=new RegExp("^[\\p{L}\\p{M}]+(?:[ \\-"+APOSTROPHES+"]+[\\p{L}\\p{M}]+)*["+APOSTROPHES+"]?$","u");

/** Trims, collapses inner whitespace and validates one display name. */
export function registerName(value:unknown):string{
  if(typeof value!=="string")fail("VALIDATION_ERROR",422);
  if(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\u2028\u2029]/u.test(value))fail("VALIDATION_ERROR",422);
  const name=value.normalize("NFC").trim().replace(/\s+/gu," ");
  const length=Array.from(name).length;
  if(length<1||length>NAME_MAX||!NAME.test(name))fail("VALIDATION_ERROR",422);
  return name;
}
export function registerInput(body:unknown):TelegramRegisterInput{
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).sort().join(",")!=="first_name,init_data,last_name")fail("VALIDATION_ERROR",422);
  const b=body as Record<string,unknown>;
  if(typeof b.init_data!=="string"||!b.init_data||b.init_data.length>16384)fail("VALIDATION_ERROR",422);
  return {init_data:b.init_data,first_name:registerName(b.first_name),last_name:registerName(b.last_name)};
}
export const telegramExternalId=(telegramUserId:number)=>"tg:"+telegramUserId;
const validUser=(v:unknown):v is ClerkRegisterUser=>!!v&&typeof v==="object"&&typeof (v as {id?:unknown}).id==="string"&&/^user_[A-Za-z0-9]+$/.test((v as {id:string}).id)
  &&typeof (v as {hasUsername?:unknown}).hasUsername==="boolean";
/** Letters and digits only (no underscore): "tg<telegram id>", then two random
 * fallbacks in case someone already holds that username. */
export function registerUsernames(telegramUserId:number,random:()=>string=randomSuffix):string[]{
  const base="tg"+telegramUserId,out=[base];
  for(let i=0;i<2;i++){const tail=random();if(!/^[a-z0-9]{4,12}$/.test(tail))fail("SERVICE_UNAVAILABLE",503);out.push(base+"x"+tail);}
  return out;
}
function randomSuffix():string{
  const alphabet="abcdefghijklmnopqrstuvwxyz0123456789",bytes=crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes,b=>alphabet[b%alphabet.length]).join("");
}

export function createTelegramRegister(ports:TelegramRegisterPorts,options:{ticketSeconds?:number;randomSuffix?:()=>string}={}){
  const ticketSeconds=options.ticketSeconds??REGISTER_TICKET_SECONDS;
  if(!Number.isSafeInteger(ticketSeconds)||ticketSeconds<120||ticketSeconds>300)fail("SERVICE_UNAVAILABLE",503);
  async function single(externalId:string):Promise<ClerkRegisterUser|null>{
    const found=await ports.clerk.findByExternalId(externalId);
    if(!Array.isArray(found)||!found.every(validUser))fail("SERVICE_UNAVAILABLE",503);
    // Two Clerk accounts for one Telegram must never be silently chosen between.
    if(found.length>1)fail("IDENTITY_LINK_CONFLICT",409);
    return found[0]??null;
  }
  async function launch(raw:string):Promise<{telegramUserId:number;replayDigest:string}>{
    const verified=await ports.verifyLaunch(raw);
    const telegramUserId=verified?.telegramUserId,replayDigest=verified?.replayDigest;
    if(!Number.isSafeInteger(telegramUserId)||telegramUserId<=0||typeof replayDigest!=="string"||!/^[a-f0-9]{64}$/.test(replayDigest))fail("SERVICE_UNAVAILABLE",503);
    if(!await ports.allow(telegramUserId))fail("RATE_LIMITED",429);
    return {telegramUserId,replayDigest};
  }
  async function ensureUsername(userId:string,hasUsername:boolean,usernames:string[]):Promise<void>{
    // An account without a username cannot use a ticket: add one first.
    if(hasUsername)return;
    for(const username of usernames)if(await ports.clerk.setUsername(userId,username)==="ok")return;
    fail("SERVICE_UNAVAILABLE",503);
  }
  async function mint(userId:string):Promise<{status:"ticket";ticket:string}>{
    const ticket=await ports.clerk.createSignInToken(userId,ticketSeconds);
    if(typeof ticket!=="string"||!ticket||ticket.length>4096||/[\s\x00-\x1f\x7f]/.test(ticket))fail("SERVICE_UNAVAILABLE",503);
    return {status:"ticket",ticket};
  }
  /** Existing cabinet whose app session has ended: a fresh ticket for the SAME
   * Clerk user the cabinet is bound to. Disabled, blocked or staff: no ticket.
   * Only accounts made from this Telegram ID (external_id "tg:<id>") qualify: a
   * Telegram launch must never become a sign-in to an account the student
   * created with their own email or another provider. */
  async function renewExisting(telegramUserId:number,target:RenewTarget):Promise<TelegramRenewResult>{
    if(target.kind==="none")fail("TELEGRAM_LINK_REQUIRED",409);
    if(target.kind==="disabled")fail("ACCOUNT_DISABLED",403);
    if(target.kind==="session_ended")fail("CLERK_SESSION_REVOKED",401);
    if(target.kind==="replayed")fail("INIT_DATA_REPLAY",409);
    if(target.kind!=="clerk")fail("CLERK_IDENTITY_REVOKED",401);
    if(!/^user_[A-Za-z0-9]+$/.test(target.userId))fail("SERVICE_UNAVAILABLE",503);
    if(target.staff!==null){
      if(!["owner","admin","teacher"].includes(target.staff))fail("SERVICE_UNAVAILABLE",503);
      // Same account guards as a student ticket before minting the browser handoff.
      const staffUser=await ports.clerk.getUser(target.userId);
      if(!staffUser)fail("CLERK_IDENTITY_REVOKED",401);
      if(staffUser.active!==true)fail("ACCOUNT_DISABLED",403);
      if(staffUser.externalId!==telegramExternalId(telegramUserId))fail("RENEW_NOT_ELIGIBLE",403);
      const {ticket}=await mint(target.userId);
      return {status:"staff",cabinet:target.staff,ticket};
    }
    const user=await ports.clerk.getUser(target.userId);
    if(!user)fail("CLERK_IDENTITY_REVOKED",401);
    if(user.active!==true)fail("ACCOUNT_DISABLED",403);
    if(user.externalId!==telegramExternalId(telegramUserId))fail("RENEW_NOT_ELIGIBLE",403);
    await ensureUsername(target.userId,user.hasUsername===true,registerUsernames(telegramUserId,options.randomSuffix));
    return mint(target.userId);
  }
  return Object.freeze({
  async renew(input:{init_data:string}):Promise<TelegramRenewResult>{
    const {telegramUserId,replayDigest}=await launch(input.init_data);
    return renewExisting(telegramUserId,await ports.renewTarget(telegramUserId,replayDigest));
  },
  async register(input:TelegramRegisterInput):Promise<TelegramRegisterResult>{
    const {telegramUserId}=await launch(input.init_data);
    // Already has a cabinet (e.g. a second tap after success): the client resumes it.
    if(await ports.telegramLinked(telegramUserId))return {status:"already_registered"};
    const externalId=telegramExternalId(telegramUserId);
    const usernames=registerUsernames(telegramUserId,options.randomSuffix);
    let user=await single(externalId),madeNow=false;
    if(!user){
      for(const username of usernames){
        const created=await ports.clerk.createUser({externalId,firstName:input.first_name,lastName:input.last_name,username});
        if(created==="username_taken")continue;
        // A concurrent request (double tap) created it first: Clerk keeps
        // external_id unique, so re-read and continue with that same account.
        if(created==="exists")user=await single(externalId);
        else if(validUser(created)){user=created;madeNow=true;}
        break;
      }
      if(!user)fail("SERVICE_UNAVAILABLE",503);
    }
    if(await ports.clerkMapped(user.id))fail("IDENTITY_LINK_CONFLICT",409);
    // An account found from an earlier attempt may since have been blocked.
    if(!madeNow){const live=await ports.clerk.getUser(user.id);if(!live)fail("SERVICE_UNAVAILABLE",503);if(live.active!==true)fail("ACCOUNT_DISABLED",403);}
    await ensureUsername(user.id,user.hasUsername,usernames);
    return mint(user.id);
  }});
}

/** Simple fixed-window limiter (default: 5 requests per 10 minutes per
 * Telegram ID). In a Worker it is per isolate: a soft guard for the Clerk
 * quota, not a security boundary — signed init_data is the real gate. */
export function createRegisterLimiter({limit=5,windowMs=600000,now=Date.now,maxKeys=10000}:{limit?:number;windowMs?:number;now?:()=>number;maxKeys?:number}={}){
  const hits=new Map<number,number[]>();
  return (key:number):boolean=>{
    const at=now(),recent=(hits.get(key)??[]).filter(t=>at-t<windowMs);
    if(recent.length>=limit){hits.set(key,recent);return false;}
    recent.push(at);hits.delete(key);hits.set(key,recent);
    while(hits.size>maxKeys){const oldest=hits.keys().next().value;if(oldest===undefined)break;hits.delete(oldest);}
    return true;
  };
}
