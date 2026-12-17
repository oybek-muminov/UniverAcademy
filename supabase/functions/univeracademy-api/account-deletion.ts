import {fail} from './fault.ts';
import {checkClerkProof} from './clerk-auth.ts';
import type {ClerkProof} from './clerk-auth.ts';

export const DELETION_CONFIRMATION='delete-account-v1';
/** Fresh Clerk first-factor proof; used by the Telegram/Clerk entry flow. */
export type FreshDeletionProof={proof:ClerkProof;firstFactorVerifiedAfter:number};
export function requireFreshDeletionProof(value:FreshDeletionProof,now:number):void{
  checkClerkProof(value.proof,now);
  if(!Number.isSafeInteger(value.firstFactorVerifiedAfter)||value.firstFactorVerifiedAfter<0||
    value.firstFactorVerifiedAfter>now||now-value.firstFactorVerifiedAfter>=300000)fail('REVERIFICATION_REQUIRED',403);
}
/** Telegram launch data verified by the server (signature, auth_date window ≤ 15 min). */
export type TelegramDeletionProof={telegramUserId:number;authDate:number};
export type DeletionStatus='pending'|'completed';
/** Server-only adapter. prepare MUST atomically lock/recheck current access,
 * bind the verified Telegram account to that person, freeze writes/revoke
 * access, and store an idempotent job+receipt before returning. Never create a
 * person here. Provider HTTP must not run within the request transaction. */
export interface DeletionRequestStore {
  prepare(input:{accessToken:string;proof:TelegramDeletionProof;receiptHash:string;requestId:string}):Promise<void>;
  status(receiptHash:string):Promise<DeletionStatus|null>;
}
const receiptPattern=/^[A-Za-z0-9_-]{43}$/;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export async function deletionReceiptHash(receipt:string):Promise<string>{
  if(!receiptPattern.test(receipt))fail('INVALID_REQUEST',400);
  const bytes=Uint8Array.from(atob(receipt.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
  // Canonical base64url prevents multiple receipt spellings.
  if(bytes.length!==32||btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')!==receipt)fail('INVALID_REQUEST',400);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(receipt));
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
// Telegram-registered students have no password or email, so Clerk offers them no re-verification factor.
// Fresh signed Telegram launch data plus the current cabinet session and the typed cabinet ID confirm instead.
export function createDeletionRequests(options:{enabled:boolean;store:DeletionRequestStore;
  verify:(initData:string)=>Promise<TelegramDeletionProof>}){
  return Object.freeze({
    async submit(input:{accessToken:string;initData:string;receipt:string;requestId:string;confirmation:string}){
      if(!options.enabled)fail('NOT_FOUND',404);
      if(input.confirmation!==DELETION_CONFIRMATION||!uuidPattern.test(input.requestId)||
        typeof input.accessToken!=='string'||!input.accessToken||input.accessToken.length>4096||
        typeof input.initData!=='string'||!input.initData||input.initData.length>16384)fail('INVALID_REQUEST',400);
      const receiptHash=await deletionReceiptHash(input.receipt);
      const proof=await options.verify(input.initData);
      if(!Number.isSafeInteger(proof?.telegramUserId)||proof.telegramUserId<=0||!Number.isSafeInteger(proof.authDate))fail('SERVICE_UNAVAILABLE',503);
      await options.store.prepare({accessToken:input.accessToken,proof:{telegramUserId:proof.telegramUserId,authDate:proof.authDate},
        receiptHash,requestId:input.requestId});
      return {status:'pending' as const};
    },
    async status(receipt:string){
      // Status intentionally remains available when new acceptance is disabled.
      const value=await options.store.status(await deletionReceiptHash(receipt));
      if(value===null)fail('NOT_FOUND',404);
      if(value!=='pending'&&value!=='completed')fail('SERVICE_UNAVAILABLE',503);
      return {status:value};
    },
  });
}
export interface DeletionLease {jobId:string;leaseId:string;issuer:string;userId:string;}
export interface DeletionRecoveryStore {
  /** Claims only already accepted, frozen jobs; random lease ID fences every mutation. */
  claim():Promise<DeletionLease|null>;
  providerDeleted(lease:DeletionLease):Promise<void>;
  /** Atomic graph cleanup, old-subject tombstone and Telegram unlink. */
  finish(lease:DeletionLease):Promise<void>;
}
export function createDeletionRecovery(options:{enabled:boolean;issuer:string;store:DeletionRecoveryStore;
  removeProvider:(userId:string,issuer:string)=>Promise<'deleted'|'absent'>}){
  return async()=>{
    if(!options.enabled)return {processed:false};
    const lease=await options.store.claim();if(!lease)return {processed:false};
    if(lease.issuer!==options.issuer||!/^user_[A-Za-z0-9]+$/.test(lease.userId))fail('SERVICE_UNAVAILABLE',503);
    // Any ambiguous provider or DB failure leaves the frozen durable job for a
    // later lease. Never unfreeze or report completed after an uncertain result.
    const result=await options.removeProvider(lease.userId,lease.issuer);
    if(result!=='deleted'&&result!=='absent')fail('SERVICE_UNAVAILABLE',503);
    await options.store.providerDeleted(lease);
    await options.store.finish(lease);
    return {processed:true};
  };
}
