import { homedir } from 'node:os';
import { Context } from 'effect';
import type { MachineAccess as Access } from '../core/machine-routes';

/** How the workbench reaches other machines; tests swap in a fixture runner and home. */
export const MachineAccess = Context.Reference<Access>('rigshelf/services/MachineAccess', {
  defaultValue: () => ({ home: homedir() }),
});
