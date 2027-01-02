export interface DocumentLocator {
  href?: string;
  page?: number;
  region?: [number, number, number, number];
}

export interface BookChapter {
  id: string;
  title: string;
  level: number;
  href: string;
  html: string;
  pages: string[];
  startPage?: string;
  group?: boolean;
}

export interface BookDocument {
  title: string;
  author: string;
  language: string;
  chapters: BookChapter[];
  assets: Map<string, Uint8Array>;
  warnings: string[];
}

export interface ImportOptions {
  folder: string;
  selected: Set<string>;
  depth: number;
  hierarchy: boolean;
  pages?: Set<string>;
}

export interface PlannedFile {
  path: string;
  data: string | Uint8Array;
}

export interface BookPlan {
  root: string;
  indexPath: string;
  files: PlannedFile[];
  warnings: string[];
}

export function safeName(value: string): string {
  const name = value.normalize('NFC').replace(/[\x00-\x1f<>:"/\\|?*#\[\]^]/g, '-').trim().slice(0, 90).replace(/[. ]+$/g, '') || 'Untitled';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '_' + name : name;
}

export function vaultPath(value: string): string {
  const path = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!path || path.startsWith('/') || /[<>:"|?*#\[\]^\x00-\x1f]/.test(path)
    || path.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) {
    throw new Error('Choose a relative folder inside this vault, without hidden or parent directories.');
  }
  return path.replace(/\/+$/, '');
}

export function stableId(value: string): string {
  let hash = 2166136261;
  for (const ch of value) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}
