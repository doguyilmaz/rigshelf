import type { Classification } from '../core/taxonomy';

export interface Shelf {
  id: string;
  label: string;
  platforms: string[];
  topics: string[];
}

export const shelves: Shelf[] = [
  { id: 'mobile', label: 'Mobile', platforms: ['mobile', 'ios', 'android'], topics: [] },
  { id: 'web', label: 'Web', platforms: ['web'], topics: [] },
  { id: 'backend', label: 'Backend & API', platforms: ['backend'], topics: ['data', 'auth'] },
  { id: 'desktop', label: 'Desktop', platforms: ['desktop', 'macos'], topics: [] },
  { id: 'design', label: 'Design & UI', platforms: [], topics: ['design', 'accessibility'] },
  { id: 'quality', label: 'Testing & quality', platforms: [], topics: ['testing', 'performance'] },
  { id: 'security', label: 'Security', platforms: [], topics: ['security'] },
  {
    id: 'release',
    label: 'Release & ops',
    platforms: [],
    topics: ['deployment', 'observability', 'payments', 'email'],
  },
  { id: 'ai', label: 'AI & agents', platforms: [], topics: ['ai'] },
  { id: 'workflow', label: 'Workflow & docs', platforms: [], topics: ['workflow'] },
  { id: 'general', label: 'General', platforms: ['general'], topics: [] },
];

const shelfIds = new Set(shelves.map((shelf) => shelf.id));
export const SHELF_TAG = 'shelf:';

export function isShelfId(value: string): boolean {
  return shelfIds.has(value);
}

/** Platform shelves win over topic shelves so a mobile design Skill stays under Mobile. */
export function shelvesFor(classification: Classification, tags: readonly string[]): string[] {
  const manual = tags
    .filter((tag) => tag.startsWith(SHELF_TAG))
    .map((tag) => tag.slice(SHELF_TAG.length))
    .filter(isShelfId);
  if (manual.length) return [...new Set(manual)];
  const result: string[] = [];
  for (const shelf of shelves) {
    if (shelf.id === 'general') continue;
    if (shelf.platforms.some((id) => classification.platforms.includes(id))) result.push(shelf.id);
  }
  for (const shelf of shelves) {
    if (!result.includes(shelf.id) && shelf.topics.some((id) => classification.topics.includes(id)))
      result.push(shelf.id);
  }
  return result.length ? result : ['general'];
}
