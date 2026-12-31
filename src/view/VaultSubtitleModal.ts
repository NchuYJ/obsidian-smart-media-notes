import { App, FuzzySuggestModal, TFile } from "obsidian";

export class VaultSubtitleModal extends FuzzySuggestModal<TFile> {
  constructor(app: App, private readonly choose: (file: TFile) => void) {
    super(app);
    this.setPlaceholder("Search vault subtitles (.srt / .vtt)");
  }

  getItems(): TFile[] {
    return this.app.vault.getFiles()
      .filter((file) => /^(srt|vtt)$/i.test(file.extension))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }

  getItemText(file: TFile): string { return file.path; }

  onChooseItem(file: TFile): void { this.choose(file); }
}
