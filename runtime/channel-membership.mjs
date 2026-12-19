// Rasmiy Telegram kanaliga a'zolikni tekshirish. Bot ham, API ham shu faylni ishlatadi.
// Qoida: faqat "aniq a'zo emas" javobi kirishni to'xtatadi. Telegram xatosi,
// sozlama yo'qligi yoki noaniq javob — hammasi "kiritish" tomonga ketadi.
const MEMBER = new Set(['creator', 'administrator', 'member']);
const NOT_MEMBER = new Set(['left', 'kicked']);
const CHANNEL = /^@[A-Za-z][A-Za-z0-9_]{4,31}$/;
const MAX_BYTES = 65_536;

function ownValue(env, key) {
  const d = env && typeof env === 'object' ? Object.getOwnPropertyDescriptor(env, key) : undefined;
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
}

// Kanallar faqat bazadagi ro'yxatdan (Ega kiritgan). Ro'yxat yo'q yoki bo'sh — null (tekshiruv o'chiq).
// enabled (true/false) — Ega kabinetidagi yoq/o'chir; berilmasa UA_CHANNEL_GATE_ENABLED ishlaydi.
export function readChannelGate(env, enabled, channels) {
  if ((typeof enabled === 'boolean' ? enabled : ownValue(env, 'UA_CHANNEL_GATE_ENABLED') === 'true') !== true) return null;
  if (!Array.isArray(channels)) return null;
  const list = channels.filter(c => typeof c?.username === 'string' && CHANNEL.test(c.username))
    .map(c => Object.freeze({ channel: c.username, url: 'https://t.me/' + c.username.slice(1), title: typeof c.title === 'string' ? c.title : c.username }));
  if (!list.length) return null;
  return Object.freeze({ channels: Object.freeze(list), channel: list[0].channel, url: list[0].url });
}

// readConfig() -> {enabled, channels} (eski server: oddiy boolean). Xato/kechikish — hammasi undefined.
export async function readChannelConfig(readConfig, timeoutMs = 2000) {
  let timer;
  try {
    const value = await Promise.race([readConfig(), new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
    const v = typeof value === 'boolean' ? { enabled: value } : value;
    return { enabled: typeof v?.enabled === 'boolean' ? v.enabled : undefined, channels: Array.isArray(v?.channels) ? v.channels : undefined };
  } catch { return { enabled: undefined, channels: undefined }; } finally { clearTimeout(timer); }
}

// Faqat aniq 'not_member' bo'lgan kanallar. Hech qachon xato tashlamaydi.
export async function missingChannels({ token, gate, userId, fetcher, timeoutMs }) {
  try {
    const list = gate?.channels ?? [];
    const statuses = await Promise.all(list.map(c => checkChannelMembership({ token, channel: c.channel, userId, fetcher, timeoutMs })));
    return list.filter((_, i) => statuses[i] === 'not_member');
  } catch { return []; }
}

// 'member' | 'not_member' | 'unknown'. Hech qachon xato tashlamaydi.
// Kabinetdagi yoq/o'chir: readSwitch() true/false/null beradi. Javob kelmasa yoki xato bo'lsa — Cloudflare qiymati.
export async function readChannelSwitch(readSwitch, timeoutMs = 2000) {
  let timer;
  try {
    const value = await Promise.race([readSwitch(), new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
    return typeof value === 'boolean' ? value : undefined;
  } catch { return undefined; } finally { clearTimeout(timer); }
}

export async function checkChannelMembership({ token, channel, userId, fetcher = fetch, timeoutMs = 3000 }) {
  try {
    if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)
        || typeof channel !== 'string' || !CHANNEL.test(channel)
        || !Number.isSafeInteger(userId) || userId <= 0) return 'unknown';
    const response = await fetcher(`https://api.telegram.org/bot${token}/getChatMember`, {
      method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: channel, user_id: userId }), signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (text.length > MAX_BYTES) return 'unknown';
    const value = JSON.parse(text);
    if (response.ok && value?.ok === true) {
      const result = value.result;
      if (MEMBER.has(result?.status)) return 'member';
      if (NOT_MEMBER.has(result?.status)) return 'not_member';
      if (result?.status === 'restricted' && typeof result.is_member === 'boolean')
        return result.is_member ? 'member' : 'not_member';
      return 'unknown';
    }
    // Telegram "bu odam topilmadi" desa — kanalda yo'q. Boshqa xatolar (bot admin emas,
    // kanal topilmadi, 429, 5xx) — noaniq, shuning uchun kiritiladi.
    if (value?.error_code === 400 && /user not found|participant_id_invalid/i.test(String(value.description ?? '')))
      return 'not_member';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

// "@name", "name", "https://t.me/name", "t.me/name" -> "@name" yoki null.
export function normalizeChannelInput(text) {
  if (typeof text !== 'string') return null;
  const name = text.trim().replace(/^(?:https?:\/\/)?t\.me\//i, '').replace(/^@/, '');
  const channel = '@' + name;
  return CHANNEL.test(channel) ? channel : null;
}

// Ega kanal qo'shayotganda: ochiq kanalmi va bot unda adminmi.
// {ok:true, username, title} | {ok:false, reason:'not_found'|'not_channel'|'bot_not_admin'|'unavailable'}. Hech qachon xato tashlamaydi.
export async function checkTelegramChannel({ token, username, fetcher = fetch, timeoutMs = 3000 }) {
  const unavailable = { ok: false, reason: 'unavailable' };
  if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) return unavailable;
  if (typeof username !== 'string' || !CHANNEL.test(username)) return { ok: false, reason: 'not_found' };
  // {status, value} yoki null (tarmoq, juda katta yoki buzuq javob).
  const call = async (method, body) => {
    try {
      const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      if (text.length > MAX_BYTES) return null;
      const value = JSON.parse(text);
      return value && typeof value === 'object' ? { status: response.status, value } : null;
    } catch { return null; }
  };
  const chat = await call('getChat', { chat_id: username });
  if (!chat) return unavailable;
  if (chat.value.ok !== true) {
    return chat.status === 400 && /chat not found/i.test(String(chat.value.description ?? '')) ? { ok: false, reason: 'not_found' } : unavailable;
  }
  const info = chat.value.result;
  if (info?.type !== 'channel') return { ok: false, reason: 'not_channel' };
  if (typeof info.username !== 'string' || !CHANNEL.test('@' + info.username) || typeof info.title !== 'string') return unavailable;
  const member = await call('getChatMember', { chat_id: username, user_id: Number(token.split(':')[0]) });
  if (!member) return unavailable;
  if (member.value.ok === true) {
    return ['administrator', 'creator'].includes(member.value.result?.status)
      ? { ok: true, username: '@' + info.username, title: info.title.slice(0, 128) } : { ok: false, reason: 'bot_not_admin' };
  }
  return member.status === 400 || member.status === 403 ? { ok: false, reason: 'bot_not_admin' } : unavailable;
}
