import { MarkdownRenderChild, Notice } from "obsidian";
import { TranscriptTarget, transcriptSeparator } from "../subtitles/transcript";
import { TranscriptBlockData, transcriptBlockPlainText, transcriptBlockParagraphs, createTranscriptTimeline, formatTranscriptTime } from "../subtitles/transcriptBlock";
import { TranscriptPlayback, normalizeTranscriptSource } from "../subtitles/playback";

interface TranscriptBlockOptions {
  playback?: TranscriptPlayback;
  edit?: () => void;
}

export class TranscriptBlock extends MarkdownRenderChild {
  private static nextId = 0;
  constructor(
    containerEl: HTMLElement,
    private readonly data: TranscriptBlockData,
    private readonly seek: (target: TranscriptTarget) => Promise<void>,
    private readonly options: TranscriptBlockOptions = {},
  ) { super(containerEl); }

  onload(): void {
    const doc = this.containerEl.ownerDocument;
    this.containerEl.classList.add("smn-transcript-host");
    const card = doc.createElement("section");
    card.className = "smn-transcript-card";
    card.setAttribute("aria-label", `Transcript: ${this.data.title}`);
    const header = card.appendChild(doc.createElement("div"));
    header.className = "smn-transcript-header";
    const collapse = header.appendChild(doc.createElement("button"));
    collapse.type = "button";
    collapse.className = "smn-transcript-collapse";
    collapse.textContent = "⌄";
    collapse.setAttribute("aria-label", "Collapse transcript");
    collapse.setAttribute("aria-expanded", "true");
    const badge = header.appendChild(doc.createElement("span"));
    badge.className = "smn-transcript-badge";
    badge.textContent = "CC";
    badge.setAttribute("aria-hidden", "true");
    const heading = header.appendChild(doc.createElement("div"));
    heading.className = "smn-transcript-heading";
    const eyebrow = heading.appendChild(doc.createElement("div"));
    eyebrow.className = "smn-transcript-eyebrow";
    eyebrow.textContent = "SUBTITLE READER";
    const title = heading.appendChild(doc.createElement("div"));
    title.className = "smn-transcript-title";
    title.textContent = this.data.title;
    title.title = this.data.title;
    const tools = header.appendChild(doc.createElement("div"));
    tools.className = "smn-transcript-tools";
    const makeButton = (label: string, aria: string): HTMLButtonElement => {
      const button = tools.appendChild(doc.createElement("button"));
      button.type = "button";
      button.className = "smn-transcript-tool";
      button.textContent = label;
      button.setAttribute("aria-label", aria);
      button.title = aria;
      return button;
    };
    const smaller = makeButton("A−", "Decrease transcript font size");
    const larger = makeButton("A+", "Increase transcript font size");
    if (this.options.edit) {
      const edit = makeButton("Layout", "Edit transcript and paragraphs");
      this.registerDomEvent(edit, "click", this.options.edit);
    }
    const copy = makeButton("Copy text", "Copy full transcript");
    copy.classList.add("smn-transcript-copy");

    const content = card.appendChild(doc.createElement("div"));
    content.className = "smn-transcript-body";
    content.id = `smn-transcript-${++TranscriptBlock.nextId}`;
    collapse.setAttribute("aria-controls", content.id);
    this.registerDomEvent(collapse, "click", () => {
      content.hidden = !content.hidden;
      card.classList.toggle("is-collapsed", content.hidden);
      collapse.setAttribute("aria-expanded", String(!content.hidden));
      collapse.setAttribute("aria-label", content.hidden ? "Expand transcript" : "Collapse transcript");
      collapse.textContent = content.hidden ? "›" : "⌄";
    });
    const meta = content.appendChild(doc.createElement("div"));
    meta.className = "smn-transcript-meta";
    const source = meta.appendChild(doc.createElement("button"));
    source.type = "button";
    source.className = "smn-transcript-source";
    source.textContent = `▶ ${this.sourceLabel()}`;
    source.title = `Open media · ${this.data.source}`;
    const count = meta.appendChild(doc.createElement("span"));
    count.className = "smn-transcript-count";
    count.textContent = `${this.data.cues.length} ${this.data.cues.length === 1 ? "cue" : "cues"}`;

    const body = content.appendChild(doc.createElement("div"));
    body.className = "smn-transcript-paragraphs";
    body.setAttribute("aria-label", "Transcript text");
    const cues: HTMLElement[][] = this.data.cues.map(() => []);
    for (const paragraph of transcriptBlockParagraphs(this.data)) {
      const p = body.appendChild(doc.createElement("p"));
      p.className = "smn-transcript-prose";
      let previous = "";
      for (const { cueIndex, text } of paragraph) {
        const separator = transcriptSeparator(previous, text);
        if (separator) p.appendChild(doc.createTextNode(separator));
        // VocabLab intentionally skips text inside anchors and buttons. A plain
        // inline span allows its reading processor to annotate saved words.
        const cue = p.appendChild(doc.createElement("span"));
        cue.className = "smn-transcript-cue";
        cue.textContent = text;
        cue.dataset.smnCue = String(cueIndex);
        cue.tabIndex = 0;
        cue.setAttribute("role", "link");
        cue.title = `Jump to ${formatTranscriptTime(this.data.cues[cueIndex].start)}`;
        cues[cueIndex].push(cue);
        previous = text;
      }
    }

    const footer = content.appendChild(doc.createElement("div"));
    footer.className = "smn-transcript-footer";
    const hint = footer.appendChild(doc.createElement("span"));
    hint.className = "smn-transcript-hint";
    hint.textContent = "Click a sentence to seek · Select text to copy";
    const time = footer.appendChild(doc.createElement("span"));
    time.className = "smn-transcript-position";
    time.setAttribute("role", "status");
    time.setAttribute("aria-live", "polite");
    time.textContent = formatTranscriptTime(this.data.cues[0].start);

    let selectedIndex = -2;
    let live = false;
    const highlight = (index: number, fromPlayback: boolean): void => {
      if (index === selectedIndex && live === fromPlayback) return;
      selectedIndex = index;
      live = fromPlayback;
      cues.forEach((fragments, i) => fragments.forEach((cue) => {
        cue.classList.toggle("is-selected", i === index && !fromPlayback);
        cue.classList.toggle("is-active", i === index && fromPlayback);
        if (i === index) cue.setAttribute("aria-current", "time");
        else cue.removeAttribute("aria-current");
      }));
      hint.textContent = fromPlayback && index >= 0 ? "Now playing · Hover over saved words for vocabulary notes" : "Click a sentence to seek · Select text to copy";
      if (index >= 0) time.textContent = formatTranscriptTime(this.data.cues[index].start);
      else time.textContent = "—";
    };
    if (this.options.playback) {
      const activeAt = createTranscriptTimeline(this.data.cues);
      const sourceKey = normalizeTranscriptSource(this.data.source);
      this.register(this.options.playback.subscribe((state) => {
        const index = state.time != null && state.sources.includes(sourceKey) ? activeAt(state.time) : -1;
        highlight(index, true);
      }));
    }

    let fontSize = 15;
    const resize = (delta: number): void => {
      fontSize = Math.min(22, Math.max(12, fontSize + delta));
      card.style.setProperty("--smn-transcript-font-size", `${fontSize}px`);
      smaller.disabled = fontSize === 12;
      larger.disabled = fontSize === 22;
    };
    this.registerDomEvent(smaller, "click", () => resize(-1));
    this.registerDomEvent(larger, "click", () => resize(1));
    this.registerDomEvent(copy, "click", () => {
      void (async () => {
        try {
          const clipboard = doc.defaultView?.navigator.clipboard;
          if (!clipboard) throw new Error("Clipboard unavailable");
          await clipboard.writeText(transcriptBlockPlainText(this.data));
          copy.textContent = "Copied";
        } catch {
          new Notice("Could not copy the transcript. Select the text and copy it manually.");
        }
      })();
    });
    const jump = async (index: number): Promise<void> => {
      highlight(index, false);
      const cue = this.data.cues[index];
      time.textContent = formatTranscriptTime(cue.start);
      try { await this.seek({ source: this.data.source, time: cue.start }); }
      catch { new Notice("Could not open the media linked to this sentence."); }
    };
    this.registerDomEvent(source, "click", () => { void jump(0); });
    const cueAt = (target: HTMLElement | null): HTMLElement | null => {
      if (target?.closest(".vl-term,a,button,input,textarea,select,[contenteditable=true]")) return null;
      const cue = target?.closest<HTMLElement>("[data-smn-cue]");
      return cue && body.contains(cue) ? cue : null;
    };
    this.registerDomEvent(body, "click", (event: MouseEvent) => {
      const link = cueAt(event.target as HTMLElement | null);
      if (!link || !body.contains(link) || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const selection = doc.getSelection();
      if (selection && !selection.isCollapsed) return;
      const index = Number(link.dataset.smnCue);
      if (Number.isInteger(index) && index >= 0 && index < this.data.cues.length) void jump(index);
    });
    this.registerDomEvent(body, "keydown", (event: KeyboardEvent) => {
      if ((event.key !== "Enter" && event.key !== " ") || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const cue = cueAt(event.target as HTMLElement | null);
      if (!cue) return;
      event.preventDefault();
      event.stopPropagation();
      void jump(Number(cue.dataset.smnCue));
    });
    this.containerEl.appendChild(card);
  }

  private sourceLabel(): string {
    try { return new URL(this.data.source).hostname || this.data.source; }
    catch { return this.data.source.split(/[\\/]/).pop() || this.data.source; }
  }
}
