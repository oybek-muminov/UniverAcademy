export const staffOrigin = 'https://ustoz.univeracademy.uz';
const cabinets = new Map([
  ['/', {role:'teacher', title:'O‘qituvchi kabineti'}],
  ['/admin', {role:'admin', title:'Admin kabineti'}],
]);

export function staffDestination(location) {
  if (location.origin !== staffOrigin) return null;
  // A single ticket handoff parameter (query or fragment) is allowed; anything else is refused.
  const ticketOnly = v => !v || /^ticket=[^&]+$/.test(v);
  if (!ticketOnly(location.search.slice(1)) || !ticketOnly(location.hash.slice(1))) return null;
  return cabinets.get(location.pathname) ?? null;
}
