import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';
import { scan } from '../src/core/scanner';
import { startServer } from '../src/server';
import { fixture, freePort } from '../tests/helpers';
import { assertSurfaceFits } from './layout-check';
import { navigateTo } from './ui-navigation';

const data = await fixture();
const shots = resolve('.local/qa/project-design');
const cases = [
  {
    name: 'Atlas Mobile',
    path: 'studio/apps/mobile',
    files: {
      'package.json': JSON.stringify({ dependencies: { expo: '1', 'react-native': '1' } }),
      'CLAUDE.md': 'Review local changes.',
      '.codex/config.toml': '# reviewer',
      '.gemini/agents/read.md': 'Read the project.',
      '.claude/agents/read.md': 'Read the mobile workspace.',
      '.kiro/agents/reviewer.json': '{"name":"reviewer"}',
      '.gitignore': '.claude/skills',
      '.claude/skills/layout/SKILL.md':
        '---\nname: layout\ndescription: Check layouts\n---\nRead the screen.',
      '.codex/skills/layout/SKILL.md':
        '---\nname: layout\ndescription: Check layouts\n---\nRead the screen at narrow widths.',
    },
  },
  {
    name: 'Atlas Web',
    path: 'studio/atlas-web',
    files: {
      'package.json': '{"dependencies":{"next":"1","react":"1"}}',
      'GEMINI.md': 'Review the frontend.',
      'opencode.json': '{}',
    },
  },
  {
    name: 'Beacon CLI',
    path: 'tools/beacon',
    files: {
      'package.json': '{"bin":"./bin.ts","devDependencies":{"typescript":"1"}}',
      'AGENTS.md': 'Shared instructions.',
    },
  },
  {
    name: 'Field Notes',
    path: 'personal/apps/mobile',
    files: {
      'FieldNotes.xcodeproj/project.pbxproj': 'SDKROOT = iphoneos; SWIFT_VERSION = 6.0;',
      'CLAUDE.md': 'Read the notes.',
    },
  },
  {
    name: 'Harbor API',
    path: 'services/harbor',
    files: {
      'package.json': '{"dependencies":{"hono":"1"}}',
      '.codex/config.toml': '# Local configuration',
    },
  },
  {
    name: 'Lumen Studio',
    path: 'desktop/lumen',
    files: {
      'Package.swift': '// swift-tools-version: 6.0\nplatforms: [.macOS(.v15)]',
      'opencode.json': '{}',
    },
  },
  {
    name: 'Pocket Arcade',
    path: 'games/pocket-arcade',
    files: {
      'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 6000.0.0f1',
      'CLAUDE.md': 'Review game assets.',
    },
  },
  {
    name: 'Waypoint',
    path: 'labs/waypoint',
    files: {
      'package.json': '{"workspaces":["apps/*"]}',
      'apps/mobile/package.json': '{"dependencies":{"expo":"1"}}',
      'apps/web/package.json': '{"dependencies":{"next":"1"}}',
      '.agents/AGENTS.md': 'For any client.',
    },
  },
];

try {
  for (const project of cases) {
    for (const [path, body] of Object.entries(project.files))
      if (body !== undefined) await Bun.write(join(data.root, project.path, path), body);
  }
  data.store.put('settings', {
    id: 'main',
    ...data.store.settings(),
    roots: [],
    scanGlobals: false,
  });
  await scan(data.store, {
    roots: cases.map(({ path }) => join(data.root, path)),
    home: data.home,
    globals: false,
    environment: {},
  });
  for (const project of data.store.projects()) {
    const item = cases.find(({ path }) => join(data.root, path) === project.path);
    if (item) data.store.put('project', { ...project, name: item.name });
  }
  await mkdir(shots, { recursive: true });
  const server = startServer(data.store, freePort(), { backgroundChecks: false });
  try {
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({
        viewport: { width: 1360, height: 980 },
        reducedMotion: 'reduce',
        colorScheme: 'light',
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      // Keep discovery of model logins out of this UI fixture.
      const providers = [
        ['claude-cli', 'Claude Code'],
        ['gemini-cli', 'Gemini CLI'],
        ['gemini', 'Gemini API'],
        ['ollama', 'Ollama'],
      ];
      await page.route('**/api/v2/ai/providers', (route) =>
        route.fulfill({
          json: {
            preferences: { id: 'main', tasks: {} },
            keys: {},
            providers: providers.map(([id, label]) => ({
              id,
              label,
              kind: id!.endsWith('-cli') ? 'cli' : 'api',
              available: true,
              suggested: ['fixture-model'],
              note: '',
            })),
          },
        }),
      );
      await page.route('**/api/v2/ai/models*', (route) =>
        route.fulfill({ json: ['fixture-model'] }),
      );
      await page.goto(server.accessUrl);
      await navigateTo(page, 'Projects');
      const rows = page.locator('.project-card');
      await expect(rows).toHaveCount(cases.length);
      await page.route('**/api/v2/scan', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ json: { started: true } })
          : route.continue(),
      );
      await page.getByRole('button', { name: 'Scan this machine', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Scan started' })).toBeVisible();
      await page.getByRole('button', { name: 'Dismiss notification' }).click();
      const atlas = rows.filter({ hasText: 'Atlas Mobile' });
      await expect(atlas.locator('.project-platform')).toHaveText('iOS + AndroidExpo');
      await expect(atlas.locator('.project-clients use[href$="#claude"]').first()).toBeVisible();
      await expect(atlas.locator('.project-path')).toHaveText('studio/apps/mobile');
      await expect(rows.filter({ hasText: 'Field Notes' }).locator('.project-path')).toHaveText(
        'personal/apps/mobile',
      );
      const shared = rows.filter({ hasText: 'Beacon CLI' });
      await expect(shared.locator('.project-clients use')).toHaveCount(0);
      await expect
        .poll(() =>
          atlas
            .locator('.client-marks use')
            .first()
            .evaluate((node) => (node as SVGGraphicsElement).getBBox().width),
        )
        .toBeGreaterThan(8);
      await expect(atlas.locator('.client-chip').first()).toBeVisible();
      await atlas.locator('.client-chip[aria-label="Gemini CLI"]').hover();
      await expect(page.locator('.rs-tooltip-popup[data-open]')).toHaveText('Gemini CLI');
      const fieldNotes = rows.filter({ hasText: 'Field Notes' });
      await expect(fieldNotes.locator('.client-chip[aria-label="Claude Code"]')).toBeVisible();
      await fieldNotes.locator('.client-chip[aria-label="Claude Code"]').hover();
      await expect(page.locator('.rs-tooltip-popup[data-open]')).toHaveText('Claude Code');
      await page.mouse.move(0, 0);
      const types = page.getByRole('navigation', { name: 'Project types' });
      await types.getByRole('button', { name: /^Mobile/ }).click();
      await expect(rows).toHaveCount(3);
      await expect(rows.filter({ hasText: 'Waypoint' })).toHaveCount(1);
      await types.getByRole('button', { name: /^Web/ }).click();
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: 'Waypoint' }).locator('.project-stamp')).toHaveAttribute(
        'data-platform',
        'web',
      );
      await page.getByLabel('Find a project…').fill('no such repository');
      await expect(page.getByRole('heading', { name: 'No matching projects' })).toBeVisible();
      await page.getByRole('button', { name: 'Clear filters' }).click();
      await expect(rows).toHaveCount(cases.length);
      await page.getByLabel('Find a project…').fill('Gemini CLI');
      await expect(rows).toHaveCount(2);
      await page.getByRole('button', { name: 'Clear search' }).click();
      const viewAssets = atlas.getByRole('button', { name: /^View assets for Atlas Mobile/ });
      const assetCount = Number(await viewAssets.textContent());
      expect(assetCount).toBeGreaterThan(2);
      await page.evaluate(() => {
        localStorage.setItem(
          'rigshelf-library-filters',
          JSON.stringify({ kind: 'hook', q: 'stale', browse: 'sources' }),
        );
      });
      await viewAssets.click();
      await expect(page.getByRole('combobox', { name: 'Project', exact: true })).toContainText(
        'Atlas Mobile',
      );
      await expect(page.getByRole('navigation', { name: 'Sources', exact: true })).toBeVisible();
      await expect(page.locator('.rs-asset-item')).toHaveCount(assetCount);
      await expect(
        page.locator('.rs-asset[data-kind="agent"] .rs-asset-name').filter({ hasText: /^read$/ }),
      ).toHaveCount(1);
      await expect(
        page
          .locator('.rs-asset[data-kind="skill"] .rs-asset-name')
          .filter({ hasText: /^layout\b/ }),
      ).toHaveCount(1);
      await navigateTo(page, 'Set up a project');
      await expect(
        page.locator('.launchpad-project-list button').filter({ hasText: 'Atlas Mobile' }),
      ).toContainText(`${assetCount} assets`);
      await navigateTo(page, 'Projects');
      await page.getByRole('button', { name: 'Inspect Atlas Mobile' }).click();
      await expect(
        page.getByRole('dialog', { name: 'Atlas Mobile' }).locator('.project-stamp'),
      ).toHaveAttribute('data-platform', 'mobile');
      await page.getByRole('button', { name: 'Close dialog' }).click();
      await page.getByRole('combobox', { name: 'Filter project stack', exact: true }).click();
      await page.getByRole('option', { name: 'Expo', exact: true }).click();
      await expect(rows).toHaveCount(2);
      await page.getByRole('combobox', { name: 'Filter project stack', exact: true }).click();
      await page.getByRole('option', { name: 'All stacks', exact: true }).click();
      await expect(rows).toHaveCount(cases.length);
      const accessibility = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(
        accessibility.violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)]),
      ).toEqual([]);
      await page.evaluate(() => {
        localStorage.setItem('rigshelf:language', 'tr');
      });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
      await expect(atlas.locator('.client-marks use').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(shots, 'projects-tr.png') });
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
      await page.screenshot({ path: join(shots, 'projects-dark.png') });
      await page.emulateMedia({ colorScheme: 'light' });
      for (const width of [768, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await assertSurfaceFits(page, `Project index at ${width}`);
        if (width === 390) await page.screenshot({ path: join(shots, 'projects-mobile.png') });
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.evaluate(() => {
        localStorage.setItem('rigshelf:language', 'en');
      });
      await page.reload();
      await navigateTo(page, 'Assistant');
      const picker = page.getByRole('combobox', { name: 'Provider', exact: true });
      await picker.click();
      for (const [name, mark] of [
        ['Gemini CLI', 'gemini'],
        ['Gemini API', 'gemini-api'],
        ['Ollama', 'ollama'],
      ]) {
        const option = page.getByRole('option', { name, exact: true });
        await expect(option.locator('use')).toHaveAttribute('href', `/client-marks.svg#${mark}`);
      }
      await page
        .locator('.select-popup:visible')
        .screenshot({ path: join(shots, 'provider-picker.png') });
      await page.getByRole('option', { name: 'Ollama', exact: true }).click();
      await expect(picker.locator('use')).toHaveAttribute('href', '/client-marks.svg#ollama');
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  } finally {
    await server.stop(true);
  }
} finally {
  await data.cleanup();
}
process.stdout.write(
  'Project platforms, client artwork, provider selection and responsive directory verified.\n',
);
