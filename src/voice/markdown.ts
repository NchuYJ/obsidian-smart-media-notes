export interface VoiceBlock { reference: string; start: number; end: number; }
export function voiceBlockToRemove(markdown: string, reference: string, section?: { lineStart: number; lineEnd: number } | null): VoiceBlock {
  const matches = voiceBlocks(markdown).filter(block => block.reference === reference);
  if (matches.length === 1) return matches[0];
  const scoped = section && matches.filter(block => {
    const line = markdown.slice(0, block.start).split('\n').length - 1;
    return line >= section.lineStart && line <= section.lineEnd;
  });
  if (scoped && scoped.length === 1) return scoped[0];
  throw new Error('The voice block changed or appears more than once here. Delete the intended block in the Markdown editor.');
}
/** Only actual voice-bar fences, never a sample inside a larger code fence. */
export function voiceBlocks(markdown: string): VoiceBlock[] {
  const result: VoiceBlock[] = []; let fence = '', width = 0, start = 0, content = '', voice = false, offset = 0;
  while (offset < markdown.length) {
    const newline = markdown.indexOf('\n', offset);
    const end = newline === -1 ? markdown.length : newline + 1;
    const line = markdown.slice(offset, end);
    const marker = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?\n?$/.exec(line);
    if (marker) {
      if (!fence) { fence = marker[1][0]; width = marker[1].length; voice = marker[2].trim() === 'voice-bar'; start = offset; content = ''; }
      else if (fence === marker[1][0] && marker[1].length >= width && !marker[2].trim()) {
        if (voice && content.trim() && !content.trim().includes('\n')) result.push({ reference: content.trim(), start, end });
        fence = ''; voice = false;
      } else if (voice) content += line;
    } else if (fence && voice) content += line;
    offset = end;
  }
  return result;
}

export interface VoiceAsset { path: string; bytes: Uint8Array; }
/** Materialize only referenced clips; archives never contain an entire recording database. */
export async function portableVoiceMarkdown(
  markdown: string,
  load: (reference: string) => Promise<VoiceAsset | undefined>,
  assets: Map<string, VoiceAsset>,
  warnings: string[],
  check: () => void = () => undefined,
): Promise<string> {
  let size = [...assets.values()].reduce((sum, asset) => sum + asset.bytes.byteLength, 0);
  for (const block of voiceBlocks(markdown).reverse()) {
    check();
    let asset = assets.get(block.reference);
    if (!asset) {
      const loaded = await load(block.reference);
      check();
      if (loaded) {
        size += loaded.bytes.byteLength;
        if (size > 128 * 1024 * 1024) throw new Error('Voice resources exceed 128 MiB. Export a smaller book.');
        const filename = loaded.path.split('/').pop()!.replace(/[^\p{L}\p{N}._-]/gu, '_');
        asset = { path: `SMN-Export-Audio/${assets.size + 1}-${filename}`, bytes: loaded.bytes };
        assets.set(block.reference, asset);
      }
    }
    if (!asset) { warnings.push(`Voice recording missing from archive: ${block.reference}`); continue; }
    markdown = markdown.slice(0, block.start) + `![[${asset.path}]]\n` + markdown.slice(block.end);
  }
  return markdown;
}
