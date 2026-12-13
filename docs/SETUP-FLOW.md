# Project setup flow

Status: proposal for the owner. The fixes listed under "Done" are on `refactor/redesign`; "Proposed" needs a decision before it is built.

## Today

1. **Set up a project** — pick a known project (each row shows how many assets it already has) or type a folder.
2. **Kit screen** — agents, an optional brief (folded when the project already has a kit), the kit (new items first, existing ones folded), "Start from a kit" and the review button with any blocker beside it.
3. **Review** — file list with line-level changes for modified files, then Apply.
4. **Handoff** — what changed and how to undo it.

## Done in this pass

- Project rows show existing asset counts instead of "Not prepared here".
- The review blocker (flagged content) sits next to the disabled button.
- Kit rows show what each Skill does; items already in the project are folded.
- Skills delivered by a project's own Plugin are no longer copied into agent folders (201 → 95 changes on a real project).
- A Skill with invalid frontmatter no longer fails the whole plan.
- "Starting preset" is now "Start from a kit", matching the Kits page.
- Plan review shows the actual line changes, not only before and after.

## Proposed

1. **Two questions, then the diff.** Replace the kit screen with: "Which agents?" (preselected from what the project already uses) and "What should change?" (a kit, single items, or both). Everything else — snapshot pins, replacement policy, directives — moves into the review step where its effect is visible.
2. **One review surface.** The file list is now grouped by Skill with its agents and file count (built). Still proposed: per-item include/exclude in the review itself.
3. **Update and setup are one action.** Built: the kit screen shows this project's updates with their diffs and "Update this project"; it stays hidden when every copy is current.
4. **Health inline.** Built: this project's setup health findings appear on the kit screen. A redundant project copy can be ticked for removal in the next plan when it is a real folder that no other agent folder links to. The planner checks again that it is byte-identical to the global copy, removes its files with their contents kept for rollback, and then removes the emptied folders. Links and broken links stay manual, because a plan cannot restore a link.
5. **Remove the legacy pages from the main path.** Built: Directives and Sources sit in a folded "More" group in the sidebar and stay in search.

Each step keeps the existing safety model: plans write nothing until Apply, every write is recorded for undo, and authored text outside Rigshelf's markers is preserved.
