import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useQuery } from '../lib/hooks';
import { deviceName } from '../lib/api';
import { Icon, Logo } from './icons';
import { Badge, IconButton } from './ui';
import { useUploads } from './uploads';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'files', label: 'Files', icon: 'files' },
  { id: 'transfers', label: 'Transfers', icon: 'transfers' },
  { id: 'devices', label: 'Devices', icon: 'devices' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
] as const;

export function Layout({ page, onNavigate, onSignedOut, children }: { page: string; onNavigate: (p: string) => void; onSignedOut: () => void; children: ReactNode }) {
  const { status } = useLive();
  const { activeCount } = useUploads();
  const [open, setOpen] = useState(false);
  const status2 = useQuery(() => api.get<{ protectionEnabled: boolean }>('/api/auth/status'), [], ['settings']);
  const protectedMode = status2.data?.protectionEnabled ?? false;

  const signOut = async () => {
    await api.post('/api/auth/logout').catch(() => {});
    onSignedOut();
  };

  const nav = (
    <nav className="flex-1 space-y-0.5 px-3 py-4" aria-label="Main">
      {NAV.map((n) => {
        const active = page === n.id;
        return (
          <button
            key={n.id}
            onClick={() => {
              onNavigate(n.id);
              setOpen(false);
            }}
            aria-current={active ? 'page' : undefined}
            className={`flex h-10 w-full items-center gap-3 rounded-md px-3 text-[13.5px] font-medium transition-colors ${active ? 'bg-white/12 text-white' : 'text-white/70 hover:bg-white/8 hover:text-white'}`}
          >
            <Icon name={n.icon} size={18} />
            {n.label}
            {n.id === 'transfers' && activeCount > 0 && <span className="ml-auto rounded-full bg-action px-2 py-0.5 text-[11px] font-semibold text-white">{activeCount}</span>}
          </button>
        );
      })}
    </nav>
  );

  const statusTone = status === 'online' ? 'success' : status === 'connecting' ? 'warning' : 'danger';
  const statusLabel = status === 'online' ? 'Live' : status === 'connecting' ? 'Connecting…' : 'Reconnecting…';

  return (
    <div className="flex h-full">
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-navy transition-transform lg:static lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex items-center gap-3 px-5 pt-5 pb-2">
          <Logo size={34} />
          <div>
            <div className="text-[17px] leading-none font-bold tracking-wide text-white">LANSHARE</div>
            <div className="mt-1 text-[11px] text-white/60">Files. Connected. Shared.</div>
          </div>
        </div>
        {nav}
        <div className="space-y-3 border-t border-white/10 px-5 py-4 text-[12px] text-white/70">
          <div className="flex items-center justify-between">
            <span className="truncate" title="This device">
              {deviceName()}
            </span>
            <Badge tone={statusTone} dot>
              {statusLabel}
            </Badge>
          </div>
          {protectedMode && (
            <button onClick={() => void signOut()} className="flex items-center gap-2 text-white/70 hover:text-white">
              <Icon name="logout" size={15} /> Sign out
            </button>
          )}
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-navy/40 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 items-center gap-3 border-b border-line bg-white px-4 lg:hidden">
          <IconButton icon="menu" label="Open menu" onClick={() => setOpen(true)} />
          <span className="font-semibold text-navy">LANSHARE</span>
          <span className="ml-auto">
            <Badge tone={statusTone} dot>
              {statusLabel}
            </Badge>
          </span>
        </header>
        {status === 'offline' && (
          <div role="status" className="flex items-center gap-2 bg-warning-50 px-6 py-2 text-[13px] text-warning">
            <Icon name="wifi" size={16} /> Connection to the server was lost. Reconnecting automatically — data refreshes when it returns.
          </div>
        )}
        <main className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
