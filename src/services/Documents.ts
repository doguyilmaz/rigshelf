export type { DocumentBackup, DocumentContent } from '../api/schemas';

import { randomUUID } from 'node:crypto';
import { mkdir, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Context, Effect, Layer, Schema } from 'effect';
import type { DocumentBackup, DocumentContent } from '../api/schemas';
import { readLocalBytes } from '../core/local-files';
import type { DocumentLocation, Project } from '../core/model';
import { MAX_TEXT_BYTES } from '../core/model';
import { assertWritePath, hash, now, redact, scanText } from '../core/safety';
import { Assets } from './Assets';
import { Catalog } from './Catalog';

export class DocumentError extends Schema.TaggedError<DocumentError>()('DocumentError', {
  message: Schema.String,
}) {}

const MAX_BACKUPS_PER_FILE = 20;
const copyableKinds = new Set(['agent', 'command', 'rule', 'instruction', 'memory']);
/** Where each agent keeps project-level files, for copying from a global location. */
const projectFolders: Record<string, string> = {
  claude: '.claude',
  codex: '.codex',
  kiro: '.kiro',
  opencode: '.opencode',
  cursor: '.cursor',
  gemini: '.gemini',
  grok: '.grok',
  agents: '.agents',
  antigravity: '.agents',
};

const fail = (message: string) => new DocumentError({ message });

/** Re-validates that the inventoried file still lives where discovery saw it. */
const verifiedTarget = Effect.fnUntraced(function* (location: DocumentLocation) {
  return yield* Effect.tryPromise({
    try: async () => {
      const root = await realpath(location.root);
      const info = await stat(root);
      const target = await realpath(location.sourcePath);
      if (
        root !== location.root ||
        `${info.dev}:${info.ino}` !== location.rootIdentity ||
        target !== location.canonicalPath
      )
        throw new Error('changed');
      return target;
    },
    catch: () => fail('This file moved or changed since the last scan. Scan again, then retry.'),
  });
});

export class Documents extends Context.Service<
  Documents,
  {
    readonly digest: (assetId: string) => Effect.Effect<string, DocumentError>;
    readonly read: (assetId: string) => Effect.Effect<DocumentContent, DocumentError>;
    readonly save: (
      assetId: string,
      content: string,
      digest: string,
    ) => Effect.Effect<DocumentContent, DocumentError>;
    readonly backups: (assetId: string) => Effect.Effect<Omit<DocumentBackup, 'content'>[]>;
    readonly restore: (backupId: string) => Effect.Effect<DocumentContent, DocumentError>;
    /** Copies an agent, command, rule, instruction or memory file into another project. */
    readonly copyToProject: (
      assetId: string,
      projectId: string,
      overwrite: boolean,
    ) => Effect.Effect<{ path: string; replaced: boolean }, DocumentError>;
  }
>()('rigshelf/services/Documents') {
  static readonly layer = Layer.effect(
    Documents,
    Effect.gen(function* () {
      const assets = yield* Assets;
      const { store } = yield* Catalog;

      const locate = Effect.fnUntraced(function* (assetId: string) {
        const asset = yield* assets.indexed(assetId);
        if (!asset?.location) return yield* fail('This item is not a file Rigshelf has scanned.');
        return { asset, location: asset.location };
      });

      const load = Effect.fnUntraced(function* (assetId: string) {
        const { location } = yield* locate(assetId);
        const target = yield* verifiedTarget(location);
        const bytes = yield* Effect.tryPromise({
          try: () => readLocalBytes(target, MAX_TEXT_BYTES),
          catch: () => fail('The file is unreadable or larger than 512 KiB.'),
        });
        return { location, target, bytes, raw: bytes.toString('utf8') };
      });

      const view = (assetId: string, location: DocumentLocation, raw: string): DocumentContent => {
        const content = redact(raw);
        return {
          id: assetId,
          path: location.path,
          content,
          digest: hash(raw),
          redacted: content !== raw,
          editable: content === raw && location.kind !== 'plugin',
          kind: location.kind,
          provider: location.provider,
          scope: location.scope,
        };
      };

      const backupsOf = (assetId: string) =>
        store
          .list<DocumentBackup>('document-backup')
          .filter((backup) => backup.assetId === assetId)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

      const write = Effect.fnUntraced(function* (
        assetId: string,
        target: string,
        location: DocumentLocation,
        previous: string,
        next: string,
      ) {
        if (Buffer.byteLength(next, 'utf8') > MAX_TEXT_BYTES)
          return yield* fail('The text is larger than 512 KiB.');
        if (scanText(next, location.relativePath).some((finding) => finding.level === 'block'))
          return yield* fail(
            'The text looks like it contains a credential. Remove it and save again.',
          );
        const backup: DocumentBackup = {
          id: randomUUID(),
          assetId,
          path: location.path,
          content: previous,
          digest: hash(previous),
          createdAt: now(),
        };
        store.put('document-backup', backup);
        for (const old of backupsOf(assetId).slice(MAX_BACKUPS_PER_FILE))
          store.remove('document-backup', old.id);
        yield* Effect.tryPromise({
          try: async () => {
            const temporary = join(dirname(target), `.rigshelf-${randomUUID()}.tmp`);
            const mode = (await stat(target)).mode & 0o777;
            await writeFile(temporary, next, { mode, flag: 'wx' });
            await rename(temporary, target);
          },
          catch: () => fail('Could not write the file. Check its permissions.'),
        });
        store.event('document.saved', location.path);
        return view(assetId, location, next);
      });

      const copyToProject = Effect.fn('Documents.copyToProject')(function* (
        assetId: string,
        projectId: string,
        overwrite: boolean,
      ) {
        const { location, raw } = yield* load(assetId);
        if (!copyableKinds.has(location.kind))
          return yield* fail(
            'Only agents, commands, rules, instructions and memories can be copied.',
          );
        if (redact(raw) !== raw)
          return yield* fail('This file contains masked secrets and cannot be copied.');
        const project = store.get<Project>('project', projectId);
        if (!project) return yield* fail('Choose a project.');
        const relative =
          location.scope === 'global'
            ? join(
                projectFolders[location.provider] ?? basename(location.root),
                location.relativePath,
              )
            : location.relativePath;
        return yield* Effect.tryPromise({
          try: async () => {
            const target = await assertWritePath(project.path, relative);
            const existing = await readLocalBytes(target, MAX_TEXT_BYTES)
              .then((bytes) => bytes.toString('utf8'))
              .catch(() => null);
            if (existing === raw) return { path: target, replaced: false };
            if (existing !== null && !overwrite) throw new Error('exists');
            await mkdir(dirname(target), { recursive: true });
            const temporary = join(dirname(target), `.rigshelf-${randomUUID()}.tmp`);
            await writeFile(temporary, raw, { mode: 0o644, flag: 'wx' });
            await rename(temporary, target);
            store.event('document.copied', `${location.relativePath} → ${project.name}`);
            return { path: target, replaced: existing !== null };
          },
          catch: (error) =>
            fail(
              error instanceof Error && error.message === 'exists'
                ? `${relative} already exists in ${project.name}. Choose replace to overwrite it.`
                : 'Could not write the file into that project.',
            ),
        });
      }, Effect.uninterruptible);
      return Documents.of({
        copyToProject,
        digest: (assetId) => Effect.map(load(assetId), ({ bytes }) => hash(bytes)),
        read: Effect.fn('Documents.read')(function* (assetId: string) {
          const { location, raw } = yield* load(assetId);
          return view(assetId, location, raw);
        }),
        save: Effect.fn('Documents.save')(function* (assetId, content, digest) {
          const { location, target, raw } = yield* load(assetId);
          if (redact(raw) !== raw)
            return yield* fail('This file contains masked secrets; edit it in your own editor.');
          if (hash(raw) !== digest)
            return yield* fail('The file changed since you opened it. Reload it, then edit again.');
          return yield* write(assetId, target, location, raw, content);
        }, Effect.uninterruptible),
        backups: (assetId: string) =>
          Effect.sync(() => backupsOf(assetId).map(({ content: _content, ...rest }) => rest)),
        restore: Effect.fn('Documents.restore')(function* (backupId: string) {
          const backup = store.get<DocumentBackup>('document-backup', backupId);
          if (!backup) return yield* fail('That backup no longer exists.');
          const { location, target, raw } = yield* load(backup.assetId);
          return yield* write(backup.assetId, target, location, raw, backup.content);
        }, Effect.uninterruptible),
      });
    }),
  );
}
