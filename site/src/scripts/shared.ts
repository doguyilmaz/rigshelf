import './page-transitions';
import './section-navigation';

import './search-dialog';

const themeKey = 'rigshelf-site-theme';
const themes = document.querySelectorAll<HTMLInputElement>('input[name="theme"]');
function applyTheme(theme: string) {
  document.documentElement.dataset.theme = theme;
  for (const input of themes) input.checked = input.value === theme;
  for (const source of document.querySelectorAll<HTMLSourceElement>('source[data-dark]')) {
    source.dataset.originalMedia ??= source.media;
    const media = source.dataset.originalMedia;
    source.media =
      theme === 'system'
        ? media
        : theme === 'light'
          ? 'not all'
          : media.replace('(prefers-color-scheme: dark)', 'all');
  }
}
applyTheme(document.documentElement.dataset.theme ?? 'system');
for (const input of themes) {
  input.addEventListener('change', () => {
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(() => applyTheme(input.value));
    } else {
      applyTheme(input.value);
    }
    try {
      localStorage.setItem(themeKey, input.value);
    } catch {
      return;
    }
  });
}
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  try {
    applyTheme(localStorage.getItem(themeKey) ?? 'system');
  } catch {
    return;
  }
});
for (const button of document.querySelectorAll<HTMLButtonElement>('.copy-code')) {
  const code = button.closest('.code-example, .install')?.querySelector('code');
  if (!code) continue;
  const original = [...button.childNodes];
  button.hidden = false;
  let reset: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent || '');
      button.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      button.textContent = 'Selected';
    }
    clearTimeout(reset);
    reset = setTimeout(() => {
      button.replaceChildren(...original);
    }, 1800);
  });
}

const tables = [...document.querySelectorAll<HTMLElement>('.table-scroll')];
function updateTableFocus(): void {
  for (const table of tables) table.tabIndex = table.scrollWidth > table.clientWidth + 1 ? 0 : -1;
}
if (tables.length) {
  const observer = new ResizeObserver(updateTableFocus);
  for (const table of tables) observer.observe(table);
  void document.fonts.ready.then(updateTableFocus);
}

const headingLinks = new Map(
  [...document.querySelectorAll<HTMLAnchorElement>('.docs-outline nav a')].map((link) => [
    link.hash.slice(1),
    link,
  ]),
);
if (headingLinks.size && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (observed) => {
      for (const entry of observed) {
        if (!entry.isIntersecting) continue;
        for (const link of headingLinks.values()) link.removeAttribute('aria-current');
        headingLinks.get(entry.target.id)?.setAttribute('aria-current', 'location');
      }
    },
    { rootMargin: '-5% 0px -70% 0px' },
  );
  for (const heading of document.querySelectorAll('.prose h2, .prose h3'))
    observer.observe(heading);
}

for (const menu of document.querySelectorAll<HTMLDetailsElement>(
  '.nav-disclosure, .docs-mobile-tools > details',
)) {
  menu.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('a')) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') menu.open = false;
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
  });
}
