export const ATTACH_KEY = 'rigshelf-assistant-attach';

/** Hands one library item to the Assistant page, which picks it up as an attachment. */
export function attachForAssistant(assetId: string): void {
  try {
    sessionStorage.setItem(ATTACH_KEY, assetId);
  } catch {}
}
