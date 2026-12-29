import { useState } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Moon, Heart, ChartNoAxesCombined } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { hoursBetween, keyDay } from '@/lib/life';
import Reflection from './Reflection';
import Focus from './Focus';

function Night({date,entry,last,started,setStarted}) {
  const client = useQueryClient();
  const valid = started && Date.now() >= started && Date.now()-started < 20*3600000;
  const [start,setStart] = useState(valid ? format(started,'HH:mm') : last?.sleep_time || '23:00');
  const [end,setEnd] = useState(valid ? format(new Date(),'HH:mm') : last?.wake_time || '07:00');
  const hours = hoursBetween(start,end);
  const save = useMutation({
    mutationFn:async () => {
      if(keyDay(new Date())!==date) throw new Error('Date changed. Reopen Sleep.');
      const data = {date,wakeDate:date,hours,sleep_time:start,wake_time:end,source:'confirmed'};
      const found = (await base44.entities.Sleep.filter({date}))[0];
      if(found && found.id!==entry?.id) throw new Error('Sleep already logged. Check Progress before editing.');
      return found ? base44.entities.Sleep.update(found.id,data) : base44.entities.Sleep.create(data);
    },
    onSuccess:async()=>{setStarted(null); await client.invalidateQueries({queryKey:['sleep']});toast.success('Sleep saved.');},
    onError:e=>toast.error(e.message),
  });
  return <div>
    <h3>{entry?'Sleep recorded':'Last night'}</h3>
    <small>{valid?'Bedtime marked. Check your wake time before saving.':entry?'Edit your sleep in Progress → Sleep.':last?'Use your last recorded times? Confirm or adjust.':'Check these suggested times before saving.'}</small>
    {!entry && <>
      <div className="night-times">
        <label>Bedtime<input type="time" value={start} onChange={e=>setStart(e.target.value)}/></label>
        <label>Woke today<input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></label>
      </div>
      <button className="life-primary w-full" disabled={save.isPending || !hours || hours>20} onClick={()=>save.mutate()}>
        {hours && hours<=20 ? 'Save '+Math.floor(hours)+'h '+Math.round(hours%1*60)+'m' : 'Check times'}
      </button>
    </>}
    <div className="life-row">
      <button disabled={save.isPending} onClick={()=>setStarted(started?null:Date.now())}>{started?'Cancel bedtime':'Going to bed now'}</button>
      {started && <small>Started {format(started,'EEE HH:mm')}</small>}
    </div>
    <small>Mark bedtime once, then confirm when you wake. The timer stays on this device.</small>
  </div>;
}

export default function DailyTools({date}) {
  const {user} = useAuth();
  const id = user?.id;
  const [tab,setTab] = useState('');
  const key = 'bedtime:'+id;
  const [started,change] = useState(()=>{try{return Number(localStorage.getItem(key)) || null;}catch{return null;}});
  function setStarted(value) {
    try {
      if(value) localStorage.setItem(key,String(value)); else localStorage.removeItem(key);
      change(value); setTab('');
    } catch {toast.error('Could not update bedtime on this device.');}
  }
  const {data:sleep=[],isLoading} = useQuery({queryKey:['sleep',user?.email],enabled:!!id,
    queryFn:()=>base44.entities.Sleep.filter({created_by:user.email},'-date',100)});
  const {data:checks=[],isLoading:loadingChecks} = useQuery({queryKey:['checkins',id],enabled:!!id,
    queryFn:()=>base44.entities.CheckIn.filter({},'-date',90)});
  const night = sleep.find(s=>(s.wakeDate || s.date)===date);
  const check = checks.find(c=>c.date===date);
  function open(name) { setTab(t=>t===name?'':name); }
  return <section className="surface-card dashboard-focus life">
    <Focus/>
    <div className="quick-tools">
      <button className={!night || started ? 'sleep-prompt' : ''} onClick={()=>open('night')} aria-expanded={tab==='night'}><Moon size={17}/>{started?'Wake up':night?'Sleep ✓':'Log sleep'}</button>
      <button onClick={()=>open('mind')} aria-expanded={tab==='mind'}><Heart size={17}/>{check?'Reflect':'Check-in'}</button>
      <Link to="/Progress"><ChartNoAxesCombined size={17}/>Review</Link>
    </div>
    {tab==='night' && !isLoading && <Night key={date} {...{date,entry:night,last:sleep[0],started,setStarted}}/>}
    {tab==='mind' && !loadingChecks && <Reflection key={id} {...{id,date,entry:check,history:checks}}/>}
  </section>;
}
