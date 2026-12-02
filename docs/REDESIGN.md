# Redesign plan

Rigshelf already covers a long request ledger (R01–R50 below), but daily use is hard: the home screen leads with project setup instead of the Library, assets are grouped by source instead of purpose, guidance/memory files live in a different place than Skills, there is no update view, AI help is a form-filling side panel, and every screen loads a 2.9 MB state blob. This plan keeps the domain engine and its tests as the parity net and rebuilds the experience around it in vertical slices.

## Principles

- **No database.** User data stays local as plain JSON and Markdown files in the data folder (no server, account or hosted store); an older `catalog.sqlite` is migrated once and kept as a fallback. An optional synced database is a Later item.

- **Library first.** The Library is the product; projects are where a kit lands.
- **One asset model in the UI.** Skills, MCP, Plugins, Agents, Commands, Hooks, Rules/Directives, Instructions, Memories and Settings files are all "assets" with a kind, category, source, versions and installations.
- **Group by purpose.** Category (Web, Mobile, Backend, Design, Testing, DevOps, AI, Docs, General…) leads; source, project and tool are filters.
- **Plans stay, ceremony goes.** Every write still goes through a reviewed plan with rollback, but the common path is one click with the diff a disclosure away.
- **Effect v4 for new services**, bridged into the existing engine with `ManagedRuntime`. Existing modules move only where tests cover them.
- **Per-resource API + TanStack Query** instead of one state blob.

## Navigation

| Area | Holds |
| --- | --- |
| Inbox (home) | New and changed assets since last visit, available updates, reported installs, scan notes, quick actions (Add from link, Scan, Set up project). |
| Library | Every asset kind, grouped by category; detail drawer with content editor, versions, installations, AI actions, install-to-project. |
| Kits | Presets grouped by category; contents; apply to a project. |
| Projects | Project inventory, files, automation and setup history. Per-project asset status and “Update this project” live in Library with the project filter. |
| Assistant | Chat with any configured Provider/model; tools to search the Library, read and edit assets, recommend kits, draft new Skills/MCP/Plugins. |
| Settings | Appearance (theme, language), Updates, AI providers and keys, Discovery roots, Backups, Machines, Activity, Advanced. |

## Slices

1. **Foundation** — plan/ledger, superseded decisions, Effect v4, theme tokens (light/dark/system), new shell and navigation, per-resource endpoints, TanStack Query.
2. **Library v2 + Inbox** — category grouping across all asset kinds (including guidance and memory files), detail drawer, change feed.
3. **Versions and updates** — per-installation digest and source pin, upstream checks (GitHub commit/tree, `skills-lock.json`), status per installation, update one/all installations via plans, update policy (ask, or silent per asset/globally; locally edited copies always ask).
4. **Add from link** — resolver for GitHub repos/paths, skills.sh org/repo/skill pages, awesome lists, MCP registry names, social posts (AI-assisted extraction, never invented items).
5. **AI** — Provider service for CLI (Claude, Codex, OpenCode, agy, Grok, Kiro, Gemini) and API (Anthropic, OpenAI-compatible, Gemini, Ollama), live model lists, per-task model defaults, Keychain-backed keys, embeddings for semantic search; Assistant chat, "Fix with AI" on text, conversational creator for Skills/MCP/Plugins at global, category or project scope.
6. **Self-reporting** — Rigshelf skill/plugin/MCP tool and `rigshelf report` so agents report added or updated assets; Inbox shows them.
7. **Settings and coverage** — settings with defaults, discovery gaps from the coverage audit (T3, AIMS, Kiro, Grok, agy, OpenCode, Ollama, others).
8. **Polish** — UI test suites rewritten per screen, docs, README, site sync.

## Design review

The interface was checked against these skills: `frontend-design` (direction and tokens), `emil-design-eng` (press feedback, easing, soft surfaces), `web-design-guidelines` (labels, focus, long-list rendering, placeholders, confirmation before deleting, `theme-color`), `ui-ux-pro-max` (pre-delivery checklist, 44px touch targets; its landing-page style suggestion was not adopted for a daily tool), `theme-factory` (accent palettes: Arctic Frost, Ocean Depths, Golden Hour, Desert Rose; neutral stays default), `break-ui` (worst-case names, scripts, counts and empty states; no overflow at 390px), `review-animations` (removed the per-navigation page fade, anchored the attach popover), `apple-design` (translucent narrow-screen bar, `prefers-contrast` and `prefers-reduced-transparency`), and `interface-design` + `better-ui` (one-surface sidebar, inset inputs, hover only on hover-capable pointers, icon stroke matched to text). New skills were looked up with `find-skills` (`bunx skills find`).

## Later (not built now)

Export/import improvements, optional database, offline-first sync with an open-source sync engine, a global overnight-run skill.

The mobile project brief includes one future integration:

- **Mobile release insights** is available in Kits. Its selectors match locally saved Expo/EAS, Firebase, Instana, App Store Connect and Google Play assets. Existing catalogs receive it once, preserving an authored kit at the same ID and later deletions. A live report on update adoption, store release status and runtime health remains future work. Each integration needs owner-selected read access and verified metrics.
Implemented from the same brief: **Revise a review directive** attaches the selected Directive and feedback to a follow-up. Its reply offers edits only for that Directive. Review shows the scope and diff. Apply checks the reviewed revision. The Directive editor can load the text before the last Assistant edit into a draft for an explicit save.

Built beyond the first slices: embedding-based semantic search (Settings → AI providers), Plugin packages from the Assistant, T3 Code provider homes in discovery, project-scoped “Update this project”, “Add to a kit” from Library rows.

## Superseded decisions

The redesign deliberately changes these earlier rules; `DECISIONS.md` and `AGENTS.md` are updated to match.

| Earlier rule | Now |
| --- | --- |
| AI never saves or applies; no chat surface | Assistant chat can edit assets and configs; writes still go through the same validated save/plan paths and are shown before they land. |
| Library updates never change projects | One-click "update everywhere" and an opt-in silent update policy; locally edited copies always ask with a diff. |
| Every project write goes through a setup plan | Updates, Skill installs, Plugin scaffolds and file edits write directly with atomic writes, link and root checks, and their own undo (update receipts, file backups). Project setup still uses plans. |
| API credentials only as `RIGSHELF_AI_*` environment references | Keys stored in the OS keychain (environment references still work). |
| Kiro, OpenCode, agy run only through connected MCP | Direct CLI runners where a non-interactive mode exists. |
| External, global, hook and config files are read-only | Editable through reviewed plans with backups. |
| Neutral-only visual identity | Themed design tokens with light, dark and system modes; neutral stays the default. |
| Prepare (project setup) leads navigation | Inbox and Library lead; setup is one action among others. |
| One embedded SQLite catalog | Plain JSON and Markdown files under `library/` with atomic writes, a cross-process lock and transaction rollback; `catalog.sqlite` is migrated once and kept. |

## Parity ledger

Status: `keep` (engine unchanged, UI moved), `new` (added by the redesign), `todo`, `done`.

| ID | Requirement | Lives in | Status |
| --- | --- | --- | --- |
| R01 | Skill library, dedupe, versions, locations | Library, asset detail | keep |
| R02 | MCP library, scope, env requirements | Library (MCP kind) | keep |
| R03 | Presets CRUD, inheritance, pins | Kits | keep |
| R04 | Stack hierarchy presets | Kits, categories | keep |
| R05 | Requirement-driven setup, detection, reasons | Projects → Set up | keep |
| R06 | Agent selection, Provider ≠ Harness | Set up, Settings → AI | keep |
| R07 | Provider adapters, explicit gaps | Engine | keep |
| R08 | Install recipes as data | Engine, Add from link | keep |
| R09 | Upstream tracking, digests, review before replace | Inbox → Updates: per-copy state from the copy's own source family and `skills-lock.json`, diff before replacing edited copies, hash receipts with undo | done |
| R10 | Directives with precedence and provenance | Library (Rules kind) | keep |
| R11 | Personal style defaults | Library (Rules kind) | keep |
| R12 | Learning loop from memory | Library (Memories kind), Assistant | keep |
| R13 | Dependency hooks, automation | Projects → Automation | keep |
| R14 | Periodic discovery | Settings → Updates, Inbox | keep |
| R15 | Web UI + CLI + MCP, one engine | All | keep |
| R16 | Integrated editors | Asset detail | keep |
| R17 | Local audit/import of projects and globals | Scan, Inbox | keep |
| R18 | Public resources preserved and classified | Add from a link (GitHub, skills.sh, X posts, awesome lists, MCP registry, names); unresolved links saved as references | done |
| R19 | Custom content, forks, lineage | Library (custom filter) | keep |
| R20 | Trust labels as evidence | Asset detail | keep |
| R21 | Security scanning on import/update | Engine, asset detail | keep |
| R22 | Portable data, export/import | Settings → Backups | keep |
| R23 | Project-first migration | Projects | keep |
| R24 | Relationships without duplicate cards | Library | keep |
| R25 | Runtime efficiency | New pages use paginated `/api/v2` resources with a revision-keyed index cache; legacy pages still load `/api/state` (open item) | partial |
| R26 | MCP interface | Engine | keep |
| R27 | Plan/apply/rollback reliability | Engine, review drawer | keep |
| R28 | Pleasant, accessible setup | New shell, contrast-checked tokens, Axe-clean browser suites at desktop/tablet/320px | done |
| R29 | Documentation | README, PRODUCT, QUICKSTART, AI-ASSISTANCE, AI-DISCOVERY, MCP, RESEARCH-INFRA, this plan | done |
| R30 | Independent product | — | keep |
| R31 | Visual alternatives before adopting | Superseded by the owner's free redesign mandate | keep |
| R32 | Stable dialogs | Components | keep |
| R33 | EN/TR localization | All | keep |
| R34 | Understandable filtering | Library: category list, type tabs, location and project filters; full facet filtering stays in Sources | done |
| R35 | Clear neutral design | Neutral default theme with optional dark mode and accents; no decorative chrome | done |
| R36 | Preserve technical terms | Locales | keep |
| R37 | Browse for directories | Inputs | keep |
| R38 | Complete scoped AI inventory | Scan, plus Kiro, Grok, Antigravity, Claude Desktop, Copilot, VS Code, Cursor, XDG Skill homes and T3 Code profile homes | done |
| R39 | Preserve inventory data | Engine | keep |
| R40 | Accurate setup states | Set up | keep |
| R41 | Guided first use | Getting started in the sidebar; safe example inside Set up a project | done |
| R42 | check/format scripts | Tooling | keep |
| R43 | Low-friction daily setup | Set up | keep |
| R44 | AI-assisted authoring | Assistant (edit, new Skill, MCP server, Plugin proposals), Improve with AI, legacy drafting panels | done |
| R45 | Collections and reliable layouts | Library (source filter/group) | keep |
| R46 | Native Plugin inventory | Library (Plugins kind) | keep |
| R47 | Explain discovery coverage | Inbox, Settings → Discovery | keep |
| R48 | Independent daily experience | Inbox, Library, Kits, Assistant, Settings | done |
| R49 | User-owned AI services | Settings → AI: keychain keys, saved Chat Completions connections listed as providers, per-task models | done |
| R50 | Reviewed batch backup | Settings → Backups | keep |
| G01 | All AI assets incl. agents, commands, hooks, rules, memories, settings | Library kinds | done |
| G02 | Every tool's locations (T3, AIMS, Claude, Codex, Kiro, Grok, agy, OpenCode, Ollama), gitignored included | Scan | done |
| G03 | Edit any asset in-app | Asset detail | done |
| G04 | Category grouping and category kits | Library, Kits | done |
| G05 | Add from link / name + source | Add from link | done |
| G06 | Install any asset (including edited) into another project | Skills: install to a project or globally per agent; agents, commands, rules, instructions and memories: copy into a project; MCP servers through kits and setup | done |
| G07 | Agents report new/changed assets to Rigshelf | Self-reporting, Inbox | done |
| G08 | Version/hash per installed copy, update checks, update everywhere | Updates | done |
| G09 | Silent update policy, diff for local edits | Settings → Updates | done |
| G10 | Settings with sensible defaults | Settings | done |
| G11 | CLI and API providers, live models, embeddings, keychain | Settings → AI | done |
| G12 | Assistant chat that edits, Fix with AI, creator | Assistant | done |
| G13 | Themes | Settings → Appearance | done |
| G14 | Effect v4 services | src/services | done |
| G15 | Registry/infra research summary | docs/RESEARCH-INFRA.md | done |

Open items:

- The shell transfers project summaries. Projects requests installation counts once and fetches the selected project's inventory on inspection. Inbox, Library, Directives, Assistant, Settings, Backups, Machines, basic Kits and the Setup launchpad open without the entry catalog. Setup loads Snapshot metadata after project detection and keeps its draft across navigation. The Sources item explorer, active kit workspace, advanced Presets, Activity and entry editors still share entry and installation metadata. Further pagination of these readers and decomposition of shell data remain open.
- Grok, Kiro and Gemini CLI runners have not answered a live prompt on the development machine: Grok returned 402 (no credits), Kiro reported its monthly quota as used up, and Gemini CLI is not installed. Grok and Kiro accepted the runner's flags and reached their services; their tool-denial flags are documented behavior only.
- The first upstream check imports every tracked Skill folder once (about two minutes and 17 MB for 41 sources on the owner's catalog); later checks skip unchanged folders.
- Skill names follow the Agent Skills rule (lowercase ASCII with hyphens), so non-Latin names are transliterated or become `untitled`.
- The items under **Later**.
