import { z } from 'zod';
import {
  applyMerge,
  applyRestore,
  backupDestinations,
  cancelOperation,
  closePullRequest,
  destinationHistory,
  operationStatus,
  removeDestination,
  retryOperation,
  reviewDestination,
  reviewMerge,
  reviewRestore,
  saveDestination,
  syncReview,
  testDestination,
} from './core/backup-commands';
import { backupJobs, closeBackupJobs } from './core/backup-jobs';
import { readRecord } from './core/local-files';
import type { Store } from './core/store';

export const backupHelp = `
Remote backups (credentials are selected RIGSHELF_BACKUP_* environment references):
  rigshelf backup list                         Saved private destinations; no remote requests
  rigshelf backup save destination.json [--expect previous.json]
  rigshelf backup remove <destination-id> --expect previous.json
  rigshelf backup test <destination-id>        Explicit connection/conditional-write probe
  rigshelf backup review <destination-id>      Compare with remote; returns a review ID
  rigshelf backup sync <review-id>             Publish that exact review; waits for completion
  rigshelf backup status <operation-id>        Reconcile remote publication / PR state
  rigshelf backup retry <operation-id> --acknowledge-frozen
  rigshelf backup cancel <operation-id>        Cancel a running local Sync
  rigshelf backup history <destination-id> [--cursor manifest-digest]
  rigshelf backup restore-review <destination-id> <manifest-digest> [--mode definitions]
  rigshelf backup restore <restore-review-id>  Apply the reviewed library restore
  rigshelf backup merge-review <operation-id> Review the unchanged GitHub backup PR
  rigshelf backup merge <merge-review-id>      Merge the reviewed PR; honors GitHub rules
  rigshelf backup close-pr <operation-id>     Close an unchanged backup PR without merging
GitHub creates one commit + PR, never commits per record. S3/R2 publishes conditionally.
Restore never changes project files, credentials or automation permissions.
`;
export async function runBackupCommand(
  store: Store,
  action: string | undefined,
  id: string | undefined,
  argument: string | undefined,
  options: { expect?: string; cursor?: string; mode?: string; 'acknowledge-frozen'?: boolean },
): Promise<unknown> {
  const required = () => {
    if (!id)
      throw new Error(`backup ${action} requires an identifier or file. Run rigshelf --help.`);
    return id;
  };
  const context = {};
  try {
    if (action === 'list') return backupDestinations(store);
    if (action === 'save')
      return saveDestination(store, {
        value: await readRecord(required()),
        expected: options.expect ? await readRecord(options.expect) : undefined,
      });
    if (action === 'remove') {
      if (!options.expect)
        throw new Error('Provide --expect previous.json to remove this exact saved connection.');
      return removeDestination(store, required(), { expected: await readRecord(options.expect) });
    }
    if (action === 'test') return testDestination(store, required(), context);
    if (action === 'review') return reviewDestination(store, required(), context);
    if (action === 'history')
      return destinationHistory(store, required(), { cursor: options.cursor }, context);
    if (action === 'restore-review') {
      if (!argument) throw new Error('Choose a manifest digest from backup history.');
      return reviewRestore(
        store,
        required(),
        { digest: argument, mode: options.mode || 'missing' },
        context,
      );
    }
    if (action === 'restore') return applyRestore(store, required(), context);
    if (action === 'merge') return applyMerge(store, required(), context);
    if (action === 'status') return operationStatus(store, required(), context);
    if (action === 'cancel') return cancelOperation(store, required(), context);
    if (action === 'merge-review') return reviewMerge(store, required(), context);
    if (action === 'close-pr') return closePullRequest(store, required(), context);
    if (action === 'sync' || action === 'retry') {
      z.string().uuid().parse(required());
      if (action === 'sync') syncReview(store, required(), context);
      else
        retryOperation(
          store,
          required(),
          { acknowledgeFrozen: options['acknowledge-frozen'] || false },
          context,
        );
      const { ownerPid, ownerSession, ...operation } = await backupJobs(store).wait(required());
      return operation;
    }
    throw new Error('Choose a backup command. Run rigshelf --help.');
  } finally {
    await closeBackupJobs(store);
  }
}
