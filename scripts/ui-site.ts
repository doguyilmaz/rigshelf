import { mkdir, readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { type BrowserContext, chromium, expect, type Page } from '@playwright/test';
import { guides } from '../site/src/docs';
import { checkDocsCommands, checkDocsReadability } from './site-docs-checks';
import {
  checkLandingFrame,
  checkLandingReadability,
  checkLandingScreens,
  checkSectionNavigation,
  checkSelectionStability,
  checkTheme,
} from './site-interaction-checks';
import { checkPageTransitions } from './site-page-transition-checks';
import { checkDisclosures, checkSearchLifecycle, checkSearchViewports } from './site-search-checks';

const root = resolve('site/dist');
const evidence = resolve('.local/qa/site');
await mkdir(evidence, { recursive: true });
const configured = (await readFile(join(root, '_headers'), 'utf8'))
  .split('\n')
  .slice(1)
  .filter((line) => line.trim())
  .map((line) => {
    const [name, ...value] = line.trim().split(':');
    return [name!, value.join(':').trim()];
  });
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    let path = resolve(root, `.${pathname}`);
    if (!path.startsWith(`${root}${sep}`) && path !== root)
      return new Response(null, { status: 400 });
    if (path === root) path = join(root, 'index.html');
    else if (!extname(path)) path += '.html';
    const present = await Bun.file(path).exists();
    const file = Bun.file(present ? path : join(root, '404.html'));
    return new Response(file, {
      status: present ? 200 : 404,
      headers: { ...Object.fromEntries(configured), 'Content-Type': file.type },
    });
  },
});
const origin = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({ headless: true, channel: 'chromium' });

const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  reducedMotion: 'reduce',
});
const page = await context.newPage();
const errors: string[] = [],
  blocked: string[] = [],
  checks: string[] = [];
function captureErrors(target: Page): void {
  target.on('pageerror', (error) => errors.push(error.message));
  target.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('404')) errors.push(message.text());
  });
}
async function localRequests(target: BrowserContext): Promise<void> {
  await target.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.protocol === 'data:') return route.continue();
    blocked.push(url.origin);
    return route.abort();
  });
}
captureErrors(page);
await localRequests(context);
const targets = new Set<string>();
let layoutCases = 0;
let docsReadabilityCases = 0;
async function fits(label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect(overflow, label).toBe(false);
  expect(await page.locator('h1').count(), label).toBe(1);
  expect(
    await page.locator('h1').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    label,
  ).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(
    axe.violations.map((item) => ({ id: item.id, nodes: item.nodes.map((node) => node.target) })),
    label,
  ).toEqual([]);
  layoutCases++;
}
try {
  await checkLandingScreens(page, origin);
  await page.goto(origin);
  const codex = page.locator('#agents li').filter({ hasText: 'Codex' });
  await expect(codex.locator('use')).toHaveAttribute('href', '/client-marks.svg#openai');
  await expect(page.locator('.shelf use[href="/client-marks.svg#openai"]')).toBeVisible();
  checks.push('The workbench preview loads and fits before and after font loading and on resize.');
  const transitionContext = await browser.newContext({
    reducedMotion: 'no-preference',
    viewport: { width: 1280, height: 900 },
  });
  await localRequests(transitionContext);
  const transitionPage = await transitionContext.newPage();
  captureErrors(transitionPage);
  try {
    await checkPageTransitions(transitionPage, origin);
  } finally {
    await transitionContext.close();
  }
  process.stdout.write('Page transition flows passed.\n');
  checks.push(
    'Native cross-document transitions produce real 180ms fade animations between the homepage and guides, retain fragment alignment and Back/Forward, and settle after interruption. Keyboard links, reduced motion and reload stay immediate; Search initializes after navigation.',
  );
  const sitemap = Bun.file(join(root, 'sitemap.xml'));
  const published = (await sitemap.exists())
    ? new Set(
        [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]!),
      )
    : undefined;
  for (const path of ['/', '/docs', ...guides.map((guide) => `/docs/${guide.slug}`)]) {
    const response = await page.goto(`${origin}${path}`);
    expect(response?.status()).toBe(200);
    if (published) {
      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      if (!canonical) throw new Error(`Missing canonical URL for ${path}`);
      expect(canonical, path).toBe(new URL(canonical).origin + (path === '/' ? '' : path));
      expect(published.delete(canonical), path).toBe(true);
      await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', canonical);
    }
    if (path.startsWith('/docs')) {
      await expect(page.locator('.desktop-nav a[href="/docs"]')).toHaveAttribute(
        'aria-current',
        path === '/docs' ? 'page' : 'location',
      );
    }
    if (path === '/') await page.screenshot({ path: join(evidence, 'home-viewport.png') });
    await fits(path);
    if (path.startsWith('/docs/')) {
      await checkDocsReadability(page, path);
      docsReadabilityCases++;
    }
    const hrefs = await page
      .locator('a[href]')
      .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
    for (const href of hrefs) if (new URL(href).origin === origin) targets.add(href);
  }
  checks.push(
    'Every published guide renders with one heading, no horizontal page overflow and no Axe violations under the production CSP.',
  );
  if (published) expect([...published]).toEqual([]);
  for (const href of targets) {
    const url = new URL(href);
    const response = await page.request.get(href);
    expect(response.status(), url.pathname).toBe(200);
    if (url.hash) {
      await page.goto(href);
      expect(
        await page.locator(`[id=${JSON.stringify(decodeURIComponent(url.hash.slice(1)))}]`).count(),
        href,
      ).toBeGreaterThan(0);
    }
  }
  checks.push(
    'All internal documentation links and referenced fragments resolve to the generated canonical pages.',
  );
  for (const width of [1440, 1280, 1024, 1000, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/', '/docs', '/docs/data', '/docs/installation']) {
      await page.goto(`${origin}${path}`);
      await fits(`${path} at ${width}`);
      if (path === '/') {
        await checkLandingReadability(page, width);
        await checkSelectionStability(page);
      }
      if (path === '/docs/data' || path === '/docs/installation') {
        await checkDocsReadability(page, `${path} at ${width}`);
        docsReadabilityCases++;
      }
      await page.evaluate(() => document.fonts.ready);
      const screenName = path === '/' ? 'home' : path.split('/').at(-1);
      await page.screenshot({
        path: join(evidence, `${screenName}-${width}.png`),
        fullPage: path === '/',
      });
      if (width === 390 || width === 1440) {
        await page.emulateMedia({ colorScheme: 'dark' });
        await fits(`${path} dark at ${width}`);
        await page.screenshot({
          path: join(evidence, `dark-${screenName}-${width}.png`),
        });
        await page.emulateMedia({ colorScheme: 'light' });
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 740 });
  for (const guide of guides) {
    await page.goto(`${origin}/docs/${guide.slug}`);
    await checkDocsReadability(page, `${guide.slug} at 320px`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      guide.slug,
    ).toBe(true);
    docsReadabilityCases++;
  }
  await checkDocsCommands(page, origin);
  checks.push(
    'Every guide retains 18px prose, 15px code and 16px tables at desktop and 320px; installation/data reading layouts pass seven widths. Copy preserves canonical commands, clipboard denial selects the full code, and keyboard scrolling stays within code/tables.',
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await checkTheme(page, origin);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.getByRole('button', { name: 'Copy launch command' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'bunx @doguyilmaz/rigshelf',
  );
  await page.context().clearPermissions();
  checks.push('Theme overrides persist across pages and system mode tracks appearance changes.');
  await checkDisclosures(page, origin);
  await checkSearchLifecycle(page, origin);
  await checkSearchViewports(page, origin);
  checks.push(
    'Search opens directly into its input, keeps modal/scroll geometry, survives interrupted exit/reopen and late results, supports clearing and arrow navigation, and fits mobile/short windows with no Axe findings.',
  );
  await checkSectionNavigation(page, origin);
  checks.push(
    'Pointer section links interpolate with a sticky-header offset; hash history, focus, keyboard/reduced-motion navigation, wheel interruption and search scroll restoration work.',
  );
  checks.push(
    'Readable labels, body copy and controls, and stable Library and Inbox previews pass at seven widths.',
  );
  await page.goto(origin);
  await page.getByRole('button', { name: 'Search documentation', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Search documentation' });
  await expect(search).toBeVisible();
  const searchFrame = await search.locator('.search-panel').boundingBox();
  await page.getByRole('searchbox').fill('executable flags');
  await expect(search.locator('.search-results a').first()).toBeVisible();
  await page.getByRole('searchbox').fill('no-fixture-match-931');
  await expect(search.getByRole('status')).toContainText('No matching guides');
  expect((await search.locator('.search-panel').boundingBox())?.height).toBe(searchFrame?.height);
  await page.getByRole('searchbox').fill('MCP');
  await expect(search.getByRole('link', { name: /MCP integration/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Search documentation', exact: true }),
  ).toBeFocused();
  checks.push(
    'Local documentation search finds body text, recovers from empty results and returns focus on Escape.',
  );
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByLabel('Navigation menu', { exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('link', { name: 'Documentation' })
    .click();
  await expect(page).toHaveURL(`${origin}/docs`);
  await page.goto(`${origin}/docs/start`);
  await page.getByText('Browse guides', { exact: true }).click();
  await page.locator('.docs-mobile-tools').getByRole('link', { name: 'Backup & restore' }).click();
  await expect(page.locator('h1')).toHaveText('Backup & restore');
  checks.push('Mobile navigation and the docs guide drawer reach real pages at 320px.');
  const offline = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  const staticPage = await offline.newPage();
  captureErrors(staticPage);
  await localRequests(offline);
  await staticPage.goto(origin);
  await checkLandingFrame(staticPage);
  await expect(staticPage.locator('.theme-switch')).toBeHidden();
  await expect(staticPage.locator('.search-trigger')).toBeHidden();
  await staticPage.getByRole('radio', { name: 'Inbox' }).check();
  await expect(staticPage.locator('.inbox img')).toBeVisible();
  await expect(staticPage.getByRole('heading', { level: 1 })).toBeVisible();
  await staticPage.locator('.hero').getByRole('link', { name: 'Get started' }).click();
  await expect(staticPage.locator('.prose')).toBeVisible();
  await staticPage.goto(`${origin}/docs/installation`);
  await expect(staticPage.locator('.code-example pre').first()).toBeVisible();
  expect(await staticPage.locator('.code-example pre').first().textContent()).toContain(
    'brew install doguyilmaz/tap/rigshelf',
  );
  await expect(staticPage.locator('.copy-code').first()).toBeHidden();
  await staticPage.getByText('Browse guides', { exact: true }).click();
  await staticPage
    .locator('.docs-mobile-tools')
    .getByRole('link', { name: 'Library and kits' })
    .click();
  await expect(staticPage.locator('h1')).toHaveText('Library and kits');
  await offline.close();
  const missing = await page.goto(`${origin}/no-such-page`);
  expect(missing?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  checks.push(
    'Primary content and documentation navigation work without JavaScript; missing routes use the branded 404.',
  );
  expect(errors).toEqual([]);
  expect(blocked).toEqual([]);
  const scripts = (await readdir(join(root, '_astro'))).filter((name) => name.endsWith('.js'));
  const clientBytes =
    Bun.file(join(root, 'theme.js')).size +
    (await Promise.all(scripts.map((name) => Bun.file(join(root, '_astro', name)).size))).reduce(
      (sum, size) => sum + size,
      0,
    );
  const clientGzipBytes =
    Bun.gzipSync(await Bun.file(join(root, 'theme.js')).arrayBuffer()).byteLength +
    (
      await Promise.all(
        scripts.map(
          async (name) =>
            Bun.gzipSync(await Bun.file(join(root, '_astro', name)).arrayBuffer()).byteLength,
        ),
      )
    ).reduce((sum, size) => sum + size, 0);
  expect(clientGzipBytes).toBeLessThan(20 * 1024);
  const report = {
    status: 'pass',
    pages: guides.length + 3,
    layoutCases,
    readabilityCases: 7,
    docsReadabilityCases,

    internalTargets: targets.size,
    clientBytes,
    clientGzipBytes,

    checks,
    errors,
    externalRequests: blocked,
  };
  await Bun.write(join(evidence, 'result.json'), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  await page
    .screenshot({ path: join(evidence, 'failure.png'), fullPage: true })
    .catch(() => undefined);
  throw error;
} finally {
  await browser.close();
  await server.stop(true);
}
