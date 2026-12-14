import { afterEach, describe, expect, test } from 'bun:test';
import { chmod, mkdir, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compareInventories } from '../src/core/machine-compare';
import { buildMachineInventory, inventoryRoots } from '../src/core/machine-inventory';
import { remoteDoctor, sshArguments } from '../src/core/machine-ssh';
import { buildSyncRequest, prepareSync } from '../src/core/machine-sync';
import { claudeMemoryKey } from '../src/core/memory-locations';
import { createPlan, executePlan } from '../src/core/planner';
import { Store } from '../src/core/store';
import { fixture, sampleSkill } from './helpers';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function sandbox() {
  const value = await fixture();
  cleanups.push(value.cleanup);
  return value;
}

const doctorReport = { rigshelf: '0.0.0', platform: 'test', harnesses: {} };

const loginShells = {
  sh: ['.profile', (bin: string) => `PATH="${bin}:$PATH"\n`],
  bash: ['.profile', (bin: string) => `PATH="${bin}:$PATH"\n`],
  dash: ['.profile', (bin: string) => `PATH="${bin}:$PATH"\n`],
  zsh: ['.zprofile', (bin: string) => `PATH="${bin}:$PATH"\n`],
  fish: ['.config/fish/config.fish', (bin: string) => `set -gx PATH "${bin}" $PATH\n`],
  tcsh: ['.cshrc', (bin: string) => `set path = ("${bin}" $path)\n`],
} as const;

/** Runs the command the way sshd does: the account's login shell with `-c`. */
async function askThrough(
  name: keyof typeof loginShells,
  options: { installed?: boolean; greeting?: boolean } = {},
) {
  const { root, home } = await sandbox();
  const shell = Bun.which(name)!;
  const [file, path] = loginShells[name];
  const bin = join(root, 'bin');
  if (options.installed ?? true) {
    await Bun.write(
      join(bin, 'rigshelf'),
      `#!/bin/sh\nprintf '%s' '${JSON.stringify({ here: doctorReport })}'\n`,
    );
    await chmod(join(bin, 'rigshelf'), 0o755);
  }
  await mkdir(dirname(join(home, file)), { recursive: true });
  await Bun.write(join(home, file), `${path(bin)}${options.greeting ? 'echo Welcome\n' : ''}`);
  return remoteDoctor('box', {
    run: async (args) => {
      expect(args).toEqual(sshArguments('box', 'rigshelf machine doctor --json'));
      const child = Bun.spawn([shell, '-c', args.at(-1)!], {
        env: { HOME: home, SHELL: shell, PATH: '/usr/bin:/bin' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { code: await child.exited, stdout, stderr };
    },
  });
}

describe('remote login shells', () => {
  for (const name of ['sh', 'bash', 'dash', 'zsh', 'fish'] as const) {
    test.skipIf(!Bun.which(name))(`${name} finds Rigshelf on its login PATH`, async () => {
      expect(await askThrough(name)).toEqual(doctorReport);
    });
    test.skipIf(!Bun.which(name))(`${name} reports a missing Rigshelf`, async () => {
      await expect(askThrough(name, { installed: false })).rejects.toThrow(
        'Rigshelf is not installed on box',
      );
    });
  }
  test.skipIf(!Bun.which('tcsh'))('tcsh runs the remote command', async () => {
    expect(await askThrough('tcsh')).toEqual(doctorReport);
  });
  test.skipIf(!Bun.which('tcsh'))('tcsh reports a missing Rigshelf', async () => {
    await expect(askThrough('tcsh', { installed: false })).rejects.toThrow(
      'Rigshelf is not installed on box',
    );
  });
  test('a login file that prints a greeting does not break the report', async () => {
    expect(await askThrough('sh', { greeting: true })).toEqual(doctorReport);
  });
});

async function repository(path: string) {
  await Bun.write(
    join(path, '.git/config'),
    '[remote "origin"]\n\turl = git@example.invalid:team/app.git\n',
  );
}

async function machines() {
  const laptop = await sandbox();
  const server = new Store(join(laptop.root, 'server-data'));
  cleanups.unshift(async () => server.close());
  const serverHome = join(laptop.root, 'server-home');
  await repository(laptop.project);
  await repository(join(serverHome, 'Developer/app'));
  const memory = join(
    laptop.home,
    '.claude/projects',
    claudeMemoryKey(laptop.project),
    'memory/MEMORY.md',
  );
  await Bun.write(memory, 'note\n');
  const request = async () =>
    buildSyncRequest(laptop.store, [laptop.project], { home: laptop.home, localFiles: false });
  const prepare = async (home = serverHome) =>
    prepareSync(
      server,
      (await request()).request,
      await inventoryRoots(server, [join(home, 'Developer')]),
      { home },
    );
  return { laptop, server, serverHome, request, prepare };
}

describe('dotfiles homes', () => {
  test('memory applies when the server ~/.claude links into dotfiles', async () => {
    const { server, serverHome, prepare } = await machines();
    await mkdir(join(serverHome, 'dotfiles/claude/projects'), { recursive: true });
    await symlink(join(serverHome, 'dotfiles/claude'), join(serverHome, '.claude'));
    const [project] = (await prepare()).projects;
    await executePlan(server, project!.memoryPlanId!, 'apply');
  });

  test('a nested link in the server rules folder is reported and left untouched', async () => {
    const { laptop, serverHome, prepare } = await machines();
    await Bun.write(join(laptop.home, '.claude/rules/style.md'), 'style\n');
    await mkdir(join(serverHome, '.claude'), { recursive: true });
    await mkdir(join(serverHome, 'dotfiles/rules'), { recursive: true });
    await symlink(join(serverHome, 'dotfiles/rules'), join(serverHome, '.claude/rules'));
    const claude = (await prepare()).global.find((value) => value.root === '.claude');
    expect(claude?.skipped?.join(' ')).toContain('Refusing linked output: rules/style.md');
    expect(claude?.files).toBe(0);
    expect(claude?.planId).toBeUndefined();
  });

  test('a linked guidance file on this machine is sent or named', async () => {
    const { laptop, request } = await machines();
    await Bun.write(join(laptop.home, 'dotfiles/CLAUDE.md'), 'guidance\n');
    await symlink(join(laptop.home, 'dotfiles/CLAUDE.md'), join(laptop.home, '.claude/CLAUDE.md'));
    const { request: sent, withheld } = await request();
    const names = [
      ...(sent.globalFiles ?? []).map((file) => `~/${file.root}/${file.path}`),
      ...withheld.map((value) => value.name),
    ];
    expect(names).toContain('~/.claude/CLAUDE.md');
    const local = await buildMachineInventory({ home: laptop.home, roots: [] });
    const remote = { ...local, global: [] };
    expect(
      compareInventories(local, remote).global.rows.find((row) => row.key === '.claude/CLAUDE.md')
        ?.action,
    ).toBe('set-up-manually');
  });

  test('every plan applies when the server home is reached through a link', async () => {
    const { laptop, server, serverHome, prepare } = await machines();
    const skill = sampleSkill(laptop.store);
    const kit = await createPlan(laptop.store, {
      projectPath: laptop.project,
      providers: ['claude'],
      entryIds: [skill.id],
      requirements: '',
      includeRules: false,
      allowReviewed: false,
    });
    await executePlan(laptop.store, kit.id, 'apply');
    await Bun.write(join(laptop.home, '.claude/CLAUDE.md'), 'guidance\n');
    await mkdir(join(serverHome, '.claude/projects'), { recursive: true });
    const linked = join(laptop.root, 'linked-home');
    await symlink(serverHome, linked);
    const prepared = await prepare(linked);
    const [project] = prepared.projects;
    expect(project?.error).toBeUndefined();
    const plans = [
      project?.planId,
      project?.memoryPlanId,
      ...prepared.global.map((value) => value.planId),
    ];
    expect(plans.every(Boolean)).toBe(true);
    for (const id of plans) await executePlan(server, id!, 'apply');
  });

  test('a linked or mistyped project root never widens to the home folder', async () => {
    const { root, store } = await sandbox();
    await mkdir(join(root, 'volume/work'), { recursive: true });
    await symlink(join(root, 'volume/work'), join(root, 'work'));
    expect(await inventoryRoots(store, [join(root, 'work')])).toEqual([join(root, 'volume/work')]);
    await expect(inventoryRoots(store, [join(root, 'missing')])).rejects.toThrow('--root');
  });
});
