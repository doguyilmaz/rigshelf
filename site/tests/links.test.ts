import { expect, test } from 'bun:test';
import { rewriteLinks } from '../scripts/links';
import { groups, guides } from '../src/docs';

test('relative links resolve from the source file and retain heading anchors', () => {
  expect(
    rewriteLinks('[Kit](LIBRARY.md#reuse-a-kit) [Policy](../SECURITY.md)', 'docs/QUICKSTART.md'),
  ).toBe('[Kit](/docs/library#reuse-a-kit) [Policy](/docs/privacy)');
  const other = '[Here](#top) [Bun](https://bun.sh)';
  expect(rewriteLinks(other, 'docs/QUICKSTART.md')).toBe(other);
});

test('an unpublished link stops publication and identifies the source', () => {
  expect(() => rewriteLinks('[Missing](missing.md)', 'docs/LIBRARY.md')).toThrow(
    'docs/LIBRARY.md: missing.md',
  );
});

test('each guide has a unique public route and appears in the navigation', () => {
  expect(new Set(guides.map((guide) => guide.slug)).size).toBe(guides.length);
  expect(new Set(guides.map((guide) => guide.source)).size).toBe(guides.length);
  for (const guide of guides) {
    expect(groups).toContain(guide.group);
    expect(guide.slug).toMatch(/^[a-z0-9-]+$/);
  }
});
