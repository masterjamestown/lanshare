import { useState } from 'react';
import { api, type Transfer } from '../lib/api';
import { formatBytes, formatDate, percent, timeAgo } from '../lib/format';
import { useNow, useQuery } from '../lib/hooks';
import { mergeTransfers, useTransferOverlay } from '../lib/transfers';
import { useUploads, type UploadJob } from '../components/uploads';
import { Badge, Button, Card, EmptyState, ErrorNote, IconButton, PageHeader, Pagination, ProgressBar, Spinner } from '../components/ui';
import { Icon } from '../components/icons';

const PAGE_SIZE = 30;
const STATUSES = ['all', 'active', 'completed', 'failed', 'interrupted'] as const;

const statusBadge = (status: Transfer['status']) => {
  switch (status) {
    case 'active': return <Badge tone="info" dot>Active</Badge>;
    case 'completed': return <Badge tone="success">Completed</Badge>;
    case 'failed': return <Badge tone="danger">Failed</Badge>;
    case 'interrupted': return <Badge tone="warning">Interrupted</Badge>;
  }
};

const jobBadge = (status: UploadJob['status']) => {
  switch (status) {
    case 'queued': return <Badge tone="neutral">Queued</Badge>;
    case 'uploading': return <Badge tone="info" dot>Uploading</Badge>;
    case 'done': return <Badge tone="success">Completed</Badge>;
    case 'failed': return <Badge tone="danger">Failed</Badge>;
    case 'cancelled': return <Badge tone="warning">Cancelled</Badge>;
  }
};

export function TransfersPage() {
  const uploads = useUploads();
  const [status, setStatus] = useState<string>('all');
  const [page, setPage] = useState(1);
  const now = useNow();

  const q = useQuery(
    () => api.get<{ total: number; items: Transfer[] }>(`/api/transfers?status=${status}&page=${page}&pageSize=${PAGE_SIZE}`),
    [status, page],
    ['files'],
  );
  const overlay = useTransferOverlay(q.reload, () => new Set(q.data?.items.map((t) => t.id)));

  const history = q.data ? mergeTransfers(q.data.items, status === 'all' || status === 'active' ? overlay : {}) : [];
  const hasFinishedLocal = uploads.jobs.some((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled');

  return (
    <div className="space-y-5">
      <PageHeader title="Transfers" subtitle="Upload queue on this device and transfer history across the network." />

      {uploads.jobs.length > 0 && (
        <Card
          title={`This browser's upload queue (${uploads.jobs.length})`}
          action={
            hasFinishedLocal ? (
              <Button variant="ghost" className="h-7 px-2.5 text-[12px]" onClick={uploads.clearFinished}>
                Clear finished
              </Button>
            ) : undefined
          }
          pad={false}
        >
          <ul className="divide-y divide-line">
            {uploads.jobs.map((job) => {
              const pct = job.status === 'done' ? 100 : percent(job.loaded, job.size);
              const tone = job.status === 'done' ? 'success' : job.status === 'failed' ? 'danger' : job.status === 'cancelled' ? 'warning' : 'info';
              return (
                <li key={job.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Icon name="upload" size={15} className="shrink-0 text-action" />
                      <span className="truncate text-[13.5px] font-medium text-ink">{job.name}</span>
                      {jobBadge(job.status)}
                    </div>
                    <div className="mt-1.5 flex items-center gap-3">
                      <div className="flex-1">
                        <ProgressBar value={pct} tone={tone} label={`${job.name} upload progress`} />
                      </div>
                      <span className="shrink-0 text-[12px] text-muted">
                        {formatBytes(job.loaded)} / {formatBytes(job.size)} ({pct}%)
                      </span>
                    </div>
                    {job.error && <p className="mt-1 text-[12px] text-danger">{job.error}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(job.status === 'queued' || job.status === 'uploading') && (
                      <Button variant="secondary" className="h-8 px-2.5 text-[12px]" onClick={() => uploads.cancel(job.id)}>
                        Cancel
                      </Button>
                    )}
                    {(job.status === 'failed' || job.status === 'cancelled') && (
                      <Button variant="secondary" icon="retry" className="h-8 px-2.5 text-[12px]" onClick={() => uploads.retry(job.id)}>
                        Retry
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card
        title="Server transfer history"
        pad={false}
        action={
          <div className="flex items-center gap-1.5">
            {STATUSES.map((s) => (
              <button
                key={s}
                onClick={() => { setStatus(s); setPage(1); }}
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition-colors ${status === s ? 'bg-navy text-white' : 'text-muted hover:bg-canvas hover:text-ink'}`}
              >
                {s}
              </button>
            ))}
            <IconButton icon="refresh" label="Refresh" onClick={q.reload} />
          </div>
        }
      >
        {q.error && <div className="p-4"><ErrorNote message={q.error} onRetry={q.reload} /></div>}
        {q.loading && !q.data ? (
          <div className="flex justify-center py-14 text-muted"><Spinner size={24} /></div>
        ) : history.length === 0 ? (
          <EmptyState icon="transfers" title="No transfers to show">
            {status === 'all' ? 'Uploads and downloads across all connected laptops will appear here.' : `No ${status} transfers recorded.`}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line bg-canvas/70 text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">File</th>
                  <th className="px-3 py-2.5 text-left font-medium">Direction</th>
                  <th className="px-3 py-2.5 text-left font-medium">Progress</th>
                  <th className="px-3 py-2.5 text-left font-medium">Status</th>
                  <th className="hidden px-3 py-2.5 text-left font-medium md:table-cell">Device</th>
                  <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((t) => {
                  const pct = t.status === 'completed' ? 100 : percent(t.transferred, t.size);
                  return (
                    <tr key={t.id} className="hover:bg-canvas/50">
                      <td className="max-w-[280px] px-4 py-2.5">
                        <div className="truncate font-medium text-ink">{t.fileName}</div>
                        {t.error && <div className="truncate text-[12px] text-danger" title={t.error}>{t.error}</div>}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-muted capitalize">
                          <Icon name={t.kind === 'upload' ? 'upload' : 'download'} size={14} className={t.kind === 'upload' ? 'text-action' : 'text-success'} />
                          {t.kind}
                        </span>
                      </td>
                      <td className="w-44 px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="w-20">
                            <ProgressBar value={pct} tone={t.status === 'completed' ? 'success' : t.status === 'failed' ? 'danger' : t.status === 'interrupted' ? 'warning' : 'info'} />
                          </div>
                          <span className="text-[12px] whitespace-nowrap text-muted">
                            {t.size > 0 ? `${formatBytes(t.transferred)} / ${formatBytes(t.size)}` : formatBytes(t.transferred)}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{statusBadge(t.status)}</td>
                      <td className="hidden px-3 py-2.5 whitespace-nowrap text-muted md:table-cell">
                        {t.clientName ?? 'Unknown'}
                        {t.clientIp && <span className="ml-1 font-mono text-[11.5px]">({t.clientIp})</span>}
                      </td>
                      <td className="hidden px-4 py-2.5 text-right whitespace-nowrap text-muted lg:table-cell" title={formatDate(t.startedAt)}>
                        {timeAgo(t.startedAt, now)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {q.data && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
