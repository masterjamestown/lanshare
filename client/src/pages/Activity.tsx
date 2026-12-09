import { useState } from 'react';
import { api, type ActivityItem } from '../lib/api';
import { formatDate, timeAgo } from '../lib/format';
import { useDebounced, useNow, useQuery } from '../lib/hooks';
import { Badge, Card, EmptyState, ErrorNote, IconButton, PageHeader, Pagination, Spinner, inputClass } from '../components/ui';
import { Icon } from '../components/icons';

const PAGE_SIZE = 50;
const GROUPS = [
  { id: 'all', label: 'All events' },
  { id: 'files', label: 'Files & folders' },
  { id: 'connections', label: 'Connections & auth' },
  { id: 'system', label: 'Server & settings' },
] as const;

function typeBadge(type: string) {
  if (type.includes('delete') || type.includes('failed') || type.includes('missing')) return <Badge tone="danger">{type}</Badge>;
  if (type.includes('upload') || type.includes('connect') || type.includes('login') || type.includes('start')) return <Badge tone="success">{type}</Badge>;
  if (type.includes('disconnect') || type.includes('settings')) return <Badge tone="warning">{type}</Badge>;
  return <Badge tone="info">{type}</Badge>;
}

export function ActivityPage() {
  const [group, setGroup] = useState<string>('all');
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search, 250);
  const [page, setPage] = useState(1);
  const now = useNow();

  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), ...(group !== 'all' ? { group } : {}), ...(debounced ? { q: debounced } : {}) }).toString();
  const q = useQuery(() => api.get<{ total: number; items: ActivityItem[] }>(`/api/activity?${qs}`), [qs], ['activity']);

  return (
    <div className="space-y-5">
      <PageHeader title="Activity log" subtitle="Audit trail of file operations, client connections, and server events." />

      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="flex flex-wrap gap-1">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                onClick={() => { setGroup(g.id); setPage(1); }}
                className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${group === g.id ? 'bg-navy text-white' : 'text-muted hover:bg-canvas hover:text-ink'}`}
              >
                {g.label}
              </button>
            ))}
          </div>
          <div className="relative ml-auto min-w-[200px] flex-1 sm:max-w-xs sm:flex-initial">
            <Icon name="search" size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              className={`${inputClass} pl-8`}
              placeholder="Filter messages…"
              aria-label="Filter activity log"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <IconButton icon="refresh" label="Refresh" onClick={q.reload} />
        </div>

        {q.error && <div className="p-4"><ErrorNote message={q.error} onRetry={q.reload} /></div>}
        {q.loading && !q.data ? (
          <div className="flex justify-center py-14 text-muted"><Spinner size={24} /></div>
        ) : !q.data || q.data.items.length === 0 ? (
          <EmptyState icon="activity" title="No matching events">Activity will appear here as devices connect and manage files.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line bg-canvas/70 text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Event</th>
                  <th className="px-3 py-2.5 text-left font-medium">Details</th>
                  <th className="hidden px-3 py-2.5 text-left font-medium md:table-cell">Device</th>
                  <th className="px-4 py-2.5 text-right font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.items.map((item) => (
                  <tr key={item.id} className="hover:bg-canvas/50">
                    <td className="px-4 py-2.5 whitespace-nowrap">{typeBadge(item.type)}</td>
                    <td className="px-3 py-2.5 text-ink">{item.message}</td>
                    <td className="hidden px-3 py-2.5 whitespace-nowrap text-muted md:table-cell">
                      {item.clientName ?? 'Server'}
                      {item.clientIp && <span className="ml-1 font-mono text-[11.5px]">({item.clientIp})</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap text-muted" title={formatDate(item.ts)}>
                      {timeAgo(item.ts, now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {q.data && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
