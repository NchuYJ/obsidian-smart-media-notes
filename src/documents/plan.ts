import TurndownService from 'turndown';
import type { BookChapter, BookDocument, BookPlan, ImportOptions } from './types';
import { safeName, stableId, vaultPath } from './types';
import { resolveEntry } from './epub';

export function relativeLink(from: string, to: string): string {
  const a = from.split('/').slice(0, -1), b = to.split('/');
  while (a.length && a[0] === b[0]) { a.shift(); b.shift(); }
  return '../'.repeat(a.length) + b.join('/');
}

interface Group { path: string; title: string; chapters: BookChapter[]; }
const blockSelector = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,table';
const anchorBlock = (el: Element): Element => {
  if (el.hasAttribute('data-smn-page')) {
    const next = el.nextElementSibling;
    if (next) return next.matches(blockSelector) ? next : next.querySelector(blockSelector) || next;
  }
  return el.closest(blockSelector) || el.querySelector(blockSelector) || el;
};
const inlineBlock = (el: Element) => /^(p|h[1-6]|li)$/i.test(el.localName);
const headingText = (value: string) => value.replace(/[\r\n]/g, ' ').replace(/[\\`*_<>{}[\]#!|]/g, '\\$&');
const hasContent = (doc: Document) => Boolean(doc.body.textContent?.replace(/\u2060/g, '').trim() || doc.body.querySelector('img,image,svg,table,math'));

function prepareChapter(chapter: BookChapter, initialPage: string, pages?: Set<string>): Document {
  const doc = new DOMParser().parseFromString(chapter.html, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,form,input,button,video,audio,source,track,base,template,foreignObject').forEach(el => el.remove());
  for (const el of Array.from(doc.body.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      if (!/^(id|class|src|href|xlink:href|alt|title|aria-label|role|epub:type|colspan|rowspan|align|width|height|xmlns|display|mathvariant|encoding)$/.test(attr.name)) el.removeAttribute(attr.name);
    }
    const kind = el.getAttribute('epub:type') || el.getAttribute('role') || '';
    if (!/pagebreak/.test(kind)) continue;
    const page = el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent?.trim() || '';
    const marker = doc.createElement('span');
    marker.setAttribute('data-smn-page', page); marker.textContent = '\u2060';
    if (el.textContent?.trim() && el.textContent.trim() !== page) {
      el.parentNode?.insertBefore(marker, el); el.removeAttribute('epub:type'); el.removeAttribute('role');
    } else { if (el.id) marker.id = el.id; el.replaceWith(marker); }
  }
  // Some publishers put IDs directly on bold/italic runs outside paragraphs.
  // Give the whole inline run a paragraph so its block ID stays outside emphasis.
  const inline = (node: Node): boolean => node.nodeType === 3 || node.nodeType === 1 && /^(a|abbr|b|bdi|bdo|br|cite|code|del|em|i|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)$/i.test((node as Element).localName);
  for (const el of Array.from(doc.querySelectorAll('[id]'))) {
    if (el.closest(blockSelector) || !inline(el) || el.querySelector(blockSelector)) continue;
    let run: Node = el;
    while (run.parentNode && inline(run.parentNode)) run = run.parentNode;
    while (run.previousSibling && inline(run.previousSibling)) run = run.previousSibling;
    const paragraph = doc.createElement('p');
    run.parentNode!.insertBefore(paragraph, run);
    while (run && inline(run)) {
      const next = run.nextSibling; paragraph.appendChild(run); if (!next) break; run = next;
    }
  }
  // Assign paragraph identity before a page subset changes paragraph numbering.
  Array.from(doc.querySelectorAll('p')).forEach((el, i) => el.setAttribute('data-smn-paragraph', `smn-${stableId(`${chapter.href}:${i}:${el.textContent}`)}`));
  if (pages?.size) {
    let page = initialPage;
    const walk = (node: Node): void => {
      if (node.nodeType === 1) {
        const el = node as Element;
        if (el.hasAttribute('data-smn-page')) {
          page = el.getAttribute('data-smn-page') || '';
          if (!pages.has(page)) el.remove();
          return;
        }
        for (const child of Array.from(el.childNodes)) walk(child);
        if (!el.childNodes.length && !pages.has(page)) el.remove();
      } else if (node.nodeType === 3 && !pages.has(page)) node.parentNode?.removeChild(node);
    };
    walk(doc.body);
  }
  return doc;
}
export function planBook(book: BookDocument, options: ImportOptions, documentId: string, sourcePath: string): BookPlan {
  const root = vaultPath(options.folder);
  const initialPages = new Map<string, string>();
  let publisherPage = '';
  for (const chapter of book.chapters) {
    initialPages.set(chapter.id, chapter.startPage ?? publisherPage);
    if (chapter.startPage !== undefined) publisherPage = chapter.startPage;
    if (chapter.pages.length) publisherPage = chapter.pages[chapter.pages.length - 1];
  }
  const selected = book.chapters.filter(ch => options.selected.has(ch.id)
    && (!options.pages?.size || [initialPages.get(ch.id) || '', ...ch.pages].some(page => options.pages!.has(page))));
  if (!selected.length) throw new Error('Select at least one chapter.');
  const selectedIds = new Set(selected.map(chapter => chapter.id));
  const warnings = [...book.warnings];
  const groups: Group[] = [];
  const parents: string[] = [];
  for (const chapter of book.chapters) {
    parents.length = Math.max(0, chapter.level - 1);
    parents[chapter.level - 1] = safeName(chapter.title);
    if (!selectedIds.has(chapter.id)) continue;
    if (!groups.length || (options.depth > 0 && chapter.level <= options.depth)) {
      const number = String(groups.length + 1).padStart(3, '0');
      const dirs = options.hierarchy && options.depth > 0 ? parents.slice(0, chapter.level - 1).filter(Boolean) : [];
      groups.push({ title: options.depth === 0 ? book.title : chapter.title,
        path: [root, 'Chapters', ...dirs, `${number} ${safeName(options.depth === 0 ? book.title : chapter.title)}.md`].join('/'), chapters: [] });
    }
    groups[groups.length - 1].chapters.push(chapter);
  }
  const assets = new Map<string, { path: string; bytes: Uint8Array }>();
  const targets = new Map<string, { path: string; anchor: string }>();
  const parsed = new Map<string, Document>();
  for (const group of groups) for (const chapter of group.chapters) {
    const doc = prepareChapter(chapter, initialPages.get(chapter.id) || '', options.pages);
    parsed.set(chapter.id, doc);
    if (!chapter.group && !hasContent(doc)) continue;
    const base = chapter.href.split('#')[0];
    targets.set(chapter.href, { path: group.path, anchor: `smn-${chapter.id}` });
    if (!targets.has(base)) targets.set(base, { path: group.path, anchor: `smn-${chapter.id}` });
    const firstHeading = doc.body.querySelector('h1,h2,h3,h4,h5,h6');
    // Reuse the publisher heading when it already names this chapter. Its IDs
    // resolve to the same chapter block rather than an extra visible heading.
    const normalized = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    if (firstHeading && normalized(firstHeading.textContent || '') === normalized(chapter.title)) {
      firstHeading.setAttribute('data-smn-title', 'true');
    }
    const blockAnchors = new Map<Element, string>();
    for (const el of Array.from(doc.querySelectorAll('[id]'))) {
      const key = `${base}#${el.getAttribute('id')}`;
      const block = anchorBlock(el);
      const anchor = block.hasAttribute('data-smn-title') ? `smn-${chapter.id}` : blockAnchors.get(block) || `smn-${stableId(key)}`;
      blockAnchors.set(block, anchor);
      targets.set(key, { path: group.path, anchor });
    }
  }
  let contentCount = 0;
  const files = groups.map((group, position) => {
    const sections: string[] = [];
    for (const chapter of group.chapters) {
      if (chapter.group) { sections.push(`## ${headingText(chapter.title)} ^smn-${chapter.id}`); continue; }
      const doc = parsed.get(chapter.id)!;
      if (!hasContent(doc)) continue;
      contentCount++;
      const titleHeading = doc.querySelector('[data-smn-title]');
      if (titleHeading) {
        const marker = doc.createElement('span');
        marker.setAttribute('data-smn-anchor', `smn-${chapter.id}`);
        marker.setAttribute('data-smn-inline', 'true'); marker.textContent = '\u2060';
        titleHeading.appendChild(marker);
      }
      for (const el of Array.from(doc.querySelectorAll('[id]'))) {
        const key = `${chapter.href.split('#')[0]}#${el.getAttribute('id')}`;
        if (targets.get(key)?.anchor === `smn-${chapter.id}`) continue;
        const block = anchorBlock(el);
        if (block.querySelector('[data-smn-anchor]')) continue;
        const marker = doc.createElement('span');
        marker.setAttribute('data-smn-anchor', targets.get(key)!.anchor);
        marker.setAttribute('data-smn-inline', String(inlineBlock(block)));
        marker.textContent = '\u2060';
        block.appendChild(marker);
      }
      // Add stable anchors to paragraphs that have no publisher IDs.
      Array.from(doc.querySelectorAll('p')).forEach(el => {
        if (el.querySelector('[data-smn-anchor]')) return;
        if (!el.textContent?.replace(/\u2060/g, '').trim() && !el.querySelector('img,image,svg,math')) return;
        const marker = doc.createElement('span');
        marker.setAttribute('data-smn-anchor', el.getAttribute('data-smn-paragraph')!);
        marker.setAttribute('data-smn-inline', 'true');
        marker.textContent = '\u2060';
        el.appendChild(marker);
      });
      const converter = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
      // Kept HTML tables/MathML also need safe, vault-relative resource URLs.
      for (const el of Array.from(doc.querySelectorAll('img,image'))) {
        const href = el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href') || '';
        const path = resolveEntry(chapter.href.split('#')[0], href), bytes = path && book.assets.get(path);
        el.removeAttribute('src'); el.removeAttribute('href'); el.removeAttribute('xlink:href');
        if (!path || !bytes) { warnings.push(`Image unavailable or external: ${href}`); continue; }
        const output = `${root}/_resources/assets/${stableId(path)}-${safeName(path.split('/').pop() || 'image')}`;
        assets.set(path, { path: output, bytes });
        const url = relativeLink(group.path, output);
        if (/\.svg$/i.test(path)) {
          warnings.push(`SVG kept as an attachment: ${path}`);
          const link = doc.createElement('a'); link.setAttribute('href', url); link.textContent = 'SVG image'; el.replaceWith(link);
        } else { el.setAttribute('data-smn-image-url', url); el.setAttribute('src', url); }
      }
      for (const el of Array.from(doc.querySelectorAll('[href],[xlink\\:href]'))) {
        const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
        el.removeAttribute('href'); el.removeAttribute('xlink:href');
        if (el.localName !== 'a') continue;
        let url = '';
        if (/^(https?:|mailto:)/i.test(href)) url = href.replace(/[<>\r\n]/g, '');
        else if (href.startsWith('_assets/') || href.startsWith('../')) {
          // Only recognize generated SVG paths by their actual asset output.
          if ([...assets.values()].some(asset => relativeLink(group.path, asset.path) === href)) url = href;
        }
        if (!url) {
          const base = chapter.href.split('#')[0];
          const path = href.startsWith('#') ? base : resolveEntry(base, href);
          let fragment = href.includes('#') ? '#' + href.split('#').slice(1).join('#') : '';
          try { fragment = decodeURIComponent(fragment); } catch { /* Literal anchor. */ }
          const target = path && targets.get(path + fragment);
          if (target) url = `${relativeLink(group.path, target.path)}#^${target.anchor}`;
        }
        if (url) { el.setAttribute('data-smn-link-url', url); el.setAttribute('href', url); }
        else if (href) warnings.push(`Link target not imported: ${href}`);
      }
      converter.addRule('structured-html', {
        filter: node => ['table', 'math'].includes(node.nodeName.toLowerCase()),
        replacement: (_content, node) => {
          const el = node as Element;
          const markers = Array.from(el.querySelectorAll('[data-smn-anchor]'));
          const anchor = markers[0]?.getAttribute('data-smn-anchor');
          markers.forEach(marker => marker.remove());
          return `\n\n${el.outerHTML}${anchor ? `\n\n^${anchor}` : ''}\n\n`;
        },
      });
      converter.addRule('source-markers', {
        filter: node => node.nodeType === 1 && ((node as Element).hasAttribute('data-smn-anchor') || (node as Element).hasAttribute('data-smn-page')),
        replacement: (_content, node) => {
          const el = node as Element;
          return el.hasAttribute('data-smn-anchor') ? el.getAttribute('data-smn-inline') === 'true' ? ` ^${el.getAttribute('data-smn-anchor')}` : `\n\n^${el.getAttribute('data-smn-anchor')}\n\n`
            : `\n\n%%smn-page:${el.getAttribute('data-smn-page')?.replace(/[%\r\n]/g, '')}%%\n\n`;
        },
      });
      converter.addRule('images', {
        filter: node => ['img', 'image'].includes(node.nodeName.toLowerCase()),
        replacement: (_content, node) => {
          const el = node as Element;
          const url = el.getAttribute('data-smn-image-url');
          return url ? `![${(el.getAttribute('alt') || '').replace(/[\[\]\r\n]/g, '')}](<${url}>)` : el.getAttribute('alt') || '';
        },
      });
      converter.addRule('links', {
        filter: 'a',
        replacement: (content, node) => {
          const href = (node as Element).getAttribute('data-smn-link-url');
          return href ? `[${content}](<${href}>)` : content;
        },
      });
      const markdown = converter.turndown(doc.body).trim();
      const initialPage = (initialPages.get(chapter.id) || '').replace(/[%\r\n]/g, '');
      const prefix = initialPage ? `%%smn-page:${initialPage}%%\n\n` : '';
      if (markdown) sections.push(titleHeading ? `${prefix}${markdown}` : `## ${headingText(chapter.title)} ^smn-${chapter.id}\n\n${prefix}${markdown}`);
    }
    const navigation = [
      position > 0 ? `[Previous](<${relativeLink(group.path, groups[position - 1].path)}>)` : '',
      `[Contents](<${relativeLink(group.path, `${root}/Contents.md`)}>)`,
      position + 1 < groups.length ? `[Next](<${relativeLink(group.path, groups[position + 1].path)}>)` : '',
    ].filter(Boolean).join(' · ');
    const metadata = frontmatter({ 'smn-document-id': documentId, 'smn-role': 'body', 'smn-title': book.title,
      'smn-source': sourcePath, 'smn-language': book.language, 'smn-chapter': group.title, 'smn-order': String(position + 1), author: book.author });
    return { path: group.path, data: `${metadata}\n%%smn-navigation%%\n${navigation}\n%%/smn-navigation%%\n\n${sections.join('\n\n')}\n` };
  });
  if (!contentCount) throw new Error('No content matches the selected chapters or page labels.');
  const indexPath = `${root}/Contents.md`;
  const index = `${frontmatter({ 'smn-document-id': documentId, 'smn-role': 'index', 'smn-title': book.title, 'smn-source': sourcePath, 'smn-language': book.language })}\n# ${headingText(book.title)}\n\n`
    + groups.map(group => `- [${group.title.replace(/[\[\]\r\n]/g, '')}](<${relativeLink(indexPath, group.path)}>)`).join('\n') + '\n';
  return { root, indexPath, files: [...files, { path: indexPath, data: index }, ...[...assets.values()].map(asset => ({ path: asset.path, data: asset.bytes }))], warnings: [...new Set(warnings)] };
}

function frontmatter(data: Record<string, string>): string {
  return '---\n' + Object.entries(data).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n') + '\n---\n';
}
