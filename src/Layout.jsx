import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutDashboard, MessageCircle, BarChart3, User, Wallet, FolderKanban, Dumbbell, Settings, CalendarDays, MoreHorizontal, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/AuthContext';
import { checkReminders, getUnreadCount, clearUnread } from '@/lib/reminderEngine';
import { preloadPage } from '@/lib/page-loaders';

import { FocusClock } from '@/components/Focus';
import '@/life.css';

const FloatingChatBubble = lazy(() => import('@/components/chat/FloatingChatBubble'));
const navItems = [
  { name: 'Overview', mobile: 'Today', icon: LayoutDashboard, page: 'Dashboard' },
  { name: 'Day Tracker', mobile: 'Plan', icon: CalendarDays, page: 'DayTracker' },
  { name: 'Financials', mobile: 'Money', icon: Wallet, page: 'Financials' },
  { name: 'Gym', mobile: 'Gym', icon: Dumbbell, page: 'Gym' },
  { name: 'Projects', icon: FolderKanban, page: 'Projects' },
  { name: 'Progress', icon: BarChart3, page: 'Progress' },
  { name: 'AI Coach', icon: MessageCircle, page: 'Chat' },
  { name: 'Settings', icon: Settings, page: 'Settings' },
];

export default function Layout({ children, currentPageName }) {
  const { user } = useAuth();
  const [unread, setUnread] = useState(getUnreadCount);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);
  const moreButtonRef = useRef(null);
  const page = navItems.find(item => item.page === currentPageName);

  useEffect(() => {
    const tick = () => { if (document.visibilityState !== 'hidden') checkReminders(); };
    tick();
    const interval = setInterval(tick, 30_000);
    const handler = event => setUnread(event.detail?.count ?? getUnreadCount());
    window.addEventListener('unread-changed', handler);
    return () => { clearInterval(interval); window.removeEventListener('unread-changed', handler); };
  }, []);

  useEffect(() => {
    setMoreOpen(false);
    if (currentPageName === 'Chat') { clearUnread(); setUnread(0); }
  }, [currentPageName]);

  useEffect(() => {
    if (!moreOpen) return;
    moreRef.current?.querySelector('a')?.focus({ preventScroll: true });
    const closeOutside = event => {
      if (!moreRef.current?.contains(event.target) && !moreButtonRef.current?.contains(event.target)) setMoreOpen(false);
    };
    const escape = event => {
      if (event.key === 'Escape') { setMoreOpen(false); moreButtonRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', escape); };
  }, [moreOpen]);

  const navLink = (item, mobile = false) => (
    <Link key={item.page} to={'/' + item.page} onClick={() => setMoreOpen(false)}
      onPointerEnter={() => preloadPage(item.page)} onFocus={() => preloadPage(item.page)} onPointerDown={() => preloadPage(item.page)}
      data-page={item.page}
      aria-current={currentPageName === item.page ? 'page' : undefined}
      className={cn(mobile ? 'mobile-nav-link' : 'sidebar-link', currentPageName === item.page && 'is-active')}>
      <span className="relative"><item.icon size={mobile ? 22 : 20} strokeWidth={1.8} />
        {item.page === 'Chat' && unread > 0 && <span className="nav-badge">{unread > 9 ? '9+' : unread}</span>}
      </span>
      <span>{mobile ? item.mobile : item.name}</span>
    </Link>
  );

  return (
    <div className="app-shell">
      <FocusClock id={user?.id}/>
      <a href="#main-content" className="skip-link">Skip to content</a>
      <aside className="app-sidebar">
        <Link to="/Dashboard" className="app-brand"><span className="brand-mark"><Check size={23} strokeWidth={3} /></span>Accountable<span className="brand-dot">.</span></Link>
        <p className="nav-section-label">YOUR WORKSPACE</p>
        <nav aria-label="Main navigation" className="sidebar-nav">{navItems.slice(0, 7).map(item => navLink(item))}</nav>
        <div className="sidebar-footer">
          {navLink(navItems[7])}
          <div className="sidebar-profile"><span className="profile-avatar"><User size={19} /></span><div className="min-w-0"><p className="truncate font-semibold">{user?.full_name || 'Your workspace'}</p><p className="text-xs text-slate-500 truncate">A little better, every day.</p></div></div>
        </div>
      </aside>
      <div className="app-workspace">
        <header className="app-topbar">
          <Link to="/Dashboard" className="mobile-brand" aria-label="Accountable home"><span className="brand-mark"><Check size={20} strokeWidth={3} /></span></Link>
          <span className="topbar-title" aria-live="polite">{page?.name || currentPageName}</span>
          <span className="topbar-caption">Make room for what matters.</span>
          <Link to="/Settings" className="profile-avatar" aria-label="Account settings"><User size={19} /></Link>
        </header>
        <main id="main-content" className={cn('app-main', currentPageName === 'Chat' && 'app-main-chat')} tabIndex={-1}>{children}</main>
      </div>
      {moreOpen && <div ref={moreRef} id="more-navigation" className="more-navigation">
        <div className="flex items-center justify-between pl-3 mb-1"><h2 className="text-base font-semibold">Your workspace</h2><button className="icon-control" aria-label="Close more navigation" onClick={() => { setMoreOpen(false); moreButtonRef.current?.focus(); }}><X size={20} /></button></div>
        <nav aria-label="More pages">{navItems.slice(4).map(item => navLink(item))}</nav>
      </div>}
      <nav className="mobile-navigation" aria-label="Mobile navigation">
        {navItems.slice(0, 4).map(item => navLink(item, true))}
        <button ref={moreButtonRef} className={cn('mobile-nav-link', (moreOpen || navItems.slice(4).some(item => item.page === currentPageName)) && 'is-active')}
          aria-expanded={moreOpen} aria-controls="more-navigation" onClick={() => setMoreOpen(open => !open)}>
          <MoreHorizontal size={22} /><span>More</span>
        </button>
      </nav>
      <Suspense fallback={null}><FloatingChatBubble currentPageName={currentPageName} /></Suspense>
    </div>
  );
}
