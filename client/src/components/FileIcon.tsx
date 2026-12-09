import { useState } from 'react';
import type { Category } from '../lib/api';
import { Icon } from './icons';
import { IconButton } from './ui';
import { useToast } from './feedback';

const STYLE: Record<Category | 'folder', string> = {
  folder: 'bg-warning-50 text-warning',
  image: 'bg-[#e8f5f0] text-success',
  document: 'bg-action-50 text-action',
  video: 'bg-[#efe9fb] text-[#6b4bc2]',
  audio: 'bg-[#fdeaf3] text-[#c23c80]',
  archive: 'bg-[#f1ece6] text-[#8a6a3f]',
  code: 'bg-[#e9eef5] text-navy',
  other: 'bg-canvas text-muted',
};

export function FileIcon({ kind, ext, size = 34 }: { kind: Category | 'folder'; ext?: string; size?: number }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-md ${STYLE[kind]}`} style={{ width: size, height: size }}>
      {kind === 'folder' ? <Icon name="files" size={size * 0.52} /> : <span className="text-[9.5px] font-bold tracking-tight uppercase">{(ext || '?').slice(0, 4)}</span>}
    </span>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard API needs a secure context; plain http://192.168.x.x does not have one, so fall back
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) return toast.error('Could not copy. Select the text and copy it manually.');
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return <IconButton icon={done ? 'check' : 'copy'} label={done ? 'Copied' : label} onClick={() => void copy()} />;
}
