import { posix } from 'node:path';
import { guides } from '../src/docs';

const routes = new Map<string, string>(
  guides.map((guide) => [guide.source, `/docs/${guide.slug}`]),
);
routes.set('web/public/fonts/instrumentsans-OFL.txt', '/fonts/instrumentsans-OFL.txt');
routes.set('web/public/fonts/newsreader-OFL.txt', '/fonts/newsreader-OFL.txt');
routes.set('site/public/licenses/astro.txt', '/licenses/astro.txt');
routes.set('web/public/client-marks-LICENSE.txt', '/licenses/client-marks.txt');

export function rewriteLinks(content: string, source: string): string {
  return content.replace(/\]\(([^)\s]+)\)/g, (match, href: string) => {
    if (/^(?:https?:|mailto:|#)/.test(href)) return match;
    const [path, fragment] = href.split('#');
    const target = routes.get(posix.normalize(posix.join(posix.dirname(source), path!)));
    if (!target) throw new Error(`Unmapped documentation link in ${source}: ${href}`);
    return `](${target}${fragment ? `#${fragment}` : ''})`;
  });
}
