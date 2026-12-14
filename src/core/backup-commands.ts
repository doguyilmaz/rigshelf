import { z } from 'zod';
import {
  backupOperationView,
  closeBackupPullRequest,
  mergeBackup,
  prepareBackupMerge,
  refreshBackupOperation,
} from './backup-actions';
import { BackupDigest } from './backup-artifacts';
import { BackupDestinationSchema } from './backup-destinations';
import { backupJobs } from './backup-jobs';
import {
  BackupSaveRequest,
  listBackupDestinations,
  prepareRemoteBackup,
  removeBackupDestination,
  saveBackupDestination,
  testBackupDestination,
} from './backup-manager';
import {
  backupHistory,
  inspectBackupChange,
  prepareBackupRestore,
  RestoreMode,
  restoreBackup,
} from './backup-restore';
import { type BackupOperation, savedBackupReview } from './backup-state';
import type { BackupTransportFactory } from './backup-transport';
import { RecordIdSchema } from './model';
import type { Store } from './store';

/**
 * Backup operations shared by the HTTP API, the CLI and MCP. Network calls take the transport
 * (tests pass a fixture) and an abort signal.
 */
export interface BackupContext {
  transport?: BackupTransportFactory;
  signal?: AbortSignal;
}

const Identifier = z.string().uuid();
const destinationId = (id: string) => RecordIdSchema.parse(id);
const HistoryInput = z
  .object({ cursor: BackupDigest.optional(), limit: z.number().int().min(1).max(20).optional() })
  .strict();
const RestoreReviewInput = z
  .object({ digest: BackupDigest, mode: RestoreMode.default('missing') })
  .strict();
const InspectInput = z
  .object({
    manifestDigest: BackupDigest.optional(),
    recordId: z.string().min(1).max(220),
    localFingerprint: BackupDigest,
  })
  .strict();
const RetryInput = z.object({ acknowledgeFrozen: z.literal(true) }).strict();

export type BackupHistoryInput = z.input<typeof HistoryInput>;
export type BackupRestoreReviewInput = z.input<typeof RestoreReviewInput>;
export type BackupInspectInput = z.input<typeof InspectInput>;

export function backupDestinations(store: Store) {
  return listBackupDestinations(store).map((value) => ({
    ...value,
    pending: value.pending ? backupOperationView(value.pending) : undefined,
    latest: value.latest ? backupOperationView(value.latest) : undefined,
  }));
}

export function saveDestination(store: Store, raw: unknown) {
  const value = BackupSaveRequest.parse(raw);
  return saveBackupDestination(store, value.value, value.expected);
}

export function removeDestination(store: Store, id: string, raw: unknown): { removed: true } {
  const value = z.object({ expected: BackupDestinationSchema }).strict().parse(raw);
  removeBackupDestination(store, destinationId(id), value.expected);
  return { removed: true };
}

export function testDestination(store: Store, id: string, { transport, signal }: BackupContext) {
  return testBackupDestination(store, destinationId(id), transport, signal);
}

export function reviewDestination(store: Store, id: string, { transport, signal }: BackupContext) {
  return prepareRemoteBackup(store, destinationId(id), transport, signal);
}

export function destinationHistory(
  store: Store,
  id: string,
  raw: unknown,
  { transport, signal }: BackupContext,
) {
  return backupHistory(store, destinationId(id), HistoryInput.parse(raw), transport, signal);
}

export function reviewRestore(
  store: Store,
  id: string,
  raw: unknown,
  { transport, signal }: BackupContext,
) {
  const value = RestoreReviewInput.parse(raw);
  return prepareBackupRestore(
    store,
    destinationId(id),
    value.digest,
    value.mode,
    transport,
    signal,
  );
}

export function inspectChange(
  store: Store,
  id: string,
  raw: unknown,
  { transport, signal }: BackupContext,
) {
  return inspectBackupChange(
    store,
    { ...InspectInput.parse(raw), destinationId: destinationId(id) },
    transport,
    signal,
  );
}

export function backupReview(store: Store, id: string) {
  return savedBackupReview(store, Identifier.parse(id));
}

/** Starts the reviewed upload in the background; the operation reports its progress. */
export function syncReview(store: Store, id: string, { transport }: BackupContext) {
  return backupOperationView(backupJobs(store, transport).start(Identifier.parse(id)));
}

export function backupOperations(store: Store) {
  return store
    .list<BackupOperation>('backup-operation')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 30)
    .map(backupOperationView);
}

export function backupOperation(store: Store, id: string, { transport }: BackupContext) {
  return backupOperationView(backupJobs(store, transport).get(Identifier.parse(id)));
}

export function retryOperation(
  store: Store,
  id: string,
  raw: unknown,
  { transport }: BackupContext,
) {
  const value = RetryInput.parse(raw);
  return backupOperationView(
    backupJobs(store, transport).retry(Identifier.parse(id), value.acknowledgeFrozen),
  );
}

export async function operationStatus(store: Store, id: string, context: BackupContext) {
  return backupOperationView(
    await refreshBackupOperation(store, Identifier.parse(id), context.transport, context.signal),
  );
}

export async function cancelOperation(store: Store, id: string, { transport }: BackupContext) {
  return backupOperationView(await backupJobs(store, transport).cancel(Identifier.parse(id)));
}

export function reviewMerge(store: Store, id: string, { transport, signal }: BackupContext) {
  return prepareBackupMerge(store, Identifier.parse(id), transport, signal);
}

export async function closePullRequest(store: Store, id: string, { transport }: BackupContext) {
  return backupOperationView(await closeBackupPullRequest(store, Identifier.parse(id), transport));
}

export async function applyMerge(store: Store, id: string, { transport }: BackupContext) {
  return backupOperationView(await mergeBackup(store, Identifier.parse(id), transport));
}

export function applyRestore(store: Store, id: string, { transport, signal }: BackupContext) {
  return restoreBackup(store, Identifier.parse(id), transport, signal);
}
