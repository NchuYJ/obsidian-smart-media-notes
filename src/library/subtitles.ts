import { Modal, Notice } from 'obsidian';
import { createLibrarySection, type LibraryContext } from './ui';

export async function renderSubtitleSection(parent: HTMLElement, context: LibraryContext): Promise<void> {
  const items = await context.plugin.getSubtitleLibraryItems();
  if (!parent.isConnected) return;
  const linkedItems = items.filter((item) => item.status === "linked");
  const unusedItems = items.filter((item) => item.status !== "linked");

  const section = createLibrarySection(parent, 'Subtitles', items.length, context.state);

  if (!items.length) {
    section.createEl("div", {
      cls: "smn-library-section-hint",
      text: "No synced subtitle files found yet. Import subtitles while a media item is open to manage them here.",
    });
    return;
  }

  const renderGroup = (
    title: string,
    groupItems: typeof items,
    emptyText: string,
  ) => {
    const group = section.createEl("div", { cls: "smn-subtitle-group" });
    group.createEl("div", {
      cls: "smn-subtitle-group-title",
      text: `${title} (${groupItems.length})`,
    });
    if (!groupItems.length) {
      group.createEl("div", {
        cls: "smn-library-section-hint small",
        text: emptyText,
      });
      return;
    }

    groupItems.forEach((item) => {
      const row = group.createEl("div", {
        cls: item.status === "linked"
          ? "smn-subtitle-manager-row is-linked"
          : "smn-subtitle-manager-row is-unused",
      });
      const body = row.createEl("div", { cls: "smn-subtitle-manager-body" });
      const titleRow = body.createEl("div", { cls: "smn-subtitle-manager-title-row" });
      titleRow.createEl("span", {
        cls: "smn-subtitle-manager-title",
        text: item.path.split("/").pop() || item.path,
      });
      titleRow.createEl("span", {
        cls: item.status === "linked"
          ? "smn-source-chip"
          : "smn-source-chip is-muted",
        text: item.status === "linked" ? "Linked" : item.exists ? "Unused" : "Missing",
      });
      body.createEl("div", {
        cls: "smn-subtitle-manager-path",
        text: item.path,
      });
      body.createEl("div", {
        cls: "smn-subtitle-manager-meta",
        text: item.status === "linked"
          ? `Mapped to: ${item.labels.slice(0, 3).join(", ")}${item.labels.length > 3 ? "..." : ""}`
          : item.mappedKeys.length
            ? "No current media link uses this subtitle mapping."
            : "No media mapping found for this subtitle file.",
      });

      const deleteBtn = row.createEl("button", {
        cls: "smn-subtitle-manager-delete",
        text: item.exists ? "Delete" : "Remove",
        title: item.exists
          ? "Delete this subtitle file from the vault and remove its mappings"
          : "Remove missing subtitle mappings",
      });
      deleteBtn.addEventListener("click", async (event) => {
        event.stopPropagation();
        const ok = await confirmSubtitleDeletion(context.app, item.path, item.exists);
        if (!ok) return;
        deleteBtn.disabled = true;
        await context.plugin.deleteSubtitleLibraryItem(item.path);
        new Notice(item.exists ? "Subtitle file deleted." : "Subtitle mapping removed.");
        await context.render();
      });
    });
  };

  renderGroup("Linked subtitles", linkedItems, "No subtitle files are currently linked to media.");
  renderGroup("Unused subtitles", unusedItems, "No unused subtitle files found.");
}

function confirmSubtitleDeletion(
  app: LibraryContext["app"],
  path: string,
  exists: boolean,
): Promise<boolean> {
  return new Promise((resolve) => {
    const modal = new SubtitleDeleteConfirmModal(app, path, exists, resolve);
    modal.open();
  });
}

class SubtitleDeleteConfirmModal extends Modal {
  private answered = false;

  constructor(
    app: LibraryContext["app"],
    private path: string,
    private exists: boolean,
    private resolve: (value: boolean) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.addClass('smn-dialog');
    const { contentEl } = this;
    contentEl.addClass("smn-confirm-modal");
    contentEl.createEl("h3", {
      text: this.exists ? "Delete subtitle file?" : "Remove missing subtitle mapping?",
    });
    contentEl.createEl("p", {
      text: this.exists
        ? "This will delete the subtitle file from your vault and remove all Smart Media Notes mappings that point to it."
        : "The subtitle file is already missing from your vault. This will only remove stale Smart Media Notes mappings.",
    });
    contentEl.createEl("p", {
      cls: "smn-confirm-path",
      text: this.path,
    });
    const actions = contentEl.createEl("div", { cls: "smn-confirm-actions" });
    const cancelBtn = actions.createEl("button", {
      cls: "smn-confirm-cancel",
      text: "Cancel",
    });
    const deleteBtn = actions.createEl("button", {
      cls: "smn-confirm-delete",
      text: this.exists ? "Delete subtitle" : "Remove mapping",
    });
    cancelBtn.addEventListener("click", () => this.finish(false));
    deleteBtn.addEventListener("click", () => this.finish(true));
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }

  private finish(value: boolean): void {
    this.answered = true;
    this.resolve(value);
    this.close();
  }
}
