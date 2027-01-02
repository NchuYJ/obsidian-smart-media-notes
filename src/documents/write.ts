import { TFile } from 'obsidian';
import type { Vault } from 'obsidian';
import type { BookPlan } from './types';
import { vaultPath } from './types';

export async function uniqueBookFolder(vault: Vault, requested: string): Promise<string> {
  let folder = requested, number = 2;
  while (await vault.adapter.exists(folder)) folder = `${requested} (${number++})`;
  return folder;
}

export async function writeBook(vault: Vault, plan: BookPlan, signal: AbortSignal, progress?: (written: number, total: number) => void): Promise<void> {
  const root = vaultPath(plan.root);
  const paths = new Set<string>();
  for (const output of plan.files) {
    if (!output.path.startsWith(root + '/') || output.path.split('/').some(part => !part || part === '..' || part === '.') || paths.has(output.path)) throw new Error('Invalid or duplicate import destination.');
    paths.add(output.path);
  }
  const created: Array<{ file: TFile; path: string; mtime: number | undefined; data: string | Uint8Array }> = [];
  const folders: string[] = [];
  try {
    if (await vault.adapter.exists(root)) throw new Error(`Destination already exists: ${root}. Preview again.`);
    for (const output of plan.files) {
      if (signal.aborted) throw new Error('Import cancelled.');
      if (await vault.adapter.exists(output.path)) throw new Error(`Destination already exists: ${output.path}. Preview again.`);
      const parts = output.path.split('/').slice(0, -1);
      for (let i = 1; i <= parts.length; i++) {
        const path = parts.slice(0, i).join('/');
        if (!await vault.adapter.exists(path)) { await vault.createFolder(path); folders.push(path); }
      }
      const file = typeof output.data === 'string' ? await vault.create(output.path, output.data)
        : await vault.createBinary(output.path, new Uint8Array(output.data).buffer);
      created.push({ file, path: file.path, mtime: file.stat?.mtime, data: output.data });
      progress?.(created.length, plan.files.length);
    }
    if (signal.aborted) throw new Error('Import cancelled.');
  } catch (error) {
    for (const { file, path, mtime, data } of created.reverse()) {
      try {
        if (file.path !== path || file.stat?.mtime !== mtime) continue;
        const same = typeof data === 'string' ? await vault.read(file) === data : equal(new Uint8Array(await vault.readBinary(file)), data);
        if (same) await vault.delete(file);
      } catch { /* Preserve output that another editor or sync changed. */ }
    }
    for (const path of folders.reverse()) {
      try {
        const folder = vault.getAbstractFileByPath(path);
        const listing = await vault.adapter.list(path);
        if (folder && !listing.files.length && !listing.folders.length) await vault.delete(folder);
      } catch { /* Keep nonempty directories. */ }
    }
    throw error;
  }
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
