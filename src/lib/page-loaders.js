// A slow page download must never suspend the navigation shell.
export const pageLoaders = {
  Admin: () => import('../pages/Admin'),
  Calendar: () => import('../pages/Calendar'),
  DayTracker: () => import('../pages/DayTracker'),
  Chat: () => import('../pages/Chat'),
  Dashboard: () => import('../pages/Dashboard'),
  Financials: () => import('../pages/Financials'),
  Gym: () => import('../pages/Gym'),
  Habits: () => import('../pages/Habits'),
  Onboarding: () => import('../pages/Onboarding'),
  Pomodoro: () => import('../pages/Pomodoro'),
  Progress: () => import('../pages/Progress'),
  Projects: () => import('../pages/Projects'),
  Settings: () => import('../pages/Settings'),
};

export function preloadPage(page) {
  pageLoaders[page]?.().catch(() => {});
}
