import { useEffect, useState } from 'react';
import { Footer } from './components/layout/Footer.tsx';
import { MobileNav } from './components/layout/MobileNav.tsx';
import { Navbar } from './components/layout/Navbar.tsx';
import { NotificationToasts } from './components/match/NotificationBell.tsx';
import { OfflineIndicator } from './components/pwa/OfflineIndicator.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { NotificationsProvider } from './context/NotificationsContext.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { AskAiPage } from './pages/AskAiPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { CommentaryPage } from './pages/CommentaryPage.tsx';
import { FanChatPage } from './pages/FanChatPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LeaderboardPage } from './pages/LeaderboardPage.tsx';
import { LiveMatchPage } from './pages/LiveMatchPage.tsx';
import { PredictionsPage } from './pages/PredictionsPage.tsx';
import type { AppPage } from './types/navigation.ts';

const VALID_PAGES = new Set<AppPage>([
  'home',
  'auth',
  'live',
  'commentary',
  'predictions',
  'leaderboard',
  'chat',
  'ask',
  'admin',
]);

function readPageFromHash(): AppPage {
  if (typeof window === 'undefined') return 'home';
  const raw = window.location.hash.replace(/^#\/?/, '').trim() as AppPage;
  return VALID_PAGES.has(raw) ? raw : 'home';
}

export default function App() {
  const [activePage, setActivePage] = useState<AppPage>(() => readPageFromHash());

  useEffect(() => {
    const handleHashChange = () => {
      setActivePage(readPageFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const handleNavigate = (page: AppPage) => {
    setActivePage(page);
    window.location.hash = page === 'home' ? '' : `#/${page}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderPage = () => {
    switch (activePage) {
      case 'auth':
        return <AuthPage onNavigate={handleNavigate} />;
      case 'live':
        return <LiveMatchPage onNavigate={handleNavigate} />;
      case 'commentary':
        return <CommentaryPage onNavigate={handleNavigate} />;
      case 'predictions':
        return <PredictionsPage onNavigate={handleNavigate} />;
      case 'leaderboard':
        return <LeaderboardPage onNavigate={handleNavigate} />;
      case 'chat':
        return <FanChatPage onNavigate={handleNavigate} />;
      case 'ask':
        return <AskAiPage onNavigate={handleNavigate} />;
      case 'admin':
        return <AdminPage onNavigate={handleNavigate} />;
      case 'home':
      default:
        return <HomePage onNavigate={handleNavigate} />;
    }
  };

  return (
    <AuthProvider>
      <NotificationsProvider>
        <div className="flex min-h-screen flex-col bg-[#08101E] text-slate-100">
          <Navbar activePage={activePage} onNavigate={handleNavigate} />
          <NotificationToasts />
          <main className="flex-1">{renderPage()}</main>
          <Footer onNavigate={handleNavigate} />
          <MobileNav activePage={activePage} onNavigate={handleNavigate} />
          <OfflineIndicator />
        </div>
      </NotificationsProvider>
    </AuthProvider>
  );
}
