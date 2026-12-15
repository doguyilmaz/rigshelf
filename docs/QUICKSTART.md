# Get started

Run `rigshelf` after [installation](DISTRIBUTION.md) to open the workbench in your browser. To try it without installing, run this command with [Bun](https://bun.sh) 1.4.4 or newer.

```sh
bunx @doguyilmaz/rigshelf
```

If the browser does not open, use the private link in your terminal. Leave the process running while you work. You can use the Library without an account or a model.

## Find what you already use

1. Open **Settings → Discovery and data** to check which project folders and global agent folders to include.
2. In **Inbox**, select **Scan this machine**. The scan includes supported files that Git ignores. It leaves the originals in place.
3. Open **Library**. Pick a category such as **Mobile** or **Design & UI**, then open a Skill to see which projects use it.

Starting empty? Use **Add from a link** in Inbox. Enter a repository, a skills.sh page or a name, select **Look up**, then choose [what to import](LIBRARY.md).

## Set up a project

Select **Set up a project**. Pick a known project or browse to an existing folder. If you type a path, select **Build my kit**. An empty folder works too. To explore without touching a project, choose **Try with a safe example**.

1. **Which agents?** Choose the agents you run in this folder. In T3 Code, choose the agent behind the session, such as Codex.
2. **What should change?** Start from a kit, remove anything you don't need and use **Add from library** for individual Skills or MCP servers. Read any **Setup health** findings alongside the selection.

When several Skills from one publisher match the same technologies, setup suggests one. Custom and local Skills, existing selections and pins stay available. Use **Add from library** to choose a different one.

Select **Review setup**. Expand **Inspect file changes** to compare the proposed files by group. Check compatibility notes and resolve any conflicts. Apply the changes when ready, then reopen your agent so it can find the new files.

## Return to a setup

**Projects** lists the folders you've scanned. Open a project to check its files or change its kit. If you reload during setup, **Continue kit** restores the draft in that tab. Review the fresh plan before applying it.

To undo setup, find the plan in **Activity** and choose **Roll back**. If a file has changed since setup, Rigshelf stops to protect your edits.

For new versions of installed Skills, use [Inbox updates](MAINTENANCE.md).
