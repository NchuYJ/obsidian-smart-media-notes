const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHarness } = require('./helpers.cjs');

const harness = createHarness();
const { parseSubtitleFile, parseTimestampToSeconds } = harness.load('src/utils.ts');
const { buildSubtitleTranscript, parseTranscriptLink, parseTranscriptTarget, subtitleTextToPlainText } = harness.load('src/subtitles/transcript.ts');
const { buildTranscriptBlock, parseTranscriptBlock, transcriptBlockPlainText, transcriptBlockParagraphs, createTranscriptTimeline } = harness.load('src/subtitles/transcriptBlock.ts');
const { TranscriptPlayback, normalizeTranscriptSource } = harness.load('src/subtitles/playback.ts');
const { replaceTranscriptBlock, validateTranscriptEdit } = harness.load('src/subtitles/editTranscript.ts');
const srt = '\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\n你好，第一句。\r\nSecond line\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n下一句';
  const cues = parseSubtitleFile(srt);

test('SRT import preserves milliseconds, Unicode and multiline text', () => {
  assert.deepEqual(cues, [
    { start: 1.25, end: 3.5, text: '你好，第一句。 Second line' },
    { start: 4, end: 5, text: '下一句' },
  ]);
});

test('VTT cue identifiers and settings work; NOTE, STYLE and REGION are ignored', () => {
  const text = 'WEBVTT\n\nNOTE comment\n00:00.000 --> 00:10.000\nIgnore this\n\nSTYLE\n::cue { color: lime; }\n\nREGION\nid:test\n\nline-1\n00:02.125 --> 00:03.500 align:start position:0%\n<v Speaker><b>Hello</b> world\n';
  assert.deepEqual(parseSubtitleFile(text), [{ start: 2.125, end: 3.5, text: '<v Speaker><b>Hello</b> world' }]);
});

test('malformed, infinite, negative, reversed and empty cues are skipped', () => {
  const invalid = [
    '1\n00:01 --> 00:00\nreversed', '2\n00:01 --> 00:01\nempty range',
    '3\nNaN:00 --> 00:02\nbad', '4\n-1:00 --> 00:03\nnegative',
    '5\n00:60 --> 01:02\nbad seconds', '6\n00:01 --> 00:03',
  ].join('\n\n');
  assert.deepEqual(parseSubtitleFile(invalid), []);
  for (const value of ['', '1', ':', 'Infinity:00', '-1:20', '00:99', '1:60:00']) assert.equal(parseTimestampToSeconds(value), null);
  assert.equal(parseTimestampToSeconds('100:00.125'), 6000.125);
});

test('subtitle styles and WebVTT tags become plain text with decoded entities', () => {
  assert.equal(subtitleTextToPlainText('<v Alice><c.green>Hello</c><00:00.200><br>&amp; &#x4e2d;&#25991; &lt;literal&gt;'), 'Hello & 中文 <literal>');
  assert.doesNotThrow(() => subtitleTextToPlainText('&#99999999; &#xD800;'));
});

test('each sentence is editable Markdown linked to its own exact time and source', () => {
  const source = 'Videos/中文 lesson #1 (final).mp4';
  const markdown = buildSubtitleTranscript(cues, source, 'My Vault');
  const links = [...markdown.matchAll(/\]\((obsidian:[^)]+)\)/g)].map((match) => match[1]);
  assert.equal(links.length, 2);
  assert.deepEqual(parseTranscriptLink(links[0]), { source, time: 1.25 });
  assert.deepEqual(parseTranscriptLink(links[1]), { source, time: 4 });
  assert.equal(new URL(links[0]).searchParams.get('vault'), 'My Vault');
  assert.match(markdown, /^\[你好，第一句。 Second line\]/);
  assert.ok(markdown.includes(') [下一句]'));
  assert.equal(markdown.includes('\n'), false);
});

test('adjacent Chinese subtitles read continuously without spaces between cues', () => {
  const markdown = buildSubtitleTranscript([
    { start: 0, end: 1, text: '这是第一句，' },
    { start: 1, end: 2, text: '接着讲下一句。' },
    { start: 2, end: 3, text: '继续阅读。' },
  ], 'Videos/lesson.mp4', 'Vault');
  const plainText = markdown.replace(/\[([^\]]*)\]\([^)]+\)/g, '$1');
  assert.equal(plainText, '这是第一句，接着讲下一句。继续阅读。');
  assert.equal([...markdown.matchAll(/obsidian:\/\//g)].length, 3);
});

test('all subtitles stay in one paragraph despite long pauses and long sentences', () => {
  const withPause = buildSubtitleTranscript([
    { start: 0, end: 1, text: 'First sentence.' },
    { start: 1, end: 2, text: 'Continues here.' },
    { start: 6, end: 7, text: 'A new topic.' },
  ], 'video.mp4', 'Vault');
  assert.doesNotMatch(withPause, /[\r\n]/);
  assert.equal([...withPause.matchAll(/obsidian:\/\//g)].length, 3);
  const longSentence = 'A long sentence '.repeat(100).trim() + '.';
  const longTranscript = buildSubtitleTranscript([
    { start: 0, end: 10, text: longSentence },
    { start: 20, end: 22, text: 'The next\r\nsubtitle.<br>Still the same paragraph.' },
  ], 'video.mp4', 'Vault');
  assert.doesNotMatch(longTranscript, /[\r\n]/);
  assert.equal([...longTranscript.matchAll(/obsidian:\/\//g)].length, 2);
});

test('vault picker lists nested SRT/VTT files by full path and reads the chosen file into the note', async () => {
  const h = createHarness();
  const { SubtitleTranscriptModal } = h.load('src/view/SubtitleTranscriptModal.ts');
  const { VaultSubtitleModal } = h.load('src/view/VaultSubtitleModal.ts');
  const files = ['Subtitles/course/lesson.SRT', 'Subtitles/course/lesson.vtt', 'Notes/lesson.md'].map((path) => new h.obsidian.TFile(path));
  const reads = [];
  const insertions = [];
  const editor = {};
  const note = { file: { path: 'Notes/course.md' }, editor };
  const app = {
    vault: { getFiles: () => files, read: async (file) => { reads.push(file.path); return srt; } },
    workspace: { getLeavesOfType: () => [{ view: note }] },
  };
  const plugin = {
    getTranscriptSource: () => 'Videos/course.mp4', getMarkdownViewForEditor: () => note,
    insertSubtitleTranscript: (...args) => { insertions.push(args); return true; },
  };
  function element(tag, info = {}) {
    const el = new EventTarget();
    Object.assign(el, info, { tag, children: [] });
    el.addClass = name => { el.cls = name; };
    el.createEl = (childTag, childInfo) => { const child = element(childTag, childInfo); el.children.push(child); return child; };
    el.createDiv = (childInfo) => el.createEl('div', childInfo);
    el.querySelectorAll = (selector) => el.children.reduce((items, child) => items.concat(child.tag === selector ? [child] : [], child.querySelectorAll(selector)), []);
    el.empty = () => { el.children = []; };
    return el;
  }
  const modal = new SubtitleTranscriptModal(app, plugin, editor);
  modal.contentEl = element('div');
  modal.onload?.();
  modal.onOpen();
  assert.equal(modal.contentEl.cls, 'smn-dialog');
  const buttons = modal.contentEl.querySelectorAll('button');
  assert.equal(buttons[0].text, 'Choose from vault');
  buttons[0].dispatchEvent(new Event('click'));
  const picker = h.openedModals.at(-1);
  assert.ok(picker instanceof VaultSubtitleModal);
  assert.deepEqual(picker.getItems().map((file) => picker.getItemText(file)), files.slice(0, 2).map((file) => file.path));
  picker.onChooseItem(files[0]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, ['Subtitles/course/lesson.SRT']);
  assert.deepEqual(insertions, [[editor, srt, 'lesson.SRT', 'Videos/course.mp4']]);
});

test('Markdown and HTML in subtitle text cannot break the generated sentence links', () => {
  const markdown = buildSubtitleTranscript([{ start: 0, end: 1, text: '[x](javascript:alert(1)) ![image](x) *bold* `code` &lt;script&gt; &amp;' }], 'https://example.com/watch?v=a&list=b#chapter', 'Vault');
  assert.ok(markdown.startsWith('[\\[x\\]\\(javascript:alert\\(1\\)\\) \\!\\[image\\]\\(x\\) \\*bold\\* \\`code\\` &lt;script&gt; &amp;]('));
  const href = markdown.slice(markdown.lastIndexOf('](') + 2, -1);
  assert.equal(parseTranscriptLink(href).source, 'https://example.com/watch?v=a&list=b#chapter');
});

test('invalid link targets and empty transcripts are rejected', () => {
  for (const time of ['', '-1', 'NaN', 'Infinity', '1e10', '0x10', ' ']) assert.equal(parseTranscriptTarget('video.mp4', time), null);
  assert.equal(parseTranscriptLink('https://example.com/?source=video.mp4&time=1'), null);
  assert.equal(parseTranscriptTarget('', '0'), null);
  assert.equal(buildSubtitleTranscript([{ start: NaN, end: 2, text: 'bad' }], 'video.mp4', 'Vault'), '');
});

test('transcript blocks store media once and preserve editable text with millisecond timing', () => {
  const source = 'Videos/中文 lesson #1 (final).mp4';
  const block = buildTranscriptBlock(cues, source, 'Lesson "one"');
  assert.ok(block.startsWith('```smn-transcript\n'));
  const parsed = parseTranscriptBlock(block.split('\n').slice(1, -1).join('\n'));
  assert.equal(parsed.source, source);
  assert.equal(parsed.title, 'Lesson "one"');
  assert.deepEqual(parsed.cues, cues);
  assert.equal(transcriptBlockParagraphs(parsed).length, 1);
  assert.equal(block.includes('obsidian://'), false);
});

test('single newlines wrap text; deliberate blank lines start paragraphs without losing timing', () => {
  const parsed = parseTranscriptBlock('source: Videos/lesson.mp4\n\n[00:01.250] First line\ncontinues here.\n\n[00:10.500] Another sentence.\n');
  assert.equal(transcriptBlockPlainText(parsed), 'First line continues here.\n\nAnother sentence.');
  assert.deepEqual(transcriptBlockParagraphs(parsed), [[{ cueIndex: 0, text: 'First line continues here.' }], [{ cueIndex: 1, text: 'Another sentence.' }]]);
  assert.deepEqual(parsed.cues.map((cue) => cue.start), [1.25, 10.5]);
});

test('one timed sentence can span multiple manually authored paragraphs', () => {
  const parsed = parseTranscriptBlock('source: lesson.mp4\n[00:01 --> 00:08] First half.\n\nSecond half.\n[00:09 --> 00:12] Next sentence.');
  assert.deepEqual(transcriptBlockParagraphs(parsed), [[{ cueIndex: 0, text: 'First half.' }], [{ cueIndex: 0, text: 'Second half.' }, { cueIndex: 1, text: 'Next sentence.' }]]);
  assert.equal(transcriptBlockPlainText(parsed), 'First half.\n\nSecond half. Next sentence.');
  for (const range of ['00:02 --> 00:01', '00:01 --> invalid', '00:01 --> 00:02 --> 00:03']) {
    assert.equal(parseTranscriptBlock(`source: lesson.mp4\n[${range}] Invalid range.`), null);
  }
});

test('playback lookup handles exact boundaries, gaps, backward seeking and old start-only blocks', () => {
  const activeAt = createTranscriptTimeline(cues);
  assert.deepEqual([0, 1.25, 3.5, 4, 5, 2, NaN].map(activeAt), [-1, 0, -1, 1, -1, 0, -1]);
  const legacy = createTranscriptTimeline([{ start: 4, text: 'second' }, { start: 1, text: 'first' }]);
  assert.equal(legacy(2), 1);
  assert.equal(legacy(4), 0);
});

test('playback subscriptions survive source switches and reject stale progress and unload callbacks', () => {
  const playback = new TranscriptPlayback();
  const states = [];
  const unsubscribe = playback.subscribe((state) => states.push(state));
  const first = playback.begin(['vault://Videos/lesson.mp4'], 1.25);
  assert.deepEqual(states.at(-1), { sources: ['Videos/lesson.mp4'], time: 1.25 });
  const second = playback.begin(['__system__:C:\\Videos\\second.mp4'], 4);
  playback.update(first, 99);
  playback.stop(first);
  assert.equal(states.at(-1).time, 4);
  assert.deepEqual(states.at(-1).sources, ['c:/videos/second.mp4']);
  assert.equal(normalizeTranscriptSource('C:\\Videos\\second.mp4'), states.at(-1).sources[0]);
  playback.update(second, 5);
  playback.stop(second);
  assert.equal(states.at(-1).time, null);
  const count = states.length;
  unsubscribe();
  playback.begin(['another.mp4'], 0);
  assert.equal(states.length, count);
});

test('layout saving updates only the selected block and preserves CRLF and neighboring notes', () => {
  const original = 'source: lesson.mp4\r\n[00:01 --> 00:03] One.\r\n[00:04 --> 00:06] Two.';
  const updated = original.replace('\r\n[00:04', '\r\n\r\n[00:04');
  const block = '```smn-transcript\r\n' + original + '\r\n```';
  const note = '# My notes\r\n' + block + '\r\nUnrelated notes\r\n' + block;
  const result = replaceTranscriptBlock(note, { lineStart: 1, lineEnd: 5 }, original, updated);
  assert.equal(result, '# My notes\r\n```smn-transcript\r\n' + updated + '\r\n```\r\nUnrelated notes\r\n' + block);
  assert.equal(transcriptBlockParagraphs(parseTranscriptBlock(updated)).length, 2);
  assert.throws(() => replaceTranscriptBlock(note.replace('One.', 'Changed.'), { lineStart: 1, lineEnd: 5 }, original, updated), /modified elsewhere/);
  assert.throws(() => replaceTranscriptBlock(note, { lineStart: 0, lineEnd: 5 }, original, updated), /has moved/);
  assert.equal(validateTranscriptEdit(original + '\n```\nInjected block'), false);
  assert.equal(validateTranscriptEdit('source: lesson.mp4\n[invalid] Text'), false);
});

test('existing subtitle links can be wrapped in the new code block without reimporting', () => {
  const markdown = buildSubtitleTranscript(cues, 'Videos/lesson.mp4', 'Vault').replace(') [', ')\n\n[');
  const parsed = parseTranscriptBlock(markdown);
  assert.equal(parsed.source, 'Videos/lesson.mp4');
  assert.deepEqual(parsed.cues, cues.map(({ start, text }) => ({ start, text })));
  assert.doesNotMatch(transcriptBlockPlainText(parsed), /[\r\n]/);
  assert.equal(parseTranscriptBlock(markdown + '\nUnrelated notes must be kept.'), null);
  assert.equal(parseTranscriptBlock(markdown + '\n' + buildSubtitleTranscript(cues, 'Videos/other.mp4', 'Vault')), null);
});

test('block syntax preserves literal text safely and rejects malformed source or timing', () => {
  const block = buildTranscriptBlock([{ start: 0, end: 1, text: '&lt;script&gt; &amp; [brackets] ```' }], 'Videos/quote "name".mp4', 'Example');
  const parsed = parseTranscriptBlock(block.split('\n').slice(1, -1).join('\n'));
  assert.equal(parsed.cues[0].text, '<script> & [brackets] ```');
  assert.equal(parsed.source, 'Videos/quote "name".mp4');
  for (const input of ['source: "unterminated\n[00:01] text', 'source: video.mp4', '[00:01] text', 'source: video.mp4\n[-1:00] bad']) {
    assert.equal(parseTranscriptBlock(input), null);
  }
  assert.equal(buildTranscriptBlock([], 'video.mp4', 'Empty'), '');
});

function pluginFixture() {
  const h = createHarness();
  const Plugin = h.load('src/main.ts').default;
  const { VideoView } = h.load('src/view/VideoView.tsx');
  const plugin = new Plugin();
  const files = new Map();
  const leaves = [];
  plugin.app = {
    vault: {
      getName: () => 'Vault', getAbstractFileByPath: (path) => files.get(path),
      getResourcePath: (file) => `app://local/${file.path}`,
    },
    workspace: { getLeavesOfType: () => leaves, revealLeaf: () => {} },
  };
  plugin.settings = {
    directPlayback: false, bilibiliPlayback: 'original',
    urlStartTimeMap: new Map(), subtitleLibrary: {}, subtitleFileMap: {},
  };
  return { ...h, plugin, files, leaves, VideoView };
}

function editorFor(text, selection = '', line = text.split('\n').length - 1) {
  return { getValue: () => text, getSelection: () => selection, getCursor: () => ({ line, ch: 0 }) };
}

test('source binding prefers a selection, then the nearest note block, then current media', () => {
  const { plugin } = pluginFixture();
  plugin.currentMediaSourceUrl = 'https://example.com/current.mp4';
  const note = '```timestamp-url\nFirst | https://example.com/one.mp4\n```\n\ntext\n\n```timestamp-url\nSecond | https://example.com/two.mp4\n```\n\n';
  assert.equal(plugin.getTranscriptSource(editorFor(note)), 'https://example.com/two.mp4');
  assert.equal(plugin.getTranscriptSource(editorFor(note, '', 4)), 'https://example.com/one.mp4');
  assert.equal(plugin.getTranscriptSource(editorFor(note, 'https://example.com/selected.mp4')), 'https://example.com/selected.mp4');
  assert.equal(plugin.getTranscriptSource(editorFor('')), plugin.currentMediaSourceUrl);
});

test('inserting invalid subtitles leaves the note untouched; valid text inserts at selection', () => {
  const { plugin } = pluginFixture();
  const insertions = [];
  const editor = { replaceSelection: (text) => insertions.push(text) };
  assert.equal(plugin.insertSubtitleTranscript(editor, 'not a subtitle', 'bad.srt', 'video.mp4'), false);
  assert.equal(plugin.insertSubtitleTranscript(editor, srt, 'lesson.srt', 'blob:temporary'), false);
  assert.deepEqual(insertions, []);
  assert.equal(plugin.insertSubtitleTranscript(editor, srt, 'lesson.srt', 'Videos/video.mp4'), true);
  assert.equal(insertions.length, 1);
  assert.match(insertions[0], /```smn-transcript/);
  const parsed = parseTranscriptBlock(insertions[0].trim().split('\n').slice(1, -1).join('\n'));
  assert.equal(parsed.cues[0].start, 1.25);
  assert.equal(parsed.source, 'Videos/video.mp4');
  assert.doesNotMatch(transcriptBlockPlainText(parsed), /[\r\n]/);
});

test('old Markdown mode preferences no longer change new insertions away from code blocks', () => {
  const { plugin } = pluginFixture();
  const insertions = [];
  const editor = { replaceSelection: (text) => insertions.push(text) };
  plugin.settings.subtitleTranscriptMode = 'markdown';
  assert.equal(plugin.insertSubtitleTranscript(editor, srt, 'lesson.srt', 'Videos/lesson.mp4'), true);
  assert.match(insertions[0], /```smn-transcript/);
  assert.equal(parseTranscriptBlock(insertions[0].trim().split('\n').slice(1, -1).join('\n')).source, 'Videos/lesson.mp4');
});

test('layout changes are saved through the vault when the note is in reading mode', async () => {
  const { plugin, files, obsidian } = pluginFixture();
  const original = 'source: lesson.mp4\n[00:01] One.\n[00:04] Two.';
  const note = '```smn-transcript\n' + original + '\n```\nMy notes';
  const file = new obsidian.TFile('Notes/lesson.md');
  files.set(file.path, file);
  let saved;
  plugin.app.vault.process = async (target, update) => { assert.equal(target, file); saved = update(note); };
  const updated = original.replace('\n[00:04]', '\n\n[00:04]');
  await plugin.saveTranscriptLayout(file.path, () => ({ lineStart: 0, lineEnd: 4 }), original, updated);
  assert.equal(saved, '```smn-transcript\n' + updated + '\n```\nMy notes');
  await assert.rejects(plugin.saveTranscriptLayout('Notes/lesson.md', () => null, original, original), /Could not find/);
});

test('layout saving updates an open unsaved editor without overwriting surrounding edits', async () => {
  const { plugin, leaves, obsidian } = pluginFixture();
  const original = 'source: lesson.mp4\n[00:01] One.\n[00:04] Two.';
  let note = '# Unsaved introduction\n```smn-transcript\n' + original + '\n```\nUnsaved conclusion';
  const view = Object.create(obsidian.MarkdownView.prototype);
  view.file = { path: 'Notes/lesson.md' };
  view.getMode = () => 'source';
  const offsetToPos = (offset) => {
    const prefix = note.slice(0, offset).split('\n');
    return { line: prefix.length - 1, ch: prefix.at(-1).length };
  };
  const posToOffset = ({ line, ch }) => note.split('\n').slice(0, line).reduce((length, text) => length + text.length + 1, 0) + ch;
  view.editor = {
    getValue: () => note, offsetToPos,
    replaceRange: (text, from, to) => { note = note.slice(0, posToOffset(from)) + text + note.slice(posToOffset(to)); },
  };
  leaves.push({ view });
  plugin.app.vault.process = () => assert.fail('must use the open editor');
  const updated = original.replace('\n[00:04]', '\n\n[00:04]');
  await plugin.saveTranscriptLayout(view.file.path, () => ({ lineStart: 1, lineEnd: 5 }), original, updated);
  assert.equal(note, '# Unsaved introduction\n```smn-transcript\n' + updated + '\n```\nUnsaved conclusion');
});

test('a sentence for another video reopens that source at its time instead of seeking the active video', async () => {
  const { plugin, leaves } = pluginFixture();
  let oldSeeks = 0;
  plugin.player = { seekTo: () => oldSeeks++ };
  plugin.currentMediaSourceUrl = 'https://example.com/other.mp4';
  leaves.push({});
  const activations = [];
  plugin.activateView = async (...args) => activations.push(args);
  await plugin.seekToTranscriptSource('https://example.com/lesson.mp4', 12.345);
  assert.equal(oldSeeks, 0);
  assert.equal(activations[0][0], 'https://example.com/lesson.mp4');
  assert.equal(activations[0][3].startTime, 12.345);
});

test('a sentence for the active source seeks directly, including time zero', async () => {
  const { plugin, leaves } = pluginFixture();
  const seeks = [];
  plugin.player = { seekTo: (seconds) => seeks.push(seconds) };
  plugin.currentMediaSourceUrl = 'https://example.com/lesson.mp4';
  leaves.push({});
  plugin.activateView = async () => assert.fail('should reuse player');
  await plugin.seekToTranscriptSource(plugin.currentMediaSourceUrl, 0);
  await plugin.seekToTranscriptSource(plugin.currentMediaSourceUrl, 12.345);
  assert.deepEqual(seeks, [0, 12.345]);
});

test('vault media is resolved to a fresh resource URL after restart; missing files show a notice', async () => {
  const { plugin, files, obsidian, notices } = pluginFixture();
  const file = new obsidian.TFile('Videos/中文 lesson.mp4');
  files.set(file.path, file);
  const activations = [];
  plugin.activateView = async (...args) => activations.push(args);
  await plugin.seekToTranscriptSource(file.path, 1.25);
  assert.equal(activations[0][0], `app://local/${file.path}`);
  assert.equal(activations[0][2], file);
  await plugin.seekToTranscriptSource('Videos/missing.mp4', 1);
  assert.equal(activations.length, 1);
  assert.match(notices.at(-1), /could not be found/);
});

test('saved desktop file paths reopen through system-file resolution', async () => {
  const { plugin } = pluginFixture();
  const activations = [];
  plugin.activateView = async (...args) => activations.push(args);
  await plugin.seekToTranscriptSource('C:\\Videos\\lesson.mp4', 1.25);
  assert.equal(activations[0][0], '__system__:C:\\Videos\\lesson.mp4');
  assert.equal(activations[0][3].startTime, 1.25);
});

function tabletFixture() {
  const fixture = pluginFixture();
  const { plugin, leaves, VideoView, obsidian } = fixture;
  Object.assign(obsidian.Platform, { isIosApp: true, isMobileApp: true, isDesktopApp: false, isTablet: true });
  const note = new obsidian.TFile('Lesson.md');
  let activeFile = note;
  const library = { view: {} };
  const workspace = plugin.app.workspace;
  const opened = [];
  function createPlayer(location) {
    opened.push(location);
    const leaf = {
      view: {},
      async setViewState({ type }) {
        assert.equal(type, 'video-view');
        leaves.push(leaf);
      },
      getViewState: () => ({ type: 'video-view' }),
      setEphemeralState(state) { leaf.view.currentEphemeralState = state; },
      detach() { leaves.splice(leaves.indexOf(leaf), 1); },
    };
    return leaf;
  }
  Object.assign(workspace, {
    getActiveViewOfType: () => null,
    getActiveFile: () => activeFile,
    getLeavesOfType: type => type === 'video-view' ? leaves : type === 'smart-media-library-view' ? [library] : [],
    getRightLeaf: split => createPlayer(split ? 'split' : 'sidebar'),
    createLeafBySplit: () => createPlayer('split'),
    getLeaf: where => createPlayer(where),
    async revealLeaf(leaf) {
      await new Promise(resolve => setImmediate(resolve));
      activeFile = null;
      if (!(leaf.view instanceof VideoView)) leaf.view = Object.create(VideoView.prototype);
    },
  });
  plugin.saveSettings = async () => {};
  plugin.getSubtitlesForUrl = async () => [];
  return { ...fixture, workspace, opened };
}

test('a timestamp-url for Test.wav resolves to the vault resource, not a relative browser URL', async () => {
  const { plugin, files, obsidian, leaves, notices } = tabletFixture();
  const audio = new obsidian.TFile('Test.wav');
  files.set(audio.path, audio);
  const resolved = plugin.resolveMediaUrl(audio.path);
  assert.equal(resolved.vaultFile, audio);
  assert.equal(resolved.isVaultFile, true);
  assert.equal(resolved.playableUrl, 'app://local/Test.wav');
  await plugin.activateView(resolved.playableUrl, null, audio);
  const state = leaves[0].view.currentEphemeralState;
  assert.equal(state.isAudio, true);
  assert.equal(state.url, resolved.playableUrl);
  state.setupError('Audio unavailable');
  assert.match(notices[0], /Audio unavailable/);
});

test('saved vault audio keeps its path and tags and gets a fresh URL on each device', async () => {
  const { plugin, files, obsidian, leaves } = tabletFixture();
  const audio = new obsidian.TFile('Music/第一课 1.mp3');
  const note = new obsidian.TFile('Lesson.md');
  files.set(audio.path, audio);
  const old = { url: 'app://desktop/old.mp3', displayPath: audio.path, notePath: note.path, tags: ['listen'] };
  plugin.settings.timestampCollection = [old];
  plugin.app.vault.getMarkdownFiles = () => [note];
  plugin.app.vault.read = async () => '```timestamp-url\nListen | ' + audio.path + '\n```';
  await plugin.reconcileTimestampCollection();
  const [saved] = plugin.settings.timestampCollection;
  assert.equal(saved.url, audio.path);
  assert.equal(saved.sourceLabel, 'Vault');
  assert.deepEqual(saved.tags, ['listen']);
  plugin.settings.urlStartTimeMap.set(saved.url, 3);
  plugin.app.vault.getResourcePath = () => 'capacitor://localhost/resource/123';
  await plugin.openLibraryMedia(saved.url, null, saved);
  const state = leaves[0].view.currentEphemeralState;
  assert.equal(state.url, 'capacitor://localhost/resource/123');
  assert.equal(state.isAudio, true);
  assert.equal(state.start, 3);
  assert.equal(plugin.currentMediaVaultFile, audio);
  plugin.player = { getCurrentTime: () => 6 };
  await state.saveTimeOnUnload();
  assert.equal(plugin.settings.urlStartTimeMap.get(audio.path), 6);
});

test('opening an old library entry refreshes the device URL without duplicating the saved item', async () => {
  const { plugin, files, obsidian, leaves } = tabletFixture();
  const audio = new obsidian.TFile('Test.wav');
  files.set(audio.path, audio);
  const old = { url: 'app://old-device/Test.wav', displayPath: audio.path, notePath: 'Lesson.md', tags: ['old'] };
  plugin.settings.timestampCollection = [old];
  await plugin.openLibraryMedia(old.url, null, old);
  assert.equal(leaves[0].view.currentEphemeralState.url, 'app://local/Test.wav');
  assert.equal(plugin.settings.timestampCollection.length, 1);
  assert.equal(plugin.settings.timestampCollection[0].url, audio.path);
  assert.deepEqual(plugin.settings.timestampCollection[0].tags, ['old']);
});

test('missing vault audio reports an error and remote audio never resolves to a local namesake', async () => {
  const { plugin, files, obsidian, leaves, notices } = tabletFixture();
  await plugin.openLibraryMedia('Missing.wav', null, {});
  assert.equal(leaves.length, 0);
  assert.match(notices[0], /Missing\.wav/);
  const file = new obsidian.TFile('Test.wav');
  files.set(file.path, file);
  const remote = 'https://example.com/Test.wav';
  await plugin.openLibraryMedia(remote, null, { displayPath: file.path });
  assert.equal(leaves[0].view.currentEphemeralState.url, remote);
  assert.equal(plugin.currentMediaVaultFile, null);
});

test('iPad opens a separate sidebar player and waits for a deferred view on reuse', async () => {
  const { plugin, leaves, opened, notices } = tabletFixture();
  const stream = 'https://hls.ted.com/project_masters/12125/manifest.m3u8';
  await plugin.openLibraryMedia(stream, null, {});
  assert.deepEqual(opened, ['sidebar']);
  assert.equal(leaves[0].view.currentEphemeralState.url, stream);
  assert.equal(plugin.settings.timestampCollection[0].notePath, 'Lesson.md');
  leaves[0].view = {};
  await plugin.openLibraryMedia('https://example.com/audio.mp3', null, {});
  assert.equal(leaves[0].view.currentEphemeralState.isAudio, true);
  assert.deepEqual(opened, ['sidebar']);
  assert.deepEqual(notices, []);
});

test('iPad falls back to a main tab when the sidebar does not load the player', async () => {
  const { plugin, workspace, opened, leaves } = tabletFixture();
  const reveal = workspace.revealLeaf;
  workspace.revealLeaf = async leaf => { if (opened.length > 1) await reveal(leaf); };
  const url = 'https://example.com/lesson.mp3';
  await plugin.activateView(url, null);
  assert.deepEqual(opened, ['sidebar', 'tab']);
  assert.equal(leaves.length, 1);
  assert.equal(leaves[0].view.currentEphemeralState.url, url);
});

test('an unavailable drawer and a failed timestamp rail do not block mobile playback', async () => {
  const { plugin, workspace, opened, leaves, notices } = tabletFixture();
  workspace.getRightLeaf = () => null;
  plugin.showMobileTimestampRail = async () => { throw new Error('Note unavailable'); };
  const url = 'https://example.com/lesson.m3u8';
  await plugin.activateView(url, null);
  assert.deepEqual(opened, ['tab']);
  assert.equal(leaves[0].view.currentEphemeralState.url, url);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /timestamp rail/);
});

test('iPhone and desktop retain the existing library split layout', async () => {
  for (const ios of [true, false]) {
    const { plugin, obsidian, opened, leaves } = tabletFixture();
    Object.assign(obsidian.Platform, { isIosApp: ios, isMobileApp: ios, isDesktopApp: !ios, isTablet: false });
    await plugin.activateView('https://example.com/lesson.mp3', null);
    assert.deepEqual(opened, ['split']);
    assert.equal(leaves[0].view.currentEphemeralState.isAudio, true);
  }
});

test('a failed player open reports the problem without closing an existing view', async () => {
  const { plugin, workspace, leaves, notices } = tabletFixture();
  const existing = { view: {} };
  leaves.push(existing);
  workspace.revealLeaf = async () => { throw new Error('Cannot reveal'); };
  await plugin.activateView('https://example.com/lesson.mp3', null);
  assert.deepEqual(leaves, [existing]);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /player/i);
});

test('Bilibili opens the chosen source and only attaches active tracks to the player', async () => {
  const { plugin, leaves, VideoView, obsidian } = pluginFixture();
  const url = 'https://www.bilibili.com/video/BV1vL411G7N7/';
  const view = Object.create(VideoView.prototype);
  const leaf = { view, setEphemeralState: state => { view.currentEphemeralState = state; } };
  leaves.push(leaf);
  plugin.getOrCreateVideoLeaf = async () => leaf;
  plugin.showMobileTimestampRail = plugin.saveSettings = plugin.saveDirectUrlMapToVault = async () => {};
  plugin.getSubtitlesForUrl = async () => [];
  plugin.settings.directPlayback = true;
  plugin.settings.bilibiliCookie = 'fixture';
  const video = 'https://media.test/v', audio = 'https://media.test/a';
  plugin.directUrlMap = { [plugin.getDirectUrlKey(url)]: { directUrl: video, audioUrl: audio, expiresAt: Date.now() + 3600000 } };
  let reads = 0, requests = 0;
  plugin.loadDirectUrlMapFromVault = async () => { reads++; };
  obsidian.requestUrl = async request => {
    requests++;
    assert.equal(request.headers.Cookie, 'fixture');
    return { json: { code: 0, data: request.url.includes('pagelist') ? [{ cid: 7, page: 1 }] : { url: 'https://media.test/cookie' } } };
  };
  const open = async directPlaybackOverride => {
    await plugin.activateView(url, null, null, { directPlaybackOverride });
    const { url: primary, audioUrl, isAudio, forceNativePlayer } = view.currentEphemeralState;
    return [primary, audioUrl, isAudio, forceNativePlayer];
  };
  assert.deepEqual(await open(), [url, undefined, false, false]);
  plugin.settings.bilibiliPlayback = 'cookie';
  assert.deepEqual(await open(), ['https://media.test/cookie', undefined, false, true]);
  view.currentEphemeralState.setupError('network error');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.currentEphemeralState.url, url);
  assert.equal(reads, 0);
  assert.deepEqual(await open(true), [video, audio, false, true]);
  await plugin.selectTrackMode(url, 'audio');
  assert.deepEqual(await open(true), [audio, undefined, true, true]);
  await plugin.selectTrackMode(url, 'video');
  assert.deepEqual(await open(true), [video, undefined, false, true]);
  assert.equal(reads, 3);
  assert.equal(requests, 2);
});

test('opening a closed player preserves milliseconds and publishes time without player subtitles', async () => {
  const { plugin, leaves, VideoView } = pluginFixture();
  const url = 'https://example.com/lesson.mp4';
  plugin.settings.urlStartTimeMap.set(url, 99);
  const view = Object.create(VideoView.prototype);
  const states = [];
  const leaf = { view, setEphemeralState: (state) => { states.push(state); view.currentEphemeralState = state; } };
  plugin.getOrCreateVideoLeaf = async () => { leaves.push(leaf); return leaf; };
  plugin.showMobileTimestampRail = async () => {};
  plugin.getSubtitlesForUrl = async () => [];
  plugin.saveSettings = async () => {};
  await plugin.seekToTranscriptSource(url, 1.25);
  assert.equal(states.at(-1).start, 1.25);
  assert.equal(plugin.currentMediaSourceUrl, url);
  const progress = [];
  const unsubscribe = plugin.transcriptPlayback.subscribe((state) => progress.push(state));
  assert.deepEqual(states.at(-1).subtitles, []);
  states.at(-1).onPlaybackTimeChange(8.75);
  assert.equal(progress.at(-1).time, 8.75);
  assert.ok(progress.at(-1).sources.includes(url));
  plugin.clearMobileTimestampRail = () => {};
  await states.at(-1).saveTimeOnUnload();
  assert.equal(progress.at(-1).time, null);
  assert.deepEqual(progress.at(-1).sources, []);
  unsubscribe();
});

test('reading-mode sentence clicks seek, support keyboard activation and clean up listeners', () => {
  const h = createHarness();
  const { TranscriptLinks } = h.load('src/view/TranscriptLinks.ts');
  const href = buildSubtitleTranscript(cues.slice(0, 1), 'Videos/lesson.mp4', 'Vault').match(/\]\(([^)]+)\)$/)[1];
  const link = new EventTarget();
  link.getAttribute = () => href;
  const classes = new Set();
  link.classList = { add: (name) => classes.add(name) };
  let isCollapsed = true;
  link.ownerDocument = { getSelection: () => ({ isCollapsed }) };
  const seeks = [];
  const child = new TranscriptLinks({ querySelectorAll: () => [link] }, async (target) => seeks.push(target));
  child.onload();
  assert.ok(classes.has('smn-transcript-link'));
  function click(properties = {}) {
    const event = new Event('click', { cancelable: true });
    Object.assign(event, { button: 0, ...properties });
    link.dispatchEvent(event);
    return event;
  }
  assert.equal(click().defaultPrevented, true);
  assert.deepEqual(seeks, [{ source: 'Videos/lesson.mp4', time: 1.25 }]);
  isCollapsed = false;
  assert.equal(click().defaultPrevented, true);
  assert.equal(seeks.length, 1);
  isCollapsed = true;
  assert.equal(click({ ctrlKey: true }).defaultPrevented, false);
  child.unload();
  assert.equal(click().defaultPrevented, false);
  assert.equal(seeks.length, 1);
});
