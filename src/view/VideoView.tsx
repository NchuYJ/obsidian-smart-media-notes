import { ItemView, WorkspaceLeaf } from "obsidian";
import React from "react";
import { createRoot, Root } from "react-dom/client";
import VideoContainer, { type VideoContainerProps } from "./VideoContainer";

export const VIDEO_VIEW = "video-view";

export interface VideoEphemeralState extends VideoContainerProps {
  saveTimeOnUnload: () => Promise<void>;
}

export class VideoView extends ItemView {
  root: Root;
  saveTimeOnUnload: () => Promise<void> = () => Promise.resolve();
  currentEphemeralState?: VideoEphemeralState;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    this.root = createRoot(this.containerEl.children[1]);
  }

  getViewType(): string {
    return VIDEO_VIEW;
  }

  getDisplayText(): string {
    return "Smart Media Notes";
  }

  getIcon(): string {
    return "video";
  }

  setEphemeralState(state: VideoEphemeralState): void {
    this.currentEphemeralState = state;
    const { saveTimeOnUnload, ...props } = state;
    this.saveTimeOnUnload = saveTimeOnUnload;
    this.root.render(React.createElement(VideoContainer, {
      ...props, key: `${state.url}:${state.audioUrl ?? ''}:${state.start}`,
    }));
  }

  async onClose(): Promise<void> {
    if (this.saveTimeOnUnload) await this.saveTimeOnUnload();
    this.root.unmount();
  }
}
