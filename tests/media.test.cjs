const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./helpers.cjs');
const { bindSplitAudio } = createHarness().load('src/media/splitStreams.ts');
const { formatMenu, chooseFormat } = createHarness().load('src/media/directFormats.ts');
const pickSplitStreams = (info, quality) => chooseFormat(formatMenu(info, 'https://media.test/page', quality))?.candidate ?? null;
const video = { url: 'https://media.test/video', ext: 'mp4', protocol: 'https', vcodec: 'avc1', acodec: 'none', height: 720 };
const audio = { url: 'https://media.test/audio', ext: 'm4a', protocol: 'https', vcodec: 'none', acodec: 'mp4a' };

function hlsFixture({ ios = false, mse = true, native = 'maybe' } = {}) {
  const engines = [], errors = [];
  let ready = 0;
  class Hls {
    static isSupported() { return mse; }
    static Events = { ERROR: 'error' };
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
    constructor() { engines.push(this); }
    on(name, handler) { this.error = data => handler(name, data); }
    loadSource(url) { this.url = url; }
    attachMedia(video) { this.video = video; }
    recoverMediaError() { this.recovered = true; }
    stopLoad() { this.stopped = true; }
    destroy() { this.destroyed = true; }
  }
  const video = Object.assign(new EventTarget(), {
    paused: true, readyState: 0, seeking: false, plays: 0, src: '',
    canPlayType: () => native, load() { this.error = null; this.readyState = 0; },
    removeAttribute(key) { this[key] = ''; },
    async play() { this.plays++; this.paused = false; },
    pause() { this.paused = true; },
    emit(type) { this.dispatchEvent(new Event(type)); },
  });
  const { bindHls } = createHarness({ 'hls.js': Hls }).load('src/media/hls.ts');
  const url = 'https://media.test/manifest.m3u8?signature=private';
  const session = bindHls(video, url, ios, () => ready++, message => errors.push(message));
  return { video, engines, errors, session, url, ready: () => ready };
}

test('Desktop and Android use MSE despite native maybe, wait for canplay and resume only playing seeks', () => {
  const { video, engines, errors, session, url, ready } = hlsFixture();
  assert.equal(engines[0].url, url);
  session.setPlaying(true);
  video.readyState = 1; video.emit('loadedmetadata');
  assert.equal(video.plays, 0);
  video.readyState = 4; video.emit('canplay');
  assert.equal(ready(), 1); assert.equal(video.plays, 1);
  video.emit('seeking'); video.pause(); video.emit('canplay');
  assert.equal(video.plays, 2);
  video.emit('seeking'); session.setPlaying(false); video.emit('canplay');
  video.emit('seeking'); video.emit('canplay');
  assert.equal(video.plays, 2); assert.ok(video.paused);
  session.destroy();
  engines[0].error({ fatal: true }); video.emit('canplay');
  assert.ok(engines[0].destroyed); assert.deepEqual(errors, []);
});

test('iOS prefers inline native HLS and can switch once to MSE when native startup fails', () => {
  const { video, engines, session, errors, url } = hlsFixture({ ios: true });
  assert.equal(video.src, url); assert.equal(engines.length, 0);
  session.setPlaying(true); assert.equal(video.plays, 1);
  video.error = { code: 4 }; video.emit('error');
  assert.equal(engines[0].url, url);
  video.readyState = 3; video.emit('canplay'); assert.equal(video.plays, 2);
  assert.deepEqual(errors, []); session.destroy();
  const onlyNative = hlsFixture({ mse: false });
  assert.equal(onlyNative.video.src, url); onlyNative.session.destroy();
  assert.equal(onlyNative.video.src, '');
  const neither = hlsFixture({ mse: false, native: '' });
  assert.equal(neither.errors.length, 1); neither.session.destroy();
});

test('HLS reports a fatal fragment failure once after startup and keeps signed URLs private', () => {
  const { video, engines, errors, session, url } = hlsFixture();
  video.readyState = 4; video.emit('canplay');
  const failure = { details: 'fragLoadError', type: 'networkError', response: { code: 403, url }, reason: url };
  engines[0].error(failure); assert.deepEqual(errors, []);
  engines[0].error({ ...failure, fatal: true });
  video.error = { code: 2 }; video.emit('error');
  assert.equal(errors.length, 1); assert.match(errors[0], /fragLoadError.*403/);
  assert.doesNotMatch(errors[0], /signature|private/);
  session.destroy();
});

test('HLS bounds startup fallback and decode recovery, including rejected autoplay', async () => {
  const f = hlsFixture();
  f.engines[0].error({ type: 'networkError', fatal: true, details: 'manifestLoadError' });
  assert.equal(f.video.src, f.url); assert.ok(f.engines[0].destroyed);
  f.video.error = { code: 4 }; f.video.emit('error');
  assert.equal(f.engines.length, 1); assert.equal(f.errors.length, 1);
  f.session.destroy();
  const { video, engines, errors, session } = hlsFixture({ native: '' });
  video.play = async () => { throw new DOMException('Tap play', 'NotAllowedError'); };
  video.readyState = 4; session.setPlaying(true); await Promise.resolve();
  video.error = { code: 3 }; video.emit('error');
  assert.ok(engines[0].recovered); assert.deepEqual(errors, []);
  video.emit('error'); assert.equal(errors.length, 1); session.destroy();
});

test('Diagnostics distinguish extraction problems from browser playback failures without leaking signed URLs', () => {
  const { extractionFailure, mediaFailure } = createHarness().load('src/media/diagnostics.ts');
  assert.match(extractionFailure(Error('spawn yt-dlp ENOENT')), /executable path/);
  assert.match(extractionFailure(Error('no supported JavaScript runtime')), /JavaScript runtime/);
  assert.match(extractionFailure(Error('HTTP 403: https://private.test/?secret=token')), /website refused/);
  assert.doesNotMatch(extractionFailure(Error('HTTP 403: https://private.test/?secret=token')), /private\.test|secret=token/);
  assert.match(extractionFailure(Error('ETIMEDOUT')), /network/);
  assert.match(mediaFailure(3), /decode/); assert.match(mediaFailure(4), /unsupported format/);
  assert.match(mediaFailure(2), /Network/);
});

test('Split selection pairs explicit video and audio, including nested requested formats and quality caps', () => {
  assert.deepEqual(pickSplitStreams({ requested_downloads: [{ requested_formats: [video, audio] }] }), { url: video.url, audioUrl: audio.url, mediaKind: 'video' });
  assert.equal(pickSplitStreams({ formats: [video] }), null);
  assert.equal(pickSplitStreams({ formats: [video, audio] }, '480'), null);
  const high = { ...video, height: 1080, url: 'https://media.test/high' };
  assert.equal(pickSplitStreams({ formats: [high, video, audio] }, '720').url, video.url);
  assert.equal(pickSplitStreams({ formats: [high, video, audio] }).url, high.url);
  for (const bad of [{ protocol: 'm3u8_native' }, { protocol: 'http_dash_segments' }, { url: 'file:///secret' }, { url: 'https://media.test/manifest/video.mpd' }, { has_drm: true }]) {
    assert.equal(pickSplitStreams({ formats: [{ ...video, ...bad }, audio] }), null);
  }
});

test('Real resolver prefers combined streams, saves paired URLs and rejects expired mappings', async () => {
  const h = createHarness(), Plugin = h.load('src/main.ts').default;
  const plugin = Object.create(Plugin.prototype), source = 'https://www.youtube.com/watch?v=fixture';
  plugin.settings = { ytdlpQuality: '720' }; plugin.directUrlMap = {};
  assert.deepEqual(chooseFormat(formatMenu({ requested_formats: [video, audio] }, source))?.candidate, { url: video.url, audioUrl: audio.url, mediaKind: 'video' });
  const combined = { ...video, url: 'https://media.test/combined', height: 360, acodec: 'mp4a' };
  assert.equal(chooseFormat(formatMenu({ formats: [video, audio, combined] }, source)).candidate.url, combined.url);
  const late = Math.floor(Date.now() / 1000) + 7200, early = late - 3600;
  const info = { requested_formats: [{ ...video, url: video.url + '?expire=' + late }, { ...audio, url: audio.url + '?expire=' + early }] };
  let args, saved = 0;
  plugin.getNodeChildProcess = () => ({ execFile(_file, received, options, callback) { args = received; assert.equal(options.windowsHide, true); callback(null, JSON.stringify(info), ''); } });
  plugin.saveDirectUrlMapToVault = async () => { saved++; };
  await plugin.resolveAndSaveDirectUrl(source);
  const entry = Object.values(plugin.directUrlMap)[0];
  assert.equal(entry.audioUrl, info.requested_formats[1].url); assert.equal(entry.expiresAt, early * 1000 - 5 * 60 * 1000);
  assert.equal(saved, 1); assert.ok(args.includes('--skip-download')); assert.equal(plugin.getValidDirectUrl(source), entry.directUrl);
  entry.expiresAt = Date.now() - 1; assert.equal(plugin.getValidDirectUrl(source), ''); assert.equal(plugin.getDirectUrlStatus(source).state, 'expired');
  const renewed = { ...entry, directUrl: 'https://media.test/renewed', expiresAt: Date.now() + 3600000, resolvedAt: Date.now() + 1 };
  assert.equal(plugin.pickBetterDirectUrlEntry(source, { ...entry, directUrl: 'https://media.test/old.mp4' }, renewed), renewed);
});

test('Concurrent direct URL requests share a yt-dlp process and mobile never starts one', async () => {
  const h = createHarness(), plugin = Object.create(h.load('src/main.ts').default.prototype);
  const source = 'https://www.youtube.com/watch?v=fixture';
  plugin.settings = {};
  plugin.directUrlMap = {};
  let calls = 0, writes = 0;
  plugin.getNodeChildProcess = () => ({ execFile(_file, _args, _options, done) {
    calls++;
    setImmediate(() => done(null, JSON.stringify({ formats: [video, audio] }), ''));
  } });
  plugin.saveDirectUrlMapToVault = async () => { writes++; };
  await Promise.all([plugin.resolveAndSaveDirectUrl(source), plugin.resolveAndSaveDirectUrl(source)]);
  assert.equal(calls, 1);
  assert.equal(writes, 1);
  await plugin.resolveAndSaveDirectUrl(source);
  assert.equal(calls, 2);
  h.obsidian.Platform.isMobileApp = true;
  await plugin.resolveAndSaveDirectUrl(source);
  assert.equal(calls, 2);
  assert.match(h.notices.at(-1), /desktop/);
  assert.equal(plugin.getValidDirectUrl(source), video.url);
});

test('Format menu filters inaccessible URLs, tracks Bilibili expiry and supports extensionless HLS', () => {
  const source = 'https://www.bilibili.com/video/BV1vL411G7N7/?p=2';
  const deadline = Math.floor(Date.now() / 1000) + 3600;
  const hls = { ...video, url: 'https://media.test/live', acodec: 'mp4a', protocol: 'm3u8_native' };
  const signed = { ...video, url: `${video.url}?deadline=${deadline}` };
  const formats = [hls, signed, signed, audio, { ...video, url: 'https://invalid host' },
    { ...video, url: video.url + '?deadline=100' }, { ...video, url: video.url + '?v=3', has_drm: true }];
  const menu = formatMenu({ formats }, source);
  assert.deepEqual(menu.videos.map(x => x.kind), ['hls', 'split']);
  assert.equal(chooseFormat(menu).candidate.mediaKind, 'hls');
  assert.equal(menu.videos[1].expires, deadline * 1000 - 300000);
  assert.equal(chooseFormat(menu, 1, 99), null);
  menu.audio[0].expires = Date.now() - 1;
  assert.equal(chooseFormat(menu, 1), null);
  assert.equal(formatMenu({ formats: [hls] }, 'https://www.youtube.com/watch?v=fixture').videos.length, 0);
});

test('Bilibili track changes persist only the selected pair, survive refresh by ID and roll back failed writes', async () => {
  const h = createHarness(), plugin = Object.create(h.load('src/main.ts').default.prototype);
  const source = 'https://www.bilibili.com/video/BV1vL411G7N7/?p=2';
  const combined = { ...video, format_id: 'c', url: 'https://media.test/combined', acodec: 'mp4a' };
  const v = { ...video, format_id: 'v' }, a = { ...audio, format_id: 'a', language: 'en' };
  const alt = { ...a, format_id: 'alt', url: 'https://media.test/alt', language: 'de' };
  let formats = [combined, v, a, alt], saved;
  plugin.settings = { ytdlpQuality: '720' };
  plugin.directUrlMap = {};
  plugin.getNodeChildProcess = () => ({ execFile(_file, _args, _options, done) { done(null, JSON.stringify({ formats }), ''); } });
  plugin.saveDirectUrlMapToVault = async () => { saved = JSON.stringify(plugin.directUrlMap); };
  await plugin.resolveAndSaveDirectUrl(source);
  assert.equal(plugin.getValidDirectUrl(source), combined.url);
  assert.equal(plugin.getDirectFormats(source.replace('p=2', 'p=1')), null);
  await plugin.selectDirectFormat(source, v.url, a.url);
  const failed = plugin.getDirectUrlEntry(source);
  await plugin.selectDirectFormat(source, v.url, alt.url);
  await plugin.invalidateDirectUrl(source, [], 'stale failure', failed);
  assert.equal(plugin.getValidDirectUrl(source), v.url);
  assert.equal(plugin.getDirectUrlEntry(source).audioUrl, alt.url);
  assert.doesNotMatch(saved, /media\.test\/(?:combined|audio)/);
  formats = formats.map(f => ({ ...f, url: f.url + '?new=1' }));
  await plugin.resolveAndSaveDirectUrl(source);
  const selected = plugin.getDirectUrlEntry(source);
  assert.equal(selected.directUrl, v.url + '?new=1');
  assert.equal(selected.audioUrl, alt.url + '?new=1');
  const menu = plugin.getDirectFormats(source);
  assert.match(menu.audio[menu.sound].label, /de/);
  await assert.rejects(plugin.selectDirectFormat(source, v.url, alt.url), /Refresh/);
  plugin.saveDirectUrlMapToVault = async () => { throw Error('disk full'); };
  await assert.rejects(plugin.selectDirectFormat(source, formats[0].url), /disk full/);
  assert.equal(plugin.getDirectUrlEntry(source), selected);
  plugin.directFormats.clear();
  assert.equal(plugin.getDirectFormats(source), null);
  assert.equal(plugin.getValidDirectUrl(source), selected.directUrl);
});

test('Legacy Bilibili Cookie preference survives migration and explicit playback overrides take priority', () => {
  const h = createHarness();
  const { restorePluginSettings } = h.load('src/storage/pluginSettings.ts');
  const { bilibiliMode } = h.load('src/media/playback.ts');
  const old = { experimentalBilibiliDirectPlayback: true, bilibiliCookie: 'fixture' };
  assert.equal(restorePluginSettings(null).bilibiliPlayback, 'original');
  assert.equal(restorePluginSettings(old).bilibiliPlayback, 'cookie');
  assert.equal(restorePluginSettings(old).bilibiliCookie, 'fixture');
  assert.equal(restorePluginSettings({ ...old, bilibiliPlayback: 'original' }).bilibiliPlayback, 'original');
  assert.equal(bilibiliMode('cookie'), 'cookie');
  assert.equal(bilibiliMode('cookie', false), 'original');
  assert.equal(bilibiliMode('cookie', true), 'ytdlp');
  assert.equal(bilibiliMode('ytdlp', 'cookie'), 'cookie');
});

test('Bilibili short links expand without credentials, Cookie resolver uses Bilibili APIs only', async () => {
  const h = createHarness(), calls = [];
  const { resolveBilibiliSource } = h.load('src/media/bilibiliResolver.ts');
  let canonical = 'https://www.bilibili.com/video/BV1vL411G7N7/?p=2';
  h.obsidian.requestUrl = async request => {
    calls.push(request);
    if (request.url.startsWith('https://b23.tv')) return { text: `<link rel="canonical" href="${canonical}">` };
    if (request.url.includes('pagelist')) return { json: { code: 0, data: [{ page: 1, cid: 123 }, { page: 2, cid: 456 }] } };
    return { json: { code: 0, data: { durl: [{ url: video.url }] } } };
  };
  const options = { preferDirect: true, cookie: 'fixture' };
  assert.equal((await resolveBilibiliSource(canonical)).type, 'embed');
  assert.equal(calls.length, 0);
  assert.equal((await resolveBilibiliSource('https://b23.tv/test', options)).url, video.url);
  assert.equal(calls[0].headers.Cookie, undefined);
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(r => new URL(r.url).hostname === 'api.bilibili.com' && r.headers.Cookie === 'fixture'));
  assert.match(calls[2].url, /cid=456/);
  canonical = 'https://www.bilibili.com.example.org/video/BV1vL411G7N7/';
  assert.equal((await resolveBilibiliSource('https://b23.tv/test', options)).type, 'embed');
  assert.equal(calls.length, 4);
  assert.equal(calls[3].headers.Cookie, undefined);
});

test('Mobile can switch synced tracks after a failed pair without format metadata or a resolver', async () => {
  const h = createHarness(), plugin = Object.create(h.load('src/main.ts').default.prototype);
  const { playbackTracks } = h.load('src/media/playback.ts');
  h.obsidian.Platform.isMobileApp = true;
  const source = 'https://www.bilibili.com/video/BV1vL411G7N7/';
  const key = plugin.getDirectUrlKey(source), future = Date.now() + 3600000;
  plugin.directUrlMap = { [key]: { directUrl: video.url, audioUrl: audio.url, mediaKind: 'video',
    videoExpiresAt: future, audioExpiresAt: future, expiresAt: future, invalidatedAt: Date.now() } };
  let saved;
  plugin.saveDirectUrlMapToVault = async () => { saved = JSON.stringify(plugin.directUrlMap); };
  const failed = plugin.directUrlMap[key];
  assert.equal(plugin.getDirectFormats(source), null);
  assert.equal(plugin.getTrackMode(source), 'both');
  await plugin.selectTrackMode(source, 'audio');
  plugin.directUrlMap = JSON.parse(saved);
  await plugin.invalidateDirectUrl(source, [], 'stale failure', failed);
  assert.equal(plugin.getValidDirectUrl(source), audio.url);
  assert.deepEqual(playbackTracks(plugin.directUrlMap[key]), { url: audio.url, companion: undefined, audioOnly: true, expiresAt: future });
  plugin.directUrlMap[key].expiresAt = plugin.directUrlMap[key].videoExpiresAt = 1;
  assert.equal(plugin.getValidDirectUrl(source), audio.url);
  await assert.rejects(plugin.selectTrackMode(source, 'both'), /expired/);
  await assert.rejects(plugin.selectTrackMode(source, 'video'), /expired/);
  plugin.directUrlMap[key].videoExpiresAt = future;
  plugin.directUrlMap[key].audioExpiresAt = 1;
  await plugin.selectTrackMode(source, 'video');
  assert.equal(plugin.getValidDirectUrl(source), video.url);
  assert.equal(playbackTracks(plugin.directUrlMap[key]).companion, undefined);
  plugin.directUrlMap[key].audioExpiresAt = future;
  plugin.saveDirectUrlMapToVault = async () => { throw Error('disk full'); };
  await assert.rejects(plugin.selectTrackMode(source, 'audio'), /disk full/);
  assert.equal(plugin.getTrackMode(source), 'video');
});

test('yt-dlp can save a single available audio or video track for a page', async () => {
  const h = createHarness(), plugin = Object.create(h.load('src/main.ts').default.prototype);
  const source = 'https://www.youtube.com/watch?v=fixture';
  plugin.settings = {}; plugin.directUrlMap = {};
  plugin.saveDirectUrlMapToVault = async () => {};
  for (const track of [audio, video]) {
    plugin.getNodeChildProcess = () => ({ execFile(_file, _args, _options, done) { done(null, JSON.stringify({ formats: [track] }), ''); } });
    await plugin.resolveAndSaveDirectUrl(source);
    assert.equal(plugin.getValidDirectUrl(source), track.url);
    assert.match(plugin.getDirectFormats(source).videos[0].label, track === audio ? /Audio only/ : /Video only/);
  }
});

test('Site format preferences match domains, preserve defaults and cap only the video track', () => {
  const h = createHarness();
  const { ytdlpSite, ytdlpArgs, SITE_OPTIONS } = h.load('src/media/ytdlp.ts');
  for (const [host, expected] of Object.entries({
    'youtu.be': 'youtube', 'www.youtube-nocookie.com': 'youtube', 'player.vimeo.com': 'vimeo',
    'www.ted.com': 'ted', 'www.dailymotion.com': 'dailymotion', 'dai.ly': 'dailymotion',
    'clips.twitch.tv': 'twitch', 'x.com': 'social', 'www.instagram.com': 'social',
    'b23.tv': 'bilibili', 'www.bilibili.com': 'bilibili', 'notvimeo.com': 'other',
    'youtube.com.example.org': 'other',
  })) assert.equal(ytdlpSite('https://' + host + '/?url=youtube.com'), expected);
  const base = ['--dump-single-json', '--skip-download', '--no-playlist', '-f'];
  assert.deepEqual(ytdlpArgs('other', 'auto'), [...base,
    'best[ext=mp4][vcodec!=none][acodec!=none]/best[ext=webm][vcodec!=none][acodec!=none]/best[protocol*=m3u8][vcodec!=none]/best[vcodec!=none]']);
  assert.ok(ytdlpArgs('bilibili', '720', true)[4].startsWith('bv[protocol=https]'));
  for (const site of Object.keys(SITE_OPTIONS)) {
    for (const enabled of [false, true]) {
      const args = ytdlpArgs(site, '720', enabled);
      assert.deepEqual(args.slice(0, 4), base);
      for (const fmt of args[4].split('/')) assert.ok(fmt.split('+')[0].endsWith('[height<=720]'));
      assert.deepEqual(ytdlpArgs(site, 'unknown', enabled), ytdlpArgs(site, 'auto', enabled));
    }
  }
  assert.match(ytdlpArgs('youtube', '720', true)[4], /bv\[protocol=https\]\[vcodec\^=avc1\]\[height<=720\]\+ba\[protocol=https\]\[ext=m4a\]\//);
  assert.match(ytdlpArgs('twitch', 'auto', true)[4], /^best\[protocol\*=m3u8\]/);
  const { restorePluginSettings } = h.load('src/storage/pluginSettings.ts');
  assert.deepEqual(restorePluginSettings(null).ytdlpSitePreferences, {});
  const prefs = { twitch: true, vimeo: false };
  assert.deepEqual(restorePluginSettings({ ytdlpSitePreferences: prefs }).ytdlpSitePreferences, prefs);
});

test('Resolve uses the previewed site arguments, honors the selected pair and retries missing formats', async () => {
  const h = createHarness(), Plugin = h.load('src/main.ts').default;
  const { ytdlpArgs, YTDLP_BASE_ARGS } = h.load('src/media/ytdlp.ts');
  const plugin = Object.create(Plugin.prototype);
  plugin.settings = { ytdlpQuality: '720', ytdlpSitePreferences: { youtube: true } };
  const calls = [], saved = [];
  plugin.saveDirectUrlCandidate = async (_, candidate) => saved.push(candidate);
  plugin.getNodeChildProcess = () => ({ execFile(_exe, args, _opts, done) {
    calls.push(args);
    if (calls.length === 2) return done(Error('Requested format is not available'), '', '');
    done(null, JSON.stringify({ requested_formats: [video, audio], formats: [
      { ...video, url: 'https://media.test/other.mp4', acodec: 'mp4a' },
    ] }), '');
  } });
  const yt = 'https://youtu.be/example', vm = 'https://vimeo.com/123';
  await plugin.resolveAndSaveDirectUrl(yt);
  await plugin.resolveAndSaveDirectUrl(vm);
  const bili = 'https://www.bilibili.com/video/BV1vL411G7N7/';
  await plugin.resolveAndSaveDirectUrl(bili);
  assert.deepEqual(calls, [[...ytdlpArgs('youtube', '720', true), yt], [...ytdlpArgs('vimeo', '720'), vm], [...YTDLP_BASE_ARGS, vm], [...ytdlpArgs('bilibili', '720'), bili]]);
  assert.equal(saved[0].audioUrl, audio.url);
  assert.equal(saved[1].url, 'https://media.test/other.mp4');
});

class Media extends EventTarget {
  paused = true; ended = false; seeking = false; currentTime = 0; readyState = 4; playbackRate = 1; volume = 1; muted = false;
  emit(type) { this.dispatchEvent(new Event(type)); }
  async play() { this.paused = false; this.emit('play'); this.emit('playing'); }
  pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('Separate audio follows controls, subtitle seeks, rate, volume, buffering and cleanup', async () => {
  const v = new Media(), a = new Media(), errors = [];
  const dispose = bindSplitAudio(v, a, message => errors.push(message));
  await v.play(); await tick(); assert.equal(a.paused, false);
  v.currentTime = 32.5; v.seeking = true; v.emit('seeking'); assert.equal(a.currentTime, 32.5); assert.equal(a.paused, true);
  v.seeking = false; v.emit('seeked'); await tick(); assert.equal(a.paused, false);
  v.playbackRate = 1.5; v.emit('ratechange'); v.volume = .4; v.muted = true; v.emit('volumechange');
  assert.equal(a.playbackRate, 1.5); assert.equal(a.volume, .4); assert.equal(a.muted, true);
  v.emit('waiting'); assert.equal(a.paused, true); v.emit('playing'); await tick(); assert.equal(a.paused, false);
  a.emit('waiting'); assert.equal(v.paused, true); a.emit('canplay'); await tick(); assert.equal(v.paused, false); assert.equal(a.paused, false);
  v.pause(); assert.equal(a.paused, true);
  await v.play(); await tick(); dispose(); assert.equal(v.paused, true); assert.equal(a.paused, true);
  await v.play(); await tick(); assert.equal(a.paused, true); assert.deepEqual(errors, []);
});
test('Audio failure falls back once and disposed playback promises cannot restart audio', async () => {
  const v = new Media(), a = new Media(), errors = [];
  a.play = async () => { throw new Error('Unsupported stream'); };
  const dispose = bindSplitAudio(v, a, message => errors.push(message));
  await v.play(); await tick(); assert.equal(errors.length, 1); assert.equal(v.paused, true);
  a.emit('error'); assert.equal(errors.length, 1); dispose();
  const nextVideo = new Media(), nextAudio = new Media(); let finish;
  nextAudio.play = () => new Promise(resolve => { finish = () => { nextAudio.paused = false; resolve(); }; });
  const stop = bindSplitAudio(nextVideo, nextAudio, assert.fail);
  await nextVideo.play(); stop(); finish(); await tick(); assert.equal(nextAudio.paused, true);
});
