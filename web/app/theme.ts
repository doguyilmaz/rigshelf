import { useSyncExternalStore } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type Accent = 'graphite' | 'cobalt' | 'teal' | 'amber' | 'rose';
export interface Appearance {
  mode: ThemeMode;
  accent: Accent;
  density: 'comfortable' | 'compact';
}
export const accents: Accent[] = ['graphite', 'cobalt', 'teal', 'amber', 'rose'];
const KEY = 'rigshelf-appearance';
const fallback: Appearance = { mode: 'system', accent: 'graphite', density: 'comfortable' };
const listeners = new Set<() => void>();

function read(): Appearance {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Appearance> | null;
    if (!value) return fallback;
    return {
      mode: ['system', 'light', 'dark'].includes(value.mode ?? '') ? value.mode! : fallback.mode,
      accent: accents.includes(value.accent as Accent) ? (value.accent as Accent) : fallback.accent,
      density: value.density === 'compact' ? 'compact' : 'comfortable',
    };
  } catch {
    return fallback;
  }
}

let current = read();

export function applyAppearance(value: Appearance = current): void {
  const root = document.documentElement;
  // Colors swap at once; without this, every transition would fade from the old theme.
  root.classList.add('rs-theme-switching');
  requestAnimationFrame(() =>
    requestAnimationFrame(() => root.classList.remove('rs-theme-switching')),
  );
  if (value.mode === 'system') delete root.dataset.theme;
  else root.dataset.theme = value.mode;
  if (value.accent === 'graphite') delete root.dataset.accent;
  else root.dataset.accent = value.accent;
  root.dataset.density = value.density;
}

export function setAppearance(next: Partial<Appearance>): void {
  current = { ...current, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {}
  applyAppearance(current);
  for (const listener of listeners) listener();
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
