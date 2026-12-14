import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { AgentIntegration } from '../../src/api/schemas';
import { call } from '../app/client';
import { ClientMark } from '../ClientMark';
import { Button, CopyButton, Spinner } from '../components';
import { t } from '../i18n';

const stateText: Record<AgentIntegration['state'], string> = {
  connected: 'Connected',
  missing: 'Not connected',
  unknown: 'Could not read its settings',
  'no-cli': 'Not installed',
  manual: 'Add the MCP server by hand',
};

export function AgentConnections(): ReactNode {
  const queryClient = useQueryClient();
  const agents = useQuery({
    queryKey: ['integrations'],
    queryFn: () => call('GET /api/v2/integrations'),
    staleTime: 60_000,
  });
  const connect = useMutation({
    mutationFn: (agent: string) => call('POST /api/v2/integrations', { agent }),
    onSuccess: async (status) => {
      await queryClient.cancelQueries({ queryKey: ['integrations'] });
      queryClient.setQueryData<readonly AgentIntegration[]>(['integrations'], (current) =>
        current?.map((item) => (item.agent === status.agent ? status : item)),
      );
    },
  });
  if (agents.isPending) return <Spinner />;
  if (agents.isError)
    return (
      <div className="rs-settings-group">
        <p role="alert">{agents.error.message}</p>
        <Button variant="secondary" onClick={() => agents.refetch()}>
          {t('Try again')}
        </Button>
      </div>
    );
  const installed = agents.data.filter((item) => item.state !== 'no-cli');
  return (
    <div className="rs-settings-group">
      <p className="field-help rs-agent-intro">
        {t(
          'Connected agents can search your Library and prepare kits from a session. Rigshelf adds itself through each agent’s own CLI, and rigshelf update repairs what it added here.',
        )}
      </p>
      {!installed.length && <p className="rs-muted">{t('No supported agent CLI was found.')}</p>}
      {installed.map((item) => (
        <div className="rs-field rs-agent-row" key={item.agent}>
          <span>
            <span className="rs-agent-name">
              <ClientMark id={item.agent} size={16} />
              {item.label}
            </span>
            <small>
              {t(stateText[item.state])}
              {item.state === 'connected' && !item.managed
                ? ` · ${t('added outside Rigshelf')}`
                : ''}
            </small>
            {item.state === 'missing' && (
              <small>{t('Adds: {{what}}', { what: t(item.provides) })}</small>
            )}
          </span>
          <span className="rs-agent-action">
            {item.state === 'missing' && (
              <Button
                variant="secondary"
                onClick={() => connect.mutate(item.agent)}
                disabled={connect.isPending}
                aria-label={t('Connect {{agent}}', { agent: item.label })}
              >
                {connect.isPending && connect.variables === item.agent
                  ? t('Connecting…')
                  : t('Connect')}
              </Button>
            )}
            {(item.state === 'manual' || item.state === 'unknown') && (
              <>
                <code>{item.command}</code>
                <CopyButton
                  text={item.command}
                  aria-label={t('Copy the command for {{agent}}', { agent: item.label })}
                />
              </>
            )}
          </span>
        </div>
      ))}
      {connect.isError && <p role="alert">{connect.error.message}</p>}
      <p className="rs-muted" role="status">
        {connect.isSuccess
          ? t('{{agent}} is connected. Restart it to load Rigshelf.', { agent: connect.data.label })
          : ''}
      </p>
    </div>
  );
}
