import { Notice, type MarkdownPostProcessorContext } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { annotationRanges } from './annotations';
import { annotationMetadata, annotationPresentation, annotationSource, passageText, type AnnotationRange } from './annotationMetadata';
import { highlightPassage } from './annotationPassage';
import { styleAnnotation } from './annotationAppearance';

interface Entry { el: HTMLElement; ctx: MarkdownPostProcessorContext; }
interface Block { node: HTMLElement; start: number; end: number; }
const classes = ['smn-note-region', 'smn-note-first', 'smn-note-last', 'smn-note-collapsed', 'smn-note-line', 'smn-annotation-declaration', 'smn-annotation-empty'];

/** Keep renderer-owned sections in place; one header controls all native blocks. */
export class AnnotationGroups {
  private entries = new Set<Entry>();
  private cleanups: Array<() => void> = [];
  private states = new WeakMap<HTMLElement, Map<string, { open: boolean; collapsed: boolean }>>();
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  constructor(private plugin: SmartMediaNotesPlugin) {}
  refresh(): void { this.schedule(); }
  private highlight(node: HTMLElement, metadata: ReturnType<typeof annotationMetadata>) {
    return this.plugin.settings.annotationHighlightSource !== false && this.plugin.settings.bookShowAnnotations !== false
      ? highlightPassage(node, passageText(metadata?.anchor?.quote || ''), passageText(metadata?.anchor?.before || ''), passageText(metadata?.anchor?.after || ''))
      : { marks: [] as HTMLElement[], dispose() {} };
  }
  add(el: HTMLElement, ctx: MarkdownPostProcessorContext): () => void {
    if (!el.ownerDocument) return () => {};
    const entry = { el, ctx }; this.entries.add(entry); this.schedule();
    return () => { this.entries.delete(entry); this.schedule(); };
  }
  dispose(): void {
    this.disposed = true; clearTimeout(this.timer); this.clear(); this.entries.clear();
  }
  private schedule(): void {
    if (this.disposed) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.render(), 0);
  }
  private clear(): void { this.cleanups.splice(0).reverse().forEach(cleanup => cleanup()); }
  private render(): void {
    this.clear();
    const scopes = new Map<HTMLElement, Map<string, Entry[]>>();
    for (const entry of this.entries) {
      if (!entry.el.isConnected || entry.el.closest('.markdown-source-view,.smn-export')) continue;
      const scope = entry.el.closest<HTMLElement>('.markdown-preview-sizer,.markdown-preview-view,.markdown-reading-view');
      if (!scope) continue;
      const key = `${entry.ctx.docId || ''}:${entry.ctx.sourcePath}`;
      if (!scopes.has(scope)) scopes.set(scope, new Map());
      const documents = scopes.get(scope)!;
      if (!documents.has(key)) documents.set(key, []); documents.get(key)!.push(entry);
    }
    for (const [scope, documents] of scopes) for (const entries of documents.values()) this.renderDocument(scope, entries);
  }
  private renderDocument(scope: HTMLElement, entries: Entry[]): void {
    const snapshots = entries.map(entry => ({ ...entry, info: entry.ctx.getSectionInfo(entry.el) })).filter(entry => entry.info);
    const text = snapshots[0]?.info?.text; if (!text) return;
    const ranges = annotationRanges(text), blocks: Block[] = [];
    const lines = text.split(/\r?\n/), metadata = ranges.map(range => annotationMetadata(text, range, lines)), ids = new Map<string, number>();
    const presentations = ranges.map((range, index) => annotationPresentation(text, range, metadata[index], lines));
    metadata.forEach(data => { if (data) ids.set(data.id, (ids.get(data.id) || 0) + 1); });
    // Descend only when a section straddles a region boundary. Existing widgets stay mounted.
    const visit = (node: HTMLElement, ctx: MarkdownPostProcessorContext) => {
      const info = ctx.getSectionInfo(node); if (!info) return;
      const contained = ranges.some(range => info.lineStart >= range.start && info.lineEnd <= range.end);
      const outside = ranges.every(range => info.lineEnd < range.start || info.lineStart > range.end);
      const crossesHeader = presentations.some(presentation => presentation.headerLines.some(line => line >= info.lineStart && line <= info.lineEnd)
        && info.lineStart !== info.lineEnd);
      if ((contained && (!crossesHeader || node.matches('h1,h2,h3,h4,h5,h6,p'))) || outside || !node.children.length) { blocks.push({ node, start: info.lineStart, end: info.lineEnd }); return; }
      const before = blocks.length;
      for (const child of Array.from(node.children)) visit(child as HTMLElement, ctx);
      if (blocks.length === before && contained) blocks.push({ node, start: info.lineStart, end: info.lineEnd });
    };
    snapshots.forEach(entry => visit(entry.el, entry.ctx));
    const unique = blocks.filter((block, i) => !blocks.some((other, j) => i !== j && other.node !== block.node && other.node.contains(block.node)))
      .filter((block, i, all) => all.findIndex(other => other.node === block.node) === i);
    ranges.forEach((range, number) => {
      const members = unique.filter(block => block.start >= range.start && block.end <= range.end).sort((a, b) => a.start - b.start);
      const data = metadata[number], duplicated = data && ids.get(data.id)! > 1;
      if (!members.length) {
        const source = annotationSource(text, range, data);
        const target = source && unique.find(block => block.end >= source.start && block.start <= source.end && !ranges.some(note => block.start >= note.start && block.end <= note.end));
        if (target) {
          const highlight = this.highlight(target.node, data);
          this.cleanups.push(() => highlight.dispose());
        }
        return;
      }
      this.renderRegion(scope, entries[0].ctx.sourcePath, text, range, members, unique, data, !!duplicated, ranges);
    });
  }
  private key(path: string, range: AnnotationRange, id?: string, duplicated = false): string { return `${path}:${id || 'legacy'}:${!id || duplicated ? range.start : ''}`; }
  private state(scope: HTMLElement, key: string, collapsed: boolean) {
    let states = this.states.get(scope); if (!states) { states = new Map(); this.states.set(scope, states); }
    if (!states.has(key) || states.get(key)!.collapsed !== collapsed) states.set(key, { open: !collapsed, collapsed });
    return states.get(key)!;
  }
  private jump(path: string, line: number): void {
    void this.plugin.app.workspace.openLinkText(path, '', false, { eState: { line } }).catch(error => new Notice(String(error)));
  }
  private renderRegion(scope: HTMLElement, path: string, text: string, range: AnnotationRange, members: Block[], unique: Block[], metadata: ReturnType<typeof annotationMetadata>, duplicated: boolean, ranges: AnnotationRange[]): void {
      const state = this.state(scope, this.key(path, range, metadata?.id, duplicated), metadata?.collapsed === true);
      const first = members[0].node, doc = first.ownerDocument;
      const presentation = annotationPresentation(text, range, metadata), title = presentation.title;
      const lines = text.split(/\r?\n/), declarations = new Set<Block>();
      const empty = new Set(members.filter(block => !lines.slice(block.start, block.end + 1).join('\n').replace(/%%[\s\S]*?%%/g, '').trim()));
      for (const { node } of members) this.cleanups.push(styleAnnotation(node, this.plugin.settings));
      for (const block of empty) block.node.classList.add('smn-annotation-empty');
      // Some renderers give heading descendants their containing section's bounds.
      for (const line of presentation.headerLines) {
        const declaration = members.find(block => !declarations.has(block) && block.start <= line && block.end >= line
          && passageText(block.node.textContent || '') === passageText(lines[line]));
        if (declaration) declarations.add(declaration);
        else {
          // #Title without a space is plain Markdown text and may share a paragraph with its body.
          const block = members.find(block => block.start <= line && block.end >= line);
          if (block) {
            const label = passageText(lines[line].replace(/#/g, '\ue000')).replace(/\ue000/g, '#');
            const hidden = highlightPassage(block.node, label);
            hidden.marks.forEach(mark => mark.classList.add('smn-annotation-declaration'));
            this.cleanups.push(hidden.dispose);
          }
        }
      }
      // Hidden inline title/tag declarations must not leave their <br> or whitespace behind.
      for (const { node } of members.filter(block => !declarations.has(block))) {
        if (!node.querySelector('mark.smn-annotation-declaration')) continue;
        const breaks: HTMLElement[] = [], spaces: Array<[Text, string]> = [];
        let body = false;
        const visit = (child: Node) => {
          if (body) return;
          if (child.nodeType === 3) {
            if (child.textContent?.trim()) {
              body = true;
              const text = child.textContent, compact = text.replace(/^(?:[ \t]*\r?\n)+/, '');
              if (compact !== text) { spaces.push([child as Text, text]); child.textContent = compact; }
            }
            else { spaces.push([child as Text, child.textContent || '']); child.textContent = ''; }
          } else if (child.nodeType === 1) {
            const element = child as HTMLElement;
            if (element.classList.contains('smn-annotation-declaration')) return;
            if (element.tagName === 'BR') { element.classList.add('smn-annotation-declaration'); breaks.push(element); }
            else if (element.matches('img,audio,video,iframe,button,input,hr,table')) body = true;
            else Array.from(child.childNodes).forEach(visit);
          }
        };
        Array.from(node.childNodes).forEach(visit);
        this.cleanups.push(() => { breaks.forEach(node => node.classList.remove('smn-annotation-declaration')); spaces.forEach(([node, text]) => { node.textContent = text; }); });
      }
      const body = doc.createElement(first.tagName === 'P' || /^H[1-6]$/.test(first.tagName) ? 'span' : 'div');
      body.className = 'smn-annotation-first-content';
      body.append(...Array.from(first.childNodes)); first.append(body);
      const header = doc.createElement('span'); header.className = 'smn-annotation-header'; first.prepend(header);
      const button = (name: string, label: string) => {
        const el = doc.createElement('button'); el.type = 'button'; el.className = name; el.textContent = label; header.append(el); return el;
      };
      const heading = doc.createElement('span'); heading.className = 'smn-annotation-toggle';
      heading.setAttribute('role', 'button'); heading.tabIndex = 0; header.append(heading);
      heading.setAttribute('aria-label', title || 'Toggle annotation');
      const chevron = doc.createElement('span'); chevron.className = 'smn-annotation-chevron'; chevron.setAttribute('aria-hidden', 'true');
      heading.append(chevron);
      if (title) { const label = doc.createElement('span'); label.className = 'smn-annotation-title'; label.textContent = title; heading.append(label); }
      for (const tag of presentation.tags) { const el = doc.createElement('span'); el.className = 'smn-annotation-tag'; el.textContent = '#' + tag; heading.append(el); }
      if (declarations.has(members[0]) || empty.has(members[0])) body.classList.add('smn-annotation-declaration');
      members.slice(1).filter(block => declarations.has(block)).forEach(({ node }) => node.classList.add('smn-annotation-declaration'));
      const source = annotationSource(text, range, metadata);
      const original = source || metadata?.anchor ? button('smn-annotation-source', '↖') : undefined;
      original?.setAttribute('aria-label', 'Return to original passage');
      const activate = () => {
        const open = state.open; heading.setAttribute('aria-expanded', String(open)); chevron.textContent = open ? '▾' : '▸';
        if (original) original.hidden = !open;
        members.forEach(({ node }, i) => {
          node.classList.add('smn-note-region'); node.classList.toggle('smn-note-first', i === 0); node.classList.toggle('smn-note-last', i === members.length - 1);
          node.classList.toggle('smn-note-collapsed', !open);
          node.classList.toggle('smn-note-line', !open && this.plugin.settings.annotationCollapsedStyle === 'line');
        });
      };
      heading.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); state.open = !state.open; activate(); }); activate();
      heading.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); event.stopPropagation(); state.open = !state.open; activate();
      });
      const targets = source ? unique.filter(block => block.end >= source.start && block.start <= source.end && !ranges.some(note => block.start >= note.start && block.end <= note.end)) : [];
      const target = targets[0]?.node;
      if (original) {
        original.disabled = !source;
        original.title = source ? metadata?.anchor?.quote || 'Return to original passage' : 'Original passage is unavailable or has changed; no position was guessed.';
        if (source && !target) original.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); this.jump(path, source.start); });
      }
      let pulseTimer: ReturnType<typeof setTimeout> | undefined;
      const focus = (node: HTMLElement) => {
        clearTimeout(pulseTimer); scope.querySelectorAll('.smn-annotation-focus').forEach(el => el.classList.remove('smn-annotation-focus'));
        node.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); node.classList.add('smn-annotation-focus');
        pulseTimer = setTimeout(() => node.classList.remove('smn-annotation-focus'), 1800);
      };
      if (target) {
        const highlight = this.highlight(target, metadata);
        original?.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); focus(highlight.marks[0] || target); });
        this.cleanups.push(() => highlight.dispose());
      }
      this.cleanups.push(() => {
        clearTimeout(pulseTimer); first.classList.remove('smn-annotation-focus'); target?.classList.remove('smn-annotation-focus');
        header.remove(); if (body.parentNode === first) body.replaceWith(...Array.from(body.childNodes));
        members.forEach(({ node }) => node.classList.remove(...classes));
      });
  }
}
