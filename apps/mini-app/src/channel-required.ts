// Kanal a'zoligi shart bo'lganda serverdan keladigan javobni tanish (faqat mantiq, ekran emas).
export const CHANNEL_REQUIRED_CODE = 'CHANNEL_MEMBERSHIP_REQUIRED';
export function isChannelRequired(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { kind?: unknown }).kind === 'forbidden'
    && (error as { code?: unknown }).code === CHANNEL_REQUIRED_CODE;
}
// Ochiq GET /api/v1/channels/required javobi: faqat t.me havolali, nomli kanallar (ko'pi bilan 10); yaroqsiz bo'lsa null.
export type Channel = { url: string; title: string };
const LINK = /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}$/;
export function parseChannels(value: unknown): Channel[] | null {
  const list = (value as { channels?: unknown } | null)?.channels;
  if (!Array.isArray(list)) return null;
  const ok = list.filter((c): c is Channel => typeof c?.url === 'string' && LINK.test(c.url) && typeof c?.title === 'string' && c.title.length > 0);
  return ok.length ? ok.slice(0, 10) : null;
}
