# Verification

`scripts/acceptance.ts` checks the redesign against a copy of a real data folder through the HTTP API. It never applies updates, installs or AI proposals, so project folders are not written.

```sh
cp -R ~/.local/share/rigshelf /tmp/rigshelf-copy
bun scripts/acceptance.ts /tmp/rigshelf-copy --live-ai --ignored-project <a project whose .claude/ is gitignored>
```

Last run (2026-11-29, the owner's catalog after a scan, 42 projects):

| Check | Result |
| --- | --- |
| Every asset kind in one library | 1,857 assets: skill 1,043, memory 370, plugin 131, command 105, config 65, agent 49, mcp 39, instruction 34, rule 17, hook 4 |
| Every tool home | Claude, Codex, Kiro, Grok, Antigravity, OpenCode, Gemini, Copilot, Cursor, T3 Code (5 provider homes), AIMS profiles; homes that link into `~/.claude` or `~/.codex` count each file once |
| Gitignored agent folders | 5 Skills from a project that ignores `.claude/` and `.agents/` appear in its project view |
| Grouped by purpose | backend 720, mobile 666, workflow 404, web 305, release 288, design 185, quality 185 … |
| Kits per category | Android · Kotlin, API / Backend, Astro, Bun + Hono, CLI / Developer tools, Essentials … |
| Versions of installed copies | 157 tracked families: 1,138 current, 499 with an update, 178 edited locally |
| Add from link | GitHub repo, skills.sh org, X post (3 candidates), `bunx skills add` command, a plain name (`figma mcp`, 9 registry matches) and an awesome list (33 repositories) all resolve |
| Providers and live model lists | Claude, Codex, OpenCode, Antigravity, Grok and Kiro CLIs ready; model lists read live (Claude 3, Codex 3, OpenCode 104, Antigravity 20, Kiro 19, Grok 4) |
| Fix with AI (Claude CLI, Haiku) | "this skill help you to writing better commit message" → "This skill helps you write better commit messages." |
| Chat creates a Skill | The Assistant answered with a `rigshelf-create` proposal; nothing is written until it is applied |
| Chat creates an MCP server and a Plugin | MCP definition with the token as an `${ENV}` reference, never a literal; a Plugin bundling two existing library Skills |
| Same chat checks through other CLIs | Fix, Skill, MCP, Plugin and edit proposals all pass through Codex (`gpt-6-luna`, via AIMS), Antigravity (`agy`, default model) and OpenCode (`opencode/deepseek-v4.1-flash-free`); OpenCode Go models report the missing subscription instead of failing silently |
| Chat edits an attached asset | With a library Skill attached, the Assistant answered with a `rigshelf-edit` proposal; the library was unchanged until applied |
| Setup health | 93 read-only findings: 41 drifted copies, 30 redundant project copies, 19 Skills with folder names agents may reject, 1 broken link in an agent folder, 2 always-loaded instruction files over 40 KB |
| Change reporting | `rigshelf report` from another process reaches the workbench's report list |

Grok, Kiro and Antigravity each answered a live prompt through their runner. Antigravity (`agy`) replaces Gemini CLI on the development machine, so the Gemini CLI runner is covered by tests only; Ollama was not running.

The unit suite (`bun test`, 393 tests) and the browser suites (`bun run test:ui`, 27 scripts with accessibility audits at phone and desktop widths) cover the same flows on fixtures, including setup, presets, updates with undo, document edits and the Assistant.
