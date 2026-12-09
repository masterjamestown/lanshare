export interface FolderItem {
  id: string;
  parentId: string | null;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export type Category = 'image' | 'document' | 'video' | 'audio' | 'archive' | 'code' | 'other';
export type PreviewKind = 'image' | 'pdf' | 'text' | 'audio' | 'video';

export interface FileItem {
  id: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  category: Category;
  preview: PreviewKind | null;
  folderId: string;
  createdAt: number;
  updatedAt: number;
  uploadedBy: string | null;
  uploadedByIp: string | null;
  downloadCount: number;
}

export interface Transfer {
  id: string;
  kind: 'upload' | 'download';
  fileId: string | null;
  fileName: string;
  size: number;
  transferred: number;
  status: 'active' | 'completed' | 'failed' | 'interrupted';
  error: string | null;
  clientId: string | null;
  clientName: string | null;
  clientIp: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface ActivityItem {
  id: number;
  ts: number;
  type: string;
  message: string;
  clientId: string | null;
  clientName: string | null;
  clientIp: string | null;
}

export interface ServerAddress {
  interface: string;
  address: string;
  netmask: string;
  linkLocal: boolean;
}

export interface Device {
  id: string;
  name: string;
  ip: string;
  userAgent: string | null;
  firstSeen: number;
  lastSeen: number;
  connected: boolean;
  connections: number;
}

export interface SettingsData {
  maxFileSizeBytes: number;
  allowedExtensions: string[];
  protectionEnabled: boolean;
  blockedExtensions: string[];
  server: {
    version: string;
    host: string;
    port: number;
    hostname: string;
    addresses: ServerAddress[];
    storagePath: string;
    startedAt: number;
  };
}

export interface DashboardData {
  stats: { files: number; bytes: number; folders: number; byCategory: Record<string, { count: number; bytes: number }> };
  disk: { free: number; total: number } | null;
  recentUploads: FileItem[];
  recentDownloads: { fileName: string; clientName: string | null; clientIp: string | null; at: number }[];
  activeTransfers: Transfer[];
  connectedClients: number;
  server: { status: string; version: string; startedAt: number; host: string; port: number; addresses: ServerAddress[]; yourIp: string };
}

export interface ListResponse {
  files: FileItem[];
  folders: FolderItem[];
  total: number;
  folder: FolderItem;
  breadcrumb: FolderItem[];
  page: number;
  pageSize: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const idKey = 'lanshare.clientId';
const nameKey = 'lanshare.deviceName';

function makeId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 12)}`;
}

export function clientId(): string {
  let id = localStorage.getItem(idKey);
  if (!id) {
    id = makeId();
    localStorage.setItem(idKey, id);
  }
  return id;
}

export function deviceName(): string {
  let n = localStorage.getItem(nameKey);
  if (!n) {
    n = `Laptop-${clientId().slice(0, 4).toUpperCase()}`;
    localStorage.setItem(nameKey, n);
  }
  return n;
}

export function setDeviceName(name: string) {
  localStorage.setItem(nameKey, name.trim().slice(0, 40) || deviceName());
}

export function apiHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'X-LANSHARE-Client': '1', 'X-Client-Id': clientId(), 'X-Client-Name': encodeURIComponent(deviceName()), ...extra };
}

let unauthorizedHandler: () => void = () => {};
export function onUnauthorized(fn: () => void) {
  unauthorizedHandler = fn;
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: apiHeaders(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the LANSHARE server. Check the network connection.');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    if (res.status === 401 && err?.code === 'unauthorized') unauthorizedHandler();
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  get: <T,>(url: string) => request<T>('GET', url),
  post: <T,>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  put: <T,>(url: string, body: unknown) => request<T>('PUT', url, body),
  patch: <T,>(url: string, body: unknown) => request<T>('PATCH', url, body),
  del: <T,>(url: string) => request<T>('DELETE', url),
};

export const downloadUrl = (id: string) => `/api/files/${id}/download`;
export const previewUrl = (id: string) => `/api/files/${id}/preview`;
