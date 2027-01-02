/** Shared timestamp / annotation subhead syntax: #Title or # Title. */
export function noteSubhead(line: string): string | undefined {
  return /^#{1,6}\s*(.+)$/.exec(line.trim())?.[1].trim();
}
