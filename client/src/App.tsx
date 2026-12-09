import { useEffect, useState } from 'react';
import { api, onUnauthorized } from './lib/api';
import { LiveProvider } from './lib/live';
import { useRoute } from './lib/hooks';
import { FeedbackProvider } from './components/feedback';
import { UploadProvider } from './components/uploads';
import { Spinner } from './components/ui';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { FilesPage } from './pages/Files';
import { TransfersPage } from './pages/Transfers';
import { DevicesPage } from './pages/Devices';
import { ActivityPage } from './pages/Activity';
import { SettingsPage } from './pages/Settings';

type AuthState = 'loading' | 'login' | 'ready' | 'unreachable';

export default function App() {
  const [auth, setAuth] = useState<AuthState>('loading');

  const check = () =>
    api.get<{ protectionEnabled: boolean; authenticated: boolean }>('/api/auth/status').then(
      (s) => setAuth(s.authenticated ? 'ready' : 'login'),
      () => setAuth('unreachable'),
    );

  useEffect(() => {
    onUnauthorized(() => setAuth('login'));
    void check();
  }, []);

  return (
    <FeedbackProvider>
      {auth === 'loading' && (
        <div className="flex h-full items-center justify-center text-muted">
          <Spinner size={28} />
        </div>
      )}
      {auth === 'unreachable' && (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <h1 className="text-xl font-semibold text-navy">Cannot reach the LANSHARE server</h1>
          <p className="max-w-md text-muted">Check that the server laptop is on, the server is running, and this laptop is connected to the switch.</p>
          <button className="rounded-md bg-action px-4 py-2 font-medium text-white hover:bg-action-600" onClick={() => void check()}>
            Try again
          </button>
        </div>
      )}
      {auth === 'login' && <Login onSuccess={() => setAuth('ready')} />}
      {auth === 'ready' && (
        <LiveProvider>
          <UploadProvider>
            <Shell onSignedOut={() => setAuth('login')} />
          </UploadProvider>
        </LiveProvider>
      )}
    </FeedbackProvider>
  );
}

function Shell({ onSignedOut }: { onSignedOut: () => void }) {
  const route = useRoute();
  const page = route.path.split('/')[1] || 'dashboard';
  return (
    <Layout page={page} onNavigate={(p) => route.navigate(`/${p}`)} onSignedOut={onSignedOut}>
      {page === 'dashboard' && <Dashboard route={route} />}
      {page === 'files' && <FilesPage route={route} />}
      {page === 'transfers' && <TransfersPage />}
      {page === 'devices' && <DevicesPage />}
      {page === 'activity' && <ActivityPage />}
      {page === 'settings' && <SettingsPage onSignedOut={onSignedOut} />}
      {!['dashboard', 'files', 'transfers', 'devices', 'activity', 'settings'].includes(page) && (
        <div className="p-10 text-center text-muted">
          Page not found.{' '}
          <button className="text-action underline" onClick={() => route.navigate('/dashboard')}>
            Go to dashboard
          </button>
        </div>
      )}
    </Layout>
  );
}
