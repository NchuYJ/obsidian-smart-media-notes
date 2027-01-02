const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseHTML, DOMParser: Parser } = require('linkedom');
const { unzipSync, strFromU8 } = require('fflate');
const { createHarness } = require('./helpers.cjs');
globalThis.crypto ??= require('node:crypto').webcrypto;
globalThis.window = parseHTML('<html><body></body></html>').window;
globalThis.DOMParser = class extends Parser {
  parseFromString(text, type) {
    if (type === 'text/html' && !/<html\b/i.test(text)) text = `<html><body>${text}</body></html>`;
    return super.parseFromString(text, type);
  }
};
const harness = createHarness();
const { noteAttachmentRoot, voiceDatabaseForNote } = harness.load('src/notes/context.ts');
const { insertNoteAttachments } = harness.load('src/notes/attachments.ts');
const { routeBookAnnotationAttachments, registerBookAnnotationAttachments } = harness.load('src/notes/bookAttachments.ts');
const { VoiceLibrary } = harness.load('src/voice/integration.ts');
const { parseVoiceReference, voiceReference } = harness.load('src/voice/database.ts');
const { withoutAnnotations } = harness.load('src/documents/annotations.ts');
const { summarizeAnnotations, chapterAnnotations, invalidateAnnotationSummary } = harness.load('src/documents/libraryAnnotations.ts');
const { renderBookLibrary } = harness.load('src/library/books.ts');
const { buildBookEpub } = harness.load('src/documents/export.ts');
const region = text => `%%smn-note:start%%\n\n${text}\n\n%%smn-note:end%%`;

function fixture(initial = 'Original.\n\n' + region('My note.')) {
  const files = new Map(), contents = new Map(), fields = new Map(), events = new Map(), cleanups = [], trashed = [], dbFiles = new Map(), dirs = new Set();
  let clock = 1, value = initial, cursor = { line: 4, ch: 0 }, onBinary, layout, reads = 0, failRead;
  function add(path, text = '', frontmatter) {
    const file = new harness.obsidian.TFile(path); file.stat = { mtime: clock++, size: typeof text === 'string' ? text.length : text.byteLength };
    files.set(path, file); contents.set(path, text); if (frontmatter) fields.set(file, frontmatter); return file;
  }
  const index = add('Books/Test/Contents.md', '# Test', { 'smn-document-id': 'book-1', 'smn-role': 'index', 'smn-title': 'Test book' });
  const note = add('Books/Test/Chapters/001.md', initial, { 'smn-document-id': 'book-1', 'smn-role': 'body', 'smn-chapter': 'First chapter', 'smn-order': 1 });
  const posToOffset = pos => value.split('\n').slice(0, pos.line).reduce((n, line) => n + line.length + 1, 0) + pos.ch;
  const offsetToPos = offset => { const before = value.slice(0, offset).split('\n'); return { line: before.length - 1, ch: before.at(-1).length }; };
  const setValue = text => { value = text; contents.set(note.path, text); note.stat = { mtime: clock++, size: text.length }; };
  const editor = { getValue: () => value, getCursor: () => ({ ...cursor }), offsetToPos,
    replaceRange(text, from, to = from) { const start = posToOffset(from), end = posToOffset(to); setValue(value.slice(0, start) + text + value.slice(end)); },
    replaceSelection(text) { this.replaceRange(text, cursor); },
  };
  const view = new harness.obsidian.MarkdownView(); view.file = note; view.editor = editor; view.getMode = () => 'source';
  const on = prefix => (name, fn) => { events.set(prefix + name, fn); };
  const fs = {
    async exists(path) { return dbFiles.has(path) || dirs.has(path); }, async mkdir(path) { dirs.add(path); },
    async read(path) { if (!dbFiles.has(path)) throw Error('Missing file'); return dbFiles.get(path).data; },
    async stat(path) { const entry = dbFiles.get(path); return entry ? { mtime: entry.mtime, size: Buffer.byteLength(entry.data) } : null; },
    async write(path, data) { dbFiles.set(path, { data, mtime: clock++ }); },
    async append(path, data) { dbFiles.set(path, { data: dbFiles.get(path).data + data, mtime: clock++ }); },
  };
  const plugin = { settings: { noteAttachmentsFolder: 'Attachments/Shared', recordingsFolder: 'Attachments/Shared/voice', bookAnnotationAttachments: true },
    register: fn => cleanups.push(fn), registerEvent() {}, addCommand() {}, saveSettings: async () => {}, app: {
      vault: { adapter: fs, getMarkdownFiles: () => [...files.values()].filter(file => file instanceof harness.obsidian.TFile && file.extension === 'md'),
        getAbstractFileByPath: path => files.get(path), cachedRead: async file => { reads++; if (failRead === file) throw Error('Read failed'); return contents.get(file.path); },
        read: async file => contents.get(file.path),
        createFolder: async path => { const folder = new harness.obsidian.TFolder(path); files.set(path, folder); return folder; },
        createBinary: async (path, data) => { const result = add(path, data); onBinary?.(); return result; },
        readBinary: async file => contents.get(file.path),
        process: async (file, fn) => { const result = fn(contents.get(file.path)); if (file === note) setValue(result); else contents.set(file.path, result); },
      },
      workspace: { on: on('workspace:'), onLayoutReady: fn => { layout = fn; }, getActiveFile: () => note,
        getActiveViewOfType: () => view, getLeavesOfType: () => [{ view }], openLinkText: async (...args) => { opened.push(args); } },
      metadataCache: { on: on('metadata:'), getFirstLinkpathDest: path => files.get(path), getFileCache: file => {
        const text = file === note ? value : contents.get(file.path) || '', links = [], embeds = [];
        for (const match of text.matchAll(/!?\[\[([^\]\n]+)\]\]|!?\[([^\]\n]*)\]\(([^)\n]+)\)/g)) {
          const original = match[0], link = match[1]?.split('|')[0] ?? match[3];
          (original.startsWith('!') ? embeds : links).push({ original, link, position: { start: { offset: match.index }, end: { offset: match.index + original.length } } });
        }
        return { frontmatter: fields.get(file), links, embeds };
      } },
      fileManager: { generateMarkdownLink: (file, _source, fragment = '', alias) => `[[${file.path}${fragment}${alias === undefined ? '' : '|' + alias}]]`,
        trashFile: async file => { trashed.push(file); files.delete(file.path); } },
    } };
  const opened = []; plugin.voiceLibrary = new VoiceLibrary(plugin);
  return { plugin, note, index, view, editor, fields, files, contents, cleanups, trashed, events, opened, add, fs, dbFiles, offsetToPos,
    value: () => value, setValue, setCursor: pos => { cursor = pos; }, onBinary: fn => { onBinary = fn; }, reads: () => reads,
    failRead: file => { failRead = file; }, layout: () => layout?.(), close: () => { cleanups.forEach(fn => fn()); plugin.voiceLibrary.dispose(); } };
}

function dom() {
  const { document, HTMLElement } = parseHTML('<html><body><main></main></body></html>');
  HTMLElement.prototype.createEl = function(tag, options = {}) {
    const el = document.createElement(tag); if (options.text) el.textContent = options.text;
    if (options.cls) el.className = options.cls; if (options.href) el.setAttribute('href', options.href);
    for (const [key, val] of Object.entries(options.attr || {})) el.setAttribute(key, val);
    this.appendChild(el); return el;
  };
  HTMLElement.prototype.createDiv = function(options) { return this.createEl('div', options); };
  HTMLElement.prototype.createSpan = function(options) { return this.createEl('span', options); };
  HTMLElement.prototype.setText = function(text) { this.textContent = text; };
  HTMLElement.prototype.empty = function() { this.replaceChildren(); };
  return document;
}

test('Book regions use local annotation storage, ordinary text and disabled routing use shared storage', () => {
  const f = fixture(), root = (line = 4) => noteAttachmentRoot(f.plugin, f.note, f.value(), line);
  assert.equal(root(), 'Books/Test/annotation'); assert.equal(root(0), 'Attachments/Shared');
  assert.equal(voiceDatabaseForNote(f.plugin, f.note, f.value(), 4), 'Books/Test/annotation/voice/smn-voice.db');
  assert.equal(voiceDatabaseForNote(f.plugin, f.note, f.value(), 0), 'Attachments/Shared/voice/smn-voice.db');
  f.plugin.settings.bookAnnotationFolder = 'reading/attachments'; assert.equal(root(), 'Books/Test/reading/attachments');
  f.plugin.settings.bookAnnotationAttachments = false; assert.equal(root(), 'Attachments/Shared');
  f.plugin.settings.bookAnnotationAttachments = true; f.fields.delete(f.note); assert.equal(root(), 'Attachments/Shared');
  f.fields.set(f.note, { 'smn-document-id': 'book-1' }); f.files.delete(f.index.path); assert.throws(() => root(), /unique contents/);
  f.files.set(f.index.path, f.index); f.add('Copy/Contents.md', '', f.fields.get(f.index)); assert.equal(root(), 'Books/Test/reading/attachments');
  f.add('Books/Test/Another contents.md', '', f.fields.get(f.index)); assert.throws(() => root(), /unique contents/);
});

test('Independent books and copied imports keep attachments, database recordings, library counts and exports isolated', async () => {
  const f = fixture(region('Only first copy.'));
  const copyIndex = f.add('Books/Test (2)/Contents.md', '# Copy', f.fields.get(f.index));
  const copy = f.add('Books/Test (2)/Chapters/001.md', region('Only second copy.'), f.fields.get(f.note));
  const otherIndex = f.add('Books/Other/Contents.md', '# Other', { 'smn-document-id': 'book-2', 'smn-role': 'index' });
  const other = f.add('Books/Other/Chapters/001.md', region('Other book.'), { 'smn-document-id': 'book-2', 'smn-role': 'body' });
  for (const [file, root] of [[f.note, 'Books/Test'], [copy, 'Books/Test (2)'], [other, 'Books/Other']]) {
    const text = f.contents.get(file.path);
    assert.equal(noteAttachmentRoot(f.plugin, file, text, 2), root + '/annotation');
    const databasePath = voiceDatabaseForNote(f.plugin, file, text, 2);
    assert.equal(databasePath, root + '/annotation/voice/smn-voice.db');
    await f.plugin.voiceLibrary.database(databasePath).save(new Blob([root], { type: 'audio/webm' }));
  }
  assert.equal(f.dbFiles.size, 3);
  const { collectBook } = harness.load('src/documents/manage.ts');
  for (const [file, index] of [[f.note, f.index], [copy, copyIndex], [other, otherIndex]]) {
    const result = await collectBook(f.plugin, file);
    assert.equal(result.index, index); assert.deepEqual(result.files, [index, file]);
    assert.deepEqual(result.book.chapters.map(chapter => chapter.path), [file.path]);
  }
  const document = dom(), host = document.querySelector('main');
  await renderBookLibrary(host, f.plugin);
  assert.deepEqual([...host.querySelectorAll('.smn-book-annotation-badge')].map(el => el.textContent), ['1 note', '1 note', '1 note']);
  const previews = [...host.querySelectorAll('.smn-book-annotation-preview')].map(el => el.textContent).sort();
  assert.deepEqual(previews, ['Only first copy.', 'Only second copy.', 'Other book.']);
  const moved = f.add('Loose/001.md', region('Moved outside either copy.'), f.fields.get(f.note));
  assert.throws(() => noteAttachmentRoot(f.plugin, moved, f.contents.get(moved.path), 2), /unique contents/);
  f.close();
});

test('Nearest contents note isolates nested book copies and a uniquely moved chapter still resolves', () => {
  const f = fixture();
  f.add('Books/Test/Nested/Contents.md', '', f.fields.get(f.index));
  const nested = f.add('Books/Test/Nested/Chapters/001.md', region('Nested note.'), f.fields.get(f.note));
  assert.equal(noteAttachmentRoot(f.plugin, nested, f.contents.get(nested.path), 2), 'Books/Test/Nested/annotation');
  assert.equal(noteAttachmentRoot(f.plugin, f.note, f.value(), 4), 'Books/Test/annotation');
  f.fields.set(f.index, { 'smn-document-id': 'unique', 'smn-role': 'index' });
  const moved = f.add('Moved/001.md', region('Moved.'), { 'smn-document-id': 'unique', 'smn-role': 'body' });
  assert.equal(noteAttachmentRoot(f.plugin, moved, f.contents.get(moved.path), 2), 'Books/Test/annotation');
  f.close();
});

test('Native file insertion chooses the book region destination and leaves original-body attachments in shared storage', async () => {
  const image = new File(['image'], 'image.png'), inside = fixture();
  await insertNoteAttachments(inside.plugin, inside.editor, inside.note, [image]);
  assert.match(inside.value(), /!\[\[Books\/Test\/annotation\/images\//);
  const outside = fixture(); outside.setCursor({ line: 0, ch: 0 });
  await insertNoteAttachments(outside.plugin, outside.editor, outside.note, [image]);
  assert.match(outside.value(), /^!\[\[Attachments\/Shared\/images\//);
});

test('Community-plugin attachments and database players are routed only inside annotations, preserving aliases, fragments and shared originals', async () => {
  const image = '![[Shared/pic.png|300]]', source = 'Original ' + image + '\n\n' + region(image + '\n[Detail](Shared/pic.png#view)\n```voice-bar\nShared/idea.webm\n```');
  const f = fixture(source); f.add('Shared/pic.png', new Uint8Array([1, 2]).buffer); f.add('Shared/idea.webm', new Uint8Array([3, 4]).buffer);
  const clip = await f.plugin.voiceLibrary.database().save(new Blob(['idea'], { type: 'audio/webm' }));
  const reference = voiceReference(f.plugin.voiceLibrary.defaultPath, clip.id);
  f.setValue(f.value().replace('%%smn-note:end%%', '```voice-bar\n' + reference + '\n```\n\n%%smn-note:end%%'));
  assert.equal(await routeBookAnnotationAttachments(f.plugin, f.note, f.editor), 4);
  assert.match(f.value(), /^Original !\[\[Shared\/pic.png\|300\]\]/);
  assert.match(f.value(), /!\[\[Books\/Test\/annotation\/images\/[^\]]+\|300\]\]/);
  assert.match(f.value(), /\[\[Books\/Test\/annotation\/images\/[^\]]+#view\|Detail\]\]/);
  assert.match(f.value(), /Books\/Test\/annotation\/audio\//);
  const copied = [...f.value().matchAll(/smn-db:[^\s]+/g)][0][0], ref = parseVoiceReference(copied);
  assert.equal(ref.id, clip.id); assert.equal(ref.path, 'Books/Test/annotation/voice/smn-voice.db');
  assert.equal([...f.files.keys()].filter(path => path.startsWith('Books/Test/annotation/images/')).length, 1);
  assert.ok(f.files.has('Shared/pic.png')); assert.ok(f.files.has('Shared/idea.webm'));
  assert.ok(await f.plugin.voiceLibrary.database().get(clip.id)); assert.equal(f.trashed.length, 0);
  assert.equal(await routeBookAnnotationAttachments(f.plugin, f.note, f.editor), 0, 'routing is idempotent');
  f.close();
});

test('Automatic annotation routing rejects stale editors and rolls back new copies without touching shared originals', async () => {
  const f = fixture(region('![[Shared/pic.png]]')); f.add('Shared/pic.png', new Uint8Array([1]).buffer);
  f.onBinary(() => f.setValue('New user text'));
  await assert.rejects(routeBookAnnotationAttachments(f.plugin, f.note, f.editor), /changed/);
  assert.equal(f.value(), 'New user text'); assert.equal(f.trashed.length, 1); assert.ok(f.files.has('Shared/pic.png'));
  const stale = fixture(region('![[Shared/pic.png]]')); stale.add('Shared/pic.png', new Uint8Array([1]).buffer);
  const cached = stale.plugin.app.metadataCache.getFileCache(stale.note); cached.embeds[0].original = 'Stale cache';
  const get = stale.plugin.app.metadataCache.getFileCache;
  stale.plugin.app.metadataCache.getFileCache = file => file === stale.note ? cached : get(file);
  assert.equal(await routeBookAnnotationAttachments(stale.plugin, stale.note, stale.editor), 0);
  assert.equal([...stale.files.keys()].filter(path => path.startsWith('Books/Test/annotation/')).length, 0);
});

test('Metadata changes automatically organize community attachments and unload cancels pending work', async () => {
  const f = fixture(region('![[Shared/pic.png]]')); f.add('Shared/pic.png', new Uint8Array([1]).buffer);
  try {
    registerBookAnnotationAttachments(f.plugin);
    f.events.get('metadata:changed')(f.note);
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.match(f.value(), /Books\/Test\/annotation\/images\//);
    f.setValue(region('![[Shared/pic.png]]')); f.events.get('metadata:changed')(f.note); f.close();
    await new Promise(resolve => setTimeout(resolve, 700));
    assert.match(f.value(), /Shared\/pic.png/); assert.doesNotMatch(f.value(), /annotation\/images/);
  } finally { f.close(); }
});

test('Copying a voice into a book preserves its ID, refuses conflicting content, and remains exportable without the original DB', async () => {
  const f = fixture(), clip = await f.plugin.voiceLibrary.database().save(new Blob(['portable audio'], { type: 'audio/webm' }), 'Idea');
  const original = voiceReference(f.plugin.voiceLibrary.defaultPath, clip.id), path = 'Books/Test/annotation/voice/smn-voice.db';
  const copied = await f.plugin.voiceLibrary.copyReference(original, path);
  assert.equal(parseVoiceReference(copied).id, clip.id);
  assert.equal(await f.plugin.voiceLibrary.copyReference(original, path), copied);
  assert.equal((await f.plugin.voiceLibrary.database(path).list()).length, 1);
  await f.plugin.voiceLibrary.database(path).update(clip.id, { title: 'Local edit' });
  await assert.rejects(f.plugin.voiceLibrary.copyReference(original, path), /different recording/);
  assert.equal((await f.plugin.voiceLibrary.database(path).get(clip.id)).title, 'Local edit');
  f.dbFiles.delete(f.plugin.voiceLibrary.defaultPath);
  const markdown = 'Original.\n\n' + region('![[Books/Test/annotation/images/pic.png]]\n\n```voice-bar\n' + copied + '\n```');
  const book = { id: 'book-1', title: 'Test', author: '', language: 'en', chapters: [{ path: f.note.path, title: 'Chapter', markdown }] };
  for (const include of [true, false]) {
    const requested = [];
    const output = await buildBookEpub(book, include, async href => {
      requested.push(href); return href.startsWith('smn-db:') ? f.plugin.voiceLibrary.asset(href) : { path: href, bytes: new Uint8Array([1, 2]) };
    });
    const zip = unzipSync(output.bytes), html = Object.entries(zip).filter(([name]) => name.endsWith('.xhtml')).map(([, bytes]) => strFromU8(bytes)).join('\n');
    assert.equal(html.includes('<audio'), include); assert.equal(html.includes('<img'), include);
    assert.equal(requested.length, include ? 2 : 0);
    assert.equal(output.warnings.length, include ? 1 : 0);
    if (include) assert.match(output.warnings[0], /EPUB readers may not play audio\/webm/);
  }
  assert.doesNotMatch(withoutAnnotations(markdown), /smn-db:|pic.png/); f.close();
});

test('Annotation summaries handle native Markdown, recordings, images and fenced examples; cache respects live edits', async () => {
  const sample = region('My **thoughts** with [[Term|label]].\n![[picture.png|200]]\n```voice-bar\nLegacy/idea.webm\n```') + '\n\n````md\n' + region('Example only') + '\n````\n\n%%smn-note:start%%\nIncomplete';
  const summary = summarizeAnnotations(sample);
  assert.equal(summary.count, 1); assert.equal(summary.recordings, 1); assert.equal(summary.images, 1);
  assert.equal(summary.preview, 'My thoughts with label.');
  assert.equal(summarizeAnnotations(region('```voice-bar\nLegacy/idea.webm\n```')).preview, 'Voice note');
  assert.equal(summarizeAnnotations(region('![[picture.png]]')).preview, 'Image attachment');
  const f = fixture(sample); f.view.getMode = () => 'preview';
  assert.equal((await chapterAnnotations(f.plugin, f.note)).count, 1);
  await chapterAnnotations(f.plugin, f.note); assert.equal(f.reads(), 1);
  f.view.getMode = () => 'source'; f.editor.getValue = () => region('Unsaved note') + '\n\n' + sample;
  assert.equal((await chapterAnnotations(f.plugin, f.note)).count, 2); assert.equal(f.reads(), 1);
  f.view.getMode = () => 'preview'; invalidateAnnotationSummary(f.note);
  await chapterAnnotations(f.plugin, f.note); assert.equal(f.reads(), 2);
});

test('Media Library shows annotation counts and chapter previews, opens their location, and identifies incomplete counts', async () => {
  const document = dom(), host = document.querySelector('main'), f = fixture(region('My reading note.\n![[picture.png]]'));
  f.view.containerEl = document.createElement('div'); f.plugin.settings.bookShowAnnotations = false;
  const unreadable = f.add('Books/Test/Chapters/002.md', '', { 'smn-document-id': 'book-1', 'smn-role': 'body', 'smn-order': 2 }); f.failRead(unreadable);
  const state = harness.load('src/library/ui.ts').createLibraryState();
  await renderBookLibrary(host, f.plugin, state);
  assert.equal(host.querySelector('.smn-book-annotation-badge').textContent, '1 note · incomplete');
  assert.match(host.querySelector('.smn-book-annotation-list').textContent, /1 image/);
  assert.equal(host.querySelector('.smn-book-library-entry').open, false, 'book notes start collapsed');
  assert.equal([...host.querySelectorAll('button')].some(button => /import/i.test(button.textContent)), false);
  assert.equal(host.querySelector('.smn-book-annotation-preview').textContent, 'My reading note.');
  const link = host.querySelector('.smn-book-annotation-list a'); assert.match(link.textContent, /First chapter/); link.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.plugin.settings.bookShowAnnotations, true);
  assert.deepEqual(f.opened[0], [f.note.path, '', true, { eState: { line: 1 } }]);
  assert.match(host.textContent, /Counts are incomplete/);
  const row = host.querySelector('.smn-book-library-entry'); row.open = true; row.dispatchEvent(new document.defaultView.Event('toggle'));
  host.replaceChildren(); await renderBookLibrary(host, f.plugin, state);
  assert.equal(host.querySelector('.smn-book-library-entry').open, true, 'book details survive a refresh');
});

test('Recording inside a book region writes its local DB and a moved cursor retains audio for a safe retry', async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), previousRecorder = globalThis.MediaRecorder;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } } });
  globalThis.MediaRecorder = class {
    state = 'inactive'; mimeType = 'audio/webm'; listeners = [];
    start() { this.state = 'recording'; } addEventListener(_event, fn) { this.listeners.push(fn); }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['idea'], { type: this.mimeType }) }); this.onstop(); this.listeners.forEach(fn => fn()); }
  };
  const f = fixture();
  try {
    await f.plugin.voiceLibrary.start(f.editor);
    const write = f.fs.write; let first = true;
    f.fs.write = async (...args) => { await write(...args); if (first) { first = false; f.setCursor({ line: 0, ch: 0 }); } };
    await f.plugin.voiceLibrary.stop(f.editor);
    assert.doesNotMatch(f.value(), /voice-bar/, 'a moved cursor must not insert into a different scope');
    const localPath = 'Books/Test/annotation/voice/smn-voice.db', local = await f.plugin.voiceLibrary.database(localPath).list();
    assert.equal(local.length, 1);
    f.setCursor({ line: 4, ch: 0 }); await f.plugin.voiceLibrary.stop(f.editor);
    const reference = /smn-db:[^\s]+/.exec(f.value())[0];
    assert.deepEqual(parseVoiceReference(reference), { path: localPath, id: local[0].id });
    assert.equal((await f.plugin.voiceLibrary.database(localPath).list()).length, 1);
    assert.equal(f.dbFiles.size, 1, 'one database, no standalone audio file per recording');
  } finally {
    f.close(); if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor); else delete globalThis.navigator;
    globalThis.MediaRecorder = previousRecorder;
  }
});

test('Unified storage settings apply the shared layout for future saves and restore settings when saving fails', async () => {
  const document = dom(), host = document.querySelector('main'), settings = [];
  host.empty = function() { this.replaceChildren(); };
  harness.obsidian.Setting = class {
    constructor(host) { this.host = host; settings.push(this); }
    setName(name) { this.name = name; return this; } setDesc() { return this; } setHeading() { return this; }
    addText(fn) {
      const inputEl = document.createElement('input'); inputEl.setCustomValidity = () => {}; inputEl.reportValidity = () => {};
      const input = { inputEl, setValue(value) { inputEl.value = value; return this; }, getValue: () => inputEl.value };
      fn(input); return this;
    }
    addToggle(fn) { const toggle = { setValue() { return this; }, onChange() { return this; } }; fn(toggle); return this; }
    addButton(fn) { const button = { setButtonText() { return this; }, onClick: callback => { this.click = callback; return button; } }; fn(button); return this; }
  };
  const { displayStorageSettings } = harness.load('src/storage/settings.ts'), f = fixture();
  f.plugin.settings.subtitleStorageFolder = 'Old/Subtitles'; f.plugin.settings.bookExportFolder = 'Old/Exports';
  displayStorageSettings(host, f.plugin);
  await settings.find(setting => setting.name === 'Use shared storage layout for future saves').click();
  assert.equal(f.plugin.settings.recordingsFolder, 'Attachments/Shared/voice');
  assert.equal(f.plugin.settings.subtitleStorageFolder, 'Attachments/Shared/subtitles');
  assert.equal(f.plugin.settings.bookExportFolder, 'Attachments/Shared/exports/books');
  assert.equal(f.files.size, 2, 'changing settings does not move or create user attachments');
  f.plugin.settings.noteAttachmentsFolder = 'New'; f.plugin.saveSettings = async () => { throw Error('Disk full'); };
  await settings.findLast(setting => setting.name === 'Use shared storage layout for future saves').click();
  assert.equal(f.plugin.settings.subtitleStorageFolder, 'Attachments/Shared/subtitles');
  assert.match(harness.notices.at(-1), /Storage settings were not saved.*Disk full/);
});
