import { MarkdownRenderChild } from "obsidian";
import { formatSecondsAsTimestamp } from "../utils";
import { parseTranscriptLink, TRANSCRIPT_LINK_PREFIX, TranscriptTarget } from "../subtitles/transcript";

export class TranscriptLinks extends MarkdownRenderChild {
  constructor(containerEl: HTMLElement, private readonly seek: (target: TranscriptTarget) => Promise<void>) {
    super(containerEl);
  }

  onload(): void {
    this.containerEl.querySelectorAll<HTMLAnchorElement>(`a[href^="${TRANSCRIPT_LINK_PREFIX}"]`).forEach((link) => {
      const target = parseTranscriptLink(link.getAttribute("href") || "");
      if (!target) return;
      link.classList.add("smn-transcript-link");
      link.title = `Jump to ${formatSecondsAsTimestamp(target.time)} · ${target.source}`;
      this.registerDomEvent(link, "click", (event: MouseEvent) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        // Selecting subtitle text for copying must not seek playback.
        const selection = link.ownerDocument.getSelection();
        event.preventDefault();
        event.stopPropagation();
        if (selection && !selection.isCollapsed) return;
        void this.seek(target);
      });
    });
  }
}
