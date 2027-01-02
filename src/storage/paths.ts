export const DEFAULT_NOTE_ATTACHMENTS = 'Attachments/Smart Media Notes';
export function generalVoiceDatabasePath(settings: { recordingsFolder?: string }): string {
  return `${noteAttachmentFolder(settings.recordingsFolder || DEFAULT_NOTE_ATTACHMENTS + '/voice')}/smn-voice.db`;
}
export function noteAttachmentFolder(value: string): string {
  const path = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!path || path.split('/').some(part => !part || part.startsWith('.') || /[. ]$/.test(part) || /[<>:"|?*\x00-\x1f]/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('Enter a normal vault folder path without . or .. segments.');
  return path;
}
