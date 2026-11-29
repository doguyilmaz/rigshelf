import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';
import { route } from '../src/core/service';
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
await route(data.store, 'POST', 'mcp', {
  name: 'fixture-tools',
  mcp: { transport: 'stdio', command: process.execPath, args: [script], env: {}, headers: {} },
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
    await context.close();
  }
  expect(errors).toEqual([]);
  console.log(
    JSON.stringify({
      checks: [
        'An MCP server starts only after its exact command is shown and confirmed, and its tools are listed at desktop and phone widths without accessibility violations.',
      ],
      errors,
    }),
  );
} finally {
  await browser.close();
  await server.stop(true);
  await data.cleanup();
}
