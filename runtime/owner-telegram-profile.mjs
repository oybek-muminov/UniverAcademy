// The Owner sees a person's current Telegram username, asked from Telegram when the profile opens; nothing is stored.
// Only getChat, only for the numeric chat id the server read from the database; errors never carry the token.
export function createTelegramUsernameLookup(token, fetcher = fetch) {
  if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  return async telegramId => {
    if (!Number.isSafeInteger(telegramId) || telegramId <= 0) return null;
    try {
      const response = await fetcher(`https://api.telegram.org/bot${token}/getChat`, {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: telegramId }), signal: AbortSignal.timeout(4000) });
      if (!response.ok || Number(response.headers.get('content-length')) > 65536) { void response.body?.cancel().catch(() => {}); return null; }
      const text = await response.text();
      if (text.length > 65536) return null;
      const value = JSON.parse(text);
      const username = value?.ok === true ? value.result?.username : undefined;
      return typeof username === 'string' && /^[A-Za-z0-9_]{4,32}$/.test(username) ? username : null;
    } catch { return null; }
  };
}
