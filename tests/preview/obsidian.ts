export class MarkdownRenderChild {
  private readonly cleanups: Array<() => void> = [];
  constructor(public readonly containerEl: HTMLElement) {}
  register(cleanup: () => void): void { this.cleanups.push(cleanup); }
  registerDomEvent(el: HTMLElement, type: string, listener: EventListener): void {
    el.addEventListener(type, listener);
    this.cleanups.push(() => el.removeEventListener(type, listener));
  }
  unload(): void { this.cleanups.forEach((cleanup) => cleanup()); }
}

export class Notice {
  constructor(message: string) { console.warn(message); }
}

function enhance(el: HTMLElement): any {
  return Object.assign(el, {
    addClass(name: string) { el.classList.add(name); },
    createEl(tag: string, info: Record<string, string> = {}) {
      const child = enhance(document.createElement(tag));
      if (info.text) child.textContent = info.text;
      if (info.cls) child.className = info.cls;
      el.appendChild(child);
      return child;
    },
    createDiv(info?: Record<string, string>) { return this.createEl('div', info); },
    empty() { el.replaceChildren(); },
  });
}

if (!HTMLElement.prototype.setCssProps) {
  HTMLElement.prototype.setCssProps = function (properties) {
    for (const [key, value] of Object.entries(properties)) this.style.setProperty(key, String(value));
  };
}

export class Modal {
  private overlay = document.createElement('div');
  readonly contentEl = enhance(document.createElement('div'));
  constructor(_app: unknown) { this.overlay.className = 'preview-modal'; this.overlay.appendChild(this.contentEl); }
  open(): void { document.body.appendChild(this.overlay); (this as any).onOpen?.(); }
  close(): void { (this as any).onClose?.(); this.overlay.remove(); }
}
