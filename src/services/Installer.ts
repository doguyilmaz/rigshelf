export type { InstallResult, InstallTarget } from '../api/schemas';

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Context, Effect, Layer, Schema, type Types } from 'effect';
import type { InstallResult, InstallTarget } from '../api/schemas';
import type { Project } from '../core/model';
import { adapters } from '../core/providers';
import { assertWritePath, now, safeRelative, slug } from '../core/safety';
import { Catalog } from './Catalog';

export class InstallError extends Schema.TaggedError<InstallError>()('InstallError', {
  message: Schema.String,
}) {}

const globalSkillRoots: Record<string, string> = {
  claude: '.claude/skills',
  codex: '.agents/skills',
  opencode: '.agents/skills',
  antigravity: '.agents/skills',
  kiro: '.kiro/skills',
  grok: '.grok/skills',
};

const fail = (message: string) => new InstallError({ message });
const destinationLocks = new Map<string, Promise<void>>();

async function withDestinationLock<T>(destination: string, run: () => Promise<T>): Promise<T> {
  const key = resolve(destination);
  const previous = destinationLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolveLock) => {
    release = resolveLock;
  });
  const tail = previous.then(() => current);
  destinationLocks.set(key, tail);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (destinationLocks.get(key) === tail) destinationLocks.delete(key);
  }
}

export class Installer extends Context.Service<
  Installer,
  {
    /** Copies a saved Skill into each agent's Skill folder; never overwrites a different copy unless asked. */
    readonly installSkill: (
      entryId: string,
      target: InstallTarget,
      options?: { overwrite?: boolean },
    ) => Effect.Effect<InstallResult, InstallError>;
    /** Writes a Claude/Codex-compatible Plugin folder that bundles saved Skills, under a project. */
    readonly scaffoldPlugin: (input: {
      name: string;
      description: string;
      skills: string[];
      projectId: string;
    }) => Effect.Effect<{ path: string; skills: string[] }, InstallError>;
  }
>()('rigshelf/services/Installer') {
  static readonly layer = Layer.effect(
    Installer,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const scaffoldPlugin = Effect.fn('Installer.scaffoldPlugin')(function* (input: {
        name: string;
        description: string;
        skills: string[];
        projectId: string;
      }) {
        const project = store.get<Project>('project', input.projectId);
        if (!project) return yield* fail('Choose a project for the Plugin.');
        const name = slug(input.name);
        if (!name) return yield* fail('Give the Plugin a name.');
        const entries = input.skills.map(
          (skillName) =>
            store
              .entries()
              .filter((entry) => entry.kind === 'skill' && entry.name === skillName)
              .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0],
        );
        const missing = input.skills.filter((_, index) => !entries[index]);
        if (missing.length) return yield* fail(`Not in your library: ${missing.join(', ')}`);
        const relativeRoot = join('plugins', name);
        const manifest = `${JSON.stringify(
          { name, version: '0.1.0', description: input.description.slice(0, 1024) },
          null,
          2,
        )}\n`;
        const files: { path: string; bytes: Buffer; executable: boolean }[] = [
          { path: '.claude-plugin/plugin.json', bytes: Buffer.from(manifest), executable: false },
          { path: '.codex-plugin/plugin.json', bytes: Buffer.from(manifest), executable: false },
        ];
        for (const entry of entries)
          for (const file of store.files(entry!.id))
            files.push({
              path: join('skills', slug(entry!.name), safeRelative(file.path)),
              bytes: Buffer.from(file.content, 'base64'),
              executable: file.executable,
            });
        yield* Effect.tryPromise({
          try: async () => {
            const existing = await stat(join(project.path, relativeRoot)).then(
              () => true,
              () => false,
            );
            if (existing) throw new Error(`${relativeRoot} already exists`);
            for (const file of files) {
              const path = await assertWritePath(project.path, join(relativeRoot, file.path));
              await mkdir(dirname(path), { recursive: true });
              await writeFile(path, file.bytes, {
                mode: file.executable ? 0o755 : 0o644,
                flag: 'wx',
              });
            }
          },
          catch: (error) =>
            fail(`Could not write the Plugin. ${error instanceof Error ? error.message : ''}`),
        });
        store.event('plugin.scaffolded', `${name} in ${project.name}`);
        return { path: join(project.path, relativeRoot), skills: input.skills };
      }, Effect.uninterruptible);
      return Installer.of({
        scaffoldPlugin,
        installSkill: Effect.fn('Installer.installSkill')(function* (
          entryId,
          target,
          options = {},
        ) {
          const entry = store.entry(entryId);
          if (entry?.kind !== 'skill') return yield* fail('Only Skills can be installed this way.');
          if (!target.agents.length) return yield* fail('Choose at least one agent.');
          const project =
            target.scope === 'project'
              ? store.get<Project>('project', target.projectId ?? '')
              : undefined;
          if (target.scope === 'project' && !project) return yield* fail('Choose a project.');
          const base = project?.path ?? homedir();
          const roots = new Set<string>();
          for (const agent of target.agents) {
            const relative =
              target.scope === 'global'
                ? globalSkillRoots[agent]
                : adapters.find((adapter) => adapter.id === agent)?.skills;
            if (!relative) return yield* fail(`${agent} has no known Skill folder.`);
            roots.add(join(relative, slug(entry.name)));
          }
          const files = store.files(entryId);
          const result: Types.DeepMutable<InstallResult> = {
            written: [],
            unchanged: [],
            conflicts: [],
          };
          yield* Effect.tryPromise({
            try: async () => {
              for (const relativeDirectory of roots) {
                const directory = join(base, relativeDirectory);
                await withDestinationLock(directory, async () => {
                  const resolvedPaths: {
                    file: (typeof files)[number];
                    relativePath: string;
                    path: string;
                  }[] = [];
                  let blocked = false;
                  for (const file of files) {
                    const relativePath = join(relativeDirectory, safeRelative(file.path));
                    const path = await assertWritePath(base, relativePath).catch(() => null);
                    if (!path) {
                      blocked = true;
                      break;
                    }
                    resolvedPaths.push({ file, relativePath, path });
                  }
                  if (blocked) {
                    result.conflicts.push(directory);
                    return;
                  }
                  let anyExisting = false;
                  let allMatch = true;
                  for (const { file, path } of resolvedPaths) {
                    const info = await stat(path).catch(() => null);
                    if (!info) {
                      allMatch = false;
                      continue;
                    }
                    anyExisting = true;
                    const bytes = await readFile(path)
                      .then((value) => value.toString('base64'))
                      .catch(() => null);
                    const exec = Boolean(info.mode & 0o111);
                    if (bytes !== file.content || exec !== file.executable) allMatch = false;
                  }
                  if (anyExisting && allMatch) {
                    result.unchanged.push(directory);
                    return;
                  }
                  if (anyExisting && !options.overwrite) {
                    result.conflicts.push(directory);
                    return;
                  }
                  const createdFiles: string[] = [];
                  let conflictDetected = false;
                  for (const { file, relativePath } of resolvedPaths) {
                    const targetPreview = resolve(base, relativePath);
                    await mkdir(dirname(targetPreview), { recursive: true });
                    const targetPath = await assertWritePath(base, relativePath);
                    const parentDir = dirname(targetPath);
                    const parentBefore = await stat(parentDir);
                    const bytes = Buffer.from(file.content, 'base64');
                    const mode = file.executable ? 0o755 : 0o644;
                    if (!options.overwrite) {
                      try {
                        await writeFile(targetPath, bytes, { mode, flag: 'wx' });
                        const parentAfter = await stat(parentDir);
                        if (
                          parentAfter.dev !== parentBefore.dev ||
                          parentAfter.ino !== parentBefore.ino
                        ) {
                          await unlink(targetPath).catch(() => undefined);
                          throw new Error('Destination parent changed during write.');
                        }
                        createdFiles.push(targetPath);
                      } catch (error) {
                        if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
                          for (const created of createdFiles)
                            await unlink(created).catch(() => undefined);
                          conflictDetected = true;
                          break;
                        }
                        throw error;
                      }
                    } else {
                      const temporary = join(parentDir, `.rigshelf-${randomUUID()}.tmp`);
                      await writeFile(temporary, bytes, { mode, flag: 'wx' });
                      try {
                        const verifiedTarget = await assertWritePath(base, relativePath);
                        const parentAfter = await stat(parentDir);
                        if (
                          verifiedTarget !== targetPath ||
                          parentAfter.dev !== parentBefore.dev ||
                          parentAfter.ino !== parentBefore.ino
                        )
                          throw new Error('Destination parent changed during write.');
                        await rename(temporary, verifiedTarget);
                      } catch (error) {
                        await unlink(temporary).catch(() => undefined);
                        throw error;
                      }
                    }
                  }
                  if (conflictDetected) {
                    result.conflicts.push(directory);
                    return;
                  }
                  await stat(directory);
                  result.written.push(directory);
                });
              }
            },
            catch: (error) =>
              fail(`Could not write the Skill. ${error instanceof Error ? error.message : ''}`),
          });
          for (const path of [...result.written, ...result.unchanged]) {
            const agent = target.agents.find((value) =>
              path.includes(
                target.scope === 'global'
                  ? globalSkillRoots[value]
                  : (adapters.find((adapter) => adapter.id === value)?.skills ?? '\0'),
              ),
            );
            store.installation({
              entryId,
              projectId: project?.id ?? null,
              provider: agent ?? target.agents[0],
              path,
              scope: target.scope,
              lastSeen: now(),
            });
          }
          if (result.written.length)
            store.event('skill.installed', `${entry.name} → ${result.written.length} folders`);
          return result;
        }, Effect.uninterruptible),
      });
    }),
  );
}
