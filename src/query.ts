import { matchesFilter, propertyValue, propertyLabel } from "./task-properties";
import { actionDate, todayIso } from "./date";
import { columnChoices } from "./boards";
import { TASK_STATUSES } from "./task-status";
import type { Task, TaskQuery, TaskSort, TaskGrouping } from "./types";

export function taskMatchesQuery(task: Task, query: TaskQuery, inboxPath: string, now = new Date()): boolean {
  if (query.tag !== undefined && !task.tags?.includes(query.tag)) return false;
  const context = query.sourcePath || query.boardId ? { sourcePath: query.sourcePath, boardId: query.boardId } : undefined;
  if (query.filters?.some(filter => !matchesFilter(task, filter, context))) return false;
  // A status or completed-date filter asks for what it names (including completed tasks); otherwise completed tasks are hidden.
  if (!query.showCompleted && !query.filters?.some(filter => filter.property === "status" || filter.property === "completed") && task.completed) return false;
  if (query.projectPath && task.path !== query.projectPath) return false;
  if (query.search && !`${task.title}\n${task.description ?? ""}\n${(task.tags ?? []).join("\n")}`.toLocaleLowerCase().includes(query.search.toLocaleLowerCase())) return false;

  const today = todayIso(now);
  const date = actionDate(task);
  if (query.dateFilter === "overdue" && (!date || date >= today)) return false;
  switch (query.mode) {
    case "inbox":
      return task.path === inboxPath;
    case "today":
      return Boolean(date && date <= today);
    case "upcoming":
      return Boolean(date && date > today);
    case "project":
      return task.path === query.projectPath;
    case "projects":
      return false;
    case "boards":
    case "smartLists":
    case "tags":
    case "all":
      return true;
  }
}

/** Date-only tasks precede timed tasks on the same day in ascending order. */
function dateTimeValue(date?: string, time?: string): string | undefined {
  return date ? `${date}T${time ?? ""}` : undefined;
}

function sortValue(task: Task, sort: TaskSort, boardId?: string): string | number | undefined {
  const scheduled = dateTimeValue(task.scheduledDate, task.scheduledTime);
  const deadline = dateTimeValue(task.deadline, task.deadlineTime);
  if (sort === "scheduledDate" || sort === "scheduledTime") return scheduled;
  if (sort === "deadline" || sort === "deadlineTime") return deadline;
  if (sort === "date") return scheduled && deadline ? (scheduled < deadline ? scheduled : deadline) : scheduled ?? deadline ?? "9999-12-31";
  if (sort === "status") return TASK_STATUSES.indexOf(task.status);
  if (sort === "column") {
    const slug = propertyValue(task, "column", boardId ? { boardId } : undefined);
    if (typeof slug !== "string") return undefined;
    const index = columnChoices(undefined, boardId).findIndex(choice => choice.slug === slug);
    return index >= 0 ? index : slug;
  }
  return propertyValue(task, sort, boardId ? { boardId } : undefined);
}

export function sortTasks(tasks: Task[], sort: TaskSort = "date", descending = false, boardId?: string): Task[] {
  return [...tasks].sort((left, right) => {
    const leftValue = sortValue(left, sort, boardId);
    const rightValue = sortValue(right, sort, boardId);
    if (leftValue === undefined || leftValue === "") return rightValue === undefined || rightValue === "" ? 0 : 1;
    if (rightValue === undefined || rightValue === "") return -1;
    const comparison = (typeof leftValue === "number" && typeof rightValue === "number"
      ? leftValue - rightValue : String(leftValue).localeCompare(String(rightValue)))
      || (sort === "source" ? left.line - right.line : sort === "date" ? (left.priority ?? 4) - (right.priority ?? 4) : 0);
    return comparison * (descending ? -1 : 1) || left.path.localeCompare(right.path) || left.line - right.line;
  });
}

const MISSING_GROUP: Partial<Record<Exclude<TaskGrouping, "default" | "none">, string>> = {
  scheduledDate: "scheduled date", scheduledTime: "scheduled time", deadlineTime: "deadline time", completed: "completion date"
};

/** Groupings whose values have a natural order: their groups follow it rather than the list sort. */
const ORDERED_GROUPINGS = new Set<TaskGrouping>(["date", "scheduledDate", "scheduledTime", "deadline", "deadlineTime", "completed", "priority", "duration", "column"]);

/**
 * Group an already sorted list, keeping its selected order within each group.
 * Dates, times, priorities, durations and board columns come in their natural order (descending when asked), and the group without a value comes last.
 */
export function groupTasks(tasks: Task[], grouping: Exclude<TaskGrouping, "default" | "none">, descending = false, boardId?: string): Map<string, Task[]> {
  const groups = new Map<string, Task[]>();
  const ranks = new Map<string, string | number | undefined>();
  const context = boardId ? { boardId } : undefined;
  const colOrder = grouping === "column" ? new Map(columnChoices(undefined, boardId).map((choice, idx) => [choice.slug, idx])) : undefined;
  for (const task of tasks) {
    const value = grouping === "date" ? actionDate(task) : propertyValue(task, grouping, context);
    const missing = value === undefined || value === "";
    const key = missing ? (grouping === "column" ? "Unassigned" : `No ${MISSING_GROUP[grouping] ?? grouping}`)
      : grouping === "date" ? String(value) : propertyLabel(grouping, value, context);
    const group = groups.get(key) ?? [];
    group.push(task);
    groups.set(key, group);
    const rank = missing ? undefined : grouping === "column" ? colOrder?.get(String(value)) ?? String(value) : value;
    ranks.set(key, rank);
  }
  if (!ORDERED_GROUPINGS.has(grouping)) return groups;
  return new Map([...groups].sort(([left], [right]) => {
    const a = ranks.get(left), b = ranks.get(right);
    if (a === undefined) return b === undefined ? 0 : 1;
    if (b === undefined) return -1;
    const comparison = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
    return descending ? -comparison : comparison;
  }));
}

/** Keep visible children next to their parent while sorting sibling tasks. */
export function orderTaskTree(tasks: Task[]): Task[] {
  const visibleIds = new Set(tasks.map((task) => task.id));
  const children = new Map<string, Task[]>();
  const roots: Task[] = [];
  for (const task of tasks) {
    if (task.parentId && visibleIds.has(task.parentId)) {
      const siblings = children.get(task.parentId) ?? [];
      siblings.push(task);
      children.set(task.parentId, siblings);
    } else roots.push(task);
  }
  const result: Task[] = [];
  const append = (task: Task): void => {
    result.push(task);
    for (const child of children.get(task.id) ?? []) append(child);
  };
  for (const root of roots) append(root);
  return result;
}
