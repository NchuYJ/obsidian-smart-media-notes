const { test } = require('node:test');
const assert = require('node:assert/strict');
const { zipSync, strToU8, unzipSync, strFromU8 } = require('fflate');
const { DOMParser: Parser, parseHTML } = require('linkedom');
const { createHarness } = require('./helpers.cjs');

global.window = parseHTML('<html><body></body></html>').window;
global.DOMParser = class extends Parser {
  parseFromString(value, type) {
    if (type === 'text/html' && !/<html\b/i.test(value)) value = `<html><body>${value}</body></html>`;
    return super.parseFromString(value, type);
  }
};
const harness = createHarness();
const { readBookEpub, resolveEntry } = harness.load('src/documents/epub.ts');
const { planBook } = harness.load('src/documents/plan.ts');
const { writeBook, uniqueBookFolder } = harness.load('src/documents/write.ts');
const { withoutAnnotations, insertAnnotation } = harness.load('src/documents/annotations.ts');
// Fixtures for old notes: production keeps reading this format, never creates it.
function annotationCallout(note, quote = '') {
  const body = [quote ? `**Passage:** ${quote.replace(/\s+/g, ' ').trim()}` : '', note.trim()].filter(Boolean).join('\n\n');
  return '> [!smn-note] Reading note\n' + body.split(/\r?\n/).map(line => `> ${line}`).join('\n');
}
const { buildBookEpub, markdownArchive, markdownResourceLinks } = harness.load('src/documents/export.ts');
const { retainedBookSource, collectBook } = harness.load('src/documents/manage.ts');
const { chooseExportPath, writeExternalExport } = harness.load('src/documents/externalExport.ts');
const { compactBookPath, remapBookLinks } = harness.load('src/documents/organize.ts');
const { registerBookReading } = harness.load('src/documents/reading.ts');

test('External export uses the system save result and preserves cancellation', async () => {
  let result = { canceled: true }, options;
  const desktop = createHarness({ electron: { remote: { dialog: { showSaveDialog: async value => { options = value; return result; } } } } });
  desktop.obsidian.Platform.isDesktopApp = true;
  const { chooseExportPath } = desktop.load('src/documents/externalExport.ts');
  assert.equal(await chooseExportPath('Book.epub', 'epub'), undefined);
  result = { canceled: false, filePath: 'C:/Exports/Book.epub' };
  assert.equal(await chooseExportPath('Book.epub', 'epub'), result.filePath);
  assert.deepEqual(options.filters, [{ name: 'EPUB book', extensions: ['epub'] }]);
  const modern = createHarness({ electron: {}, '@electron/remote': { dialog: { showSaveDialog: async () => result } } });
  modern.obsidian.Platform.isDesktopApp = true;
  assert.equal(await modern.load('src/documents/externalExport.ts').chooseExportPath('Book.epub', 'epub'), result.filePath);
});

test('Browser-target bundle writes externally through the desktop require without dynamic import', async () => {
  const { buildSync } = require('esbuild'), vm = require('node:vm');
  const built = buildSync({ entryPoints: [require('node:path').join(__dirname, '../src/documents/externalExport.ts')], bundle: true,
    platform: 'browser', format: 'cjs', write: false, external: ['obsidian', 'node:*', 'electron', '@electron/remote'] }).outputFiles[0].text;
  const loaded = [], writes = [], mod = { exports: {} };
  vm.runInNewContext(built, { module: mod, exports: mod.exports, require(name) {
    loaded.push(name);
    if (name === 'obsidian') return { Platform: { isDesktopApp: true } };
    if (name === 'node:path') return require('node:path');
    if (name === 'node:fs/promises') return { open: async (...args) => { writes.push(args); return { writeFile: async bytes => writes.push([...bytes]), close: async () => {} }; } };
    throw Error(name);
  } });
  const target = require('node:path').resolve(__dirname, 'runtime-export');
  assert.equal(await mod.exports.writeExternalExport(target, new Uint8Array([4, 5]), 'epub', () => {}), target + '.epub');
  assert.deepEqual(writes, [[target + '.epub', 'wx'], [4, 5]]);
  assert.deepEqual(loaded, ['obsidian', 'node:fs/promises', 'node:path']);
});

test('Mobile hides book import/export registrations and rejects direct export modal access', () => {
  const mobile = createHarness(); mobile.obsidian.Platform.isDesktopApp = false; mobile.obsidian.Platform.isMobileApp = true;
  mobile.load('src/documents/integration.ts').registerBookImport({ addCommand() { throw Error('Desktop command registered on mobile'); } });
  mobile.load('src/documents/integration.ts').displayBookSettings({}, {});
  const { BookExportModal } = mobile.load('src/documents/manage.ts');
  const modal = new BookExportModal({ app: {} }, undefined); modal.contentEl = { empty() {} }; modal.onOpen();
  assert.match(mobile.notices.at(-1), /desktop/);
});

test('Mobile rejects external export before loading desktop modules', async () => {
  harness.obsidian.Platform.isDesktopApp = false;
  await assert.rejects(chooseExportPath('Book.epub', 'epub'), /desktop/);
  await assert.rejects(writeExternalExport('/Book.epub', new Uint8Array(), 'epub', () => {}), /desktop/);
});

test('External export writes exact bytes, refuses overwrite and cleans up a cancelled write', async () => {
  const fs = require('node:fs/promises'), paths = require('node:path');
  const folder = await fs.mkdtemp(paths.join(__dirname, 'export-test-'));
  const desktop = createHarness(); desktop.obsidian.Platform.isDesktopApp = true;
  const { writeExternalExport } = desktop.load('src/documents/externalExport.ts');
  try {
    const target = paths.join(folder, 'Book'), bytes = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
    const saved = await writeExternalExport(target, bytes, 'epub', () => {});
    assert.equal(saved, target + '.epub');
    assert.deepEqual([...await fs.readFile(saved)], [2, 3]);
    await assert.rejects(writeExternalExport(target, new Uint8Array([9]), 'epub', () => {}), /already exists/);
    assert.deepEqual([...await fs.readFile(saved)], [2, 3]);
    let checks = 0;
    await assert.rejects(writeExternalExport(paths.join(folder, 'Cancelled.zip'), bytes, 'zip', () => { if (++checks === 2) throw Error('cancelled'); }), /cancelled/);
    assert.deepEqual(await fs.readdir(folder), ['Book.epub']);
    await assert.rejects(writeExternalExport('relative.epub', bytes, 'epub', () => {}), /full destination/);
  } finally {
    assert.equal(paths.dirname(folder), __dirname);
    await fs.rm(folder, { recursive: true, force: true });
  }
});

function fixture({ legacy = false, noNav = false, content, navigation } = {}) {
  content ??= `<section id="part"><h1 id="one">First</h1><p id="p1">A useful first sentence. <a href="#note">note</a></p><span epub:type="pagebreak" title="1"></span><p>Page one text.</p><section><h2 id="two">Second</h2><p>More page one text.</p><span role="doc-pagebreak" aria-label="2"></span><p>Page two text. <img src="images/pic.png" alt="Picture"/></p><table><tr><td><img src="images/pic.png"/></td><td>Table caption.</td></tr></table><aside id="note"><p>Footnote text. <a href="#p1">back</a></p></aside></section></section>`;
  const nav = navigation || (legacy
    ? '<ncx><navMap><navPoint><navLabel><text>First</text></navLabel><content src="book.xhtml#one"/><navPoint><navLabel><text>Second</text></navLabel><content src="book.xhtml#two"/></navPoint></navPoint></navMap></ncx>'
    : '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="book.xhtml#one">First</a><ol><li><a href="book.xhtml#two">Second</a></li></ol></li></ol></nav></body></html>');
  const files = {
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/content.opf"/></rootfiles></container>',
    'OPS/content.opf': `<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Test Book</dc:title><dc:creator>Author</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="book" href="book.xhtml" media-type="application/xhtml+xml"/><item id="pic" href="images/pic.png" media-type="image/png"/>${noNav ? '' : `<item id="nav" href="${legacy ? 'toc.ncx' : 'nav.xhtml'}" media-type="${legacy ? 'application/x-dtbncx+xml' : 'application/xhtml+xml'}" ${legacy ? '' : 'properties="nav"'}/>`}</manifest><spine><itemref idref="book"/></spine></package>`,
    'OPS/book.xhtml': `<html xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Book</title></head><body>${content}</body></html>`,
    ['OPS/' + (legacy ? 'toc.ncx' : 'nav.xhtml')]: nav,
    'OPS/images/pic.png': new Uint8Array([137, 80, 78, 71]),
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, data]) => [path, typeof data === 'string' ? strToU8(data) : data]))).buffer;
}
function plan(book, extra = {}) {
  return planBook(book, { folder: 'Books/Test', selected: new Set(book.chapters.map(c => c.id)), depth: 1, hierarchy: false, ...extra }, 'document-id', 'original.epub');
}
const bodies = output => output.files.filter(f => typeof f.data === 'string' && f.path !== output.indexPath);

for (const legacy of [false, true]) test(`EPUB ${legacy ? 2 : 3}: nested shared XHTML, images, links, footnotes and stable block IDs`, () => {
  const book = readBookEpub(fixture({ legacy }), 'Fallback');
  assert.equal(book.title, 'Test Book');
  assert.equal(book.language, 'en');
  assert.deepEqual(book.chapters.map(c => [c.title, c.level]), [['First', 1], ['Second', 2]]);
  assert.match(book.chapters[0].html, /useful first/);
  assert.doesNotMatch(book.chapters[0].html, /Page two/);
  const output = plan(book, { depth: 2, hierarchy: true });
  assert.equal(bodies(output).length, 2);
  const first = bodies(output)[0].data, second = bodies(output)[1].data;
  assert.match(first, /Footnote|\[note\]\(<First\/002 Second.md#\^smn-/);
  assert.match(second, /!\[Picture\]\(<\.\.\/\.\.\/_resources\/assets\//);
  assert.match(second, /<table>[\s\S]*src="\.\.\/\.\.\/_resources\/assets\//);
  assert.match(second, /\[back\]\(<\.\.\/001 First.md#\^smn-/);
  assert.equal(output.files.filter(f => f.path.includes('/_resources/assets/')).length, 1);
  for (const file of bodies(plan(book, { depth: 0 }))) {
    const ids = [...file.data.matchAll(/(?:^|\s)\^(smn-[\w-]+)$/gm)].map(m => m[1]);
    assert.ok(ids.length > 5, 'paragraph and publisher anchors must actually survive Turndown');
    assert.equal(new Set(ids).size, ids.length, 'block IDs must be unique inside a note');
  }
  assert.match(first, /A useful first sentence\.[^\n]* \^smn-/);
  assert.match(first, /%%smn-page:1%%/);
});

test('Structural TOC groups without their own hyperlink retain hierarchy and output titles', () => {
  const book = readBookEpub(fixture({ navigation: '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><span>Part One</span><ol><li><a href="book.xhtml#one">First</a></li><li><a href="book.xhtml#two">Second</a></li></ol></li></ol></nav></body></html>' }), 'Fallback');
  assert.deepEqual(book.chapters.map(ch => [ch.title, ch.level]), [['Part One', 1], ['First', 2], ['Second', 2]]);
  assert.match(bodies(plan(book))[0].data, /## Part One/);
  assert.ok(bodies(plan(book, { depth: 2, hierarchy: true })).some(file => file.path.includes('/Part One/')));
});

test('No TOC uses all heading candidates; duplicate titles get unique filenames', () => {
  const book = readBookEpub(fixture({ noNav: true, content: '<p>Introduction.</p><h1>Same</h1><p>First text.</p><h1>Same</h1><p>Second text.</p>' }), 'Fallback');
  assert.equal(book.chapters.length, 3);
  const output = plan(book);
  assert.equal(new Set(output.files.map(file => file.path)).size, output.files.length);
  assert.match(bodies(output).map(f => f.data).join('\n'), /Introduction\./);
});

test('Publisher IDs outside paragraphs keep bold and italic syntax intact, without empty paragraph anchors', () => {
  const content = '<h1 id="one">First</h1><div>Before <strong id="bold">bold.</strong> After.</div><em id="italic">Italic.</em><p><b> </b></p><p><br/></p><p>Following.</p>';
  const book = readBookEpub(fixture({ content }), 'Fallback');
  const text = bodies(plan(book)).map(file => file.data).join('\n');
  assert.match(text, /Before \*\*bold\.\*\* After\. \^smn-/);
  assert.match(text, /_Italic\._ \^smn-/);
  assert.doesNotMatch(text, /\*\*[^*]*\n\n\^smn-|^\^smn-/m);
  assert.match(text, /Following\. \^smn-/);
});

test('Reading mode context menu works in ordinary Markdown notes without imported-book metadata', () => {
  const handlers = new Map(), titles = [];
  registerBookReading({ settings: {}, addCommand() {}, register() {}, registerEvent() {}, registerEditorExtension() {}, registerMarkdownPostProcessor() {},
    app: { workspace: { on: (name, callback) => handlers.set(name, callback) } } });
  const item = { setTitle(title) { titles.push(title); return this; }, setIcon() { return this; }, onClick() { return this; } };
  handlers.get('file-menu')({ addItem: fn => fn(item) }, new harness.obsidian.TFile('Daily/Ordinary.md'));
  assert.deepEqual(titles, ['Toggle original / annotated reading']);
});
test('Page labels carry into later chapters and never include unselected page text', () => {
  const book = readBookEpub(fixture(), 'Fallback');
  const output = plan(book, { pages: new Set(['1']), depth: 2 });
  const text = bodies(output).map(f => f.data).join('\n');
  assert.match(text, /Page one text/);
  assert.match(text, /More page one text/);
  assert.doesNotMatch(text, /Page two text|useful first|Footnote text/);
  const partial = plan(book, { pages: new Set(['1']), selected: new Set([book.chapters[1].id]) });
  assert.match(bodies(partial)[0].data, /More page one text/);
  assert.throws(() => plan(book, { pages: new Set(['999']) }), /Select|No content/);
});

test('EPUB page-list labels provide real page selection without discarding a heading at the page anchor', () => {
  const book = readBookEpub(fixture({ content: '<h1 id="one">First</h1><p>First page text.</p><h1 id="two">Second</h1><p>Second page text.</p>', navigation: '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="book.xhtml#one">First</a></li><li><a href="book.xhtml#two">Second</a></li></ol></nav><nav epub:type="page-list"><ol><li><a href="book.xhtml#one">12</a></li><li><a href="book.xhtml#two">13</a></li></ol></nav></body></html>' }), 'Fallback');
  assert.ok(book.chapters.some(ch => ch.pages.includes('13')));
  assert.ok(book.chapters.some(ch => ch.startPage === '12'));
  const text = bodies(plan(book, { pages: new Set(['13']) })).map(file => file.data).join('\n');
  assert.match(text, /Second page text/); assert.match(text, /# Second/); assert.doesNotMatch(text, /First page text/);
  const firstPage = bodies(plan(book, { pages: new Set(['12']) })).map(file => file.data).join('\n');
  assert.match(firstPage, /First page text/); assert.doesNotMatch(firstPage, /Second page text/);
});
test('Partial chapters warn about omitted internal targets; unsafe attributes and URLs are removed', () => {
  const book = readBookEpub(fixture(), 'Fallback');
  const subset = plan(book, { selected: new Set([book.chapters[0].id]) });
  assert.ok(subset.warnings.some(w => w.includes('#note')));
  const unsafe = readBookEpub(fixture({ noNav: true, content: '<h1>Safe</h1><p onclick="evil()">Readable <a href="javascript:evil()">label</a><img src="https://remote/image.png" onerror="evil()"/></p><script>evil()</script>' }), 'Fallback');
  assert.doesNotMatch(bodies(plan(unsafe))[0].data, /javascript:|onerror|onclick|evil\(\)|https:\/\/remote/);
  assert.equal(resolveEntry('OPS/book.xhtml', '../../outside'), undefined);
});

function mockVault() {
  const values = new Map(), folders = new Map();
  const vault = {
    values, folders,
    adapter: { exists: async path => values.has(path) || folders.has(path), list: async path => ({ files: [...values.keys()].filter(p => p.startsWith(path + '/')), folders: [...folders.keys()].filter(p => p.startsWith(path + '/')) }) },
    createFolder: async path => { const folder = { path }; folders.set(path, folder); return folder; },
    create: async (path, data) => { if (values.has(path)) throw new Error('exists'); const file = new harness.obsidian.TFile(path); values.set(path, { file, data }); return file; },
    createBinary: async (path, data) => vault.create(path, new Uint8Array(data)),
    read: async file => values.get(file.path).data,
    readBinary: async file => values.get(file.path).data.buffer,
    getAbstractFileByPath: path => values.get(path)?.file || folders.get(path),
    delete: async file => { values.delete(file.path); folders.delete(file.path); },
  };
  return vault;
}
test('Vault writer imports without overwrite; repeated preview chooses a copy', async () => {
  const vault = mockVault(), output = plan(readBookEpub(fixture(), 'Fallback'));
  await writeBook(vault, output, new AbortController().signal);
  assert.equal(vault.values.size, output.files.length);
  assert.equal(await uniqueBookFolder(vault, output.root), output.root + ' (2)');
  await assert.rejects(writeBook(vault, output, new AbortController().signal), /already exists/);
  assert.equal(vault.values.size, output.files.length);
});
test('Cancellation cleans only new untouched files; concurrently edited output is preserved', async () => {
  for (const changed of [false, true]) {
    const vault = mockVault(), output = plan(readBookEpub(fixture(), 'Fallback'));
    const controller = new AbortController(), original = vault.create;
    vault.create = async (path, data) => {
      const file = await original(path, data);
      if (changed) vault.values.get(path).data = 'User annotation';
      controller.abort(); return file;
    };
    await assert.rejects(writeBook(vault, output, controller.signal), /cancelled/);
    assert.equal(vault.values.size, changed ? 1 : 0);
    if (changed) assert.equal([...vault.values.values()][0].data, 'User annotation');
    else assert.equal(vault.folders.size, 0);
  }
});

test('Imported Markdown is directly searchable by the independent VocabLab extractor', { skip: !require('node:fs').existsSync(require('node:path').join(__dirname, '../../vocablab/src/vaultText.ts')) }, () => {
  // The importer's YAML is JSON-quoted scalars, parsed here without a cross-plugin runtime dependency.
  harness.obsidian.parseYaml = value => Object.fromEntries(value.split('\n').filter(Boolean).map(line => {
    const colon = line.indexOf(':'); return [line.slice(0, colon), JSON.parse(line.slice(colon + 1))];
  }));
  const { extractVaultText } = harness.load('../vocablab/src/vaultText.ts');
  const output = plan(readBookEpub(fixture(), 'Fallback'), { depth: 2 });
  const notes = bodies(output).map(file => ({ file, note: extractVaultText(file.data, 'Fallback') }));
  const first = notes.flatMap(({ note }) => note.sentences).find(sentence => sentence.text.includes('useful first'));
  assert.ok(first); assert.match(first.block, /^smn-/); assert.equal(first.heading, 'First');
  const second = notes.flatMap(({ note }) => note.sentences).find(sentence => sentence.text.includes('Page two text'));
  assert.equal(second.page, '2'); assert.ok(second.block);
  assert.doesNotMatch(notes.flatMap(({ note }) => note.sentences).map(sentence => sentence.text).join(' '), /Contents|Previous|smn-/);
  assert.ok(extractVaultText(output.files.find(file => file.path === output.indexPath).data, 'Contents').skipped);
});

module.exports = { fixture, plan };

test('Compact imports have only contents, Chapters and shared resources; publisher headings appear once', () => {
  const output = plan(readBookEpub(fixture(), 'Fallback'), { depth: 2 });
  assert.deepEqual([...new Set(output.files.map(file => file.path.slice(output.root.length + 1).split('/')[0]))].sort(), ['Chapters', 'Contents.md', '_resources']);
  for (const body of bodies(output)) {
    assert.equal((body.data.match(/^#{1,6} First\b/gm) || []).length + (body.data.match(/^#{1,6} Second\b/gm) || []).length, 1);
    assert.match(body.data, /\[Contents\]\(<\.\.\/Contents.md>\)/);
  }
  assert.ok(output.files.every(file => !/\.(epub|mobi)$/.test(file.path)));
  assert.doesNotMatch(bodies(output)[0].data, /^# First[^\n]*\n\s*## First/m);
});

test('Marked ordinary Markdown and legacy callouts preserve notes and original source', () => {
  const original = '## Chapter ^chapter\n\nFirst line\ncontinues here. ^paragraph\n\nNext paragraph.\n';
  const note = annotationCallout('My **interpretation**.\n\n- A detail', 'A selected\npassage.');
  assert.match(note, /^> \[!smn-note\] Reading note/);
  assert.match(note, /> \*\*Passage:\*\* A selected passage\./);
  const annotated = insertAnnotation(original, 2, 'My **interpretation**.\n\n- A detail');
  assert.match(annotated, /continues here\. \^paragraph\n\n%%smn-note:start%%/);
  assert.match(annotated, /Next paragraph/);
  const plain = withoutAnnotations(annotated);
  assert.doesNotMatch(plain, /interpretation|selected|detail/);
  assert.equal(plain.replace(/\n+/g, '\n'), original.replace(/\n+/g, '\n'));
  const mixed = '> [!quote] Source quotation\n> Keep me.\n\n```md\n> [!smn-note] Literal sample\n> Keep this code.\n```\n';
  assert.equal(withoutAnnotations(mixed), mixed);
  const standalone = insertAnnotation('Text\n\n^paragraph\n\nNext.', 0, 'Note');
  assert.match(standalone, /Text\n\n\^paragraph\n\n%%smn-note:start%%/);
  const windows = insertAnnotation('Original.\r\n\r\nNext.\r\n', 0, 'Windows note.');
  assert.equal(windows.replace(/\r\n/g, '').includes('\n'), false, 'preserve CRLF during annotation insertion');
});
test('Reading notes insert directly in the native editor, preserve unsaved text and put the cursor inside the markers', async () => {
  const commands = new Map(), cleanups = [], processors = [];
  let text = 'Unsaved original. ^paragraph\n\nNext.', cursor;
  const view = new harness.obsidian.MarkdownView();
  view.file = new harness.obsidian.TFile('Books/One/Chapter.md'); view.getMode = () => 'source';
  let replacements = 0, focused = false;
  view.editor = { getValue: () => text, getSelection: () => 'original', getCursor: () => ({ line: 0 }), offsetToPos: offset => offset,
    setCursor: value => { cursor = value; }, focus: () => { focused = true; },
    replaceRange: (added, offset) => { replacements++; text = text.slice(0, offset) + added + text.slice(offset); } };
  const plugin = { settings: {},
    app: { workspace: { getActiveViewOfType: () => view, getLeavesOfType: () => [{ view }], on() {} }, vault: { read() { throw new Error('Must use unsaved editor text'); }, process() { throw new Error('Must use native undo'); } } },
    addCommand: command => commands.set(command.id, command), registerEvent() {}, registerEditorExtension() {}, register: cb => cleanups.push(cb), registerMarkdownPostProcessor: cb => processors.push(cb),
  };
  registerBookReading(plugin);
  const modals = harness.openedModals.length;
  await commands.get('add-linked-reading-note').callback();
  assert.equal(harness.openedModals.length, modals, 'no annotation modal');
  assert.equal(replacements, 1); assert.ok(focused);
  assert.match(text, /Unsaved original\. \^paragraph/);
  const metadataLine = text.split('\n').find(line => line.startsWith('%%smn-note:meta '));
  assert.ok(metadataLine); assert.equal(cursor, text.indexOf(metadataLine) + metadataLine.length + 1);
  assert.equal(text[cursor], '\n', 'cursor is on the editable empty line, before the end marker');
  assert.equal(JSON.parse(metadataLine.slice('%%smn-note:meta '.length, -2)).anchor.quote, 'original');
  text = text.slice(0, cursor) + 'My **native Markdown** note.\n\n- A detail\n' + text.slice(cursor);
  assert.doesNotMatch(withoutAnnotations(text), /native Markdown|A detail/);
  assert.match(withoutAnnotations(text), /Unsaved original/);
});

test('Standalone insertion ignores selected source text and uses native edits without a modal', async () => {
  const commands = new Map();
  let text = 'Selected original.\n\nFollowing original.', cursor, replacements = 0;
  const view = new harness.obsidian.MarkdownView(); view.file = new harness.obsidian.TFile('Note.md'); view.getMode = () => 'source';
  view.editor = { getValue: () => text, getCursor: () => ({ line: 0, ch: 0 }), getSelection: () => 'Selected original.', offsetToPos: offset => offset,
    setCursor: value => { cursor = value; }, focus() {}, replaceRange(added, offset) { replacements++; text = text.slice(0, offset) + added + text.slice(offset); } };
  const plugin = { app: { workspace: { getActiveViewOfType: () => view, on() {} } }, addCommand: command => commands.set(command.id, command), registerEvent() {}, registerEditorExtension() {}, registerMarkdownPostProcessor() {}, register() {} };
  registerBookReading(plugin);
  const modals = harness.openedModals.length;
  await commands.get('add-reading-note').callback();
  assert.equal(replacements, 1); assert.equal(harness.openedModals.length, modals); assert.equal(typeof cursor, 'number');
  assert.doesNotMatch(text, /smn-note:meta/);
  assert.equal(cursor, text.indexOf('%%smn-note:start%%') + '%%smn-note:start%%'.length + 1);
  assert.equal(text[cursor], '\n');
  assert.match(text, /^Selected original\./); assert.match(text, /Following original\.$/);
});

test('New annotation regions reuse paragraph separators without accumulating generated empty lines', () => {
  for (const eol of ['\n', '\r\n']) {
    const original = ['Original.', '', 'Following paragraph.'].join(eol);
    let marked = insertAnnotation(original, 0, 'My note.');
    assert.equal(marked, ['Original.', '', '%%smn-note:start%%', '', 'My note.', '', '%%smn-note:end%%', '', 'Following paragraph.'].join(eol));
    marked = insertAnnotation(marked, 0, 'Another note.');
    assert.doesNotMatch(marked, /(?:\r?\n){3}/);
    const empty = insertAnnotation(original, 0, '');
    assert.match(empty, /%%smn-note:start%%\r?\n\r?\n%%smn-note:end%%/);
    assert.doesNotMatch(empty, /(?:\r?\n){3}/);
    assert.ok(empty.endsWith('Following paragraph.'));
  }
  assert.equal(insertAnnotation('', 0, ''), '%%smn-note:start%%\n\n%%smn-note:end%%');
  const deliberate = insertAnnotation('Original.\n\n\nFollowing.', 0, 'Note.');
  assert.ok(deliberate.endsWith('%%smn-note:end%%\n\n\nFollowing.'), 'existing user-authored whitespace is retained');
});

test('Existing Markdown notes can be marked without changing plugin syntax or indentation', async () => {
  const commands = new Map();
  let text = 'Before original.\n\nMy **native** note.\n\n```smn-transcript\nsource: video.mp4\n[00:01] Local plugin block.\n```\n\nAfter original.\n';
  const originalNote = text.split('\n').slice(2, 8).join('\n');
  const view = new harness.obsidian.MarkdownView(); view.file = new harness.obsidian.TFile('Note.md'); view.getMode = () => 'source';
  const offset = pos => text.split('\n').slice(0, pos.line).reduce((sum, line) => sum + line.length + 1, 0) + pos.ch;
  view.editor = { getValue: () => text, getCursor: which => which === 'from' ? { line: 2, ch: 0 } : { line: 8, ch: 0 }, getSelection: () => originalNote,
    getLine: line => text.split('\n')[line], getRange: (a, b) => text.slice(offset(a), offset(b)), setCursor() {}, focus() {},
    replaceRange: (added, a, b) => { const start = offset(a), end = offset(b); text = text.slice(0, start) + added + text.slice(end); } };
  const plugin = { app: { workspace: { getActiveViewOfType: () => view, on() {} } }, addCommand: command => commands.set(command.id, command), registerEvent() {}, registerEditorExtension() {}, registerMarkdownPostProcessor() {}, register() {} };
  registerBookReading(plugin); await commands.get('mark-reading-note').callback();
  assert.ok(text.includes(originalNote), 'raw plugin syntax survives unchanged');
  assert.match(text, /%%smn-note:start%%/);
  assert.doesNotMatch(withoutAnnotations(text), /Local plugin block|native\*\*/);
  assert.match(withoutAnnotations(text), /Before original/); assert.match(withoutAnnotations(text), /After original/);
});
test('Reading view switches to the native editor and hides complete marked source sections including voice blocks', async () => {
  const commands = new Map(), processors = [], cleanups = [];
  let text = 'Original passage. ^paragraph\n\nNext paragraph.', mode = 'preview', cursor;
  const node = {}, selection = { anchorNode: node, focusNode: node, rangeCount: 1, toString: () => 'Original passage.' };
  const classes = new Set();
  const el = { closest: () => null, addClass: value => classes.add(value), toggleClass: (value, enabled) => enabled ? classes.add(value) : classes.delete(value),
    removeClass: (...values) => values.forEach(value => classes.delete(value)), contains: value => value === node, querySelectorAll: () => [], children: [] };
  const view = new harness.obsidian.MarkdownView(); view.file = new harness.obsidian.TFile('Book/Chapter.md'); view.getMode = () => mode;
  view.containerEl = { ownerDocument: { getSelection: () => selection }, contains: value => value === node, querySelectorAll: () => [el] };
  view.leaf = { getViewState: () => ({ type: 'markdown', state: { file: view.file.path } }), setViewState: async state => { mode = state.state.mode; } };
  view.editor = { getValue: () => text, getCursor: () => ({ line: 0, ch: 0 }), offsetToPos: offset => offset, setCursor: value => { cursor = value; }, focus() {},
    replaceRange: (added, offset) => { text = text.slice(0, offset) + added + text.slice(offset); } };
  const plugin = { settings: { bookShowAnnotations: false },
    app: { workspace: { getActiveViewOfType: () => view, getLeavesOfType: () => [{ view }], on() {} } },
    addCommand: command => commands.set(command.id, command), registerEvent() {}, registerEditorExtension() {}, register: cb => cleanups.push(cb), registerMarkdownPostProcessor: cb => processors.push(cb),
  };
  registerBookReading(plugin);
  processors[0](el, { sourcePath: view.file.path, getSectionInfo: () => ({ text, lineStart: 0, lineEnd: 0 }), addChild() {} });
  await commands.get('add-reading-note').callback();
  assert.equal(mode, 'source'); assert.equal(typeof cursor, 'number'); assert.match(text, /\^paragraph\n\n%%smn-note:start%%/);
  const annotated = 'Original.\n\n%%smn-note:start%%\n\nMy note.\n\n~~~voice-bar\nsmn-db:voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa\n~~~\n\n%%smn-note:end%%\n\nNext.';
  processors[0](el, { sourcePath: view.file.path, getSectionInfo: () => ({ text: annotated, lineStart: 6, lineEnd: 8 }), addChild() {} });
  assert.ok(classes.has('smn-note-content')); assert.ok(classes.has('smn-original-only'));
  assert.equal(classes.has('smn-note-region'), false, 'visibility markers must not draw a second card');
  cleanups.forEach(cleanup => cleanup());
  assert.equal(classes.size, 0, 'disabling restores the ordinary Markdown note');
});

test('Retained source cleanup is restricted to importer copies in this exact book', () => {
  assert.ok(retainedBookSource('Books/One/Contents.md', 'Books/One/_source/book.epub'));
  assert.ok(retainedBookSource('Books/One/Contents.md', 'Books/One/_resources/source/book.mobi'));
  for (const source of ['Originals/book.epub', 'Books/Two/_source/book.epub', 'Books/One/_source/../note.epub', 'Books/One/_resources/source/notes.md', 'Books/One/_source-malicious/book.epub']) assert.equal(retainedBookSource('Books/One/Contents.md', source), false);
  assert.equal(retainedBookSource('Contents.md', 'Contents.m/_source/book.epub'), false);
});
test('Existing books can compact paths and remap chapter, image, table and contents links without changing annotations', () => {
  const root = 'Books/One';
  const old = root + '/001 Chapter.md', next = compactBookPath(root, old, true);
  const image = root + '/_assets/pic.png', newImage = compactBookPath(root, image, false);
  const moves = new Map([[old, next], [image, newImage]]);
  assert.equal(next, root + '/Chapters/001 Chapter.md');
  assert.equal(compactBookPath(root, root + '/content/Part/Chapter.md', true), root + '/Chapters/Part/Chapter.md');
  assert.equal(compactBookPath(root, next, true), next);
  assert.equal(compactBookPath(root, root + '/_source/book.epub', false), root + '/_resources/source/book.epub');
  assert.equal(compactBookPath(root, 'Other/Chapter.md', true), 'Other/Chapter.md');
  const text = '![Image](<_assets/pic.png>)\n<table><tr><td><img src="_assets/pic.png"></td></tr></table>\n\n' + annotationCallout('Keep my **notes**.');
  const updated = remapBookLinks(text, old, next, moves);
  assert.match(updated, /!\[Image\]\(<\.\.\/_resources\/assets\/pic.png>\)/);
  assert.match(updated, /src="\.\.\/_resources\/assets\/pic.png"/);
  assert.ok(updated.endsWith(annotationCallout('Keep my **notes**.')));
  assert.equal(remapBookLinks(updated, old, next, moves), updated, 'FileManager-updated links must not be updated twice');
  assert.equal(remapBookLinks('[One](<001 Chapter.md#^block>)', root + '/Contents.md', root + '/Contents.md', moves), '[One](<Chapters/001 Chapter.md#^block>)');
  const reverted = remapBookLinks(updated, next, old, new Map([...moves].map(([from, to]) => [to, from])));
  assert.equal(reverted, text);
  const sample = '```md\n![Example](<_assets/pic.png>)\n```';
  assert.equal(remapBookLinks(sample, old, next, moves), sample, 'literal fenced examples remain unchanged');
});

test('Export collection follows contents order for legacy books and keeps current editor text', async () => {
  const files = ['Books/Test/Contents.md', 'Books/Test/099 Later.md', 'Books/Test/Part/001 Earlier.md'].map(path => new harness.obsidian.TFile(path));
  const fields = new Map(files.map((file, i) => [file, { 'smn-document-id': 'book', 'smn-role': i ? 'body' : 'index', 'smn-title': 'Title', 'smn-chapter': i === 1 ? 'Later' : 'Earlier' }]));
  const view = new harness.obsidian.MarkdownView(); view.file = files[2]; view.getMode = () => 'source'; view.editor = { getValue: () => 'Unsaved annotation.' };
  const plugin = { app: {
    vault: { getMarkdownFiles: () => files, read: async () => 'Saved prose.' },
    metadataCache: { getFileCache: file => ({ frontmatter: fields.get(file), links: file === files[0] ? [{ link: files[2].path }, { link: files[1].path }] : [] }), getFirstLinkpathDest: link => files.find(file => file.path === link) },
    workspace: { getLeavesOfType: () => [{ view }] },
  } };
  const result = await collectBook(plugin, files[1]);
  assert.deepEqual(result.book.chapters.map(ch => ch.title), ['Earlier', 'Later']);
  assert.equal(result.book.chapters[0].markdown, 'Unsaved annotation.');
});

test('Edited Markdown exports a valid EPUB archive, local images, chapter links and optional annotations', async () => {
  const imported = readBookEpub(fixture(), 'Fallback'), output = plan(imported, { depth: 2 });
  const chapters = bodies(output).map((file, i) => ({ path: file.path, title: i ? 'Second' : 'First', markdown: file.data }));
  chapters[0].markdown = insertAnnotation(chapters[0].markdown, chapters[0].markdown.split('\n').findIndex(line => line.includes('A useful first sentence')), 'My interpretation & thoughts.');
  const asset = output.files.find(file => file.data instanceof Uint8Array);
  const book = { id: 'book-test', title: 'Book & notes <精读>', author: 'Author', language: 'en', chapters };
  for (const annotations of [true, false]) {
    const result = await buildBookEpub(book, annotations, async href => {
      assert.match(href, /_resources\/assets\//); return { path: asset.path, bytes: asset.data };
    });
    const zipped = unzipSync(result.bytes);
    assert.equal(Object.keys(zipped)[0], 'mimetype');
    assert.equal(result.bytes[8], 0, 'mimetype compression method must be stored');
    assert.equal(strFromU8(zipped.mimetype), 'application/epub+zip');
    assert.equal(result.warnings.length, 0);
    const first = strFromU8(zipped['EPUB/chapter-1.xhtml']), second = strFromU8(zipped['EPUB/chapter-2.xhtml']);
    assert.match(first, /Book|useful first/);
    assert.match(second, /href="chapter-1.xhtml#smn-/);
    assert.match(second, /src="assets\//);
    assert.match(second, /<table>/);
    assert.equal(first.includes('My interpretation &amp; thoughts.'), annotations);
    assert.doesNotMatch(first, /smn-navigation|\[!smn-note\]|\^smn-/);
    const reread = readBookEpub(new Uint8Array(result.bytes).buffer, 'Exported');
    assert.equal(reread.title, book.title); assert.equal(reread.chapters.length, 2); assert.equal(reread.assets.size, 1);
    assert.ok(reread.chapters.some(chapter => chapter.html.includes('useful first')));
  }
});

test('EPUB export materializes database and legacy voice recordings and never reads excluded-note audio', async () => {
  const reference = 'smn-db:Voice%2Fsmn-voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const markdown = 'Original.\n\n%%smn-note:start%%\n\nMy ordinary Markdown note.\n\n```voice-bar\n' + reference + '\n```\n\n%%smn-note:end%%\n\nFollowing original.';
  const book = { id: 'voice-book', title: 'Voice book', author: '', language: 'en', chapters: [{ path: 'Book/Chapter.md', title: 'Chapter', markdown }] };
  for (const include of [true, false]) {
    const calls = [];
    const result = await buildBookEpub(book, include, async href => { calls.push(href); return { path: 'voice.m4a', bytes: new Uint8Array([1, 2, 3]) }; });
    const files = unzipSync(result.bytes), html = strFromU8(files['EPUB/chapter-1.xhtml']);
    assert.equal(calls.length, include ? 1 : 0);
    assert.equal(html.includes('<audio controls="controls"'), include);
    assert.equal(html.includes('ordinary Markdown note'), include);
    assert.doesNotMatch(html, /smn-note:(start|end)|smn-db:/);
    assert.equal(Object.keys(files).some(name => name.endsWith('.m4a')), include);
    assert.equal(result.warnings.length, 0);
  }
  book.chapters[0].markdown = '```voice-bar\nOld/recording.webm\n```';
  const old = await buildBookEpub(book, true, async href => ({ path: href, bytes: new Uint8Array([1]) }));
  assert.ok(Object.keys(unzipSync(old.bytes)).some(name => name.endsWith('.webm')));
  assert.ok(old.warnings.some(w => w.includes('audio/webm')));
  const missing = await buildBookEpub(book, true, async () => undefined);
  assert.ok(missing.warnings.some(w => w.includes('Voice recording omitted')));
});

test('EPUB export sanitizes raw HTML, handles wiki embeds and reports unresolved resources without fetching remote images', async () => {
  const book = { id: 'test', title: 'Title', author: '', language: 'en', chapters: [{ path: 'Book/Chapter.md', title: 'Chapter', markdown: '# Chapter\n\nText. ^stable-block\n\n[[#^stable-block|Back]]\n\n![[image.png]]\n\n![Remote](https://example.com/image.png)\n\n[Missing](missing.md#^id)\n\n<script>alert(1)</script><img onerror="alert(2)" src="missing.png"/><a href="javascript:alert(3)">Unsafe</a>' }] };
  const requested = [];
  const result = await buildBookEpub(book, true, async href => { requested.push(href); return href === 'image.png' ? { path: 'Book/image.png', bytes: new Uint8Array([1, 2]) } : undefined; });
  assert.ok(requested.every(path => !path.startsWith('https:')));
  assert.ok(result.warnings.length >= 3);
  const html = strFromU8(unzipSync(result.bytes)['EPUB/chapter-1.xhtml']);
  assert.match(html, /href="chapter-1.xhtml#stable-block"/);
  assert.doesNotMatch(html, /script|onerror|javascript:|alert\(/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(buildBookEpub(book, true, async () => { throw new Error('Must not read'); }, controller.signal), /cancelled/);
});

test('Markdown archive keeps editable syntax, source paths, assets and optional notes', () => {
  const data = 'Original. ^id\n\n' + annotationCallout('Personal note.') + '\n\nNext.';
  for (const annotations of [true, false]) {
    const zipped = unzipSync(markdownArchive([{ path: 'Books/One/Chapters/01.md', data }, { path: 'Books/One/_resources/assets/a.png', data: new Uint8Array([1, 2, 3]) }], annotations));
    const text = strFromU8(zipped['Books/One/Chapters/01.md']);
    assert.match(text, /Original\. \^id/); assert.match(text, /Next\./);
    assert.equal(text.includes('Personal note.'), annotations);
    assert.deepEqual([...zipped['Books/One/_resources/assets/a.png']], [1, 2, 3]);
  }
});

test('EPUB keeps collapsed native annotations with titles, tags, tables and details, without hidden metadata', async () => {
  const markdown = '\uFEFF---\r\nsmn-role: body\r\n---\r\nOriginal.\r\n\r\n%%smn-note:start%%\r\n%%smn-note:meta {"id":"test","collapsed":true,"anchor":{"quote":"Original.","line":4}}%%\r\n\r\n#Writing idea\r\ntags: #writing #journal\r\n\r\nMy **reasoning**.\r\n\r\n| Word | Meaning |\r\n| --- | --- |\r\n| study | learn %%hidden-source%% |\r\n\r\n<details><summary>Extra</summary><p>Collapsed detail text.</p></details>\r\n\r\n![Note image](note.png)\r\n\r\n%%smn-note:end%%\r\n\r\nAfterwards.';
  const book = { id: 'annotation', title: 'Annotated', author: '', language: 'en', chapters: [{ path: 'Book/One.md', title: 'One', markdown }] };
  for (const include of [true, false]) {
    const result = await buildBookEpub(book, include, async href => ({ path: href, bytes: new Uint8Array([1]) }));
    const html = strFromU8(unzipSync(result.bytes)['EPUB/chapter-1.xhtml']);
    assert.match(html, /Original\./); assert.match(html, /Afterwards\./);
    assert.equal(html.includes('My <strong>reasoning</strong>.'), include);
    assert.equal(html.includes('Writing idea'), include); assert.equal(html.includes('#journal'), include);
    assert.equal(html.includes('Collapsed detail text.'), include);
    assert.equal(html.includes('<table>'), include); assert.equal(html.includes('<img'), include);
    assert.doesNotMatch(html, /smn-note:(?:meta|start|end)|hidden-source|<details|<summary|smn-role|collapsed/);
  }
});

test('Removing generated navigation never swallows a native annotation inserted beside its links', async () => {
  const markdown = 'Original.\n\n%%smn-navigation%%\n[Contents](Contents.md)\n\n%%smn-note:start%%\n\n#Navigation note\n\nKeep this observation.\n\n%%smn-note:end%%\n\n%%/smn-navigation%%\n\nNext original.';
  const book = { id: 'nav', title: 'Book', author: '', language: 'en', chapters: [{ path: 'One.md', title: 'One', markdown }] };
  for (const include of [true, false]) {
    const result = await buildBookEpub(book, include, async () => undefined);
    const html = strFromU8(unzipSync(result.bytes)['EPUB/chapter-1.xhtml']);
    assert.match(html, /Original\./); assert.match(html, /Next original/);
    assert.equal(html.includes('Keep this observation.'), include);
    assert.equal(html.includes('Navigation note'), include);
    assert.doesNotMatch(html, /Contents|smn-navigation/);
  }
});

test('EPUB collection includes marked contents-page notes, but original-only export omits that notes chapter', async () => {
  const index = new harness.obsidian.TFile('Book/Contents.md'), chapter = new harness.obsidian.TFile('Book/Chapter.md');
  const indexText = '# Book\n\n- [Chapter](Chapter.md)\n\n%%smn-note:start%%\n\n#My summary\n\nA book-wide observation.\n\n%%smn-note:end%%';
  const view = new harness.obsidian.MarkdownView(); view.file = index; view.getMode = () => 'source'; view.editor = { getValue: () => indexText };
  const plugin = { app: { workspace: { getLeavesOfType: () => [{ view }] }, vault: { getMarkdownFiles: () => [index, chapter], read: async () => 'Chapter prose.' }, metadataCache: {
    getFileCache: file => ({ frontmatter: { 'smn-document-id': 'test', 'smn-role': file === index ? 'index' : 'body' } }), getFirstLinkpathDest: () => chapter,
  } } };
  const { book } = await collectBook(plugin, chapter);
  assert.equal(book.chapters.length, 2); assert.equal(book.chapters[1].annotationOnly, true);
  assert.doesNotMatch(book.chapters[1].markdown, /\[Chapter\]/);
  for (const include of [true, false]) {
    const result = await buildBookEpub(book, include, async () => undefined), files = unzipSync(result.bytes);
    assert.equal(Boolean(files['EPUB/chapter-2.xhtml']), include);
    if (include) assert.match(strFromU8(files['EPUB/chapter-2.xhtml']), /A book-wide observation\./);
  }
});
test('Original-only resource selection excludes annotation images and still includes table images and linked SVGs', async () => {
  const raw = 'Original.\n\n![Original](original.png)\n\n<table><tr><td><img src="table.png"></td></tr></table>\n\n[Diagram](diagram.svg)\n\n' + annotationCallout('![Private annotation image](note.png)');
  assert.deepEqual(markdownResourceLinks(withoutAnnotations(raw)), ['original.png', 'table.png', 'diagram.svg']);
  assert.deepEqual(markdownResourceLinks(raw), ['original.png', 'table.png', 'note.png', 'diagram.svg']);
  const requested = [];
  const book = { id: 'notes', title: 'Notes', language: 'en', author: '', chapters: [{ path: 'Chapter.md', title: 'Chapter', markdown: 'Original.\n\n' + annotationCallout('![Annotation](note.png)') }] };
  await buildBookEpub(book, false, async href => { requested.push(href); return undefined; });
  assert.deepEqual(requested, []);
});
