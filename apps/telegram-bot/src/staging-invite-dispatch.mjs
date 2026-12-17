import { readMiniDestinations } from './returning-worker.mjs';
import { isTeacherPilotInviteToken } from './teacher-pilot-invite.mjs';

// claimInviteDelivery marks the durable record before transport. A crashed or
// ambiguous send stays claimed for review. Only an explicit rate limit retries.
export async function dispatchStagingInvite(store, deliver, {cabinet, signIn}) {
  const mini = readMiniDestinations(cabinet, signIn).cabinet;
  const row = await store.claimInviteDelivery();
  if (!row) return 'empty';
  let outcome = {status: 'rejected'};
  if (Number.isSafeInteger(row.telegramUserId) && row.telegramUserId > 0 && isTeacherPilotInviteToken(row.token)) {
    try {
      const response = await deliver('sendMessage', {chat_id: row.telegramUserId,
        text: 'O‘qituvchingiz sizni UniverAcademy guruhiga taklif qildi.',
        reply_markup: {inline_keyboard: [[{text: 'Guruh taklifini ochish', web_app: {url: mini + '?invite=' + row.token}}]]},
      });
      if (response?.kind === 'ok' && response.result?.chat?.id === row.telegramUserId &&
        Number.isSafeInteger(response.result.message_id) && response.result.message_id > 0)
        outcome = {status: 'sent', chatId: row.telegramUserId, messageId: response.result.message_id};
      else if (response?.kind === 'retry' && Number.isSafeInteger(response.delay) && response.delay >= 1000)
        outcome = {status: 'retry', retryAfterMs: response.delay};
      else if (!['blocked', 'rejected'].includes(response?.kind)) outcome = {status: 'unconfirmed'};
    } catch {
      outcome = {status: 'unconfirmed'};
    }
  }
  await store.finishInviteDelivery(row.id, outcome);
  return outcome.status;
}

// Removes one recorded invitation message that is due (expired invitation or the student joined a group).
// Telegram's "already gone" counts as removed; anything else is retried later within the 48-hour window.
export async function deleteStagingInviteMessage(store, deliver) {
  const job = await store.claimInviteMessageDelete();
  if (!job) return false;
  let reply;
  try {
    reply = await deliver('deleteMessage', {chat_id: job.chatId, message_id: job.messageId});
  } catch { /* Deleting the same chat/message pair again is harmless. */ }
  const deleted = reply?.kind === 'missing' || (reply?.kind === 'ok' && reply.result === true);
  const delay = reply?.kind === 'retry' && Number.isSafeInteger(reply.delay) && reply.delay > 0 ? reply.delay : 300_000;
  await store.finishInviteMessageDelete(job.claim, deleted ? {status: 'deleted'} : {status: 'delete_retry', delay});
  return true;
}

// One scheduled run: due removals first, then queued invitations, a bounded number of each per minute.
const perRun = 20;
export async function dispatchStagingInvites(store, deliver, destinations) {
  const deadline = Date.now() + 20_000;
  let removals = true, sends = true;
  for (let i = 0; i < perRun && Date.now() < deadline && (removals || sends); i++) {
    if (removals) removals = await deleteStagingInviteMessage(store, deliver);
    if (sends) sends = (await dispatchStagingInvite(store, deliver, destinations)) !== 'empty';
  }
}
