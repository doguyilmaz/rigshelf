import { lstat, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { HealthIssue, SkillProblem } from '../api/schemas';
import type { DocumentLocation, Entry, Installation, Project } from '../core/model';
import { copyBlocker, hasGlobalCopy } from '../core/redundant-copies';

export type { HealthIssue, HealthKind, SkillProblem } from '../api/schemas';

export interface HealthInput {
  entries: Omit<Entry, 'body'>[];
  installations: Installation[];
  projects: Project[];
  globalFiles: DocumentLocation[];
}

/** Always-loaded instruction files above this size cost noticeable context in every session. */
export const LARGE_INSTRUCTIONS_BYTES = 40 * 1024;
const MAX_FOLDERS = 2000;
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALWAYS_LOADED = new Set(['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'CLAUDE.local.md']);

const tracked = (item: Installation) => item.storage !== 'plugin-cache' && !item.plugin;

/** Checks that need only the catalog. */
export function catalogHealth(input: HealthInput): HealthIssue[] {
  const entries = new Map(input.entries.map((entry) => [entry.id, entry]));
  const skills = input.installations.filter(
    (item) => tracked(item) && entries.get(item.entryId)?.kind === 'skill',
  );
  const issues: HealthIssue[] = [];
  const byName = new Map<string, Installation[]>();
  const byEntry = new Map<string, Installation[]>();
  for (const item of skills) {
    const name = basename(item.path);
    if (!byName.has(name)) byName.set(name, []);
    if (!byEntry.has(item.entryId)) byEntry.set(item.entryId, []);
    byName.get(name)!.push(item);
    byEntry.get(item.entryId)!.push(item);
  }
  for (const [name, items] of byName) {
    const digest = (item: Installation) => entries.get(item.entryId)?.digest;
    for (const global of items.filter((item) => item.scope === 'global'))
      for (const local of items.filter(
        (item) => item.scope === 'project' && item.provider === global.provider,
      )) {
        const same = digest(local) === digest(global);
        issues.push({
          id: `redundant:${local.path}`,
          kind: same ? 'redundant' : 'drift',
          level: same ? 'info' : 'warn',
          name,
          detail: same
            ? 'Installed globally and in this project with the same content; the project copy is redundant.'
            : 'The project copy differs from the global one with the same name; agents see two versions.',
          paths: [local.path, global.path],
          projectId: local.projectId ?? undefined,
        });
      }
    const perProject = new Map<string, Installation[]>();
    for (const item of items.filter((value) => value.scope === 'project' && value.projectId))
      perProject.set(item.projectId!, [...(perProject.get(item.projectId!) ?? []), item]);
    for (const [projectId, copies] of perProject) {
      const digests = new Set(copies.map(digest));
      if (copies.length > 1 && digests.size > 1)
        issues.push({
          id: `drift:${projectId}:${name}`,
          kind: 'drift',
          level: 'warn',
          name,
          detail: `${copies.length} copies for different agents in this project no longer match.`,
          paths: copies.map((item) => item.path),
          projectId,
          facts: { copies: copies.length },
        });
    }
  }
  for (const entry of input.entries) {
    const copies = byEntry.get(entry.id);
    if (entry.kind !== 'skill' || !copies) continue;
    const folders = [...new Set(copies.map((item) => basename(item.path)))];
    const problems = [
      folders.some((folder) => !SKILL_NAME.test(folder) || folder.length > 64) && 'folder-name',
      !entry.description.trim() && 'no-description',
      entry.description.length > 1024 && 'long-description',
    ].filter(Boolean) as SkillProblem[];
    const wording: Record<SkillProblem, string> = {
      'folder-name': 'its folder name is not 1–64 lowercase letters, digits and hyphens',
      'no-description': 'it has no description, so agents cannot tell when to use it',
      'long-description': 'its description is longer than 1,024 characters',
    };
    if (problems.length)
      issues.push({
        id: `invalid:${entry.id}`,
        kind: 'invalid-skill',
        level: 'warn',
        name: entry.name,
        detail: `Some agents may skip this Skill: ${problems.map((problem) => wording[problem]).join('; ')}.`,
        facts: { problems },
        paths: copies.map((item) => item.path),
      });
  }
  return issues;
}

/** Checks that read the file system: dangling links and oversized always-loaded files. */
export async function fileHealth(input: HealthInput): Promise<HealthIssue[]> {
  const issues: HealthIssue[] = [];
  const folders = [
    ...new Set(input.installations.filter(tracked).map((item) => dirname(item.path))),
  ];
  const projectOf = new Map(
    input.installations.map((item) => [dirname(item.path), item.projectId]),
  );
  for (const folder of folders.slice(0, MAX_FOLDERS)) {
    const names = await readdir(folder).catch(() => [] as string[]);
    for (const name of names) {
      const path = join(folder, name);
      const info = await lstat(path).catch(() => undefined);
      if (!info?.isSymbolicLink()) continue;
      if (
        await stat(path).then(
          () => true,
          () => false,
        )
      )
        continue;
      issues.push({
        id: `broken:${path}`,
        kind: 'broken-link',
        level: 'warn',
        name,
        detail: 'This link points to a folder that no longer exists; agents fail to load it.',
        paths: [path],
        projectId: projectOf.get(folder) ?? undefined,
      });
    }
  }
  const documents = [
    ...input.globalFiles.map((file) => ({ file, projectId: undefined as string | undefined })),
    ...input.projects.flatMap((project) =>
      [...(project.documentLocations ?? []), ...(project.aiFileLocations ?? [])].map((file) => ({
        file,
        projectId: project.id,
      })),
    ),
  ].filter(({ file }) => ALWAYS_LOADED.has(basename(file.sourcePath)));
  const seen = new Set<string>();
  for (const { file, projectId } of documents) {
    if (seen.has(file.canonicalPath)) continue;
    seen.add(file.canonicalPath);
    const size = await stat(file.sourcePath).then(
      (info) => info.size,
      () => 0,
    );
    if (size > LARGE_INSTRUCTIONS_BYTES)
      issues.push({
        id: `large:${file.canonicalPath}`,
        kind: 'large-instructions',
        level: 'info',
        name: basename(file.sourcePath),
        detail: `${Math.round(size / 1024)} KB is loaded into every session (about ${Math.round(size / 4 / 1000)}k tokens). Move rarely needed parts into Skills.`,
        paths: [file.sourcePath],
        projectId,
        facts: { bytes: size },
      });
  }
  return issues;
}

async function removable(
  installations: Installation[],
  projectId: string,
  path: string,
): Promise<boolean> {
  const local = installations.find((item) => item.path === path && item.projectId === projectId);
  return Boolean(
    local &&
      !(await copyBlocker(installations, projectId, path)) &&
      (await hasGlobalCopy(installations, local)),
  );
}

async function markRemovable(issues: HealthIssue[], input: HealthInput): Promise<HealthIssue[]> {
  return Promise.all(
    issues.map(async (issue) =>
      issue.kind === 'redundant' && issue.projectId && issue.paths[0]
        ? {
            ...issue,
            removable: await removable(input.installations, issue.projectId, issue.paths[0]),
          }
        : issue,
    ),
  );
}

export async function setupHealth(input: HealthInput): Promise<HealthIssue[]> {
  const order: Record<HealthIssue['level'], number> = { warn: 0, info: 1 };
  return [...(await markRemovable(catalogHealth(input), input)), ...(await fileHealth(input))].sort(
    (left, right) => order[left.level] - order[right.level] || left.name.localeCompare(right.name),
  );
}
