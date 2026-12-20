import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import returningWorker from './returning-worker.mjs';
import { LoginMessageLifecycle } from './login-message-lifecycle.mjs';
import { createTelegramDelivery } from './telegram-delivery.mjs';
import { BotConfirmationCleanup, confirmationInput } from './bot-confirmation-cleanup.mjs';

export class LoginMessageLifecycleObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.engine = new LoginMessageLifecycle(ctx.storage, env, createTelegramDelivery(env.TELEGRAM_BOT_TOKEN), Date.now, event => console.log(JSON.stringify(event)));
    this.confirmation = new BotConfirmationCleanup(ctx.storage, createTelegramDelivery(env.TELEGRAM_BOT_TOKEN));
    this.tail = Promise.resolve();
  }
  // Serialize across network awaits, without holding blockConcurrencyWhile I/O.
  // Persistent receipts/alarms, not this ephemeral queue, provide crash recovery.
  run(task) { const next = this.tail.then(task); this.tail = next.catch(() => {}); return next; }
  start(context) { return this.run(() => this.engine.start(context)); }
  reconcile() { return this.run(() => this.engine.reconcile()); }
  sendBotConfirmation(input) { return this.run(() => this.confirmation.send(input)); }
  finishBotConfirmation(input) { return this.run(() => this.confirmation.finish(input)); }
  alarm() { return this.run(async () => {
    if(await this.ctx.storage.get('botConfirm:state'))return this.confirmation.drain();
    return this.engine.drain();
  }); }
}
// Private capability only. No public URL/header can invoke reconciliation.
export class TelegramMenuSync extends WorkerEntrypoint {
  async reconcile(input) {
    if (!input || Object.keys(input).join(',') !== 'telegram_user_id'
        || !Number.isSafeInteger(input.telegram_user_id) || input.telegram_user_id <= 0
        || this.env.TELEGRAM_MESSAGE_LIFECYCLE_ENABLED !== 'true') throw Error('INVALID_MENU_SYNC');
    return this.env.LOGIN_MESSAGE_LIFECYCLE.getByName(String(input.telegram_user_id)).reconcile();
  }
  async sendBotConfirmation(input) {
    const {chatId}=confirmationInput(input,Date.now());
    if(this.env.TELEGRAM_MESSAGE_LIFECYCLE_ENABLED!=='true')throw Error('BOT_NOT_CONFIGURED');
    return this.env.LOGIN_MESSAGE_LIFECYCLE.getByName('bot-confirm:'+chatId).sendBotConfirmation(input);
  }
  async finishBotConfirmation(input) {
    const {chatId}=confirmationInput(input,Date.now(),{finish:true});
    return this.env.LOGIN_MESSAGE_LIFECYCLE.getByName('bot-confirm:'+chatId).finishBotConfirmation(input);
  }
  async fetch() { return new Response(null, { status: 404 }); }
}
export default returningWorker;
