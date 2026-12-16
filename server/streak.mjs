const DAY_MS = 86_400_000;
const dayIndex = day => Date.parse(day + 'T00:00:00Z') / DAY_MS;
const isoDay = index => new Date(index * DAY_MS).toISOString().slice(0, 10);

export function studyDay(zone, now = new Date()) {
  const format = timeZone => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
  };
  if (typeof zone === 'string' && zone.length <= 80) {
    try { return format(zone); } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return format('UTC');
}

export function streakSummary(studiedDays, today, frozenDays = []) {
  const todayIndex = dayIndex(today);
  const completed = new Set(studiedDays.filter(day => day <= today).map(dayIndex));
  const frozen = new Set(frozenDays.map(dayIndex));
  const history = [...new Set([...completed,...frozen])].sort((a, b) => a - b);
  let length = 0;
  let best = 0;
  let previous = -Infinity;
  for (const index of history) {
    if (previous + 1 !== index) length = 0;
    if (completed.has(index)) length++;
    best = Math.max(best, length);
    previous = index;
  }
  const current = previous >= todayIndex - 1 ? length : 0;
  const weekday = new Date(todayIndex * DAY_MS).getUTCDay();
  const monday = todayIndex - (weekday + 6) % 7;
  const week = Array.from({ length: 7 }, (_, offset) => {
    const index = monday + offset;
    return {
      day: isoDay(index),
      done: completed.has(index), ...(frozen.has(index) && !completed.has(index) ? {frozen:true} : {}),
      today: index === todayIndex,
      future: index > todayIndex,
    };
  });
  return { current, best, todayDone: completed.has(todayIndex), week };
}
