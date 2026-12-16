# Fork Notes — Integrated Task Manager (Boards)

- **Upstream repository:** https://github.com/kuberrr0/obsidian-integrated-tasks (MIT)
- **Base upstream release:** `0.25.1`
- **Base commit SHA:** `8cdea3853139d21e420fa4af9f23a9dd910e1de6`
- **Fork plugin ID:** `integrated-task-manager-boards`

---

## ⚠️ Warning: enable only one plugin at a time

Never enable both upstream `integrated-task-manager` and `integrated-task-manager-boards` in the same vault simultaneously. Both plugins:

- scan every Markdown note in the vault into an index,
- register the same Obsidian view types (`task-manager-navigation`, `task-manager-main`, `task-manager-sidebar`) and `task-query` code block processor, and
- write completion dates and recurring updates when tasks are checked off.

Disable upstream **Integrated Task Manager** before enabling **Integrated Task Manager (Boards)** (and vice versa).

---

## Migration notes (`data.json`)

All new settings (`boards`, `hideBoardColumnTags`) are optional with safe defaults (`[]` and `false`). The IndexedDB cache schema and parsed `Task` shape are unchanged, so no vault re-migration is required.

### Moving from upstream (0.19.1 / 0.25.1) to this fork

1. Disable **Integrated Task Manager** in Obsidian (**Settings → Community plugins**).
2. Copy `.obsidian/plugins/integrated-task-manager/data.json` to `.obsidian/plugins/integrated-task-manager-boards/data.json`.
3. Enable **Integrated Task Manager (Boards)**. Existing settings, smart lists, view options, favourites, and ignore rules are preserved.

### Moving back / downgrading

1. Disable **Integrated Task Manager (Boards)**.
2. Copy `.obsidian/plugins/integrated-task-manager-boards/data.json` to `.obsidian/plugins/integrated-task-manager/data.json`.
3. Enable upstream **Integrated Task Manager**. Upstream's `loadSettings()` ignores unknown top-level keys (`boards`, `hideBoardColumnTags`) and `forgetUnknownProperties()` drops `folder`/`column` filters without crashing. Column tags (`#col/<slug>`) remain readable plain Markdown on your checklist lines.

---

## What changed and where

### New modules

- `src/folder-scope.ts` — Path normalisation (`./`, leading/trailing `/`, repeated `//`, `\`), prefix matching without sibling false positives, `this folder` token resolution, and vault folder tree discovery.
- `src/boards.ts` — Board registry helpers, reserved tag namespace (`#col/<slug>`), tag collision validation against existing user tags, exclusivity write logic, deterministic multi-tag resolution, multi-tag conflict detection/repair, and `data.json` sanitisation.
- `src/board-editor.ts` — `BoardEditorModal` (create/edit boards, columns, order, colours, WIP limits, visibility, optional folder scope) and `BoardManagerModal`.

### Localised call-site changes

- `src/types.ts` — Added `BoardColumn`, `BoardDefinition`, `TaskViewMode` (`"boards"`), `TaskProperty` (`"folder"`, `"column"`), `SmartListScope` (`{ mode: "board"; boardId }`), `TaskViewState.boardId`, `TaskQuery.sourcePath` / `boardId`, `SIDEBAR_SECTIONS` (`"boards"`), and optional settings `boards` and `hideBoardColumnTags`.
- `src/task-properties.ts` — Extended property table with `folder` (kind `"folder"`, operators restricted to `is` / `isNot`) and `column` (kind `"choice"`, matched by slug, displayed by name); excluded registered board column tags from `tags` property values and filters.
- `src/query.ts` — Passed `{ sourcePath, boardId }` filter context, added `"boards"` mode support, column registry sort order, and ordered `"column"` grouping (`Unassigned` last).
- `src/filter-editor.ts` & `src/view-options.ts` — Added searchable folder tree autocomplete (no blind free text), `This folder` option when a source note exists, `Column` choice filter/sort/group, and `Update board` footer action.
- `src/list-drag.ts` — Fixed destructive `tags`-group drop (adds/removes tags without wiping unrelated tags); added `column` drop handling via `assignBoardColumnTags` and optional `completeOnTerminal`.
- `src/list-drag-view.ts` — Disabled vertical card reordering inside board columns (`property === "column"`), highlighting target columns horizontally and treating same-column drops as no-ops (desktop & mobile long-press).
- `src/kanban.ts` — Added `boardKanbanColumns` (ordered columns, `visibleColumns`, `hideEmpty`, colours, soft WIP limits, `terminal` flag, `Unassigned` bucket).
- `src/task-tags.ts`, `src/ignore.ts`, `src/task-index.ts` — Isolated registered board column tags from tag summaries, sidebar tag lists, tag counts, tag navigation/views, and `ignoredTags` checks.
- `src/task-store.ts` — Descriptive undo labels for board column moves (`Moved N tasks to <Column>`).
- `src/task-property-editors.ts` — Added `column()` picker popover; hid registered column tags in tag editor when `hideBoardColumnTags` is enabled while preserving them on write.
- `src/task-view.ts` — Wired `boards` mode, board overview & actions menu, board Kanban headers (colour dots, counts, WIP styling), folder progress hint, Inbox-outside-folder-scope capture warning, no-reorder/no-sort-override on column drops, and `hideBoardColumnTags` stripping.
- `src/navigation-view.ts`, `src/task-sidebar.ts`, `src/quick-switcher.ts` — Added `Boards` sidebar section, favourites/reordering support, quick switcher entries, folder autocomplete & `this folder` in Task Details sidebar, and board idle views.
- `src/task-query.ts`, `src/task-query-block.ts` — Added `folder:`, `board:`, `group: column`, `column:` DSL support with per-line error reporting and board rendering in embedded blocks.
- `src/settings.ts`, `src/main.ts` — Added Boards settings group, `open-boards` / `new-board` / `repair-board-tags` commands, board CRUD with collision validation, and `setRegisteredBoards` sync on load/change.
- `manifest.json`, `package.json`, `versions.json`, `styles.css`, `README.md`, `CHANGELOG.md` — Fork identity, styling, and documentation.

Projects (`project-editor.ts`, `project-creator.ts`, `project-hierarchy.ts`, `project-menu.ts`, `project-properties.ts`, `project-header-details.ts`, `project-progress.ts`, `gantt.ts`, `gantt-view.ts`) and IndexedDB caching (`index-cache.ts`) were left untouched.

---

## Tag namespace decision & limits

Card-to-column assignment is stored on the task's own Markdown checklist line as `#<tagPrefix>/<slug>` (default `#col/<slug>`, or `#[[col/<slug>]]` when **Tag format** is set to wikilink).

### Why this design holds

- Task IDs in this plugin are `${notePath}:${lineNumber}`; editing a note above a task renumbers IDs immediately, making sidecar databases keyed on ID fragile.
- Writing column state as a tag keeps notes plain Markdown, Dropbox-sync safe across desktop and mobile, and fully undoable via `TaskStore` (`Cmd/Ctrl+Z`).
- `src/task-tags.ts` already allows `/` inside hash tags (`HASH_NAME`) and wikilink tags, so `#col/doing` and `#[[col/doing]]` round-trip through the existing parser and serializer with zero changes to `src/parser.ts` or `src/index-cache.ts`.

### Limits to keep in mind

- **No manual intra-column rank in v1:** cards within a column follow the view's sort order (e.g. action date, priority, or source line order).
- **Hand-edited notes can introduce duplicate column tags:** handled deterministically (first column by registry order wins on render) and cleaned up via **Repair board tags**.
- **Prefix collisions:** creating/editing a board rejects any `<prefix>/<slug>` that shadows an existing user tag in the vault.
- **No changes to locked decisions (Section 2):** every locked decision held cleanly during implementation; no sidecar DB or parser grammar changes were needed.

---

## Upstream issues & patches (Appendix A mirror)

1. **A1 — Folder/include scoping in task views (issue #46):** Query-time `folder` property with prefix matching, subfolders, multiple folders (OR), negation (`is not`), vault folder autocomplete, `this folder`, smart list persistence, and `task-query` `folder:` support.
2. **A2 — Destructive tag drop on tag-grouped boards:** In upstream `src/list-drag.ts`, `case "tags": draft.tags = parseTags(String(value ?? ""));` replaced a task's entire tag list on drop, deleting unrelated tags (e.g. dragging `#writing #design` to `#writing` dropped `#design`). Fixed to add/remove only the relevant tag(s), covered by regression tests.
3. **A3 — User-defined tag-backed boards:** Registry of named, ordered, coloured columns in settings backed by `#col/<slug>` tags, reusing the existing Kanban/List/Calendar renderers.

---

## 0.26.1 follow-up: completed-date filters

- `src/query.ts` — `taskMatchesQuery`: a `completed` property filter now opts the query into completed tasks (like a `status` filter already did), so boards and other views don't hide them before matching.
- `src/task-view.ts` — `showsCompleted` includes views with a `completed` filter; view options and completed-section visibility follow.
- `src/task-query.ts` — `parseTaskQuery`: any `completed` filter sets `showCompleted`, including compound conditions whose first clause is `missing`.
- `src/filter-editor.ts` — date condition inputs are text fields accepting `today±N` as well as ISO dates, with a hint.
- `src/view-options.ts` — removed the relative-date snapshot when opening More conditions…; added **Past 30 days** completed preset.
- Tests: `tests/task-properties.test.ts`, `tests/filter-editor.test.ts`, `tests/view-options.test.ts`.
- Release: `.github/workflows/release.yml` publishes `main.js`, `manifest.json`, `styles.css` and `versions.json` on tags; repo is installable via BRAT as `j3hn/obsidian-integrated-task-manager-boards`.

## Review checklist (files & functions touched)

### New files
- `src/folder-scope.ts`: `normalizeFolderPath`, `folderOfPath`, `folderDisplayLabel`, `isThisFolderToken`, `resolveFolderValue`, `matchesFolderPrefix`, `hasFolderFilter`, `vaultFolderPaths`, `resolveVaultFolder`
- `src/boards.ts`: `setRegisteredBoards`, `registeredBoards`, `normalizeBoardPrefix`, `normalizeColumnSlug`, `boardColumnTag`, `isBoardColumnTag`, `isTagInBoardNamespace`, `stripBoardColumnTags`, `orderedBoardColumns`, `visibleBoardColumns`, `taskBoardColumns`, `taskBoardColumn`, `columnChoices`, `columnNameForSlug`, `resolveColumnSlug`, `taskColumnSlug`, `assignBoardColumnTags`, `validateBoardDefinition`, `findMultiColumnTagConflicts`, `repairedTagsForTask`, `sanitizeBoards`, `boardColumnColor`
- `src/board-editor.ts`: `BoardEditorModal` (`onOpen`, `submit`), `BoardManagerModal` (`onOpen`, `render`)

### Modified source files
- `src/types.ts`: `TaskViewMode`, `TaskViewState`, `TaskProperty`, `TaskQuery`, `SmartListScope`, `BoardColumn`, `BoardDefinition`, `TaskManagerSettings`, `SIDEBAR_SECTIONS`, `DEFAULT_SETTINGS`
- `src/task-properties.ts`: `TASK_PROPERTIES`, `propertyValue`, `propertyLabel`, `filterOperators`, `matchesFilter`, `matchesCondition`
- `src/query.ts`: `taskMatchesQuery`, `sortValue`, `sortTasks`, `groupTasks`
- `src/filter-editor.ts`: `renderPropertyFilter`
- `src/view-options.ts`: `SORTS`, `GROUPS`, `SECTIONS`, `CHOICE_PROPERTIES`, `choiceLabel`, `filterSummary`, `ViewOptionsPanel` (`constructor`, `sync`, `filterRow`, `showEditor`)
- `src/list-drag.ts`: `ListDropGroup`, `draftForGroup`
- `src/list-drag-view.ts`: `ListDragController` (`clear`, `markColumn`, `placeGap`, `group`, `row`)
- `src/kanban.ts`: `KanbanColumn`, `boardKanbanColumns`, `kanbanColumns`
- `src/task-tags.ts`: `taskTagSummaries`
- `src/ignore.ts`: `isIgnoredTag`
- `src/task-index.ts`: `taskHasTagPath`, `tagForPath`, `tagFile`
- `src/task-store.ts`: `dropLabel`
- `src/task-property-editors.ts`: `TaskPropertyEditors` (`tags`, `column`)
- `src/task-view.ts`: `TaskMainView` (`hasCalendar`, `activeBoard`, `sourceNotePath`, `hasActiveFolderFilter`, `getDisplayText`, `getIcon`, `layoutKey`, `restoreLayout`, `setState`, `renderView`, `defaults`, `baseQuery`, `renderTaskResultsNow`, `renderTaskLayouts`, `kanbanColumns`, `renderKanban`, `renderHeader`, `newTask`, `warnIfInboxOutsideFolderScope`, `openBoardMenu`, `boardAsShown`, `updateBoardOptions`, `confirmDeleteBoard`, `renderHeaderMetadata`, `defaultGroupLabel`, `renderFilters`, `convertToSmartList`, `renderBoards`, `dropProject`, `dropListTask`, `openTaskMenu`, `moveWithKeyboard`, `rowTags`)
- `src/navigation-view.ts`: `BOARD_GLYPH`, `NAV_SECTIONS`, `NAV_MODES`, `TaskNavigationView` (`setActive`, `isActiveKey`, `followActiveView`, `followFile`, `render`, `listActive`, `listRow`, `boardRow`, `favoriteRow`, `resolveDrop`)
- `src/task-sidebar.ts`: `TaskSidebarView` (`idleView`, `buildIdleHead`, `chooseIdleView`, `renderIdleList`, `renderRow`)
- `src/quick-switcher.ts`: `SwitcherItem`, `VIEWS`, `switcherItems`, `ICONS`, `kindLabel`, `TaskQuickSwitcher.onChooseItem`
- `src/task-query.ts`: `ParsedTaskQuery`, `TaskQueryContext`, `ALIASES`, `QUERY_KEYS`, `condition`, `parseTaskQuery`
- `src/task-query-block.ts`: `TaskQueryBlock` (`renderNow`, `renderList`, `renderBoard`, `renderRow`)
- `src/settings.ts`: `SETTING_GROUPS`, `TaskManagerSettingTab.getSettingRows`
- `src/main.ts`: `TaskManagerPlugin` (`onload`, `loadSettings`, `openBoardEditor`, `openBoardManager`, `saveBoard`, `deleteBoard`, `repairBoardTags`)
