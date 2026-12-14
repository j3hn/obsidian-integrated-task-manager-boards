# Changelog

## 0.26.0 (Fork based on upstream 0.25.1 / `8cdea38`)

### Added
- **Folder scoping:**
  - New `Folder` condition across View options, More conditions…, smart lists, the Task details sidebar, and `task-query` blocks (`folder: Notes/Daily`, `folder: Notes/Daily, Projects`, `folder: is not Archive`, `folder: this folder`).
  - Prefix path matching with subfolder inclusion, path normalisation (`./`, leading/trailing `/`, repeated `//`), vault folder tree autocomplete, and query-time execution that respects global `Ignored folders and notes` and `Ignored tags`.
  - Quiet hint when project progress is displayed under an active folder filter; one-time warning when capturing into an Inbox note outside the active folder scope.
- **User-defined Boards:**
  - New `boards` mode, **Boards** section in the task sidebar, Quick Switcher entries, and **Settings → Boards** management UI.
  - Tag-backed column assignment (`#col/<slug>` by default, respecting `#tag` and `#[[tag]]` formats) with single-tag exclusivity enforced on write as one atomic, undoable edit per note — never moving, reordering, or reindenting task lines.
  - Column registry supporting custom order, colours (reusing the project colour palette and hex parsing), soft WIP limits, `visibleColumns`, `hideEmpty`, optional `terminal` styling/opt-in completion, and an `Unassigned` bucket.
  - Horizontal column drag (desktop & mobile long-press) with no vertical card reordering and no automatic sort override to `source`.
  - Reserved column tags isolated from tag summaries, sidebar tag lists, tag counts, tag navigation, and `Ignored tags` matching, plus an optional setting to hide column tags in rendered task rows.
  - `column` property support in View options, smart lists, sorting, grouping, and `task-query` (`board: <name>`, `group: column`, `column: doing, review`).
  - **Repair board tags** command to detect and clean up tasks carrying duplicate column tags for an exclusive board.

### Fixed
- **Non-destructive tag drops:** Dragging a card onto a tag-grouped board column no longer replaces the task's entire tag set; unrelated tags are preserved.

### Changed
- Forked manifest identity to `integrated-task-manager-boards` (**Integrated Task Manager (Boards)**) to keep installation isolated from upstream `integrated-task-manager`.
