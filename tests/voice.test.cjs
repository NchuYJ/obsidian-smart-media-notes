const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHarness } = require('./helpers.cjs');
const harness = createHarness();
const { VoiceDatabase, voiceReference, parseVoiceReference, clipBytes } = harness.load('src/voice/database.ts');
const { VoiceLibrary, voiceBlocks, registerVoice } = harness.load('src/voice/integration.ts');
const { portableVoiceMarkdown } = harness.load('src/voice/markdown.ts');
const { voiceBlockToRemove } = harness.load('src/voice/markdown.ts');
const { VoiceReferenceIndex, registerVoiceReferences, trashUnsharedLegacyVoice } = harness.load('src/voice/references.ts');
const { annotationRanges, withoutAnnotations, canPlaceNoteBoundary } = harness.load('src/documents/annotations.ts');
globalThis.crypto ??= require('node:crypto').webcrypto;
const blob = value => new Blob([value], { type: 'audio/webm;codecs=opus' });
function fixture() {
  const files = new Map(), dirs = new Set(); let clock = 1, fail = false;
  const put = (path, value) => files.set(path, { data: value, mtime: clock++ });
  return { files, dirs, put, failNext() { fail = true; },
    async exists(path) { return files.has(path) || dirs.has(path); },
    async read(path) { if (!files.has(path)) throw Error('Missing file'); return files.get(path).data; },
    async stat(path) { const f = files.get(path); return f ? { mtime: f.mtime, size: Buffer.byteLength(f.data) } : null; },
    async write(path, data) { if (fail) { fail = false; throw Error('Disk full'); } put(path, data); },
    async append(path, data) { if (fail) { fail = false; throw Error('Disk full'); } put(path, files.get(path).data + data); },
    async mkdir(path) { dirs.add(path); },
    async rename(from, to) { if (files.has(to)) throw Error('Destination exists'); if (!files.has(from)) throw Error('Missing original'); put(to, files.get(from).data); files.delete(from); },
  };
}

test('One database stores many clips; CRUD replays on restart without one audio file per clip', async () => {
  const fs = fixture(), path = 'Attachments/voice/smn-voice.db', db = new VoiceDatabase(fs, path);
  const clips = await Promise.all(Array.from({ length: 20 }, (_, i) => db.save(blob('Audio ' + i), 'Note ' + i)));
  assert.equal(fs.files.size, 1); assert.equal((await db.list()).length, 20);
  await db.update(clips[0].id, { title: 'Edited', blob: blob('Re-recorded') });
  await db.delete(clips[1].id);
  const restarted = new VoiceDatabase(fs, path);
  assert.equal((await restarted.list()).length, 19);
  assert.equal(await restarted.get(clips[1].id), undefined);
  const clip = await restarted.get(clips[0].id);
  assert.equal(clip.title, 'Edited'); assert.equal(new TextDecoder().decode(clipBytes(clip)), 'Re-recorded');
  assert.equal((await restarted.list())[0].audio, undefined, 'list returns metadata only');
});

test('Failed persistence is retryable, external sync changes reload, and malformed records never get overwritten', async () => {
  const fs = fixture(), path = 'voice.db', db = new VoiceDatabase(fs, path);
  const one = await db.save(blob('One'));
  fs.failNext(); await assert.rejects(db.update(one.id, { title: 'Failed' }), /Disk full/);
  assert.equal((await db.get(one.id)).title, 'Voice note');
  await db.update(one.id, { title: 'Retry' });
  const external = new VoiceDatabase(fs, path); const two = await external.save(blob('Two'));
  assert.equal((await db.get(two.id)).id, two.id);
  fs.put(path, fs.files.get(path).data + '{broken tail');
  assert.equal((await db.get(one.id)).title, 'Retry');
  await assert.rejects(db.save(blob('Three')), /invalid record/);
  await assert.rejects(db.compact(), /damaged/);
  assert.ok(fs.files.get(path).data.endsWith('{broken tail'));
});

test('Compaction removes obsolete audio from the active DB and retains a restorable backup', async () => {
  const fs = fixture(), db = new VoiceDatabase(fs, 'voice.db');
  const a = await db.save(blob('Secret old audio')), b = await db.save(blob('Keep'));
  await db.delete(a.id);
  const oldSize = (await fs.stat('voice.db')).size;
  const backup = await db.compact();
  assert.ok((await fs.stat('voice.db')).size < oldSize);
  assert.ok(fs.files.has(backup)); assert.match(fs.files.get(backup).data, new RegExp(a.id));
  assert.equal(await new VoiceDatabase(fs, 'voice.db').get(a.id), undefined);
  assert.ok(await db.get(b.id));
});

test('Automatic deletions restore on Markdown undo, including after restart; explicit deletions never resurrect', async () => {
  const fs = fixture(), db = new VoiceDatabase(fs, 'voice.db'), clip = await db.save(blob('Idea'));
  await db.delete(clip.id, true); assert.equal(await db.get(clip.id), undefined);
  db.release();
  const restarted = new VoiceDatabase(fs, 'voice.db');
  assert.equal(await restarted.restore(clip.id), true);
  assert.equal(new TextDecoder().decode(clipBytes(await restarted.get(clip.id))), 'Idea');
  await restarted.delete(clip.id, true); await restarted.delete(clip.id);
  assert.equal(await restarted.restore(clip.id), false);
  assert.equal(await restarted.get(clip.id), undefined);
});

test('Reference tracking preserves shared recordings through edits, moves and repeated references', async () => {
  const index = new VoiceReferenceIndex(), ref = voiceReference('voice.db', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const text = '```voice-bar\n' + ref + '\n```\n', removed = [], restored = [];
  index.update('One.md', text + text, true); index.update('Two.md', text, true);
  index.update('One.md', text); index.rename('Two.md', 'Folder/Two.md');
  index.update('One.md', '');
  await index.reconcile(async ref => removed.push(ref), async ref => restored.push(ref));
  assert.deepEqual(removed, []);
  index.update('Folder/Two.md', '');
  await index.reconcile(async ref => removed.push(ref), async ref => restored.push(ref));
  assert.deepEqual(removed, [ref]);
  index.update('One.md', text);
  await index.reconcile(async ref => removed.push(ref), async ref => restored.push(ref));
  assert.deepEqual(restored, [ref]);
  index.update('One.md', '');
  await assert.rejects(index.reconcile(async () => { throw Error('Disk full'); }, async () => {}), /Disk full/);
  assert.equal(index.removed.has(ref), true, 'failed cleanup remains retryable');
  await index.reconcile(async () => { index.update('One.md', text); }, async () => {});
  assert.equal(index.added.has(ref), true, 'undo racing with a delete is restored next pass');
});

test('Player deletion identifies just its source block and rejects ambiguous stale sections', () => {
  const ref = 'smn-db:voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const block = '```voice-bar\n' + ref + '\n```\n', text = 'Original.\n\n' + block + '\nNote.\n\n' + block;
  const remove = voiceBlockToRemove(text, ref, { lineStart: 8, lineEnd: 10 });
  const updated = text.slice(0, remove.start) + text.slice(remove.end);
  assert.equal(voiceBlocks(updated).length, 1); assert.match(updated, /Original\.|Note\./);
  assert.throws(() => voiceBlockToRemove(text, ref), /more than once/);
  assert.throws(() => voiceBlockToRemove('Other content', ref), /changed/);
});

test('voice block removal preserves adjacent blocks across mixed line endings and EOF', () => {
  const prefix = 'Original.\r\n\r\n';
  const first = '```voice-bar\r\none.webm\r\n```\r\n';
  const last = '~~~voice-bar\ntwo.webm\n~~~';
  const text = prefix + first + last;
  for (const [reference, expected] of [['one.webm', prefix + last], ['two.webm', prefix + first]]) {
    const { start, end } = voiceBlockToRemove(text, reference);
    assert.equal(text.slice(0, start) + text.slice(end), expected);
  }
});

test('Legacy cleanup protects non-audio files, extensionless shared links, canvas references and read failures', async () => {
  const audio = new harness.obsidian.TFile('Audio/idea.webm'), note = new harness.obsidian.TFile('Other.md'), canvas = new harness.obsidian.TFile('Board.canvas');
  let cached = { links: [{ link: 'Audio/idea' }] }, canvasText = '', readable = true; const trashed = [];
  const plugin = { app: {
    vault: { getAbstractFileByPath: path => path === audio.path ? audio : note, getFiles: () => [audio, note, canvas], cachedRead: async file => {
      if (!readable) throw Error('Read failed'); return file === canvas ? canvasText : 'Unrelated text';
    } },
    workspace: { getLeavesOfType: () => [] },
    metadataCache: { getFileCache: () => cached, getFirstLinkpathDest: () => audio },
    fileManager: { trashFile: async file => trashed.push(file) },
  } };
  assert.equal(await trashUnsharedLegacyVoice(plugin, 'Other.md'), false);
  assert.equal(await trashUnsharedLegacyVoice(plugin, audio.path), false);
  cached = {}; canvasText = '{"file":"Audio/idea.webm"}';
  assert.equal(await trashUnsharedLegacyVoice(plugin, audio.path), false);
  canvasText = ''; readable = false;
  await assert.rejects(trashUnsharedLegacyVoice(plugin, audio.path), /Read failed/);
  assert.equal(trashed.length, 0);
  readable = true; assert.equal(await trashUnsharedLegacyVoice(plugin, audio.path), true); assert.deepEqual(trashed, [audio]);
});

test('Reading player cross edits only the selected native Markdown block, leaving shared audio available', async () => {
  const { document, HTMLElement } = require('linkedom').parseHTML('<html><body><div id="player"></div></body></html>');
  HTMLElement.prototype.createEl = function(tag, options = {}) {
    const el = document.createElement(tag); if (options.text) el.textContent = options.text;
    if (options.cls) el.className = options.cls;
    for (const [key, value] of Object.entries(options.attr || {})) el.setAttribute(key, value);
    if (tag === 'audio') { el.pause = () => {}; el.load = () => {}; }
    this.appendChild(el); return el;
  };
  HTMLElement.prototype.createDiv = function(options) { return this.createEl('div', options); };
  HTMLElement.prototype.createSpan = function(options) { return this.createEl('span', options); };
  HTMLElement.prototype.setText = function(text) { this.textContent = text; };
  HTMLElement.prototype.setCssStyles = function(styles) { Object.assign(this.style, styles); };
  const fs = fixture(), cleanups = [], children = []; let processor;
  const note = new harness.obsidian.TFile('Personal.md'), view = new harness.obsidian.MarkdownView();
  const plugin = { settings: { recordingsFolder: 'Voice' }, addCommand() {}, registerEvent() {}, register: fn => cleanups.push(fn), registerMarkdownCodeBlockProcessor: (_name, fn) => { processor = fn; }, app: {
    vault: { adapter: fs, on() {}, getAbstractFileByPath: path => path === note.path ? note : undefined },
    workspace: { on() {}, onLayoutReady() {}, getLeavesOfType: () => [{ view }] },
  } };
  plugin.voiceLibrary = new VoiceLibrary(plugin);
  const clip = await plugin.voiceLibrary.database().save(blob('Idea')), ref = voiceReference(plugin.voiceLibrary.defaultPath, clip.id);
  const block = '```voice-bar\n' + ref + '\n```\n'; let text = block + '\nMy notes.\n\n' + block;
  view.file = note; view.getMode = () => 'source';
  view.editor = { getValue: () => text, offsetToPos: offset => offset, replaceRange: (added, from, to) => { text = text.slice(0, from) + added + text.slice(to); } };
  try {
    registerVoice(plugin);
    const el = document.getElementById('player');
    await processor(ref, el, { sourcePath: note.path, addChild: child => children.push(child), getSectionInfo: () => ({ lineStart: 6, lineEnd: 8 }) });
    const remove = el.querySelector('[aria-label="Delete this voice note"]');
    assert.equal(remove.textContent, '\u00d7'); assert.ok(remove.classList.contains('smn-voice-bar-delete'));
    assert.equal([...el.querySelectorAll('button')].filter(button => /^Delete$/i.test(button.textContent)).length, 0);
    remove.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(text, block + '\nMy notes.\n\n');
    assert.ok(await plugin.voiceLibrary.database().get(clip.id));
  } finally { children.forEach(child => child.unload()); cleanups.forEach(fn => fn()); }
});

test('Unreadable Markdown pauses automatic audio deletion until the reference inventory is complete', async () => {
  const fs = fixture(), events = new Map(), cleanups = [], files = ['One.md', 'Unknown.md'].map(path => new harness.obsidian.TFile(path));
  let layout, missing = true, text;
  const plugin = { settings: { recordingsFolder: 'Voice' }, register: fn => cleanups.push(fn), registerEvent() {}, app: {
    vault: { adapter: fs, on: (name, fn) => events.set(name, fn), getMarkdownFiles: () => files,
      getAbstractFileByPath: path => files.find(file => file.path === path), cachedRead: async file => {
        if (file === files[1] && missing) throw Error('Read failure'); return file === files[0] ? text : '';
      } },
    workspace: { on() {}, onLayoutReady: fn => { layout = fn; }, getLeavesOfType: () => [] },
  } };
  plugin.voiceLibrary = new VoiceLibrary(plugin);
  const clip = await plugin.voiceLibrary.database().save(blob('Preserve')), ref = voiceReference(plugin.voiceLibrary.defaultPath, clip.id); text = ref;
  try {
    registerVoiceReferences(plugin); layout(); await new Promise(resolve => setTimeout(resolve, 20));
    text = ''; events.get('modify')(files[0]);
    await new Promise(resolve => setTimeout(resolve, 1700)); assert.ok(await plugin.voiceLibrary.database().get(clip.id));
    missing = false; events.get('modify')(files[1]);
    await new Promise(resolve => setTimeout(resolve, 1700)); assert.equal(await plugin.voiceLibrary.database().get(clip.id), undefined);
  } finally { cleanups.forEach(fn => fn()); plugin.voiceLibrary.dispose(); }
});

test('Runtime cleanup sees persisted changes, live-editor undo and shared references without rescanning unchanged notes', async () => {
  const fs = fixture(), events = new Map(), cleanups = [], contents = new Map(); let baseline;
  const on = (name, fn) => { events.set(name, fn); };
  const files = ['One.md', 'Two.md'].map(path => new harness.obsidian.TFile(path));
  let reads = 0;
  const view = new harness.obsidian.MarkdownView(); view.file = files[0]; view.getMode = () => 'source';
  const plugin = { settings: { recordingsFolder: 'Voice' }, register: fn => cleanups.push(fn), registerEvent() {}, app: {
    vault: { adapter: fs, on, getMarkdownFiles: () => files, getAbstractFileByPath: path => files.find(file => file.path === path), cachedRead: async file => { reads++; return contents.get(file.path); } },
    workspace: { on, onLayoutReady: fn => { baseline = fn; }, getLeavesOfType: () => [{ view }] },
  } };
  plugin.voiceLibrary = new VoiceLibrary(plugin);
  const clip = await plugin.voiceLibrary.database().save(blob('Shared')), ref = voiceReference(plugin.voiceLibrary.defaultPath, clip.id);
  const text = '```voice-bar\n' + ref + '\n```\n'; files.forEach(file => contents.set(file.path, text));
  view.editor = { getValue: () => contents.get(files[0].path) };
  try {
    registerVoiceReferences(plugin); baseline(); await new Promise(resolve => setTimeout(resolve, 20));
    contents.set(files[0].path, ''); events.get('modify')(files[0]);
    await new Promise(resolve => setTimeout(resolve, 1700)); assert.ok(await plugin.voiceLibrary.database().get(clip.id));
    contents.set(files[1].path, ''); events.get('modify')(files[1]);
    await new Promise(resolve => setTimeout(resolve, 1700)); assert.equal(await plugin.voiceLibrary.database().get(clip.id), undefined);
    contents.set(files[0].path, text); events.get('editor-change')(view.editor, view);
    await new Promise(resolve => setTimeout(resolve, 2100)); assert.ok(await plugin.voiceLibrary.database().get(clip.id));
    assert.equal(reads, 2, 'only baseline and changed persisted note need reads; live editors supply their text');
  } finally { cleanups.forEach(fn => fn()); plugin.voiceLibrary.dispose(); }
});

test('Stable references validate vault paths and resolve audio without VocabLab or original files', async () => {
  const fs = fixture(), plugin = { settings: { recordingsFolder: 'Attachments/语音' }, app: { vault: { adapter: fs } } };
  const library = new VoiceLibrary(plugin), clip = await library.database().save(blob('Portable'));
  const reference = voiceReference(library.defaultPath, clip.id);
  assert.deepEqual(parseVoiceReference(reference), { path: library.defaultPath, id: clip.id });
  const asset = await library.asset(reference); assert.equal(new TextDecoder().decode(asset.bytes), 'Portable');
  assert.match(asset.path, /\.webm$/);
  for (const path of ['../voice.db', 'C:/voice.db', '/voice.db', 'A/../voice.db', 'A//voice.db']) assert.throws(() => voiceReference(path, clip.id));
  assert.equal(parseVoiceReference('smn-db:..%2Fvoice.db#' + clip.id), undefined);
  plugin.settings.recordingsFolder = 'New'; assert.equal((await library.asset(reference)).bytes.length, 8);
});

test('Marker ranges handle nesting, malformed boundaries, code samples, CRLF and voice blocks without hiding original text', () => {
  const text = ['Original.', '', '%%smn-note:start%%', '', 'My Markdown note.', '', '%%smn-note:start%%', 'Nested.', '%%smn-note:end%%', '', '```voice-bar', 'smn-db:voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '```', '', '%%smn-note:end%%', '', 'Following original.'].join('\r\n');
  assert.deepEqual(annotationRanges(text), [{ start: 2, end: 14 }]);
  const plain = withoutAnnotations(text); assert.doesNotMatch(plain, /Nested|Markdown note|voice-bar/); assert.match(plain, /Following original/);
  assert.equal(plain.split('\n').length, text.split('\n').length);
  const unfinished = '%%smn-note:start%%\nKeep everything.'; assert.equal(withoutAnnotations(unfinished), unfinished);
  const code = '````md\n%%smn-note:start%%\nLiteral example\n%%smn-note:end%%\n````'; assert.equal(withoutAnnotations(code), code);
  const quoted = '%%\n%%smn-note:start%%\nComment text.\n%%smn-note:end%%\n%%\nSource.'; assert.deepEqual(annotationRanges(quoted), []);
  const blocks = voiceBlocks('````md\n```voice-bar\nLiteral\n```\n````\n\n~~~voice-bar\nLegacy/audio.webm\n~~~\n');
  assert.equal(blocks.length, 1); assert.equal(blocks[0].reference, 'Legacy/audio.webm');
  assert.equal(canPlaceNoteBoundary('---\ntitle: Test\n---\n\nSource.', 1), false);
  assert.equal(canPlaceNoteBoundary('---\ntitle: Test\n---\n\nSource.', 4), true);
  assert.equal(canPlaceNoteBoundary('```plugin\nText\n```', 2), false);
  assert.equal(canPlaceNoteBoundary('```plugin\nText\n```', 3), true);
});

test('Legacy migration only updates the native editor and preserves originals', async () => {
  const fs = fixture(), commands = new Map();
  let text = 'Source.\n\n```voice-bar\nOld/recording.webm\n```\n';
  const file = new harness.obsidian.TFile('Old/recording.webm'); file.stat = { size: 5 };
  const note = new harness.obsidian.TFile('Book.md');
  const editor = { getValue: () => text, offsetToPos: offset => offset, replaceRange: (added, from, to) => { text = text.slice(0, from) + added + text.slice(to); } };
  const plugin = { settings: { recordingsFolder: 'Voice' }, app: { workspace: { on() {}, onLayoutReady() {} }, vault: { on() {}, adapter: fs, getAbstractFileByPath: path => path === file.path ? file : undefined, readBinary: async () => new TextEncoder().encode('Audio').buffer } },
    addCommand: command => commands.set(command.id, command), register() {}, registerEvent() {}, registerMarkdownCodeBlockProcessor() {} };
  plugin.voiceLibrary = new VoiceLibrary(plugin);
  registerVoice(plugin);
  await commands.get('migrate-note-voice-recordings').editorCallback(editor, { file: note });
  assert.match(text, /smn-db:Voice%2Fsmn-voice\.db#/); assert.match(text, /Source\./);
  assert.equal((await plugin.voiceLibrary.database().list()).length, 1);
  assert.equal(file.path, 'Old/recording.webm');
});

test('Markdown export materializes referenced database audio once, including native embeddings and missing-record warnings', async () => {
  const fs = fixture(), db = new VoiceDatabase(fs, 'Voice/smn-voice.db');
  const clip = await db.save(blob('Audio'));
  const ref = voiceReference(db.path, clip.id);
  const source = 'Original.\n\n%%smn-note:start%%\n\n```voice-bar\n' + ref + '\n```\n\n%%smn-note:end%%';
  const assets = new Map(), warnings = []; let reads = 0;
  const load = async reference => { reads++; assert.equal(reference, ref); return { path: clip.id + '.webm', bytes: clipBytes(clip) }; };
  const portable = await portableVoiceMarkdown(source, load, assets, warnings);
  assert.match(portable, /!\[\[SMN-Export-Audio\/1-[\da-f-]+\.webm\]\]/);
  assert.doesNotMatch(portable, /smn-db:/); assert.equal(assets.size, 1);
  await portableVoiceMarkdown(source, load, assets, warnings); assert.equal(reads, 1, 'deduplicate audio between chapters');
  const plain = await portableVoiceMarkdown(withoutAnnotations(source), load, new Map(), warnings);
  assert.doesNotMatch(plain, /Export-Audio|voice-bar/); assert.equal(reads, 1, 'original-only export reads no excluded recording');
  const missing = await portableVoiceMarkdown(source, async () => undefined, new Map(), warnings);
  assert.match(missing, /smn-db:/); assert.equal(warnings.length, 1, 'missing audio keeps its recoverable reference and warns');
  const sample = '````md\n```voice-bar\n' + ref + '\n```\n````';
  assert.equal(await portableVoiceMarkdown(sample, () => { throw Error('Must not load code sample'); }, new Map(), []), sample);
});

test('Recording retries retain unsaved audio and reuse a committed ID if native insertion fails', async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const previousRecorder = globalThis.MediaRecorder;
  let stopped = false;
  const stream = { getTracks: () => [{ stop: () => { stopped = true; } }] };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => stream } } });
  globalThis.MediaRecorder = class {
    state = 'inactive'; mimeType = 'audio/webm'; listeners = [];
    start() { this.state = 'recording'; }
    addEventListener(_event, listener) { this.listeners.push(listener); }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: blob('Recorded') }); this.onstop(); this.listeners.forEach(fn => fn()); }
  };
  try {
    const fs = fixture(); let insertionFails = true, inserted = '';
    const editor = { getValue: () => inserted, getCursor: () => ({ line: 0, ch: 0 }), replaceSelection(text) { if (insertionFails) throw Error('Editor unavailable'); inserted += text; } };
    const view = { editor, file: new harness.obsidian.TFile('Reading.md') };
    const plugin = { settings: { recordingsFolder: 'Voice' }, app: { vault: { adapter: fs }, workspace: { getActiveViewOfType: () => view } } };
    const library = new VoiceLibrary(plugin);
    await library.start(editor); fs.failNext(); await library.stop(editor);
    assert.ok(stopped); assert.equal(fs.files.size, 0);
    await library.stop(editor); assert.equal((await library.database().list()).length, 1); assert.equal(inserted, '');
    insertionFails = false; await Promise.all([library.stop(editor), library.stop(editor)]);
    assert.equal((await library.database().list()).length, 1, 'retry must not store the same recording twice');
    assert.equal(voiceBlocks(inserted).length, 1);
    assert.ok(await library.asset(voiceBlocks(inserted)[0].reference));
    library.dispose();
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor); else delete globalThis.navigator;
    globalThis.MediaRecorder = previousRecorder;
  }
});
