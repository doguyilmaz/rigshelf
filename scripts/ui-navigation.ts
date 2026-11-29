import type { Page } from '@playwright/test';

/** Use the sidebar where available and the command palette for compact navigation. */
export async function navigateTo(page: Page, name: string): Promise<void> {
  const sidebar = page.locator('.rs-sidebar');
  await sidebar.waitFor();
  const target = sidebar.getByRole('link', { name, exact: true });
  if (await target.isVisible()) {
    await target.click();
    return;
  }
  await sidebar.locator('.rs-search-trigger').click();
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
}

export async function openPresetEditor(page: Page): Promise<void> {
  const turkish = (await page.locator('html').getAttribute('lang')) === 'tr';
  await navigateTo(page, turkish ? 'Kitler' : 'Kits');
  await page
    .getByRole('radio', {
      name: turkish ? 'Kurallar ve kalıtım' : 'Rules and inheritance',
      exact: true,
    })
    .click();
}
