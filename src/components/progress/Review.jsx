import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { supabaseStorage } from '@/api/supabaseStorage';
import { getUserPrefix } from '@/lib/userStore';
import { records, summarize, patterns, lastWeek } from '@/lib/life';
import { readFocus } from '../Focus';

function read(key) {
  try {
    const name = getUserPrefix()+key;
    return JSON.parse(supabaseStorage.getItem(name) || localStorage.getItem(name)) || {};
  } catch { return {}; }
}

const metrics = [
  ['done','Tasks',''],['minutes','Focus',' min'],['sleep','Sleep',' h'],['mood','Mood',' / 5'],['stress','Stress',' / 5'],
];

export default function Review({user,sleep,completions,todos}) {
  const [offset,setOffset] = useState(0);
  const [foodName,setFoodName] = useState('');
  const [,refresh] = useState(0);
  useEffect(()=>{
    const update = ()=>refresh(n=>n+1);
    const events = ['supabase-storage-ready','focus-change','focus','storage'];
    const timer = setInterval(update,60000);
    events.forEach(event=>window.addEventListener(event,update));
    return ()=>{ clearInterval(timer); events.forEach(event=>window.removeEventListener(event,update)); };
  },[]);
  const history = completions;
  const {data:checks=[]} = useQuery({queryKey:['checkins',user?.id],enabled:!!user?.id,
    queryFn:()=>base44.entities.CheckIn.filter({},'-date',90)});
  const now = new Date();
  const dates = lastWeek(now,offset);
  const money = read('accountable_financials_v2');
  const days = records({sleep,checks,completions:history,todos,gym:read('gym_tracker_v1'),food:read('gym_nutrition_v1'),money,focus:readFocus(user?.id).history});
  const current = summarize(days,dates);
  const previous = summarize(days,lastWeek(now,offset+1));
  const insights = patterns(days,now,foodName);
  const timeSlots = Array(6).fill(0);
  for (const c of history) {
    if (!dates.includes(c.completed_date) || !/^\d\d:\d\d/.test(c.completed_at)) continue;
    const slot = Math.floor(Number(c.completed_at.slice(0,2))/4);
    if(slot<6) timeSlots[slot]++;
  }
  const peak = timeSlots.indexOf(Math.max(...timeSlots));
  const label = d=>format(parseISO(d),'MMM d');
  const suggestions = [
    countsFor('sleep') >= 3 && current.sleep !== null && previous.sleep !== null && current.sleep < previous.sleep-.5 &&
      'Your logged sleep averaged '+(previous.sleep-current.sleep).toFixed(1)+' hours less than last week. What changed in your evenings?',
    countsFor('stress') >= 3 && current.stress >= 4 &&
      'Your average reported stress was high. Is there one commitment you could lighten?',
    current.minutes > 0 && 'You protected '+current.minutes+' focused minutes. Which session would you repeat?',
    countsFor('gym') > 0 && 'You logged gym sets on '+countsFor('gym')+' days. Which time worked best?',
  ].filter(Boolean);
  function countsFor(key) { return dates.filter(d=>days[d]?.[key]).length; }
  const counts = current.balance.map(r=>r.days.filter(Boolean).length);
  const best = counts.indexOf(Math.max(...counts));
  return <div className="life review">
    <section className="surface-card">
      <div className="life-row">
        <button aria-label="Previous week" disabled={offset>=7} onClick={()=>setOffset(offset+1)}><ChevronLeft/></button>
        <div className="text-center"><h2>Weekly review</h2><small>{label(dates[0])} – {label(dates[6])}</small></div>
        <button aria-label="Next week" disabled={!offset} onClick={()=>setOffset(offset-1)}><ChevronRight/></button>
      </div>
      <p className="review-summary">{counts[best] ? current.balance[best].name+' showed up most often in your logs ('+counts[best]+' of 7 days). ' : 'Your first review will fill in as you log things. '}
        {timeSlots[peak]>=3 ? 'Your busiest completion window was '+peak*4+':00–'+(peak+1)*4+':00. Try protecting a focus block there.' :
          current.done ? 'Which completed task mattered most? Give its next step a place in your calendar.' : 'Pick one small action for the week ahead.'}</p>
      {suggestions.length>0 && <p className="review-summary">{suggestions[0]}</p>}
      <div className="week-metrics">{metrics.map(([key,title,unit])=><div key={key}>
        <small>{title}</small><strong>{current[key]===null?'—':current[key]+unit}</strong>
        <small>{previous[key]===null?'No prior log':'Prior '+previous[key]+unit}</small>
      </div>)}</div>
      <small>Refreshes Sundays. Sleep and ratings are averages of logged entries. Focus uses completed sessions on this device.</small>
    </section>
    <section className="surface-card">
      <h2>Life balance</h2><small>Days with a record. Blank days may simply be unlogged.</small>
      <div className="balance-grid">
        <span/>{dates.map(d=><span key={d}>{format(parseISO(d),'EEEEE')}</span>)}<span/>
        {current.balance.map(({name,days},i)=><div className="contents" key={name}>
          <strong>{name}</strong>{days.map((filled,j)=><i key={j} title={label(dates[j])+(filled?' · logged':' · no record')}
            style={{background:filled?['#6256d6','#12855c','#0075db','#bc6610','#ce336c','#087e97'][i]:'#eef1f6'}}/>)}
          <span>{counts[i]}/7</span>
        </div>)}
      </div>
    </section>
    <section className="surface-card">
      <h2>Patterns</h2>
      <small>Last 56 complete days · At least 5 logged days per group. These are averages and possible connections, never proof of cause. Missing logs can skew results.</small>
      <input aria-label="Food to compare" value={foodName} onChange={e=>setFoodName(e.target.value)} placeholder="Compare mood by food, e.g. coffee"/>
      {insights.map(r=><article key={r.label}>
        <strong>{r.label}</strong>
        <p>{r.a} ({r.n} days) vs {r.b} ({r.m} days) · {r.unit} {r.unit.startsWith('one-time') && (money.currency || 'EUR')}</p>
      </article>)}
      {foodName.trim() && !insights.some(i=>i.label.startsWith('Meals')) && <p>Need five days each with and without this food in your meal logs, with mood recorded on those days.</p>}
      {!insights.length && !foodName.trim() && <p>Keep logging as usual. Sleep, activity, stress, food and mood comparisons appear as enough records overlap.</p>}
    </section>
  </div>;
}
