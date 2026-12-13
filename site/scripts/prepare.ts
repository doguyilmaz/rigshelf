import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guides } from '../src/docs';
import { rewriteLinks } from './links';

const site = fileURLToPath(new URL('..', import.meta.url));
const repository = resolve(site, '..');
const output = join(site, '.generated');

await rm(output, { recursive: true, force: true });
await mkdir(join(output, 'docs'), { recursive: true });
for (const guide of guides) {
  const raw = await readFile(join(repository, guide.source), 'utf8');
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/^\s*# [^\n]+\n/, '');
  const metadata = `---\ntitle: ${JSON.stringify(guide.title)}\ndescription: ${JSON.stringify(guide.description)}\ngroup: ${JSON.stringify(guide.group)}\n---\n\n`;
  await writeFile(
    join(output, 'docs', `${guide.slug}.md`),
    metadata + rewriteLinks(body, guide.source),
  );
}
for (const name of ['instrument-sans.ttf', 'instrumentsans-OFL.txt', 'newsreader-OFL.txt']) {
  const target = join(output, 'public/fonts', name);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(repository, 'web/public/fonts', name), target);
}
await cp(join(site, 'public'), join(output, 'public'), { recursive: true });
await copyFile(
  join(repository, 'web/public/client-marks.svg'),
  join(output, 'public/client-marks.svg'),
);
await copyFile(
  join(repository, 'web/public/client-marks-LICENSE.txt'),
  join(output, 'public/licenses/client-marks.txt'),
);
process.stdout.write(`Prepared ${guides.length} guides from canonical repository documents.\n`);
