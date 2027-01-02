const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseHTML } = require('linkedom');
const { createHarness } = require('./helpers.cjs');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function dom() {
  const { document, window, HTMLElement } = parseHTML('<html><body><main></main></body></html>');
  HTMLElement.prototype.createEl = function(tag, options = {}) {
    const el = document.createElement(tag);
    if (options.value !== undefined) el.value = options.value;
    if (tag === 'select') Object.defineProperty(el, 'value', {
      get: () => el.querySelector('option[selected]')?.value ?? '',
      set: value => { for (const item of el.options) item.toggleAttribute('selected', item.value === value); },
    });
    if (options.text) el.textContent = options.text; if (options.cls) el.className = options.cls;
    for (const [key, value] of Object.entries(options.attr || {})) el.setAttribute(key, value);
    if (tag === 'audio') {
      Object.defineProperty(el, 'src', { get: () => el.getAttribute('src') || '', set: value => el.setAttribute('src', value) });
      el.duration = 65; el.currentTime = 0; el.paused = true; el.ended = false;
      el.play = async () => { el.paused = false; el.dispatchEvent(new window.Event('play')); };
      el.pause = () => { const wasPlaying = !el.paused; el.paused = true; if (wasPlaying) el.dispatchEvent(new window.Event('pause')); };
      el.load = () => { el.dispatchEvent(new window.Event('loadedmetadata')); };
    }
    this.appendChild(el); return el;
  };
  HTMLElement.prototype.createDiv = function(options) { return this.createEl('div', options); };
  HTMLElement.prototype.createSpan = function(options) { return this.createEl('span', options); };
  HTMLElement.prototype.setText = function(text) { this.textContent = text; };
  HTMLElement.prototype.setCssStyles = function(styles) { Object.assign(this.style, styles); };
  HTMLElement.prototype.empty = function() { this.replaceChildren(); };
  HTMLElement.prototype.addClass = function(name) { this.classList.add(name); };
  HTMLElement.prototype.toggleClass = function(name, on) { this.classList.toggle(name, on); };
  return { document, window, host: document.querySelector('main') };
}

test('Saved Media dropdown chooses separate audio without opening the row or exposing temporary links', async () => {
  const h = createHarness(), { host, window } = dom();
  const { renderSavedMediaSection } = h.load('src/library/savedMedia.ts');
  const { createLibraryState } = h.load('src/library/ui.ts');
  const url = 'https://www.bilibili.com/video/BV1vL411G7N7/';
  const menu = {
    videos: [{ kind: 'video', label: 'Combined', url: 'https://cdn.test/combined' },
      { kind: 'split', label: 'Video + audio', url: 'https://cdn.test/video' }],
    audio: [{ label: 'English', url: 'https://cdn.test/en' }, { label: 'German', url: 'https://cdn.test/de' }],
    selected: 0, sound: -1,
  };
  const calls = [];
  let opened = 0, tracks = 'both';
  const plugin = {
    settings: { timestampCollection: [{ url, title: 'Video', tags: [], lastOpened: 1 }], directPlaybackOverrides: { [url]: false } },
    getSubtitlePathForMedia: () => '', getTimestampEntriesForNote: async () => [],
    getDirectUrlStatus: () => ({ state: 'ready', label: 'Ready' }), getDirectFormats: () => menu,
    saveSettings: async () => {},
    getTrackMode: () => menu.selected === 1 ? tracks : undefined,
    selectTrackMode: async (_, mode) => { tracks = mode; },
    selectDirectFormat: async (source, video, audio) => {
      calls.push([source, video, audio]);
      menu.selected = menu.videos.findIndex(v => v.url === video);
      menu.sound = menu.audio.findIndex(a => a.url === audio);
    },
    refreshLibraryView: async () => { host.empty(); await renderSavedMediaSection(host, context); },
    openLibraryMedia: async () => { opened++; },
  };
  const context = { state: createLibraryState(), app: { vault: { getAbstractFileByPath: () => null } }, plugin };
  await plugin.refreshLibraryView();
  const change = async (name, value) => {
    const picker = host.querySelector(`select[aria-label="${name}"]`);
    picker.click(); picker.value = value;
    picker.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick();
  };
  assert.equal(host.querySelectorAll('select').length, 1);
  assert.equal(host.querySelector('select').value, 'original');
  await change('Source', 'cookie');
  assert.equal(plugin.settings.directPlaybackOverrides[url], 'cookie');
  assert.equal(host.querySelector('.smn-direct-url-resolve'), null);
  await change('Source', 'ytdlp');
  assert.equal(plugin.settings.directPlaybackOverrides[url], true);
  assert.equal(host.querySelectorAll('select').length, 2);
  await change('Format', '1');
  assert.equal(host.querySelectorAll('select').length, 4);
  assert.doesNotMatch(host.innerHTML, /cdn\.test/);
  await change('Audio', '1');
  await change('Tracks', 'audio');
  assert.equal(tracks, 'audio');
  await change('Tracks', 'video');
  assert.equal(tracks, 'video');
  await change('Format', '0');
  assert.deepEqual(calls, [[url, menu.videos[1].url, menu.audio[0].url],
    [url, menu.videos[1].url, menu.audio[1].url], [url, menu.videos[0].url, undefined]]);
  assert.equal(host.querySelectorAll('select').length, 2);
  assert.equal(host.querySelector('select').value, 'ytdlp');
  await change('Source', 'default');
  assert.equal(plugin.settings.directPlaybackOverrides[url], undefined);
  assert.equal(host.querySelectorAll('select').length, 1);
  assert.equal(opened, 0);
});

test('Podcast modal preserves episode actions, retries errors and ignores a closed feed response', async () => {
  const harness = createHarness(), ui = dom(), calls = [];
  const { PodcastModal } = harness.load('src/view/PodcastModal.ts');
  let resolveFeed;
  const plugin = {
    fetchPodcastEpisodes: () => new Promise(resolve => { resolveFeed = resolve; }),
    activateView: async (...args) => calls.push(['play', ...args]),
    trackTimestamp: async (...args) => calls.push(['track', ...args]),
    refreshLibraryView: async () => calls.push(['refresh']),
  };
  const editor = { replaceSelection: text => calls.push(['insert', text]) };
  const modal = new PodcastModal({}, plugin, 'https://example.test/feed', editor); modal.contentEl = ui.host;
  modal.onOpen(); assert.ok(ui.host.querySelector('.smn-podcast-loading'));
  const stale = resolveFeed; modal.close(); modal.onOpen();
  stale({ feedTitle: 'Stale', episodes: [] }); await tick();
  assert.ok(ui.host.querySelector('.smn-podcast-loading'));
  resolveFeed({ error: 'Unavailable', episodes: [] }); await tick();
  assert.equal(ui.host.querySelector('.smn-podcast-error-text').textContent, 'Unavailable');
  ui.host.querySelector('button').click();
  resolveFeed({ feedTitle: 'Learning', episodes: [{ title: 'Episode', url: 'https://example.test/one.mp3', date: 'invalid date', duration: '2:00', description: '<b>plain description</b>' }] }); await tick();
  assert.equal(ui.host.querySelector('.smn-podcast-ep-meta span').textContent, 'invalid date');
  assert.equal(ui.host.querySelector('.smn-podcast-ep-desc b'), null);
  ui.host.querySelector('.smn-podcast-ep-row').click(); await tick();
  assert.deepEqual(calls.map(call => call[0]), ['insert', 'play', 'track', 'refresh']);
  assert.match(calls[0][1], /timestamp-url\nhttps:\/\/example.test\/one.mp3/);
  assert.equal(ui.host.childElementCount, 0);
});

function playerFixture({ legacy = false, pending = false } = {}) {
  const harness = createHarness(), ui = dom(), children = []; let processor, visible, reads = 0, finish;
  ui.window.IntersectionObserver = class { constructor(callback) { visible = () => callback([{ isIntersecting: true }]); } observe() {} disconnect() {} };
  const wait = pending ? new Promise(resolve => { finish = resolve; }) : Promise.resolve();
  const clip = { mime: 'audio/webm', audio: Buffer.from('idea').toString('base64') };
  const file = new harness.obsidian.TFile('Old/idea.webm');
  const plugin = { registerMarkdownCodeBlockProcessor: (_name, callback) => { processor = callback; },
    voiceLibrary: { database: () => ({ restore: async () => false, get: async () => { reads++; await wait; return clip; } }) },
    app: { vault: { getAbstractFileByPath: () => file, getResourcePath: () => 'app://local/idea.webm' } },
  };
  harness.load('src/voice/player.ts').registerVoicePlayer(plugin);
  const reference = legacy ? file.path : 'smn-db:Voice%2Fsmn-voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  processor(reference, ui.host, { addChild: child => children.push(child) });
  return { ...ui, harness, reads: () => reads, visible: () => visible(), finish: () => finish?.(), close: () => children.forEach(child => child.unload()) };
}

test('Upstream voice-bar structure plays, pauses, counts down and resets with one cross', async () => {
  const f = playerFixture();
  try {
    const toggle = f.host.querySelector('.smn-voice-bar'), audio = f.host.querySelector('audio');
    assert.equal(f.host.querySelectorAll('button').length, 0, 'native button styling must not alter the upstream layout');
    assert.deepEqual([...toggle.children].map(el => [el.localName, el.className]), [
      ['span', 'smn-voice-bar-play'], ['div', 'smn-voice-bar-wave'], ['span', 'smn-voice-bar-duration'],
      ['span', 'smn-voice-bar-current is-hidden'], ['span', 'smn-voice-bar-delete'], ['audio', 'smn-hidden-audio'],
    ]);
    assert.equal(f.host.querySelectorAll('.smn-voice-bar-wave-bar').length, 14);
    assert.equal(audio.hasAttribute('controls'), false);
    assert.equal(f.host.querySelector('[aria-label="Manage voice recordings"]'), null);
    assert.equal(f.reads(), 0, 'offscreen messages do not read the database');
    f.visible(); await tick();
    assert.equal(f.host.querySelector('.smn-voice-bar-duration').textContent, '1:05');
    toggle.click(); await tick();
    assert.equal(audio.paused, false); assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    audio.currentTime = 20; audio.dispatchEvent(new f.window.Event('timeupdate'));
    assert.equal(f.host.querySelector('.smn-voice-bar-current').textContent, '-0:45');
    assert.equal(f.host.querySelectorAll('.smn-voice-bar-wave-bar.active').length, 4);
    toggle.click(); assert.equal(audio.paused, true);
    toggle.click(); await tick(); assert.equal(audio.paused, false); assert.equal(f.reads(), 1);
    audio.paused = true; audio.ended = true; audio.dispatchEvent(new f.window.Event('ended'));
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(f.host.querySelectorAll('.smn-voice-bar-wave-bar.active').length, 0);
    assert.equal(f.host.querySelector('.smn-voice-bar-current').classList.contains('is-hidden'), true);
  } finally { f.close(); }
});

test('A second voice tap cancels pending playback and unload cannot start or leak loaded audio', async () => {
  const f = playerFixture({ pending: true }), toggle = f.host.querySelector('.smn-voice-bar'), audio = f.host.querySelector('audio');
  toggle.click(); toggle.click();
  assert.equal(toggle.hasAttribute('aria-busy'), false);
  f.finish(); await tick(); assert.equal(audio.paused, true); f.close();
  const late = playerFixture({ pending: true });
  late.host.querySelector('.smn-voice-bar').click(); late.close(); late.finish(); await tick();
  assert.equal(late.host.querySelector('audio').hasAttribute('src'), false);
});

test('The same compact voice UI plays legacy audio without a database read', async () => {
  const f = playerFixture({ legacy: true });
  try {
    f.host.querySelector('.smn-voice-bar').click(); await tick();
    assert.equal(f.host.querySelector('audio').getAttribute('src'), 'app://local/idea.webm');
    assert.equal(f.host.querySelector('audio').paused, false); assert.equal(f.reads(), 0);
  } finally { f.close(); }
});

test('Voice bar supports keyboard playback without extra visual controls', async () => {
  const f = playerFixture();
  try {
    const bar = f.host.querySelector('.smn-voice-bar'), audio = f.host.querySelector('audio');
    const key = () => { const event = new f.window.Event('keydown', { bubbles: true, cancelable: true }); event.key = ' '; bar.dispatchEvent(event); };
    key(); await tick(); assert.equal(audio.paused, false);
    key(); assert.equal(audio.paused, true);
  } finally { f.close(); }
});

test('Voice management follows the block under the cursor after the default database folder changes', () => {
  const h = createHarness(), text = 'Original.\n\n```voice-bar\nsmn-db:Old%2Fsmn-voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa\n```\n';
  const view = { file: new h.obsidian.TFile('Note.md'), editor: {
    getValue: () => text, getCursor: () => ({ line: 3, ch: 0 }), posToOffset: ({ line }) => text.split('\n').slice(0, line).reduce((size, part) => size + part.length + 1, 0),
  } };
  const plugin = { settings: { recordingsFolder: 'New' }, voiceLibrary: { defaultPath: 'New/smn-voice.db' }, app: { workspace: { getActiveViewOfType: () => view } } };
  h.load('src/voice/manager.ts').openVoiceManager(plugin);
  assert.equal(h.openedModals.at(-1).path, 'Old/smn-voice.db');
});

test('Library sections share their headings, keep fixed order and preserve expansion across refreshes', async () => {
  const harness = createHarness(), { host, window } = dom();
  harness.obsidian.ItemView = class extends harness.obsidian.ItemView {
    constructor(leaf) { super(); this.app = leaf.app; this.contentEl = host; }
  };
  const plugin = { settings: { timestampCollection: [], rssSubscriptions: [], mediaFolders: [] },
    app: { vault: { getMarkdownFiles: () => [] }, metadataCache: { getFileCache() {} } },
    getSubtitleLibraryItems: async () => [],
  };
  const { MediaLibraryView } = harness.load('src/library/MediaLibraryView.ts');
  const view = new MediaLibraryView({ app: plugin.app }, plugin); await view.render();
  const headings = () => [...host.querySelectorAll('.smn-library-section-summary')].map(el => el.firstElementChild.textContent);
  assert.deepEqual(headings(), ['Books', 'Saved Media', 'Subtitles', 'RSS Subscriptions', 'Media Folders']);
  assert.equal(host.textContent.includes('Import book'), false);
  const books = host.querySelector('.smn-library-section-block'); books.open = false; books.dispatchEvent(new window.Event('toggle'));
  const saved = host.querySelectorAll('.smn-library-section-block')[1]; saved.open = true; saved.dispatchEvent(new window.Event('toggle'));
  await view.render();
  assert.equal(host.querySelectorAll('.smn-library-section-block')[0].open, false);
  assert.equal(host.querySelectorAll('.smn-library-section-block')[1].open, true);
  assert.deepEqual(headings(), ['Books', 'Saved Media', 'Subtitles', 'RSS Subscriptions', 'Media Folders']);
});

test('A superseded library refresh cannot append stale subtitle content to the current view', async () => {
  const harness = createHarness(), { host } = dom(); let complete, calls = 0;
  harness.obsidian.ItemView = class extends harness.obsidian.ItemView { constructor(leaf) { super(); this.app = leaf.app; this.contentEl = host; } };
  const plugin = { settings: { timestampCollection: [], rssSubscriptions: [], mediaFolders: [] },
    app: { vault: { getMarkdownFiles: () => [] }, metadataCache: { getFileCache() {} } },
    getSubtitleLibraryItems: () => ++calls === 1 ? new Promise(resolve => { complete = resolve; }) : Promise.resolve([]),
  };
  const { MediaLibraryView } = harness.load('src/library/MediaLibraryView.ts'), view = new MediaLibraryView({ app: plugin.app }, plugin);
  const old = view.render(); await view.render();
  complete([{ path: 'Old.srt', status: 'linked', exists: true, labels: [], mappedKeys: [] }]); await old;
  assert.equal(host.querySelectorAll('.smn-library-section-summary').length, 5);
  assert.equal(host.textContent.includes('Old.srt'), false);
});

test('Consolidated styles parse as CSS without syntax warnings', () => {
  const { transformSync } = require('esbuild'), { readFileSync } = require('node:fs'), path = require('node:path');
  const result = transformSync(readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8'), { loader: 'css' });
  assert.deepEqual(result.warnings, []);
});

test('Voice player CSS matches the user-requested upstream version', () => {
  const { readFileSync } = require('node:fs'), path = require('node:path');
  const css = readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8').replace(/\r\n/g, '\n');
  const upstream = readFileSync(path.join(__dirname, 'fixtures/voice-bar-upstream.css'), 'utf8').replace(/\r\n/g, '\n');
  const start = '/* ── Voice Bar (inline audio player) ── */';
  assert.equal(css.slice(css.indexOf(start), css.indexOf('.smn-voice-bar.is-error')).trim(), upstream.slice(upstream.indexOf(start)).trim());
});
