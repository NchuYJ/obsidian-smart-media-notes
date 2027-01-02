import { unzipSync } from 'fflate';
import type { BookChapter, BookDocument } from './types';
import { stableId } from './types';

const MAX_FILE = 64 * 1024 * 1024;
const MAX_EXPANDED = 128 * 1024 * 1024;
const elements = (node: Document | Element, name: string): Element[] =>
  Array.from(node.querySelectorAll('*')).filter(el => el.localName.toLowerCase().split(':').pop() === name);
const text = (node: Document | Element, name: string) => elements(node, name)[0]?.textContent?.trim() || '';
const epubType = (el: Element) => el.getAttribute('epub:type') || el.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '';

export function resolveEntry(base: string, href: string): string | undefined {
  try {
    const value = decodeURIComponent(href.split(/[?#]/)[0]);
    if (!value || /^[\\/]/.test(value) || /[:\\\x00-\x1f]/.test(value)) return undefined;
    const parts = base.split('/').slice(0, -1);
    for (const part of value.split('/')) {
      if (part === '..') { if (!parts.length) return undefined; parts.pop(); }
      else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
  } catch { return undefined; }
}

function xml(bytes: Uint8Array): Document {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const value = new TextDecoder(encoding).decode(bytes).replace(/<!DOCTYPE[^>[\]]*(?:\[[\s\S]*?\]\s*)?>/gi, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(value)) throw new Error('Unsupported XML declaration in EPUB.');
  const doc = new DOMParser().parseFromString(value, 'application/xml');
  if (elements(doc, 'parsererror').length) throw new Error('Invalid EPUB XML.');
  return doc;
}

interface NavEntry { title: string; level: number; href: string; group?: boolean; }
function navigation(doc: Document, base: string, ncx: boolean): NavEntry[] {
  const result: NavEntry[] = [];
  const root = ncx ? elements(doc, 'navmap')[0] : elements(doc, 'nav').find(el => /\btoc\b/.test(epubType(el)));
  if (!root) return result;
  const visit = (node: Element, level: number) => {
    if (node.localName.toLowerCase() === (ncx ? 'navpoint' : 'li')) {
      const targets = elements(node, ncx ? 'content' : 'a');
      const own = targets.find(target => {
        let parent = target.parentElement;
        while (parent && parent !== node) {
          if (parent.localName.toLowerCase() === (ncx ? 'navpoint' : 'li')) return false;
          parent = parent.parentElement;
        }
        return parent === node;
      });
      const target = own || targets[0];
      const href = target?.getAttribute(ncx ? 'src' : 'href');
      const path = href && resolveEntry(base, href);
      if (path) {
        const fragment = href.includes('#') ? '#' + href.split('#').slice(1).join('#') : '';
        const title = ncx ? text(elements(node, 'navlabel')[0] || node, 'text')
          : own?.textContent?.trim() || Array.from(node.children).find(child => !['ol', 'ul'].includes(child.localName))?.textContent?.trim();
        result.push({ title: title || `Section ${result.length + 1}`, level, href: path + fragment, ...(!own ? { group: true } : {}) });
      }
      level++;
    }
    for (const child of Array.from(node.children)) visit(child, level);
  };
  visit(root, 1);
  return result.filter((entry, i) => entry.group || result.findIndex(other => !other.group && other.href === entry.href) === i);
}

function pageNavigation(doc: Document, base: string, ncx: boolean): Map<string, string> {
  const result = new Map<string, string>();
  const root = ncx ? elements(doc, 'pagelist')[0] : elements(doc, 'nav').find(el => /\bpage-list\b/.test(epubType(el)));
  if (!root) return result;
  for (const target of elements(root, ncx ? 'pagetarget' : 'a')) {
    const href = ncx ? elements(target, 'content')[0]?.getAttribute('src') : target.getAttribute('href');
    if (!href?.includes('#')) continue;
    const path = resolveEntry(base, href);
    let anchor = href.slice(href.indexOf('#') + 1);
    try { anchor = decodeURIComponent(anchor); } catch { /* Literal anchor. */ }
    const label = ncx ? text(target, 'text') || target.getAttribute('value') : target.textContent?.trim();
    if (path && anchor && label) result.set(path + '#' + anchor, label);
  }
  return result;
}

// Split nested XHTML at TOC anchors while retaining ancestor markup in each slice.
function splitBody(body: Element, chapters: BookChapter[], stops: Map<string, BookChapter>): void {
  let current = chapters[0];
  const roots = new Map<BookChapter, Element>();
  const copies = new Map<BookChapter, Map<Element, Element>>();
  const owners = new WeakMap<Element, BookChapter>();
  const root = (chapter: BookChapter) => {
    let el = roots.get(chapter);
    if (!el) { el = body.ownerDocument.createElement('div'); roots.set(chapter, el); }
    return el;
  };
  const parentFor = (ancestors: Element[]) => {
    let parent = root(current);
    let map = copies.get(current);
    if (!map) { map = new Map(); copies.set(current, map); }
    for (const ancestor of ancestors) {
      let copy = map.get(ancestor);
      if (!copy) {
        copy = ancestor.cloneNode(false) as Element;
        if (owners.get(ancestor) !== current) copy.removeAttribute('id');
        parent.appendChild(copy); map.set(ancestor, copy);
      }
      parent = copy;
    }
    return parent;
  };
  const walk = (node: Node, ancestors: Element[]) => {
    if (node.nodeType === 1) {
      const el = node as Element;
      current = stops.get(el.getAttribute('id') || '') || current;
      owners.set(el, current);
      parentFor([...ancestors, el]);
      for (const child of Array.from(el.childNodes)) walk(child, [...ancestors, el]);
    } else if (node.nodeType === 3) parentFor(ancestors).appendChild(node.cloneNode());
  };
  for (const node of Array.from(body.childNodes)) walk(node, []);
  for (const chapter of chapters) chapter.html = roots.get(chapter)?.innerHTML || '';
}

export function readBookEpub(buffer: ArrayBuffer, fallback: string): BookDocument {
  if (buffer.byteLength > MAX_FILE) throw new Error('EPUB exceeds the 64 MiB import limit.');
  let total = 0, count = 0;
  const files = unzipSync(new Uint8Array(buffer), { filter: entry => {
    if (++count > 10000) throw new Error('EPUB has too many archive entries.');
    const size = entry.compression === 0 ? entry.size : entry.originalSize;
    total += size;
    if (size > 32 * 1024 * 1024 || total > MAX_EXPANDED) throw new Error('EPUB expanded content exceeds the import limit.');
    return !entry.name.endsWith('/') && resolveEntry('', entry.name) === entry.name;
  } });
  const get = (path: string) => {
    if (!files[path]) throw new Error(`Missing EPUB resource: ${path}`);
    return xml(files[path]);
  };
  if (files['META-INF/encryption.xml']) {
    const encrypted = get('META-INF/encryption.xml');
    if (elements(encrypted, 'encryptionmethod').some(el => !/idpf.org\/2008\/embedding|adobe.com\/pdf\/enc#RC/.test(el.getAttribute('Algorithm') || ''))) {
      throw new Error('Encrypted EPUB content is not supported. Use an unencrypted book.');
    }
  }
  const container = get('META-INF/container.xml');
  const packagePath = resolveEntry('', elements(container, 'rootfile')[0]?.getAttribute('full-path') || '');
  if (!packagePath) throw new Error('EPUB package path is missing.');
  const opf = get(packagePath);
  const items = elements(opf, 'item');
  const byId = new Map(items.map(item => [item.getAttribute('id'), item]));
  const paths: string[] = [];
  for (const el of elements(opf, 'itemref')) {
    const item = byId.get(el.getAttribute('idref'));
    const path = item && resolveEntry(packagePath, item.getAttribute('href') || '');
    if (path && /xhtml|html/.test(item?.getAttribute('media-type') || '')) paths.push(path);
  }
  // Notes are sometimes non-linear spine items or standalone XHTML resources.
  // Include explicitly linked note documents so references can survive conversion.
  for (let i = 0; i < paths.length; i++) {
    const bytes = files[paths[i]];
    if (!bytes) continue;
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html');
    for (const link of Array.from(doc.querySelectorAll('a[href]'))) {
      if (!/\bnoteref\b/.test(epubType(link)) && link.getAttribute('role') !== 'doc-noteref') continue;
      const target = resolveEntry(paths[i], link.getAttribute('href') || '');
      if (target && !paths.includes(target) && files[target] && /\.x?html?$/i.test(target)) paths.push(target);
    }
  }
  const warnings: string[] = [];
  let nav: NavEntry[] = [];
  const pageLabels = new Map<string, string>();
  const navItem = items.find(item => /\bnav\b/.test(item.getAttribute('properties') || ''));
  const ncx = items.find(item => item.getAttribute('media-type') === 'application/x-dtbncx+xml');
  for (const [item, legacy] of [[navItem, false], [ncx, true]] as const) {
    if (!item) continue;
    const path = resolveEntry(packagePath, item.getAttribute('href') || '');
    try { if (path) {
      const document = get(path);
      if (!nav.length) nav = navigation(document, path, legacy);
      for (const [key, label] of pageNavigation(document, path, legacy)) if (!pageLabels.has(key)) pageLabels.set(key, label);
    } }
    catch { warnings.push('The navigation document could not be read; using content headings.'); }
  }
  const chapters: BookChapter[] = [];
  let currentPage = '';
  for (const path of [...new Set(paths)]) {
    const bytes = files[path];
    if (!bytes) throw new Error(`Missing EPUB chapter: ${path}`);
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html');
    const body = doc.body;
    for (const target of Array.from(body.querySelectorAll('[id]'))) {
      const label = pageLabels.get(path + '#' + target.getAttribute('id'));
      if (!label || /pagebreak/.test(epubType(target)) || target.getAttribute('role') === 'doc-pagebreak') continue;
      const marker = doc.createElement('span'); marker.setAttribute('role', 'doc-pagebreak'); marker.setAttribute('title', label);
      target.parentNode?.insertBefore(marker, target);
    }
    const positions = new Map(Array.from(body.querySelectorAll('[id]')).map((el, i) => [el.getAttribute('id'), i]));
    const entries = nav.filter(entry => entry.href.split('#')[0] === path).filter(entry => {
      const anchor = entry.href.split('#')[1];
      if (!anchor) return true;
      let decoded = anchor;
      try { decoded = decodeURIComponent(anchor); } catch { /* Keep literal anchors. */ }
      if (positions.has(decoded)) { entry.href = path + '#' + decoded; return true; }
      warnings.push(`Missing chapter anchor: ${entry.href}`); return false;
    });
    if (!entries.length) {
      const headings = Array.from(body.querySelectorAll('h1,h2,h3,h4,h5,h6'));
      const baseLevel = Math.min(...headings.map(el => Number(el.tagName.slice(1))));
      for (const [i, heading] of headings.entries()) {
        if (!heading.id) heading.id = `smn-heading-${i}-${stableId(heading.textContent || '')}`;
        entries.push({ title: heading.textContent?.trim() || `Section ${i + 1}`, level: Number(heading.tagName.slice(1)) - baseLevel + 1, href: `${path}#${heading.id}` });
      }
      if (!entries.length) entries.push({ title: doc.title || `Chapter ${chapters.length + 1}`, level: 1, href: path });
      warnings.push(`No usable table of contents for ${path}; using headings and reading order.`);
    } else {
      entries.sort((a, b) => (a.href.includes('#') ? positions.get(a.href.split('#')[1]) ?? 0 : -1)
        - (b.href.includes('#') ? positions.get(b.href.split('#')[1]) ?? 0 : -1));
    }
    if (entries[0].href.includes('#')) entries.unshift({ title: 'Front matter', level: entries[0].level, href: path });
    const units = entries.map((entry, i) => ({ ...entry, id: stableId(entry.group ? `group:${entry.href}:${entry.title}:${i}` : entry.href), html: '', pages: [] as string[], startPage: '' }));
    const stops = new Map<string, BookChapter>();
    for (const unit of units) {
      if (unit.group) continue;
      const id = unit.href.split('#')[1];
      if (id) {
        let decoded = id;
        try { decoded = decodeURIComponent(id); } catch { /* Keep literal anchors. */ }
        if (!Array.from(body.querySelectorAll('[id]')).some(el => el.getAttribute('id') === decoded)) warnings.push(`Missing chapter anchor: ${unit.href}`);
        stops.set(decoded, unit);
      }
    }
    splitBody(body, units.filter(unit => !unit.group), stops);
    for (const unit of units) {
      unit.startPage = currentPage;
      if (unit.group) { chapters.push(unit); continue; }
      const fragment = new DOMParser().parseFromString(unit.html, 'text/html');
      unit.pages = Array.from(fragment.querySelectorAll('[epub\\:type], [role]'))
        .filter(el => /\bpagebreak\b/.test(epubType(el)) || el.getAttribute('role') === 'doc-pagebreak')
        .map(el => el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent?.trim() || '')
        .filter(Boolean);
      if (unit.pages.length) currentPage = unit.pages[unit.pages.length - 1];
      if (fragment.body.textContent?.trim() || fragment.querySelector('img,image,svg')) chapters.push(unit);
    }
  }
  const assets = new Map<string, Uint8Array>();
  for (const item of items) {
    if (!/^image\//.test(item.getAttribute('media-type') || '')) continue;
    const path = resolveEntry(packagePath, item.getAttribute('href') || '');
    if (path && files[path]) assets.set(path, files[path]);
  }
  if (!chapters.length) throw new Error('No readable chapters found in this EPUB.');
  return { title: text(opf, 'title') || fallback, author: text(opf, 'creator'), language: text(opf, 'language'), chapters, assets, warnings };
}
