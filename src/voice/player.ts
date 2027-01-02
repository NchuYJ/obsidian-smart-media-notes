import { MarkdownRenderChild, MarkdownView, Notice, TFile, type MarkdownPostProcessorContext } from 'obsidian';
import type SmartMediaNotesPlugin from '../main';
import { clipBytes, parseVoiceReference } from './database';
import { voiceBlockToRemove } from './markdown';
import { trashUnsharedLegacyVoice } from './references';

function timeLabel(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Edit only the clicked source block, preserving live edits and shared recordings. */
async function removeVoiceNote(plugin: SmartMediaNotesPlugin, reference: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> {
  const file = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
  if (!(file instanceof TFile)) throw new Error('The Markdown note no longer exists.');
  const section = ctx.getSectionInfo(el);
  const views = plugin.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
    .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === file && view.getMode() === 'source');
  if (views.some(view => view.editor.getValue() !== views[0].editor.getValue())) throw new Error('Open editors disagree. Finish editing before deleting this voice note.');
  if (views[0]) {
    const editor = views[0].editor, block = voiceBlockToRemove(editor.getValue(), reference, section);
    editor.replaceRange('', editor.offsetToPos(block.start), editor.offsetToPos(block.end));
  } else await plugin.app.vault.process(file, text => {
    const block = voiceBlockToRemove(text, reference, section);
    return text.slice(0, block.start) + text.slice(block.end);
  });
  if (parseVoiceReference(reference)) plugin.voiceLibrary.onReferenceRemoved?.(reference);
  else if (plugin.settings.voiceDeleteWithMarkdown !== false) await trashUnsharedLegacyVoice(plugin, reference);
}

export function registerVoicePlayer(plugin: SmartMediaNotesPlugin): void {
  plugin.registerMarkdownCodeBlockProcessor('voice-bar', (source, el, ctx) => {
    const reference = source.trim(); if (!reference) return;
    const ref = parseVoiceReference(reference), child = new MarkdownRenderChild(el); ctx.addChild(child);
    // Keep the upstream voice-bar DOM: no native buttons that inherit theme chrome.
    const container = el.createDiv({ cls: 'smn-voice-bar', attr: { role: 'button', tabindex: '0', 'aria-label': 'Play voice note', 'aria-pressed': 'false' } });
    const toggle = container;
    const play = container.createSpan({ cls: 'smn-voice-bar-play', text: '\u25b6', attr: { 'aria-hidden': 'true' } });
    const wave = container.createDiv({ cls: 'smn-voice-bar-wave', attr: { 'aria-hidden': 'true' } });
    const bars = Array.from({ length: 14 }, (_, i) => {
      const bar = wave.createDiv({ cls: 'smn-voice-bar-wave-bar idle' });
      bar.setCssStyles({ height: `${Math.round(2 + Math.abs(Math.sin(i * .85 + 1.5) * 10 + Math.sin(i * 1.7) * 3))}px` });
      return bar;
    });
    const duration = container.createSpan({ cls: 'smn-voice-bar-duration', text: '--:--' });
    const current = container.createSpan({ cls: 'smn-voice-bar-current is-hidden' });
    const remove = container.createSpan({ cls: 'smn-voice-bar-delete', text: '\u00d7', attr: { role: 'button', tabindex: '0', 'aria-label': 'Delete this voice note', title: 'Delete voice recording' } });
    const audio = container.createEl('audio', { cls: 'smn-hidden-audio', attr: { preload: 'metadata' } });
    let url = '', disposed = false, wantsPlay = false, operation = 0, loading: Promise<void> | undefined;
    const finiteDuration = () => Number.isFinite(audio.duration) && audio.duration > 0;
    const playback = (playing: boolean, reset = false) => {
      play.textContent = playing ? '\u23f8' : '\u25b6';
      toggle.setAttribute('aria-label', playing ? 'Pause voice note' : 'Play voice note');
      toggle.setAttribute('aria-pressed', String(playing));
      if (reset) { current.classList.add('is-hidden'); duration.classList.remove('is-hidden'); }
      bars.forEach((bar, i) => {
        const active = !reset && finiteDuration() && i < Math.round(audio.currentTime / audio.duration * bars.length);
        bar.classList.toggle('active', active); bar.classList.toggle('idle', !active);
      });
    };
    const failure = (error: unknown) => {
      container.classList.add('is-error'); toggle.title = String(error);
      toggle.setAttribute('aria-label', 'Voice note unavailable. Click to retry.');
    };
    const loadAudio = (): Promise<void> => {
      if (disposed || audio.getAttribute('src')) return Promise.resolve();
      if (loading) return loading;
      loading = (async () => {
        if (ref) {
          const db = plugin.voiceLibrary.database(ref.path); await db.restore(ref.id);
          const clip = await db.get(ref.id); if (disposed) return;
          if (!clip) throw new Error('Recording is missing from the voice database.');
          url = URL.createObjectURL(new Blob([new Uint8Array(clipBytes(clip)).buffer], { type: clip.mime })); audio.src = url;
        } else {
          const file = plugin.app.vault.getAbstractFileByPath(reference);
          if (!(file instanceof TFile)) throw new Error('Original audio file is missing.');
          audio.src = plugin.app.vault.getResourcePath(file);
        }
        container.classList.remove('is-error'); toggle.removeAttribute('title'); audio.load();
      })().finally(() => { loading = undefined; });
      return loading;
    };
    child.registerDomEvent(toggle, 'click', () => {
      const version = ++operation;
      wantsPlay = !wantsPlay;
      if (!wantsPlay) { toggle.removeAttribute('aria-busy'); audio.pause(); playback(false); return; }
      toggle.setAttribute('aria-busy', 'true');
      void (async () => {
        try {
          await loadAudio(); if (disposed || version !== operation || !wantsPlay) return;
          if (audio.ended) audio.currentTime = 0;
          await audio.play();
          if (disposed || !wantsPlay) audio.pause();
        } catch (error) {
          if (!disposed && version === operation) { wantsPlay = false; playback(false); failure(error); new Notice(String(error)); }
        } finally { if (version === operation) toggle.removeAttribute('aria-busy'); }
      })();
    });
    child.registerDomEvent(audio, 'play', () => { if (!disposed) playback(true); });
    child.registerDomEvent(audio, 'pause', () => { if (!disposed) { wantsPlay = false; playback(false); } });
    child.registerDomEvent(audio, 'ended', () => { wantsPlay = false; playback(false, true); });
    for (const event of ['loadedmetadata', 'durationchange', 'canplay'] as const) child.registerDomEvent(audio, event, () => {
      if (finiteDuration()) duration.textContent = timeLabel(audio.duration);
    });
    child.registerDomEvent(audio, 'timeupdate', () => {
      if (!finiteDuration()) return;
      current.textContent = '-' + timeLabel(audio.duration - audio.currentTime);
      current.classList.remove('is-hidden'); duration.classList.add('is-hidden'); playback(!audio.paused);
    });
    child.registerDomEvent(audio, 'error', () => { wantsPlay = false; playback(false); failure(new Error('Unable to play this recording.')); });
    let removing = false;
    child.registerDomEvent(remove, 'click', event => {
      event.preventDefault(); event.stopPropagation();
      if (removing) return;
      removing = true; remove.setAttribute('aria-disabled', 'true');
      void removeVoiceNote(plugin, reference, el, ctx).then(() => { wantsPlay = false; audio.pause(); })
        .catch(error => { if (!disposed) { removing = false; remove.removeAttribute('aria-disabled'); new Notice(String(error)); } });
    });
    child.registerDomEvent(container, 'keydown', event => {
      if ((event.key === 'Enter' || event.key === ' ') && (event.target === container || event.target === remove)) {
        event.preventDefault(); event.stopPropagation(); (event.target as HTMLElement).click();
      }
    });
    // Only visible players read the database for duration metadata; large notes stay lazy.
    const Observer = el.ownerDocument.defaultView?.IntersectionObserver;
    const preload = () => { void loadAudio().catch(error => { if (!disposed) failure(error); }); };
    const observer = Observer ? new Observer(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); preload(); }
    }) : undefined;
    if (observer) observer.observe(container); else preload();
    child.register(() => {
      disposed = true; operation++; observer?.disconnect(); audio.pause(); audio.removeAttribute('src'); audio.load();
      if (url) URL.revokeObjectURL(url);
    });
  });
}
