import { readChannelGate, readChannelConfig, missingChannels } from '../../../runtime/channel-membership.mjs';
import { staffCabinetNavigation } from './staff-cabinet-navigation.mjs';
import { CHANNEL_CHECK_DATA } from './worker.mjs';

// Faqat kabineti bor o'quvchiga chaqiriladi (yangi o'quvchiga hech qachon).
// Natija: null = kiritish, aks holda kanal ma'lumoti = to'xtatish.
// Telegram xatosi, sozlama yo'qligi yoki xodim bo'lsa — hamisha null.
export async function channelBlock(env, telegramUserId) {
  try {
    // The Owner's switch and channel list (cabinet Settings) through the API; no list means no gate.
    const directory = env.TELEGRAM_PILOT_DIRECTORY;
    if (typeof directory?.readChannelConfig !== 'function') return null;
    const c = await readChannelConfig(() => directory.readChannelConfig({ telegramUserId }));
    const gate = readChannelGate(env, c.enabled, c.channels);
    if (!gate) return null;
    const missing = await missingChannels({ token: env.TELEGRAM_BOT_TOKEN, gate, userId: telegramUserId });
    if (!missing.length) return null;
    if (await staffCabinetNavigation(env, telegramUserId)) return null;
    return { ...gate, missing };
  } catch { return null; }
}

export const CHANNEL_PROMPT_TEXT = 'Kabinetga kirish uchun avval quyidagi kanallarga a‘zo bo‘ling, so‘ng “Tekshirish” tugmasini bosing.';
export const channelPromptMarkup = gate => ({ inline_keyboard: [
  ...gate.missing.map(c => [{ text: gate.missing.length === 1 ? 'Kanalga o‘tish' : `${c.title} — kanalga o‘tish`, url: c.url }]),
  [{ text: 'Tekshirish', callback_data: CHANNEL_CHECK_DATA }],
] });
