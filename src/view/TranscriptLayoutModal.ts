import { App, Modal, Notice } from "obsidian";
import { validateTranscriptEdit } from "../subtitles/editTranscript";

export class TranscriptLayoutModal extends Modal {
  constructor(app: App, private readonly source: string, private readonly save: (source: string) => Promise<void>) { super(app); }

  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    this.contentEl.createEl("h2", { text: "Transcript layout" });
    this.contentEl.createEl("p", { text: "Insert a blank line to start a paragraph; a single newline continues the same paragraph. You can also split a sentence into paragraphs. Keep the source and time markers." });
    const input = this.contentEl.createEl("textarea", { cls: "smn-transcript-layout-input" });
    input.value = this.source;
    input.setAttribute("aria-label", "Transcript layout content");
    input.spellcheck = false;
    const actions = this.contentEl.createDiv({ cls: "smn-transcript-layout-actions" });
    const cancel = actions.createEl("button", { text: "Cancel" });
    const save = actions.createEl("button", { text: "Save layout", cls: "mod-cta" });
    cancel.addEventListener("click", () => this.close());
    save.addEventListener("click", () => {
      if (!validateTranscriptEdit(input.value)) {
        new Notice("Invalid transcript format. Keep source and valid [timestamp] markers, and omit the outer code fences.");
        return;
      }
      save.disabled = true;
      cancel.disabled = true;
      input.disabled = true;
      void this.save(input.value).then(() => this.close()).catch((error: unknown) => {
        new Notice(error instanceof Error ? error.message : "Could not save the transcript layout.");
      }).finally(() => { save.disabled = false; cancel.disabled = false; input.disabled = false; });
    });
  }

  onClose(): void { this.contentEl.empty(); }
}
