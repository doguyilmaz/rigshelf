# Installation

One install gives you the local workbench, [command line](CLI.md) and [MCP server](MCP.md).

## Install

```sh
brew install doguyilmaz/tap/rigshelf
rigshelf
```

The [npm package](https://www.npmjs.com/package/@doguyilmaz/rigshelf) needs [Bun](https://bun.sh) 1.4.4 or newer on your `PATH`. Try it once with `bunx @doguyilmaz/rigshelf`, or install the command with npm.

```sh
npm install -g @doguyilmaz/rigshelf
rigshelf
```

Prebuilt executables for macOS, Linux and Windows are attached to each [GitHub release](https://github.com/doguyilmaz/rigshelf/releases) with `checksums.txt`. The macOS binaries are signed and notarized.

## Open the workbench

`rigshelf` starts the workbench and opens your default browser in a local interactive terminal. The private link remains available in the terminal. SSH sessions, CI, redirected output and headless Linux sessions skip browser launch. Use `rigshelf --no-open` or `rigshelf ui` to start only the server. For a remote machine, use [`rigshelf ui <ssh-alias>`](REMOTE.md).

The server listens only on loopback. It starts at port 47471 and tries the next available port if needed. Use `rigshelf --port 47471` for a fixed port. Ctrl-C waits for active operations before shutting down. To rotate the access key, stop all running instances and run `rigshelf --reset-access`.

Use `rigshelf -v` or `--version` to print the version and `rigshelf -h` or `--help` to list commands. These options exit without opening the Library. Use [`rigshelf mcp`](MCP.md) for an agent connection.

Data goes to `~/.local/share/rigshelf`; `RIGSHELF_DATA_DIR` selects another folder. Replacing the application does not move your data. Before changing machines, keep a [Library backup](BACKUP-SYNC.md) or use [machine sync](REMOTE.md).

## Connect your agents

```sh
rigshelf init
```

`init` connects each agent it finds through that agent's own CLI and asks before each one (`--yes` skips the questions, `--agents claude,codex` picks agents). Claude Code gets the plugin, which brings the MCP server and the integration Skill. Change reports require a plugin release with the PostToolUse hook. Codex, Kiro and Grok CLI get the MCP server. For OpenCode or Antigravity, run `rigshelf connection --agents opencode` or `rigshelf connection --agents antigravity` to print the settings to add.

To install a plugin manually instead, choose one of the commands below. Keep only one Rigshelf connection per agent.

### Claude Code

```sh
claude plugin marketplace add doguyilmaz/rigshelf && claude plugin install rigshelf@rigshelf
```

### Codex

```sh
codex plugin marketplace add doguyilmaz/rigshelf && codex plugin add rigshelf@rigshelf
```

## Update

`rigshelf update` checks for a new release, offers to apply pending Skill updates and repairs the agent connections made by `init`. It can restore a removed connection and refresh the Claude Code plugin. If Claude Code still lists the plugin but required files are missing, Rigshelf checks the marketplace and the remaining files before asking Claude Code to rebuild the cache. It keeps the previous folder under `plugins/.rigshelf-repair-*` in the Claude Code configuration directory and prints its location. Review local differences manually.

A standalone executable replaces itself after checking the download against the release's `checksums.txt` and running it once. For a global npm installation, run `npm install -g @doguyilmaz/rigshelf@latest`. For a single run, use `bunx @doguyilmaz/rigshelf@latest`. For Homebrew, run `brew upgrade --cask doguyilmaz/tap/rigshelf`.

`rigshelf doctor` checks the version, the Library folder and each agent's connection. Use `rigshelf doctor --fix` to connect missing agents. The diagnostic report uses JSON when piped or with `--json`. The `assets` count matches the default Library view, grouping copies and revisions and including discovered files. The `entries` count tracks individual active catalog entries.

Rigshelf asks GitHub for the latest version number at most once a day and shows a reminder when you start it in a terminal. Nothing else is sent. `RIGSHELF_NO_UPDATE_CHECK=1` turns the check off.

## Build your own archive

From a source checkout ([contributing](../CONTRIBUTING.md)):

```sh
bun run package          # portable archive; needs Bun to run
bun run package:native   # also a standalone executable for this machine
```

Archives go to the ignored `.local/releases` folder, each with a `.sha256` file; existing archives are kept unless you add `--replace`. Pick another target with `bun scripts/package.ts --native --target bun-linux-x64`. For a release checkout, install with `bun install --frozen-lockfile --backend=copyfile` first, because the packager refuses linked dependency files.

An archive contains the public documents, the integration Skill, the production interface and launchers. `manifest.json` records each file's size, mode and SHA-256. Source, dependencies, catalogs and credentials are never included.

```sh
shasum -a 256 -c rigshelf-<version>-portable.tar.gz.sha256   # sha256sum -c on Linux
mkdir rigshelf && tar -xzf rigshelf-<version>-portable.tar.gz -C rigshelf
./rigshelf/bin/rigshelf
```

Keep the extracted folder together and add its `bin` folder (portable) or the executable's folder (standalone) to your `PATH`. Standalone executables don't load `.env`, `bunfig.toml`, `tsconfig.json` or `package.json` from the working directory; pass credential references through the process environment.

## Container

The Dockerfile runs the CLI and stdio MCP as an unprivileged user. Mount only the data folder and the project roots it should see; never your whole home, credential stores or the Docker socket. Stdio MCP needs `-i`, not a TTY, and writable MCP still needs `--write` with explicit `--root` folders. Use a host install for the browser workbench: publishing a container port does not expose the loopback-only workbench.

## Releasing

Pushing a `vMAJOR.MINOR.PATCH` tag that matches `package.json` runs `.github/workflows/release.yml`: it verifies the tree, compiles `rigshelf` for darwin-arm64, darwin-x64, linux-arm64, linux-x64 and windows-x64 with the interface embedded, and opens a draft release with checksums and provenance attestations. The [tapster](https://tapster.doguyilmaz.com) hub signs and notarizes the macOS binaries, publishes the release and updates the Homebrew, Scoop, apt and dnf entries. Publishing the release runs `.github/workflows/npm.yml`, which publishes `@doguyilmaz/rigshelf` with npm trusted publishing. Bump `plugin/plugin.json` together with `package.json`.
