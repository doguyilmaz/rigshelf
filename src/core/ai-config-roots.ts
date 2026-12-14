import { lstat, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import {
  type AiConfigRoot,
  dependencyDirectories,
  privateRuntimeDirectories,
  skillPaths,
} from './inventory-paths';
import type { Settings } from './model';
import { inside } from './safety';
import type { Store } from './store';

const MAX_PROFILES = 128;
const PROFILE_PROVIDERS = ['claude', 'codex'] as const;
export async function userAiRoots(
  home: string,
  skipped: string[],
  environment: NodeJS.ProcessEnv = home === homedir() ? process.env : {},
  custom: Settings['aiConfigRoots'] = [],
): Promise<AiConfigRoot[]> {
  const roots: AiConfigRoot[] = skillPaths.map(([path, provider]) => ({
    path: join(home, path.split('/')[0]!),
    provider,
    origin: 'default',
  }));
  roots.push(
    ...[
      ['.config/opencode', 'opencode'],
      ['.gemini/config', 'antigravity'],
      ['.gemini/antigravity', 'antigravity'],
      ['.gemini/antigravity-cli', 'antigravity'],
      ['.gemini/antigravity-ide', 'antigravity'],
    ].map(([path, provider]) => ({
      path: join(home, path!),
      provider: provider!,
      origin: 'default' as const,
    })),
  );
  for (const [name, provider] of [
    ['CLAUDE_CONFIG_DIR', 'claude'],
    ['CODEX_HOME', 'codex'],
    ['OPENCODE_CONFIG_DIR', 'opencode'],
  ] as const)
    if (environment[name])
      roots.push({
        path: resolve(environment[name]!),
        provider,
        origin: 'environment',
        ...(provider === 'claude' &&
        environment.CLAUDE_CODE_PROJECT_DIR_NAME &&
        /^[^/\\\0\r\n]{1,256}$/.test(environment.CLAUDE_CODE_PROJECT_DIR_NAME) &&
        !['.', '..'].includes(environment.CLAUDE_CODE_PROJECT_DIR_NAME)
          ? { memoryProjectName: environment.CLAUDE_CODE_PROJECT_DIR_NAME }
          : {}),
      });
  const profileBase = join(home, '.aims/profiles');
  const canonicalBase = await realpath(profileBase).catch(() => undefined);
  for (const provider of PROFILE_PROVIDERS) {
    const profiles = await readdir(join(profileBase, provider), { withFileTypes: true }).catch(
      () => [],
    );
    if (profiles.length > MAX_PROFILES)
      skipped.push(`${profileBase}/${provider}: AI profile limit reached.`);
    for (const profile of profiles.slice(0, MAX_PROFILES)) {
      if (!profile.isDirectory() && !profile.isSymbolicLink()) continue;
      const path = join(profileBase, provider, profile.name);
      const canonical = await realpath(path).catch(() => undefined);
      if (canonical && canonicalBase && inside(canonicalBase, canonical))
        roots.push({ path, provider, origin: 'aims' });
      else skipped.push(`${path}: External AI profile directory excluded.`);
    }
  }
  // T3 Code keeps one private home per provider profile: Codex shadows and Antigravity profiles.
  const t3Base = join(home, '.t3/userdata/providers');
  const canonicalT3 = await realpath(t3Base).catch(() => undefined);
  const t3Roots: { path: string; provider: string }[] = [];
  for (const profile of (
    await readdir(join(t3Base, 'codex'), { withFileTypes: true }).catch(() => [])
  ).slice(0, MAX_PROFILES))
    if (profile.isDirectory())
      t3Roots.push({ path: join(t3Base, 'codex', profile.name, 'shadow'), provider: 'codex' });
  for (const profile of (
    await readdir(join(t3Base, 'antigravity'), { withFileTypes: true }).catch(() => [])
  ).slice(0, MAX_PROFILES))
    if (profile.isDirectory()) {
      t3Roots.push({ path: join(t3Base, 'antigravity', profile.name), provider: 'gemini' });
      t3Roots.push({
        path: join(t3Base, 'antigravity', profile.name, 'antigravity-cli'),
        provider: 'antigravity',
      });
      t3Roots.push({
        path: join(t3Base, 'antigravity', profile.name, 'config'),
        provider: 'antigravity',
      });
    }
  for (const root of t3Roots) {
    const canonical = await realpath(root.path).catch(() => undefined);
    if (canonical && canonicalT3 && inside(canonicalT3, canonical))
      roots.push({ path: root.path, provider: root.provider, origin: 't3' });
  }
  const canonicalHome = await realpath(home).catch(() => resolve(home));
  for (const root of custom) {
    const path = resolve(root.path.startsWith('~/') ? join(home, root.path.slice(2)) : root.path);
    const canonical = await realpath(path).catch(() => undefined);
    if (
      !canonical ||
      canonical === canonicalHome ||
      resolve(canonical, '..') === canonical ||
      canonical
        .split(sep)
        .some((part) => privateRuntimeDirectories.has(part) || dependencyDirectories.has(part))
    ) {
      skipped.push(
        `${path}: Choose an existing, specific AI configuration folder, not a home or filesystem root.`,
      );
      continue;
    }
    roots.push({ path, provider: root.provider, origin: 'custom' });
  }
  const seen = new Set<string>();
  const result: AiConfigRoot[] = [];
  for (const root of roots) {
    const info = await lstat(root.path).catch(() => undefined);
    if (!info || (!info.isDirectory() && !info.isSymbolicLink())) continue;
    const canonical = await realpath(root.path).catch(() => undefined);
    if (
      !canonical ||
      canonical.split(sep).some((part) => ['.ssh', '.aws', '.gnupg', '.azure'].includes(part)) ||
      (inside(canonicalHome, canonical) &&
        relative(canonicalHome, canonical)
          .split(sep)
          .some((part) => privateRuntimeDirectories.has(part)))
    ) {
      skipped.push(`${root.path}: Private account or unavailable AI config target excluded.`);
      continue;
    }
    const key = `${root.provider}:${resolve(root.path)}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(root);
    } else if (root.memoryProjectName)
      result.find(
        (item) => item.provider === root.provider && resolve(item.path) === resolve(root.path),
      )!.memoryProjectName = root.memoryProjectName;
  }
  return result;
}

/** The user-level roots Rigshelf reads, with a warning for each one it skipped. */
export async function observedAiRoots(store: Store) {
  const warnings: string[] = [];
  const roots = await userAiRoots(homedir(), warnings, process.env, store.settings().aiConfigRoots);
  return { roots, warnings };
}
export type ObservedAiRoots = Awaited<ReturnType<typeof observedAiRoots>>;
