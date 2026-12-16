import { Toaster } from "@/components/ui/toaster"
import { runCleanup } from '@/api/supabaseDB'
import { QueryClientProvider } from '@tanstack/react-query'
import { Component, Suspense, useEffect } from 'react'
import { Toaster as SonnerToaster } from 'sonner'
import { cleanupStorage } from '@/components/daytracker/storage'
import { queryClientInstance } from '@/lib/query-client'
import NavigationTracker from '@/lib/NavigationTracker'
import { pagesConfig } from './pages.config'
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import Login from './pages/Login';
import { Loader2 } from 'lucide-react';

const { Pages, Layout, mainPage } = pagesConfig;
const mainPageKey = mainPage ?? Object.keys(Pages)[0];
const MainPage = mainPageKey ? Pages[mainPageKey] : () => null;

class PageErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) return (
      <div className="app-page">
        <div className="surface-card p-6" role="alert">
          <h1 className="text-xl mb-2">This page couldn’t load</h1>
          <p className="text-slate-600 mb-4">You can still use navigation. Check your connection, then reload to try again.</p>
          <button className="primary-control" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </div>
    );
    return this.props.children;
  }
}

function PageLoading() {
  return <div className="app-page" role="status" aria-label="Loading page"><div className="page-skeleton"><div /><div /><div /></div><span className="sr-only">Loading page. Navigation is available.</span></div>;
}

// Runs cleanup once per login session for the current user
function CleanupRunner() {
  const { isAuthenticated } = useAuth();
  useEffect(() => {
    if (isAuthenticated) runCleanup().catch(e => console.warn('[cleanup]', e));
  }, [isAuthenticated]);
  return null;
}

// Wraps protected routes — redirects to /Login if not authenticated
const AuthenticatedApp = () => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const { pathname } = useLocation();
  const currentPageName = Object.keys(Pages).find(page => pathname.toLowerCase() === `/${page.toLowerCase()}`) || (pathname === '/' ? mainPageKey : 'Page not found');

  useEffect(() => () => cleanupStorage(), [user?.id]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[hsl(220,14%,97%)]">
        <Loader2 className="w-5 h-5 animate-spin text-[hsl(211,100%,50%)]" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/Login" replace />;
  }

  return (
    <Layout currentPageName={currentPageName}>
      <PageErrorBoundary key={pathname}>
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<MainPage />} />
            {Object.entries(Pages).map(([path, Page]) => (
              <Route key={path} path={`/${path}`} element={<Page />} />
            ))}
            <Route path="*" element={<PageNotFound />} />
          </Routes>
        </Suspense>
      </PageErrorBoundary>
    </Layout>
  );
};

function App() {
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <NavigationTracker />
          <CleanupRunner />
          <Routes>
            {/* Public route — no layout */}
            <Route path="/Login" element={<LoginOrRedirect />} />
            {/* All other routes — protected */}
            <Route path="/*" element={<AuthenticatedApp />} />
          </Routes>
        </Router>
        <Toaster />
        <SonnerToaster position="top-center" richColors closeButton />
      </QueryClientProvider>
    </AuthProvider>
  );
}

// If already logged in, redirect away from login page
function LoginOrRedirect() {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
    </div>
  );
  if (isAuthenticated) return <Navigate to="/" replace />;
  return <Login />;
}

export default App;
