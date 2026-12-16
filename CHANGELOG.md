# Changelog

## 0.26.1

### Added
- **Completed-date filters now show completed tasks:** a view (including a board) with a Completed date filter no longer hides completed tasks before applying it. Filters such as `Completed date: does not have a value OR after today-30` keep open tasks and tasks completed in the last 30 days while hiding older completions.
- **Past 30 days preset** for the Completed filter.
- **Relative date tokens in More conditions…** for date filters: type `today`, `today-30`, `today+7` and so on in date condition values. The stored token is kept when the editor is reopened, so rolling windows keep rolling.
- **BRAT release workflow:** tagged releases publish `main.js`, `manifest.json` and `styles.css` for BRAT/BRAT-compatible updates.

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
