import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { saveSkill } from '../src/core/ingest';
import { scan } from '../src/core/scanner';
import { startServer } from '../src/server';
import { fixture, sampleSkill } from '../tests/helpers';
import { assertNeutralTheme } from './theme-check';

const data = await fixture();
data.store.put('settings', { id: 'main', ...data.store.settings(), roots: [], scanGlobals: false });
const skill = sampleSkill(data.store, 'redesign-guide');
const sharedName = 'fixture-format-reviewer';
const peer = join(data.root, 'second-app');
const copies = [
  [data.project, 'claude', 'First content'],
  [data.project, 'gemini', 'First content'],
  [peer, 'claude', 'Second content'],
  ...Array.from({ length: 19 }, (_, index) => [
    join(data.root, `fixture-app-${Math.floor(index / 3)}`),
    ['claude', 'gemini', 'opencode'][index % 3]!,
    'First content',
  ]),
];
for (const [project, provider, body] of copies) {
  await Bun.write(join(project, 'package.json'), '{}');
  await Bun.write(join(project, `.${provider}`, 'agents', `${sharedName}.md`), body);
}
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
  const welcome = page.getByRole('region', { name: 'Start here' });
  for (const action of ['Scan this machine', 'Add from a link', 'Set up a project'])
    await expect(welcome.getByRole('button', { name: action })).toBeVisible();
  await expect(page.locator('.rs-quick-actions')).toHaveCount(0);
  await expect(page.getByText('Nothing new since your last visit.')).toHaveCount(0);
  await expect(page).toHaveURL(/#inbox$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await expect(welcome).toBeVisible();
  await scan(data.store, {
    roots: [...new Set(copies.map(([project]) => project))],
    globals: false,
    home: data.home,
  });
  await page.reload();
  await expect(welcome).toHaveCount(0);
  for (const action of [
    'Add from a link',
    'Scan this machine',
    'Set up a project',
    'Ask the assistant',
  ])
    await expect(
      page.locator('.rs-quick-actions').getByRole('button', { name: action }),
    ).toBeVisible();
  const inboxRow = page.locator('.rs-inbox .rs-asset').filter({ hasText: sharedName });
  await expect(inboxRow).toHaveCount(1);
  await expect(inboxRow).toContainText('22 copies');
  await assertNeutralTheme(page, 'Inbox with the default accent');
  await page.screenshot({ path: join(directory, 'inbox.png') });
  await inboxRow.click();
  const inboxVariants = page.getByRole('dialog', { name: sharedName, exact: true });
  await expect(inboxVariants.locator('.rs-variant')).toHaveCount(2);
  await inboxVariants.getByRole('button', { name: 'Close dialog', exact: true }).click();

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
  const types = page.getByRole('group', { name: 'Type', exact: true });
  await expect(types.getByRole('button', { name: /^All\b/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const skills = types.getByRole('button', { name: /^Skills\b/ });
  expect(catalogRequests).toBe(0);
  await search.fill(sharedName);
  const familyRow = page.locator('.rs-library-main .rs-asset');
  await expect(familyRow).toHaveCount(1);
  await expect(familyRow).toContainText('22 copies');
  await page.screenshot({ path: join(directory, 'library-grouped.png'), animations: 'disabled' });
  await familyRow.click();
  const familyDialog = page.getByRole('dialog', { name: sharedName, exact: true });
  await expect(familyDialog.locator('.rs-variant')).toHaveCount(2);
  await expect(familyDialog.locator('.rs-asset')).toHaveCount(22);
  const sharedVariant = familyDialog.locator('.rs-variant').filter({ hasText: '21 files' });
  await expect(sharedVariant.locator('.rs-asset').first()).toBeHidden();
  await page.screenshot({ path: join(directory, 'library-variants.png'), animations: 'disabled' });
  await sharedVariant.locator('summary').first().click();
  await expect(sharedVariant.locator('.rs-asset').first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await familyDialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(
    true,
  );
  await page.setViewportSize({ width: 1440, height: 960 });
  await familyDialog.locator('.rs-asset').filter({ hasText: 'second-app' }).click();
  await expect(page.getByLabel('File content')).toHaveValue('Second content');
  await page.getByLabel('File content').fill('Changed independently');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(await Bun.file(join(data.project, '.claude/agents', `${sharedName}.md`)).text()).toBe(
    'First content',
  );
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(familyDialog.locator('.rs-variant')).toHaveCount(2);
  await familyDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const projectFilter = page.getByRole('combobox', { name: 'Project', exact: true });
  await projectFilter.click();
  await page.getByRole('option', { name: 'fixture-app-0', exact: true }).click();
  await expect(familyRow).toHaveCount(1);
  await expect(familyRow).toContainText('3 copies');
  await familyRow.click();
  await expect(familyDialog.locator('.rs-variant')).toHaveCount(1);
  await expect(familyDialog.locator('.rs-asset')).toHaveCount(3);
  await familyDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await projectFilter.click();
  await page.getByRole('option', { name: 'All projects', exact: true }).click();
  await expect(familyRow).toContainText('22 copies');
  await search.fill('');
  await page.locator('.rs-browse-switch').getByRole('button', { name: 'Sources' }).click();
  const sourceNav = page.getByRole('navigation', { name: 'Sources', exact: true });
  await sourceNav.getByRole('button', { name: /Custom skills/ }).click();
  await expect(page.locator('.rs-library-main .rs-asset')).toHaveCount(1);
  await expect(page.locator('.rs-library-main .rs-asset')).toContainText(skill.name);
  await search.fill('nonexistent term');
  await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
  await expect(sourceNav.getByRole('button', { name: /Custom skills/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(sourceNav.getByRole('button', { name: 'All sources' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('.rs-browse-switch').getByRole('button', { name: 'Categories' }).click();
  await skills.click();
  await expect(skills).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.rs-asset').filter({ hasText: skill.name }).click();
  const detail = page.getByRole('dialog', { name: skill.name, exact: true });
  await expect(detail).toBeVisible();
  expect(catalogRequests).toBe(1);
  await page.screenshot({ path: join(directory, 'library-item.png') });
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(detail).toHaveCount(0);

  const customRevision = sampleSkill(data.store, 'fixture-kit-revisions');
  const body = `---\nname: ${customRevision.name}\ndescription: Fixture copy from another source.\n---\nRun the alternate checks.\n`;
  const alternate = saveSkill(
    data.store,
    body,
    [{ path: 'SKILL.md', content: Buffer.from(body).toString('base64'), executable: false }],
    {
      id: 'other-source',
      name: 'Team guides',
      type: 'local',
      url: '',
      recipe: '',
      status: 'unchecked',
      notes: '',
    },
  );
  await open('Kits', 'presets');
  const kits = page.locator('.rs-kit-grid');
  await expect(kits.getByRole('button', { name: /^Essentials\b/ })).toBeVisible();
  const expo = kits.getByRole('button', { name: /^Expo \+ React Native\b/ });
  await expo.click();
  await expect(expo).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { level: 2, name: 'Expo + React Native' })).toBeVisible();
  await page.getByRole('button', { name: 'Add items' }).click();
  const chooser = page.getByRole('dialog', { name: 'Add to Expo + React Native' });
  await chooser.getByPlaceholder('Search Skills and MCP servers…').fill(customRevision.name);
  await expect(chooser.getByText(customRevision.name, { exact: true })).toHaveCount(1);
  await chooser.getByRole('button', { name: 'Choose a Snapshot' }).click();
  const alternateRow = chooser.getByRole('listitem').filter({ hasText: 'Team guides' });
  await alternateRow.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(alternateRow.getByRole('button', { name: 'Added' })).toBeDisabled();
  const pinned = data.store.get<{ entryIds: string[] }>('preset', 'expo')?.entryIds;
  expect(pinned).toContain(alternate.id);
  expect(pinned).not.toContain(customRevision.id);
  await chooser.getByRole('button', { name: 'Back to results' }).click();
  await chooser.getByPlaceholder('Search Skills and MCP servers…').fill(skill.name);
  await chooser.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(chooser.getByRole('button', { name: 'Added', exact: true })).toBeDisabled();
  await chooser.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const expoPins = () => data.store.get<{ entryIds: string[] }>('preset', 'expo')?.entryIds;
  const removeSkill = page.getByRole('button', { name: `Remove ${skill.name} from this kit` });
  await removeSkill.click();
  await expect(removeSkill).toHaveCount(0);
  expect(expoPins()).not.toContain(skill.id);
  const undoRemoval = page
    .getByRole('status')
    .filter({ hasText: `Removed ${skill.name} from this kit.` })
    .getByRole('button', { name: 'Undo', exact: true });
  await expect(undoRemoval).toBeFocused();
  await undoRemoval.click();
  await expect(removeSkill).toBeVisible();
  const unmatched = page.locator('.rs-kit-note summary');
  await expect(unmatched).toContainText(/^Not in your Library yet \(\d+\)$/);
  await unmatched.click();
  await expect(
    page.getByText('This kit suggests these, but setup skips them until they are in your Library.'),
  ).toBeVisible();
  expect(expoPins()).toContain(skill.id);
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
  const targetProject = join(data.root, 'gitignored-skills-app');
  await Bun.write(join(targetProject, 'package.json'), '{"name":"gitignored-skills-app"}');
  await Bun.write(join(targetProject, '.gitignore'), '*\n.claude/\n');
  await Bun.write(
    join(targetProject, '.claude/skills/gitignored-helper/SKILL.md'),
    '---\nname: gitignored-helper\ndescription: Gitignored project skill.\n---\nRead local rules first.\n',
  );
  await page.evaluate(() => {
    location.hash = 'setup';
  });
  await page.getByLabel('Project directory', { exact: true }).fill(targetProject);
  await page.getByLabel('Project directory', { exact: true }).press('Escape');
  await page.getByRole('button', { name: 'Build my kit' }).click();
  await page.getByRole('button', { name: 'Scan project', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: /Scanned gitignored-skills-app · 1 Skills/ }),
  ).toBeVisible();
  await open('Projects', 'projects', 'Your projects');
  await page.getByRole('button', { name: 'Inspect gitignored-skills-app', exact: true }).click();
  const projectModal = page.getByRole('dialog', { name: 'gitignored-skills-app', exact: true });
  await projectModal.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(projectModal.getByText('Skills & MCP')).toBeVisible();
  await projectModal.getByRole('button', { name: 'gitignored-helper', exact: true }).click();
  await expect(projectModal.locator('.document-preview')).toContainText('Read local rules first.');
  await projectModal.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(projectModal).toHaveCount(0);

  await open('Assistant', 'assistant');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEditable();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Attach from library' }).click();
  await page.getByPlaceholder('Find a Skill, rule or file…').fill(sharedName);
  const suggestion = page.locator('.rs-attach-picker li button');
  await expect(suggestion).toHaveCount(1);
  await expect(suggestion).toContainText('22 copies');
  await suggestion.click();
  await expect(familyDialog.getByText('Choose a copy to attach')).toBeVisible();
  await familyDialog.locator('.rs-asset').filter({ hasText: 'second-app' }).click();
  await expect(page.getByRole('button', { name: `Remove ${sharedName}` })).toBeVisible();
  await expect(page.locator('.rs-attached > span')).toHaveAttribute('title', /second-app/);

  await open('Settings', 'settings');
  const theme = page.getByRole('radiogroup', { name: 'Theme', exact: true });
  const accentGroup = page.getByRole('radiogroup', { name: 'Accent', exact: true });
  await theme.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).not.toHaveClass(/rs-theme-switching/);
  await expect(theme.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
  await assertNeutralTheme(page, 'dark Settings');
  await page.screenshot({ path: join(directory, 'settings-dark.png') });

  for (const [id, label] of [
    ['cobalt', 'Arctic'],
    ['teal', 'Ocean'],
    ['amber', 'Golden hour'],
    ['rose', 'Desert rose'],
  ] as const) {
    await accentGroup.getByRole('radio', { name: label, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-accent', id);
    await expect(page.locator('.rs-swatch-active')).toHaveText(label);
    await assertNeutralTheme(page, `dark Settings (${id})`);
    const segmentedBorder = await theme
      .locator('label[data-checked="true"]')
      .evaluate((node) => getComputedStyle(node).borderTopColor);
    const accentColor = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--accent)';
      document.documentElement.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    expect(segmentedBorder).toBe(accentColor);
    await page.screenshot({ path: join(directory, `settings-dark-${id}.png`) });
  }
  await open('Inbox', 'inbox');
  await assertNeutralTheme(page, 'dark Inbox (rose)');
  await open('Settings', 'settings');

  await theme.getByRole('radio', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  for (const [id, label] of [
    ['cobalt', 'Arctic'],
    ['teal', 'Ocean'],
    ['amber', 'Golden hour'],
    ['rose', 'Desert rose'],
  ] as const) {
    await accentGroup.getByRole('radio', { name: label, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-accent', id);
    await assertNeutralTheme(page, `light Settings (${id})`);
    await page.screenshot({ path: join(directory, `settings-light-${id}.png`) });
  }
  await accentGroup.getByRole('radio', { name: 'Minimal', exact: true }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-accent');
  await expect(page.locator('.rs-swatch-active')).toHaveText('Minimal');
  await assertNeutralTheme(page, 'light Settings');

  const navLink = sidebar.locator('a[href="#settings"]');
  await navLink.hover();
  expect(await navLink.evaluate((node) => getComputedStyle(node).transform)).toBe('none');
  const swatchLabel = page.locator('.rs-swatches label').first();
  const swatchBox = (await swatchLabel.boundingBox())!;
  await page.mouse.move(swatchBox.x + swatchBox.width / 2, swatchBox.y + swatchBox.height / 2);
  await page.mouse.down();
  expect(await swatchLabel.evaluate((node) => getComputedStyle(node).transform)).toBe('none');
  await page.mouse.up();
  expect(errors).toEqual([]);
  process.stdout.write(
    'Redesigned Inbox, Library, Kits, Projects, Assistant and Settings passed.\n',
  );
} finally {
  await browser.close();
  await server.stop(true);
  await data.cleanup();
}
