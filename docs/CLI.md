# Command line

The CLI shares the workbench's local Library. After [installation](DISTRIBUTION.md), run `rigshelf --help` to see all commands.

## Start the workbench

Run `rigshelf` to open the Library in your browser. Use `rigshelf --no-open` to print the private link without opening a tab. Press Ctrl-C to stop the server.

`rigshelf -v` and `rigshelf --version` print the installed version and exit.

## Connect agents

```sh
rigshelf init --agents claude,codex
```

Omit `--agents` to review all detected agents. Rigshelf asks before connecting each one. For manual configuration, see [MCP integration](MCP.md).

Run `rigshelf doctor` to check your installation, Library and agent connections. Use `rigshelf doctor --fix` to connect missing agents.

## Find installed tools

From a project in your configured scan roots, refresh that folder and search the Library.

```sh
rigshelf project-scan .
rigshelf catalog react
```

Use `rigshelf projects` to look up project IDs and `rigshelf project-files <project-id>` to list indexed files.

## Set up a project

From an Expo project, prepare a kit for Claude Code and Codex.

```sh
rigshelf setup . --preset expo --agents claude,codex
```

Use the returned plan ID to review changes. Replace the placeholder below with that ID.

```sh
rigshelf diff <plan-id>
```

When the plan looks right, run `rigshelf apply <plan-id>` and reopen your agent. To undo that setup, use `rigshelf rollback <plan-id>`. If a write was interrupted, check the plan and use `rigshelf recover <plan-id>`.

## Check for updates

Run `rigshelf update` to check for a new Rigshelf release, review pending Skill updates and repair connections made by `init`. See [installation](DISTRIBUTION.md#update) for package manager instructions.

To check Skill sources and list available updates separately, run the following commands.

```sh
rigshelf update-check
rigshelf updates
```

Use `rigshelf update-diff <installed-path>` to compare a Skill folder with the saved upstream version. To review several copies together, open [Inbox](MAINTENANCE.md).

For other machines, see [SSH sync](REMOTE.md). To work inside an agent session, see [MCP integration](MCP.md).
