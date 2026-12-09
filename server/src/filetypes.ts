export type Category = 'image' | 'document' | 'video' | 'audio' | 'archive' | 'code' | 'other';
export type PreviewKind = 'image' | 'pdf' | 'text' | 'audio' | 'video';

interface TypeInfo {
  mime: string;
  category: Category;
  preview?: PreviewKind;
}

const T: Record<string, TypeInfo> = {
  png: { mime: 'image/png', category: 'image', preview: 'image' },
  jpg: { mime: 'image/jpeg', category: 'image', preview: 'image' },
  jpeg: { mime: 'image/jpeg', category: 'image', preview: 'image' },
  gif: { mime: 'image/gif', category: 'image', preview: 'image' },
  webp: { mime: 'image/webp', category: 'image', preview: 'image' },
  bmp: { mime: 'image/bmp', category: 'image', preview: 'image' },
  pdf: { mime: 'application/pdf', category: 'document', preview: 'pdf' },
  txt: { mime: 'text/plain', category: 'document', preview: 'text' },
  md: { mime: 'text/plain', category: 'document', preview: 'text' },
  csv: { mime: 'text/plain', category: 'document', preview: 'text' },
  log: { mime: 'text/plain', category: 'document', preview: 'text' },
  json: { mime: 'text/plain', category: 'code', preview: 'text' },
  xml: { mime: 'text/plain', category: 'code', preview: 'text' },
  doc: { mime: 'application/msword', category: 'document' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', category: 'document' },
  xls: { mime: 'application/vnd.ms-excel', category: 'document' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', category: 'document' },
  ppt: { mime: 'application/vnd.ms-powerpoint', category: 'document' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', category: 'document' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', category: 'document' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', category: 'document' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', category: 'document' },
  rtf: { mime: 'application/rtf', category: 'document' },
  mp3: { mime: 'audio/mpeg', category: 'audio', preview: 'audio' },
  wav: { mime: 'audio/wav', category: 'audio', preview: 'audio' },
  ogg: { mime: 'audio/ogg', category: 'audio', preview: 'audio' },
  m4a: { mime: 'audio/mp4', category: 'audio', preview: 'audio' },
  mp4: { mime: 'video/mp4', category: 'video', preview: 'video' },
  webm: { mime: 'video/webm', category: 'video', preview: 'video' },
  mkv: { mime: 'video/x-matroska', category: 'video' },
  mov: { mime: 'video/quicktime', category: 'video' },
  avi: { mime: 'video/x-msvideo', category: 'video' },
  zip: { mime: 'application/zip', category: 'archive' },
  '7z': { mime: 'application/x-7z-compressed', category: 'archive' },
  rar: { mime: 'application/vnd.rar', category: 'archive' },
  tar: { mime: 'application/x-tar', category: 'archive' },
  gz: { mime: 'application/gzip', category: 'archive' },
  js: { mime: 'text/plain', category: 'code', preview: 'text' },
  ts: { mime: 'text/plain', category: 'code', preview: 'text' },
  py: { mime: 'text/plain', category: 'code', preview: 'text' },
  java: { mime: 'text/plain', category: 'code', preview: 'text' },
  c: { mime: 'text/plain', category: 'code', preview: 'text' },
  cpp: { mime: 'text/plain', category: 'code', preview: 'text' },
  h: { mime: 'text/plain', category: 'code', preview: 'text' },
  cs: { mime: 'text/plain', category: 'code', preview: 'text' },
  html: { mime: 'text/plain', category: 'code', preview: 'text' },
  css: { mime: 'text/plain', category: 'code', preview: 'text' },
  sql: { mime: 'text/plain', category: 'code', preview: 'text' },
  ipynb: { mime: 'application/json', category: 'code' },
};

export const ALWAYS_BLOCKED = new Set([
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'vbs', 'vbe', 'ps1', 'dll', 'lnk', 'hta', 'jar', 'reg', 'sys', 'cpl', 'pif', 'wsf',
]);

export const DEFAULT_ALLOWED = Object.keys(T);

export function infoFor(ext: string): TypeInfo {
  return T[ext] ?? { mime: 'application/octet-stream', category: 'other' };
}

export function extensionsForCategory(cat: Category): string[] {
  return Object.entries(T)
    .filter(([, v]) => v.category === cat)
    .map(([k]) => k);
}

export const KNOWN_EXTENSIONS = Object.keys(T);

export function magicMatches(ext: string, head: Buffer): boolean {
  const startsWith = (s: string | number[], offset = 0) => {
    const b = typeof s === 'string' ? Buffer.from(s, 'latin1') : Buffer.from(s);
    return head.length >= offset + b.length && head.subarray(offset, offset + b.length).equals(b);
  };
  switch (ext) {
    case 'png': return startsWith([0x89, 0x50, 0x4e, 0x47]);
    case 'jpg':
    case 'jpeg': return startsWith([0xff, 0xd8, 0xff]);
    case 'gif': return startsWith('GIF8');
    case 'pdf': return startsWith('%PDF');
    case 'webp': return startsWith('RIFF') && startsWith('WEBP', 8);
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx': return startsWith('PK');
    default: return true;
  }
}
