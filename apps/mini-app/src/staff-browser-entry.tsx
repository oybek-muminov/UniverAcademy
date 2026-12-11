import { useEffect, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { hasTelegramLaunchContext } from './telegram-bridge.ts';
import { autoOpenStaffBrowser, openStaffBrowser, staffBrowserUrl, staffCabinets, staffPriority } from './staff-cabinets.ts';
import type { StaffRole } from './staff-cabinets.ts';

function BrowserLink({role, children, primary, ticket}: {role: StaffRole; children: ReactNode; primary?: boolean; ticket?: string | null}) {
  const url = staffBrowserUrl(role, ticket);
  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (openStaffBrowser(role, window, ticket)) event.preventDefault();
  }
  return <a className={primary ? 'primary cabinet-browser-button' : undefined} href={url} target="_blank" rel="noopener noreferrer external" referrerPolicy="no-referrer" onClick={open}>{children}</a>;
}

export function StaffBrowserEntry({role, ticket}: {role: StaffRole; ticket?: string | null}) {
  const {title} = staffCabinets[role];
  const url = staffBrowserUrl(role, ticket);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!hasTelegramLaunchContext(window)) { window.location.replace(url); return; }
    if (autoOpenStaffBrowser(role, window, ticket) === 'opened') setNotice('Kabinet brauzerda ochilmoqda. Ochilmasa, tugmani bosing.');
  }, [role, url, ticket]);
  return <main className="shell"><section className="card">
    <h1>{title}</h1>
    <BrowserLink role={role} primary ticket={ticket}>Brauzerda ochish</BrowserLink>
    {notice && <p role="status">{notice}</p>}
  </section></main>;
}

export function StaffBrowserChoices() {
  return <details className="card staff-browser-choices"><summary>Xodim kabinetiga brauzerda kirish</summary>
    <ul>{staffPriority.map(role => <li key={role}><BrowserLink role={role}>{staffCabinets[role].title}</BrowserLink></li>)}</ul>
  </details>;
}
