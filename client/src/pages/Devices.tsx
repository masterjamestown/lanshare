import { useState, type FormEvent } from 'react';
import { api, deviceName, setDeviceName, type Device, type ServerAddress } from '../lib/api';
import { formatDate, timeAgo } from '../lib/format';
import { useNow, useQuery } from '../lib/hooks';
import { useToast } from '../components/feedback';
import { Badge, Button, Card, EmptyState, ErrorNote, PageHeader, Spinner, inputClass } from '../components/ui';
import { Icon } from '../components/icons';
import { CopyButton } from '../components/FileIcon';

interface DevicesResponse {
  devices: Device[];
  you: { id: string; ip: string };
  server: { hostname: string; port: number; host: string; addresses: ServerAddress[] };
}

export function DevicesPage() {
  const toast = useToast();
  const q = useQuery(() => api.get<DevicesResponse>('/api/devices'), [], ['devices']);
  const now = useNow();
  const [myName, setMyName] = useState(deviceName);

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = myName.trim();
    if (!cleaned) return;
    setDeviceName(cleaned);
    toast.success(`Device name set to "${cleaned}". Refreshing…`);
    // Reload so the SSE connection and headers use the new name immediately.
    window.location.reload();
  };

  if (q.loading && !q.data) return <div className="flex justify-center py-20 text-muted"><Spinner size={26} /></div>;
  if (!q.data) return <ErrorNote message={q.error ?? 'Could not load devices'} onRetry={q.reload} />;

  const { devices, you, server } = q.data;
  const online = devices.filter((d) => d.connected).length;

  return (
    <div className="space-y-5">
      <PageHeader title="Connected devices" subtitle={`${online} active now · ${devices.length} seen on this server`} />

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Server network interfaces" className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] text-muted">
            <span>Host: <strong className="font-medium text-ink">{server.hostname}</strong></span>
            <span>Bind: <code className="font-mono text-ink">{server.host}:{server.port}</code></span>
            <span>Your IP: <code className="font-mono text-ink">{you.ip}</code></span>
          </div>
          {server.addresses.length === 0 ? (
            <p className="text-[13px] text-warning">No non-loopback IPv4 interfaces detected.</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {server.addresses.map((a) => {
                const url = `http://${a.address}:${server.port}`;
                return (
                  <div key={a.address} className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[13px] font-medium text-navy">{url}</div>
                      <div className="text-[11.5px] text-muted">
                        {a.interface} · {a.netmask}
                        {a.linkLocal && <span className="text-warning"> · link-local</span>}
                      </div>
                    </div>
                    <CopyButton text={url} label="Copy address" />
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card title="This device's label">
          <form onSubmit={saveName} className="space-y-3">
            <p className="text-[12.5px] text-muted">Shown to other laptops in the device list, uploads, and activity log.</p>
            <input className={inputClass} maxLength={40} value={myName} onChange={(e) => setMyName(e.target.value)} aria-label="Device name" placeholder="e.g. Laptop 2 - Alex" />
            <Button type="submit" variant="primary" disabled={!myName.trim() || myName.trim() === deviceName()}>
              Save label
            </Button>
          </form>
        </Card>
      </div>

      <Card title="Devices on this LAN" pad={false}>
        {devices.length === 0 ? (
          <EmptyState icon="devices" title="No devices recorded yet">Devices appear here as soon as they open LANSHARE.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line bg-canvas/70 text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Device</th>
                  <th className="px-3 py-2.5 text-left font-medium">IP address</th>
                  <th className="px-3 py-2.5 text-left font-medium">Status</th>
                  <th className="hidden px-3 py-2.5 text-left font-medium md:table-cell">First seen</th>
                  <th className="px-4 py-2.5 text-right font-medium">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {devices.map((d) => {
                  const isYou = d.id === you.id;
                  return (
                    <tr key={d.id} className="hover:bg-canvas/50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className={`flex size-8 items-center justify-center rounded-md ${d.connected ? 'bg-success-50 text-success' : 'bg-canvas text-muted'}`}>
                            <Icon name="devices" size={16} />
                          </span>
                          <div>
                            <div className="flex items-center gap-2 font-medium text-ink">
                              <span>{d.name}</span>
                              {isYou && <Badge tone="info">This device</Badge>}
                            </div>
                            {d.connections > 1 && <div className="text-[11.5px] text-muted">{d.connections} open tabs</div>}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[12.5px] text-ink">{d.ip}</td>
                      <td className="px-3 py-3">
                        {d.connected ? <Badge tone="success" dot>Connected</Badge> : <Badge tone="neutral">Offline</Badge>}
                      </td>
                      <td className="hidden px-3 py-3 whitespace-nowrap text-muted md:table-cell">{formatDate(d.firstSeen)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap text-muted" title={formatDate(d.lastSeen)}>
                        {d.connected ? 'Active now' : timeAgo(d.lastSeen, now)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
