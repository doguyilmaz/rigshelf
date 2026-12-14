#!/usr/bin/env bun
import { hostname } from 'node:os';
import { parseArgs } from 'node:util';
import { Effect, Layer } from 'effect';
import { backupHelp, runBackupCommand } from './backup-cli';
import { readImport, setupProject, writeExport } from './cli-operations';
import type { AiFileInventory } from './core/ai-files';
import { connection } from './core/connection';
import { writeDefinition } from './core/definitions';
import { discoverSkills } from './core/discovery';
import { documentChoices } from './core/document-index';
import { projectDocument } from './core/documents';
import {
  archiveEntry,
  editEntry,
  importLocalSkill,
  trustEntry,
  untrustEntry,
} from './core/entries';
import { readRecord } from './core/local-files';
import { printable } from './core/machine-ssh';
import { PresetSchema, ProviderSchema, RecordIdSchema, RuleSchema } from './core/model';
import { approveProject } from './core/ownership';
import { filePreview, planView } from './core/plan-view';
import { executePlan } from './core/planner';
import { detectSetup } from './core/project-setup';
import { recoverPlan } from './core/recovery';
import { checkedProject } from './core/safety';
import { inventoryScan, scanSingleProject } from './core/scan-lifecycle';
import { scan } from './core/scanner';
import { seed } from './core/seeds';
import { addSource } from './core/source-library';
import { Store } from './core/store';
import { updatedFolderCount } from './core/update-receipt';
import { checkSource, discoverSourceSkills, importUpstreamSkill } from './core/upstream';
import { checkProject, watchProject } from './core/watch';
import { greet, runDoctor, runInit, runUpdate } from './guide-cli';
import { machineHelp, openRemoteWorkbench, runMachineCommand } from './machine-cli';
import { serveMcp } from './mcp';
import { serveProxy } from './mcp-proxy';
import { openLocalBrowser, openWorkbenchServer } from './platform/workbench-start';
import { Catalog } from './services/Catalog';
import { recordReport, reportFromHook } from './services/reports';
import { Secrets } from './services/Secrets';
import { type UpdateError, Updates } from './services/Updates';
import { VERSION } from './version';

function runUpdates<A>(
  store: Store,
  task: (updates: Updates['Service']) => Effect.Effect<A, UpdateError>,
): Promise<A> {
  const layer = Updates.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(Catalog.layer(store), Secrets.layer)),
  );
  return Effect.runPromise(
    Effect.gen(function* () {
      const updates = yield* Updates;
      return yield* task(updates);
    }).pipe(
      Effect.provide(layer),
      Effect.mapError((error) => new Error(error.message)),
    ),
  );
}

const help = `Rigshelf · One library for your coding agents

Start
  rigshelf [--port 47471] [--no-open]           Start the workbench and open your browser
  rigshelf --version, -v                        Print the installed version
  rigshelf --help, -h                           List commands and options
  rigshelf init [--agents claude,codex] [--yes] Connect your agents to Rigshelf
  rigshelf update [--yes]                       Update Rigshelf and Skills, repair connected agents
  rigshelf doctor [--fix] [--json]              Check the install, library and agents; --fix connects missing agents
  rigshelf ui [ssh-alias] [--port 47471] [--reset-access]
                                                Print the local link or tunnel to an SSH host

Library
  rigshelf scan [--root /path] [--no-global]     Import actual local files; no project edits
  rigshelf catalog [query]                      Search installed library metadata
  rigshelf find "public technology terms"      Search skills.sh; suggestions only
  rigshelf add-source "URL / owner/repo / command" Research and register a source
  rigshelf sources                             List saved sources and evidence
  rigshelf check-source <source-id>             Check reachability / upstream commit
  rigshelf source-skills <source-id>            Discover upstream SKILL.md paths
  rigshelf import-skill <source-id> <path>      Snapshot one skill without running scripts
  rigshelf import-local /skill-folder          Snapshot SKILL.md and supporting files
  rigshelf trust / untrust <entry-id>           Allow or revoke this snapshot in --auto mode
  rigshelf archive / restore <entry-id>         Manage library visibility
  rigshelf export <file.json[.gz]>              Portable library, presets and rules
  rigshelf import <file.json[.gz]> [--apply]    Preview import; --apply writes library only

Skill updates
  rigshelf updates [project-id]                  List installed Skill update status
  rigshelf update-check [source-id]              Check upstream sources for new revisions
  rigshelf update-diff <installed-path>          Compare an installed Skill folder with upstream
  rigshelf update-apply <installed-path> [--force]  Update installed Skill folder(s)
  rigshelf update-undo <receipt-id>              Restore files from an update receipt

Projects
  rigshelf projects [query]                      List inventoried projects
  rigshelf project-scan /project                 Scan a single project folder without global state
  rigshelf project-files <project-id>            List inventoried AI files for a project
  rigshelf project-document <project-id> <path>  Read one inventoried project AI document
  rigshelf detect /project [--requirements text] Suggest a focused kit
  rigshelf setup /project --preset expo [--agents claude,codex] [--apply]
  rigshelf plan /project [--entries id,id] [--agents claude,codex] [--preset expo]
    Omitted --entries uses recommendations; --entries "" selects guidance only.
    --reviewed permits inspected review flags; --replace-existing preserves replacements for rollback.
  rigshelf apply <plan-id>                      Apply a reviewed plan
  rigshelf diff <plan-id> [--file relative/path] Bounded, masked file preview
  rigshelf recover <plan-id>                    Recover a verified interrupted write
  rigshelf rollback <plan-id>                   Restore the pre-setup files
  rigshelf automation /project on|off          Approve or revoke project automation
  rigshelf check-project /project [--auto]      Dependency-triggered recommendations
  rigshelf watch /project [--auto]              Debounced manifest watcher; Ctrl-C to stop
  rigshelf presets / rules                     List editable presets or directives
  rigshelf save-preset / save-rule <file.json>  Save an editable library definition
    --create-only preserves existing IDs; --expect previous.json checks an update before saving.

Agents
  rigshelf mcp [--write] [--root /project]      Stdio MCP; read/plan tools by default
  rigshelf connection --agents codex [--write --root /project]  Render MCP connection settings
  rigshelf report <path> [--action added]        Tell the workbench an agent changed an AI asset

RIGSHELF_DATA_DIR overrides private storage. RIGSHELF_NO_UPDATE_CHECK=1 turns off the daily
release check, which asks GitHub for the latest version number and sends nothing.
The default port advances when occupied. Explicit --port never moves.
Access survives restarts. --reset-access invalidates old URLs for the next server start.
${machineHelp}${backupHelp}`;

const commands = [
  ...new Set(
    [...help.matchAll(/rigshelf ([a-z][a-z-]*)(?: \/ ([a-z][a-z-]*))?/g)].flatMap((match) =>
      match.slice(1).filter((name): name is string => Boolean(name)),
    ),
  ),
];

function distance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++)
      current[column] = Math.min(
        (previous[column] ?? 0) + 1,
        (current[column - 1] ?? 0) + 1,
        (previous[column - 1] ?? 0) + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[right.length] ?? 0;
}

function suggestion(command: string): string {
  const [best] = commands
    .map((name) => ({ name, cost: distance(command, name) }))
    .sort((left, right) => left.cost - right.cost);
  return best && best.cost <= Math.max(1, Math.floor(command.length / 3))
    ? ` Did you mean \`rigshelf ${best.name}\`?`
    : '';
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      'no-open': { type: 'boolean' },
      port: { type: 'string' },
      root: { type: 'string', multiple: true },
      'no-global': { type: 'boolean' },
      agents: { type: 'string' },
      entries: { type: 'string' },
      preset: { type: 'string' },
      requirements: { type: 'string' },
      apply: { type: 'boolean' },
      auto: { type: 'boolean' },
      write: { type: 'boolean' },
      reviewed: { type: 'boolean' },
      file: { type: 'string' },
      'replace-existing': { type: 'boolean' },
      force: { type: 'boolean' },
      fix: { type: 'boolean' },
      limit: { type: 'string' },
      'reset-access': { type: 'boolean' },
      'create-only': { type: 'boolean' },
      expect: { type: 'string' },
      mode: { type: 'string' },
      cursor: { type: 'string' },
      'acknowledge-frozen': { type: 'boolean' },
      'remote-root': { type: 'string', multiple: true },
      manifest: { type: 'string' },
      json: { type: 'boolean' },
      attached: { type: 'boolean' },
      'public-port': { type: 'string' },
      'remote-port': { type: 'string' },
      'replace-directives': { type: 'boolean' },
      'skip-local-files': { type: 'boolean' },
      'skip-memory': { type: 'boolean' },
      'skip-global': { type: 'boolean' },
      'with-hooks': { type: 'boolean' },
      'from-hook': { type: 'boolean' },
      action: { type: 'string' },
      kind: { type: 'string' },
      name: { type: 'string' },
      agent: { type: 'string' },
      yes: { type: 'boolean', short: 'y' },
    },
  });
  if (values.version || positionals[0] === 'version') {
    process.stdout.write(`Rigshelf ${VERSION}\n`);
    return;
  }
  if (values.help || positionals[0] === 'help') {
    process.stdout.write(help);
    return;
  }
  const [command = 'ui', subject, extra] = positionals;
  if (command === 'ui') {
    const allowed = new Set(['port', 'no-open', 'reset-access', 'attached', 'public-port']);
    if (subject) allowed.add('remote-port');
    const invalid = Object.keys(values).find((key) => !allowed.has(key));
    if (invalid) throw new Error(`--${invalid} requires a different command. Run rigshelf --help.`);
    if (extra !== undefined)
      throw new Error('Expected at most one SSH alias. Run rigshelf --help.');
  }
  if (command === 'mcp-proxy') {
    if (!values.file) throw new Error('mcp-proxy requires --file');
    await serveProxy(values.file);
    return;
  }
  // Hooks run after every agent edit; leave fast, without opening the catalog, when nothing AI-related changed.
  let hookReport: ReturnType<typeof reportFromHook>;
  if (command === 'report' && values['from-hook']) {
    hookReport = reportFromHook(await new Response(Bun.stdin).json().catch(() => undefined));
    if (!hookReport) return;
  }
  const store = new Store();
  seed(store);
  let persistent = false;
  let result: unknown;
  const required = () => {
    if (!subject) throw new Error(`${command} requires an argument. Run rigshelf --help.`);
    return subject;
  };
  try {
    switch (command) {
      case 'backup':
        result = await runBackupCommand(store, subject, extra, positionals[3], values);
        break;
      case 'machine': {
        const machine = await runMachineCommand(
          store,
          subject,
          extra,
          values,
          positionals.slice(3),
        );
        if (machine.text) process.stdout.write(printable(machine.text));
        result = machine.result;
        break;
      }
      case 'connection':
        result = await Promise.all(
          (values.agents?.split(',') || store.settings().defaultProviders).map((provider) =>
            connection({
              provider,
              writable: values.write || false,
              projectPath: values.root?.[0] || subject || '',
            }),
          ),
        );
        break;
      case 'ui': {
        const port = values.port === undefined ? 47471 : Number(values.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535)
          throw new Error('Choose a port between 1024 and 65535.');
        if (subject) {
          store.close();
          persistent = true;
          const remotePort =
            values['remote-port'] === undefined ? undefined : Number(values['remote-port']);
          process.exitCode = await openRemoteWorkbench(
            subject,
            values.port === undefined ? undefined : port,
            remotePort,
          );
          break;
        }
        const publicPort =
          values['public-port'] === undefined ? undefined : Number(values['public-port']);
        if (
          publicPort !== undefined &&
          (!Number.isInteger(publicPort) || publicPort < 1024 || publicPort > 65535)
        )
          throw new Error('Choose a public port between 1024 and 65535.');
        if (positionals.length === 0 && process.stdin.isTTY && process.stderr.isTTY)
          await greet(store);
        const { server, moved } = openWorkbenchServer(
          store,
          values.port === undefined ? undefined : port,
          values['reset-access'],
          publicPort,
          values.attached ? hostname().replace(/\.local$/, '') : undefined,
        );
        persistent = true;
        let closing = false;
        const close = () => {
          if (closing) return;
          closing = true;
          process.stderr.write(
            'Closing Rigshelf. Waiting for active inventory and file operations to finish.\n',
          );
          void server
            .stop(true)
            .then(() => {
              store.close();
              process.exit(0);
            })
            .catch((error: unknown) => {
              process.stderr.write(
                `Rigshelf could not finish shutdown: ${error instanceof Error ? error.message : 'Operation failed'}\n`,
              );
              process.exit(1);
            });
        };
        process.once('SIGINT', close);
        process.once('SIGTERM', close);
        if (values.attached) {
          process.stdin.once('end', close);
          process.stdin.resume();
        }
        process.stdout.write(
          `${moved ? 'The default port was occupied; using another available local port.\n' : ''}Rigshelf is ready at ${server.accessUrl}\nPrivate data: ${store.directory}\nKeep this link private. Press Ctrl-C to stop.\n`,
        );
        if (
          !positionals.length &&
          !values['no-open'] &&
          !values.attached &&
          publicPort === undefined
        )
          openLocalBrowser(server);
        break;
      }
      case 'scan':
        result = await inventoryScan(store).run(() =>
          scan(store, {
            roots: values.root ?? (subject ? [subject] : undefined),
            globals: !values['no-global'],
          }),
        );
        break;
      case 'project-scan':
        result = await scanSingleProject(store, required());
        break;
      case 'projects':
        result = store
          .projects()
          .filter((project) =>
            `${project.name} ${project.path}`.toLowerCase().includes((subject || '').toLowerCase()),
          );
        break;
      case 'project-files': {
        const project = store.get<import('./core/model').Project>('project', required());
        if (!project) throw new Error('Project not found. Scan the project first.');
        result = documentChoices(
          project,
          store.get<AiFileInventory>('global-ai-inventory', 'main')?.files,
        );
        break;
      }
      case 'project-document': {
        const projectId = required();
        const target = extra || values.file;
        if (!target) throw new Error('Provide a document path or ID.');
        result = await projectDocument(
          store,
          target.startsWith('doc-')
            ? { projectId, documentId: target }
            : { projectId, path: target },
        );
        break;
      }
      case 'updates':
        result = await runUpdates(store, (updates) => updates.list(subject));
        break;
      case 'update-check':
        result = await runUpdates(store, (updates) =>
          updates.check(subject ? [RecordIdSchema.parse(subject)] : undefined),
        );
        break;
      case 'update-diff':
        result = await runUpdates(store, (updates) => updates.diff(required()));
        break;
      case 'update-apply':
        result = await runUpdates(store, (updates) =>
          updates.apply([required(), ...positionals.slice(2)], { force: Boolean(values.force) }),
        );
        break;
      case 'update-undo':
        result = await runUpdates(store, (updates) => updates.undo(required()));
        break;
      case 'report': {
        if (values['from-hook']) {
          if (hookReport) recordReport(store, hookReport);
          return;
        }
        if (!subject)
          throw new Error(
            'Usage: rigshelf report <path> [--action added|updated|removed] [--kind skill] [--name x]',
          );
        result = recordReport(store, {
          path: subject,
          action:
            (values.action as 'added' | 'updated' | 'removed' | 'changed' | undefined) ?? 'changed',
          kind: values.kind,
          name: values.name,
          agent: values.agent ?? 'cli',
        });
        break;
      }
      case 'catalog':
        result = store
          .entries()
          .filter((entry) =>
            `${entry.name} ${entry.description} ${entry.tags.join(' ')}`
              .toLowerCase()
              .includes((subject || '').toLowerCase()),
          )
          .slice(0, Math.min(200, Math.max(1, Number(values.limit || 30))));
        break;
      case 'detect':
        result = await detectSetup(store, {
          projectPath: required(),
          requirements: values.requirements || '',
          presetId: values.preset,
        });
        break;
      case 'setup':
      case 'plan':
        result = await setupProject(store, required(), {
          providers:
            values.agents === undefined
              ? undefined
              : values.agents.split(',').map((value) => ProviderSchema.parse(value)),
          entries: values.entries,
          presetId: values.preset,
          requirements: values.requirements,
          reviewed: values.reviewed,
          replaceExisting: values['replace-existing'],
          apply: command === 'setup' && values.apply,
        });
        break;
      case 'apply':
        result = planView(await executePlan(store, required(), 'apply'));
        break;
      case 'rollback':
        result = planView(await executePlan(store, required(), 'rollback'));
        break;
      case 'recover':
        result = planView(await recoverPlan(store, required()));
        break;
      case 'diff': {
        const plan = store.get<import('./core/model').Plan>('plan', required());
        if (!plan) throw new Error('Plan not found');
        const index = values.file
          ? plan.changes.findIndex((change) => change.path === values.file)
          : Number(extra || 0);
        result = filePreview(plan, index);
        break;
      }
      case 'sources':
        result = store.sources();
        break;
      case 'check-source':
        result = await checkSource(store, RecordIdSchema.parse(required()));
        break;
      case 'source-skills':
        result = await discoverSourceSkills(store, RecordIdSchema.parse(required()));
        break;
      case 'import-skill':
        if (!extra) throw new Error('Provide the source SKILL.md path.');
        result = await importUpstreamSkill(store, RecordIdSchema.parse(required()), extra);
        break;
      case 'import-local':
        result = await importLocalSkill(store, { path: required() });
        break;
      case 'trust': {
        result = trustEntry(store, required());
        break;
      }
      case 'untrust':
        result = untrustEntry(store, required());
        break;
      case 'automation':
        if (!['on', 'off'].includes(extra || ''))
          throw new Error('Use automation /project on|off.');
        result = await approveProject(store, await checkedProject(required()), extra === 'on');
        break;
      case 'check-project':
        result = await checkProject(store, required(), values.auto);
        break;
      case 'watch': {
        const stop = await watchProject(store, required(), values.auto);
        persistent = true;
        process.stderr.write(
          `Watching dependency manifests. ${values.auto ? 'Trusted additions enabled.' : 'Suggestions only.'}\n`,
        );
        let closing = false;
        const cleanup = () => {
          if (closing) return;
          closing = true;
          void stop()
            .then(() => {
              store.close();
              process.exit(0);
            })
            .catch(() => process.exit(1));
        };
        process.once('SIGINT', cleanup);
        process.once('SIGTERM', cleanup);
        break;
      }
      case 'export':
        result = await writeExport(store, required());
        break;
      case 'import':
        result = await readImport(store, required(), Boolean(values.apply));
        break;
      case 'find':
        result = await discoverSkills(store, { query: required() });
        break;
      case 'add-source':
        result = await addSource(store, { input: required() });
        break;
      case 'presets':
        result = store.list('preset');
        break;
      case 'rules':
        result = store.list('rule');
        break;
      case 'save-preset':
      case 'save-rule': {
        if (values['create-only'] && values.expect !== undefined)
          throw new Error('Choose --create-only or --expect, not both.');
        const kind = command === 'save-preset' ? 'preset' : 'rule';
        const schema = kind === 'preset' ? PresetSchema : RuleSchema;
        const value = schema.parse(await readRecord(required()));
        result = writeDefinition(store, kind, value, {
          createOnly: values['create-only'],
          expected: values.expect !== undefined ? await readRecord(values.expect) : undefined,
        });
        break;
      }
      case 'archive':
        result = archiveEntry(store, required());
        break;
      case 'restore': {
        const entry = store.entry(required());
        if (!entry) throw new Error('Entry not found');
        result = editEntry(store, entry.id, { tags: entry.tags, archived: false });
        break;
      }
      case 'mcp':
        await serveMcp(store, Boolean(values.write), values.root);
        persistent = true;
        break;
      case 'doctor':
        if (values.fix) await runInit(store, { agents: values.agents, yes: values.yes });
        result = await runDoctor(store, Boolean(values.json) || !process.stdout.isTTY);
        break;
      case 'init':
        await runInit(store, { agents: values.agents, yes: values.yes });
        break;
      case 'update':
      case 'upgrade':
        await runUpdate(store, {
          yes: values.yes,
          skills: async () => {
            const checked = await runUpdates(store, (updates) => updates.check());
            const listed = await runUpdates(store, (updates) => updates.list());
            const installs = listed.groups
              .filter((group) => group.kind === 'skill')
              .flatMap((group) => group.installs);
            const paths = installs
              .filter((install) => install.state === 'update')
              .map((install) => install.path);
            return {
              sources: checked.sources,
              failed: new Set(
                checked.failed
                  .filter((failure) => failure.scope !== 'skill')
                  .map((failure) => failure.sourceId ?? failure.source),
              ).size,
              skillFailures: checked.failed.filter((failure) => failure.scope === 'skill').length,
              applied: checked.applied,
              appliedReceipt: checked.appliedReceipt,
              applyFailed: checked.applyFailed ?? [],
              updates: paths.length,
              edited: installs.filter((install) => install.state === 'edited').length,
              apply: async () => {
                const receipt = await runUpdates(store, (updates) => updates.apply(paths));
                return {
                  receipt: receipt.items.length ? receipt.id : undefined,
                  updated: updatedFolderCount(receipt),
                  failed: receipt.failed ?? [],
                };
              },
            };
          },
        });
        break;
      default:
        throw new Error(`Unknown command: ${command}.${suggestion(command)} Run rigshelf --help.`);
    }
    if (result !== undefined) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    if (!persistent) store.close();
  }
}
main().catch((error) => {
  process.stderr.write(`rigshelf: ${error instanceof Error ? error.message : 'Command failed'}\n`);
  process.exitCode = 1;
});
