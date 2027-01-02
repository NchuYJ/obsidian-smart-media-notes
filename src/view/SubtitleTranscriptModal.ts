import { App, Editor, MarkdownView, Modal, Notice } from "obsidian";
import type SmartMediaNotesPlugin from "../main";
import { VaultSubtitleModal } from "./VaultSubtitleModal";

export class SubtitleTranscriptModal extends Modal {
  private readonly source: string;
  private readonly note: MarkdownView | null;
  private readonly notePath: string | undefined;
  private busy = false;

  constructor(app: App, private readonly plugin: SmartMediaNotesPlugin, private readonly editor: Editor) {
    super(app);
    this.source = plugin.getTranscriptSource(editor);
    this.note = plugin.getMarkdownViewForEditor(editor);
    this.notePath = this.note?.file?.path;
  }

  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "Insert subtitle reader" });
    if (!this.source) {
      contentEl.createEl("p", { text: "Add a timestamp-url block to this note, select a media URL/path, or open a media file first." });
      return;
    }
    contentEl.createEl("p", { text: "Choose an SRT / VTT file from your vault or device. Subtitles appear in a dedicated reader card as continuous text. Click any sentence to seek the media." });
    contentEl.createEl("p", { text: `Linked media: ${this.source}`, cls: "smn-subtitle-modal-link" });
    contentEl.createEl("p", {
      text: "Insert a collapsible subtitle reader. Text starts as one paragraph; use Layout to add paragraph breaks. Playback highlights the current sentence.",
    });
    const row = contentEl.createDiv({ cls: "smn-subtitle-import-row" });
    const vaultButton = row.createEl("button", { text: "Choose from vault", cls: "mod-cta" });
    const localButton = row.createEl("button", { text: "Choose from device" });
    const input = contentEl.createEl("input", { type: "file", cls: "smn-hidden-file-input" });
    input.accept = ".srt,.vtt,text/vtt,application/x-subrip";
    localButton.addEventListener("click", () => { if (!this.busy) input.click(); });
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) void this.insert(() => file.text(), file.name);
      input.value = "";
    });
    vaultButton.addEventListener("click", () => {
      if (this.busy) return;
      new VaultSubtitleModal(this.app, (file) => {
        void this.insert(() => this.app.vault.read(file), file.name);
      }).open();
    });
  }

  private async insert(read: () => Promise<string>, name: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.contentEl.querySelectorAll("button").forEach((button) => { button.disabled = true; });
    try {
      const content = await read();
      const noteIsOpen = this.app.workspace.getLeavesOfType("markdown").some((leaf) => leaf.view === this.note);
      if (!noteIsOpen || this.note?.file?.path !== this.notePath || this.note?.editor !== this.editor) {
        new Notice("The original note has changed or closed. Run the insert command again in the intended note.");
        return;
      }
      if (this.plugin.insertSubtitleTranscript(this.editor, content, name, this.source)) this.close();
    } catch (error) {
      console.error("Smart Media Notes: subtitle transcript import failed", error);
      new Notice("Could not read or insert that subtitle file. Please try again.");
    } finally {
      this.busy = false;
      this.contentEl.querySelectorAll("button").forEach((button) => { button.disabled = false; });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
