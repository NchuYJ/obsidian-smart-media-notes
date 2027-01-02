const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseHTML } = require('linkedom');
const { createHarness } = require('./helpers.cjs');
globalThis.crypto ??= require('node:crypto').webcrypto;
const harness = createHarness();
test('Settings restore migrates legacy keys, filters invalid playback times and isolates mutable defaults', () => {
  const { restorePluginSettings } = harness.load('src/storage/pluginSettings.ts');
  const saved = { youtubeDirectPlayback: true, youtubeDlpPath: 'legacy-tool', urlStartTimeMap: { good: 42, negative: -1, infinite: Infinity, text: '3' }, subtitleLibrary: { old: [] } };
  const a = restorePluginSettings(saved), b = restorePluginSettings(null);
  assert.equal(a.directPlayback, true); assert.equal(a.ytdlpPath, 'legacy-tool');
  assert.deepEqual([...a.urlStartTimeMap], [['good', 42]]); assert.deepEqual(a.subtitleLibrary, {});
  a.mediaFolders.push('one'); a.subtitleFileMap.one = 'sub'; a.urlStartTimeMap.set('extra', 1);
  assert.deepEqual(b.mediaFolders, []); assert.deepEqual(b.subtitleFileMap, {}); assert.equal(b.urlStartTimeMap.size, 0);
  const current = restorePluginSettings({ ...saved, directPlayback: false, ytdlpPath: 'current-tool' });
  assert.equal(current.directPlayback, false); assert.equal(current.ytdlpPath, 'current-tool');
  assert.deepEqual(Object.keys(saved.urlStartTimeMap), ['good', 'negative', 'infinite', 'text']);
});
const { noteAttachmentFolder, attachmentDestination, insertNoteAttachments, collectNoteAttachments, registerNoteAttachments } = harness.load('src/notes/attachments.ts');

function fixture(text = 'Original.\n') {
  const files = new Map(), contents = new Map(), trashed = [], events = new Map(), commands = new Map();
  const note = new harness.obsidian.TFile('Other/ordinary.md'), view = new harness.obsidian.MarkdownView();
  files.set(note.path, note); contents.set(note.path, text);
  let value = text, failWrite = false, onBinary;
  const editor = { getValue: () => value, getCursor: () => value.length, offsetToPos: offset => offset,
    replaceRange(added, from, to = from) { value = value.slice(0, from === 0 || typeof from === 'object' ? 0 : from) + added + value.slice(to); },
  };
  view.file = note; view.editor = editor; view.getMode = () => 'source';
  const plugin = { settings: { noteAttachmentsFolder: 'Attachments/Notes' }, registerEvent() {}, addCommand: command => commands.set(command.id, command), app: {
    workspace: { on: (name, handler) => events.set(name, handler), getActiveViewOfType: () => view },
    vault: {
      getAbstractFileByPath: path => files.get(path), cachedRead: async file => contents.get(file.path),
      createFolder: async path => { const folder = new harness.obsidian.TFolder(path); files.set(path, folder); return folder; },
      createBinary: async (path, bytes) => {
        if (failWrite) throw Error('Disk full');
        if (files.has(path)) throw Error('Collision');
        const file = new harness.obsidian.TFile(path); file.stat = { size: bytes.byteLength }; files.set(path, file); contents.set(path, bytes);
        onBinary?.(); return file;
      },
      readBinary: async file => contents.get(file.path),
    },
    fileManager: { trashFile: async file => { trashed.push(file); files.delete(file.path); }, generateMarkdownLink: (file, _source, _subpath, alias) => `[[${file.path}${alias ? '|' + alias : ''}]]` },
    metadataCache: { getFileCache: () => ({}), getFirstLinkpathDest: path => files.get(path) },
  } };
  return { plugin, note, editor, files, contents, events, commands, trashed, value: () => value, setValue: text => { value = text; }, failWrite: () => { failWrite = true; }, onBinary: fn => { onBinary = fn; } };
}

test('Managed attachments have valid vault paths, collision-resistant names and predictable categories', () => {
  assert.equal(noteAttachmentFolder(' Attachments\\Notes/ '), 'Attachments/Notes');
  for (const path of ['../Notes', '/Notes', 'C:/Notes', '.obsidian', 'Attachments//Notes', 'Notes/CON']) assert.throws(() => noteAttachmentFolder(path));
  assert.match(attachmentDestination('Attachments/Notes', '照片.png'), /^Attachments\/Notes\/images\/[a-f\d-]+-照片.png$/);
  assert.match(attachmentDestination('Attachments/Notes', 'sound.mp3'), /\/audio\//);
  assert.match(attachmentDestination('Attachments/Notes', 'paper.pdf'), /\/files\//);
  assert.notEqual(attachmentDestination('A', 'same.png'), attachmentDestination('A', 'same.png'));
});

test('Any ordinary Markdown note accepts files, with native links and rollback if the editor changes', async () => {
  const f = fixture(), image = new File(['image'], '图.png', { type: 'image/png' });
  await insertNoteAttachments(f.plugin, f.editor, f.note, [image]);
  assert.match(f.value(), /^Original\.\n!\[\[Attachments\/Notes\/images\//);
  const failure = fixture(); failure.onBinary(() => failure.setValue('New user text'));
  await assert.rejects(insertNoteAttachments(failure.plugin, failure.editor, failure.note, [image]), /changed/);
  assert.equal(failure.value(), 'New user text'); assert.equal(failure.trashed.length, 1);
  const disk = fixture(); disk.failWrite();
  await assert.rejects(insertNoteAttachments(disk.plugin, disk.editor, disk.note, [image]), /Disk full/);
  assert.equal(disk.value(), 'Original.\n');
});

test('Attachment collection deduplicates copies, preserves aliases and shared originals, and skips databases', async () => {
  const source = '![[Old/figure.png|300]]\n[Picture](Old/figure.png)\n[[Voice/smn-voice.db]]\n', f = fixture(source);
  const image = new harness.obsidian.TFile('Old/figure.png'); image.stat = { size: 5 };
  const db = new harness.obsidian.TFile('Voice/smn-voice.db'); db.stat = { size: 5 };
  f.files.set(image.path, image); f.files.set(db.path, db); f.contents.set(image.path, new Uint8Array([1, 2, 3]).buffer);
  const cached = (original, link) => ({ original, link, position: { start: { offset: source.indexOf(original) }, end: { offset: source.indexOf(original) + original.length } } });
  f.plugin.app.metadataCache.getFileCache = () => ({ embeds: [cached('![[Old/figure.png|300]]', image.path)], links: [cached('[Picture](Old/figure.png)', image.path), cached('[[Voice/smn-voice.db]]', db.path)] });
  assert.equal(await collectNoteAttachments(f.plugin, f.editor, f.note), 1);
  assert.match(f.value(), /!\[\[Attachments\/Notes\/images\/[^\]]+\|300\]\]/);
  assert.match(f.value(), /\|Picture\]\]/); assert.match(f.value(), /\[\[Voice\/smn-voice.db\]\]/);
  assert.ok(f.files.has(image.path)); assert.ok(f.files.has(db.path)); assert.equal(f.trashed.length, 0);
  assert.equal([...f.files.values()].filter(file => file instanceof harness.obsidian.TFile && file.path.startsWith('Attachments/')).length, 1);
});

test('Attachment collection refuses stale source positions and rolls back copies on a changed note', async () => {
  const source = '![[Old/pic.png]]', f = fixture(source), image = new harness.obsidian.TFile('Old/pic.png'); image.stat = { size: 2 };
  f.files.set(image.path, image); f.contents.set(image.path, new Uint8Array([1, 2]).buffer);
  const entry = { original: source, link: image.path, position: { start: { offset: 0 }, end: { offset: source.length } } };
  f.plugin.app.metadataCache.getFileCache = () => ({ embeds: [{ ...entry, original: 'wrong cached text' }] });
  await assert.rejects(collectNoteAttachments(f.plugin, f.editor, f.note), /cache/);
  f.plugin.app.metadataCache.getFileCache = () => ({ embeds: [entry] });
  f.onBinary(() => f.setValue('User edits'));
  await assert.rejects(collectNoteAttachments(f.plugin, f.editor, f.note), /changed/);
  assert.equal(f.value(), 'User edits'); assert.ok(f.files.has(image.path)); assert.equal(f.trashed.length, 1);
});

test('Native attachment events respect opt-out and events claimed by community plugins', () => {
  const f = fixture(); registerNoteAttachments(f.plugin);
  assert.ok(f.commands.has('insert-note-attachments')); assert.ok(f.commands.has('collect-note-attachments'));
  let prevented = false;
  const event = { defaultPrevented: true, clipboardData: { files: [new File(['x'], 'a.png')] }, preventDefault() { prevented = true; } };
  f.events.get('editor-paste')(event, f.editor, { file: f.note }); assert.equal(prevented, false);
  event.defaultPrevented = false; f.plugin.settings.manageNoteAttachments = false;
  f.events.get('editor-paste')(event, f.editor, { file: f.note }); assert.equal(prevented, false);
});

test('Storage combines recording management and folder controls without standalone path captions', async () => {
  const { document, HTMLElement } = parseHTML('<html><body><div id="settings"></div></body></html>');
  HTMLElement.prototype.createEl = function(tag, options = {}) {
    const el = document.createElement(tag); if (options.text) el.textContent = options.text;
    if (options.cls) el.className = options.cls;
    for (const [key, value] of Object.entries(options.attr || {})) el.setAttribute(key, value);
    this.appendChild(el); return el;
  };
  HTMLElement.prototype.createDiv = function(options) { return this.createEl('div', options); };
  HTMLElement.prototype.empty = function() { this.replaceChildren(); };
  HTMLElement.prototype.toggleClass = function(name, on) { this.classList.toggle(name, on); };
  const settings = [];
  harness.obsidian.Setting = class {
    constructor(host) { this.host = host; settings.push(this); }
    setName(name) { this.name = name; return this; } setDesc() { return this; } setHeading() { return this; }
    component(fn) {
      const el = document.createElement('input'); el.setCustomValidity = () => {}; el.reportValidity = () => {};
      const component = new Proxy({ inputEl: el, getValue: () => el.value, setValue(value) { el.value = String(value); return component; } }, { get(target, key) { return key in target ? target[key] : () => component; } });
      this.control = component; fn(component); return this;
    }
    addText(fn) { return this.component(fn); } addToggle(fn) { return this.component(fn); } addTextArea(fn) { return this.component(fn); }
    addButton(fn) { return this.component(fn); } addDropdown(fn) { return this.component(fn); }
  };
  const { TimestampPluginSettingTab, DEFAULT_SETTINGS } = harness.load('src/settings.ts');
  const saved = { ...DEFAULT_SETTINGS, recordingsFolder: 'Old/CustomVoice', bookShowAnnotations: false };
  const plugin = { settings: saved, app: { loadLocalStorage() {} }, stringifyRssSubscriptions: () => '', saveSettings: async () => {} };
  const tab = new TimestampPluginSettingTab({}, plugin); tab.containerEl = document.getElementById('settings'); tab.display();
  const panel = name => settings.find(setting => setting.name === name)?.host.closest('[role="tabpanel"]').id;
  assert.equal(panel('Show note regions in reading mode'), 'smn-settings-notes');
  document.getElementById('smn-settings-tab-storage').click();
  for (const name of ['Voice recording storage folder', 'Shared attachment folder', 'Subtitle storage folder', 'Book folder', 'Book export folder', 'Book annotation subfolder']) assert.equal(panel(name), 'smn-settings-storage');
  assert.equal(panel('Title'), 'smn-settings-media');
  assert.equal(panel('Subtitle note template'), 'smn-settings-subtitles');
  assert.equal(panel('EPUB import'), 'smn-settings-books');
  assert.equal(saved.recordingsFolder, 'Old/CustomVoice'); assert.equal(saved.bookShowAnnotations, false);
  assert.equal(document.getElementById('smn-settings-tab-voice'), null);
  assert.equal(document.getElementById('smn-settings-tab-storage').textContent, 'Storage');
  assert.equal(panel('Voice database'), 'smn-settings-storage');
  assert.equal(panel('Delete recording with its last Markdown reference'), 'smn-settings-storage');
  assert.equal(panel('YouTube direct URL resolver'), undefined);
  assert.doesNotMatch(document.getElementById('smn-settings-storage').textContent, /recordings database|smn-voice.db/);
  const input = settings.findLast(setting => setting.name === 'Voice recording storage folder').control;
  input.setValue('New\\Recordings'); input.inputEl.dispatchEvent(new document.defaultView.Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(saved.recordingsFolder, 'New/Recordings');
  document.getElementById('smn-settings-tab-storage').click();
  assert.equal(settings.findLast(setting => setting.name === 'Voice recording storage folder').control.getValue(), 'New/Recordings');
  plugin.saveSettings = async () => { throw Error('Disk full'); };
  input.setValue('Unwritten'); input.inputEl.dispatchEvent(new document.defaultView.Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(saved.recordingsFolder, 'New/Recordings');
});
