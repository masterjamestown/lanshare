import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, apiHeaders, type SettingsData } from '../lib/api';
import { useQuery } from '../lib/hooks';
import { formatBytes } from '../lib/format';
import { useToast } from './feedback';

export type JobStatus = 'queued' | 'uploading' | 'done' | 'failed' | 'cancelled';

export interface UploadJob {
  id: number;
  file: File;
  name: string;
  size: number;
  folderId: string;
  status: JobStatus;
  loaded: number;
  error: string | null;
  startedAt: number;
}

interface UploadApi {
  jobs: UploadJob[];
  activeCount: number;
  addFiles(files: File[], folderId: string): void;
  cancel(id: number): void;
  retry(id: number): void;
  clearFinished(): void;
}

const UploadContext = createContext<UploadApi | null>(null);
const CONCURRENCY = 3;

export function UploadProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const jobsRef = useRef<UploadJob[]>([]);
  const xhrs = useRef(new Map<number, XMLHttpRequest>());
  const nextId = useRef(1);
  const doneSinceDrain = useRef(0);
  const settings = useQuery(() => api.get<SettingsData>('/api/settings'), [], ['settings']);
  const settingsRef = useRef<SettingsData | null>(null);
  settingsRef.current = settings.data;

  const update = useCallback((fn: (j: UploadJob[]) => UploadJob[]) => {
    jobsRef.current = fn(jobsRef.current);
    setJobs(jobsRef.current);
  }, []);
  const patch = useCallback((id: number, p: Partial<UploadJob>) => update((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j))), [update]);

  const pump = useCallback(() => {
    const running = jobsRef.current.filter((j) => j.status === 'uploading').length;
    const queued = jobsRef.current.filter((j) => j.status === 'queued');
    if (queued.length === 0 && running === 0 && doneSinceDrain.current > 0) {
      toast.success(`${doneSinceDrain.current} file${doneSinceDrain.current === 1 ? '' : 's'} uploaded`);
      doneSinceDrain.current = 0;
    }
    for (const job of queued.slice(0, Math.max(0, CONCURRENCY - running))) start(job);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function start(job: UploadJob) {
    patch(job.id, { status: 'uploading', loaded: 0, error: null, startedAt: Date.now() });
    const xhr = new XMLHttpRequest();
    xhrs.current.set(job.id, xhr);
    const finish = (p: Partial<UploadJob>) => {
      xhrs.current.delete(job.id);
      patch(job.id, p);
      if (p.status === 'failed') toast.error(`"${job.name}": ${p.error}`);
      if (p.status === 'done') doneSinceDrain.current++;
      pump();
    };
    xhr.open('POST', `/api/files/upload?folderId=${encodeURIComponent(job.folderId)}`);
    for (const [k, v] of Object.entries(apiHeaders())) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) patch(job.id, { loaded: Math.min(e.loaded, job.size) });
    };
    xhr.onload = () => {
      let body: { files?: unknown[]; errors?: { message: string }[]; error?: { message: string } } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON error page */
      }
      if (xhr.status === 201 && (body.files?.length ?? 0) > 0) finish({ status: 'done', loaded: job.size });
      else if (xhr.status === 401) finish({ status: 'failed', error: 'Session expired. Sign in again and retry.' });
      else finish({ status: 'failed', error: body.errors?.[0]?.message ?? body.error?.message ?? `Upload failed (${xhr.status})` });
    };
    xhr.onerror = () => finish({ status: 'failed', error: 'Connection lost. Check the network and retry.' });
    xhr.ontimeout = () => finish({ status: 'failed', error: 'The server stopped responding. Retry.' });
    xhr.onabort = () => finish({ status: 'cancelled', error: null });
    const form = new FormData();
    form.append('file', job.file, job.name);
    xhr.send(form);
  }

  const addFiles = useCallback(
    (files: File[], folderId: string) => {
      const s = settingsRef.current;
      const allowAll = s?.allowedExtensions.includes('*');
      const created: UploadJob[] = files.map((file) => {
        const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
        let error: string | null = null;
        if (s && file.size > s.maxFileSizeBytes) error = `Larger than the ${formatBytes(s.maxFileSizeBytes)} limit`;
        else if (s && s.blockedExtensions.includes(ext)) error = `".${ext}" files are never allowed`;
        else if (s && !allowAll && !s.allowedExtensions.includes(ext)) error = ext ? `".${ext}" files are not allowed` : 'Files without an extension are not allowed';
        return { id: nextId.current++, file, name: file.name, size: file.size, folderId, status: error ? 'failed' : 'queued', loaded: 0, error, startedAt: Date.now() } as UploadJob;
      });
      update((js) => [...js, ...created]);
      for (const j of created) if (j.error) toast.error(`"${j.name}": ${j.error}`);
      pump();
    },
    [pump, toast, update],
  );

  const cancel = useCallback(
    (id: number) => {
      const x = xhrs.current.get(id);
      if (x) x.abort();
      else patch(id, { status: 'cancelled' });
    },
    [patch],
  );
  const retry = useCallback(
    (id: number) => {
      patch(id, { status: 'queued', error: null, loaded: 0 });
      pump();
    },
    [patch, pump],
  );
  const clearFinished = useCallback(() => update((js) => js.filter((j) => j.status === 'queued' || j.status === 'uploading')), [update]);

  const activeCount = jobs.filter((j) => j.status === 'queued' || j.status === 'uploading').length;
  useEffect(() => {
    if (activeCount === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [activeCount]);

  const value = useMemo(() => ({ jobs, activeCount, addFiles, cancel, retry, clearFinished }), [jobs, activeCount, addFiles, cancel, retry, clearFinished]);
  return <UploadContext.Provider value={value}>{children}</UploadContext.Provider>;
}

export function useUploads(): UploadApi {
  const v = useContext(UploadContext);
  if (!v) throw new Error('useUploads outside UploadProvider');
  return v;
}
