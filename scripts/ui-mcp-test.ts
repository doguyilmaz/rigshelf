import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';
import { createMcpEntry } from '../src/core/entries';
import { startServer } from '../src/server';
import { fixture, freePort } from '../tests/helpers';

const data = await fixture();
const script = join(data.root, 'fixture-mcp.ts');
await Bun.write(
  script,
  `const decoder = new TextDecoder();
let buffer = '';
for await (const chunk of Bun.stdin.stream()) {
  buffer += decoder.decode(chunk);
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const message = JSON.parse(line);
    if (message.method === 'initialize')
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { serverInfo: { name: 'fixture-tools', version: '2.0.0' } } }));
    if (message.method === 'tools/list')
      console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'lookup', description: 'Finds a record.' }] } }));
  }
}`,
);
createMcpEntry(data.store, {
  name: 'fixture-tools',
  mcp: { transport: 'stdio', command: process.execPath, args: [script], env: {}, headers: {} },
});
const pkg = createMcpEntry(data.store, {
  name: 'registry-fixture',
  mcp: { transport: 'stdio', command: 'npx', args: ['-y', 'fixture-mcp@1.0.0'] },
});
const server = startServer(data.store, freePort(), { backgroundChecks: false });
const browser = await chromium.launch();
const errors: string[] = [];
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(server.accessUrl);
    await page.getByRole('link', { name: 'Library', exact: true }).first().click();
    await page.getByText('fixture-tools', { exact: true }).first().click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByRole('button', { name: 'Content', exact: true }).click();
    await dialog.getByRole('button', { name: 'Test server', exact: true }).click();
    await expect(dialog.locator('.rs-mcp-confirm code')).toContainText(script);
    await dialog.getByRole('button', { name: 'Run it', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText(
      'fixture-tools 2.0.0 answered with 1 tools',
    );
    await expect(dialog.getByText('Finds a record.', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
    const audit = await new AxeBuilder({ page })
      .include('dialog')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(audit.violations.map((item) => item.id)).toEqual([]);
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    let queries = 0;
    await page.route('**/api/v2/entries/*/npm-version', async (route) => {
      expect(new URL(route.request().url()).pathname).toBe(`/api/v2/entries/${pkg.id}/npm-version`);
      expect(route.request().postDataJSON()).toEqual({ name: 'fixture-mcp' });
      queries++;
      await route.fulfill({ json: { latest: '2.1.0' } });
    });
    await page.locator('.rs-asset').filter({ hasText: 'registry-fixture' }).click();
    await dialog.getByRole('button', { name: 'Details', exact: true }).click();
    const check = dialog.getByRole('button', { name: 'Check fixture-mcp on npm' });
    await expect(check).toBeVisible();
    expect(queries).toBe(0);
    await check.click();
    await expect(dialog.getByRole('status')).toContainText(
      'Definition requests 1.0.0. npm latest is 2.1.0.',
    );
    expect(queries).toBe(1);
    await context.close();
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
  await server.stop(true);
  await data.cleanup();
}
