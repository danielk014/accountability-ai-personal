import { format, startOfWeek, subDays, addDays } from 'date-fns';

export const keyDay = date => format(date, 'yyyy-MM-dd');
export const lastWeek = (now, offset = 0) => {
  const start = subDays(startOfWeek(now, {weekStartsOn:0}), 7 * (1 + offset));
  return Array.from({length:7}, (_,i) => keyDay(addDays(start,i)));
};

export function hoursBetween(start, end) {
  const minutes = value => {
    const [hour, min] = value.split(':').map(Number);
    return 60 * hour + min;
  };
  return +(((minutes(end) - minutes(start) + 1440) % 1440) / 60).toFixed(2);
}

export function records({ sleep, checks, completions, todos, gym, food, money, focus }) {
  const days = {};
  const row = date => days[date] ||= {date, done:0, minutes:0};
  for (const entry of sleep) {
    if (entry.hours > 0) row(entry.wakeDate || entry.date).sleep = Number(entry.hours);
  }
  for (const entry of checks) Object.assign(row(entry.date), {mood:entry.mood, stress:entry.stress});
  for (const entry of completions) if (entry.completed_date) row(entry.completed_date).done++;
  for (const item of todos) {
    if (item.is_done && item.completed_at && Number.isFinite(Date.parse(item.completed_at)))
      row(keyDay(new Date(item.completed_at))).done++;
  }
  for (const day of gym.workout_days || []) for (const ex of day.exercises || []) {
    for (const set of ex.sets || []) if (set.date) row(set.date).gym = true;
  }
  for (const log of food.logs || []) {
    if (!log.foods?.length) continue;
    const r = row(log.date);
    r.foods = log.foods.map(f => f.name?.toLowerCase().trim()).filter(Boolean);
    const proteins = log.foods.map(f => Number(f.protein));
    if (proteins.every(Number.isFinite) && proteins.some(n => n > 0)) r.protein = proteins.reduce((s,n) => s+n,0);
  }
  for (const expense of money.one_time_expenses || []) {
    if (!expense.day || !expense.month || !Number.isFinite(+expense.amount)) continue;
    const r = row(expense.month + '-' + String(expense.day).padStart(2,'0'));
    r.spent = (r.spent || 0) + Number(expense.amount);
  }
  for (const [date, minutes] of Object.entries(focus)) row(date).minutes = minutes;
  return days;
}

const sum = list => list.reduce((a,b) => a+b,0);
const average = list => list.length ? +(sum(list)/list.length).toFixed(1) : null;

export function summarize(days, dates) {
  const rows = dates.map(date => days[date] || {});
  const values = field => rows.map(d => d[field]).filter(Number.isFinite);
  return {
    done:sum(values('done')), sleep:average(values('sleep')), mood:average(values('mood')),
    stress:average(values('stress')), minutes:sum(values('minutes')),
    balance: [['Sleep', 'sleep'],['Movement','gym'],['Focus','minutes'],['Meals','foods'],['Check-ins','mood'],['Tasks','done']]
      .map(([name,key]) => ({name, days:rows.map(r => !!r[key])})),
  };
}

export function patterns(days, now, foodName = '') {
  const rows = Array.from({length:56}, (_,i) => days[keyDay(subDays(now,i+1))]).filter(Boolean);
  const results = [];
  function compare(label, candidates, group, metric, unit) {
    const valid = candidates.filter(r => Number.isFinite(r[metric]));
    const a = valid.filter(group).map(r => r[metric]);
    const b = valid.filter(r => !group(r)).map(r => r[metric]);
    if (Math.min(a.length,b.length) >= 5)
      results.push({label, unit, a:average(a), b:average(b), n:a.length, m:b.length});
  }
  compare('7+ hours of sleep vs shorter nights',rows.filter(d => d.sleep),d => d.sleep >= 7,'done','tasks logged');
  compare('Gym sets logged vs none logged',rows,d => d.gym,'mood','mood / 5');
  compare('Higher stress (4–5) vs lower (1–3)',rows.filter(d => d.stress),d => d.stress >= 4,'spent','one-time spending on purchase days');
  const meals = rows.filter(r => r.foods && r.mood);
  const name = foodName.trim().toLowerCase();
  if (name) compare('Meals mentioning “' + name + '” vs other food logs',meals,d => d.foods.some(f => f.includes(name)),'mood','mood / 5');
  const protein = meals.filter(r => r.protein).sort((a,b) => a.protein-b.protein);
  if (protein.length >= 10) {
    const median = protein[Math.floor(protein.length/2)].protein;
    compare('Logged protein ≥ ' + +median.toFixed(1) + ' g vs less',protein,d => d.protein >= median,'mood','mood / 5');
  }
  return results;
}
