import { randomUUID } from 'node:crypto';
import { mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Schema,
  Semaphore,
  TextDiff,
  type Types,
} from 'effect';
import type {
  CheckSummary,
  FileChange,
  ReviewedUpdate,
  UpdateDiff,
  UpdateList,
  UpdatePolicy,
  UpdateReceipt,
} from '../api/schemas';
import { packDirectory, snapshotDigest } from '../core/ingest';
import { readLocalBytes } from '../core/local-files';
import type { Project } from '../core/model';
import { MAX_BUNDLE_BYTES, MAX_TEXT_BYTES, type Source } from '../core/model';
import { assertWritePath, hash, inside, now, safeRelative } from '../core/safety';
import { updatedFolderCount } from '../core/update-receipt';
import {
  githubRepository,
  installerSkips,
  refreshSourceSkills,
  type SkillRefresh,
  setGithubToken,
  skillFolderName,
} from '../core/upstream';
import { Catalog } from './Catalog';
import { Secrets } from './Secrets';
import { updatedSkillsLock } from './skills-lock';
import { listUpdateFolders, type ObservedInstall, resolveUpdateFolders } from './update-folders';
import { lockEvidence, updateGroups } from './update-status';

export type {
  CheckSummary,
  UpdateDiff,
  UpdateList,
  UpdatePolicy,
  UpdateReceipt,
} from '../api/schemas';

export class UpdateError extends Schema.TaggedError<UpdateError>()('UpdateError', {
  message: Schema.String,
}) {}

const defaultPolicy: UpdatePolicy = { id: 'main', mode: 'ask', checkEveryHours: 24, autoKeys: [] };
const MAX_RECEIPTS = 30;
const fail = (message: string) => new UpdateError({ message });
interface ApplyOptions {
  force?: boolean;
  reviewed?: typeof ReviewedUpdate.Type;
}

async function writeAtomic(target: string, bytes: Buffer, executable: boolean): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const temporary = join(dirname(target), `.rigshelf-${randomUUID()}.tmp`);
  await writeFile(temporary, bytes, { mode: executable ? 0o755 : 0o644, flag: 'wx' });
  await rename(temporary, target);
}

async function bytesIfPresent(path: string, limit = MAX_BUNDLE_BYTES) {
  try {
    return await readLocalBytes(path, limit);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function directoryIdentity(path: string) {
  const info = await stat(path);
  return `${info.dev}:${info.ino}`;
}

export class Updates extends Context.Service<
  Updates,
  {
    readonly list: (projectId?: string) => Effect.Effect<UpdateList>;
    readonly check: (sourceIds?: string[]) => Effect.Effect<CheckSummary>;
    readonly diff: (path: string) => Effect.Effect<UpdateDiff, UpdateError>;
    readonly apply: (
      paths: string[],
      options?: ApplyOptions,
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
      const writes = yield* Semaphore.make(1);
      const policy = () =>
        ({ ...defaultPolicy, ...store.get<UpdatePolicy>('update-policy', 'main') }) as UpdatePolicy;
      const groups = () => {
        const entries = store.entries(true);
        const installations = store.installations();
        return updateGroups(
          entries,
          store.sources(),
          installations,
          lockEvidence(store.projects(), installations, entries),
        );
      };
      const installIndex = () => {
        const index = new Map<string, ObservedInstall>();
        for (const group of groups())
          for (const install of group.installs) index.set(install.path, { group, install });
        return index;
      };
      const findInstall = (path: string) => installIndex().get(path);

      const lockWithUpdate = (text: string, folder: string, entryId: string, sourceId?: string) => {
        const entry = store.entry(entryId);
        const source = entry && store.get<Source>('source', sourceId ?? entry.sourceId);
        const refs = entry?.origins?.filter(
          (origin) => origin.sourceId === source?.id && !origin.observedOnly && origin.ref,
        );
        const commit =
          refs?.findLast((origin) => origin.ref === source?.latestRef)?.ref ??
          refs?.at(-1)?.ref ??
          (source?.id === entry?.sourceId ? entry?.upstreamRef : undefined);
        let repository: string | undefined;
        try {
          repository = source ? githubRepository(source) : undefined;
        } catch {}
        return updatedSkillsLock(
          text,
          folder.split('/').at(-1) ?? '',
          folder,
          repository ? { repository, commit } : undefined,
        ).catch(() => undefined);
      };

      /** Brings the project's skills-lock.json entry in step; returns its previous text. */
      const syncLock = async (
        projectPath: string,
        folder: string,
        entryId: string,
        sourceId?: string,
      ) => {
        const path = await assertWritePath(projectPath, 'skills-lock.json');
        const text = (await bytesIfPresent(path, 1024 * 1024))?.toString('utf8');
        if (text === undefined) return undefined;
        const next = await lockWithUpdate(text, folder, entryId, sourceId);
        if (next === undefined || next === text) return undefined;
        if ((await bytesIfPresent(path, 1024 * 1024))?.toString('utf8') !== text)
          throw new Error('The project lock changed during the update.');
        await writeAtomic(path, Buffer.from(next), false);
        return { path, text, afterHash: hash(next) };
      };
      /** True when the latest snapshot only leaves out files the skills CLI skips; review, not auto. */
      const onlyInstallerSkipsDropped = (installedId: string, latestId: string) => {
        const before = store.files(installedId);
        const kept = before.filter((file) => !installerSkips(file.path));
        return (
          kept.length < before.length &&
          snapshotDigest(kept) === snapshotDigest(store.files(latestId))
        );
      };
      const apply = Effect.fn('Updates.apply')(
        function* (paths: string[], options: ApplyOptions = {}) {
          const receipt: Types.DeepMutable<UpdateReceipt> = {
            id: randomUUID(),
            createdAt: now(),
            items: [],
          };
          const index = installIndex();
          const requested = new Set(paths);
          const selectedNames = new Set(paths.map((path) => index.get(path)?.group.name));
          const folders = yield* resolveUpdateFolders(
            [...index.values()].filter(({ group }) => selectedNames.has(group.name)),
          );
          const visited = new Set<string>();
          const installations = new Map(store.installations().map((item) => [item.path, item]));
          const failed: { path: string; error: string }[] = [];
          for (const path of requested) {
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
            const folder = folders.get(path)!;
            if (visited.has(folder.path)) continue;
            visited.add(folder.path);
            if (folder.managed) {
              skip('This folder is managed by its client, a Plugin or rulesync.');
              continue;
            }
            if (folder.conflicting) {
              skip(
                'Linked paths have conflicting inventory. Scan again before updating this folder.',
              );
              continue;
            }
            if (
              options.reviewed &&
              (requested.size !== 1 ||
                options.reviewed.installedId !== install.entryId ||
                options.reviewed.latestId !== group.latestId ||
                options.reviewed.sourceKey !== group.key ||
                options.reviewed.folder !== folder.path)
            ) {
              skip('The selected version or folder changed. Open the comparison again.');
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
            if (install.state === 'unknown' && (!options.force || !options.reviewed)) {
              skip(
                'Only the name matches this source. Compare the versions before choosing a replacement.',
              );
              continue;
            }
            const files = store.files(group.latestId);
            if (!files.some((file) => file.path === 'SKILL.md')) {
              skip(`${group.name}: the latest snapshot has no SKILL.md.`);
              continue;
            }
            const changes: FileChange[] = [];
            const locks = new Map<string, NonNullable<Awaited<ReturnType<typeof syncLock>>>>();
            let identity: string | undefined;
            const projectPath = install.projectId
              ? store.get<Project>('project', install.projectId)?.path
              : undefined;
            const written = yield* Effect.tryPromise({
              try: async () => {
                // Aliased installs resolve to their real folder; it must stay in home or the project.
                const directory = await realpath(install.path);
                if (directory !== folder.path)
                  throw new Error('The selected folder moved. Scan again.');
                if (
                  !inside(homedir(), directory) &&
                  !(projectPath && inside(projectPath, directory))
                )
                  throw new Error('the folder resolves outside your home and project');
                identity = await directoryIdentity(directory);
                if (options.reviewed && options.reviewed.directoryIdentity !== identity)
                  throw new Error('The reviewed folder was replaced. Open the comparison again.');
                const previousFiles = store.files(install.entryId);
                const live = await packDirectory(directory);
                if (snapshotDigest(live.files) !== snapshotDigest(previousFiles))
                  throw new Error(
                    'The installed copy changed since the scan. Scan again and review the diff.',
                  );
                const previous = new Map(previousFiles.map((file) => [file.path, file]));
                const latestPaths = new Set(files.map((file) => file.path));
                for (const file of files) {
                  const target = await assertWritePath(directory, safeRelative(file.path));
                  const before = (await bytesIfPresent(target))?.toString('base64') ?? null;
                  const prior = previous.get(file.path);
                  if (before !== (prior?.content ?? null))
                    throw new Error('A target changed. Scan again and review the diff.');
                  if (before === file.content && prior?.executable === file.executable) continue;
                  await writeAtomic(target, Buffer.from(file.content, 'base64'), file.executable);
                  changes.push({
                    file: file.path,
                    beforeHash: before === null ? null : hash(before),
                    afterHash: hash(file.content),
                  });
                }
                // Files the previous revision shipped and upstream dropped; untouched copies only.
                for (const [file, { content }] of previous) {
                  if (latestPaths.has(file)) continue;
                  const target = await assertWritePath(directory, safeRelative(file));
                  const current = (await bytesIfPresent(target))?.toString('base64');
                  if (current !== content)
                    throw new Error('A target changed. Scan again and review the diff.');
                  await rm(target);
                  changes.push({ file, beforeHash: hash(content), afterHash: null });
                }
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
                  directoryIdentity: identity,
                  entryBefore: install.entryId,
                  entryAfter: install.entryId,
                  changes,
                });
              continue;
            }
            const sameFolder: ObservedInstall['install'][] = [];
            for (const { install: observed } of folder.copies) {
              if (
                (yield* Effect.promise(() => realpath(observed.path).catch(() => undefined))) !==
                folder.path
              ) {
                failed.push({
                  path: observed.path,
                  error: 'The client path moved during the update. Scan again.',
                });
                continue;
              }
              sameFolder.push(observed);
              const project =
                observed.projectId && requested.has(observed.path)
                  ? store.get<Project>('project', observed.projectId)
                  : undefined;
              if (project) {
                const lock = yield* Effect.tryPromise({
                  try: () =>
                    syncLock(project.path, observed.path, group.latestId, group.source?.id),
                  catch: (error) =>
                    fail(
                      error instanceof Error ? error.message : 'Could not update the project lock.',
                    ),
                }).pipe(Effect.result);
                if (lock._tag === 'Failure')
                  failed.push({ path: observed.path, error: lock.failure.message });
                else if (lock.success) locks.set(observed.path, lock.success);
              }
            }
            if (!sameFolder.length && changes.length)
              receipt.items.push({
                path: install.path,
                entryBefore: install.entryId,
                entryAfter: install.entryId,
                directoryIdentity: identity,
                changes,
              });
            store.transaction(() => {
              for (const observed of sameFolder) {
                const installation = installations.get(observed.path);
                if (installation)
                  store.installation({ ...installation, entryId: group.latestId, lastSeen: now() });
                receipt.items.push({
                  path: observed.path,
                  entryBefore: observed.entryId,
                  entryAfter: group.latestId,
                  directoryIdentity: identity,
                  changes: observed === sameFolder[0] ? changes : [],
                  lockBefore: locks.get(observed.path),
                });
              }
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
            store.event(
              'updates.applied',
              `Updated installation folders: ${updatedFolderCount(receipt)}`,
            );
          }
          return receipt;
        },
        Effect.uninterruptible,
        writes.withPermit,
      );

      const check = Effect.fn('Updates.check')(function* (sourceIds?: string[]) {
        setGithubToken(yield* secrets.get('github'));
        const sources = new Map(store.sources().map((source) => [source.id, source]));
        const paths = new Map<string, Set<string>>();
        for (const entry of store.entries(true)) {
          if (entry.kind !== 'skill' || entry.archived) continue;
          for (const origin of entry.origins ?? [
            { sourceId: entry.sourceId, path: entry.upstreamPath },
          ]) {
            if (origin.path === undefined || sources.get(origin.sourceId)?.type !== 'github')
              continue;
            if (sourceIds?.length && !sourceIds.includes(origin.sourceId)) continue;
            const set = paths.get(origin.sourceId) ?? new Set<string>();
            set.add(origin.path ? `${origin.path}/SKILL.md` : 'SKILL.md');
            paths.set(origin.sourceId, set);
          }
        }
        const summary: Types.DeepMutable<CheckSummary> = {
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
                    else
                      summary.failed.push({
                        source: sources.get(sourceId)?.name ?? sourceId,
                        sourceId,
                        scope: 'skill',
                        error: result.error ?? 'Could not refresh this Skill.',
                        item: skillFolderName(result.path),
                      });
                  }
                }),
              ),
              Effect.catch((error) =>
                Effect.sync(() => {
                  summary.failed.push({
                    source: (sources.get(sourceId) as Source | undefined)?.name ?? sourceId,
                    sourceId,
                    scope: 'source',
                    error: error instanceof Error ? error.message : String(error),
                  });
                }),
              ),
            ),
          { concurrency: 3, discard: true },
        );
        const current = policy();
        const candidates = groups()
          .filter((group) => group.kind === 'skill')
          .filter((group) => current.mode === 'auto' || current.autoKeys.includes(group.key))
          .flatMap((group) =>
            group.installs
              .filter(
                (install) =>
                  install.state === 'update' &&
                  !(group.latestId && onlyInstallerSkipsDropped(install.entryId, group.latestId)),
              )
              .map((install) => ({ group, install })),
          );
        const candidateFolders = yield* resolveUpdateFolders(candidates);
        const auto = candidates
          .filter(({ install }) => !candidateFolders.get(install.path)?.managed)
          .map(({ install }) => install.path);
        if (auto.length) {
          const outcome = yield* Effect.exit(apply(auto));
          if (Exit.isFailure(outcome)) {
            const reason = String(Cause.squash(outcome.cause));
            summary.applyFailed = auto.map((path) => ({ path, error: reason }));
          } else {
            const receipt = outcome.value;
            summary.applied = updatedFolderCount(receipt);
            if (receipt.items.length) summary.appliedReceipt = receipt.id;
            if (receipt.failed?.length) summary.applyFailed = [...receipt.failed];
          }
        }
        store.put('update-policy', { ...current, lastCheckAt: summary.at });
        store.put('update-check', { id: 'last', ...summary });
        store.event(
          'updates.checked',
          `${summary.sources} sources, ${summary.imported} new revisions, ${summary.failed.length} could not be checked`,
        );
        return summary;
      });

      return Updates.of({
        list: Effect.fn('Updates.list')(function* (projectId?: string) {
          const inventory = yield* listUpdateFolders(groups(), projectId);
          const lastCheck = store.get<CheckSummary & { id: string }>('update-check', 'last');
          return {
            ...inventory,
            policy: policy(),
            lastCheck,
          };
        }),
        check,
        diff: Effect.fn('Updates.diff')(function* (path: string) {
          const found = findInstall(path);
          if (!found) return yield* fail('Not an installed copy Rigshelf knows.');
          const { group, install } = found;
          if (group.kind !== 'skill' || !group.latestId)
            return yield* fail('No saved Skill revision to compare.');
          const latest = store.files(group.latestId);
          const { folder, identity, packed } = yield* Effect.tryPromise({
            try: async () => {
              const directory = await realpath(path);
              const project = install.projectId
                ? store.get<Project>('project', install.projectId)
                : undefined;
              if (!inside(homedir(), directory) && !(project && inside(project.path, directory)))
                throw new Error();
              const identity = await directoryIdentity(directory);
              const packed = await packDirectory(directory);
              if (
                (await realpath(path)) !== directory ||
                (await directoryIdentity(directory)) !== identity
              )
                throw new Error();
              return { folder: directory, identity, packed };
            },
            catch: () => fail('The installed folder changed or is unavailable. Scan again.'),
          });
          if (snapshotDigest(packed.files) !== install.digest)
            return yield* fail(
              'The folder changed since the scan. Scan again before comparing versions.',
            );
          const installedSkill = packed.files.find((file) => file.path === 'SKILL.md');
          if (
            !installedSkill ||
            Buffer.byteLength(installedSkill.content, 'base64') > MAX_TEXT_BYTES
          )
            return yield* fail(
              'The installed SKILL.md is missing or exceeds the instruction limit.',
            );
          const installedText = Buffer.from(installedSkill.content, 'base64').toString('utf8');
          const latestSkill = latest.find((file) => file.path === 'SKILL.md');
          const latestText = latestSkill
            ? Buffer.from(latestSkill.content, 'base64').toString('utf8')
            : '';
          const targets = new Map(latest.map((file) => [file.path, file]));
          const existing = new Map(packed.files.map((file) => [file.path, file]));
          const files: Types.DeepMutable<UpdateDiff>['files'] = [];
          for (const file of new Set([...targets.keys(), ...existing.keys()])) {
            const current = existing.get(file);
            const next = targets.get(file);
            files.push({
              file,
              status: !next
                ? 'removed'
                : !current
                  ? 'added'
                  : current.content === next.content && current.executable === next.executable
                    ? 'same'
                    : 'changed',
            });
          }
          return {
            path: install.path,
            folder,
            directoryIdentity: identity,
            sourceKey: group.key,
            installedId: install.entryId,
            latestId: group.latestId,
            name: group.name,
            state: install.state,
            files,
            hunks: TextDiff.hunks(TextDiff.lines(installedText, latestText, { maxEdits: 4000 }), {
              context: 3,
            }) as TextDiff.Hunk[],
          };
        }),
        apply,
        undo: Effect.fn('Updates.undo')(
          function* (receiptId: string) {
            const receipt = store.get<UpdateReceipt>('update-receipt', receiptId);
            if (!receipt || receipt.undone) return yield* fail('Nothing to undo for this update.');
            yield* Effect.tryPromise({
              try: async () => {
                // Check the entire receipt before restoring any one copy.
                const locks = new Map<string, string>();
                const installs = new Map(store.installations().map((item) => [item.path, item]));
                for (const item of [...receipt.items].reverse()) {
                  const directory = await realpath(item.path);
                  const installation = installs.get(item.path);
                  const project = installation?.projectId
                    ? store.get<Project>('project', installation.projectId)
                    : undefined;
                  if (
                    !installation ||
                    installation.entryId !== item.entryAfter ||
                    (!inside(homedir(), directory) &&
                      !(project && inside(project.path, directory))) ||
                    (item.directoryIdentity &&
                      item.directoryIdentity !== (await directoryIdentity(directory)))
                  )
                    throw new Error('The installation changed since this update.');
                  const after = new Map(
                    store.files(item.entryAfter).map((file) => [file.path, file]),
                  );
                  for (const change of item.changes) {
                    const target = await assertWritePath(directory, safeRelative(change.file));
                    const current = await bytesIfPresent(target);
                    if (
                      (current === null ? null : hash(current.toString('base64'))) !==
                      change.afterHash
                    )
                      throw new Error('An updated file has since been edited.');
                    const expected = after.get(change.file);
                    if (
                      current &&
                      expected &&
                      item.entryBefore !== item.entryAfter &&
                      Boolean((await stat(target)).mode & 0o111) !== expected.executable
                    )
                      throw new Error('The executable mode of an updated file changed.');
                  }
                  const lock = item.lockBefore;
                  if (lock) {
                    if (
                      !project ||
                      lock.path !== (await assertWritePath(project.path, 'skills-lock.json'))
                    )
                      throw new Error('The project lock location changed.');
                    const current =
                      locks.get(lock.path) ??
                      (await bytesIfPresent(lock.path, 1024 * 1024))?.toString('utf8');
                    const legacyText = lock.afterHash
                      ? undefined
                      : await lockWithUpdate(lock.text, directory, item.entryAfter);
                    if (
                      current === undefined ||
                      (lock.afterHash ? hash(current) !== lock.afterHash : current !== legacyText)
                    )
                      throw new Error('The project lock changed since this update.');
                    locks.set(lock.path, lock.text);
                  }
                }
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
                    await writeAtomic(
                      item.lockBefore.path,
                      Buffer.from(item.lockBefore.text),
                      false,
                    );
              },
              catch: (error) =>
                fail(error instanceof Error ? error.message : 'Could not restore every file.'),
            });
            const installations = new Map(
              store.installations().map((value) => [value.path, value]),
            );
            for (const item of receipt.items) {
              const installation = installations.get(item.path);
              if (installation) store.installation({ ...installation, entryId: item.entryBefore });
            }
            const undone = { ...receipt, undone: true };
            store.put('update-receipt', undone);
            store.event('updates.undone', 'Restored files from the update receipt');
            return undone;
          },
          Effect.uninterruptible,
          writes.withPermit,
        ),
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
