import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';
import { saveSkill } from '../src/core/ingest';
import type { Source } from '../src/core/model';
import { scan } from '../src/core/scanner';
import { startServer } from '../src/server';
import { fixture, freePort, setUpdatedAt } from '../tests/helpers';
import { assertDialogFits, assertSurfaceFits } from './layout-check';
import { navigateTo } from './ui-navigation';

const data = await fixture();
const name = 'agents-sdk';
const screenshots = resolve('.local/qa/update-versions');
const source: Source = {
  id: 'fixture-guides',
  name: 'example/guides',
  url: 'https://github.com/example/guides',
  type: 'github',
  recipe: '',
  status: 'unchecked',
  notes: '',
};
const body = (line: string) =>
  ['---', 'name: agents-sdk', 'description: Develop an agent.', '---', '', line, ''].join('\n');
const local = body('Keep the local instructions.');
const installed = body('Read the original guide.');
const latest = body('Read the revised guide.');
const skillPath = (root: string) => join(data.home, root, 'skills', name);
const shared = skillPath('.agents');
const claude = skillPath('.claude');
const codex = skillPath('.codex');
const clientRoots = [
  '.cline',
  '.continue',
  '.trae',
  '.kiro',
  '.roo',
  '.factory',
  '.agent',
  '.gemini',
];
const content = (folder: string) => readFile(join(folder, 'SKILL.md'), 'utf8');

async function prepare() {
  for (const [text, tag, at] of [
    [installed, 'v1.0.0', '2026-01-01'],
    [latest, 'v1.1.0', '2026-02-01'],
  ] as const) {
    const entry = saveSkill(
      data.store,
      text,
      [{ path: 'SKILL.md', executable: false, content: Buffer.from(text).toString('base64') }],
      source,
      { upstreamRef: tag },
    );
    setUpdatedAt(data.store, entry.id, at);
  }
  for (const [folder, text] of [
    [shared, installed],
    [claude, local],
    [codex, local],
  ] as const) {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'SKILL.md'), text);
  }
  for (const root of clientRoots) {
    const link = skillPath(root);
    await mkdir(dirname(link), { recursive: true });
    await symlink(claude, link, 'dir');
  }
  await scan(data.store, { roots: [], globals: true, home: data.home, environment: {} });
  expect(data.store.installations()).toHaveLength(11);
  data.store.put('update-check', {
    id: 'last',
    at: '2026-03-01T10:00:00.000Z',
    sources: 2,
    imported: 0,
    unchanged: 1,
    applied: 0,
    failed: [
      { source: 'example/guides', error: 'No longer present upstream.', item: 'retired-guide' },
      { source: 'example/guides', error: 'No longer present upstream.', item: 'old-checklist' },
      { source: 'example/offline', error: 'Source could not be reached.' },
    ],
  });
}

try {
  await prepare();
  await mkdir(screenshots, { recursive: true });
  const server = startServer(data.store, freePort(), { backgroundChecks: false });
  try {
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        colorScheme: 'light',
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(server.accessUrl);
      const updates = page.locator('.rs-updates');
      const card = updates.locator('.rs-update');
      await expect(card).toHaveCount(1);
      const failures = updates.locator('.rs-check-failed');
      await failures.getByText('Some items could not be checked (3)', { exact: true }).click();
      await expect(failures.locator('li')).toHaveCount(2);
      await expect(failures.locator('li').first()).toContainText(
        'example/guides retired-guide, old-checklist · No longer present upstream.',
      );
      await expect(failures.locator('li').nth(1)).toContainText(
        'example/offline Source could not be reached.',
      );
      const header = card.getByRole('button', { name: /agents-sdk/ });
      await expect(header).toContainText('New version from example/guides');
      await expect(header).toContainText('v1.0.0');
      await expect(header).toContainText('v1.1.0');
      await expect(header).toContainText('Shared agent folder · Global');
      await expect(header).toContainText('2 other copies kept as is');
      await expect(header).toHaveAttribute('aria-expanded', 'false');
      await expect(card.getByRole('button', { name: 'Review update', exact: true })).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await assertSurfaceFits(page, 'Closed update card at 390');
      await card.screenshot({ path: join(screenshots, 'closed-mobile.png') });
      await page.setViewportSize({ width: 1280, height: 900 });
      await header.click();
      await expect(card.getByText('1 file is affected')).toBeVisible();
      await expect(card.getByText('− Read the original guide.')).toBeVisible();
      await expect(card.getByText('+ Read the revised guide.')).toBeVisible();
      const versions = card.locator('.rs-version-row');
      await expect(versions).toHaveCount(2);
      await expect(card.getByRole('button', { name: 'Compare', exact: true })).toHaveCount(2);
      await expect(card.locator('.rs-update-versions')).not.toContainText('/skills/');
      await expect(card.getByRole('checkbox')).toHaveCount(0);
      const ready = versions.filter({ hasText: 'Will update' });
      await expect(ready).toContainText('v1.0.0');
      await expect(ready).toContainText('Shared agent folder');
      const review = versions.filter({ hasText: 'Not confirmed, kept as is' });
      for (const client of [
        'Claude Code',
        'Codex',
        'Cline',
        'Continue',
        'Trae',
        'Kiro',
        'Roo Code',
        'Factory',
        'Antigravity',
        'Gemini CLI',
      ])
        await expect(review).toContainText(client);
      const folders = review.getByRole('button', { name: 'Show where: 2 folders', exact: true });
      await folders.click();
      await expect(review.locator('.rs-folder-list > li')).toHaveCount(2);
      await expect(review.locator('.rs-folder-list')).toContainText('.cline/skills/');
      await folders.click();
      await card.scrollIntoViewIfNeeded();
      await updates.screenshot({ path: join(screenshots, 'versions.png') });
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
      await updates.screenshot({ path: join(screenshots, 'versions-dark.png') });
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await assertSurfaceFits(page, `Skill versions at ${width}`);
      }
      await updates.screenshot({ path: join(screenshots, 'versions-mobile.png') });
      const { violations } = await new AxeBuilder({ page })
        .include('.rs-updates')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(violations).toEqual([]);

      await review.getByRole('button', { name: 'Compare' }).click();
      const dialog = page.getByRole('dialog', { name: 'Changes for agents-sdk' });
      await expect(dialog.getByText('− Keep the local instructions.')).toBeVisible();
      await expect(dialog.getByText('+ Read the revised guide.')).toBeVisible();
      await expect(dialog).toContainText('Only the name matches');
      await assertDialogFits(page, dialog, 'Choose a folder at 320px');
      const picker = dialog.getByLabel('Installation folder', { exact: true });
      await picker.click();
      await dialog.getByRole('option', { name: 'Global · Codex', exact: true }).click();
      await expect(picker).toContainText('Codex');
      await dialog.getByRole('button', { name: 'Replace this copy' }).click();
      const receipt = updates.getByRole('status').filter({ hasText: 'Updated 1 copy.' });
      await expect(receipt).toBeVisible();
      expect(await content(codex)).toBe(latest);
      expect(await content(claude)).toBe(local);
      expect(await content(shared)).toBe(installed);
      await receipt.getByRole('button', { name: 'Undo' }).click();
      await expect.poll(() => content(codex)).toBe(local);

      await card.getByRole('button', { name: 'Update', exact: true }).click();
      await expect(receipt).toBeVisible();
      expect(await content(shared)).toBe(latest);
      expect(await content(codex)).toBe(local);
      expect(await content(skillPath('.cline'))).toBe(local);
      await receipt.getByRole('button', { name: 'Undo' }).click();
      await expect.poll(() => content(shared)).toBe(installed);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({ colorScheme: 'light' });
      await navigateTo(page, 'Settings');
      await page.getByLabel('Language', { exact: true }).click();
      await page.getByRole('option', { name: 'Türkçe', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
      await navigateTo(page, 'Gelen kutusu');
      await header.click();
      await expect(card.getByRole('button', { name: 'Karşılaştır', exact: true })).toHaveCount(2);
      await updates.screenshot({ path: join(screenshots, 'versions-tr.png') });
      await navigateTo(page, 'Ayarlar');
      await page.getByLabel('Dil', { exact: true }).click();
      await page.getByRole('option', { name: 'English', exact: true }).click();
      await navigateTo(page, 'Library');
      const row = page.locator('.rs-asset-item').filter({ hasText: name });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('10 agents');
      const clients = page.getByLabel('Used by', { exact: true });
      await clients.click();
      await page.getByRole('option', { name: 'Codex', exact: true }).click();
      await expect(row).toContainText('Codex');
      await expect(row).not.toContainText('10 agents');
      await page.reload();
      await expect(clients).toHaveText('Codex');
      const alternate = {
        ...source,
        id: 'alternate-guides',
        name: 'example/alternate',
        url: 'https://github.com/example/alternate',
      };
      const alternateInstall = skillPath('.opencode');
      const fork = body('Use the alternate guide.');
      const forkLatest = body('Use the revised alternate guide.');
      for (const [text, at] of [
        [fork, '2026-03-01'],
        [forkLatest, '2026-04-01'],
      ] as const) {
        const snapshot = saveSkill(
          data.store,
          text,
          [{ path: 'SKILL.md', content: Buffer.from(text).toString('base64'), executable: false }],
          alternate,
        );
        setUpdatedAt(data.store, snapshot.id, at);
      }
      await mkdir(alternateInstall, { recursive: true });
      await writeFile(join(alternateInstall, 'SKILL.md'), fork);
      await scan(data.store, { roots: [], globals: true, home: data.home, environment: {} });
      await navigateTo(page, 'Inbox');
      await page.reload();
      await expect(card).toHaveCount(1);
      await expect(header).toContainText('2 sources');
      await header.click();
      const otherSource = card
        .locator('.rs-update-source-section')
        .filter({ hasText: 'example/alternate' });
      await expect(otherSource).toContainText('OpenCode');
      await expect(card.getByText('Unknown source', { exact: true })).toBeVisible();
      await otherSource.getByRole('button', { name: 'Update', exact: true }).click();
      await expect(receipt).toBeVisible();
      expect(await content(alternateInstall)).toBe(forkLatest);
      expect(await content(shared)).toBe(installed);
      expect(await content(claude)).toBe(local);
      const grouped = ['guide-one', 'guide-two'];
      const guide = (skill: string, line: string) =>
        ['---', `name: ${skill}`, 'description: Follow a guide.', '---', '', line, ''].join('\n');
      const guidePath = (skill: string) => join(data.home, '.agents', 'skills', skill);
      for (const skill of grouped) {
        for (const [line, tag, at] of [
          ['Follow the first edition.', 'v1.0.0', '2026-01-01'],
          ['Follow the second edition.', 'v2.0.0', '2026-05-01'],
        ] as const) {
          const text = guide(skill, line);
          const snapshot = saveSkill(
            data.store,
            text,
            [
              {
                path: 'SKILL.md',
                executable: false,
                content: Buffer.from(text).toString('base64'),
              },
            ],
            source,
            { upstreamRef: tag },
          );
          setUpdatedAt(data.store, snapshot.id, at);
        }
        await mkdir(guidePath(skill), { recursive: true });
        await writeFile(
          join(guidePath(skill), 'SKILL.md'),
          guide(skill, 'Follow the first edition.'),
        );
      }
      await scan(data.store, { roots: [], globals: true, home: data.home, environment: {} });
      await page.reload();
      const sourceGroup = updates
        .locator('.rs-update-source')
        .filter({ hasText: 'example/guides' });
      await expect(sourceGroup).toHaveCount(1);
      await expect(sourceGroup).toContainText('2 items have a newer version');
      await expect(sourceGroup).toContainText('guide-one, guide-two');
      await expect(sourceGroup.locator('.rs-update')).toHaveCount(0);
      await sourceGroup.getByRole('button', { name: /example\/guides/ }).click();
      await expect(sourceGroup.locator('.rs-update')).toHaveCount(2);
      await expect(sourceGroup.locator('.rs-update').first()).toContainText('v1.0.0');
      await sourceGroup.getByRole('button', { name: 'Update 2', exact: true }).click();
      const confirm = page.getByRole('dialog', { name: 'Update 2 copies?' });
      await expect(confirm).toContainText('guide-one');
      await expect(confirm).toContainText('guide-two');
      await expect(confirm).not.toContainText(name);
      await confirm.getByRole('button', { name: 'Update', exact: true }).click();
      await expect(
        updates.getByRole('status').filter({ hasText: 'Updated 2 copies.' }),
      ).toBeVisible();
      for (const skill of grouped)
        expect(await content(guidePath(skill))).toBe(guide(skill, 'Follow the second edition.'));
      expect(await content(shared)).toBe(installed);
      await page.route('**/api/v2/updates', (route) =>
        route.fulfill({
          json: {
            counts: { update: 1, edited: 0, current: 0 },
            policy: { id: 'main', mode: 'ask', checkEveryHours: 24, autoKeys: [] },
            groups: [
              { name, installs: [{ entryId: 'old-format', path: shared, state: 'update' }] },
            ],
          },
        }),
      );
      await page.reload();
      await expect(updates.getByRole('alert')).toContainText('Restart Rigshelf');
      await expect(updates.getByRole('button', { name: /^(Update|Review update)$/ })).toHaveCount(
        0,
      );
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
  'PASS grouped updates across eleven client paths, scoped replacement and undo\n',
);
