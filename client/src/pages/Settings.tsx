import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type SettingsData } from '../lib/api';
import { formatBytes, formatDuration } from '../lib/format';
import { useNow, useQuery } from '../lib/hooks';
import { useToast } from '../components/feedback';
import { Badge, Button, Card, ErrorNote, Field, PageHeader, Spinner, inputClass } from '../components/ui';
import { CopyButton } from '../components/FileIcon';

const MB = 1024 * 1024;

export function SettingsPage({ onSignedOut }: { onSignedOut: () => void }) {
  const toast = useToast();
  const q = useQuery(() => api.get<SettingsData>('/api/settings'), [], ['settings']);
  const now = useNow();

  const [maxMb, setMaxMb] = useState('1024');
  const [extText, setExtText] = useState('');
  const [savingLimits, setSavingLimits] = useState(false);

  const [protection, setProtection] = useState(false);
  const [password, setPassword] = useState('');
  const [savingAuth, setSavingAuth] = useState(false);

  useEffect(() => {
    if (!q.data) return;
    setMaxMb(String(Math.round((q.data.maxFileSizeBytes / MB) * 100) / 100));
    setExtText(q.data.allowedExtensions.join(', '));
    setProtection(q.data.protectionEnabled);
  }, [q.data]);

  if (q.loading && !q.data) return <div className="flex justify-center py-20 text-muted"><Spinner size={26} /></div>;
  if (!q.data) return <ErrorNote message={q.error ?? 'Could not load settings'} onRetry={q.reload} />;

  const s = q.data;

  const saveLimits = async (e: FormEvent) => {
    e.preventDefault();
    const mb = Number(maxMb);
    if (!Number.isFinite(mb) || mb <= 0) return toast.error('Enter a valid file size limit in MB');
    const exts = extText.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    setSavingLimits(true);
    try {
      await api.put('/api/settings', { maxFileSizeBytes: Math.round(mb * MB), allowedExtensions: exts });
      toast.success('Upload limits saved');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save upload limits');
    } finally {
      setSavingLimits(false);
    }
  };

  const saveSecurity = async (e: FormEvent) => {
    e.preventDefault();
    setSavingAuth(true);
    try {
      const body: Record<string, unknown> = { protectionEnabled: protection };
      if (password.trim()) body.accessPassword = password;
      await api.put('/api/settings', body);
      setPassword('');
      toast.success(protection ? 'Access protection updated' : 'Access protection disabled');
      if (protection && !s.protectionEnabled) {
        // Newly enabled protection: prompt sign-in if the user has no session cookie yet.
        const st = await api.get<{ authenticated: boolean }>('/api/auth/status');
        if (!st.authenticated) onSignedOut();
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not update access protection');
    } finally {
      setSavingAuth(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" subtitle="Server details, upload restrictions, and shared access protection." />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Server information">
          <dl className="space-y-3 text-[13px]">
            <div className="flex justify-between gap-4 border-b border-line pb-2.5">
              <dt className="text-muted">Version</dt>
              <dd className="font-medium text-ink">LANSHARE {s.server.version}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line pb-2.5">
              <dt className="text-muted">Host computer</dt>
              <dd className="font-medium text-ink">{s.server.hostname}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line pb-2.5">
              <dt className="text-muted">Bind interface &amp; port</dt>
              <dd className="font-mono text-ink">{s.server.host}:{s.server.port}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-line pb-2.5">
              <dt className="text-muted">Uptime</dt>
              <dd className="text-ink">{formatDuration((now - s.server.startedAt) / 1000)}</dd>
            </div>
            <div>
              <dt className="mb-1 text-muted">Storage location (configured in lanshare.config.json)</dt>
              <dd className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-ink">
                <span className="truncate" title={s.server.storagePath}>{s.server.storagePath}</span>
                <CopyButton text={s.server.storagePath} label="Copy path" />
              </dd>
            </div>
            <div>
              <dt className="mb-1 text-muted">LAN addresses</dt>
              <dd className="space-y-1.5">
                {s.server.addresses.length === 0 ? (
                  <span className="text-warning">No LAN IPv4 addresses detected</span>
                ) : (
                  s.server.addresses.map((a) => {
                    const url = `http://${a.address}:${s.server.port}`;
                    return (
                      <div key={a.address} className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-[12.5px] text-navy">
                        <span className="truncate">{url} <span className="font-sans text-[11.5px] text-muted">({a.interface})</span></span>
                        <CopyButton text={url} label="Copy URL" />
                      </div>
                    );
                  })
                )}
              </dd>
            </div>
          </dl>
        </Card>

        <Card title="Access protection" action={s.protectionEnabled ? <Badge tone="success">Protected</Badge> : <Badge tone="warning">Open LAN</Badge>}>
          <form onSubmit={saveSecurity} className="space-y-4">
            <p className="text-[13px] text-muted">
              When enabled, every browser on the LAN must enter the shared password before viewing, uploading, or deleting files. Changing the password signs out all other sessions.
            </p>
            <label className="flex cursor-pointer items-center gap-2.5 text-[13.5px] font-medium text-ink">
              <input type="checkbox" checked={protection} onChange={(e) => setProtection(e.target.checked)} />
              Require shared access password
            </label>
            <Field label={s.protectionEnabled ? 'New password (leave blank to keep current)' : 'Shared password (minimum 6 characters)'} htmlFor="access-pw">
              <input
                id="access-pw"
                type="password"
                autoComplete="new-password"
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={s.protectionEnabled ? '••••••••' : 'Enter a shared password'}
              />
            </Field>
            <Button type="submit" variant="primary" loading={savingAuth}>
              Save access settings
            </Button>
          </form>
        </Card>
      </div>

      <Card title="Upload limits & allowed file types">
        <form onSubmit={saveLimits} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Maximum file size (MB)"
              htmlFor="max-mb"
              hint={`Currently ${formatBytes(s.maxFileSizeBytes)}. Files are streamed directly to disk without loading into memory.`}
            >
              <input id="max-mb" type="number" step="any" min="0.01" max="102400" className={inputClass} value={maxMb} onChange={(e) => setMaxMb(e.target.value)} />
            </Field>
            <Field label="Always blocked (executable types)" hint="Blocked permanently on the server for safety and cannot be overridden.">
              <div className="flex flex-wrap gap-1 rounded-md border border-line bg-canvas p-2.5">
                {s.blockedExtensions.map((ext) => (
                  <span key={ext} className="rounded bg-danger-50 px-1.5 py-0.5 font-mono text-[11px] text-danger">
                    .{ext}
                  </span>
                ))}
              </div>
            </Field>
          </div>

          <Field
            label="Allowed file extensions"
            htmlFor="allowed-ext"
            hint='Comma-separated extensions without dots (e.g. pdf, docx, png, zip). Use "*" to allow all non-executable types.'
          >
            <textarea
              id="allowed-ext"
              rows={3}
              className={`${inputClass} h-auto py-2 font-mono text-[12.5px]`}
              value={extText}
              onChange={(e) => setExtText(e.target.value)}
            />
          </Field>

          <Button type="submit" variant="primary" loading={savingLimits}>
            Save upload settings
          </Button>
        </form>
      </Card>
    </div>
  );
}
