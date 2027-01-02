import { MarkdownView, type TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { annotationRanges } from './annotations';
import { voiceBlocks } from '../voice/markdown';

export interface ChapterAnnotations { count: number; recordings: number; images: number; firstLine: number; preview: string; }
const cache = new WeakMap<TFile, { stamp: string; text?: string; summary: ChapterAnnotations }>();
export function invalidateAnnotationSummary(file: TFile): void { cache.delete(file); }
export function summarizeAnnotations(markdown: string): ChapterAnnotations {
  const lines = markdown.split(/\r?\n/);
  const regions = annotationRanges(markdown).map(range => ({ line: range.start + 1, text: lines.slice(range.start + 1, range.end).join('\n').trim() })).filter(region => region.text);
  const text = regions.map(region => region.text).join('\n\n');
  const recordings = voiceBlocks(text).length;
  const withoutCode = text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1\s*$/gm, '');
  const images = [...withoutCode.matchAll(/!\[\[[^\]\n]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp|heic)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\([^\n]+\)/gi)].length;
  const preview = withoutCode.replace(/%%[\s\S]*?%%/g, '').replace(/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^\n]+\)/g, '')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target, alias) => alias || target)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_#>`~]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return { count: regions.length, recordings, images, firstLine: regions[0]?.line ?? 0, preview: preview || (recordings ? 'Voice note' : images ? 'Image attachment' : regions.length ? 'Markdown note' : '') };
}
export async function chapterAnnotations(plugin: SmartMediaNotesPlugin, file: TFile): Promise<ChapterAnnotations> {
  const view = plugin.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
    .find((view): view is MarkdownView => view instanceof MarkdownView && view.file === file && view.getMode() === 'source');
  const text = view?.editor.getValue(), stamp = `${file.stat.mtime}:${file.stat.size}`;
  const previous = cache.get(file);
  if (previous?.stamp === stamp && previous.text === text) return previous.summary;
  const summary = summarizeAnnotations(text ?? await plugin.app.vault.cachedRead(file));
  cache.set(file, { stamp, text, summary }); return summary;
}
