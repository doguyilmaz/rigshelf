import { useMutation } from '@tanstack/react-query';
import { PlugZap } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Mcp } from '../src/core/model';
import type { McpProbe } from '../src/services/mcp-probe';
import { v2 } from './app/client';
import { Button, Notice, Spinner } from './components';
import { t } from './i18n';

/** The masked definition the library shows; secrets stay `${NAME}` references or masks. */
function parse(body: string): Pick<Mcp, 'transport' | 'command' | 'args' | 'url'> {
  try {
    const value = JSON.parse(body) as Partial<Mcp>;
    return {
      transport: value.transport ?? 'stdio',
      command: value.command,
      args: value.args ?? [],
      url: value.url,
    };
  } catch {
    return { transport: 'stdio', args: [] };
  }
}

/** Starts the server only after the reader has seen exactly what will run. */
export function McpTest({ id, body }: { id: string; body: string }): ReactNode {
  const definition = parse(body);
  const [confirming, setConfirming] = useState(false);
  const test = useMutation({
    mutationFn: () => v2<McpProbe>('mcp/test', {}, { method: 'POST', body: { id } }),
  });
  const target =
    definition.transport === 'stdio'
      ? [definition.command, ...definition.args].join(' ')
      : (definition.url ?? '');
  const result = test.data;
  return (
    <div className="rs-mcp-test">
      {!confirming && !test.isPending && (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          <PlugZap size={14} /> {t('Test server')}
        </Button>
      )}
      {confirming && (
        <div className="rs-mcp-confirm">
          <p>
            {t(
              definition.transport === 'stdio'
                ? 'This runs the command below on this machine, asks for its tools and stops it.'
                : 'This connects to the address below, asks for its tools and disconnects.',
            )}
          </p>
          <code>{target}</code>
          <div className="button-row">
            <Button
              onClick={() => {
                setConfirming(false);
                test.mutate();
              }}
            >
              {t(definition.transport === 'stdio' ? 'Run it' : 'Connect')}
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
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
