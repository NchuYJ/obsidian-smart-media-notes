const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const { createHarness } = require('./helpers.cjs');
const h = createHarness();
const { annotationRegion, annotationRanges, withoutAnnotations } = h.load('src/documents/annotations.ts');
const { annotationMetadata, annotationMetadataLine, createAnnotationMetadata, annotationSource, annotationPresentation } = h.load('src/documents/annotationMetadata.ts');
const { AnnotationGroups } = h.load('src/documents/annotationGroups.ts');
const { highlightPassage } = h.load('src/documents/annotationPassage.ts');
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const region = (body, metadata) => annotationRegion(body, metadata ? annotationMetadataLine(metadata) : '');

test('Annotation metadata remains hidden, round-trips Unicode and cannot terminate its native comment', () => {
  const data = { id: 'note-1', title: '<img> %% line\nnext', tags: ['词汇', 'grammar/case'], collapsed: true, anchor: { quote: 'Beispiel 中文 😀', line: 0 } };
  const text = 'Original.\n\n' + region('A note.\n\n```voice-bar\nVoice/old.webm\n```', data);
  assert.equal((annotationMetadataLine(data).match(/%%/g) || []).length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(annotationMetadata(text, annotationRanges(text)[0]))), data);
  assert.doesNotMatch(withoutAnnotations(text), /note-1|A note|voice-bar/);
  const malformed = region('Kept note.').replace('\n\n', '\n%%smn-note:meta {bad}%%\n\n');
  assert.equal(annotationMetadata(malformed, annotationRanges(malformed)[0]), undefined);
  assert.equal(annotationRanges(malformed).length, 1);
});

test('Passage anchors follow moved and formatted text and refuse a changed or ambiguous quotation', () => {
  const source = 'First **term** meaning. ^one\n\nSecond **term** meaning. ^two';
  const data = createAnnotationMetadata(source, '**term**', 2, { line: 2, ch: 7 });
  const note = region('My definition.', data), text = 'New introductory material.\n\n' + source + '\n\n' + note;
  assert.deepEqual(annotationSource(text, annotationRanges(text)[0], data), { start: 4, end: 4 });
  const changed = text.replace('Second **term** meaning.', 'Second replacement meaning.');
  // A different occurrence with the same word must not override a still-existing source block.
  assert.equal(annotationSource(changed, annotationRanges(changed)[0], data), undefined);
  const single = 'The actual word disappeared.\n\n' + region('Note.', { id: 'x', anchor: { quote: 'never present', line: 0 } });
  assert.equal(annotationSource(single, annotationRanges(single)[0], annotationMetadata(single, annotationRanges(single)[0])), undefined);
  const unicode = '😀 中文解释。\n\n' + region('笔记。', { id: 'zh', anchor: { quote: '中文解释。', line: 0 } });
  assert.deepEqual(annotationSource(unicode, annotationRanges(unicode)[0], annotationMetadata(unicode, annotationRanges(unicode)[0])), { start: 0, end: 0 });
  const ambiguous = 'same word\n\n' + region('Note.', { id: 'a', anchor: { quote: 'word', line: 1 } }) + '\n\nsame word';
  const metadata = annotationMetadata(ambiguous, annotationRanges(ambiguous)[0]); metadata.anchor.line = (ambiguous.split('\n').length - 1) / 2;
  assert.equal(annotationSource(ambiguous, annotationRanges(ambiguous)[0], metadata), undefined);
});

test('Standalone regions never infer a source; linked cursor regions capture the current paragraph', () => {
  const source = 'First paragraph.\n\nCursor paragraph. ^block';
  const standalone = createAnnotationMetadata(source), text = source + '\n\n' + region('Thought.', standalone);
  assert.equal(standalone.anchor, undefined);
  assert.equal(annotationSource(text, annotationRanges(text)[0], standalone), undefined);
  assert.equal(annotationSource(text, annotationRanges(text)[0]), undefined);
  const linked = createAnnotationMetadata(source, '', 2);
  assert.equal(linked.anchor.quote, 'Cursor paragraph.'); assert.equal(linked.anchor.block, 'block');
});

test('Native headings and tags supply a single editable header and override legacy metadata', () => {
  const text = region('### 我的理解 #词汇\n\n#精读 #词汇\n\nNative **text**.\n\n```voice-bar\nold.webm\n```', { id: 'one', title: 'Old title', tags: ['old'] });
  const range = annotationRanges(text)[0], header = annotationPresentation(text, range);
  assert.equal(header.title, '我的理解'); assert.deepEqual(header.tags, ['词汇', '精读']); assert.deepEqual(header.headerLines, [3, 5]);
  assert.equal(annotationPresentation(text.replace(/\n/g, '\r\n'), range).title, header.title);
  assert.equal(annotationPresentation(text.replace('### 我的理解 #词汇', '### Changed #grammar'), range).title, 'Changed');
  const tagsOnly = region('#vocabulary #词汇\n\nThoughts.');
  assert.deepEqual(annotationPresentation(tagsOnly, annotationRanges(tagsOnly)[0]), { title: '', tags: ['vocabulary', '词汇'], headerLines: [2] });
  const body = region('Ordinary body.\n\n### A body heading');
  assert.equal(annotationPresentation(body, annotationRanges(body)[0]).title, '');
});

function fixture() {
  const { document, window } = parseHTML('<html><body><div class="markdown-reading-view"><div class="markdown-preview-sizer"></div></div></body></html>');
  const jumps = [], scope = document.querySelector('.markdown-preview-sizer'), info = new Map(), entries = [], plugin = { settings: {}, app: { workspace: { openLinkText: async (...args) => { jumps.push(args); } } } };
  const first = { id: 'one', title: 'First idea', tags: ['词汇'], anchor: { quote: 'useful term', line: 0 } };
  const second = { id: 'two', title: 'Second idea', collapsed: true, anchor: { quote: 'Second source', line: 0 } };
  let text = 'A useful term here.\n\n' + region('First paragraph.\n\n```voice-bar\nLegacy.webm\n```\n\nLast paragraph.', first)
    + '\n\nSecond source.\n\n' + region('Another note.', second) + '\n\nOutside after.';
  const ranges = annotationRanges(text), lines = text.split('\n'), groups = new AnnotationGroups(plugin);
  const add = (start, end, html) => {
    const el = document.createElement('div'); el.innerHTML = html; scope.append(el); info.set(el, { lineStart: start, lineEnd: end });
    const ctx = { docId: 'one-pane', sourcePath: 'Note.md', getSectionInfo: node => { const bounds = info.get(node); return bounds ? { ...bounds, text } : null; } };
    const remove = groups.add(el, ctx); entries.push({ el, ctx, remove }); return el;
  };
  const source = add(0, 0, '<p>A useful <strong>term</strong> here.</p>');
  const a = add(ranges[0].start + 3, ranges[0].start + 3, '<p>First paragraph.</p>');
  const audio = add(ranges[0].start + 5, ranges[0].start + 7, '<div class="community-widget"><audio></audio><button>×</button></div>');
  const b = add(ranges[0].end - 2, ranges[0].end - 2, '<p>Last paragraph.</p>');
  const otherSourceLine = lines.indexOf('Second source.'), otherSource = add(otherSourceLine, otherSourceLine, '<p>Second source.</p>');
  const c = add(ranges[1].start + 3, ranges[1].end - 2, '<p>Another note.</p>');
  const outside = add(lines.length - 1, lines.length - 1, '<p>Outside after.</p>');
  return { document, window, scope, source, a, audio, b, otherSource, c, outside, groups, entries, jumps, plugin, text: () => text, change: value => { text = value; }, info };
}

test('Each region has one title controlling every native block, preserving widgets and independent folding', async () => {
  const f = fixture(), widget = f.audio.firstElementChild, audio = f.audio.querySelector('audio'); let clicks = 0;
  widget.addEventListener('click', () => clicks++);
  try {
    await tick();
    assert.equal(f.scope.querySelectorAll('.smn-annotation-header').length, 2);
    assert.equal(f.a.querySelector('.smn-annotation-title').textContent, 'First idea');
    assert.equal(f.a.querySelector('.smn-annotation-tag').textContent, '#词汇');
    assert.equal(f.b.querySelector('.smn-annotation-header'), null);
    assert.ok(f.a.classList.contains('smn-note-first')); assert.ok(f.b.classList.contains('smn-note-last'));
    assert.equal(f.c.querySelector('.smn-annotation-toggle').getAttribute('aria-expanded'), 'false');
    f.a.querySelector('.smn-annotation-toggle').click();
    for (const el of [f.a, f.audio, f.b]) assert.ok(el.classList.contains('smn-note-collapsed'));
    assert.equal(f.outside.classList.contains('smn-note-collapsed'), false);
    f.c.querySelector('.smn-annotation-toggle').click(); assert.equal(f.a.querySelector('.smn-annotation-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(f.audio.querySelector('audio'), audio); widget.click(); assert.equal(clicks, 1);
    assert.deepEqual([...f.scope.children], [f.source, f.a, f.audio, f.b, f.otherSource, f.c, f.outside], 'renderer-owned section parents/order remain intact');
    const extra = f.entries[0]; extra.remove(); f.groups.add(extra.el, extra.ctx); await tick();
    assert.equal(f.scope.querySelectorAll('.smn-annotation-header').length, 2); assert.equal(f.a.querySelector('.smn-annotation-toggle').getAttribute('aria-expanded'), 'false');
  } finally { f.groups.dispose(); }
  assert.equal(f.scope.querySelector('.smn-annotation-header'), null);
  assert.equal(f.scope.querySelector('.smn-note-region'), null);
  assert.equal(f.audio.firstElementChild, widget); assert.equal(f.audio.querySelector('audio'), audio);
  assert.equal(f.source.textContent, 'A useful term here.');
});

test('Linked annotations return to the highlighted source without adding numbered source buttons', async () => {
  const f = fixture();
  try {
    await tick(); let sourceJumps = 0;
    assert.equal([...f.source.querySelectorAll('mark')].map(el => el.textContent).join(''), 'useful term');
    assert.equal(f.scope.querySelectorAll('.smn-annotation-reference').length, 0);
    assert.equal(f.source.querySelector('button'), null);
    assert.equal(f.a.querySelector('.smn-annotation-toggle').tagName, 'SPAN');
    f.source.querySelector('mark').scrollIntoView = () => sourceJumps++;
    f.a.querySelector('.smn-annotation-source').click(); assert.equal(sourceJumps, 1);
    f.change(f.text().replace('A useful term here.', 'Replacement content.'));
    const entry = f.entries.at(-1); entry.remove(); f.groups.add(entry.el, entry.ctx); await tick();
    assert.equal(f.a.querySelector('.smn-annotation-source').disabled, true);
    assert.equal(f.source.querySelector('.smn-annotation-reference'), null);
  } finally { f.groups.dispose(); }
});

test('Passage highlighting selects repeated words using context without replacing native links', () => {
  const { document } = parseHTML('<html><body><p>One <a href="#">term</a>, second <b>term</b> here.</p></body></html>');
  const p = document.querySelector('p'), link = p.querySelector('a'); let clicks = 0; link.addEventListener('click', () => clicks++);
  const highlight = highlightPassage(p, 'term', 'second', 'here.');
  assert.equal(p.querySelector('b mark').textContent, 'term'); assert.equal(p.querySelector('a mark'), null);
  link.click(); assert.equal(clicks, 1); highlight.dispose(); assert.equal(p.querySelector('a'), link); assert.equal(p.textContent, 'One term, second term here.');
});

test('Long-note navigation works when the original passage or annotation sections are not mounted', async () => {
  const f = fixture();
  try {
    await tick();
    f.entries[0].remove(); f.source.remove(); await tick();
    const source = f.a.querySelector('.smn-annotation-source'); assert.equal(source.disabled, false);
    source.click(); assert.deepEqual(f.jumps.at(-1), ['Note.md', '', false, { eState: { line: 0 } }]);
    // Remount the original and unmount every block of its note, as Reading view can do.
    f.scope.prepend(f.source); f.groups.add(f.source, f.entries[0].ctx);
    for (const index of [1, 2, 3]) { f.entries[index].remove(); f.entries[index].el.remove(); }
    await tick(); assert.equal(f.source.querySelectorAll('.smn-annotation-reference').length, 0);
    assert.ok(f.source.querySelector('mark'), 'unmounted notes still respect the source highlight preference');
  } finally { f.groups.dispose(); }
});

test('Legacy regions group without metadata, literal fenced markers and unfinished regions remain ordinary Markdown', async () => {
  const { document } = parseHTML('<html><body><div class="markdown-reading-view"><div id="root"></div></div></body></html>');
  const root = document.querySelector('#root'), el = document.createElement('div'); el.innerHTML = '<p>My legacy note.</p>'; root.append(el);
  const text = 'Original.\n\n' + region('My legacy note.');
  const groups = new AnnotationGroups({ settings: {} });
  groups.add(el, { sourcePath: 'Old.md', getSectionInfo: () => ({ text, lineStart: 4, lineEnd: 4 }) });
  await tick(); assert.equal(root.querySelectorAll('.smn-annotation-header').length, 1); groups.dispose();
  for (const text of ['```markdown\n' + region('Example') + '\n```', '%%smn-note:start%%\n\nUnfinished.']) {
    const next = new AnnotationGroups({ settings: {} }); next.add(el, { sourcePath: 'Old.md', getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 2 }) });
    await tick(); assert.equal(root.querySelector('.smn-annotation-header'), null); next.dispose();
  }
});

test('EPUB export uses annotation titles/tags and excludes the metadata and anchor payload', () => {
  const { exportMarkdown } = h.load('src/documents/export.ts');
  const text = 'Original.\n\n' + region('Editable contents.', { id: 'one', title: 'A title', tags: ['word'], anchor: { quote: 'Original.' } });
  const exported = exportMarkdown(text, true);
  assert.match(exported, /\*\*A title\*\* · #word/); assert.match(exported, /Editable contents/); assert.doesNotMatch(exported, /smn-note|"quote"|"id"/);
  assert.doesNotMatch(exportMarkdown(text, false), /A title|Editable contents|smn-note/);
  const native = region('### A title #word\n\nEditable contents.', { id: 'one', title: 'A title', tags: ['word'] });
  const exportedNative = exportMarkdown(native, true);
  assert.equal(exportedNative.match(/A title/g).length, 1); assert.equal(exportedNative.match(/#word/g).length, 1);
  assert.doesNotMatch(exportedNative, /smn-note|Reading note/);
  assert.equal(exportMarkdown(region('Only contents.', { id: 'plain' }), true).trim(), 'Only contents.');
});

function settingsMock(document) {
  const settings = [];
  h.obsidian.Setting = class {
    constructor(host) { this.host = host; settings.push(this); }
    setName(name) { this.name = name; return this; } setDesc(desc) { this.desc = desc; return this; } setHeading() { return this; }
    addText(fn) { const owner = this, inputEl = document.createElement('input'); inputEl.setCustomValidity = message => { owner.validation = message; }; const input = { inputEl, setPlaceholder() { return this; }, setValue(value) { owner.value = value; return this; }, onChange(fn) { owner.change = fn; return this; } }; fn(input); return this; }
    addToggle(fn) { return this.addText(fn); }
    addDropdown(fn) { const owner = this; const input = { addOptions(options) { owner.options = options; return this; }, setValue(value) { owner.value = value; return this; }, onChange(fn) { owner.change = fn; return this; } }; fn(input); return this; }
    addButton(fn) { const owner = this; const button = { setButtonText(value) { owner.label = value; return this; }, setCta() { return this; }, setDisabled() { return this; }, onClick(fn) { owner.click = fn; return this; } }; fn(button); return this; }
  };
  return settings;
}

test('Highlight preference updates mounted notes while keeping passage navigation available', async () => {
  const f = fixture();
  try {
    await tick(); assert.ok(f.source.querySelector('mark'));
    f.plugin.settings.annotationHighlightSource = false; f.groups.refresh(); await tick();
    assert.equal(f.source.querySelector('mark'), null);
    assert.equal(f.source.querySelector('.smn-annotation-reference'), null);
    let jumps = 0; f.source.scrollIntoView = () => jumps++;
    f.a.querySelector('.smn-annotation-source').click(); assert.equal(jumps, 1);
    f.plugin.settings.annotationHighlightSource = true; f.groups.refresh(); await tick(); assert.ok(f.source.querySelector('mark'));
    f.plugin.settings.bookShowAnnotations = false; f.groups.refresh(); await tick(); assert.equal(f.source.querySelector('mark'), null);
  } finally { f.groups.dispose(); }
});

test('A collapsed unlabelled annotation shows only its expand control, without properties or a fallback title', async () => {
  const f = fixture();
  try {
    f.change(f.text().replace('"title":"First idea","tags":["词汇"],', ''));
    await tick(); const toggle = f.a.querySelector('.smn-annotation-toggle'); toggle.click();
    assert.equal(toggle.textContent, '▸'); assert.equal(toggle.getAttribute('aria-label'), 'Toggle annotation');
    assert.equal(f.a.querySelector('.smn-annotation-title'), null); assert.equal(f.a.querySelector('.smn-annotation-tag'), null);
    assert.equal(f.a.querySelector('.smn-annotation-properties'), null);
    assert.equal(f.a.querySelector('.smn-annotation-source').hidden, true);
    toggle.click(); assert.equal(f.a.querySelector('.smn-annotation-source').hidden, false);
  } finally { f.groups.dispose(); }
});

test('A native heading is promoted once and restored without changing renderer ownership', async () => {
  const { document } = parseHTML('<html><body><div class="markdown-reading-view"><div id="scope"></div></div></body></html>');
  const scope = document.querySelector('#scope'), text = region('### My idea #word\n\nBody.', { id: 'native' });
  const groups = new AnnotationGroups({ settings: {} });
  const heading = document.createElement('h3'); heading.textContent = 'My idea #word'; scope.append(heading);
  const body = document.createElement('div'); body.textContent = 'Body.'; scope.append(body);
  for (const [el, line] of [[heading, 3], [body, 5]]) groups.add(el, { sourcePath: 'Note.md', getSectionInfo: node => node === el ? { text, lineStart: line, lineEnd: line } : null });
  try {
    await tick(); assert.equal(heading.querySelector('.smn-annotation-title').textContent, 'My idea');
    assert.ok(heading.querySelector('.smn-annotation-first-content').classList.contains('smn-annotation-declaration'));
    assert.equal(heading.querySelector('.smn-annotation-source'), null);
    assert.equal(scope.querySelectorAll('.smn-annotation-header').length, 1);
    heading.querySelector('[role="button"]').click(); assert.ok(body.classList.contains('smn-note-collapsed'));
  } finally { groups.dispose(); }
  assert.equal(heading.textContent, 'My idea #word'); assert.deepEqual([...scope.children], [heading, body]);
});

test('Book settings describe direct EPUB import without external converter configuration', () => {
  const { document } = parseHTML('<html><body><main></main></body></html>'), settings = settingsMock(document);
  const { displayBookSettings } = h.load('src/documents/integration.ts');
  const host = document.querySelector('main'); host.createEl = function(tag, options = {}) { const node = document.createElement(tag); node.textContent = options.text || ''; this.append(node); node.createEl = this.createEl; return node; };
  displayBookSettings(host, { settings: {}, app: { loadLocalStorage() {} } });
  assert.equal(settings.some(setting => /calibre|MOBI converter/i.test(setting.name + setting.desc)), false);
  assert.match(settings.find(setting => setting.name === 'EPUB import').desc, /desktop/);
});

test('Native title and tag declarations remain unique with coarse renderer section positions', async () => {
  const { document } = parseHTML('<html><body><div class="markdown-reading-view"><div id="scope"><section><h3><strong>My idea</strong> #word</h3><p>#reading</p><p>Body.</p></section></div></div></body></html>');
  const text = region('### **My idea** #word\n\n#reading\n\nBody.', { id: 'coarse' });
  const section = document.querySelector('section'), title = section.querySelector('h3'), tags = section.querySelector('p');
  const groups = new AnnotationGroups({ settings: {} });
  groups.add(section, { sourcePath: 'Note.md', getSectionInfo: () => ({ text, lineStart: 3, lineEnd: 7 }) });
  try {
    await tick();
    assert.equal(section.querySelectorAll('.smn-annotation-header').length, 1);
    assert.equal(title.querySelector('.smn-annotation-title').textContent, 'My idea');
    assert.ok(title.querySelector('.smn-annotation-first-content').classList.contains('smn-annotation-declaration'));
    assert.ok(tags.classList.contains('smn-annotation-declaration'));
    title.querySelector('[role="button"]').click(); assert.ok(section.lastElementChild.classList.contains('smn-note-collapsed'));
  } finally { groups.dispose(); }
  assert.equal(title.textContent, 'My idea #word'); assert.equal(tags.textContent, '#reading');
});

test('Markdown settings expose a default-on source highlight preference independently of visibility', async () => {
  const { document } = parseHTML('<html><body><main></main></body></html>'), settings = settingsMock(document);
  const host = document.querySelector('main'); host.createEl = (tag, options) => { const node = document.createElement(tag); node.textContent = options.text; host.append(node); return node; };
  let saved = 0;
  const plugin = { settings: { bookShowAnnotations: true }, app: { workspace: { getLeavesOfType: () => [] } }, saveSettings: async () => { saved++; } };
  h.load('src/notes/attachments.ts').displayNoteSettings(host, plugin);
  const setting = settings.find(setting => setting.name === 'Highlight annotated passages');
  assert.equal(setting.value, true); await setting.change(false);
  assert.equal(plugin.settings.annotationHighlightSource, false); assert.equal(plugin.settings.bookShowAnnotations, true); assert.equal(saved, 1);
});

test('Timestamp-style #Title and optional tag lines produce one annotation heading', () => {
  const { noteSubhead } = h.load('src/notes/heading.ts');
  for (const line of ['#Key idea', '# Key idea', '###Key idea']) assert.equal(noteSubhead(line), 'Key idea');
  assert.equal(noteSubhead('Ordinary body.'), undefined);
  const text = region('#我的理解\n\n#词汇 #精读\n\nBody.');
  assert.deepEqual(annotationPresentation(text, annotationRanges(text)[0]), { title: '我的理解', tags: ['词汇', '精读'], headerLines: [2, 4] });
  const tagsOnly = region('tags: #词汇\n\nBody.');
  assert.deepEqual(annotationPresentation(tagsOnly, annotationRanges(tagsOnly)[0]), { title: '', tags: ['词汇'], headerLines: [2] });
  const exported = h.load('src/documents/export.ts').exportMarkdown(text, true);
  assert.equal((exported.match(/我的理解/g) || []).length, 1); assert.doesNotMatch(exported, /smn-note/);
});

test('Live Preview hides automatic metadata without rewriting the source and Source mode reveals it', () => {
  const { EditorState } = require('@codemirror/state');
  const { EditorView } = require('@codemirror/view');
  const { annotationEditor } = h.load('src/documents/annotationEditor.ts');
  const field = h.obsidian.editorLivePreviewField, mode = h.obsidian.setLivePreview;
  const metadata = { id: 'linked', anchor: { quote: 'Original 中文.', before: 'context' } };
  const text = 'Original 中文.\n\n' + region('#My idea\n\nBody.', metadata);
  let state = EditorState.create({ doc: text, extensions: [field.init(() => true), annotationEditor] });
  const decorations = () => state.facet(EditorView.decorations)[0];
  assert.equal(decorations().size, 1);
  const range = decorations().iter(); assert.equal(state.doc.sliceString(range.from, range.to), annotationMetadataLine(metadata));
  const { document } = parseHTML('<html><body></body></html>');
  const hint = range.value.spec.widget.toDOM({ dom: { ownerDocument: document } });
  assert.equal(hint.textContent, '↗ Original linked'); assert.doesNotMatch(hint.textContent, /quote|context|linked.*id/);
  const atoms = state.facet(EditorView.atomicRanges)[0]({ state }); assert.equal(atoms.size, 1);
  const before = state.doc.toString(); state = state.update({ effects: mode.of(false) }).state;
  assert.equal(decorations().size, 0); assert.equal(state.doc.toString(), before);
  state = state.update({ effects: mode.of(true) }).state;
  assert.equal(decorations().size, 1);
  const position = state.doc.toString().indexOf('Body.');
  state = state.update({ changes: { from: position, to: position + 5, insert: 'Edited native **Markdown**.' } }).state;
  assert.equal(decorations().size, 1); assert.ok(state.doc.toString().includes('Edited native **Markdown**.'));
  assert.equal(annotationMetadata(state.doc.toString(), annotationRanges(state.doc.toString())[0]).anchor.quote, metadata.anchor.quote);
});

test('Metadata hiding ignores examples, incomplete regions and malformed JSON', () => {
  const { EditorState } = require('@codemirror/state');
  const { annotationEditorDecorations } = h.load('src/documents/annotationEditor.ts');
  const field = h.obsidian.editorLivePreviewField;
  const sample = region('Body.', { id: 'sample' });
  for (const doc of ['```markdown\n' + sample + '\n```', '%%smn-note:start%%\n' + annotationMetadataLine({ id: 'open' }), region('Body.', '%%smn-note:meta {bad}%%')]) {
    const state = EditorState.create({ doc, extensions: [field.init(() => true)] });
    assert.equal(annotationEditorDecorations(state).size, 0);
  }
});

test('The annotation header folds by keyboard and never renders a nested title button', async () => {
  const f = fixture();
  try {
    await tick(); const heading = f.a.querySelector('.smn-annotation-toggle');
    assert.equal(heading.tagName, 'SPAN'); assert.equal(heading.getAttribute('role'), 'button');
    assert.equal(heading.querySelector('button'), null);
    const key = new f.window.Event('keydown', { bubbles: true, cancelable: true }); Object.defineProperty(key, 'key', { value: 'Enter' });
    heading.dispatchEvent(key); assert.equal(heading.getAttribute('aria-expanded'), 'false');
    assert.equal(f.scope.querySelector('.smn-annotation-reference'), null);
  } finally { f.groups.dispose(); }
});

test('Compact timestamp-style title and body can share a native paragraph without duplicating the title', async () => {
  const { document } = parseHTML('<html><body><div class="markdown-reading-view"><p id="note">#Key <strong>idea</strong>\n#reading\nNative body.</p></div></body></html>');
  const text = region('#Key **idea**\n#reading\nNative body.'), el = document.querySelector('#note');
  const before = el.textContent, strong = el.querySelector('strong'), groups = new AnnotationGroups({ settings: {} });
  groups.add(el, { sourcePath: 'Note.md', getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 4 }) });
  try {
    await tick();
    assert.equal(el.querySelector('.smn-annotation-title').textContent, 'Key idea');
    assert.equal(el.querySelector('.smn-annotation-tag').textContent, '#reading');
    assert.equal([...el.querySelectorAll('mark.smn-annotation-declaration')].map(mark => mark.textContent).join(''), '#Key idea#reading');
    assert.ok(el.querySelector('.smn-annotation-first-content').textContent.includes('Native body.'));
    assert.equal(el.querySelector('strong'), strong);
  } finally { groups.dispose(); }
  assert.equal(el.textContent, before); assert.equal(el.querySelector('strong'), strong);
});

test('Hidden inline declarations leave no leading breaks while intentional body breaks and native nodes survive', async () => {
  const { document } = parseHTML('<html><body><div class="markdown-reading-view"><p id="note">#Idea<br>\n#reading<br>\nFirst sentence.<br>Second sentence. <a href="#">Reference</a></p></div></body></html>');
  const text = region('#Idea\n#reading\nFirst sentence.\nSecond sentence. Reference'), el = document.querySelector('#note');
  const original = el.textContent, breaks = [...el.querySelectorAll('br')], link = el.querySelector('a');
  const groups = new AnnotationGroups({ settings: {} });
  groups.add(el, { sourcePath: 'Note.md', getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 5 }) });
  try {
    await tick();
    assert.equal(breaks[0].classList.contains('smn-annotation-declaration'), true);
    assert.equal(breaks[1].classList.contains('smn-annotation-declaration'), true);
    assert.equal(breaks[2].classList.contains('smn-annotation-declaration'), false);
    assert.equal(el.querySelector('a'), link);
    assert.equal(el.querySelector('.smn-annotation-first-content').textContent, '#Idea#readingFirst sentence.Second sentence. Reference');
    groups.refresh(); await tick();
    assert.equal(el.querySelectorAll('br.smn-annotation-declaration').length, 2);
  } finally { groups.dispose(); }
  assert.equal(el.textContent, original); assert.equal(el.querySelector('a'), link);
  assert.deepEqual([...el.querySelectorAll('br')], breaks);
});

test('Appearance updates stay local, retain folds and widgets, and restore renderer-owned inline styles on cleanup', async () => {
  const f = fixture(), source = f.text(), audio = f.audio.querySelector('audio');
  f.a.style.setProperty('--smn-note-font-size', '21px');
  try {
    await tick();
    f.a.querySelector('.smn-annotation-toggle').click();
    Object.assign(f.plugin.settings, { annotationFontSize: 18, annotationLineHeight: 1.2, annotationParagraphSpacing: 0, annotationBackground: '#f4f0e6' });
    f.groups.refresh(); await tick();
    for (const node of [f.a, f.audio, f.b, f.c]) {
      assert.equal(node.style.getPropertyValue('--smn-note-font-size'), '18px');
      assert.equal(node.style.getPropertyValue('--smn-note-line-height'), '1.2');
      assert.equal(node.style.getPropertyValue('--smn-note-paragraph-spacing'), '0em');
      assert.equal(node.style.getPropertyValue('--smn-note-background'), '#f4f0e6');
    }
    assert.equal(f.a.querySelector('.smn-annotation-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(f.outside.style.getPropertyValue('--smn-note-font-size'), '');
    assert.equal(f.source.style.getPropertyValue('--smn-note-font-size'), '');
    assert.equal(f.audio.querySelector('audio'), audio); assert.equal(f.text(), source);
    f.plugin.settings.annotationFontSize = 0; f.plugin.settings.annotationBackground = '';
    f.groups.refresh(); await tick();
    assert.equal(f.a.style.getPropertyValue('--smn-note-font-size'), '');
    assert.equal(f.a.style.getPropertyValue('--smn-note-background'), '');
  } finally { f.groups.dispose(); }
  assert.equal(f.a.style.getPropertyValue('--smn-note-font-size'), '21px');
  assert.equal(f.a.style.getPropertyValue('--smn-note-line-height'), '');
});

test('Metadata-only renderer sections are hidden without hiding native image or voice widgets', async () => {
  const f = fixture(), range = annotationRanges(f.text())[0];
  try {
    const marker = f.document.createElement('div'), metadata = f.document.createElement('div');
    marker.innerHTML = '<p><br></p>'; metadata.innerHTML = '<p><br></p>';
    f.scope.insertBefore(marker, f.a); f.scope.insertBefore(metadata, f.a);
    f.info.set(marker, { lineStart: range.start, lineEnd: range.start });
    f.info.set(metadata, { lineStart: range.start + 1, lineEnd: range.start + 1 });
    f.groups.add(marker, f.entries[0].ctx); f.groups.add(metadata, f.entries[0].ctx);
    await tick();
    assert.ok(marker.classList.contains('smn-note-first'));
    assert.ok(metadata.classList.contains('smn-annotation-empty'));
    assert.ok(marker.querySelector('.smn-annotation-first-content').classList.contains('smn-annotation-declaration'));
    assert.equal(f.audio.classList.contains('smn-annotation-empty'), false);
    assert.ok(f.audio.querySelector('audio'));
  } finally { f.groups.dispose(); }
});

test('Markdown appearance controls persist valid values, reject malformed input, and restore across reloads', async () => {
  const { document } = parseHTML('<html><body><main></main></body></html>'), settings = settingsMock(document), host = document.querySelector('main');
  host.createEl = (tag, options) => { const node = document.createElement(tag); node.textContent = options.text; host.append(node); return node; };
  let saved = 0;
  const plugin = { settings: {}, app: { workspace: { getLeavesOfType: () => [] } }, saveSettings: async () => { saved++; } };
  const { displayNoteSettings } = h.load('src/notes/attachments.ts');
  const { restorePluginSettings } = h.load('src/storage/pluginSettings.ts');
  displayNoteSettings(host, plugin);
  const find = name => settings.find(setting => setting.name === name);
  assert.equal(find('Annotation font size').value, '0');
  assert.equal(find('Annotation line height').value, '1.5');
  assert.equal(find('Annotation paragraph spacing').value, '0.35');
  await find('Annotation font size').change('18');
  await find('Annotation line height').change('1.2');
  await find('Annotation paragraph spacing').change('0');
  await find('Annotation background color').change('#abc');
  assert.equal(saved, 4);
  await find('Annotation font size').change('3');
  await find('Annotation line height').change('NaN');
  await find('Annotation paragraph spacing').change('-1');
  await find('Annotation background color').change('url(https://example.test/image)');
  assert.equal(saved, 4);
  const restored = restorePluginSettings(JSON.parse(JSON.stringify(plugin.settings)));
  assert.equal(restored.annotationFontSize, 18); assert.equal(restored.annotationLineHeight, 1.2);
  assert.equal(restored.annotationParagraphSpacing, 0); assert.equal(restored.annotationBackground, '#abc');
  const invalid = restorePluginSettings({ annotationFontSize: Infinity, annotationLineHeight: 0, annotationParagraphSpacing: '3', annotationBackground: 'red;display:none' });
  assert.equal(invalid.annotationFontSize, 0); assert.equal(invalid.annotationLineHeight, 1.5);
  assert.equal(invalid.annotationParagraphSpacing, .35); assert.equal(invalid.annotationBackground, '');
  await find('Annotation background color').change(''); assert.equal(plugin.settings.annotationBackground, '');
});

test('Collapsed line preference refreshes mounted groups without resetting folds or native widgets', async () => {
  const f = fixture(), audio = f.audio.querySelector('audio'), source = f.text();
  try {
    await tick();
    assert.equal(f.scope.querySelector('.smn-note-line'), null, 'existing installations keep block style');
    f.a.querySelector('.smn-annotation-toggle').click();
    f.plugin.settings.annotationCollapsedStyle = 'line'; f.groups.refresh(); await tick();
    for (const node of [f.a, f.audio, f.b, f.c]) assert.ok(node.classList.contains('smn-note-line'));
    const toggle = f.a.querySelector('.smn-annotation-toggle');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(f.a.querySelector('.smn-annotation-title').textContent, 'First idea');
    assert.equal(f.a.querySelector('.smn-annotation-tag').textContent, '#词汇');
    toggle.click();
    for (const node of [f.a, f.audio, f.b]) assert.equal(node.classList.contains('smn-note-line'), false, 'expanded notes keep their normal layout');
    assert.ok(f.c.classList.contains('smn-note-line'), 'other notes retain their fold');
    f.plugin.settings.annotationCollapsedStyle = 'block'; f.groups.refresh(); await tick();
    assert.equal(f.scope.querySelector('.smn-note-line'), null);
    assert.equal(f.c.querySelector('.smn-annotation-toggle').getAttribute('aria-expanded'), 'false');
    f.plugin.settings.annotationCollapsedStyle = 'line'; f.groups.refresh(); await tick();
    assert.equal(f.audio.querySelector('audio'), audio); assert.equal(f.text(), source);
    assert.equal(f.outside.classList.contains('smn-note-line'), false);
  } finally { f.groups.dispose(); }
  assert.equal(f.scope.querySelector('.smn-note-line'), null); assert.equal(f.audio.querySelector('audio'), audio);
});

test('An unlabelled line remains keyboard expandable with no invented title or numbered source button', async () => {
  const f = fixture();
  try {
    f.plugin.settings.annotationCollapsedStyle = 'line';
    f.change(f.text().replace('"title":"First idea","tags":["词汇"],', ''));
    await tick(); const toggle = f.a.querySelector('.smn-annotation-toggle'); toggle.click();
    assert.ok(f.a.classList.contains('smn-note-line')); assert.equal(toggle.textContent, '▸');
    assert.equal(f.a.querySelector('.smn-annotation-source').hidden, true);
    const key = new f.window.Event('keydown', { bubbles: true, cancelable: true }); Object.defineProperty(key, 'key', { value: ' ' });
    toggle.dispatchEvent(key); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(f.a.classList.contains('smn-note-line'), false); assert.equal(f.a.querySelector('.smn-annotation-source').hidden, false);
    assert.equal(f.scope.querySelector('.smn-annotation-reference'), null);
  } finally { f.groups.dispose(); }
});

test('Markdown settings persist the collapsed style and safely default missing or unknown values to block', async () => {
  const { document } = parseHTML('<html><body><main></main></body></html>'), settings = settingsMock(document);
  const host = document.querySelector('main'); host.createEl = (tag, options) => { const node = document.createElement(tag); node.textContent = options.text; host.append(node); return node; };
  let saved = 0;
  const plugin = { settings: {}, app: { workspace: { getLeavesOfType: () => [] } }, saveSettings: async () => { saved++; } };
  const { displayNoteSettings } = h.load('src/notes/attachments.ts');
  displayNoteSettings(host, plugin);
  let setting = settings.find(setting => setting.name === 'Collapsed annotation style');
  assert.equal(setting.value, 'block'); assert.deepEqual(setting.options, { block: 'Block', line: 'Horizontal line' });
  await setting.change('line'); assert.equal(plugin.settings.annotationCollapsedStyle, 'line'); assert.equal(saved, 1);
  settings.length = 0; displayNoteSettings(host, plugin);
  setting = settings.find(setting => setting.name === 'Collapsed annotation style'); assert.equal(setting.value, 'line');
  await setting.change('unknown'); assert.equal(plugin.settings.annotationCollapsedStyle, 'block');
  plugin.settings.annotationCollapsedStyle = 'legacy-unknown'; settings.length = 0; displayNoteSettings(host, plugin);
  assert.equal(settings.find(setting => setting.name === 'Collapsed annotation style').value, 'block');
});

test('Ordinary notes relocate a linked passage after inserted lines and paragraph reflow without adding block IDs', () => {
  const source = 'Opening.\n\nFirst term here.\n\nOther term there.';
  const data = createAnnotationMetadata(source, 'term', 2, { line: 2, ch: 6 });
  assert.equal(data.anchor.block, undefined); assert.equal(data.anchor.before, 'First ');
  const edited = 'Added lines.\n\n' + source.replace('First term here.', 'First\n**term** here.') + '\n\n' + region('Definition.', data);
  assert.deepEqual(annotationSource(edited, annotationRanges(edited)[0], data), { start: 5, end: 5 });
  assert.doesNotMatch(edited, /\^smn-/);
});

test('Linked metadata bounds quoted text and surrounding context rather than copying an entire document', () => {
  const paragraph = 'x'.repeat(200) + 'q'.repeat(4500) + 'y'.repeat(200), source = paragraph + '\n\n' + 'Other text.\n\n'.repeat(100);
  const selection = createAnnotationMetadata(source, 'q'.repeat(4500), 0, { line: 0, ch: 200 });
  assert.equal(selection.anchor.quote.length, 4000); assert.equal(selection.anchor.before.length, 100); assert.equal(selection.anchor.after.length, 100);
  assert.equal(createAnnotationMetadata(source, '', 0).anchor.quote.length, 1000);
  const text = source + region('Note.', selection);
  assert.equal(annotationMetadata(text, annotationRanges(text)[0]).anchor.quote.length, 4000);
});
