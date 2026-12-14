import { access, constants } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import type { AiFileInventory } from './core/ai-files';
import {
  connectIntegration,
  integrationScope,
  integrationState,
  integrations,
  managesIntegration,
  manualAgents,
  onPath,
  type Run,
  recordedIntegrations,
  refreshIntegration,
  runCommand,
  unreadableAdvice,
} from './core/integrations';
import type { Rule } from './core/model';
import { installChannel, replaceBinary, updateCommand } from './core/self-update';
import type { Store } from './core/store';
import { checkVersion, newer, updateReminder, versionChecksDisabled } from './core/version-check';
import { libraryOverview } from './services/asset-index';
import { VERSION } from './version';

type Status = 'ok' | 'warn' | 'fail' | 'info';
export type SkillCheck = {
  sources: number;
  /** Sources that could not be reached at all. */
  failed: number;
  /** Single Skills a reachable source could not refresh. */
  skillFailures: number;
  /** Updates the check applied by itself under the `auto` update policy. */
  applied: number;
  appliedReceipt?: string;
  applyFailed: readonly { path: string; error: string }[];
  /** Installed Skill folders with an unedited update waiting. */
  updates: number;
  edited: number;
  apply: () => Promise<{
    receipt?: string;
    updated: number;
    failed: readonly { path: string; error: string }[];
  }>;
};
type Check = { status: Status; title: string; advice?: string };

const color = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR;
const tint = (code: number, text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const marks: Record<Status, string> = {
  ok: tint(32, '✔'),
  warn: tint(33, '⚠'),
  fail: tint(31, '✖'),
  info: tint(2, '–'),
};

function say(line = ''): void {
  process.stderr.write(`${line}\n`);
}

async function ask(question: string, yes: boolean | undefined): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) return false;
  const reader = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await reader.question(`${question} [y/N] `)).trim());
  } finally {
    reader.close();
  }
}

function printChecks(checks: Check[]): void {
  for (const check of checks) {
    say(`${marks[check.status]} ${check.title}`);
    if (check.advice) say(`  ${tint(2, check.advice)}`);
  }
}

function inventory(store: Store) {
  return libraryOverview({
    entries: store.entries(true),
    projects: store.projects(),
    rules: store.list<Rule>('rule'),
    globalFiles: store.get<AiFileInventory>('global-ai-inventory', 'main')?.files ?? [],
  });
}

function inventoryLabel({ assets, projects }: ReturnType<typeof inventory>) {
  return `${assets} ${assets === 1 ? 'asset' : 'assets'} · ${projects} ${projects === 1 ? 'project' : 'projects'}`;
}

export async function doctorChecks(
  store: Store,
  run: Run = runCommand,
  counts = inventory(store),
): Promise<Check[]> {
  const checks: Check[] = [];
  const latest = await checkVersion(store.directory, { force: true });
  const channel = await installChannel();
  checks.push(
    latest && newer(latest)
      ? {
          status: 'warn',
          title: `Rigshelf ${VERSION}; ${latest} is available`,
          advice: `Run: ${updateCommand(channel)}`,
        }
      : {
          status: latest ? 'ok' : 'info',
          title: `Rigshelf ${VERSION}${latest ? ' is the latest release' : versionChecksDisabled() ? ' (release checks are off)' : ' (could not reach GitHub)'}`,
        },
  );
  const writable = await access(store.directory, constants.W_OK).then(
    () => true,
    () => false,
  );
  checks.push(
    writable
      ? { status: 'ok', title: `Library at ${store.directory}` }
      : {
          status: 'fail',
          title: `Library at ${store.directory} is not writable`,
          advice: 'Fix the folder permissions or set RIGSHELF_DATA_DIR.',
        },
  );
  checks.push(
    counts.assets
      ? { status: 'ok', title: inventoryLabel(counts) }
      : {
          status: 'warn',
          title: 'The library is empty',
          advice: 'Run: rigshelf scan',
        },
  );
  if (!Bun.which('rigshelf'))
    checks.push({
      status: 'warn',
      title: '`rigshelf` is not on PATH',
      advice: 'Agents start `rigshelf mcp`. Install with: brew install doguyilmaz/tap/rigshelf',
    });
  for (const integration of integrations) {
    const state = await integrationState(integration, run);
    if (state === 'no-cli')
      checks.push({ status: 'info', title: `${integration.label}: not installed` });
    else if (state === 'connected')
      checks.push({
        status: 'ok',
        title: `${integration.label}: ${integration.provides} connected`,
      });
    else if (state === 'incomplete')
      checks.push({
        status: 'warn',
        title: `${integration.label}: plugin files are missing`,
        advice: managesIntegration(store, integration)
          ? 'Run: rigshelf update'
          : 'Review the external installation with claude plugin list.',
      });
    else if (state === 'unknown')
      checks.push({
        status: 'warn',
        title: `${integration.label}: could not read its settings`,
        advice: unreadableAdvice(integration),
      });
    else
      checks.push({
        status: 'warn',
        title: `${integration.label}: not connected`,
        advice: `Run: rigshelf init --agents ${integration.agent}`,
      });
  }
  for (const agent of manualAgents)
    if (Bun.which(agent.command))
      checks.push({
        status: 'info',
        title: `${agent.label}: add the MCP server by hand`,
        advice: `Run: rigshelf connection --agents ${agent.agent}`,
      });
  return checks;
}

export async function runDoctor(store: Store, json: boolean): Promise<unknown> {
  const counts = inventory(store);
  const checks = await doctorChecks(store, runCommand, counts);
  const summary = {
    version: VERSION,
    dataDirectory: store.directory,
    runtime: Bun.version,
    ...counts,
    roots: store.settings().roots,
    persistence: 'plain files / format 1',
    privacy: 'Local only; no sessions or token stores collected',
    writeMode: 'Project plans with backups and conflict checks',
    checks,
  };
  if (json) return summary;
  printChecks(checks);
  if (checks.some((check) => check.status === 'fail')) process.exitCode = 1;
  return undefined;
}

export async function runInit(
  store: Store,
  options: { agents?: string; yes?: boolean },
  run: Run = runCommand,
  which: (command: string) => string | null = onPath,
): Promise<void> {
  const wanted = options.agents?.split(',').map((agent) => agent.trim());
  const known = [...integrations, ...manualAgents].map((item) => item.agent);
  const unknown = wanted?.filter((agent) => !known.includes(agent));
  if (unknown?.length)
    throw new Error(`Unknown agent: ${unknown.join(', ')}. Choose from ${known.join(', ')}.`);
  const chosen = integrations.filter(
    (integration) => !wanted || wanted.includes(integration.agent),
  );
  if (!Bun.which('rigshelf'))
    say(
      `${marks.warn} \`rigshelf\` is not on PATH, so agents cannot start it. Install it first: brew install doguyilmaz/tap/rigshelf`,
    );
  let changed = 0;
  for (const integration of chosen) {
    const state = await integrationState(integration, run, which);
    if (state === 'no-cli') {
      if (wanted)
        say(`${marks.info} ${integration.label}: \`${integration.command}\` is not installed`);
      continue;
    }
    if (state === 'connected') {
      say(`${marks.ok} ${integration.label}: already connected`);
      continue;
    }
    if (state === 'incomplete') {
      const advice = managesIntegration(store, integration)
        ? 'Run: rigshelf update'
        : 'Review the external installation with claude plugin list.';
      say(`${marks.warn} ${integration.label}: plugin files are missing. ${advice}`);
      continue;
    }
    if (state === 'unknown') {
      say(
        `${marks.warn} ${integration.label}: could not read its settings; skipped. ${unreadableAdvice(integration)}`,
      );
      continue;
    }
    if (!(await ask(`Connect ${integration.label} (${integration.provides})?`, options.yes))) {
      say(
        `${marks.info} ${integration.label}: skipped${process.stdin.isTTY ? '' : ' (add --yes)'}`,
      );
      continue;
    }
    try {
      await connectIntegration(store, integration, run);
      changed++;
      say(`${marks.ok} ${integration.label}: ${integration.provides} connected`);
    } catch (error) {
      say(`${marks.fail} ${error instanceof Error ? error.message : 'Connection failed'}`);
      process.exitCode = 1;
    }
  }
  for (const agent of manualAgents)
    if (Bun.which(agent.command) && (!wanted || wanted.includes(agent.agent)))
      say(`${marks.info} ${agent.label}: rigshelf connection --agents ${agent.agent}`);
  say();
  if (!inventory(store).assets) say('Next: rigshelf scan, then rigshelf ui');
  else say(`Next: rigshelf ui${changed ? ' (restart connected agents to load Rigshelf)' : ''}`);
}

export async function runUpdate(
  store: Store,
  options: { yes?: boolean; skills?: () => Promise<SkillCheck> },
  run: Run = runCommand,
  which: (command: string) => string | null = onPath,
): Promise<void> {
  const latest = await checkVersion(store.directory, { force: true });
  const channel = await installChannel();
  if (!latest)
    say(
      versionChecksDisabled()
        ? `${marks.info} Release checks are off (RIGSHELF_NO_UPDATE_CHECK or CI)`
        : `${marks.warn} Could not reach GitHub to check for a new release`,
    );
  else if (!newer(latest)) say(`${marks.ok} Rigshelf ${VERSION} is the latest release`);
  else if (channel !== 'binary')
    say(`${marks.warn} Rigshelf ${latest} is available. Run: ${updateCommand(channel)}`);
  else if (await ask(`Update Rigshelf ${VERSION} to ${latest}?`, options.yes)) {
    try {
      const path = await replaceBinary(latest);
      say(`${marks.ok} Updated ${path} to ${latest} (checksum verified)`);
    } catch (error) {
      say(`${marks.fail} ${error instanceof Error ? error.message : 'Update failed'}`);
      process.exitCode = 1;
    }
  } else say(`${marks.info} Rigshelf ${latest} is available; run rigshelf update --yes`);

  if (options.skills) await reportSkills(options.skills, options.yes);

  const records = recordedIntegrations(store).filter((record) => record.agent);
  if (!records.length) {
    say(`${marks.info} No agents connected by Rigshelf yet. Run: rigshelf init`);
    return;
  }
  const repairs: { integration: (typeof integrations)[number]; restore: boolean }[] = [];
  for (const integration of integrations.filter((item) =>
    records.some((record) => record.agent === item.agent),
  )) {
    if (
      !records.some(
        (record) =>
          record.agent === integration.agent && record.scope === integrationScope(integration),
      )
    ) {
      say(
        `${marks.info} ${integration.label}: connected from another account or config folder; left as it is`,
      );
      continue;
    }
    const state = await integrationState(integration, run, which);
    if (state === 'no-cli') say(`${marks.info} ${integration.label}: CLI no longer installed`);
    else if (state === 'unknown')
      say(
        `${marks.warn} ${integration.label}: could not read its settings; left as it is. ${unreadableAdvice(integration)}`,
      );
    else if (state === 'connected' && !integration.refresh)
      say(`${marks.ok} ${integration.label}: connected`);
    else repairs.push({ integration, restore: state === 'missing' });
  }
  if (!repairs.length) return;
  const summary = repairs
    .map(({ integration, restore }) => `${restore ? 'restore' : 'refresh'} ${integration.label}`)
    .join(', ');
  if (!(await ask(`${summary[0]?.toUpperCase()}${summary.slice(1)}?`, options.yes))) {
    say(`${marks.info} Skipped: ${summary}${process.stdin.isTTY ? '' : ' (add --yes)'}`);
    return;
  }
  for (const { integration, restore } of repairs)
    try {
      if (restore) {
        await connectIntegration(store, integration, run);
        say(`${marks.ok} ${integration.label}: restored the ${integration.provides}`);
      } else {
        const backup = await refreshIntegration(store, integration, run);
        if (backup) say(`${marks.info} Previous plugin files saved at ${backup}`);
        say(`${marks.ok} ${integration.label}: refreshed`);
      }
    } catch (error) {
      say(`${marks.fail} ${error instanceof Error ? error.message : 'Repair failed'}`);
      process.exitCode = 1;
    }
}

async function reportSkills(check: () => Promise<SkillCheck>, yes?: boolean): Promise<void> {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  let applying = false;
  try {
    const result = await check();
    if (result.sources && result.failed >= result.sources)
      say(`${marks.warn} Could not reach any library source. Run: rigshelf update-check`);
    else if (result.sources) {
      say(`${marks.ok} Checked ${plural(result.sources - result.failed, 'library source')}`);
      if (result.failed)
        say(
          `${marks.warn} ${plural(result.failed, 'source')} could not be reached. Run: rigshelf update-check`,
        );
    }
    if (result.applied)
      say(`${marks.ok} Applied ${plural(result.applied, 'Skill update')} by your auto policy`);
    if (result.appliedReceipt)
      say(`  ${tint(2, `Undo: rigshelf update-undo ${result.appliedReceipt}`)}`);
    for (const failure of result.applyFailed) {
      say(`${marks.fail} ${failure.path}: ${failure.error}`);
      process.exitCode = 1;
    }
    if (result.skillFailures)
      say(
        `${marks.warn} ${plural(result.skillFailures, 'Skill')} could not be refreshed. Run: rigshelf update-check`,
      );
    if (result.edited)
      say(
        `${marks.info} ${plural(result.edited, 'installed Skill')} edited by hand will not be overwritten`,
      );
    if (!result.updates) return;
    if (
      !(await ask(`Apply ${plural(result.updates, 'Skill update')}? (undo keeps a receipt)`, yes))
    ) {
      say(
        `${marks.info} ${plural(result.updates, 'Skill update')} waiting. Run: rigshelf updates${process.stdin.isTTY ? '' : ', or rigshelf update --yes'}`,
      );
      return;
    }
    applying = true;
    const applied = await result.apply();
    if (applied.receipt)
      say(
        `${marks.ok} Updated ${plural(applied.updated, 'Skill folder')}. Undo: rigshelf update-undo ${applied.receipt}`,
      );
    for (const failure of applied.failed) {
      say(`${marks.fail} ${failure.path}: ${failure.error}`);
      process.exitCode = 1;
    }
  } catch (error) {
    say(
      `${applying ? marks.fail : marks.warn} Skill ${applying ? 'update' : 'check'} failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    if (applying) process.exitCode = 1;
  }
}

/** A short status before the workbench opens in a terminal; stderr only, no network wait. */
export async function greet(store: Store): Promise<void> {
  const latest = await updateReminder(store.directory);
  say(tint(2, `Rigshelf ${VERSION} · ${inventoryLabel(inventory(store))}`));
  if (latest)
    say(
      `${marks.warn} Rigshelf ${latest} is available. Run: ${updateCommand(await installChannel())}`,
    );
  if (!recordedIntegrations(store).length)
    say(`${marks.info} Connect your agents to Rigshelf: rigshelf init`);
  void checkVersion(store.directory);
}
