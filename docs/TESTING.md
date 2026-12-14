# Testing

| Command | What it checks |
| --- | --- |
| `bun run lint` | Biome formatting and lint rules for the app, tests, scripts and website. |
| `bun run verify` | Strict TypeScript, English/Turkish catalog parity, unit and integration tests, production build. |
| `bun run test:ui` | Chromium flows cover Inbox, the grouped Library, Kits, Projects, the Assistant composer, Settings appearance, project setup, Sources and its legacy editors, backups, machines, localization, responsive layout, and Axe accessibility. Requires Chromium (`bunx playwright install chromium`). |
| `bun run test:package` | Builds a release archive and smoke-tests the CLI, workbench, API and stdio MCP from an unrelated directory. |
| `bun run site:check`, `bun run test:site` | Website type check, internal links, responsive and accessibility checks, JavaScript-free navigation. |

CI runs `lint`, `verify` and `test:ui` for the app, and the website checks for the site.

To iterate on a single flow, build the workbench with `bun run build` and run its script directly, for example `bun scripts/ui-redesign.ts`. The Assistant composer check uses a fixture provider response and submits no message.

## Isolation

Tests create temporary projects, homes and catalogs under the ignored `.local/tests` folder. They never read or write your real projects, agent configuration or account files. Browser screenshots and reports go to the ignored `.local/qa` folder.

## Limits

Passing tests show the exercised behavior works; they do not prove imported content is safe. Agent formats are tested against fixtures that follow each vendor's documentation, not against every agent version. Live GitHub, S3-compatible storage, Windows and each native agent combination need their own acceptance before you rely on them.
