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
2. **One review surface.** Group the file list by item ("better-ui → 3 files for Claude, 3 for Codex") instead of a flat path list, with per-item include/exclude in the review itself.
3. **Update and setup are one action.** If an item in the project has an upstream update or local drift, the kit screen shows it inline (with the same diff) instead of sending you to the Inbox.
4. **Health inline.** Setup health findings for this project (redundant copies, broken links) appear as optional fixes in the same review.
5. **Remove the legacy pages from the main path.** Directives and Sources stay reachable from Settings; the sidebar keeps Inbox, Library, Kits, Projects, Assistant.

Each step keeps the existing safety model: plans write nothing until Apply, every write is recorded for undo, and authored text outside Rigshelf's markers is preserved.
