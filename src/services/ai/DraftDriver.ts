import { Context } from 'effect';
import { type AiDriver, runAi } from '../../platform/ai-runner';

/** Runs AI draft requests; tests swap it for a fixture driver. */
export const DraftDriver = Context.Reference<AiDriver>('rigshelf/services/ai/DraftDriver', {
  defaultValue: () => runAi,
});
