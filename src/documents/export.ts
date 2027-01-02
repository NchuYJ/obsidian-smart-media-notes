import MarkdownIt from 'markdown-it';
import { strToU8, zipSync } from 'fflate';
import { annotationRanges, onlyAnnotations, withoutAnnotations } from './annotations';
import { resolveEntry } from './epub';
import { safeName } from './types';
import { annotationMetadata, annotationPresentation } from './annotationMetadata';

export interface ExportChapter { path: string; title: string; markdown: string; annotationOnly?: boolean; }
export interface ExportAsset { path: string; bytes: Uint8Array; }
export interface ExportBook {
  id: string; title: string; author: string; language: string; chapters: ExportChapter[];
}
export type AssetLoader = (href: string, source: string) => Promise<ExportAsset | undefined>;
export const xmlEscape = (text: string): string => text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]!))
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');

export function exportMarkdown(markdown: string, annotations: boolean): string {
  // A note can be inserted next to a navigation link in the native editor.
  // Remove the generated navigation without swallowing any marked user notes.
  markdown = markdown.replace(/%%smn-navigation%%([\s\S]*?)%%\/smn-navigation%%/g,
    (_whole, content: string) => annotations ? onlyAnnotations(content) : '');
  const ranges = annotationRanges(markdown), boundaries = new Set(ranges.flatMap(range => [range.start, range.end]));
  const headings = new Map<number, string>();
  if (annotations) for (const range of ranges) {
    const metadata = annotationMetadata(markdown, range), header = annotationPresentation(markdown, range, metadata);
    const title = header.title.replace(/([\\`*_#<>\[\]])/g, '\\$1');
    const labels = header.tags.map(tag => '#' + tag).join(' ');
    headings.set(range.start, [title ? `**${title}**` : '', labels].filter(Boolean).join(' · '));
    if (metadata) headings.set(range.start + 1, '');
    header.headerLines.forEach(line => headings.set(line, ''));
  }
  return (annotations ? markdown.split('\n').map((line, i) => headings.get(i) ?? (boundaries.has(i) ? '' : line)).join('\n') : withoutAnnotations(markdown))
    .replace(/^\uFEFF?---[^\S\r\n]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[^\S\r\n]*(?:\r?\n|$)/, '')
    .replace(/%%smn-page:[^%]*%%/g, '');
}

function markdownParser() {
  const parser = new MarkdownIt({ html: true, xhtmlOut: true });
  // Obsidian comments can occur inside native notes and word-list cells. Do not
  // strip them with a global regex, which would also alter literal code samples.
  parser.inline.ruler.before('text', 'obsidian-comment', state => {
    if (state.src.slice(state.pos, state.pos + 2) !== '%%') return false;
    const end = state.src.indexOf('%%', state.pos + 2);
    if (end < 0) return false;
    state.pos = end + 2;
    return true;
  });
  // A separate block rule prevents multiline comment contents becoming paragraphs.
  parser.block.ruler.before('paragraph', 'obsidian-comment', (state, start, end, silent) => {
    const from = state.bMarks[start] + state.tShift[start];
    if (state.src.slice(from, from + 2) !== '%%') return false;
    const close = state.src.indexOf('%%', from + 2);
    if (close < 0) return false;
    let last = start;
    while (last < end && state.eMarks[last] < close + 2) last++;
    if (last >= end || state.src.slice(close + 2, state.eMarks[last]).trim()) return false;
    if (!silent) state.line = last + 1;
    return true;
  });
  const fence = parser.renderer.rules.fence!;
  parser.renderer.rules.fence = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    if (token.info.trim() === 'voice-bar' && token.content.trim() && !token.content.trim().includes('\n')) {
      return `<audio controls="controls" preload="none" src="${xmlEscape(token.content.trim())}">Voice note</audio>`;
    }
    return fence(tokens, index, options, env, renderer);
  };
  parser.inline.ruler.before('link', 'vault-links', (state, silent) => {
    const match = /^(!?)\[\[([^\]\n]+)\]\]/.exec(state.src.slice(state.pos));
    if (!match) return false;
    if (!silent) {
      const [target, label] = match[2].split('|');
      if (match[1] && /\.(png|jpe?g|gif|webp|svg)$/i.test(target)) {
        const image = state.push('image', 'img', 0);
        image.attrs = [['src', target], ['alt', label || target]]; image.content = label || target;
        const text = new state.Token('text', '', 0); text.content = label || target; image.children = [text];
      } else {
        const link = state.push('link_open', 'a', 1); link.attrs = [['href', target]];
        const text = state.push('text', '', 0); text.content = label || target;
        state.push('link_close', 'a', -1);
      }
    }
    state.pos += match[0].length; return true;
  });
  return parser;
}

export function markdownResourceLinks(markdown: string): string[] {
  const doc = new DOMParser().parseFromString(markdownParser().render(markdown), 'text/html');
  const images = Array.from(doc.querySelectorAll('img[src]')).map(img => img.getAttribute('src') || '');
  const attachments = Array.from(doc.querySelectorAll('a[href]')).map(link => link.getAttribute('href') || '')
    .filter(href => /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|tiff?|pdf|mp3|m4a|wav|ogg|flac|mp4|webm|mkv|mov)(?:[?#]|$)/i.test(href));
  return [...new Set([...images, ...attachments])].filter(href => href && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href));
}

const allowed = new Set('a abbr aside audio b blockquote br caption cite code col colgroup dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img li mark ol p pre q s section small span strong sub summary sup table tbody td th thead tr u ul'.split(' '));
const mathTags = new Set('math maction maligngroup malignmark menclose merror mfenced mfrac mglyph mi mlabeledtr mlongdiv mmultiscripts mn mo mover mpadded mphantom mroot mrow ms mscarries mscarry msgroup msline mspace msqrt msrow mstack mstyle msub msubsup msup mtable mtd mtext mtr munder munderover semantics annotation annotation-xml mprescripts none'.split(' '));
const voidTags = new Set(['br', 'hr', 'img', 'col', 'mspace', 'mprescripts', 'none']);
function xhtml(node: Node): string {
  if (node.nodeType === 3) return xmlEscape(node.textContent || '');
  if (node.nodeType !== 1) return '';
  const el = node as Element, tag = el.localName.toLowerCase();
  if (/^(script|style|iframe|object|embed|form|input|button|svg|video|source|link|meta|base|template)$/.test(tag)) return '';
  const children = Array.from(el.childNodes).map(xhtml).join('');
  if (!allowed.has(tag) && !mathTags.has(tag)) return children;
  let attrs = '';
  for (const attr of Array.from(el.attributes)) {
    if (!/^(id|href|src|alt|title|colspan|rowspan|start|class|controls|preload|display|mathvariant|encoding|stretchy|fence|separator|accent|accentunder|columnalign|rowalign)$/.test(attr.name)) continue;
    if (['src', 'href'].includes(attr.name) && !/^(?:https?:|mailto:|#|[\w.-]+(?:[\/#]|$))/i.test(attr.value)) continue;
    attrs += ` ${attr.name}="${xmlEscape(attr.value)}"`;
  }
  if (tag === 'math') attrs += ' xmlns="http://www.w3.org/1998/Math/MathML"';
  return voidTags.has(tag) ? `<${tag}${attrs}/>` : `<${tag}${attrs}>${children}</${tag}>`;
}

const mime = (path: string): string => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', ogg: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac' }[path.split('.').pop()!.toLowerCase()] || '');
const fragment = (href: string) => { try { return decodeURIComponent(href.split('#').slice(1).join('#')); } catch { return ''; } };

/** No original EPUB or external process is needed: export the edited Markdown. */
export async function buildBookEpub(book: ExportBook, annotations: boolean, loadAsset: AssetLoader, signal?: AbortSignal): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  book = { ...book, chapters: book.chapters.filter(chapter => annotations || !chapter.annotationOnly) };
  if (!book.chapters.length) throw new Error('This book has no chapters.');
  const parser = markdownParser(), warnings: string[] = [];
  const check = () => { if (signal?.aborted) throw new Error('Export cancelled.'); };
  check();
  if (new Set(book.chapters.map(chapter => chapter.path)).size !== book.chapters.length) throw new Error('Duplicate chapter paths in export.');
  if (book.chapters.length > 2000 || book.chapters.reduce((size, chapter) => size + chapter.markdown.length, 0) > 32 * 1024 * 1024) throw new Error('EPUB export exceeds the text limit. Use Markdown ZIP instead.');
  const paths = new Map(book.chapters.map((chapter, i) => [chapter.path, `chapter-${i + 1}.xhtml`]));
  const docs: Document[] = [];
  for (const chapter of book.chapters) {
    check();
    docs.push(new DOMParser().parseFromString(parser.render(exportMarkdown(chapter.markdown, annotations)), 'text/html'));
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  const headings = new Map<string, string>();
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    // EPUB readers vary in support for interactive details. Export all contents expanded.
    doc.querySelectorAll('details').forEach(details => {
      const section = doc.createElement('section');
      section.className = 'smn-note';
      const summary = Array.from(details.children).find(child => child.localName === 'summary');
      if (summary) {
        const heading = doc.createElement('p'), title = doc.createElement('strong');
        while (summary.firstChild) title.appendChild(summary.firstChild);
        if (summary.id) heading.id = summary.id;
        heading.appendChild(title); summary.replaceWith(heading);
      }
      while (details.firstChild) section.appendChild(details.firstChild);
      details.replaceWith(section);
    });
    doc.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((el, index) => {
      const title = (el.textContent || '').replace(/\s+\^[\w-]+\s*$/, '').trim();
      el.id = `heading-${index + 1}`;
      if (!headings.has(`${book.chapters[i].path}#${title}`)) headings.set(`${book.chapters[i].path}#${title}`, el.id);
    });
    // Obsidian block IDs become XHTML anchors, including standalone table IDs.
    doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li').forEach(el => {
      const last = el.lastChild;
      if (last?.nodeType !== 3 || el.closest('pre,code')) return;
      const match = /(?:^|\s)\^([\w-]+)\s*$/.exec(last.textContent || '');
      if (!match) return;
      last.textContent = last.textContent!.slice(0, match.index);
      const anchor = doc.createElement('span'); anchor.id = match[1]; el.appendChild(anchor);
    });
    doc.querySelectorAll('blockquote').forEach(el => {
      const first = el.querySelector('p');
      const text = first?.firstChild;
      if (text?.nodeType === 3 && /^\[!smn-note\][+-]?/i.test(text.textContent || '')) {
        text.textContent = text.textContent!.replace(/^\[!smn-note\][+-]?\s*/i, ''); el.setAttribute('class', 'smn-note');
      }
    });
  }
  const assets = new Map<string, { name: string; bytes: Uint8Array; mediaType: string }>();
  let totalSize = 0;
  for (let i = 0; i < docs.length; i++) {
    check(); const doc = docs[i], chapter = book.chapters[i];
    for (const audio of Array.from(doc.querySelectorAll('audio'))) {
      check(); const url = audio.getAttribute('src') || '';
      const asset = !/^(?:https?:|data:|javascript:|\/\/)/i.test(url) ? await loadAsset(url, chapter.path) : undefined;
      const mediaType = asset && mime(asset.path);
      if (!asset || !mediaType?.startsWith('audio/')) {
        warnings.push(`Voice recording omitted (missing or unsupported): ${url}`);
        audio.replaceWith(doc.createTextNode('[Voice recording unavailable]')); continue;
      }
      let saved = assets.get(asset.path);
      if (!saved) {
        totalSize += asset.bytes.byteLength;
        if (totalSize > 128 * 1024 * 1024) throw new Error('Export resources exceed 128 MiB. Export a Markdown archive instead.');
        saved = { name: `assets/${assets.size + 1}-${safeName(asset.path.split('/').pop()!)}`, bytes: asset.bytes, mediaType };
        assets.set(asset.path, saved);
      }
      audio.setAttribute('src', encodeURI(saved.name));
      const fallback = doc.createElement('a'); fallback.setAttribute('href', encodeURI(saved.name)); fallback.textContent = 'Voice recording'; audio.replaceChildren(fallback);
      if (!['audio/mpeg', 'audio/mp4'].includes(mediaType)) warnings.push(`Some EPUB readers may not play ${mediaType}. Use Markdown ZIP for the original recording format.`);
    }
    for (const img of Array.from(doc.querySelectorAll('img'))) {
      check();
      const url = img.getAttribute('src') || '';
      const asset = !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(url) ? await loadAsset(url, chapter.path) : undefined;
      const mediaType = asset && mime(asset.path);
      if (!asset || !mediaType?.startsWith('image/')) {
        warnings.push(`Image omitted (missing, external or unsupported): ${url}`);
        img.replaceWith(doc.createTextNode(img.getAttribute('alt') || '[Image unavailable]')); continue;
      }
      let saved = assets.get(asset.path);
      if (!saved) {
        totalSize += asset.bytes.byteLength;
        if (totalSize > 128 * 1024 * 1024) throw new Error('Export images exceed 128 MiB. Export a Markdown archive instead.');
        saved = { name: `assets/${assets.size + 1}-${safeName(asset.path.split('/').pop()!)}`, bytes: asset.bytes, mediaType };
        assets.set(asset.path, saved);
      }
      img.setAttribute('src', encodeURI(saved.name));
    }
    for (const link of Array.from(doc.querySelectorAll('a'))) {
      const href = link.getAttribute('href') || '';
      if (link.closest('audio')) continue;
      if (/^(https?:|mailto:)/i.test(href)) continue;
      const local = href.startsWith('#') ? chapter.path : resolveEntry(chapter.path, href);
      let raw = href.split('#')[0];
      try { raw = decodeURIComponent(raw); } catch { /* Report an unresolved link. */ }
      const names = book.chapters.filter(ch => ch.path.split('/').pop()?.replace(/\.md$/i, '') === raw.replace(/\.md$/i, ''));
      const dest = [local, local && local + '.md', raw, raw + '.md', names.length === 1 ? names[0].path : undefined].find(path => path && paths.has(path));
      if (!dest) { link.removeAttribute('href'); if (href) warnings.push(`Link omitted from EPUB: ${href}`); continue; }
      const part = fragment(href);
      const anchor = part.startsWith('^') ? part.slice(1) : headings.get(`${dest}#${part}`) || '';
      if (part && (!anchor || !Array.from(docs[book.chapters.findIndex(ch => ch.path === dest)].querySelectorAll('[id]')).some(el => el.id === anchor))) {
        warnings.push(`Anchor unavailable; linking to chapter: ${href}`);
        link.setAttribute('href', paths.get(dest)!);
      } else link.setAttribute('href', paths.get(dest)! + (anchor ? '#' + encodeURIComponent(anchor) : ''));
    }
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  check();
  const page = (title: string, body: string, nav = false) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xmlEscape(book.language || 'en')}"><head><title>${xmlEscape(title)}</title><link rel="stylesheet" href="style.css"/></head><body>${nav ? body : `<section>${body}</section>`}</body></html>`;
  const files: Record<string, Uint8Array> = {
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'EPUB/style.css': strToU8('body{line-height:1.65;margin:5%;}img{max-width:100%;height:auto;}table{border-collapse:collapse;}td,th{border:1px solid #aaa;padding:.3em;}blockquote.smn-note{border-left:.25em solid #7b6ba8;padding:.7em;background:#f4f0fa;}pre{white-space:pre-wrap;}'),
    'EPUB/nav.xhtml': strToU8(page(book.title, `<nav epub:type="toc" id="toc"><h1>${xmlEscape(book.title)}</h1><ol>${book.chapters.map(ch => `<li><a href="${paths.get(ch.path)}">${xmlEscape(ch.title)}</a></li>`).join('')}</ol></nav>`, true)),
  };
  for (let i = 0; i < book.chapters.length; i++) files['EPUB/' + paths.get(book.chapters[i].path)] = strToU8(page(book.chapters[i].title, Array.from(docs[i].body.childNodes).map(xhtml).join('')));
  for (const asset of assets.values()) files['EPUB/' + asset.name] = asset.bytes;
  files['EPUB/content.opf'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">${xmlEscape(book.id)}</dc:identifier><dc:title>${xmlEscape(book.title)}</dc:title><dc:creator>${xmlEscape(book.author)}</dc:creator><dc:language>${xmlEscape(book.language || 'en')}</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/>${book.chapters.map((ch, i) => `<item id="ch${i}" href="${paths.get(ch.path)}" media-type="application/xhtml+xml"${docs[i].querySelector('math') ? ' properties="mathml"' : ''}/>`).join('')}${[...assets.values()].map((asset, i) => `<item id="img${i}" href="${xmlEscape(encodeURI(asset.name))}" media-type="${asset.mediaType}"/>`).join('')}</manifest><spine>${book.chapters.map((_, i) => `<itemref idref="ch${i}"/>`).join('')}</spine></package>`);
  // EPUB requires the first ZIP entry to be the uncompressed mimetype.
  return { bytes: zipSync({ mimetype: [strToU8('application/epub+zip'), { level: 0 }], ...files }, { level: 6 }), warnings: [...new Set(warnings)] };
}

export function markdownArchive(files: Array<{ path: string; data: string | Uint8Array }>, annotations: boolean): Uint8Array {
  return zipSync(Object.fromEntries(files.map(file => [file.path, typeof file.data === 'string' ? strToU8(annotations ? file.data : withoutAnnotations(file.data)) : file.data])), { level: 6 });
}
