import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startServer } from '../src/server';
import { fixture, sampleSkill } from '../tests/helpers';
import { assertNeutralTheme } from './theme-check';

const data = await fixture();
data.store.put('settings', { id: 'main', ...data.store.settings(), roots: [], scanGlobals: false });
const skill = sampleSkill(data.store, 'redesign-guide');
const server = startServer(data.store, 48027);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 960 },
  colorScheme: 'light',
});
const directory = resolve('.local/qa/redesign');
await mkdir(directory, { recursive: true });
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
// The composer can render without discovering native providers or checking OS credentials.
await page.route('**/api/v2/ai/providers', (route) =>
  route.fulfill({ json: { providers: [], preferences: { id: 'main', tasks: {} }, keys: {} } }),
);
let catalogRequests = 0;
page.on('request', (request) => {
  if (['/api/state/catalog', '/api/state/assets'].includes(new URL(request.url()).pathname))
    catalogRequests++;
});
const sidebar = page.locator('aside.rs-sidebar');
async function open(name: string, hash: string, heading = name) {
  const link = sidebar.getByRole('link', { name, exact: true });
  await link.click();
  await expect(page).toHaveURL(new RegExp(`#${hash}$`));
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
}
try {
  await page.goto(server.accessUrl);
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await expect(sidebar.locator('a[href="#inbox"]')).toHaveAttribute('aria-current', 'page');
  for (const action of [
    'Add from a link',
    'Scan this machine',
    'Set up a project',
    'Ask the assistant',
  ])
    await expect(
      page.locator('.rs-quick-actions').getByRole('button', { name: action }),
    ).toBeVisible();
  await expect(page).toHaveURL(/#inbox$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await assertNeutralTheme(page, 'Inbox with the default accent');
  await page.screenshot({ path: join(directory, 'inbox.png') });

  await open('Projects', 'projects', 'Your projects');
  await open('Assistant', 'assistant');
  await open('Kits', 'presets');
  await open('Settings', 'settings');
  await page.evaluate(() => {
    location.hash = 'setup';
  });
  await expect(page.getByLabel('Project directory', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    location.hash = 'directives';
  });
  await expect(page.getByRole('heading', { name: 'Directives', exact: true })).toBeVisible();
  expect(catalogRequests).toBe(0);
  await open('Library', 'library');
  const search = page.getByPlaceholder('Search names, descriptions, sources or paths…');
  await search.fill('absent-fixture');
  await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
  await expect(page.getByLabel('Include files inside Plugins')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(search).toHaveValue('');
  await expect(page.locator('.rs-asset').filter({ hasText: skill.name })).toBeVisible();
  const categories = page.getByRole('navigation', { name: 'Categories', exact: true });
  await expect(categories.getByRole('button', { name: 'Everything' })).toBeVisible();
  await expect(categories.getByRole('button', { name: /^Web\b/ })).toBeVisible();
  const types = page.getByRole('tablist', { name: 'Type', exact: true });
  await expect(types.getByRole('tab', { name: /^All\b/ })).toHaveAttribute('aria-selected', 'true');
  const skills = types.getByRole('tab', { name: /^Skills\b/ });
  expect(catalogRequests).toBe(0);
  await skills.click();
  await expect(skills).toHaveAttribute('aria-selected', 'true');
  await page.locator('.rs-asset').filter({ hasText: skill.name }).click();
  const detail = page.getByRole('dialog', { name: skill.name, exact: true });
  await expect(detail).toBeVisible();
  expect(catalogRequests).toBe(1);
  await page.screenshot({ path: join(directory, 'library-item.png') });
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(detail).toHaveCount(0);

  await open('Kits', 'presets');
  const kits = page.locator('.rs-kit-grid');
  await expect(kits.getByRole('button', { name: /^Essentials\b/ })).toBeVisible();
  const expo = kits.getByRole('button', { name: /^Expo \+ React Native\b/ });
  await expo.click();
  await expect(expo).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { level: 2, name: 'Expo + React Native' })).toBeVisible();
  await page.getByRole('button', { name: 'Add items' }).click();
  const chooser = page.getByRole('dialog', { name: 'Add to Expo + React Native' });
  await chooser.getByPlaceholder('Search Skills and MCP servers…').fill(skill.name);
  await chooser.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(chooser.getByRole('button', { name: 'Added', exact: true })).toBeDisabled();
  await chooser.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Use for a project' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Using the Expo + React Native kit' }),
  ).toBeVisible();
  await Bun.write(join(data.project, 'package.json'), JSON.stringify({ name: 'kit-target' }));
  await page.getByLabel('Project directory', { exact: true }).fill(data.project);
  await page.getByLabel('Project directory', { exact: true }).press('Escape');
  await page.getByRole('button', { name: 'Build my kit' }).click();
  await expect(page.locator('#preset-choice')).toContainText('Expo + React Native');

  await open('Projects', 'projects', 'Your projects');
  await open('Assistant', 'assistant');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEditable();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();

  await open('Settings', 'settings');
  const theme = page.getByRole('radiogroup', { name: 'Theme', exact: true });
  await theme.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).not.toHaveClass(/rs-theme-switching/);
  await expect(theme.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
  await assertNeutralTheme(page, 'dark Settings');
  await page.screenshot({ path: join(directory, 'settings-dark.png') });
  await theme.getByRole('radio', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await assertNeutralTheme(page, 'light Settings');
  expect(errors).toEqual([]);
  process.stdout.write(
    'Redesigned Inbox, Library, Kits, Projects, Assistant and Settings passed.\n',
  );
} finally {
  await browser.close();
  await server.stop(true);
  await data.cleanup();
}
