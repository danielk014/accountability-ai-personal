import { useState } from 'react';
import { getDateStr, getDayStats, loadBlocks } from './storage';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

import { blocksForDay } from './schedule';

function CalendarView({ onDaySelect, tasks = [], initialDate, onNavigate }) {
  const today = getDateStr();
  const [viewDate, setViewDate] = useState(initialDate || new Date());

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();

  const firstDay = new Date(year, month, 1);
  let startDow = firstDay.getDay() - 1;
  if (startDow < 0) startDow = 6;

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];

  for (let i = 0; i < startDow; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const stats = getDayStats(dateStr);
    const blocks = loadBlocks(dateStr);
    const sleepHours = blocks
      .filter(b => b.blockCategory === 'sleep')
      .reduce((sum, b) => sum + (b.endHour - b.startHour), 0);
    const workHours = blocks
      .filter(b => b.blockCategory === 'work')
      .reduce((sum, b) => sum + (b.endHour - b.startHour), 0);
    const totalLogged = blocks.reduce((sum, b) => sum + (b.endHour - b.startHour), 0);
    cells.push({ events: blocksForDay(tasks, dateStr, blocks).sort((a,b) => Number(!!b.text?.includes('🎂')) - Number(!!a.text?.includes('🎂'))), day: d, dateStr, ...stats, isToday: dateStr === today, sleepHours, workHours, totalLogged });
  }

  function shiftMonth(delta) {
    const d = new Date(year, month + delta, 1);
    setViewDate(d);
    onNavigate?.(d);
  }

  function goToday() {
    const now = new Date();
    setViewDate(now);
    onNavigate?.(now);
  }

  return (
    <div>
      <div className="cal-header">
        <button className="cal-nav-btn" onClick={() => shiftMonth(-1)}>&larr;</button>
        <div className="cal-title">
          <span className="cal-month">{MONTH_NAMES[month]}</span>
          <span className="cal-year">{year}</span>
        </div>
        <button className="cal-nav-btn" onClick={() => shiftMonth(1)}>&rarr;</button>
      </div>

      <button className="cal-today-btn" onClick={goToday}>Today</button>

      <div className="cal-grid">
        {DAY_NAMES.map(d => (
          <div key={d} className="cal-day-name">{d}</div>
        ))}

        {cells.map((cell, i) => {
          if (!cell) return <div key={`empty-${i}`} className="cal-cell empty" />;

          const hasLogs = cell.logged > 0 || cell.totalLogged > 0;
          const energyLevel = cell.avgEnergy > 0 ? Math.round(cell.avgEnergy) : 0;

          return (
            <div
              key={cell.dateStr} role="button" tabIndex={0}
              onKeyDown={e => { if (['Enter',' '].includes(e.key)) { e.preventDefault(); onDaySelect(cell.dateStr); } }}
              title={cell.events.map(event => event.text).join(', ')}
              className={`cal-cell ${cell.isToday ? 'today' : ''} ${hasLogs ? 'has-logs' : ''}`}
              onClick={() => onDaySelect(cell.dateStr)}
            >
              <span className="cal-day-num">{cell.day}</span>
              {cell.events.length > 0 && <div className="calendar-events">
                {cell.events.slice(0, 2).map(event => <span key={event.id} style={{'--event': event.color}}>{event.text}</span>)}
                {cell.events.length > 2 && <small>+{cell.events.length - 2}</small>}
              </div>}
              {hasLogs && (
                <div className="cal-cell-info">
                  {cell.sleepHours > 0 && (
                    <span className="cal-cell-stat cal-cell-sleep">{cell.sleepHours}h sleep</span>
                  )}
                  {cell.workHours > 0 && (
                    <span className="cal-cell-stat cal-cell-work">{cell.workHours}h work</span>
                  )}
                  <span className="cal-cell-hours">{cell.totalLogged || cell.logged}h logged</span>
                  {energyLevel > 0 && (
                    <div className="cal-cell-energy">
                      {[1,2,3,4,5].map(i => (
                        <span key={i} className={`cal-energy-pip ${i <= energyLevel ? 'filled' : ''}`} />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default CalendarView;
