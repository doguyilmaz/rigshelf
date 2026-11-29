const KEY = 'rigshelf-setup-kit';

/** Carries the kit chosen on the Kits page into the next project setup. */
export function handOffKit(kitId: string): void {
  try {
    sessionStorage.setItem(KEY, kitId);
  } catch {}
}

export function takeKit(): string | undefined {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return value ?? undefined;
  } catch {
    return undefined;
  }
}
