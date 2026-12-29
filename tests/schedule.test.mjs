import test from 'node:test';
import assert from 'node:assert/strict';
import { applies, blocksForDay, calendarTasks, layout } from '../src/components/daytracker/schedule.js';

const date = '2026-03-09';
const task = { id: 1, name: 'Training', frequency: 'daily', scheduled_time: '18:45', duration_minutes: 45 };

test('calendar dates agree across daylight saving and month boundaries', () => {
  for (const frequency of ['once', 'monday', 'weekdays', 'weekly', 'biweekly', 'monthly']) {
    assert.ok(applies({ frequency, scheduled_date: date }, date));
  }
  assert.ok(applies({ frequency: 'weekly', scheduled_date: '2026-03-02' }, date));
  assert.ok(!applies({ frequency: 'biweekly', scheduled_date: '2026-03-02' }, date));
  assert.ok(!applies({ frequency: 'monthly', scheduled_date: '2026-04-09' }, date));
  assert.ok(applies({ frequency: 'monthly', scheduled_date: '2026-01-01' }, '2026-02-01'));
  assert.ok(!applies({ frequency: 'weekends' }, date));
});

test('profile, People and old birthday tasks give one annual 6 PM event', () => {
  const person = { name: 'Mia', birthday: '1997-03-09' };
  const original = { ...task, name: "Mia's Birthday 🎂", frequency: 'once', scheduled_date: date, scheduled_time: '09:00' };
  const tasks = calendarTasks([original], [person, JSON.stringify(person), 'bad data']);
  for (const day of [date, '2027-03-09']) {
    assert.deepEqual(blocksForDay(tasks, day, []).map(b => b.startHour), [18]);
  }
  assert.equal(original.scheduled_time, '09:00');
  assert.equal(blocksForDay(tasks, '2027-03-10', []).length, 0);
});

test('precise minutes, identical titles, per-day changes and reset', () => {
  const tasks = [task, { ...task, id:2 }, { ...task, id:3, scheduled_time:null }];
  const blocks = blocksForDay(tasks, date, []);
  assert.deepEqual(blocks.map(b => [b.startHour,b.endHour]), [[18.75,19.5],[18.75,19.5]]);
  const moved = { ...blocks[0], text:'Gym', startHour:12, endHour:13 };
  assert.deepEqual(blocksForDay(tasks, date, [moved]).map(b => b.text), ['Gym','Training']);
  assert.deepEqual(blocksForDay(tasks, date, []), blocks);
});

test('overlap groups have stable lanes and adjacent blocks reuse the full width', () => {
  const rows = layout([[1,4],[2,5],[3,4],[4,6],[6,7]].map(([top,bottom]) => ({top,bottom})));
  assert.deepEqual(rows.map(r => [r.col,r.totalCols]), [[0,3],[1,3],[2,3],[0,3],[0,1]]);
})
