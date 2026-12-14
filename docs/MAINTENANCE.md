# Updates and undo

Open **Inbox → Updates** and choose **Check now**. Rigshelf checks known sources and groups available Skill updates by source. If a source is unavailable or a Skill has moved, expand **Some items could not be checked** for details.

## Update a Skill everywhere

1. Open a Skill or select **Review update**. **What changes** shows affected files and the changes to `SKILL.md`.
2. Under **Copies on this machine**, check which agents and projects use each version. Expand a folder count to see the paths.
3. Choose **Update** for one copy or **Update N copies** for several. You can also update eligible Skills together from their source group.

For example, if two projects use the original Skill and a third has local edits, the batch updates the first two. The third keeps your changes. Choose **Compare** on that copy to see the diff and decide whether to replace it.

## Undo an update

Choose **Undo** in the update result. Rigshelf checks the files before restoring the previous version. If you edited a file after the update, it keeps the edit. Scan again if the files on disk have changed since your last scan.

## Choose when to check

In **Settings → Updates**, choose a schedule or **Only when I ask**. Scheduled checks run while Rigshelf is open.

The default is **Show it in Inbox**. To update unchanged copies automatically, turn on silent updates for an item under **Update settings**, or select **Update silently** in Settings for all eligible items. Local edits still require review.

## What counts as a version

Rigshelf compares the installed Skill, supporting files and executable flags with saved upstream Snapshots. A new commit can leave the Skill unchanged. A matching name alone cannot identify an upstream version.

For an MCP configuration change, review [project setup](QUICKSTART.md#set-up-a-project). Update native Plugins in the agent that installed them. A cached Plugin, a package tag or a server URL alone can't tell you which code is running.
