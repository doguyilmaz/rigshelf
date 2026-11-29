import { Context, Effect, Layer, Schema } from 'effect';
import { readBounded } from '../core/bounded-read';
import type { Mcp, Source } from '../core/model';
import { route } from '../core/service';
import { discoverSourceSkills, refreshSourceSkills } from '../core/upstream';
import { Catalog } from './Catalog';

export class LinkError extends Schema.TaggedError<LinkError>()('LinkError', {
  message: Schema.String,
}) {}

export type Candidate =
  | {
      type: 'repo';
      id: string;
      repo: string;
      skills: string[];
      label: string;
      reason: string;
      known: boolean;
    }
  | {
      type: 'mcp';
      id: string;
      name: string;
      label: string;
      reason: string;
      mcp: Mcp;
      known: boolean;
    }
  | { type: 'reference'; id: string; url: string; label: string; reason: string; known: boolean };

export interface Resolution {
  input: string;
  candidates: Candidate[];
  note?: string;
}

export interface AddResult {
  added: { label: string; skills: number }[];
  failed: { label: string; error: string }[];
}

const MAX_LINES = 60;
/** Pinned so a search never runs an unreviewed release; it receives no keys or tokens. */
const SKILLS_CLI = 'skills@1.9.1';
const MAX_CANDIDATES_PER_LINE = 40;
const AWESOME_LIMIT = 80;
const fail = (message: string) => new LinkError({ message });

async function fetchText(url: string, limit = 2 * 1024 * 1024): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Rigshelf-Workbench/0.2', Accept: 'text/html,application/json,*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const bytes = await readBounded(response.body, limit, () => new Error('Response too large'));
  return new TextDecoder().decode(bytes);
}

const repoPattern = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const clean = (repo: string) => repo.replace(/\.git$/, '').replace(/[).,]+$/, '');

/** Pulls owner/repo (and optional path/skill) out of every GitHub and skills.sh link in a text. */
export function linksIn(text: string): { repo: string; skill?: string; path?: string }[] {
  const found = new Map<string, { repo: string; skill?: string; path?: string }>();
  for (const match of text.matchAll(
    /https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)(?:\/(?:tree|blob)\/[^/\s]+\/([^\s?#)"']+))?/g,
  )) {
    const repo = clean(match[1]);
    const path = match[2]?.replace(/\/SKILL\.md$/, '');
    const skill = path?.split('/').at(-1);
    found.set(`${repo}:${skill ?? ''}`, { repo, skill, path });
  }
  for (const match of text.matchAll(
    /https?:\/\/skills\.sh\/([\w.-]+)\/([\w.-]+)(?:\/([\w.-]+))?/g,
  )) {
    const repo = clean(`${match[1]}/${match[2]}`);
    found.set(`${repo}:${match[3] ?? ''}`, { repo, skill: match[3] });
  }
  for (const match of text.matchAll(
    /(?:skills|add-skill)\s+(?:add\s+)?([\w.-]+\/[\w.-]+)(?:@([\w.-]+))?(?:.*?--skill[= ]([\w.-]+))?/g,
  )) {
    const repo = clean(match[1]);
    const skill = match[2] ?? match[3];
    found.set(`${repo}:${skill ?? ''}`, { repo, skill });
  }
  for (const match of text.matchAll(/\/plugin marketplace add ([\w.-]+\/[\w.-]+)/g))
    found.set(`${clean(match[1])}:`, { repo: clean(match[1]) });
  return [...found.values()];
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** Parses `bunx skills find` output lines such as `owner/repo@skill 1.2K installs`. */
export function parseSkillsFind(output: string): { repo: string; skill: string }[] {
  const plain = output.replace(ANSI, '');
  const result: { repo: string; skill: string }[] = [];
  for (const match of plain.matchAll(/^([\w.-]+\/[\w.-]+)@([\w.-]+)/gm))
    result.push({ repo: match[1], skill: match[2] });
  return result.slice(0, 8);
}

function registryMcp(server: Record<string, unknown>): Mcp | undefined {
  const remotes = server.remotes as { type?: string; url?: string }[] | undefined;
  const remote = remotes?.find((item) => item.url?.startsWith('https://'));
  if (remote?.url)
    return {
      transport: remote.type === 'sse' ? 'sse' : 'http',
      url: remote.url,
      args: [],
      env: {},
      headers: {},
    } as Mcp;
  const packages = server.packages as
    | { registryType?: string; identifier?: string; version?: string }[]
    | undefined;
  const npm = packages?.find((item) => item.registryType === 'npm' && item.identifier);
  if (npm?.identifier)
    return {
      transport: 'stdio',
      command: 'npx',
      args: ['-y', npm.version ? `${npm.identifier}@${npm.version}` : npm.identifier],
      env: {},
      headers: {},
    } as Mcp;
  return undefined;
}

export class LinkResolver extends Context.Service<
  LinkResolver,
  {
    readonly resolve: (input: string) => Effect.Effect<Resolution[], LinkError>;
    readonly add: (candidates: Candidate[], importAll: boolean) => Effect.Effect<AddResult>;
  }
>()('rigshelf/services/LinkResolver') {
  static readonly layer = Layer.effect(
    LinkResolver,
    Effect.gen(function* () {
      const { store } = yield* Catalog;
      const knownRepo = (repo: string) =>
        store
          .sources()
          .some(
            (source) => source.url.toLowerCase() === `https://github.com/${repo}`.toLowerCase(),
          );
      const knownEntry = (name: string) => store.entries(true).some((entry) => entry.name === name);
      const repoCandidate = (repo: string, skills: string[], reason: string): Candidate => ({
        type: 'repo',
        id: `repo:${repo}:${skills.join(',')}`,
        repo,
        skills,
        label: skills.length ? `${repo} (${skills.join(', ')})` : repo,
        reason,
        known: skills.length ? skills.every(knownEntry) : knownRepo(repo),
      });

      const skillsFind = (query: string) =>
        Effect.promise(async () => {
          const child = Bun.spawn(['bunx', SKILLS_CLI, 'find', query], {
            stdout: 'pipe',
            stderr: 'ignore',
            stdin: 'ignore',
            env: {
              PATH: process.env.PATH ?? '',
              HOME: process.env.HOME ?? '',
              TMPDIR: process.env.TMPDIR ?? '/tmp',
              NO_COLOR: '1',
              CI: '1',
            },
          });
          const timer = setTimeout(() => child.kill(), 25_000);
          const output = await new Response(child.stdout).text().catch(() => '');
          clearTimeout(timer);
          return parseSkillsFind(output);
        });

      const mcpSearch = (query: string) =>
        Effect.promise(async () => {
          try {
            const data = JSON.parse(
              await fetchText(
                `https://registry.modelcontextprotocol.io/v0/servers?search=${encodeURIComponent(query)}&limit=5`,
              ),
            ) as { servers?: { server: Record<string, unknown> }[] };
            return (data.servers ?? []).flatMap(({ server }) => {
              const mcp = registryMcp(server);
              const name = String(server.name ?? '');
              if (!mcp || !name) return [];
              const short =
                name.split('/').at(-1) === 'mcp'
                  ? (name.split('/')[0].split('.').at(-2) ?? name)
                  : name.split('/').at(-1)!;
              return [
                {
                  type: 'mcp' as const,
                  id: `mcp:${name}`,
                  name: short.replace(/[^\w-]/g, '-').toLowerCase(),
                  label: `${name} ${server.version ? `v${server.version}` : ''}`.trim(),
                  reason: String(server.description ?? 'From the MCP registry'),
                  mcp,
                  known: knownEntry(short),
                },
              ];
            });
          } catch {
            return [];
          }
        });

      const resolveLine = Effect.fnUntraced(function* (line: string) {
        const candidates: Candidate[] = [];
        let note: string | undefined;
        const links = linksIn(line);
        const url = line.match(/https?:\/\/[^\s]+/)?.[0];
        const host = url ? new URL(url).hostname.replace(/^www\./, '') : '';
        if (host === 'skills.sh' && /^https?:\/\/(?:www\.)?skills\.sh\/[\w.-]+\/?$/.test(url!)) {
          const owner = url!.split('/').filter(Boolean).at(-1)!;
          const html = yield* Effect.promise(() => fetchText(url!).catch(() => ''));
          const repos = new Map<string, Set<string>>();
          for (const match of html.matchAll(
            new RegExp(`${owner}/([\\w.-]+)(?:/([\\w.-]+))?`, 'g'),
          )) {
            const set = repos.get(match[1]) ?? new Set<string>();
            if (match[2]) set.add(match[2]);
            repos.set(match[1], set);
          }
          for (const [repo, skills] of repos)
            candidates.push(
              repoCandidate(`${owner}/${repo}`, [], `${skills.size} Skills listed on skills.sh`),
            );
          if (!repos.size) note = 'No repositories were found on that skills.sh page.';
        } else if ((host === 'x.com' || host === 'twitter.com') && /\/status\/\d+/.test(url!)) {
          const embed = yield* Effect.promise(() =>
            fetchText(
              `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(url!.replace('x.com', 'twitter.com'))}`,
            )
              .then((text) => JSON.parse(text) as { html?: string; author_url?: string })
              .catch(() => ({}) as { html?: string; author_url?: string }),
          );
          const text = (embed.html ?? '')
            .replace(/<br\s*\/?>/g, '\n')
            .replace(/<a [^>]*href="([^"]+)"[^>]*>/g, ' $1 ')
            .replace(/<[^>]+>/g, ' ');
          const handle = embed.author_url?.split('/').at(-1)?.toLowerCase();
          for (const link of linksIn(text))
            candidates.push(
              repoCandidate(link.repo, link.skill ? [link.skill] : [], 'Linked in the post'),
            );
          for (const short of text.match(/https:\/\/t\.co\/\w+/g) ?? []) {
            const target = yield* Effect.promise(() =>
              fetch(short, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
                .then((response) => response.headers.get('location') ?? '')
                .catch(() => ''),
            );
            for (const link of linksIn(target))
              candidates.push(
                repoCandidate(link.repo, link.skill ? [link.skill] : [], 'Linked in the post'),
              );
          }
          const mentioned = [...text.matchAll(/(?:^|\s)\/([a-z][\w-]{2,40})\b/g)].map(
            (match) => match[1],
          );
          for (const name of mentioned.slice(0, 3)) {
            const found = yield* skillsFind(name);
            const ordered = [
              ...found.filter((item) => handle && item.repo.toLowerCase().startsWith(`${handle}/`)),
              ...found.filter(
                (item) => !handle || !item.repo.toLowerCase().startsWith(`${handle}/`),
              ),
            ];
            for (const item of ordered.slice(0, 3))
              candidates.push(
                repoCandidate(
                  item.repo,
                  [item.skill],
                  `Matches “/${name}” from the post on skills.sh`,
                ),
              );
          }
          if (!candidates.length)
            note = embed.html
              ? 'The post has no link Rigshelf could follow. Paste the repository or the Skill name.'
              : 'The post could not be read. Paste its text or the repository instead.';
        } else if (links.length) {
          for (const link of links) {
            if (/awesome/i.test(link.repo) && !link.skill) {
              const readme = yield* Effect.promise(() =>
                fetchText(`https://raw.githubusercontent.com/${link.repo}/HEAD/README.md`).catch(
                  () => '',
                ),
              );
              const listed = linksIn(readme)
                .filter((item) => item.repo.toLowerCase() !== link.repo.toLowerCase())
                .slice(0, AWESOME_LIMIT);
              if (listed.length) {
                note = `${listed.length} repositories are listed in this collection; pick the ones you want.`;
                for (const item of listed)
                  candidates.push(
                    repoCandidate(
                      item.repo,
                      item.skill ? [item.skill] : [],
                      `Listed in ${link.repo}`,
                    ),
                  );
                continue;
              }
            }
            candidates.push(
              repoCandidate(link.repo, link.skill ? [link.skill] : [], 'Repository link'),
            );
          }
        } else if (repoPattern.test(line)) candidates.push(repoCandidate(line, [], 'owner/repo'));
        else if (url)
          candidates.push({
            type: 'reference',
            id: `ref:${url}`,
            url,
            label: url,
            reason: 'Saved as a reference; Rigshelf found no Skill or MCP server here.',
            known: store.sources().some((source: Source) => source.url === url),
          });
        else {
          const wantsMcp = /\bmcp\b/i.test(line);
          const query = line.replace(/\bmcp\b|\bskill\b/gi, '').trim();
          if (query.length >= 2) {
            if (wantsMcp) candidates.push(...(yield* mcpSearch(query)));
            for (const item of yield* skillsFind(query))
              candidates.push(repoCandidate(item.repo, [item.skill], 'Found on skills.sh'));
            if (!wantsMcp && !candidates.length) candidates.push(...(yield* mcpSearch(query)));
          }
          if (!candidates.length) note = 'Nothing matched. Try a repository or a link.';
        }
        const unique = new Map(candidates.map((candidate) => [candidate.id, candidate]));
        return {
          input: line,
          candidates: [...unique.values()].slice(0, MAX_CANDIDATES_PER_LINE),
          note,
        };
      });

      return LinkResolver.of({
        resolve: Effect.fn('LinkResolver.resolve')(function* (input: string) {
          const lines = input
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line && !line.startsWith('#'));
          if (!lines.length) return yield* fail('Paste at least one link, command or name.');
          if (lines.length > MAX_LINES)
            return yield* fail(`Paste at most ${MAX_LINES} lines at a time.`);
          return yield* Effect.forEach(lines, resolveLine, { concurrency: 4 });
        }),
        add: Effect.fn('LinkResolver.add')(function* (candidates: Candidate[], importAll: boolean) {
          const result: AddResult = { added: [], failed: [] };
          for (const candidate of candidates) {
            const outcome = yield* Effect.tryPromise({
              try: async () => {
                if (candidate.type === 'mcp') {
                  await route(store, 'POST', 'mcp', {
                    name: candidate.name,
                    mcp: candidate.mcp,
                    tags: ['mcp-registry'],
                  });
                  return 1;
                }
                if (candidate.type === 'reference') {
                  await route(store, 'POST', 'sources', { input: candidate.url, research: false });
                  return 0;
                }
                const source = (await route(store, 'POST', 'sources', {
                  input: `https://github.com/${candidate.repo}`,
                  research: false,
                })) as Source;
                const list = await discoverSourceSkills(store, source.id);
                const wanted = candidate.skills.length
                  ? list.filter((item) => candidate.skills.includes(item.name))
                  : importAll
                    ? list.slice(0, 60)
                    : [];
                if (wanted.length)
                  await refreshSourceSkills(
                    store,
                    source.id,
                    wanted.map((item) => item.path),
                  );
                return wanted.length;
              },
              catch: (error) => (error instanceof Error ? error.message : 'Failed'),
            }).pipe(Effect.result);
            if (outcome._tag === 'Success')
              result.added.push({ label: candidate.label, skills: outcome.success });
            else result.failed.push({ label: candidate.label, error: String(outcome.failure) });
          }
          return result;
        }),
      });
    }),
  );
}
