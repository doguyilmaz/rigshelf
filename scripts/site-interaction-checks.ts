import { expect, type Page } from '@playwright/test';

export async function checkLandingFrame(page: Page): Promise<void> {
  await expect(page.locator('.hero .button')).toBeVisible();
  const image = page.locator('.library img');
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  const screen = (await page.locator('.screen').boundingBox())!;
  expect(screen.x).toBeGreaterThanOrEqual(0);
  expect(screen.x + screen.width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

export async function checkLandingScreens(page: Page, origin: string): Promise<void> {
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [1920, 1440],
    [2560, 1440],
    [1440, 1600],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [390, 1600],
    [320, 568],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(origin);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await checkLandingFrame(page);
    await page.evaluate(() => document.fonts.ready);
    await checkLandingFrame(page);
    if (width >= 1920 || height >= 1600)
      await page.screenshot({ path: `.local/qa/site/opening-${width}x${height}.png` });
  }
  // Reflow an already open page as the browser window or display changes.
  for (const [width, height] of [
    [2560, 1800],
    [1280, 720],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await checkLandingFrame(page);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

export async function checkLandingReadability(page: Page, width: number): Promise<void> {
  const smallText = await page.evaluate(() => {
    const failures: { text: string; size: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode,
        parent = node.parentElement;
      if (
        !parent ||
        !node.textContent?.trim() ||
        parent.closest('script,style,noscript,[aria-hidden="true"],.sr-only')
      )
        continue;
      const range = document.createRange();
      range.selectNode(node);
      const bounds = range.getBoundingClientRect(),
        style = getComputedStyle(parent);
      if (!bounds.width || !bounds.height || style.visibility !== 'visible') continue;
      const size = Number.parseFloat(style.fontSize);
      if (size < 12) failures.push({ text: node.textContent.trim().slice(0, 70), size });
    }
    return failures;
  });
  expect(smallText, `Readable labels at ${width}px`).toEqual([]);
  const bodySizes = await page
    .locator('.home p')
    .evaluateAll((nodes) =>
      nodes.map((node) => Number.parseFloat(getComputedStyle(node).fontSize)),
    );
  expect(
    bodySizes.every((size) => size >= 16),
    `Reading text at ${width}px`,
  ).toBe(true);
  const controls = await page
    .locator('.workbench label,.hero .button,.faq summary')
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        size: Number.parseFloat(getComputedStyle(node).fontSize),
        height: node.getBoundingClientRect().height,
      })),
    );
  expect(controls.every((control) => control.size >= 14 && control.height >= 40)).toBe(true);
  expect(controls.length).toBeGreaterThan(3);
  expect(bodySizes.length).toBeGreaterThan(4);
}

export async function checkSelectionStability(page: Page): Promise<void> {
  const preview = page.locator('.screen');
  const before = await preview.boundingBox();
  for (const name of ['Inbox', 'Library']) {
    await page.getByRole('radio', { name, exact: true }).check();
    const image = preview.locator(`.${name.toLowerCase()} img`);
    await expect(image).toBeVisible();
    expect(await image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
    expect((await preview.boundingBox())?.height).toBe(before?.height);
  }
}

export async function checkTheme(page: Page, origin: string): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(origin);
  await page.getByRole('radio', { name: 'Dark' }).check();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect
    .poll(() => page.locator('.library img').evaluate((img: HTMLImageElement) => img.currentSrc))
    .toContain('library-dark.webp');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.locator('.library img').evaluate((img: HTMLImageElement) => img.currentSrc))
    .toContain('library-dark-mobile.webp');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('.hero .button').click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('radio', { name: 'Light' }).check();
  await page.reload();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await page.goto(origin);
  await expect
    .poll(() => page.locator('.library img').evaluate((img: HTMLImageElement) => img.currentSrc))
    .toContain('library-light.webp');
  await page.getByRole('radio', { name: 'Match system' }).check();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
}

async function expectSectionPosition(page: Page, selector: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.locator(selector).evaluate((node) => {
          const margin = Number.parseFloat(getComputedStyle(node).scrollMarginTop);
          return Math.abs(node.getBoundingClientRect().top - margin);
        }),
      { timeout: 4000 },
    )
    .toBeLessThan(2);
}

export async function checkSectionNavigation(page: Page, origin: string): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const scope = window as typeof window & { sectionScrolls: number[] };
    scope.sectionScrolls = [];
    addEventListener('scroll', () => scope.sectionScrolls.push(scrollY));
  });
  await page.locator('.desktop-nav a[href="/#how-it-works"]').click();
  await expectSectionPosition(page, '#how-it-works');
  const positions = await page.evaluate(
    () => (window as typeof window & { sectionScrolls: number[] }).sectionScrolls,
  );
  expect(positions.length, 'Pointer navigation interpolates rather than jumping').toBeGreaterThan(
    3,
  );
  expect(
    Math.max(...positions.map((value, index) => (index ? value - positions[index - 1]! : 0))),
  ).toBeLessThan(positions.at(-1)! * 0.5);
  await expect(page.locator('#how-it-works h2')).toBeFocused();
  await expect(page).toHaveURL(`${origin}/#how-it-works`);
  await page
    .getByRole('navigation', { name: 'Main navigation', exact: true })
    .getByRole('link', { name: 'Agents' })
    .click();
  await expectSectionPosition(page, '#agents');
  await page.goBack();
  await expect(page).toHaveURL(`${origin}/#how-it-works`);
  await expectSectionPosition(page, '#how-it-works');

  const search = page.getByRole('button', { name: 'Search documentation', exact: true });
  const beforeDialog = await page.evaluate(() => ({
    x: document.querySelector('h1')!.getBoundingClientRect().x,
    y: scrollY,
  }));
  await search.click();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  expect(
    await page.evaluate(() => ({
      x: document.querySelector('h1')!.getBoundingClientRect().x,
      y: scrollY,
    })),
  ).toEqual(beforeDialog);

  const link = page
    .getByRole('navigation', { name: 'Main navigation', exact: true })
    .getByRole('link', { name: 'Agents' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expectSectionPosition(page, '#agents');
  await expect(page.locator('#agents h2')).toBeFocused();
  const keyboardY = await page.evaluate(() => scrollY);
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => scrollY)).toBe(keyboardY);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page
    .getByRole('navigation', { name: 'Main navigation', exact: true })
    .getByRole('link', { name: 'How it works' })
    .click();
  await expectSectionPosition(page, '#how-it-works');
  const reducedY = await page.evaluate(() => scrollY);
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => scrollY)).toBe(reducedY);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  await page.locator('.desktop-nav a[href="/#how-it-works"]').click();
  await page.waitForTimeout(80);
  await page.mouse.wheel(0, -800);
  await page.waitForTimeout(250);
  const interruptedY = await page.evaluate(() => scrollY);
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(() => scrollY),
    'Wheel input keeps control after interrupting section navigation',
  ).toBeLessThanOrEqual(interruptedY + 1);
  expect(
    await page.locator('#how-it-works').evaluate((node) => node.getBoundingClientRect().top),
  ).toBeGreaterThan(250);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin);
  await page.getByLabel('Navigation menu', { exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('link', { name: 'How it works' })
    .click();
  await expectSectionPosition(page, '#how-it-works');
  await expect(page.locator('#how-it-works h2')).toBeFocused();
  expect(await page.locator('.nav-disclosure').getAttribute('open')).toBeNull();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
