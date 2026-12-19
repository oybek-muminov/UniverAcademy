// Only the authenticated private bot/dispatcher can use this separate DB service role.
import {randomUUID} from 'node:crypto';
import {teacherNotifications} from './teacher-notification-store.mjs';
import {readPlatformSettings} from './platform-settings.mjs';

export function createStagingInviteDeliveryStore({pool}){
  const messagesInstalled=async q=>(await q("SELECT to_regclass('ua_cabinet.invite_messages') IS NOT NULL AS ok"))[0].ok;
  async function transaction(fn){
    const client=await pool.connect();
    let discard=false,committing=false;
    const q=async(text,values=[])=>(await client.query({text,values})).rows;
    try{
      await q('BEGIN');await q('SET LOCAL ROLE ua_cabinet_delivery');
      const value=await fn(q);committing=true;await q('COMMIT');return value;
    }catch(error){
      if(committing)discard=true;
      else try{await q('ROLLBACK');}catch{discard=true;}
      throw error;
    }finally{client.release(discard);}
  }
  return {
    teacherNotifications:teacherNotifications(transaction),
    recordPrivateStart({telegramUserId}, wakeTeacherNotice=false){
      if(!Number.isSafeInteger(telegramUserId)||telegramUserId<=0)throw Error('INVALID_TELEGRAM_ID');
      return transaction(async q=>{
        // A verified prior /start is not proof of enrollment. The worker joins the current
        // enabled, linked person against this same Telegram ID again at send time.
        await q('INSERT INTO ua_cabinet.private_starts(telegram_id) VALUES($1) ON CONFLICT DO NOTHING',[telegramUserId]);
        if (wakeTeacherNotice) await q('SELECT ua_cabinet.wake_teacher_notification($1::bigint)',[telegramUserId]);
      });
    },
    // The Owner's channel switch (platform-settings): true/false, or null when not set.
    readChannelSwitch(){
      return transaction(async q=>(await readPlatformSettings(q))?.channelGate??null);
    },
    // Switch and the Owner's channel list together: {enabled, channels}, each null when not set.
    readChannelConfig(){
      return transaction(async q=>{const s=await readPlatformSettings(q);return {enabled:s?.channelGate??null,channels:s?.requiredChannels??null};});
    },
    async readStaffCabinet({telegramUserId}) {
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw Error('INVALID_TELEGRAM_ID');
      // Presentation hint for this verified private chat. Browser access still requires
      // its own Clerk identity and the current role/scope checks in the cabinet API.
      return transaction(async q => {
        const [row] = await q(`SELECT CASE
          WHEN 'owner'=ANY(p.roles) THEN 'owner'
          WHEN 'admin'=ANY(p.roles) THEN 'admin'
          WHEN 'teacher'=ANY(p.roles) AND EXISTS (
            SELECT FROM ua_private.teacher_subject_approvals s
            WHERE s.person_id=p.id AND s.approved AND s.revoked_at_ms IS NULL
          ) THEN 'teacher' END AS cabinet
          FROM ua_private.people p
          JOIN ua_cabinet.private_starts started ON started.telegram_id=p.telegram_id
          JOIN ua_private.staff_access staff ON staff.person_id=p.id AND staff.approved
          WHERE p.telegram_id=$1 AND p.enabled`, [telegramUserId]);
        return row?.cabinet ?? null;
      });
    },
    claimInviteDelivery(){
      return transaction(async q=>{
        const claim=randomUUID();
        // Once group-teachers is installed the inviter must be the current supervisor; a subject row alone
        // is not enough. Before it, the creator/subject rule stays exactly as it was.
        const [ready]=await q("SELECT to_regclass('ua_cabinet.group_teachers') IS NOT NULL AS installed");
        const authority=ready.installed
          ? `JOIN ua_cabinet.group_teachers gt ON gt.group_id=g.id AND gt.teacher_id=i.created_by
             JOIN ua_cabinet.group_supervisors sup ON sup.group_id=g.id AND sup.teacher_id=i.created_by
             JOIN ua_private.staff_group_scope sc ON sc.person_id=i.created_by AND sc.group_id=g.id AND sc.revoked_at_ms IS NULL
             JOIN ua_private.teacher_subject_approvals s ON s.person_id=i.created_by AND s.subject_id=gt.subject_id AND s.approved AND s.revoked_at_ms IS NULL`
          : `JOIN ua_cabinet.group_requests gr ON gr.active_group_id=g.id AND gr.teacher_id=i.created_by
             JOIN ua_private.teacher_subject_approvals s ON s.person_id=i.created_by AND s.subject_id=gr.subject_id AND s.approved AND s.revoked_at_ms IS NULL
             JOIN ua_private.staff_group_scope sc ON sc.person_id=i.created_by AND sc.group_id=g.id AND sc.revoked_at_ms IS NULL`;
        const [row]=await q(`WITH next AS (
          SELECT d.id FROM ua_cabinet.invite_delivery d JOIN ua_cabinet.invites i ON i.digest=d.invite_digest
          JOIN ua_private.people p ON p.id=i.recipient_id AND p.enabled AND 'student'=ANY(p.roles) AND p.telegram_id=d.telegram_id
          JOIN ua_cabinet.private_starts c ON c.telegram_id=p.telegram_id JOIN ua_private.groups g ON g.id=i.group_id AND g.status='active'
          JOIN ua_private.people t ON t.id=i.created_by AND t.enabled AND 'teacher'=ANY(t.roles)
          JOIN ua_private.staff_access a ON a.person_id=t.id AND a.approved
          ${authority}
          WHERE d.status IN ('queued','retry') AND d.available_at<=clock_timestamp() AND i.expires_at>clock_timestamp()
          ORDER BY d.available_at,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED)
          UPDATE ua_cabinet.invite_delivery d SET status='claimed',claim_id=$1,claimed_at=clock_timestamp()
          FROM next WHERE d.id=next.id RETURNING d.claim_id id,d.token,d.telegram_id`,[claim]);
        return row?{id:row.id,token:row.token,telegramUserId:Number(row.telegram_id)}:null;
      });
    },
    finishInviteDelivery(id,{status,retryAfterMs=0,chatId,messageId}){
      if(!['sent','unconfirmed','rejected','retry'].includes(status)||!Number.isSafeInteger(retryAfterMs)||retryAfterMs<0)throw Error('INVALID_DELIVERY_OUTCOME');
      const message=status==='sent'&&[chatId,messageId].every(n=>Number.isSafeInteger(n)&&n>0);
      return transaction(async q=>{
        const rows=await q(`UPDATE ua_cabinet.invite_delivery d SET status=CASE WHEN $2='retry' AND
          clock_timestamp()+($3::bigint*interval '1 millisecond')>=i.expires_at THEN 'rejected' ELSE $2 END,
          available_at=clock_timestamp()+($3::bigint*interval '1 millisecond')
          FROM ua_cabinet.invites i WHERE d.invite_digest=i.digest AND d.claim_id=$1 AND d.status='claimed' RETURNING d.id`,[id,status,Math.min(retryAfterMs,86400000)]);
        if(!rows.length)throw Error('DELIVERY_CLAIM_LOST');
        // With invite-messages installed the sent message is kept for removal when the invitation expires
        // (Telegram allows a bot to delete it for 48 hours). Before that migration nothing is recorded, as before.
        if(message&&await messagesInstalled(q))
          await q(`INSERT INTO ua_cabinet.invite_messages(delivery_id,chat_id,message_id,sent_at,delete_after,delete_until)
            SELECT d.id,$2,$3,c.ts,LEAST(i.expires_at,c.ts+interval '24 hours'),c.ts+interval '48 hours'
            FROM ua_cabinet.invite_delivery d JOIN ua_cabinet.invites i ON i.digest=d.invite_digest,
              (SELECT clock_timestamp() AS ts) c WHERE d.id=$1 ON CONFLICT (delivery_id) DO NOTHING`,[rows[0].id,chatId,messageId]);
      });
    },
    // One recorded invitation message that is due for removal: its invitation expired or the student joined a group.
    // A claim left by a crashed run is taken again after five minutes; a message past Telegram's 48-hour limit is
    // marked expired instead of attempted.
    claimInviteMessageDelete(){
      return transaction(async q=>{
        if(!await messagesInstalled(q))return null;
        await q(`UPDATE ua_cabinet.invite_messages SET state='expired',claim_id=NULL,claimed_at=NULL
          WHERE state IN ('sent','deleting','delete_retry') AND delete_until<=clock_timestamp()`);
        const claim=randomUUID();
        const [row]=await q(`WITH next AS (SELECT delivery_id FROM ua_cabinet.invite_messages
            WHERE ((state IN ('sent','delete_retry') AND delete_after<=clock_timestamp())
              OR (state='deleting' AND claimed_at<=clock_timestamp()-interval '5 minutes'))
            ORDER BY delete_after,delivery_id LIMIT 1 FOR UPDATE SKIP LOCKED)
          UPDATE ua_cabinet.invite_messages m SET state='deleting',claim_id=$1,claimed_at=clock_timestamp()
          FROM next WHERE m.delivery_id=next.delivery_id RETURNING m.claim_id,m.chat_id,m.message_id`,[claim]);
        return row?{claim:row.claim_id,chatId:Number(row.chat_id),messageId:Number(row.message_id)}:null;
      });
    },
    finishInviteMessageDelete(claim,{status,delay=300000}){
      if(!['deleted','delete_retry'].includes(status)||!Number.isSafeInteger(delay)||delay<0)throw Error('INVALID_DELETE_OUTCOME');
      return transaction(async q=>{
        const rows=await q(`UPDATE ua_cabinet.invite_messages SET state=$2,claim_id=NULL,claimed_at=NULL,
            delete_after=CASE WHEN $2='delete_retry' THEN LEAST(delete_until,clock_timestamp()+($3::bigint*interval '1 millisecond')) ELSE delete_after END
          WHERE claim_id=$1 AND state='deleting' RETURNING delivery_id`,[claim,status,Math.min(delay,86400000)]);
        if(!rows.length)throw Error('DELETE_CLAIM_LOST');
      });
    }
  };
}
