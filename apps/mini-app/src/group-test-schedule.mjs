const tashkent = new Intl.DateTimeFormat('uz-UZ', {
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
  hourCycle:'h23', timeZone:'Asia/Tashkent',
});

// Digits only: browsers lack Uzbek month names (a long month renders as "M12").
export function tashkentTime(ms) {
  return tashkent.format(ms);
}

export function openingLabel(opensAt) {
  return 'Boshlanishi: ' + tashkent.format(opensAt) + ' (Toshkent vaqti)';
}

// The answer key unlock is the group's scheduled cutoff, never the personal attempt timer.
const monthNames=['yanvar','fevral','mart','aprel','may','iyun','iyul','avgust','sentabr','oktabr','noyabr','dekabr'];
export function analysisUnlockLabel(closesAt) {
  if (!Number.isSafeInteger(closesAt) || closesAt <= 0 || !Number.isFinite(new Date(closesAt).getTime()))
    return 'To‘g‘ri javoblarni guruh testining belgilangan muddati tugagach ko‘rishingiz mumkin.';
  const parts=Object.fromEntries(tashkent.formatToParts(closesAt).map(({type,value})=>[type,value]));
  return 'To‘g‘ri javoblarni '+Number(parts.day)+'-'+monthNames[Number(parts.month)-1]+', soat '+parts.hour+':'+parts.minute+' dan keyin ko‘rishingiz mumkin.';
}

export function nextScheduleDelay(dashboard, elapsedMs) {
  if (!Number.isSafeInteger(dashboard.serverNow)) return null;
  let next = Infinity;
  for (const exam of dashboard.assignments) {
    const boundary = exam.status === 'scheduled' ? exam.opensAt : exam.status === 'available' ? exam.closesAt : null;
    if (Number.isSafeInteger(boundary) && boundary > dashboard.serverNow) next = Math.min(next, boundary);
  }
  if (!Number.isFinite(next)) return null;
  return Math.min(2147483647, Math.max(0, next - dashboard.serverNow - elapsedMs) + 50);
}
