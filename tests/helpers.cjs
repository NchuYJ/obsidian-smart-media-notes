const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { transformSync } = require('esbuild');

function createHarness() {
  const notices = [];
  const openedModals = [];
  class Component {
    constructor(containerEl) { this.containerEl = containerEl; this.cleanups = []; }
    registerDomEvent(el, type, listener) {
      el.addEventListener(type, listener);
      this.cleanups.push(() => el.removeEventListener(type, listener));
    }
    unload() { this.cleanups.forEach((cleanup) => cleanup()); }
  }
  class TFile {
    constructor(filePath) {
      this.path = filePath;
      this.name = filePath.split('/').pop();
      this.extension = this.name.split('.').pop();
      this.basename = this.name.slice(0, -this.extension.length - 1);
    }
  }
  class Modal extends Component {
    constructor(app) { super(); this.app = app; }
    open() { openedModals.push(this); }
    close() { this.onClose?.(); }
  }
  class FuzzySuggestModal extends Modal {
    setPlaceholder(value) { this.placeholder = value; }
  }
  const obsidian = {
    Plugin: Component, PluginSettingTab: Component, MarkdownRenderChild: Component,
    ItemView: Component, MarkdownView: Component, Modal, FuzzySuggestModal,
    TFile, Platform: { isMobileApp: false },
    Notice: class { constructor(message) { notices.push(message); } },
    normalizePath: (value) => value.replace(/\\/g, '/'),
  };
  const cache = new Map();
  function load(relativePath) {
    const filename = path.resolve(__dirname, '..', relativePath);
    if (cache.has(filename)) return cache.get(filename).exports;
    const compiled = transformSync(fs.readFileSync(filename, 'utf8'), {
      loader: filename.endsWith('.tsx') ? 'tsx' : 'ts', format: 'cjs', target: 'es2018',
    }).code;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.filename = filename;
    mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const nativeRequire = Module.createRequire(filename);
    mod.require = (name) => {
      if (name === 'obsidian') return obsidian;
      if (!name.startsWith('.')) return nativeRequire(name);
      const base = path.resolve(path.dirname(filename), name);
      const resolved = ['.ts', '.tsx', ''].map((ext) => base + ext).find((candidate) => fs.existsSync(candidate));
      return load(path.relative(path.resolve(__dirname, '..'), resolved));
    };
    mod._compile(compiled, filename);
    return mod.exports;
  }
  return { load, obsidian, notices, openedModals };
}

module.exports = { createHarness };
