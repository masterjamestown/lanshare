import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { Logo, Icon } from '../components/icons';
import { Button, Field, inputClass } from '../components/ui';

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/login', { password });
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-canvas p-4">
      <form onSubmit={submit} className="anim-in w-full max-w-sm rounded-lg border border-line bg-white p-7 shadow-card">
        <div className="mb-6 flex items-center gap-3">
          <Logo size={40} />
          <div>
            <div className="text-xl leading-none font-bold tracking-wide text-navy">LANSHARE</div>
            <div className="mt-1 text-[12px] text-muted">Files. Connected. Shared.</div>
          </div>
        </div>
        <p className="mb-4 flex items-center gap-2 text-[13px] text-muted">
          <Icon name="lock" size={15} /> This server is protected. Enter the shared access password.
        </p>
        <Field label="Access password" htmlFor="pw">
          <input id="pw" type="password" autoFocus autoComplete="current-password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="mt-3 text-[13px] text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" loading={busy} disabled={!password} className="mt-5 w-full">
          Sign in
        </Button>
      </form>
    </div>
  );
}
