// Kanal a'zoligi shart bo'lganda ko'rsatiladigan ekran (faqat kabineti bor o'quvchiga).
// Kanallar ro'yxati serverdan (ochiq GET /api/v1/channels/required); javob kelmasa — faqat "Tekshirish" tugmasi.
import { useEffect, useState } from 'react';
import { parseChannels, type Channel } from './channel-required.ts';
const API_ORIGIN = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN;
export function ChannelRequiredCard() {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  useEffect(() => {
    if (!API_ORIGIN) return;
    const abort = new AbortController();
    fetch(API_ORIGIN + '/api/v1/channels/required', { signal: abort.signal, cache: 'no-store' })
      .then(r => r.ok ? r.json() : null).then(v => setChannels(parseChannels(v))).catch(() => {});
    return () => abort.abort();
  }, []);
  const list = channels ?? [];
  return <section className="card"><h1>Kanallarga a‘zo bo‘ling</h1>
    <p role="status">Kabinetga kirish uchun avval quyidagi kanallarga a‘zo bo‘ling, so‘ng “Tekshirish” tugmasini bosing.</p>
    {list.map(c => <p key={c.url}><a className="primary" href={c.url} target="_blank" rel="noopener noreferrer">
      {list.length > 1 && c.title ? `${c.title} — kanalga o‘tish` : 'Kanalga o‘tish'}</a></p>)}
    <button type="button" onClick={() => location.reload()}>Tekshirish</button></section>;
}
