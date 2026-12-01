import { readBounded } from './bounded-read';
import type { Entry } from './model';

const registry = 'https://registry.npmjs.org';
const version =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;
const packageSpec = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@([^@]+))?$/;

export interface NpmReference {
  name: string;
  requested: string;
}

/** Recognize an unambiguous registry package; no shell parsing, config expansion or process launch. */
export function npmReference(entry: Entry | undefined): NpmReference | undefined {
  let spec: string | undefined;
  if (entry?.kind === 'plugin' && entry.plugin?.manifest === 'npm') spec = entry.plugin.nativeId;
  const mcp = entry?.mcp;
  if (
    entry?.kind === 'mcp' &&
    mcp?.transport === 'stdio' &&
    ['npx', 'bunx'].includes(mcp.command ?? '')
  ) {
    spec = mcp.args.find((arg) => !['-y', '--yes', '--bun'].includes(arg));
  }
  if (!spec || spec.length > 300) return;
  const match = packageSpec.exec(spec);
  if (!match || match[1].length > 214) return;
  const requested = match[2] ?? 'latest';
  if (requested !== 'latest' && !version.test(requested)) return;
  return { name: match[1], requested };
}

export async function checkPublishedVersion(
  entry: Entry | undefined,
  expectedName: string,
  signal: AbortSignal,
) {
  const target = npmReference(entry);
  if (!target || target.name !== expectedName)
    throw new Error('Refresh the Snapshot and review the package name.');
  const response = await fetch(`${registry}/${encodeURIComponent(target.name)}/latest`, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`npm registry request failed (HTTP ${response.status}).`);
  }
  const bytes = await readBounded(
    response.body,
    1024 * 1024,
    () => new Error('Package metadata exceeds the size limit.'),
  );
  const data = JSON.parse(bytes.toString('utf8'));
  if (
    data?.name !== target.name ||
    typeof data.version !== 'string' ||
    data.version.length > 100 ||
    !version.test(data.version)
  )
    throw new Error('The registry returned unexpected package metadata.');
  return { latest: data.version as string };
}
