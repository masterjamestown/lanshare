import type { ReactNode } from 'react';
import { api, type DashboardData } from '../lib/api';
import { CATEGORY_LABEL, formatBytes, formatDuration, percent, timeAgo } from '../lib/format';
import { useNow, useQuery, type Route } from '../lib/hooks';
import { mergeTransfers, useTransferOverlay } from '../lib/transfers';
import { Badge, Card, EmptyState, ErrorNote, PageHeader, ProgressBar, Spinner } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { CopyButton, FileIcon } from '../components/FileIcon';

function Stat({ icon, label, value, sub, tone = 'text-action bg-action-50' }: { icon: IconName; label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="flex items-start gap-3.5 rounded-lg border border-line bg-white p-4 shadow-card">
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-md ${tone}`}>
        <Icon name={icon} size={20} />
      </span>
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-muted">{label}</div>
        <div className="text-[22px] leading-tight font-semibold text-navy">{value}</div>
        {sub && <div className="mt-0.5 truncate text-[12px] text-muted">{sub}</div>}
      </div>
    </div>
  );
}

export function Dashboard({ route }: { route: Route }) {
  const q = useQuery(() => api.get<DashboardData>('/api/dashboard'), [], ['files', 'devices']);
  const overlay = useTransferOverlay(q.reload, () => new Set(q.data?.activeTransfers.map((t) => t.id)));
  const now = useNow();

  if (q.loading && !q.data) return <div className="flex justify-center py-20 text-muted"><Spinner size={28} /></div>;
  if (!q.data) return <ErrorNote message={q.error ?? 'Could not load the dashboard'} onRetry={q.reload} />;
  const d = q.data;
  const active = mergeTransfers(d.activeTransfers, overlay).filter((t) => t.status === 'active');
  const usedPct = d.disk ? percent(d.disk.total - d.disk.free, d.disk.total) : 0;
  const port = d.server.port;
  const categories = Object.entries(d.stats.byCategory).sort((a, b) => b[1].bytes - a[1].bytes);

  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard" subtitle="Everything shared on this network, live." />
      {q.error && <ErrorNote message={q.error} onRetry={q.reload} />}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Stat icon="files" label="Files" value={d.stats.files.toLocaleString()} sub={`${d.stats.folders.toLocaleString()} folders`} />
        <Stat icon="disk" label="Storage used" value={formatBytes(d.stats.bytes)} sub={d.disk ? `${formatBytes(d.disk.free)} free on server disk` : undefined} tone="text-navy bg-[#e9eef5]" />
        <Stat icon="transfers" label="Active transfers" value={active.length} sub={active.length ? 'In progress now' : 'Nothing transferring'} tone="text-warning bg-warning-50" />
        <Stat icon="devices" label="Connected devices" value={d.connectedClients} sub={`You are ${d.server.yourIp}`} tone="text-success bg-success-50" />
        <Stat
          icon="server"
          label="Server status"
          value={<span className="text-success">Online</span>}
          sub={`Up ${formatDuration((now - d.server.startedAt) / 1000)} · v${d.server.version}`}
          tone="text-success bg-success-50"
        />
        <Card pad={false} className="flex flex-col justify-center px-4 py-3">
          <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-muted">
            <span>Server disk</span>
            <span>{d.disk ? `${usedPct}% used` : 'unknown'}</span>
          </div>
          <ProgressBar value={usedPct} tone={usedPct > 90 ? 'danger' : usedPct > 75 ? 'warning' : 'info'} label="Server disk usage" />
          <div className="mt-1.5 text-[12px] text-muted">{d.disk ? `${formatBytes(d.disk.total - d.disk.free)} of ${formatBytes(d.disk.total)}` : '—'}</div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Connect from other laptops" className="lg:col-span-1">
          {d.server.addresses.length === 0 ? (
            <p className="text-[13px] text-warning">No LAN IPv4 address found on the server. Check the Ethernet cable and IP settings.</p>
          ) : (
            <ul className="space-y-2">
              {d.server.addresses.map((a) => {
                const url = `http://${a.address}:${port}`;
                return (
                  <li key={a.address} className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[13px] font-medium text-navy">{url}</div>
                      <div className="text-[11.5px] text-muted">
                        {a.interface} · mask {a.netmask}
                        {a.linkLocal && <span className="text-warning"> · link-local, IP not configured</span>}
                      </div>
                    </div>
                    <CopyButton text={url} label="Copy address" />
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-[12px] text-muted">Type one of these addresses into a browser on the other laptops.</p>
        </Card>

        <Card title="Active transfers" className="lg:col-span-2" action={<button className="text-[12.5px] font-medium text-action hover:underline" onClick={() => route.navigate('/transfers')}>View all</button>}>
          {active.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted">No transfers running.</p>
          ) : (
            <ul className="space-y-3.5">
              {active.map((t) => (
                <li key={t.id}>
                  <div className="mb-1 flex items-center justify-between gap-3 text-[13px]">
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon name={t.kind === 'upload' ? 'upload' : 'download'} size={15} className="shrink-0 text-action" />
                      <span className="truncate font-medium">{t.fileName}</span>
                      <span className="shrink-0 text-muted">· {t.clientName ?? t.clientIp}</span>
                    </span>
                    <span className="shrink-0 text-muted">{t.size ? `${percent(t.transferred, t.size)}%` : formatBytes(t.transferred)}</span>
                  </div>
                  <ProgressBar value={percent(t.transferred, t.size)} label={`${t.fileName} progress`} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Recent uploads" pad={false}>
          {d.recentUploads.length === 0 ? (
            <EmptyState icon="upload" title="No files yet">Upload from the Files page to see them here.</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {d.recentUploads.map((f) => (
                <li key={f.id} className="flex items-center gap-3 px-5 py-2.5">
                  <FileIcon kind={f.category} ext={f.ext} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{f.name}</div>
                    <div className="text-[12px] text-muted">
                      {formatBytes(f.size)} · {f.uploadedBy ?? 'Unknown'}
                    </div>
                  </div>
                  <span className="shrink-0 text-[12px] text-muted">{timeAgo(f.createdAt, now)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent downloads" pad={false}>
          {d.recentDownloads.length === 0 ? (
            <EmptyState icon="download" title="No downloads yet">Completed downloads will be listed here.</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {d.recentDownloads.map((r, i) => (
                <li key={i} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="flex size-8 items-center justify-center rounded-md bg-success-50 text-success">
                    <Icon name="download" size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{r.fileName}</div>
                    <div className="text-[12px] text-muted">{r.clientName ?? r.clientIp}</div>
                  </div>
                  <span className="shrink-0 text-[12px] text-muted">{timeAgo(r.at, now)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {categories.length > 0 && (
        <Card title="Storage by type">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-line">
            {categories.map(([cat, v], i) => (
              <div key={cat} title={`${CATEGORY_LABEL[cat] ?? cat}: ${formatBytes(v.bytes)}`} style={{ width: `${Math.max(2, percent(v.bytes, d.stats.bytes))}%`, opacity: 1 - i * 0.12 }} className="bg-action" />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-[12.5px] text-muted">
            {categories.map(([cat, v]) => (
              <li key={cat}>
                <span className="font-medium text-ink">{CATEGORY_LABEL[cat] ?? cat}</span> · {v.count} files · {formatBytes(v.bytes)}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="flex justify-end">
        <Badge tone="neutral">Updates live via the server connection</Badge>
      </div>
    </div>
  );
}
