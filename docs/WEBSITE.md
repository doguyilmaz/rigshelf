# Website

The static Astro site introduces Rigshelf and publishes guides from this repository. Its Library and Inbox screenshots use fictional projects. The site never connects to a workbench or agent.

## Develop

```sh
bun install --cwd site --frozen-lockfile --backend=copyfile
bun run site:dev
```

The site opens at `http://127.0.0.1:4321`, separate from the workbench on port 47471.

## Check

```sh
bun run --cwd site format
bun run site:check
bun run --cwd site lint
bun run --cwd site test
bun run site:build
bun run test:site
```

`test:site` serves the built files with the production header policy and checks every page for broken links, layout at phone and desktop widths, accessibility, search, page transitions and navigation without JavaScript. It needs Chromium (`bunx playwright install chromium`).

## Documentation

`site/src/docs.ts` lists the published guides. `site/scripts/prepare.ts` copies those documents, adds frontmatter and rewrites relative Markdown links to site routes; a link to an unpublished file fails the build. Edit the document in `docs/`, never `site/.generated`.

`site/.generated`, `site/.astro` and `site/dist` are build output.

## Hosting

The site runs at [rigshelf.doguyilmaz.com](https://rigshelf.doguyilmaz.com) as the `rigshelf-prod-site` Cloudflare Worker, which serves `site/dist` as static assets with the security headers from `site/public/_headers` and `404.html` for missing routes. Astro emits flat HTML files. The Worker serves slashless URLs and redirects old directory links. Set `RIGSHELF_SITE_URL` to the HTTPS origin for production canonical links, the social card URL and the sitemap.

### Workers Builds

The production trigger runs from the repository root on `main`. The root `build` script builds the local workbench. Use this build command for the public site.

```sh
bun install --cwd site --frozen-lockfile --backend=copyfile && RIGSHELF_SITE_URL=https://rigshelf.doguyilmaz.com bun run site:build && npm --prefix site/deploy ci
```

Set the deploy command to `npm --prefix site/deploy run deploy`. This runs the pinned Cloudflare CLI with Node.js in `site/deploy` and serves the assets from `site/dist`. Append `-- --dry-run` to validate the deployment locally without uploading.

### Pull request previews

Workers Builds stores separate commands for previews. Use the same build command without the production `RIGSHELF_SITE_URL` assignment. Set the preview command to `npm --prefix site/deploy run preview` so the CLI uploads the static site to the branch preview.

## Theme and images

The website imports `web/tokens.css` for colors, radii, shadows, easing and Instrument Sans. It follows system appearance unless the visitor chooses light or dark. The preference stays in that browser.

Keep the desktop and phone captures in `site/public/workbench` aligned across themes. Use an isolated workbench with fixture data only. To rebuild the social card from its SVG and the Library capture, run `bun site/scripts/social.ts`.
