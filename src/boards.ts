import { projectColorName, projectColorValue } from "./project-properties";
import { cloneTaskFilters, forgetUnknownProperties } from "./task-filters";
import type { BoardColumn, BoardDefinition, Task, TaskFilter, TaskGrouping, TaskSort } from "./types";

export const DEFAULT_BOARD_TAG_PREFIX = "col";

/** Module-level snapshot of registered boards so tag summaries, ignore checks and property lookups stay synchronous and localised. */
let registered: readonly BoardDefinition[] = [];

export function setRegisteredBoards(boards: readonly BoardDefinition[]): void {
  registered = boards;
}

export function registeredBoards(): readonly BoardDefinition[] {
  return registered;
}

/** Normalise a board's reserved tag prefix (no leading `#`, no spaces, lowercase). */
export function normalizeBoardPrefix(prefix?: string): string {
  const cleaned = (prefix ?? "").trim()
    .replace(/^#\[\[|\]\]$/g, "")
    .replace(/^#+/, "")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_/-]/gu, "")
    .toLowerCase();
  return cleaned || DEFAULT_BOARD_TAG_PREFIX;
}

/** Normalise a column slug: lowercase, no spaces, valid hash-tag segment. */
export function normalizeColumnSlug(slug: string): string {
  return slug.trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]/gu, "")
    .replace(/^-+|-+$/g, "");
}

/** The canonical tag name (without leading `#`) for a column on a board, e.g. `"col/doing"`. */
export function boardColumnTag(prefix: string, slug: string): string {
  return `${normalizeBoardPrefix(prefix)}/${normalizeColumnSlug(slug)}`;
}

function stripTagWrapper(tag: string): string {
  return tag.trim().replace(/^#\[\[|\]\]$/g, "").replace(/^#+/, "").trim();
}

/** Whether `tag` lives in any registered board's reserved namespace (`<prefix>/<slug>`). */
export function isBoardColumnTag(tag: string, boards: readonly BoardDefinition[] = registered): boolean {
  if (!boards.length) return false;
  const bare = stripTagWrapper(tag).toLowerCase();
  if (!bare) return false;
  return boards.some(board => {
    const prefix = normalizeBoardPrefix(board.tagPrefix);
    return bare.startsWith(`${prefix}/`) && bare.length > prefix.length + 1;
  });
}

/** Whether `tag` belongs to `board`'s reserved namespace (`<board.tagPrefix>/...`). */
export function isTagInBoardNamespace(tag: string, board: Pick<BoardDefinition, "tagPrefix">): boolean {
  const bare = stripTagWrapper(tag).toLowerCase();
  const prefix = normalizeBoardPrefix(board.tagPrefix);
  return bare.startsWith(`${prefix}/`) && bare.length > prefix.length + 1;
}

/** Return `tags` with all registered board column tags removed. */
export function stripBoardColumnTags(tags: readonly string[] | undefined, boards: readonly BoardDefinition[] = registered): string[] {
  if (!tags?.length) return [];
  if (!boards.length) return [...tags];
  return tags.filter(tag => !isBoardColumnTag(tag, boards));
}

/** Ordered columns of a board (`column.order` ascending). */
export function orderedBoardColumns(board: BoardDefinition): BoardColumn[] {
  return [...board.columns].sort((a, b) => a.order - b.order);
}

/** Visible columns of a board, respecting `visibleColumns` subset and order when set. */
export function visibleBoardColumns(board: BoardDefinition): BoardColumn[] {
  const ordered = orderedBoardColumns(board);
  if (!board.visibleColumns?.length) return ordered;
  const bySlug = new Map(ordered.map(col => [normalizeColumnSlug(col.slug), col]));
  const result: BoardColumn[] = [];
  const seen = new Set<string>();
  for (const raw of board.visibleColumns) {
    const slug = normalizeColumnSlug(raw);
    const col = bySlug.get(slug);
    if (col && !seen.has(slug)) {
      seen.add(slug);
      result.push(col);
    }
  }
  return result.length ? result : ordered;
}

/** All registered columns on `board` matched by `task`'s tags, in registry order. */
export function taskBoardColumns(task: Pick<Task, "tags">, board: BoardDefinition): BoardColumn[] {
  const tags = new Set((task.tags ?? []).map(tag => stripTagWrapper(tag).toLowerCase()));
  if (!tags.size) return [];
  return orderedBoardColumns(board).filter(col => tags.has(boardColumnTag(board.tagPrefix, col.slug).toLowerCase()));
}

/**
 * The single column `task` renders under on `board`.
 * If a task carries multiple column tags, the first by registry order wins deterministically.
 */
export function taskBoardColumn(task: Pick<Task, "tags">, board: BoardDefinition): BoardColumn | undefined {
  return taskBoardColumns(task, board)[0];
}

export interface ColumnChoice {
  slug: string;
  name: string;
  tag: string;
  boardId: string;
  boardName: string;
  color?: string;
  order: number;
}

/** All column choices across `boards` (or a single board when `boardId` is given), deduplicated by slug. */
export function columnChoices(boards: readonly BoardDefinition[] = registered, boardId?: string): ColumnChoice[] {
  const scope = boardId ? boards.filter(board => board.id === boardId) : boards;
  const choices: ColumnChoice[] = [];
  const seen = new Set<string>();
  let index = 0;
  for (const board of scope) {
    for (const col of orderedBoardColumns(board)) {
      const slug = normalizeColumnSlug(col.slug);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      choices.push({
        slug,
        name: col.name,
        tag: boardColumnTag(board.tagPrefix, slug),
        boardId: board.id,
        boardName: board.name,
        color: col.color,
        order: index++
      });
    }
  }
  return choices;
}

/** Column display name for a slug (falls back to the slug if unknown). */
export function columnNameForSlug(slug: string, boards: readonly BoardDefinition[] = registered, boardId?: string): string {
  const norm = normalizeColumnSlug(slug);
  const scope = boardId ? boards.filter(b => b.id === boardId) : boards;
  for (const board of scope) {
    const col = board.columns.find(item => normalizeColumnSlug(item.slug) === norm);
    if (col) return col.name;
  }
  return slug;
}

/** Find a column slug by either slug or display name (case-insensitive). */
export function resolveColumnSlug(input: string, boards: readonly BoardDefinition[] = registered, boardId?: string): string | undefined {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return undefined;
  const scope = boardId ? boards.filter(b => b.id === boardId) : boards;
  for (const board of scope) {
    for (const col of orderedBoardColumns(board)) {
      const slug = normalizeColumnSlug(col.slug);
      if (slug === trimmed || col.name.trim().toLowerCase() === trimmed || boardColumnTag(board.tagPrefix, slug) === trimmed) {
        return slug;
      }
    }
  }
  return undefined;
}

/**
 * Column slug for a task, used by the `column` property in filtering, sorting, and grouping.
 * Checks `boardId` first when provided, else scans registered boards in order.
 */
export function taskColumnSlug(task: Pick<Task, "tags">, boards: readonly BoardDefinition[] = registered, boardId?: string): string | undefined {
  if (!boards.length || !task.tags?.length) return undefined;
  if (boardId) {
    const board = boards.find(item => item.id === boardId);
    if (board) return taskBoardColumn(task, board)?.slug;
  }
  for (const board of boards) {
    const col = taskBoardColumn(task, board);
    if (col) return col.slug;
  }
  return undefined;
}

/**
 * Compute a task's next tag list when assigned to `targetSlug` on `board` (`undefined` = Unassigned).
 * Enforces exclusivity when `board.exclusive` is true by removing any other tag in `board.tagPrefix/`.
 * Always preserves all unrelated user tags in their original order.
 */
export function assignBoardColumnTags(existingTags: readonly string[] | undefined, board: Pick<BoardDefinition, "tagPrefix" | "exclusive">, targetSlug: string | undefined): string[] {
  const current = existingTags ?? [];
  const next = board.exclusive !== false
    ? current.filter(tag => !isTagInBoardNamespace(tag, board))
    : [...current];
  if (!targetSlug) {
    // Moving to Unassigned removes all tags in this board's namespace even if exclusive is false.
    return current.filter(tag => !isTagInBoardNamespace(tag, board));
  }
  const targetTag = boardColumnTag(board.tagPrefix, targetSlug);
  const lower = targetTag.toLowerCase();
  if (!next.some(tag => stripTagWrapper(tag).toLowerCase() === lower)) {
    next.push(targetTag);
  }
  return next;
}

/** Validate a board definition before saving; returns an error message or `undefined` when valid. */
export function validateBoardDefinition(
  board: Pick<BoardDefinition, "id" | "name" | "tagPrefix" | "columns">,
  existingUserTags: readonly string[],
  existingBoards: readonly BoardDefinition[] = []
): string | undefined {
  if (!board.name.trim()) return "Enter a board name.";
  const rawPrefix = (board.tagPrefix ?? "").trim();
  if (rawPrefix && /\s/.test(rawPrefix)) return "Tag prefix cannot contain spaces.";
  const prefix = normalizeBoardPrefix(board.tagPrefix);
  if (!prefix) return "Enter a valid tag prefix.";
  if (!board.columns.length) return "Add at least one column.";

  // User tags are tags not already owned by any other registered board (or this board's previous state).
  const otherBoards = existingBoards.filter(item => item.id !== board.id);
  const userTagSet = new Set(
    existingUserTags
      .map(tag => stripTagWrapper(tag).toLowerCase())
      .filter(tag => tag && !isBoardColumnTag(tag, otherBoards))
  );

  // Also exclude tags already belonging to THIS board's current saved prefix+slugs so editing the board doesn't self-collide.
  const currentSaved = existingBoards.find(item => item.id === board.id);
  if (currentSaved) {
    for (const col of currentSaved.columns) {
      userTagSet.delete(boardColumnTag(currentSaved.tagPrefix, col.slug).toLowerCase());
    }
  }

  const seenSlugs = new Set<string>();
  for (const col of board.columns) {
    if (!col.name.trim()) return "Every column needs a name.";
    if (!col.slug.trim()) return `Column “${col.name}” needs a slug.`;
    if (/\s/.test(col.slug.trim())) return `Slug “${col.slug}” cannot contain spaces.`;
    const slug = normalizeColumnSlug(col.slug);
    if (!slug) return `Slug “${col.slug}” must contain letters or numbers.`;
    if (seenSlugs.has(slug)) return `Duplicate column slug “${slug}”.`;
    seenSlugs.add(slug);
    const fullTag = boardColumnTag(prefix, slug).toLowerCase();
    if (userTagSet.has(fullTag)) {
      return `Column tag #${fullTag} shadows an existing tag in your vault. Choose a different prefix or slug.`;
    }
    if (col.wipLimit !== undefined && (!Number.isInteger(col.wipLimit) || col.wipLimit < 1)) {
      return `WIP limit for “${col.name}” must be a whole number of at least 1.`;
    }
    if (col.color && !projectColorName(col.color)) {
      return `“${col.color}” isn't a valid colour name or hex code.`;
    }
  }
  return undefined;
}

export interface BoardTagConflict {
  task: Task;
  board: BoardDefinition;
  /** All tags on `task` within `board`'s namespace. */
  namespaceTags: string[];
  /** Tag to keep (first matching registered column by registry order, or first tag if none match). */
  keepTag: string;
  /** Redundant tags to remove. */
  removeTags: string[];
}

/**
 * Detect tasks carrying multiple column tags for the same exclusive board (e.g. after hand-editing notes).
 * Resolves deterministically: keeps the first registered column in registry order.
 */
export function findMultiColumnTagConflicts(tasks: readonly Task[], boards: readonly BoardDefinition[]): BoardTagConflict[] {
  const conflicts: BoardTagConflict[] = [];
  for (const board of boards) {
    if (board.exclusive === false) continue;
    const ordered = orderedBoardColumns(board);
    const rank = new Map(ordered.map((col, idx) => [boardColumnTag(board.tagPrefix, col.slug).toLowerCase(), idx]));
    for (const task of tasks) {
      const nsTags = (task.tags ?? []).filter(tag => isTagInBoardNamespace(tag, board));
      if (nsTags.length < 2) continue;
      // Pick the highest-priority tag by registry order; unknown slugs come after registered ones.
      const sorted = [...nsTags].sort((a, b) => {
        const ra = rank.get(stripTagWrapper(a).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        const rb = rank.get(stripTagWrapper(b).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
      const keepTag = sorted[0];
      const removeTags = sorted.slice(1);
      conflicts.push({ task, board, namespaceTags: nsTags, keepTag, removeTags });
    }
  }
  return conflicts;
}

/** Compute repaired tag list for a task given all conflicts affecting it. */
export function repairedTagsForTask(task: Pick<Task, "tags">, conflicts: readonly BoardTagConflict[]): string[] {
  const drop = new Set(conflicts.flatMap(conflict => conflict.removeTags.map(tag => stripTagWrapper(tag).toLowerCase())));
  const kept = new Set<string>();
  const result: string[] = [];
  for (const tag of task.tags ?? []) {
    const key = stripTagWrapper(tag).toLowerCase();
    if (drop.has(key)) continue;
    if (kept.has(key)) continue;
    kept.add(key);
    result.push(tag);
  }
  return result;
}

/** Sanitise raw `boards` array from persisted `data.json` so older or partial files load safely. */
export function sanitizeBoards(raw: unknown): BoardDefinition[] {
  if (!Array.isArray(raw)) return [];
  const result: BoardDefinition[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as Record<string, unknown>;
    const id = typeof candidate.id === "string" && candidate.id.trim() ? candidate.id.trim() : "";
    const name = typeof candidate.name === "string" && candidate.name.trim() ? candidate.name.trim() : "";
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    const rawColumns = Array.isArray(candidate.columns) ? candidate.columns : [];
    const columns: BoardColumn[] = [];
    const seenSlugs = new Set<string>();
    rawColumns.forEach((colRaw, idx) => {
      if (!colRaw || typeof colRaw !== "object") return;
      const col = colRaw as Record<string, unknown>;
      const colName = typeof col.name === "string" && col.name.trim() ? col.name.trim() : "";
      const slug = typeof col.slug === "string" ? normalizeColumnSlug(col.slug) : normalizeColumnSlug(colName);
      if (!colName || !slug || seenSlugs.has(slug)) return;
      seenSlugs.add(slug);
      const color = projectColorName(col.color);
      const wipLimit = typeof col.wipLimit === "number" && Number.isInteger(col.wipLimit) && col.wipLimit >= 1 ? col.wipLimit : undefined;
      columns.push({
        slug,
        name: colName,
        ...(color ? { color } : {}),
        order: typeof col.order === "number" && Number.isFinite(col.order) ? col.order : idx,
        ...(wipLimit !== undefined ? { wipLimit } : {}),
        ...(col.terminal === true ? { terminal: true } : {})
      });
    });
    const visibleColumns = Array.isArray(candidate.visibleColumns)
      ? candidate.visibleColumns.filter((slug): slug is string => typeof slug === "string").map(normalizeColumnSlug).filter(Boolean)
      : undefined;
    const savedOptions: { filters?: TaskFilter[]; sort?: TaskSort; grouping?: TaskGrouping } = {
      filters: Array.isArray(candidate.filter) ? cloneTaskFilters(candidate.filter as TaskFilter[]) : undefined,
      sort: typeof candidate.sort === "string" ? candidate.sort as TaskSort : undefined,
      grouping: typeof candidate.grouping === "string" ? candidate.grouping as TaskGrouping : undefined
    };
    forgetUnknownProperties(savedOptions);
    const layout = candidate.layout === "list" || candidate.layout === "calendar" || candidate.layout === "kanban" ? candidate.layout : undefined;
    result.push({
      id,
      name,
      columns,
      tagPrefix: normalizeBoardPrefix(typeof candidate.tagPrefix === "string" ? candidate.tagPrefix : undefined),
      exclusive: candidate.exclusive !== false,
      ...(visibleColumns?.length ? { visibleColumns } : {}),
      hideEmpty: candidate.hideEmpty === true,
      ...(savedOptions.filters?.length ? { filter: savedOptions.filters } : {}),
      ...(savedOptions.sort ? { sort: savedOptions.sort } : {}),
      ...(candidate.descending === true ? { descending: true } : {}),
      ...(savedOptions.grouping ? { grouping: savedOptions.grouping } : {}),
      ...(layout ? { layout } : {}),
      ...(candidate.completeOnTerminal === true ? { completeOnTerminal: true } : {})
    });
  }
  return result;
}

/** Resolve a board column's CSS colour string using the shared project colour palette & hex parser. */
export function boardColumnColor(column: Pick<BoardColumn, "color">): string | undefined {
  return projectColorValue(column.color);
}
