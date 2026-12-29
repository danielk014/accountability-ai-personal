import { format } from 'date-fns';

export const colors = {
  work: '#0075e8', personal: '#00877c', sleep: '#6256d6', learning: '#9043cd',
  health: '#168244', social: '#ce336c', mindfulness: '#bd6400', other: '#60738c',
};

export function applies(task, day) {
  const date = typeof day === 'string' ? day : format(day, 'yyyy-MM-dd');
  const start = task.scheduled_date;
  if (start && start > date) return false;
  const weekday = new Date(date + 'T12:00:00').getDay();
  switch (task.frequency) {
    case 'once': return start === date;
    case 'daily': return true;
    case 'weekdays': return weekday > 0 && weekday < 6;
    case 'weekends': return weekday === 0 || weekday === 6;
    case 'weekly':
    case 'biweekly':
      return !!start && date >= start && (Date.parse(date) - Date.parse(start)) %
        (86400000 * (task.frequency === 'weekly' ? 7 : 14)) === 0;
    case 'monthly': return !!start && date >= start && date.slice(8) === start.slice(8);
    case 'yearly': return !task.skipDates?.includes(date) && !!start && date >= start && date.slice(5) === start.slice(5);
    default: return task.frequency
      ? task.frequency === ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][weekday]
      : !start || start === date;
  }
}

const normalize = value => String(value || '').trim().toLowerCase();

export function calendarTasks(tasks, people) {
  const result = tasks.filter(t => t.is_active !== false).map(t =>
    t.name?.endsWith("'s Birthday 🎂") && (!t.scheduled_time || t.scheduled_time === '09:00')
      ? { ...t, scheduled_time: '18:00' } : { ...t });
  for (let person of people) {
    if (typeof person === 'string') {
      try { person = JSON.parse(person); } catch { continue; }
    }
    if (!person?.name || !/^\d{4}-\d{2}-\d{2}$/.test(person.birthday)) continue;
    const name = person.name.trim() + "'s Birthday 🎂";
    const key = normalize(name) + person.birthday.slice(5);
    const matches = result.filter(t => normalize(t.name) === normalize(name) &&
      t.scheduled_date?.slice(5) === person.birthday.slice(5));
    if (matches.some(t => t.frequency === 'yearly')) continue;
    result.push({ id: 'birthday-' + key, skipDates: matches.map(t => t.scheduled_date), name, category: 'social', frequency: 'yearly',
      scheduled_date: person.birthday, scheduled_time: '18:00', duration_minutes: 30, _isDailyBlock: true });
  }
  return result;
}

export function blocksForDay(tasks, date, saved) {
  const remaining = new Set(saved);
  const result = [...saved];
  for (const t of tasks) {
    if (!applies(t, date) || !/^([01]?\d|2[0-3]):[0-5]\d(:00)?$/.test(t.scheduled_time)) continue;
    const [h,m] = t.scheduled_time.split(':').map(Number);
    const startHour = h + m / 60;
    const match = [...remaining].find(b => b.sourceId === t.id ||
      (b.sourceId == null && normalize(b.text) === normalize(t.name) && b.startHour === startHour));
    if (match) {
      remaining.delete(match);
      continue;
    }
    result.push({ id: 'auto-' + t.id, sourceId: t.id, text: t.name, startHour,
      endHour: Math.min(24, startHour + (t.duration_minutes > 0 ? t.duration_minutes / 60 : .5)),
      color: colors[t.category] || colors.other, type: 'planned', _autoTask: true,
      blockCategory: ['work','learning'].includes(t.category) ? 'work' : colors[t.category] && t.category !== 'other' ? 'personal' : 'other' });
  }
  return result.sort((a,b) => a.startHour - b.startHour);
}

// Keep a consistent column width throughout each connected group of overlaps.
export function layout(items) {
  const sorted = items.map(item => ({ ...item })).sort((a,b) => a.top - b.top);
  let group = [], ends = [], bottom = -Infinity;
  function finish() {
    for (const item of group) item.totalCols = ends.length;
    group = [];
    ends = [];
  }
  for (const item of sorted) {
    if (item.top >= bottom) finish();
    const free = ends.findIndex(end => end <= item.top);
    item.col = free < 0 ? ends.length : free;
    ends[item.col] = item.bottom;
    bottom = Math.max(bottom, item.bottom);
    group.push(item);
  }
  finish();
  return sorted;
}
