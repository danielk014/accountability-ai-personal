import { useState, useEffect } from 'react';
import { Timer, Play, Pause, RotateCcw, SkipForward, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { keyDay } from '@/lib/life';

const names = {focus:'Focus', short:'Short break', long:'Long break'};
const initial = {mode:'focus', durations:{focus:25,short:5,long:15}, seconds:1500, sessions:0, history:{}};
const key = id => 'focus:v2:' + id;
export function readFocus(id) {
  try { return JSON.parse(localStorage.getItem(key(id))) || initial; } catch { return initial; }
}
function write(id, state) {
  try {
    localStorage.setItem(key(id), JSON.stringify(state));
    window.dispatchEvent(new Event('focus-change'));
  } catch { toast.error('Allow browser storage to use the timer.'); }
}

export function finish(state) {
  const next = {...state, seconds:0, until:null};
  if (state.mode === 'focus' && state.until) {
    const date = keyDay(new Date(state.until));
    next.sessions++;
    next.history = {...state.history, [date]:(state.history[date] || 0) + state.durations.focus};
  }
  return next;
}

// Mounted in the shared shell so leaving Home never pauses the timer.
export function FocusClock({id}) {
  useEffect(() => {
    if (!id) return;
    function tick() {
      const current = readFocus(id);
      if (!current.until || current.until > Date.now()) return;
      write(id,finish(current));
      toast.success(current.mode === 'focus' ? 'Focus complete. Take a break.' : 'Break complete.');
      try {
        const audio = new AudioContext();
        const bell = audio.createOscillator();
        const gain = audio.createGain();
        gain.gain.setValueAtTime(.12,audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.8);
        bell.connect(gain).connect(audio.destination);
        bell.start();
        bell.stop(audio.currentTime+.8);
        bell.onended = () => audio.close();
      } catch { /* Audio may require a user gesture. */ }
    }
    tick();
    const timer = setInterval(tick,1000);
    document.addEventListener('visibilitychange',tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange',tick); };
  },[id]);
  return null;
}

export default function Focus({expanded=false}) {
  const {user} = useAuth();
  const id = user?.id;
  const [open,setOpen] = useState(expanded);
  const [,refresh] = useState(0);
  const state = readFocus(id);
  const {mode, durations, until, sessions} = state;
  const remaining = until ? Math.max(0,Math.ceil((until-Date.now())/1000)) : state.seconds;
  const time = [Math.floor(remaining/60),remaining%60].map(n=>String(n).padStart(2,'0')).join(':');
  useEffect(() => {
    const update = () => refresh(n=>n+1);
    const interval = until && setInterval(update,500);
    window.addEventListener('focus-change',update);
    window.addEventListener('storage',update);
    return () => { clearInterval(interval); window.removeEventListener('focus-change',update); window.removeEventListener('storage',update); };
  },[until]);
  function reset(nextMode=mode, minutes=durations[nextMode]) {
    write(id,{...state,mode:nextMode,until:null,seconds:minutes*60,durations:{...durations,[nextMode]:minutes}});
  }
  function toggle() {
    const seconds = remaining || durations[mode]*60;
    write(id,{...state,seconds,until:until ? null : Date.now()+seconds*1000});
  }
  const action = until ? 'Pause' : remaining && remaining < durations[mode]*60 ? 'Resume' : 'Start';
  return <section className="focus-panel">
    <div className="life-row">
      <button className="focus-title" aria-expanded={open} onClick={()=>setOpen(!open)}><Timer size={19}/>{names[mode]}<ChevronDown size={15}/></button>
      <strong className="focus-time">{time}</strong>
      <button className="life-primary" disabled={!id} onClick={toggle}>{until?<Pause size={15}/>:<Play size={15}/>} {action}</button>
    </div>
    <progress aria-label="Session progress" value={durations[mode]*60-remaining} max={durations[mode]*60}/>
    {open && <>
      <div className="life-tabs">{Object.entries(names).map(([k,label])=><button key={k} aria-pressed={mode===k} onClick={()=>{if(mode!==k) reset(k);}}>{label}</button>)}</div>
      <div className="life-row">
        <label>Minutes <select disabled={!!until} value={durations[mode]} onChange={e=>reset(mode,+e.target.value)}>{Array.from({length:90},(_,i)=><option key={i}>{i+1}</option>)}</select></label>
        <button onClick={()=>reset()} aria-label="Reset timer"><RotateCcw size={18}/></button>
        <button onClick={()=>reset(mode==='focus' ? sessions && sessions%4===0 ? 'long':'short':'focus')}><SkipForward size={18}/> Next</button>
      </div>
      <small>{state.history[keyDay(new Date())] || 0} min focused today on this device</small>
    </>}
  </section>;
}
