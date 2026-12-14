import { Context } from 'effect';
import type { BackupTransportFactory } from '../core/backup-transport';

/** The storage backups talk to; unset uses each destination's own service, tests pass a fixture. */
export const BackupTransport = Context.Reference<BackupTransportFactory | undefined>(
  'rigshelf/services/BackupTransport',
  { defaultValue: () => undefined },
);
