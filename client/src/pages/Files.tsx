import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, downloadUrl, previewUrl, type FileItem, type FolderItem, type ListResponse } from '../lib/api';
import { CATEGORY_LABEL, formatBytes, formatDate } from '../lib/format';
import { useDebounced, useQuery, type Route } from '../lib/hooks';
import { useDialogs, useToast, validateNameClient } from '../components/feedback';
import { useUploads } from '../components/uploads';
import { Button, Card, EmptyState, ErrorNote, IconButton, Modal, Pagination, Spinner, inputClass } from '../components/ui';
import { Icon } from '../components/icons';
import { FileIcon } from '../components/FileIcon';

const PAGE_SIZE = 50;
const TYPES = ['all', 'image', 'document', 'video', 'audio', 'archive', 'code', 'other'] as const;

interface Entry {
  key: string;
  kind: 'folder' | 'file';
  folder?: FolderItem;
  file?: FileItem;
}

export function FilesPage({ route }: { route: Route }) {
  const toast = useToast();
  const { confirm, prompt } = useDialogs();
  const uploads = useUploads();
  const fileInput = useRef<HTMLInputElement>(null);

  const folderId = route.params.get('folder') || 'root';
  const type = route.params.get('type') || 'all';
  const sort = route.params.get('sort') || 'name';
  const order = route.params.get('order') === 'desc' ? 'desc' : 'asc';
  const page = Number(route.params.get('page')) || 1;
  const urlQ = route.params.get('q') || '';
  const [search, setSearch] = useState(urlQ);
  const debouncedSearch = useDebounced(search, 300);

  const setParams = (p: Record<string, string | undefined>, replace = false) => {
    const cur: Record<string, string | undefined> = { folder: folderId === 'root' ? undefined : folderId, q: urlQ || undefined, type: type === 'all' ? undefined : type, sort: sort === 'name' ? undefined : sort, order: order === 'asc' ? undefined : order, page: page === 1 ? undefined : String(page) };
    route.navigate('/files', { ...cur, ...p }, replace);
  };

  useEffect(() => {
    if (debouncedSearch !== urlQ) setParams({ q: debouncedSearch || undefined, page: undefined }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const qs = new URLSearchParams({ folderId, q: urlQ, type, sort, order, page: String(page), pageSize: String(PAGE_SIZE) }).toString();
  const list = useQuery(() => api.get<ListResponse>(`/api/files?${qs}`), [qs], ['files']);
  const tree = useQuery(() => api.get<{ folders: FolderItem[] }>('/api/folders'), [], ['files']);

  const folderMap = useMemo(() => new Map((tree.data?.folders ?? []).map((f) => [f.id, f])), [tree.data]);
  const pathOf = (id: string): string => {
    const parts: string[] = [];
    for (let cur = folderMap.get(id); cur && cur.id !== 'root'; cur = cur.parentId ? folderMap.get(cur.parentId) : undefined) parts.unshift(cur.name);
    return parts.length ? parts.join(' / ') : 'All files';
  };

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<FileItem | null>(null);
  const [moving, setMoving] = useState<{ fileIds: string[]; folderIds: string[] } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  useEffect(() => setSelected(new Set()), [qs]);

  const data = list.data;
  const entries: Entry[] = data ? [...data.folders.map((f) => ({ key: `d:${f.id}`, kind: 'folder' as const, folder: f })), ...data.files.map((f) => ({ key: `f:${f.id}`, kind: 'file' as const, file: f }))] : [];
  const searching = urlQ.length > 0;
  const filtered = searching || type !== 'all';

  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Something went wrong');

  const newFolder = async () => {
    const name = await prompt({ title: 'New folder', label: 'Folder name', confirmLabel: 'Create', validate: validateNameClient });
    if (!name) return;
    try {
      await api.post('/api/folders', { parentId: folderId, name });
      toast.success(`Folder "${name}" created`);
    } catch (e) {
      fail(e);
    }
  };

  const rename = async (e: Entry) => {
    const current = e.folder?.name ?? e.file!.name;
    const name = await prompt({ title: `Rename ${e.kind}`, label: 'New name', initial: current, confirmLabel: 'Rename', validate: validateNameClient });
    if (!name || name === current) return;
    try {
      if (e.folder) await api.patch(`/api/folders/${e.folder.id}`, { name });
      else await api.patch(`/api/files/${e.file!.id}`, { name });
      toast.success('Renamed');
    } catch (err) {
      fail(err);
    }
  };

  const remove = async (items: Entry[]) => {
    const folders = items.filter((i) => i.folder);
    const files = items.filter((i) => i.file);
    const what = items.length === 1 ? `"${items[0].folder?.name ?? items[0].file!.name}"` : `${items.length} items`;
    const ok = await confirm({
      title: `Delete ${what}?`,
      danger: true,
      confirmLabel: 'Delete permanently',
      message: (
        <>
          <p>This permanently removes {what} from the shared repository for everyone. This cannot be undone.</p>
          {folders.length > 0 && <p className="mt-2 font-medium text-danger">Folders are deleted together with everything inside them.</p>}
        </>
      ),
    });
    if (!ok) return;
    try {
      await api.post('/api/batch/delete', { confirm: true, fileIds: files.map((f) => f.file!.id), folderIds: folders.map((f) => f.folder!.id) });
      setSelected(new Set());
      setPreview(null);
      toast.success('Deleted');
    } catch (e) {
      fail(e);
    }
  };

  const onFiles = (files: File[]) => {
    if (files.length) uploads.addFiles(files, folderId);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files: File[] = [];
    let skippedFolder = false;
    for (const item of Array.from(e.dataTransfer.items)) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) skippedFolder = true;
      else {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (skippedFolder) toast.info('Folders cannot be dropped. Create a folder here, open it, then drop its files.');
    onFiles(files);
  };

  const toggle = (key: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const allSelected = entries.length > 0 && entries.every((e) => selected.has(e.key));
  const selectedEntries = entries.filter((e) => selected.has(e.key));

  const SortHeader = ({ id, label, className = '' }: { id: string; label: string; className?: string }) => (
    <th scope="col" aria-sort={sort === id ? (order === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-3 py-2.5 text-left font-medium ${className}`}>
      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setParams({ sort: id, order: sort === id && order === 'asc' ? 'desc' : 'asc', page: undefined })}>
        {label}
        {sort === id && <Icon name={order === 'asc' ? 'sortAsc' : 'sortDesc'} size={13} />}
      </button>
    </th>
  );

  const crumbs = data?.breadcrumb ?? [];

  return (
    <div
      className="relative"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-action/10">
          <div className="rounded-lg border-2 border-dashed border-action bg-white px-10 py-8 text-center shadow-pop">
            <Icon name="upload" size={32} className="mx-auto text-action" />
            <p className="mt-2 text-[15px] font-semibold text-navy">Drop files to upload</p>
            <p className="text-[13px] text-muted">into {pathOf(folderId)}</p>
          </div>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-tight font-semibold text-navy">Files</h1>
          <nav aria-label="Folder path" className="mt-1 flex flex-wrap items-center gap-1 text-[13px] text-muted">
            <button className={`hover:text-action ${crumbs.length === 0 ? 'font-medium text-ink' : ''}`} onClick={() => setParams({ folder: undefined, q: undefined, page: undefined })}>
              All files
            </button>
            {crumbs.map((c, i) => (
              <span key={c.id} className="flex items-center gap-1">
                <Icon name="chevronRight" size={13} />
                <button className={`hover:text-action ${i === crumbs.length - 1 ? 'font-medium text-ink' : ''}`} onClick={() => setParams({ folder: c.id, q: undefined, page: undefined })}>
                  {c.name}
                </button>
              </span>
            ))}
          </nav>
        </div>
        <div className="flex gap-2">
          <Button icon="folderPlus" onClick={() => void newFolder()}>
            New folder
          </Button>
          <Button variant="primary" icon="upload" onClick={() => fileInput.current?.click()}>
            Upload files
          </Button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { onFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        </div>
      </div>

      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Icon name="search" size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input className={`${inputClass} pl-9`} placeholder="Search all files and folders…" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className={`${inputClass} w-auto`} aria-label="Filter by type" value={type} onChange={(e) => setParams({ type: e.target.value === 'all' ? undefined : e.target.value, page: undefined })}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t === 'all' ? 'All types' : CATEGORY_LABEL[t]}
              </option>
            ))}
          </select>
          <select className={`${inputClass} w-auto`} aria-label="Sort by" value={sort} onChange={(e) => setParams({ sort: e.target.value, page: undefined })}>
            <option value="name">Sort: Name</option>
            <option value="date">Sort: Date uploaded</option>
            <option value="size">Sort: Size</option>
            <option value="type">Sort: Type</option>
          </select>
          <IconButton icon={order === 'asc' ? 'sortAsc' : 'sortDesc'} label={order === 'asc' ? 'Ascending' : 'Descending'} onClick={() => setParams({ order: order === 'asc' ? 'desc' : 'asc' })} />
          {filtered && (
            <button className="text-[13px] text-action hover:underline" onClick={() => { setSearch(''); setParams({ q: undefined, type: undefined, page: undefined }); }}>
              Clear filters
            </button>
          )}
        </div>

        {selected.size > 0 && (
          <div className="flex items-center gap-3 border-b border-line bg-action-50 px-4 py-2 text-[13px]">
            <span className="font-medium text-navy">{selected.size} selected</span>
            <Button className="h-7" icon="move" onClick={() => setMoving({ fileIds: selectedEntries.filter((e) => e.file).map((e) => e.file!.id), folderIds: selectedEntries.filter((e) => e.folder).map((e) => e.folder!.id) })}>
              Move
            </Button>
            <Button className="h-7" variant="danger" icon="trash" onClick={() => void remove(selectedEntries)}>
              Delete
            </Button>
            <button className="ml-auto text-muted hover:text-ink" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          </div>
        )}

        {list.error && <div className="p-4"><ErrorNote message={list.error} onRetry={list.reload} /></div>}
        {list.loading && !data ? (
          <div className="flex justify-center py-16 text-muted"><Spinner size={26} /></div>
        ) : data && entries.length === 0 ? (
          <EmptyState icon={searching ? 'search' : 'files'} title={searching ? 'No matches' : filtered ? 'No files of this type here' : 'This folder is empty'}>
            {searching ? 'Try a different search term.' : filtered ? 'Change or clear the type filter.' : 'Drag files onto this page, or use Upload files. Create folders to keep things organised.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line bg-canvas/70 text-[12px] text-muted">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(entries.map((e) => e.key)))} />
                  </th>
                  <SortHeader id="name" label="Name" />
                  <SortHeader id="size" label="Size" className="hidden sm:table-cell" />
                  <SortHeader id="type" label="Type" className="hidden md:table-cell" />
                  <SortHeader id="date" label="Uploaded" className="hidden lg:table-cell" />
                  <th className="hidden px-3 py-2.5 text-left font-medium xl:table-cell">By</th>
                  <th className="w-36 px-3 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className={`divide-y divide-line ${list.loading ? 'opacity-60' : ''}`}>
                {entries.map((e) => {
                  const name = e.folder?.name ?? e.file!.name;
                  const isSel = selected.has(e.key);
                  return (
                    <tr key={e.key} className={`group transition-colors hover:bg-canvas/70 ${isSel ? 'bg-action-50/60' : ''}`}>
                      <td className="px-3 py-2">
                        <input type="checkbox" aria-label={`Select ${name}`} checked={isSel} onChange={() => toggle(e.key)} />
                      </td>
                      <td className="max-w-[420px] px-3 py-2">
                        <button
                          className="flex w-full min-w-0 items-center gap-3 text-left"
                          onClick={() => (e.folder ? setParams({ folder: e.folder.id, q: undefined, page: undefined }) : setPreview(e.file!))}
                        >
                          <FileIcon kind={e.folder ? 'folder' : e.file!.category} ext={e.file?.ext} />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-ink group-hover:text-action">{name}</span>
                            {searching && <span className="block truncate text-[12px] text-muted">in {pathOf(e.folder?.parentId ?? e.file!.folderId)}</span>}
                          </span>
                        </button>
                      </td>
                      <td className="hidden px-3 py-2 whitespace-nowrap text-muted sm:table-cell">{e.file ? formatBytes(e.file.size) : '—'}</td>
                      <td className="hidden px-3 py-2 whitespace-nowrap text-muted md:table-cell">{e.file ? e.file.ext.toUpperCase() || 'File' : 'Folder'}</td>
                      <td className="hidden px-3 py-2 whitespace-nowrap text-muted lg:table-cell">{formatDate(e.file?.createdAt ?? e.folder?.createdAt)}</td>
                      <td className="hidden px-3 py-2 whitespace-nowrap text-muted xl:table-cell">{e.file?.uploadedBy ?? '—'}</td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end">
                          {e.file && (
                            <>
                              <IconButton icon="eye" label={`Details for ${name}`} onClick={() => setPreview(e.file!)} />
                              <a href={downloadUrl(e.file.id)} download aria-label={`Download ${name}`} title="Download" className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-action">
                                <Icon name="download" size={16} />
                              </a>
                            </>
                          )}
                          <IconButton icon="edit" label={`Rename ${name}`} onClick={() => void rename(e)} />
                          <IconButton icon="trash" label={`Delete ${name}`} danger onClick={() => void remove([e])} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={(p) => setParams({ page: p === 1 ? undefined : String(p) })} />}
      </Card>

      {preview && (
        <PreviewModal
          file={preview}
          location={pathOf(preview.folderId)}
          onClose={() => setPreview(null)}
          onRename={() => void rename({ key: '', kind: 'file', file: preview })}
          onMove={() => { setMoving({ fileIds: [preview.id], folderIds: [] }); setPreview(null); }}
          onDelete={() => void remove([{ key: '', kind: 'file', file: preview }])}
        />
      )}
      {moving && tree.data && (
        <MoveModal
          folders={tree.data.folders}
          exclude={moving.folderIds}
          onClose={() => setMoving(null)}
          onMove={async (target) => {
            try {
              const r = await api.post<{ moved: number; errors: { message: string }[] }>('/api/batch/move', { targetFolderId: target, fileIds: moving.fileIds, folderIds: moving.folderIds });
              if (r.errors.length) toast.error(r.errors[0].message);
              if (r.moved) toast.success(`Moved ${r.moved} item${r.moved === 1 ? '' : 's'}`);
              setSelected(new Set());
              setMoving(null);
            } catch (e) {
              fail(e);
            }
          }}
        />
      )}
    </div>
  );
}

// Keep an up-to-date copy of the previewed file (it may be renamed or deleted by someone else).
function PreviewModal({ file, location, onClose, onRename, onMove, onDelete }: { file: FileItem; location: string; onClose: () => void; onRename: () => void; onMove: () => void; onDelete: () => void }) {
  const live = useQuery(() => api.get<{ file: FileItem }>(`/api/files/${file.id}`), [file.id], ['files']);
  const f = live.data?.file ?? file;
  const gone = live.error && /not found/i.test(live.error);
  const [text, setText] = useState<string | null>(null);
  const [textError, setTextError] = useState(false);

  useEffect(() => {
    setText(null);
    setTextError(false);
    if (f.preview !== 'text') return;
    const ctrl = new AbortController();
    fetch(previewUrl(f.id), { headers: { Range: 'bytes=0-102399' }, signal: ctrl.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('preview'))))
      .then(setText, () => !ctrl.signal.aborted && setTextError(true));
    return () => ctrl.abort();
  }, [f.id, f.preview]);

  const rows: [string, string][] = [
    ['Type', `${CATEGORY_LABEL[f.category] ?? f.category} (.${f.ext})`],
    ['Size', `${formatBytes(f.size)} (${f.size.toLocaleString()} bytes)`],
    ['Location', location],
    ['Uploaded', formatDate(f.createdAt)],
    ['Uploaded by', f.uploadedBy ? `${f.uploadedBy}${f.uploadedByIp ? ` (${f.uploadedByIp})` : ''}` : '—'],
    ['Renamed / moved', formatDate(f.updatedAt)],
    ['Downloads', String(f.downloadCount)],
  ];

  return (
    <Modal
      title={f.name}
      wide
      onClose={onClose}
      footer={
        gone ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button icon="edit" onClick={onRename}>Rename</Button>
            <Button icon="move" onClick={onMove}>Move</Button>
            <Button icon="trash" variant="danger" onClick={onDelete}>Delete</Button>
            <a href={downloadUrl(f.id)} download className="inline-flex h-9 items-center gap-2 rounded-md bg-action px-3.5 text-[13px] font-medium text-white hover:bg-action-600">
              <Icon name="download" size={16} /> Download
            </a>
          </>
        )
      }
    >
      {gone ? (
        <EmptyState icon="alert" title="This file was deleted">Another device removed it.</EmptyState>
      ) : (
        <div className="grid md:grid-cols-[1fr_280px]">
          <div className="flex min-h-[260px] items-center justify-center bg-canvas p-4">
            {f.preview === 'image' && <img src={previewUrl(f.id)} alt={f.name} className="max-h-[60vh] max-w-full rounded object-contain" />}
            {f.preview === 'pdf' && <iframe src={previewUrl(f.id)} title={f.name} className="h-[60vh] w-full rounded border border-line bg-white" />}
            {f.preview === 'video' && <video src={previewUrl(f.id)} controls className="max-h-[60vh] max-w-full rounded" />}
            {f.preview === 'audio' && <audio src={previewUrl(f.id)} controls className="w-full" />}
            {f.preview === 'text' && (
              <div className="h-[60vh] w-full overflow-auto rounded border border-line bg-white p-3">
                {textError ? <p className="text-danger">Could not load the preview.</p> : text === null ? <Spinner /> : (
                  <pre className="font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap">{text}{f.size > 102400 && '\n\n… preview shows the first 100 KB'}</pre>
                )}
              </div>
            )}
            {!f.preview && <EmptyState icon="files" title="No preview for this file type">Download the file to open it.</EmptyState>}
          </div>
          <dl className="space-y-3 border-t border-line p-5 text-[13px] md:border-t-0 md:border-l">
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt className="text-[12px] text-muted">{k}</dt>
                <dd className="font-medium break-words text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Modal>
  );
}

function MoveModal({ folders, exclude, onClose, onMove }: { folders: FolderItem[]; exclude: string[]; onClose: () => void; onMove: (target: string) => Promise<void> }) {
  const [target, setTarget] = useState('root');
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => {
    const byParent = new Map<string, FolderItem[]>();
    for (const f of folders) if (f.parentId) byParent.set(f.parentId, [...(byParent.get(f.parentId) ?? []), f]);
    const out: { folder: FolderItem; depth: number }[] = [];
    const walk = (parent: string, depth: number) => {
      for (const f of (byParent.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
        if (exclude.includes(f.id)) continue; // a folder cannot move into itself or its own subtree
        out.push({ folder: f, depth });
        walk(f.id, depth + 1);
      }
    };
    walk('root', 0);
    return out;
  }, [folders, exclude]);

  return (
    <Modal
      title="Move to…"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={async () => { setBusy(true); await onMove(target); setBusy(false); }}>
            Move here
          </Button>
        </>
      }
    >
      <ul className="max-h-[50vh] overflow-auto p-2" role="radiogroup" aria-label="Destination folder">
        {[{ folder: { id: 'root', name: 'All files' } as FolderItem, depth: 0 }, ...rows.map((r) => ({ ...r, depth: r.depth + 1 }))].map(({ folder, depth }) => (
          <li key={folder.id}>
            <label className={`flex cursor-pointer items-center gap-2.5 rounded-md py-2 pr-3 hover:bg-canvas ${target === folder.id ? 'bg-action-50' : ''}`} style={{ paddingLeft: 12 + depth * 18 }}>
              <input type="radio" name="dest" checked={target === folder.id} onChange={() => setTarget(folder.id)} />
              <FileIcon kind="folder" size={22} />
              <span className="truncate text-[13px]">{folder.name}</span>
            </label>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
