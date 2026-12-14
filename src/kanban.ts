import { groupTasks } from "./query";
import { taskGroupTarget, type ListDropGroup } from "./list-drag";
import { boardColumnColor, normalizeColumnSlug, registeredBoards, taskBoardColumn, visibleBoardColumns } from "./boards";
import { STATUS_LABELS, TASK_STATUSES } from "./task-status";
import type { NoteHeading } from "./structure";
import type { BoardDefinition, Task, TaskGrouping } from "./types";

/** `heading`: a note's heading the column is, which drags to reorder the note's sections. */
export interface KanbanColumn {
  title: string;
  tasks: Task[];
  target?: ListDropGroup;
  alert?: boolean;
  heading?: NoteHeading;
  /** CSS colour for a board column, resolved via the shared project colour palette. */
  color?: string;
  /** Optional soft WIP limit for a board column (styling only, never blocks a drop). */
  wipLimit?: number;
  /** True when `wipLimit` is exceeded. */
  overWip?: boolean;
  /** True for columns marked `terminal` (styling/label only unless board opts into completion). */
  terminal?: boolean;
  /** True when rendered from a user-defined board registry (shows count badge and disables vertical card reorder). */
  isBoardColumn?: boolean;
}

/** Build ordered Kanban columns from a user-defined board registry plus an Unassigned bucket. */
export function boardKanbanColumns(tasks: Task[], board: BoardDefinition): KanbanColumn[] {
  const visible = visibleBoardColumns(board);
  const buckets = new Map<string, Task[]>();
  for (const col of visible) buckets.set(normalizeColumnSlug(col.slug), []);
  const unassigned: Task[] = [];
  for (const task of tasks) {
    const col = taskBoardColumn(task, board);
    if (!col) {
      unassigned.push(task);
      continue;
    }
    const slug = normalizeColumnSlug(col.slug);
    const bucket = buckets.get(slug);
    if (bucket) bucket.push(task);
    // Tasks assigned to a column omitted from `visibleColumns` stay out of Unassigned.
  }
  const columns: KanbanColumn[] = [];
  for (const col of visible) {
    const slug = normalizeColumnSlug(col.slug);
    const colTasks = buckets.get(slug) ?? [];
    if (board.hideEmpty && !colTasks.length) continue;
    columns.push({
      title: col.name,
      tasks: colTasks,
      target: { property: "column", value: slug, boardId: board.id },
      color: boardColumnColor(col),
      wipLimit: col.wipLimit,
      overWip: Boolean(col.wipLimit && colTasks.length > col.wipLimit),
      terminal: col.terminal,
      isBoardColumn: true
    });
  }
  if (!board.hideEmpty || unassigned.length) {
    columns.push({
      title: "Unassigned",
      tasks: unassigned,
      target: { property: "column", value: undefined, boardId: board.id },
      isBoardColumn: true
    });
  }
  return columns;
}

export function kanbanColumns(tasks: Task[], grouping: TaskGrouping, board?: BoardDefinition): KanbanColumn[] {
  if (grouping === "none") return [{ title: "Tasks", tasks }];
  const property = grouping === "default" ? "section" : grouping;
  if (property === "column") {
    const activeBoard = board ?? registeredBoards()[0];
    if (activeBoard) return boardKanbanColumns(tasks, activeBoard);
  }
  const groups = groupTasks(tasks, property, false, board?.id);
  if (property === "status") return TASK_STATUSES.map(status => STATUS_LABELS[status])
    .map(title => ({ title, tasks: groups.get(title) ?? [], target: { property, value: title } }));
  if (property === "priority") return [1, 2, 3, undefined].map(value => {
    const title = value ? `P${value}` : "No priority";
    return { title, tasks: groups.get(title) ?? [], target: { property, value } };
  });
  return [...groups].map(([title, tasks]) => ({ title, tasks, target: taskGroupTarget(property, tasks[0]) }));
}
