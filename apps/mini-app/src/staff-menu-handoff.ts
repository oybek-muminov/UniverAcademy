import { hasTelegramLaunchContext, readTelegramBridge } from './telegram-bridge.ts';
import { autoOpenStaffBrowser, openStaffBrowser, staffBrowserUrl, staffCabinets } from './staff-cabinets.ts';
import type { StaffRole } from './staff-cabinets.ts';
import { createTelegramRegisterClient } from './telegram-register-client.ts';
import { readProductionConfig } from './production-runtime.ts';

// The public bot menu links only to a sign-in page. It does not need React or a
// Mini App session, but it does need one renewal call: the signed Telegram
// launch mints the one-time ticket the browser entrance consumes, so a
// Telegram-only teacher lands inside the cabinet without entering an email.
export function mountStaffHandoff(element: HTMLElement, role: StaffRole) {
  const {title, url} = staffCabinets[role];
  if (!hasTelegramLaunchContext(window)) {
    window.location.replace(url);
    return;
  }
  document.title = 'Univer Academy · ' + title;
  const heading = element.querySelector('h1')!;
  const status = element.querySelector('[role="status"]')!;
  heading.textContent = title;

  let ticket: string | null = null;
  const link = document.createElement('a');
  link.className = 'primary cabinet-browser-button';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer external';
  link.referrerPolicy = 'no-referrer';
  link.textContent = 'Brauzerda ochish';
  link.onclick = event => { if (openStaffBrowser(role, window, ticket)) event.preventDefault(); };

  // The link appears only once the ticket attempt settles: tapped earlier, it opened the bare
  // entrance and a Telegram-only teacher was asked for an email.
  status.textContent = 'Kabinet tayyorlanmoqda…';
  void (async () => {
    try {
      if (import.meta.env.VITE_TELEGRAM_SILENT_RENEW === 'true') {
        const initData = readTelegramBridge(window)?.initData;
        if (initData) {
          const config = readProductionConfig(import.meta.env, location.origin);
          const client = createTelegramRegisterClient({baseUrl: config.apiBaseUrl, transport: request => fetch(request)});
          const slow = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('RENEW_SLOW')), 8000));
          const result = await Promise.race([client.renew({init_data: initData}), slow]);
          if (result.status === 'staff') ticket = result.ticket ?? null;
        }
      }
    } catch { /* the bare browser link stays as the fallback */ }
    link.href = staffBrowserUrl(role, ticket);
    status.replaceWith(link);
    if (autoOpenStaffBrowser(role, window, ticket) === 'opened') {
      const note = document.createElement('p');
      note.setAttribute('role', 'status');
      note.textContent = 'Kabinet brauzerda ochilmoqda. Ochilmasa, tugmani bosing.';
      link.after(note);
    }
  })();
}
