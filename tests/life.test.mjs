import test from 'node:test';
import assert from 'node:assert/strict';
import { lastWeek, records, patterns, hoursBetween, summarize } from '../src/lib/life.js';

test('review opens on Sunday for seven complete local dates, even across a year',()=>{
  const now = new Date(2026,0,4,0,5);
  const dates = lastWeek(now);
  assert.equal(dates[0],'2025-12-28');
  assert.equal(dates.at(-1),'2026-01-03');
  assert.equal(lastWeek(now,1).at(-1),'2025-12-27');
});

test('overnight and after-midnight sleep with exact minutes',()=>{
  assert.equal(hoursBetween('22:45','06:15'),7.5);
  assert.equal(hoursBetween('01:30','09:15'),7.75);
  assert.equal(hoursBetween('08:15','08:15'),0);
});

test('review ignores undated history, future spending and missing moods',()=>{
  const date='2026-02-01';
  const days = records({sleep:[{date,hours:8}],checks:[{date,mood:3}],completions:[{completed_date:date}],
    todos:[{is_done:true,created_at:date}],gym:{workout_days:[{exercises:[{sets:[{}, {date}]}]}]},
    food:{logs:[{date,foods:[{name:'Rice'}]}]},money:{one_time_expenses:[{month:'2026-02',amount:3},{month:'2026-02',day:1,amount:4}]},focus:{[date]:25}});
  const week=summarize(days,lastWeek(new Date(2026,1,8)));
  assert.equal(week.done,1);
  assert.equal(week.sleep,8);
  assert.equal(week.mood,3);
  assert.equal(week.stress,null);
  assert.equal(week.minutes,25);
  assert.equal(days[date].spent,4);
  assert.ok(week.balance.every(row=>row.days.filter(Boolean).length===1));
});

test('food comparison needs mood and five logged days on both sides',()=>{
  const now=new Date(2026,0,20);
  const days={};
  for(let i=10;i<20;i++) days['2026-01-'+i]={foods:[i<15?'iced coffee':'tea'], mood:i<15?4:2};
  const result=patterns(days,now,' Coffee ');
  assert.equal(result.length,1);
  assert.deepEqual([result[0].a,result[0].b,result[0].n,result[0].m],[4,2,5,5]);
  delete days['2026-01-10'].mood;
  assert.equal(patterns(days,now,'coffee').length,0);
});
