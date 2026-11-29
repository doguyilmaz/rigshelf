import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Context, Effect, Layer, Schema, TextDiff } from 'effect';
import { readLocalBytes } from '../core/local-files';
import type { Project } from '../core/model';
import { MAX_TEXT_BYTES, type Source } from '../core/model';
import { assertWritePath, hash, inside, now, safeRelative } from '../core/safety';
import { githubRepository, refreshSourceSkills, type SkillRefresh } from '../core/upstream';
import { Catalog } from './Catalog';
import { Secrets } from './Secrets';
import { updatedSkillsLock } from './skills-lock';
import {
  groupState,
  type InstallStatus,
  lockEvidence,
  type UpdateGroup,
  updateGroups,
} from './update-status';

export class UpdateError extends Schema.TaggedError<UpdateError>()('UpdateError', {
  message: Schema.String,
}) {}

export interface UpdatePolicy {
  id: 'main';
  /** 'ask' shows updates; 'auto' applies them after each check, never over local edits. */
  mode: 'ask' | 'auto';
  /** Hours between background upstream checks; 0 turns background checks off. */
  checkEveryHours: number;
  /** Group keys (kind:name) that update silently even when mode is 'ask'. */
  autoKeys: string[];
  lastCheckAt?: string;
}

export interface CheckSummary {
  at: string;
  sources: number;
  imported: number;
  unchanged: number;
  failed: { source: string; error: string }[];
  applied: number;
}

export interface UpdateList {
  groups: (UpdateGroup & { state: InstallStatus['state'] })[];
  counts: { update: number; edited: number; current: number };
  policy: UpdatePolicy;
  lastCheck?: CheckSummary;
}

interface FileChange {
  file: string;
  /** Hash of the replaced bytes; null when the file did not exist. */
  beforeHash: string | null;
  afterHash: string | null;
  /** Kept only when the replaced bytes are not in the previous Snapshot (a forced local edit). */
  preimage?: string;
}
export interface UpdateReceipt {
  id: string;
  createdAt: string;
  items: {
    path: string;
    entryBefore: string;
    entryAfter: string;
    changes: FileChange[];
    /** The project's `skills-lock.json` before its entry for this Skill was brought up to date. */
    lockBefore?: { path: string; text: string };
  }[];
  /** Copies that could not be updated; the others in the batch are kept and can be undone. */
  failed?: { path: string; error: string }[];
  undone?: boolean;
}

export interface UpdateDiff {
  path: string;
  name: string;
  state: InstallStatus['state'];
  files: { file: string; status: 'added' | 'changed' | 'same' }[];
  hunks: TextDiff.Hunk[];
}

const defaultPolicy: UpdatePolicy = { id: 'main', mode: 'ask', checkEveryHours: 24, autoKeys: [] };
const MAX_RECEIPTS = 30;
const fail = (message: string) => new UpdateError({ message });

async function writeAtomic(target: string, bytes: Buffer, executable: boolean): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const temporary = join(dirname(target), `.rigshelf-${randomUUID()}.tmp`);
  await writeFile(temporary, bytes, { mode: executable ? 0o755 : 0o644, flag: 'wx' });
  await rename(temporary, target);
}

export class Updates extends Context.Service<
  Updates,
  {
    readonly list: (projectId?: string) => Effect.Effect<UpdateList>;
    readonly check: (sourceIds?: string[]) => Effect.Effect<CheckSummary>;
    readonly diff: (path: string) => Effect.Effect<UpdateDiff, UpdateError>;
    readonly apply: (
      paths: string[],
      options?: { force?: boolean },
    ) => Effect.Effect<UpdateReceipt, UpdateError>;
    readonly undo: (receiptId: string) => Effect.Effect<UpdateReceipt, UpdateError>;
    readonly policy: () => Effect.Effect<UpdatePolicy>;
    readonly setPolicy: (patch: Partial<Omit<UpdatePolicy, 'id'>>) => Effect.Effect<UpdatePolicy>;
    /** Runs a check when the policy interval has elapsed; used by the background schedule. */
    readonly checkIfDue: () => Effect.Effect<CheckSummary | undefined>;
  }
>()('rigshelf/services/Updates') {
  static readonly layer = Layer.effect(
    Updates,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const secrets = yield* Secrets;
      const policy = () =>
        ({ ...defaultPolicy, ...store.get<UpdatePolicy>('update-policy', 'main') }) as UpdatePolicy;
      const groups = () =>
        updateGroups(
          store.entries(true),
          store.sources(),
          store.installations(),
          lockEvidence(store.projects(), store.installations()),
        );
      const installIndex = () => {
        const index = new Map<string, { group: UpdateGroup; install: InstallStatus }>();
        for (const group of groups())
          for (const install of group.installs) index.set(install.path, { group, install });
        return index;
      };
      const findInstall = (path: string) => installIndex().get(path);

      /** Brings the project's skills-lock.json entry in step; returns its previous text. */
      const syncLock = async (projectPath: string, folder: string, entryId: string) => {
        const path = join(projectPath, 'skills-lock.json');
        const text = await readFile(path, 'utf8').catch(() => undefined);
        if (text === undefined) return undefined;
        const entry = store.entry(entryId);
        const source = entry && store.get<Source>('source', entry.sourceId);
        let repository: string | undefined;
        try {
          repository = source ? githubRepository(source) : undefined;
        } catch {}
        const next = await updatedSkillsLock(
          text,
          folder.split('/').at(-1) ?? '',
          folder,
          repository ? { repository, commit: entry?.upstreamRef } : undefined,
        ).catch(() => undefined);
        if (next === undefined) return undefined;
        await writeAtomic(path, Buffer.from(next), false);
        return { path, text };
      };
      const apply = Effect.fn('Updates.apply')(function* (
        paths: string[],
        options: { force?: boolean } = {},
      ) {
        const receipt: UpdateReceipt = { id: randomUUID(), createdAt: now(), items: [] };
        const index = installIndex();
        const installations = new Map(store.installations().map((item) => [item.path, item]));
        const failed: { path: string; error: string }[] = [];
        for (const path of new Set(paths)) {
          const skip = (error: string) => failed.push({ path, error });
          const found = index.get(path);
          if (!found) {
            skip('Not an installed Skill Rigshelf knows.');
            continue;
          }
          const { group, install } = found;
          if (group.kind !== 'skill') {
            skip(`${group.name}: MCP updates go through project setup.`);
            continue;
          }
          if (install.state === 'current') continue;
          if (install.state === 'edited' && !options.force) {
            skip(`${group.name} was edited locally. Review the diff, then confirm.`);
            continue;
          }
          if (!group.latestId) {
            skip(`${group.name} has no upstream revision.`);
            continue;
          }
          const files = store.files(group.latestId);
          if (!files.some((file) => file.path === 'SKILL.md')) {
            skip(`${group.name}: the latest snapshot has no SKILL.md.`);
            continue;
          }
          const changes: FileChange[] = [];
          let lockBefore: { path: string; text: string } | undefined;
          const projectPath = install.projectId
            ? store.get<Project>('project', install.projectId)?.path
            : undefined;
          const written = yield* Effect.tryPromise({
            try: async () => {
              // Aliased installs resolve to their real folder; it must stay in home or the project.
              const directory = await realpath(install.path);
              if (!inside(homedir(), directory) && !(projectPath && inside(projectPath, directory)))
                throw new Error('the folder resolves outside your home and project');
              const previous = new Map(
                store.files(install.entryId).map((file) => [file.path, file.content]),
              );
              const latestPaths = new Set(files.map((file) => file.path));
              for (const file of files) {
                const target = await assertWritePath(directory, safeRelative(file.path));
                const before = await readFile(target)
                  .then((bytes) => bytes.toString('base64'))
                  .catch(() => null);
                if (before === file.content) continue;
                await writeAtomic(target, Buffer.from(file.content, 'base64'), file.executable);
                changes.push({
                  file: file.path,
                  beforeHash: before === null ? null : hash(before),
                  afterHash: hash(file.content),
                  ...(before !== null && before !== previous.get(file.path)
                    ? { preimage: before }
                    : {}),
                });
              }
              // Files the previous revision shipped and upstream dropped; untouched copies only.
              for (const [file, content] of previous) {
                if (latestPaths.has(file)) continue;
                const target = await assertWritePath(directory, safeRelative(file));
                const current = await readFile(target)
                  .then((bytes) => bytes.toString('base64'))
                  .catch(() => null);
                if (current !== content) continue;
                await rm(target);
                changes.push({ file, beforeHash: hash(content), afterHash: null });
              }
              if (projectPath) lockBefore = await syncLock(projectPath, directory, group.latestId);
            },
            catch: (error) =>
              fail(
                `${group.name}: could not write ${install.path}. ${error instanceof Error ? error.message : ''}`,
              ),
          }).pipe(Effect.result);
          if (written._tag === 'Failure') {
            skip(written.failure.message);
            // Files written before the failure stay undoable; the install keeps its old revision.
            if (changes.length)
              receipt.items.push({
                path: install.path,
                entryBefore: install.entryId,
                entryAfter: install.entryId,
                changes,
              });
            continue;
          }
          const installation = installations.get(install.path);
          if (installation)
            store.installation({ ...installation, entryId: group.latestId, lastSeen: now() });
          receipt.items.push({
            path: install.path,
            entryBefore: install.entryId,
            entryAfter: group.latestId,
            changes,
            ...(lockBefore ? { lockBefore } : {}),
          });
        }
        if (failed.length) receipt.failed = failed;

        if (receipt.items.length) {
          store.put('update-receipt', receipt);
          const old = store
            .list<UpdateReceipt>('update-receipt')
            .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
            .slice(MAX_RECEIPTS);
          for (const item of old) store.remove('update-receipt', item.id);
          store.event('updates.applied', `${receipt.items.length} installed copies updated`);
        }
        return receipt;
      });

      const check = Effect.fn('Updates.check')(function* (sourceIds?: string[]) {
        if (!process.env.GITHUB_TOKEN) {
          const token = yield* secrets.get('github');
          if (token) process.env.GITHUB_TOKEN = token;
        }
        const sources = new Map(store.sources().map((source) => [source.id, source]));
        const paths = new Map<string, Set<string>>();
        for (const entry of store.entries(true)) {
          if (entry.kind !== 'skill' || !entry.upstreamPath || entry.archived) continue;
          if (sources.get(entry.sourceId)?.type !== 'github') continue;
          if (sourceIds?.length && !sourceIds.includes(entry.sourceId)) continue;
          const set = paths.get(entry.sourceId) ?? new Set<string>();
          set.add(`${entry.upstreamPath}/SKILL.md`);
          paths.set(entry.sourceId, set);
        }
        const summary: CheckSummary = {
          at: now(),
          sources: paths.size,
          imported: 0,
          unchanged: 0,
          failed: [],
          applied: 0,
        };
        yield* Effect.forEach(
          [...paths],
          ([sourceId, set]) =>
            Effect.tryPromise({
              try: () => refreshSourceSkills(store, sourceId, [...set]),
              catch: (error) => error,
            }).pipe(
              Effect.tap(({ results }) =>
                Effect.sync(() => {
                  for (const result of results as SkillRefresh[]) {
                    if (result.status === 'imported') summary.imported++;
                    else if (result.status === 'unchanged') summary.unchanged++;
                  }
                }),
              ),
              Effect.catch((error) =>
                Effect.sync(() => {
                  summary.failed.push({
                    source: (sources.get(sourceId) as Source | undefined)?.name ?? sourceId,
                    error: error instanceof Error ? error.message : String(error),
                  });
                }),
              ),
            ),
          { concurrency: 3, discard: true },
        );
        const current = policy();
        const auto = groups()
          .filter((group) => group.kind === 'skill')
          .filter((group) => current.mode === 'auto' || current.autoKeys.includes(group.key))
          .flatMap((group) => group.installs.filter((install) => install.state === 'update'))
          .map((install) => install.path);
        if (auto.length) {
          const receipt = yield* apply(auto).pipe(Effect.catch(() => Effect.succeed(undefined)));
          summary.applied = receipt?.items.length ?? 0;
        }
        store.put('update-policy', { ...current, lastCheckAt: summary.at });
        store.put('update-check', { id: 'last', ...summary });
        store.event(
          'updates.checked',
          `${summary.sources} sources, ${summary.imported} new revisions, ${summary.failed.length} failed`,
        );
        return summary;
      });

      return Updates.of({
        list: (projectId?: string) =>
          Effect.sync(() => {
            const all = groups()
              .map((group) =>
                projectId
                  ? {
                      ...group,
                      installs: group.installs.filter((install) => install.projectId === projectId),
                    }
                  : group,
              )
              .filter((group) => group.installs.length)
              .map((group) => ({ ...group, state: groupState(group) }));
            const counts = { update: 0, edited: 0, current: 0 };
            for (const group of all)
              for (const install of group.installs)
                if (install.state in counts) counts[install.state as keyof typeof counts]++;
            const lastCheck = store.get<CheckSummary & { id: string }>('update-check', 'last');
            return {
              groups: all.filter((group) => group.state === 'update' || group.state === 'edited'),
              counts,
              policy: policy(),
              lastCheck,
            };
          }),
        check,
        diff: Effect.fn('Updates.diff')(function* (path: string) {
          const found = findInstall(path);
          if (!found) return yield* fail('Not an installed copy Rigshelf knows.');
          const { group, install } = found;
          const latest = group.latestId ? store.files(group.latestId) : [];
          const installedText = yield* Effect.tryPromise({
            try: () =>
              readLocalBytes(join(install.path, 'SKILL.md'), MAX_TEXT_BYTES).then((bytes) =>
                bytes.toString('utf8'),
              ),
            catch: () => fail('The installed SKILL.md is missing or unreadable.'),
          });
          const latestSkill = latest.find((file) => file.path === 'SKILL.md');
          const latestText = latestSkill
            ? Buffer.from(latestSkill.content, 'base64').toString('utf8')
            : '';
          const files = yield* Effect.promise(() =>
            Promise.all(
              latest.map(async (file) => {
                const current = await readFile(join(install.path, safeRelative(file.path)))
                  .then((bytes) => bytes.toString('base64'))
                  .catch(() => null);
                return {
                  file: file.path,
                  status:
                    current === null
                      ? ('added' as const)
                      : current === file.content
                        ? ('same' as const)
                        : ('changed' as const),
                };
              }),
            ),
          );
          return {
            path: install.path,
            name: group.name,
            state: install.state,
            files,
            hunks: TextDiff.hunks(TextDiff.lines(installedText, latestText, { maxEdits: 4000 }), {
              context: 3,
            }) as TextDiff.Hunk[],
          };
        }),
        apply,
        undo: Effect.fn('Updates.undo')(function* (receiptId: string) {
          const receipt = store.get<UpdateReceipt>('update-receipt', receiptId);
          if (!receipt || receipt.undone) return yield* fail('Nothing to undo for this update.');
          yield* Effect.tryPromise({
            try: async () => {
              for (const item of receipt.items) {
                const directory = await realpath(item.path);
                const previous = new Map(
                  store.files(item.entryBefore).map((file) => [file.path, file]),
                );
                for (const change of item.changes) {
                  const target = await assertWritePath(directory, safeRelative(change.file));
                  if (change.beforeHash === null) {
                    await rm(target, { force: true });
                    continue;
                  }
                  const content = change.preimage ?? previous.get(change.file)?.content;
                  if (content === undefined || hash(content) !== change.beforeHash)
                    throw new Error(`no saved copy of ${change.file}`);
                  await writeAtomic(
                    target,
                    Buffer.from(content, 'base64'),
                    previous.get(change.file)?.executable ?? false,
                  );
                }
              }
              for (const item of [...receipt.items].reverse())
                if (item.lockBefore)
                  await writeAtomic(item.lockBefore.path, Buffer.from(item.lockBefore.text), false);
            },
            catch: () => fail('Could not restore every file. Check the folder permissions.'),
          });
          const installations = new Map(store.installations().map((value) => [value.path, value]));
          for (const item of receipt.items) {
            const installation = installations.get(item.path);
            if (installation) store.installation({ ...installation, entryId: item.entryBefore });
          }
          const undone = { ...receipt, undone: true };
          store.put('update-receipt', undone);
          store.event('updates.undone', `${receipt.items.length} installed copies restored`);
          return undone;
        }),
        policy: () => Effect.sync(policy),
        setPolicy: (patch) =>
          Effect.sync(() => {
            const next: UpdatePolicy = {
              ...policy(),
              ...patch,
              id: 'main',
              checkEveryHours: Math.max(
                0,
                Math.min(24 * 30, patch.checkEveryHours ?? policy().checkEveryHours),
              ),
              autoKeys: [...new Set(patch.autoKeys ?? policy().autoKeys)].slice(0, 500),
            };
            store.put('update-policy', next);
            return next;
          }),
        checkIfDue: () =>
          Effect.suspend(() => {
            const current = policy();
            if (!current.checkEveryHours) return Effect.succeed(undefined);
            const last = Date.parse(current.lastCheckAt ?? '') || 0;
            if (Date.now() - last < current.checkEveryHours * 3_600_000)
              return Effect.succeed(undefined);
            return check();
          }),
      });
    }),
  );
}
