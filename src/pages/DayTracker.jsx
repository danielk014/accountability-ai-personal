import { lazy, Suspense, useState, useEffect } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { bootstrapStorage, isStorageReady } from '@/components/daytracker/storage';
import DailyView from '@/components/daytracker/DailyView';
import { useViewPreference } from '@/lib/useViewPreference';
import '@/components/daytracker/daytracker.css';

const TABS = ['Schedule', 'Chapters', 'Projects', 'Notes', 'Lessons', 'People', 'Nutrition', 'Coach'];
const GoalsView = lazy(() => import('@/components/daytracker/GoalsView'));
const ProjectsView = lazy(() => import('@/components/daytracker/ProjectsView'));
const NotesView = lazy(() => import('@/components/daytracker/NotesView'));
const CoachView = lazy(() => import('@/components/daytracker/CoachView'));
const NutritionView = lazy(() => import('@/components/daytracker/NutritionView'));
const LifeLessonsView = lazy(() => import('@/components/daytracker/LifeLessonsView'));
const HumansView = lazy(() => import('@/components/daytracker/HumansView'));

export default function DayTracker() {
  const { user } = useAuth();
  const [dataReady, setDataReady] = useState(() => isStorageReady(user?.id));
  const [syncError, setSyncError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [tab, setTab] = useViewPreference('planner-section', 'Schedule', value => TABS.includes(value));
  const [selectedDate, setSelectedDate] = useState(null);
  const [scheduleView, setScheduleView] = useState('day');

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    setSyncError(null);
    bootstrapStorage(user.id).then(() => {
      if (!cancelled) setDataReady(true);
    }).catch(() => {
      if (!cancelled) setSyncError('Your planner could not sync. Check your connection and try again.');
    });
    return () => { cancelled = true; };
  }, [user?.id, retry]);

  if (!dataReady) {
    return (
      <div className="app-page">
        <div className="page-heading"><p className="eyebrow">ONE DAY AT A TIME</p><h1>Your daily plan</h1><p>A clear place for your time, tasks, and ideas.</p></div>
        <div className="surface-card p-6" role={syncError ? 'alert' : 'status'}>
          {syncError || 'Syncing your planner for this session…'}
          {syncError && <button className="primary-control mt-4 block" onClick={() => setRetry(value => value + 1)}>Try again</button>}
        </div>
      </div>
    );
  }

  function handleDaySelect(date) {
    setSelectedDate(date);
    setScheduleView('day');
    setTab('Schedule');
  }

  return (
    <div className="day-tracker-root">
      <div className="dt-app">
        <div className="page-heading"><p className="eyebrow">ONE DAY AT A TIME</p><h1>Your daily plan</h1><p>A clear place for your time, tasks, and ideas.</p></div>
        <nav className="tabs" aria-label="Planner sections">
          {TABS.map(t => (
            <button
              key={t}
              className={`tab ${tab === t ? 'active' : ''}`}
              aria-pressed={tab === t}
              onClick={() => { setTab(t); if (t !== 'Schedule') setSelectedDate(null); }}
            >
              {t}
            </button>
          ))}
        </nav>

        <div className="content">
          <Suspense fallback={<div className="surface-card p-6" role="status">Loading {tab.toLowerCase()}…</div>}>
          {tab === 'Schedule' && <DailyView overrideDate={selectedDate} scheduleView={scheduleView} onViewChange={setScheduleView} onDaySelect={handleDaySelect} />}
          {tab === 'Chapters' && <GoalsView />}
          {tab === 'Projects' && <ProjectsView />}
          {tab === 'Notes' && <NotesView />}
          {tab === 'Lessons' && <LifeLessonsView />}
          {tab === 'People' && <HumansView />}
          {tab === 'Nutrition' && <NutritionView />}
          {tab === 'Coach' && <CoachView />}
          </Suspense>
        </div>
      </div>
    </div>
  );
}
