export type { InstallResult, InstallTarget } from '../api/schemas';

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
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
                const linked = await assertWritePath(
                  base,
                  join(relativeDirectory, 'SKILL.md'),
                ).then(
                  () => false,
                  () => true,
                );
                if (linked) {
                  result.conflicts.push(directory);
                  continue;
                }
                const current = await readFile(join(directory, 'SKILL.md'))
                  .then((bytes) => bytes.toString('base64'))
                  .catch(() => null);
                const skill = files.find((file) => file.path === 'SKILL.md');
                if (current !== null && current === skill?.content) {
                  result.unchanged.push(directory);
                  continue;
                }
                if (current !== null && !options.overwrite) {
                  result.conflicts.push(directory);
                  continue;
                }
                for (const file of files) {
                  const path = await assertWritePath(
                    base,
                    join(relativeDirectory, safeRelative(file.path)),
                  );
                  await mkdir(dirname(path), { recursive: true });
                  const temporary = join(dirname(path), `.rigshelf-${randomUUID()}.tmp`);
                  await writeFile(temporary, Buffer.from(file.content, 'base64'), {
                    mode: file.executable ? 0o755 : 0o644,
                    flag: 'wx',
                  });
                  await rename(temporary, path);
                }
                await stat(directory);
                result.written.push(directory);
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
