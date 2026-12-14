<p align="center">
  <img src="https://raw.githubusercontent.com/doguyilmaz/rigshelf/main/assets/logo.svg" width="64" height="64" alt="Rigshelf">
</p>

<h1 align="center">Rigshelf</h1>

<p align="center">
  Your library of agent Skills, MCP servers, rules and memories, kept current and set up per project.<br>
  <a href="https://rigshelf.doguyilmaz.com">Website</a> ·
  <a href="https://rigshelf.doguyilmaz.com/docs">Docs</a> ·
  <a href="#install">Install</a>
</p>

<p align="center"><b>Claude Code · Codex · Kiro · OpenCode · Antigravity · Grok CLI</b></p>

![The Library: every asset grouped by what it is for, with an update waiting](assets/library.png)

One local library for everything your coding agents use: Skills, MCP servers, Plugins, Agents, Commands, Hooks, rules, `AGENTS.md`/`CLAUDE.md` guidance and memories, from every project and every agent folder on your machine (gitignored ones included). Group them by what they are for, keep them current, edit them in place, and install the right few into each project.

## Install

```sh
brew install doguyilmaz/tap/rigshelf
rigshelf
```

`rigshelf init` connects Claude Code, Codex and your other agents; `rigshelf update` keeps Rigshelf and those connections current, and `rigshelf doctor` says what to fix.

Or run it without installing: `bunx @doguyilmaz/rigshelf`. Prebuilt executables for macOS, Linux and Windows are on the [releases page](https://github.com/doguyilmaz/rigshelf/releases).

## What you can do

- **Inbox.** See what changed since your last visit and which Skills have updates. Updates are grouped by source; each one says since when a newer version is available, where it is installed and what changes. Update all unchanged copies together, or compare and replace an edited one. Each update can be undone.
- **Library.** Browse by category or source, then filter by type, project or agent. Skills, MCP servers and Plugins come first. An item installed across several projects appears once. Open its row to see which copies share the same content and select the copy to edit. Skills also keep their saved Snapshots and installation locations.
- **Add from a link.** Paste GitHub or skills.sh links, an X post, an awesome list, `bunx skills add …`, or just a name like `figma mcp`. Rigshelf finds the repositories, Skills and MCP servers behind them and imports what you pick.
- **Kits.** Save the Skills and MCP servers you use together. If a Skill has several revisions or comes from multiple sources, select the exact Snapshot to pin to the kit.
- **Assistant.** Chat with Claude Code, Codex, OpenCode, Antigravity, Grok, Kiro or Gemini through their CLIs (your existing logins), or with Anthropic, OpenAI, Gemini, OpenRouter or Ollama through their APIs. It knows your library, proposes edits and new Skills, MCP servers or Plugins, and applies them only when you confirm. **Improve with AI** rewrites any file you are editing.
- **Set up a project.** Pick a folder and a kit, choose the agents you use, review the exact file changes, apply, and roll back if needed.

## Quick start

1. Run `rigshelf` to open the workbench in your browser. Use `rigshelf --no-open` to print the private link without opening a tab. Press Ctrl-C to stop the server.
2. **Scan this machine** from the Inbox. Your projects, global agent folders and their Skills, MCP servers, rules and memories land in the Library. Nothing is moved or activated.
3. **Check for updates** in the Inbox, then **Add from a link** for anything new.
4. **Set up a project** with a kit, review the plan and apply it. Reopen your agent so it picks up new files.

![Inbox with a Skill update opened: what changes, then the copies it replaces](assets/inbox.png)

## Where your data lives

Rigshelf runs locally without an account or database. The workbench uses a local server. Your Library lives in plain JSON and Markdown files, separate from your projects. API keys can use the system keychain or environment variables. Source lookups, remote AI providers, backups and SSH sync contact the services you choose.

## What it manages

| Content | How Rigshelf handles it |
| --- | --- |
| **Skills** | Immutable Snapshots include supporting files. Updates shows the installed versions, their source evidence and the folders eligible for an update. |
| **MCP servers** | One definition with environment placeholders, rendered to each agent's config format. Credentials are never stored. |
| **Plugins** | Tracked as references, including files bundled inside them; installing stays with the agent. |
| **Rules, instructions, memory** | Indexed from projects and global agent folders, editable in place with backups. |
| **Kits and directives** | Starting kits per stack and shared guidance, written into `AGENTS.md` / `CLAUDE.md`. |

## Use it from your agent

`rigshelf init` (or Settings → Agents in the workbench) lets your agents search your Library and prepare kits from a session. Claude Code gets the plugin with the MCP server and Skill. Versions with a PostToolUse hook also report supported file changes to your Inbox. Codex, Kiro and Grok CLI get the MCP server, which carries the same guidance as the plugin's Skill. `rigshelf update` updates Rigshelf, applies the Skill updates you approve and repairs what `init` connected; `rigshelf doctor --fix` connects what is missing. The Claude Code plugin by hand:

```sh
claude plugin marketplace add doguyilmaz/rigshelf && claude plugin install rigshelf@rigshelf
```

## CLI

```sh
rigshelf setup ~/code/app --preset expo --agents claude,codex   # prepare a plan
rigshelf diff <plan-id>                                          # inspect it
rigshelf apply <plan-id>                                         # write it
rigshelf rollback <plan-id>                                      # undo it
rigshelf report ./.claude/skills/new-skill --action added        # tell the workbench about a change
rigshelf --help
```

## Working on a server

```sh
rigshelf machine compare my-server   # what differs between this machine and the server
rigshelf machine sync my-server      # bring Skills, guidance, settings and memory over; add --apply
rigshelf ui my-server                # open the server's workbench here through SSH
```

Uses your `~/.ssh/config`; nothing is exposed to the network. See [remote machines](docs/REMOTE.md).

## More

- [AI assistance](docs/AI-ASSISTANCE.md): the Assistant, providers, keys and per-task models.
- [Backup](docs/BACKUP-SYNC.md): sync the Library to a private GitHub repository or S3-compatible bucket.
- [Agent formats](docs/COMPATIBILITY.md) · [MCP](docs/MCP.md) · [data](docs/DATA.md) · [security model](docs/SECURITY-MODEL.md)
- [Product concepts](docs/PRODUCT.md) · [engineering decisions](docs/DECISIONS.md) · [contributing](CONTRIBUTING.md) · [testing](docs/TESTING.md)

## License

MIT. Bundled fonts keep their OFL licenses; see [third-party notices](THIRD_PARTY_NOTICES.md). Rigshelf is independent of the agent vendors it supports.
