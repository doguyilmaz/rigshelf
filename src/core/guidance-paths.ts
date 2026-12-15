import { lstat, readlink, realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { readLocalBytes } from './local-files';
import { assertWritePath, inside } from './safety';

export interface GuidanceLink {
  source: string;
  target: string;
}

export async function guidanceTarget(project: string, source: string): Promise<string> {
  const path = join(project, source);
  const info = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!info?.isSymbolicLink()) return source;
  const refused = new Error(
    `Refusing linked output: ${source}. Choose a direct link to an existing Markdown file inside the project.`,
  );
  const link = await readlink(path);
  const absolute = resolve(project, link);
  if (!inside(project, absolute) || link.split(sep).includes('..')) throw refused;
  const target = relative(project, absolute).split(sep).join('/');
  const parts = target.split('/');
  if (
    !/\.md$/i.test(target) ||
    /[\\:]|\p{Cc}/u.test(target) ||
    parts.some((part) => part.startsWith('.') || /^(?:node_modules|skill\.md)$/i.test(part))
  )
    throw refused;
  await assertWritePath(project, target);
  let folder = project;
  for (const component of parts.slice(0, -1)) {
    folder = join(folder, component);
    const marker = await lstat(join(folder, '.git')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (marker) throw refused;
  }
  const file = await lstat(absolute).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  // The two native aliases have historically supported creating the other file.
  if (
    !file &&
    ((source === 'CLAUDE.md' && target === 'AGENTS.md') ||
      (source === 'AGENTS.md' && target === 'CLAUDE.md'))
  )
    return target;
  if (!file?.isFile() || file.nlink !== 1) throw refused;
  const actual = await realpath(path);
  if (!inside(project, actual) || actual.toLowerCase() !== absolute.toLowerCase()) throw refused;
  return relative(project, actual).split(sep).join('/');
}

export async function readGuidance(project: string, target: string): Promise<string | undefined> {
  const path = await assertWritePath(project, target);
  try {
    const bytes = await readLocalBytes(path, 512 * 1024);
    if (bytes.includes(0)) throw new Error(`Expected a text file: ${target}`);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
}
