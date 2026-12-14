<p align="center">
  <img src="https://raw.githubusercontent.com/doguyilmaz/rigshelf/main/assets/logo.svg" width="64" height="64" alt="Rigshelf">
</p>

<h1 align="center">Rigshelf</h1>

<p align="center">
  One local library for your coding agents. Choose what each project uses.<br>
  <a href="https://rigshelf.doguyilmaz.com">Website</a> ·
  <a href="https://rigshelf.doguyilmaz.com/docs">Documentation</a> ·
  <a href="https://www.npmjs.com/package/@doguyilmaz/rigshelf">npm</a> ·
  <a href="https://github.com/doguyilmaz/rigshelf/releases">Downloads</a>
</p>

Rigshelf finds Skills, MCP servers, Plugins, rules and memories across your projects and agent folders, including files Git ignores. A Skill installed in three projects appears once. Open it to compare versions, see which projects use each copy and review local edits before updating.

Build reusable kits for Claude Code, Codex, Kiro, OpenCode, Antigravity and Grok CLI. You can keep a Skill in the Library without installing it globally.

## Install

**Try it with Bun** without a global install. The [npm package](https://www.npmjs.com/package/@doguyilmaz/rigshelf) requires [Bun](https://bun.sh) 1.4.4 or newer on your `PATH`, even when installed with npm.

```sh
bunx @doguyilmaz/rigshelf
```

**Install with npm** to keep the `rigshelf` command available.

```sh
npm install -g @doguyilmaz/rigshelf
rigshelf
```

**Homebrew** installs a standalone executable. You can also [download a build](https://github.com/doguyilmaz/rigshelf/releases) for macOS, Linux or Windows. These builds run without Bun.

```sh
brew install doguyilmaz/tap/rigshelf
rigshelf
```

Run `rigshelf` in a local terminal to open your browser. If it stays closed, use the private link printed in the terminal. Use `rigshelf --no-open` to skip browser launch. Press Ctrl-C to stop the server.

## Set up your first project

1. **Choose folders.** In **Settings → Discovery and data**, review project roots and global agent folders. Select **Scan this machine** in **Inbox**. Scanning leaves the originals in place.
2. **Browse the Library.** Find items by category or source. Starting empty? Choose **Add from a link** and paste a repository, a skills.sh page, an install command or a name. Review the matches before importing.
3. **Make a kit.** In **Kits**, group the Skills and MCP servers you use together. Pin a specific Snapshot when more than one version is available.
4. **Set up a project.** Choose a folder, agents and kit. Review the file changes, apply the plan and reopen your agent. You can roll back the plan from **Activity**.

![Library grouped by purpose, with one row for a Skill used in multiple projects](https://raw.githubusercontent.com/doguyilmaz/rigshelf/main/assets/library.png)

The [Library](https://rigshelf.doguyilmaz.com/docs/library) also indexes Agents, Commands, Hooks, settings and instructions such as `AGENTS.md` and `CLAUDE.md`. Choose a copy to edit in place or ask the [Assistant](https://rigshelf.doguyilmaz.com/docs/ai) to draft a change. You review the result before saving.

## Keep copies up to date

In **Inbox → Updates**, choose **Check now**. Open a Skill to compare the upstream changes with your installed versions. If two projects use unchanged copies and a third has local edits, you can update the first two together and review the third separately. [Update history and undo](https://rigshelf.doguyilmaz.com/docs/maintenance) cover the files changed by each update.

![Inbox showing a Skill diff and the installed copies eligible for an update](https://raw.githubusercontent.com/doguyilmaz/rigshelf/main/assets/inbox.png)

To upgrade the CLI itself, use the command for your installation.

| Installation | Command |
| --- | --- |
| npm global | `npm install -g @doguyilmaz/rigshelf@latest` |
| Bun, one run | `bunx @doguyilmaz/rigshelf@latest` |
| Homebrew | `brew upgrade --cask doguyilmaz/tap/rigshelf` |
| Standalone download | `rigshelf update` or [download the latest build](https://github.com/doguyilmaz/rigshelf/releases/latest) |

## Connect your agents

Run `rigshelf init` or open **Settings → Agents** to let an agent search your Library and prepare kits. Review each connection when prompted. Claude Code gets the plugin with the MCP server and integration Skill. Codex, Kiro and Grok CLI get a direct MCP connection. For manual setup, see [MCP integration](https://rigshelf.doguyilmaz.com/docs/mcp) and [agent compatibility](https://rigshelf.doguyilmaz.com/docs/harnesses).

| Command | What it does |
| --- | --- |
| `rigshelf -v` or `rigshelf --version` | Print the version and exit. |
| `rigshelf --help` | List commands and options. |
| `rigshelf doctor` | Check the installation, Library and agent connections. |
| `rigshelf doctor --fix` | Offer to connect missing agents. |
| `rigshelf update` | Check for a release, review pending Skill updates and repair connections made by `init`. |
| `rigshelf report ./.claude/skills/new-skill --action added` | Report a new Skill to Inbox. |
| `rigshelf machine compare my-server` | Compare local and remote agent files. |
| `rigshelf machine sync my-server` | Preview a remote sync before adding `--apply`. |
| `rigshelf ui my-server` | Open a remote workbench through an SSH alias. |

To prepare a kit from the terminal, run this in your project folder.

```sh
rigshelf setup . --preset expo --agents claude,codex
```

Use the returned ID with `rigshelf diff <plan-id>` to review the files, then `rigshelf apply <plan-id>` to write them. Use `rigshelf rollback <plan-id>` to undo the setup.

## Data and privacy

Rigshelf runs locally without an account or a model. It stores the Library in JSON and Markdown under `~/.local/share/rigshelf/library`. Set `RIGSHELF_DATA_DIR` to change the parent folder. Keep the workbench link private.

Source lookups, release checks, remote models, backups and SSH sync can make network requests. To disable automatic release checks, set `RIGSHELF_NO_UPDATE_CHECK=1`. Keep API keys in the system keychain or environment variables.

[Local data](https://rigshelf.doguyilmaz.com/docs/data) · [Backups](https://rigshelf.doguyilmaz.com/docs/backup) · [Remote machines](https://rigshelf.doguyilmaz.com/docs/remote) · [Security model](https://rigshelf.doguyilmaz.com/docs/security-model)

## Development

[Product concepts](https://github.com/doguyilmaz/rigshelf/blob/main/docs/PRODUCT.md) · [Engineering decisions](https://github.com/doguyilmaz/rigshelf/blob/main/docs/DECISIONS.md) · [Contributing](https://rigshelf.doguyilmaz.com/docs/contributing) · [Testing](https://rigshelf.doguyilmaz.com/docs/testing)

## License

[MIT](https://github.com/doguyilmaz/rigshelf/blob/main/LICENSE). Bundled fonts keep their OFL licenses. See [third-party notices](https://rigshelf.doguyilmaz.com/docs/notices). Rigshelf is independent of the agent vendors it supports.
