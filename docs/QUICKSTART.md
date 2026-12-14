# First project walkthrough

Run `rigshelf` (see [installation](DISTRIBUTION.md)). If the browser does not open, use the private link in your terminal. If port 47471 is busy, the next free port is used; `--port` picks a fixed one. The access key survives restarts; `rigshelf --reset-access` rotates it for the next start. Keep the link private.

The workbench opens on **Inbox**. On an empty Library it shows **Start here** with the three first steps: scan this machine, add from a link, set up a project. After that it holds quick actions (Add from a link, Scan this machine, Set up a project, Ask the assistant), available updates grouped by the source they come from, what your agents reported and what changed since your last visit. **Set up a project** in the sidebar holds the setup flow below, including **Try with a safe example**, an explicit simulation that makes no API requests and changes no real project, catalog or approval.

## Import your existing tools

**Library** groups every item by purpose and lists Skills, MCP servers and Plugins first; the categories on the left and the type tabs on top narrow it down, and the project filter also shows that project's updates. Hover a row to install a Skill into a project or ask the Assistant about it. **Search** in the sidebar (⌘K) finds library items, projects and pages by name. Opening an item shows what it is and where it is installed first; tags, source, review findings and approval are under **Details**. **Sources** (in the sidebar) is the collection view described next: it opens **By source**; expand a collection to browse its saved Skills and other items. Search and filters include closed groups and every child page. A filtered header shows matching items against the collection total. **All items** restores a flat list; the browser remembers that choice. Custom Skills keep their own source group. The project picker uses the same hierarchy and shows selected counts; expanding a group never selects or activates its contents.

For new content, use **Add from a link** in Inbox or Library: paste links, posts, install commands or names, one per line, then pick what to import. **Write a Skill or MCP by hand** in that dialog opens the older form, where **Start with AI** is also available. Paste a link, command or rough notes, choose Provider/model and generate. Review the prepared fields, choose **Use draft**, then save. You can also create/improve/format Presets, directives, editable documents and Skill/MCP content with the same panel. **Describe the project to AI** prepares project requirements and library suggestions. [AI assistance](AI-ASSISTANCE.md) explains native CLI login and connected-Agent modes.

1. In **Settings → Where to look**, review project roots and global discovery. Save changed preferences.
2. In **Library**, use **Scan this machine**. Physical AI locations are inspected even when gitignored or untracked. Supported Skills and sanitized MCP definitions enter your private library. This does not activate them in an agent or edit originals.
3. Review partial/unavailable-location diagnostics. In **Projects**, use AI file types to separate instructions, memory, rules, Agents, Commands, Config, Plugins and Hooks. Global files have their own group. Skill snapshots and installation relationships are browsed in Library.

**Find tools on this machine** inside project setup retains your current source/kit view. Read the scan status, then use **Back to kit Library** when ready.

## Set up a project

1. Choose **Set up a project** and select a folder using known projects, Browse or a typed path. The folder must already exist; an empty new-project folder is supported. Rigshelf does not scaffold application code.
2. A known-project choice or **Browse** inspects the folder automatically, without writing project files. For a manually typed path, use **Build my kit**. The suggested kit appears after inspection.
3. Review the selected Skills and MCP servers. **Add from library** opens search with separate type, platform and technology filters; **More suggestions** holds unselected recommendations. If the Library is empty, **Find more tools** opens source/AI/local intake in the same project. Source discovery is an explicit network action; importing keeps supporting files and never runs recipes. The Agent row changes the Harnesses running your sessions. For T3, the model name is separate from its underlying harness. The brief and **Starting preset** are optional; after changes, use **Update kit**. Deliberate removals, manual snapshot pins and Agent choices survive that refresh.
4. Use **Review setup**. Read file changes, content findings and compatibility notes. Planning does not write project files. Resolve conflicts and review requested replacements.
5. Use **Apply** after reviewing that plan. The handoff shows project discovery locations, a copyable starting prompt and history/recovery access. Open or reload the relevant agent session and verify discovery. Vendor trust prompts and reload behavior remain under that harness's control.

You can visit Library, Settings or another page and return to the same setup draft. Edits are bounded in current-tab `sessionStorage`: after reload, choose **Continue kit** or **Discard draft**. Continuing performs fresh inspection and restores no plan, review acknowledgment, replacement choice or permission. Closing the tab can discard this optional recovery. Browser unsaved-change protection remains enabled when applicable. Replacing an edited project requires a discard decision. Changed shared directives or presets require renewed inspection. If selected content has been removed from Library, review pauses with a visible explanation.

Inbox and Library show the kit you are choosing tools for. Use the folder button on a Library row to add a Skill or MCP in one click, or open a Snapshot and use **Add to project kit** to return with that exact revision; unsaved editor changes still require a discard decision. Already selected versions are marked. Plugins and references retain their own inspection flow and are not presented as portable Skill activation. **Return to project kit** preserves your brief and choices.

An explicitly chosen Preset supplies its default Agents on a fresh kit. Deliberate Agent choices, recovered drafts and previously reviewed project choices take precedence. If they differ, **Use Preset Agents** lets you switch explicitly. **Defaults → Presets** supports creating, editing and duplicating starting points; duplicate includes your current edited selectors, stack tags and pins. Same-name new definitions preserve older records. Explicit pins have search and **Show more**, including selections hidden by the current filter.

If another window changes or removes an open Preset/Directive, saving or removing from the older web editor stops. Your current fields remain open and **Copy draft** preserves them before you reopen the saved definition. Preset **Duplicate** can also save your draft as a separate starting point. This does not automatically merge two authors' instructions.

If clipboard access is unavailable, a read-only copy dialog provides **Select text** and manual keyboard copying. It retains the exact requested draft and returns to the original editor without saving anything.

## Revisit a project

Open **Projects** and inspect a folder. It opens on **Overview**: the project's kit status, dependency checks, classification and automation controls. **Files** opens a searchable AI file list beside a dedicated reader. The list and selected content scroll independently; expanding a group or loading more files does not move the reader below the list. File content is loaded only after selection. On narrow screens, **Back to files** and **Return to reading** preserve both positions and the current search. **Set up this project** returns to its kit; project name/stack editing remains optional under its own disclosure. **Check for tools** compares the current dependencies with Library and records suggestions only. It does not start automation, write files or add approvals. **Activity** collects those pending suggestions with a route back to the project kit. Its local search finds project/Agent/event history, and **Show older plans** exposes plans beyond the first page.

## Continue and recover

Skill details use the same list/reader layout under **Files**, with supporting-file search and bounded pages. Custom edits still create immutable revisions. Unsaved document or supporting-file edits require a discard decision before switching files or closing. Failed reads offer an inline retry instead of leaving the previous file under a new selection.

**Activity** retains setup plans and rollback actions. Later edits are protected by preconditions; rollback cannot force-overwrite them. Dependency automation is optional and requires current project approval and exact snapshot approval.

**Settings → Inventory history** lists private checkpoints made before scans. Downloads retain the prior project/file index and installation relationships. They do not contain original memory bodies, complete source-file backups, credentials or setup permissions. Immutable imported Skill snapshots and reviewed setup preimages stay separately in the private catalog. Scanning never deletes source files or global installations.

**Settings → Review backup** previews changes against a previous export and downloads a portable library archive with an exclusion report. For a complete workbench backup, copy the `library` folder while no workbench is running. Inventory receipts and library archives serve different purposes; neither implicitly restores project files or automation authority.
