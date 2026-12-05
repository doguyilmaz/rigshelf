import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import type { Report } from '../api/schemas';
import type { Project } from '../core/model';

export type { Report } from '../api/schemas';

import { inside, now, redact } from '../core/safety';
import { inventoryScan } from '../core/scan-lifecycle';
import { scan } from '../core/scanner';
import type { Store } from '../core/store';

/** Paths agents write when they add Skills, MCP servers, Plugins, rules or memory. */
const AI_PATH =
  /(?:^|\/)(?:\.claude|\.codex|\.agents|\.kiro|\.grok|\.gemini|\.opencode|\.cursor|\.github)\/|(?:^|\/)(?:AGENTS|CLAUDE|GEMINI|MEMORY)(?:\.local)?\.md$|(?:^|\/)\.mcp\.json$|(?:^|\/)skills-lock\.json$|(?:^|\/)SKILL\.md$/;
const INSTALL_COMMAND =
  /\b(?:skills\s+(?:add|update|remove)|add-skill|plugin\s+(?:install|add|update|remove|marketplace)|mcp\s+(?:add|remove))\b/;

export const ReportSchema = z.object({
  path: z.string().min(1).max(4096),
  action: z.enum(['added', 'updated', 'removed', 'changed']).default('changed'),
  kind: z.string().max(40).optional(),
  name: z.string().max(200).optional(),
  agent: z.string().max(60).optional(),
  note: z.string().max(1000).optional(),
});
export type ReportInput = z.input<typeof ReportSchema>;

const MAX_REPORTS = 200;

export function isAiPath(path: string): boolean {
  return AI_PATH.test(path);
}

function projectFor(store: Store, path: string): Project | undefined {
  return store
    .projects()
    .filter((project) => inside(project.path, path))
    .sort((left, right) => right.path.length - left.path.length)[0];
}

/** Records what an agent changed; the open workbench rescans reported projects shortly after. */
/** Strictly increasing timestamps keep the rescan cursor from skipping same-millisecond reports. */
function createdAfter(latest?: string): string {
  const current = now();
  return latest && current <= latest ? new Date(Date.parse(latest) + 1).toISOString() : current;
}

export function recordReport(store: Store, raw: ReportInput): Report {
  const input = ReportSchema.parse(raw);
  const path = isAbsolute(input.path) ? resolve(input.path) : resolve(process.cwd(), input.path);
  const project = projectFor(store, path);
  const report: Report = {
    id: randomUUID(),
    path,
    action: input.action,
    kind: input.kind,
    name: input.name,
    agent: input.agent,
    note: input.note && redact(input.note),
    projectId: project?.id,
    createdAt: createdAfter(recentReports(store, 1)[0]?.createdAt),
  };
  store.put('report', report);
  const old = store
    .list<Report>('report')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(MAX_REPORTS);
  for (const item of old) store.remove('report', item.id);
  store.event('report', `${input.agent ?? 'agent'} ${input.action} ${input.name ?? path}`);
  return report;
}

export function recentReports(store: Store, limit = 30): Report[] {
  return store
    .list<Report>('report')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, limit);
}

/** Turns a Claude Code / Codex hook payload into a report when it touched an AI asset. */
export function reportFromHook(payload: unknown): ReportInput | undefined {
  const value = payload as {
    tool_name?: string;
    tool_input?: { file_path?: string; path?: string; command?: string };
    cwd?: string;
  };
  const input = value?.tool_input;
  const file = input?.file_path ?? input?.path;
  if (file && isAiPath(file))
    return { path: file, action: 'changed', agent: 'hook', note: value.tool_name };
  if (input?.command && INSTALL_COMMAND.test(input.command) && value.cwd)
    return {
      path: value.cwd,
      action: 'changed',
      agent: 'hook',
      note: input.command.slice(0, 300),
    };
  return undefined;
}

/** Report-triggered scans each write an inventory checkpoint; keep them at most this frequent. */
const MIN_SCAN_INTERVAL_MS = 5 * 60_000;

/** Rescans the projects named by reports that arrived since the last pass, at most every 5 minutes. */
export async function processPendingReports(store: Store, at = Date.now()): Promise<number> {
  const cursor = store.get<{ id: string; at: string; scannedAt?: number }>('report-cursor', 'main');
  const pending = recentReports(store, MAX_REPORTS).filter(
    (report) => report.createdAt > (cursor?.at ?? ''),
  );
  if (!pending.length) return 0;
  if (cursor?.scannedAt && at - cursor.scannedAt < MIN_SCAN_INTERVAL_MS) return 0;
  const roots = [
    ...new Set(
      pending.flatMap((report) =>
        report.projectId ? (store.get<Project>('project', report.projectId)?.path ?? []) : [],
      ),
    ),
  ];
  const globals = pending.some((report) => !report.projectId && inside(homedir(), report.path));
  if (roots.length || globals) {
    try {
      await inventoryScan(store).run(() =>
        scan(store, { roots, globals, exactProject: roots.length > 0 }),
      );
    } catch {
      return 0;
    }
  }
  store.put('report-cursor', { id: 'main', at: pending[0].createdAt, scannedAt: at });
  return pending.length;
}
