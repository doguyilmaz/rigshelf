import type { Page } from '@playwright/test';

const semantic =
  '.button.danger,.badge.amber,.badge.red,.notice.warning,.warnings,.toast.error,.detail-danger';
const status =
  '.badge.green,.rs-flag,.rs-attention,.rs-install-state,.rs-receipt,.rs-hunk [data-op],.rs-done,.rs-chat-error,.rs-provider-list .rs-dot,.rs-key,.rs-known,.rs-report-action,.rs-version-symbol,.rs-health-groups summary span';
const markers = '.rs-brand small,.rs-nav-count,.rs-asset-name mark,.rs-update-counts mark';
const properties = [
  'color',
  'background-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'box-shadow',
  'text-shadow',
  'fill',
  'stroke',
];

/** Check painted colors, including inherited text, shadows and the shared modal backdrop. */
export async function assertNeutralTheme(page: Page, state: string): Promise<void> {
  const violations = await page.evaluate(
    ({ semantic, status, markers, properties }) => {
      const failures: string[] = [];
      const root = document.documentElement;
      const probe = document.createElement('span');
      root.append(probe);
      const tokenColors = (tokens: string[]) =>
        new Set(
          tokens.map((token) => {
            probe.style.color = `var(--${token})`;
            return getComputedStyle(probe).color;
          }),
        );
      const accents =
        root.dataset.accent && root.dataset.accent !== 'graphite'
          ? tokenColors(['accent', 'accent-strong', 'accent-ink', 'accent-soft'])
          : new Set<string>();
      const statusColors = tokenColors([
        'ok',
        'ok-soft',
        'warn',
        'warn-soft',
        'danger',
        'danger-soft',
        'info',
        'info-soft',
      ]);
      const markerColors = tokenColors(['marker', 'marker-ink']);
      probe.remove();
      const inspect = (element: Element, pseudo?: string) => {
        // Platform illustrations and product marks carry their own identifying colors.
        if (element.closest('.project-stamp, .client-mark')) return;
        const style = getComputedStyle(element, pseudo);
        if (
          pseudo &&
          pseudo !== '::backdrop' &&
          (style.content === 'none' || style.content === 'normal')
        )
          return;
        for (const property of properties) {
          const value = style.getPropertyValue(property);
          for (const match of value.matchAll(/rgba?\(([^)]+)\)/g)) {
            const channels = match[1]!
              .split(/[,\s/]+/)
              .filter(Boolean)
              .map(Number);
            const [red = 0, green = 0, blue = 0, alpha = 1] = channels;
            // Light and dark neutral tokens have a slight warm or cool tint.
            if (!alpha || Math.max(red, green, blue) - Math.min(red, green, blue) <= 10) continue;
            if (accents.has(match[0])) continue;
            if (element.closest(status) && statusColors.has(match[0])) continue;
            if (element.closest(markers) && markerColors.has(match[0])) continue;
            if (
              property === 'background-color' &&
              element.matches('.rs-swatches [data-accent-swatch]')
            )
              continue;
            // Legacy red and amber feedback predates the token palette.
            if (element.closest(semantic) && red >= green && green >= blue) continue;
            failures.push(
              `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}${pseudo ?? ''}: ${property}=${value}`,
            );
          }
        }
      };
      for (const element of document.querySelectorAll('*')) {
        if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden')
          continue;
        inspect(element);
        inspect(element, '::before');
        inspect(element, '::after');
        if (element.matches('dialog:modal')) inspect(element, '::backdrop');
      }
      return failures.slice(0, 15);
    },
    { semantic, status, markers, properties },
  );
  if (violations.length)
    throw new Error(`Non-neutral interface colors in ${state}:\n${violations.join('\n')}`);
}
