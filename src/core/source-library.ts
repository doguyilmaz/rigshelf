import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RecordIdSchema, type Source } from './model';
import { recordPluginRecipe } from './recipes';
import { hash, redact } from './safety';
import type { Store } from './store';
import { checkSource, discoverSourceSkills } from './upstream';

const AddSourceSchema = z
  .object({
    url: z.string().trim().max(4096).optional(),
    input: z.string().trim().max(5000).optional(),
    name: z.string().trim().min(1).max(500).optional(),
    recipe: z.string().max(4096).default(''),
    research: z.boolean().default(true),
  })
  .refine(
    (value) => Boolean(value.url || value.input),
    'Provide a URL, repository, or installation command.',
  );
export type SourceInput = z.input<typeof AddSourceSchema>;
const EditSourceSchema = z.object({
  name: z.string().trim().min(1).max(500),
  url: z.string().max(4096),
  recipe: z.string().max(4096),
  notes: z.string().max(20000),
});
export type SourceEdit = z.input<typeof EditSourceSchema>;
export function validateSourceUrl(value: string): void {
  if (!value) return;
  if (value.length > 4096) throw new Error('Source URL exceeds 4096 characters.');
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some((key) =>
      /token|secret|password|api.?key|authorization/i.test(key),
    )
  )
    throw new Error(
      'Use a public HTTPS source URL without credentials or secret query parameters.',
    );
}
export function previewSource(raw: unknown): Source {
  const value = AddSourceSchema.parse(raw);
  let input = (value.input || value.url || '').trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(input)) input = `https://github.com/${input}`;
  const source = classifyResource(redact(input));
  if (source.recipe.length > 4096) throw new Error('Installation recipe exceeds 4096 characters.');
  validateSourceUrl(source.url);
  if (value.name) source.name = value.name;
  if (value.recipe) {
    source.recipe = redact(value.recipe);
    source.recipeKind = 'explicit';
  }
  source.focusSkill =
    input.match(/^https:\/\/skills\.sh\/[^/]+\/[^/]+\/([^/?#]+)/)?.[1] ||
    input.match(/--skill(?:=|\s+)([\w-]+)/)?.[1];
  return source;
}
export async function addSource(store: Store, raw: unknown): Promise<Source> {
  const value = AddSourceSchema.parse(raw);
  const source = previewSource(value);
  const original = (value.input || value.url || '').trim();
  const input = /^[\w.-]+\/[\w.-]+$/.test(original) ? `https://github.com/${original}` : original;
  const matching = source.url
    ? store
        .sources()
        .find((value) =>
          source.type === 'github' && value.type === 'github'
            ? value.url.toLowerCase() === source.url.toLowerCase()
            : value.url === source.url,
        )
    : undefined;
  if (matching) source.id = matching.id;
  else {
    const baseId = source.id;
    while (
      store.get('source', source.id) &&
      store.get<Source>('source', source.id)?.url !== source.url
    )
      source.id = `${baseId}-${randomUUID()}`;
  }
  const previous = store.get<Source>('source', source.id);
  const notes =
    previous && !previous.notes.includes(input)
      ? `${previous.notes}\n${redact(input)}`
      : previous?.notes || source.notes;
  if (notes.length > 20000)
    throw new Error(
      'Source notes reached their limit. Review the saved notes before adding another reference.',
    );
  store.put(
    'source',
    previous
      ? {
          ...previous,
          ...source,
          name: value.name || previous.name,
          categories: previous.categories || source.categories,
          recipe: value.recipe ? redact(value.recipe) : previous.recipe,
          recipeKind: value.recipe ? 'explicit' : previous.recipeKind,
          status: previous.status,
          checkedAt: previous.checkedAt,
          latestRef: previous.latestRef,
          notes,
        }
      : source,
  );
  const saved = store.get<Source>('source', source.id)!;
  store.event('source.added', saved.name);
  recordPluginRecipe(store, saved);
  if (value.research && source.type === 'github') {
    try {
      await discoverSourceSkills(store, source.id);
    } catch {
      await checkSource(store, source.id);
    }
  } else if (value.research && source.url) await checkSource(store, source.id);
  return store.get<Source>('source', source.id)!;
}
export function editSource(store: Store, id: string, raw: unknown): Source {
  const source = store.get<Source>('source', id);
  if (!source) throw new Error('Source not found');
  const value = EditSourceSchema.parse(raw);
  validateSourceUrl(value.url);
  const changed = value.url !== source.url;
  if (changed && (source.previousUrls?.length || 0) >= 1000)
    throw new Error(
      'Source URL history reached its limit. Export and reconcile the source before changing it again.',
    );
  const next: Source = {
    ...source,
    ...value,
    recipe: redact(value.recipe),
    recipeKind: 'explicit',
    notes: redact(value.notes),
    ...(changed
      ? {
          previousUrls: [
            ...(source.previousUrls || []),
            ...(source.url
              ? [{ url: source.url, checkedAt: source.checkedAt, ref: source.latestRef }]
              : []),
          ],
          status: 'unchecked',
          checkedAt: undefined,
          latestRef: undefined,
          skillCount: undefined,
          repository: undefined,
          focusSkill: undefined,
          type: /^https:\/\/(?:github\.com|skills\.sh)\//.test(value.url)
            ? 'github'
            : source.type === 'local'
              ? 'local'
              : 'resource',
        }
      : {}),
  };
  store.put('source', next);
  recordPluginRecipe(store, next);
  if (changed) store.remove('source-index', id);
  store.event('source.edited', next.name);
  return next;
}

/** Library entries keep their source, so a source in use stays until they are reassigned. */
export function removeSource(store: Store, id: string): { removed: true } {
  RecordIdSchema.parse(id);
  if (store.entries(true).some((entry) => entry.sourceId === id))
    throw new Error('Reassign library entries before removing their source.');
  store.remove('source', id);
  return { removed: true };
}

export interface SourceIndex {
  id: string;
  ref: string;
  skills: { path: string; name: string }[];
  checkedAt: string;
}

export function sourceIndex(store: Store, id: string): SourceIndex | null {
  return store.get<SourceIndex>('source-index', id) ?? null;
}

export function classifyResource(line: string): Source {
  const url = line.match(/https?:\/\/[^\s]+/)?.[0] || '';
  const ownerRepo = url
    .match(/^https:\/\/github\.com\/([^/]+\/[^/#?]+)/)?.[1]
    ?.replace(/\.git$/, '');
  const skillsRepo = url.match(/^https:\/\/skills\.sh\/([^/]+\/[^/#?]+)/)?.[1];
  const recipeRepo = line.match(/(?:skills|add-skill)\s+(?:add\s+)?([\w.-]+\/[\w.-]+)/)?.[1];
  const marketplaceRepo = line.match(/\/plugin marketplace add ([\w.-]+\/[\w.-]+)/)?.[1];
  const repo = ownerRepo || skillsRepo || recipeRepo || marketplaceRepo;
  const explicit = /^(?:bun|bunx|npx|npm|pnpm|yarn|curl|\/plugin)\b/.test(line);
  const type: Source['type'] =
    repo && !url.includes('/status/')
      ? 'github'
      : line.startsWith('/plugin')
        ? 'plugin'
        : url.includes('skills.sh')
          ? 'listing'
          : 'resource';
  const name =
    repo || (url ? new URL(url).hostname + new URL(url).pathname.replace(/\/$/, '') : line);
  const canonicalUrl = repo && type === 'github' ? `https://github.com/${repo}` : url;
  return {
    id:
      repo && type === 'github'
        ? `github-${hash(canonicalUrl.toLowerCase()).slice(0, 20)}`
        : `source-${hash(line).slice(0, 16)}`,
    name: name.slice(0, 500),
    url: canonicalUrl,
    type,
    recipe: explicit
      ? line.replace(/^bunx add-skill /, 'bunx skills add ')
      : type === 'github' && repo && (line.includes('skills.sh') || /skill/i.test(repo))
        ? `bunx skills add ${repo}`
        : '',
    status: 'unchecked',
    recipeKind: explicit ? 'explicit' : 'suggested',
    categories: line.startsWith('/plugin') ? ['plugin'] : undefined,
    notes: line + (line.includes('curl') ? '\nManual recipe; never automatically executed.' : ''),
  };
}
