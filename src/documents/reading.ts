import { MarkdownRenderChild, MarkdownView, Notice, TFile } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { annotationRanges, annotationRegion, canPlaceNoteBoundary, insertAnnotation, NOTE_START } from './annotations';
import { annotationMetadataLine, createAnnotationMetadata } from './annotationMetadata';
import { AnnotationGroups } from './annotationGroups';
import { annotationEditor } from './annotationEditor';

const readingGroups = new WeakMap<SmartMediaNotesPlugin, AnnotationGroups>();
export function refreshBookReading(plugin: SmartMediaNotesPlugin): void {
  for (const leaf of plugin.app.workspace.getLeavesOfType('markdown')) {
    leaf.view.containerEl.querySelectorAll<HTMLElement>('.smn-book-reading').forEach(el => el.toggleClass('smn-original-only', plugin.settings.bookShowAnnotations === false));
  }
  readingGroups.get(plugin)?.refresh();
}

export function registerBookReading(plugin: SmartMediaNotesPlugin): void {
  const rangeCache = new Map<string, { text: string; ranges: ReturnType<typeof annotationRanges> }>();
  const sections = new Map<HTMLElement, { path: string; bounds: () => { lineStart: number; lineEnd: number } | null }>();
  const groups = new AnnotationGroups(plugin);
  plugin.registerEditorExtension(annotationEditor);
  readingGroups.set(plugin, groups);
  const refresh = () => {
    refreshBookReading(plugin);
  };
  const annotate = async (kind: 'standalone' | 'linked' | 'wrap' = 'standalone') => {
    const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file) { new Notice('Open a Markdown note first.'); return; }
    const file = view.file;
    let line: number;
    let quote = '';
    let selectionStart: { line: number; ch: number } | undefined;
    if (view.getMode() === 'source') {
      const end = view.editor.getCursor('to');
      selectionStart = view.editor.getCursor('from');
      line = end.ch === 0 && end.line > selectionStart.line ? end.line - 1 : end.line;
      if (kind === 'linked') quote = view.editor.getSelection?.() || '';
    } else {
      const selection = view.containerEl.ownerDocument.getSelection();
      const inNote = selection?.rangeCount && view.containerEl.contains(selection.anchorNode);
      if (!inNote && kind === 'linked') { new Notice('Select a passage, or use the editor cursor to insert a linked annotation.'); return; }
      const entries = inNote ? [...sections].filter(([el, entry]) => entry.path === view.file!.path && el.contains(selection.focusNode)) : [];
      const bounds = entries.sort(([a], [b]) => a.contains(b) ? 1 : -1)[0]?.[1].bounds();
      if (!bounds && kind === 'linked') { new Notice('Switch to editing mode to add a note here.'); return; }
      if (kind === 'wrap') { new Notice('Use the editor to mark existing Markdown notes.'); return; }
      line = bounds?.lineEnd ?? -1;
      if (kind === 'linked') quote = selection!.toString();
      const state = view.leaf.getViewState();
      await view.leaf.setViewState({ ...state, state: { ...state.state, mode: 'source' } });
    }
    if (view.file !== file || view.getMode() !== 'source') return;
    const editor = view.editor, text = editor.getValue();
    if (line < 0) line = text.split(/\r?\n/).length - 1;
    if (kind === 'wrap') {
      const from = editor.getCursor('from'), to = editor.getCursor('to');
      if (!editor.getSelection().trim()) { new Notice('Select your existing Markdown note first.'); return; }
      const endLine = to.ch === 0 && to.line > from.line ? to.line - 1 : to.line;
      if (!canPlaceNoteBoundary(text, from.line) || !canPlaceNoteBoundary(text, endLine + 1)) { new Notice('Select complete Markdown blocks outside properties, comments and code fences.'); return; }
      const start = { line: from.line, ch: 0 }, end = { line: endLine, ch: editor.getLine(endLine).length };
      const newline = text.includes('\r\n') ? '\r\n' : '\n';
      if (annotationRanges(text).some(range => from.line <= range.end && endLine >= range.start)) { new Notice('This selection is already inside an annotation.'); return; }
      const lines = text.split(/\r?\n/);
      const before = from.line > 0 && lines[from.line - 1].trim() ? newline : '';
      const after = endLine + 1 < lines.length && lines[endLine + 1].trim() ? newline : '';
      editor.replaceRange((before + annotationRegion(editor.getRange(start, end)) + after).replace(/\r?\n/g, newline), start, end);
      editor.setCursor({ line: from.line + (before ? 1 : 0) + 2, ch: 0 });
    } else {
      if (!canPlaceNoteBoundary(text, line + 1)) { new Notice('Place the cursor in ordinary Markdown outside properties, comments and code fences.'); return; }
      if (annotationRanges(text).some(range => line >= range.start && line < range.end)) { new Notice('Place the cursor outside an existing annotation.'); return; }
      const metadata = kind === 'linked' ? annotationMetadataLine(createAnnotationMetadata(text, quote, line, selectionStart)) : '';
      const updated = insertAnnotation(text, line, '', metadata);
      let offset = 0;
      while (offset < text.length && text[offset] === updated[offset]) offset++;
      const added = updated.slice(offset, updated.length - (text.length - offset));
      editor.replaceRange(added, editor.offsetToPos(offset));
      const markerEnd = updated.indexOf(NOTE_START, offset) + NOTE_START.length;
      const contentStart = metadata ? updated.indexOf(metadata, markerEnd) + metadata.length : markerEnd;
      editor.setCursor(editor.offsetToPos(contentStart + (text.includes('\r\n') ? 2 : 1)));
    }
    editor.focus();
  };
  plugin.addCommand({ id: 'add-reading-note', name: 'Insert standalone Markdown annotation', icon: 'pencil', callback: () => annotate().catch(error => { new Notice(String(error)); }) });
  plugin.addCommand({ id: 'add-linked-reading-note', name: 'Insert annotation linked to cursor or selection', icon: 'link', callback: () => annotate('linked').catch(error => { new Notice(String(error)); }) });
  plugin.addCommand({ id: 'mark-reading-note', name: 'Mark selected Markdown as an annotation', icon: 'highlighter', callback: () => annotate('wrap').catch(error => { new Notice(String(error)); }) });
  plugin.registerEvent(plugin.app.workspace.on('editor-menu', (menu, _editor, info) => {
    if (info.file) {
      menu.addItem(item => item.setTitle('Insert standalone Markdown annotation').setIcon('pencil').onClick(() => { void annotate().catch(error => new Notice(String(error))); }));
      menu.addItem(item => item.setTitle('Insert annotation linked to cursor or selection').setIcon('link').onClick(() => { void annotate('linked').catch(error => new Notice(String(error))); }));
      menu.addItem(item => item.setTitle('Mark selected Markdown as an annotation').setIcon('highlighter').onClick(() => { void annotate('wrap').catch(error => new Notice(String(error))); }));
    }
  }));
  plugin.addCommand({ id: 'toggle-book-annotations', name: 'Toggle original / annotated reading', icon: 'book-open', callback: async () => {
    plugin.settings.bookShowAnnotations = plugin.settings.bookShowAnnotations === false;
    refresh(); await plugin.saveSettings();
    new Notice(plugin.settings.bookShowAnnotations ? 'Reading original with annotations' : 'Reading original only');
  } });
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    if (el.closest('.smn-export')) return;
    el.addClass('smn-book-reading');
    el.toggleClass('smn-original-only', plugin.settings.bookShowAnnotations === false);
    const marked: HTMLElement[] = [];
    const info = ctx.getSectionInfo(el);
    if (info?.text) {
      let cached = rangeCache.get(ctx.sourcePath);
      if (!cached || cached.text !== info.text) {
        cached = { text: info.text, ranges: annotationRanges(info.text) };
        if (rangeCache.size >= 8) rangeCache.delete(rangeCache.keys().next().value!);
        rangeCache.set(ctx.sourcePath, cached);
      }
      const ranges = cached.ranges;
      const visit = (node: HTMLElement) => {
        const section = ctx.getSectionInfo(node);
        if (section && ranges.some(range => section.lineStart > range.start && section.lineEnd < range.end)) {
          node.addClass('smn-note-content'); marked.push(node); return;
        }
        for (const child of Array.from(node.children)) visit(child as HTMLElement);
      };
      visit(el);
    }
    const child = new MarkdownRenderChild(el);
    const removeGroup = groups.add(el, ctx);
    sections.set(el, { path: ctx.sourcePath, bounds: () => ctx.getSectionInfo(el) });
    child.register(() => { removeGroup(); sections.delete(el); el.removeClass('smn-book-reading', 'smn-original-only'); marked.forEach(node => node.removeClass('smn-note-content')); });
    ctx.addChild(child);
  });
  plugin.registerEvent(plugin.app.workspace.on('file-menu', (menu, file) => {
    if (file instanceof TFile && file.extension === 'md') {
      menu.addItem(item => item.setTitle('Toggle original / annotated reading').setIcon('book-open').onClick(async () => {
        plugin.settings.bookShowAnnotations = plugin.settings.bookShowAnnotations === false; refresh(); await plugin.saveSettings();
      }));
    }
  }));
  // Settings updates can change visibility without re-rendering the document.
  plugin.registerEvent(plugin.app.workspace.on('layout-change', refresh));
  plugin.register(() => {
    groups.dispose();
    readingGroups.delete(plugin);
    for (const el of sections.keys()) {
      el.removeClass('smn-book-reading', 'smn-original-only', 'smn-note-content');
      el.querySelectorAll('.smn-note-content').forEach(node => node.removeClass('smn-note-content'));
    }
    sections.clear();
    rangeCache.clear();
  });
}
