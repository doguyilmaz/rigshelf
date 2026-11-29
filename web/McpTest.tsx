import { useMutation } from '@tanstack/react-query';
import { PlugZap } from 'lucide-react';
import type { ReactNode } from 'react';
import type { McpProbe, McpTarget } from '../src/services/mcp-probe';
import { v2 } from './app/client';
import { Button, Notice, Spinner } from './components';
import { t } from './i18n';

/**
 * Starts the server only after the reader has seen the exact target the server reports, and the run
 * is bound to that definition by its digest.
 */
export function McpTest({ id }: { id: string }): ReactNode {
  const review = useMutation({
    mutationFn: () => v2<McpTarget>('mcp/target', {}, { method: 'POST', body: { id } }),
  });
  const test = useMutation({
    mutationFn: (digest: string) =>
      v2<McpProbe>('mcp/test', {}, { method: 'POST', body: { id, digest } }),
    onSuccess: () => review.reset(),
  });
  const target = review.data;
  const result = test.data;
  return (
    <div className="rs-mcp-test">
      {!target && !test.isPending && (
        <Button variant="secondary" disabled={review.isPending} onClick={() => review.mutate()}>
          <PlugZap size={14} /> {t('Test server')}
        </Button>
      )}
      {review.isError && <Notice tone="warning">{review.error.message}</Notice>}
      {target && (
        <div className="rs-mcp-confirm">
          <p>
            {t(
              target.transport === 'stdio'
                ? 'This runs the command below on this machine, asks for its tools and stops it.'
                : 'This connects to the address below, asks for its tools and disconnects.',
            )}
          </p>
          <code>{target.display}</code>
          {target.masked && (
            <Notice tone="warning">
              {t('Part of this looks like a secret and is masked. Run it only if you trust it.')}
            </Notice>
          )}
          {target.references.length > 0 && (
            <p>
              {t('It receives these environment variables: {{names}}.', {
                names: target.references.join(', '),
              })}
            </p>
          )}
          <div className="button-row">
            <Button onClick={() => test.mutate(target.digest)}>
              {t(target.transport === 'stdio' ? 'Run it' : 'Connect')}
            </Button>
            <Button variant="secondary" onClick={() => review.reset()}>
              {t('Cancel')}
            </Button>
          </div>
        </div>
      )}
      {test.isPending && <Spinner text={t('Starting the server…')} />}
      {test.isError && <Notice tone="warning">{test.error.message}</Notice>}
      {result && (
        <div className="rs-mcp-result" role="status">
          {result.ok ? (
            <>
              <strong>
                {t('{{name}} answered with {{count}} tools in {{seconds}} s.', {
                  name:
                    [result.server?.name, result.server?.version].filter(Boolean).join(' ') ||
                    t('The server'),
                  count: result.tools.length,
                  seconds: (result.elapsedMs / 1000).toFixed(1),
                })}
              </strong>
              <ul>
                {result.tools.map((tool) => (
                  <li key={tool.name}>
                    <code>{tool.name}</code>
                    {tool.description && <small>{tool.description}</small>}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Notice tone="warning">
              {result.missing.length
                ? t('Set {{names}} in your environment, then test again.', {
                    names: result.missing.join(', '),
                  })
                : t(result.error ?? 'The server did not answer.')}
            </Notice>
          )}
        </div>
      )}
    </div>
  );
}
