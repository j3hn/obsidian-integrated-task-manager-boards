import { parseTags } from "./task-tags";
import { actionDate } from "./date";
import { assignBoardColumnTags, registeredBoards } from "./boards";
import { destinationString } from "./structure";
import { propertyValue } from "./task-properties";
import { isClosedStatus, statusFromLabel } from "./task-status";
import type { Task, TaskDraft, TaskSort } from "./types";

export type ListPlacement = "before" | "after" | "child";
export interface ListDropGroup {
  property?: TaskSort;
  value?: string | number;
  destination?: string;
  scheduledDate?: string;
  deadline?: string;
  /** Board id for `column` drops so the right tag prefix and exclusivity rules apply. */
  boardId?: string;
  /** Optional single tag to remove when moving a task away from a tag group. */
  removeTag?: string;
}
/** Groups that are places in notes (a note, or a section of one) rather than property values; a drop's position in them is a position in the note. */
export function isStructuralGroup(group: ListDropGroup): boolean {
  return !group.property ? Boolean(group.destination) : group.property === "section" || group.property === "source";
}
export function taskGroupTarget(property: TaskSort, exemplar: Task): ListDropGroup {
  return {
    property, value: property === "date" ? actionDate(exemplar) : propertyValue(exemplar, property),
    destination: property === "source" ? exemplar.path : property === "section" ? destinationString(exemplar.path, exemplar.section) : undefined,
    scheduledDate: exemplar.scheduledDate, deadline: exemplar.deadline
  };
}
export function draftForGroup(task: Task, group?: ListDropGroup): TaskDraft {
  const draft: TaskDraft = { ...task, destination: destinationString(task.path, task.section) };
  if (!group) return draft;
  if (group.destination) draft.destination = group.destination;
  const value = group.value;
  switch (group.property) {
    case "date": {
      const date = value as string | undefined;
      if (!date) {
        draft.scheduledDate = draft.scheduledTime = draft.deadline = draft.deadlineTime = undefined;
      } else {
        // Action date is the earlier of schedule and deadline. Move its controlling
        // date, and advance the other only if it would keep the task in the old group.
        const original = actionDate(task);
        if (task.deadline && task.deadline === original) draft.deadline = date;
        else draft.scheduledDate = date;
        if (draft.scheduledDate && draft.scheduledDate < date) draft.scheduledDate = date;
        if (draft.deadline && draft.deadline < date) draft.deadline = date;
      }
      break;
    }
    case "scheduledDate": draft.scheduledDate = value as string | undefined; if (!value) draft.scheduledTime = undefined; break;
    case "deadline": draft.deadline = value as string | undefined; if (!value) draft.deadlineTime = undefined; break;
    case "scheduledTime": draft.scheduledTime = value as string | undefined; if (value && !draft.scheduledDate) draft.scheduledDate = group.scheduledDate; break;
    case "deadlineTime": draft.deadlineTime = value as string | undefined; if (value && !draft.deadline) draft.deadline = group.deadline; break;
    case "tags": {
      const existing = task.tags ?? [];
      const targetTags = value ? parseTags(String(value)) : [];
      if (!targetTags.length) {
        draft.tags = group.removeTag
          ? existing.filter(tag => tag.toLocaleLowerCase() !== group.removeTag!.toLocaleLowerCase())
          : [];
      } else {
        const base = group.removeTag
          ? existing.filter(tag => tag.toLocaleLowerCase() !== group.removeTag!.toLocaleLowerCase())
          : existing;
        const seen = new Set(base.map(tag => tag.toLocaleLowerCase()));
        const next = [...base];
        for (const tag of targetTags) {
          if (!seen.has(tag.toLocaleLowerCase())) {
            seen.add(tag.toLocaleLowerCase());
            next.push(tag);
          }
        }
        draft.tags = next;
      }
      break;
    }
    case "column": {
      const boards = registeredBoards();
      const board = (group.boardId ? boards.find(item => item.id === group.boardId) : undefined) ?? boards[0];
      if (!board) break;
      const slug = typeof value === "string" && value.trim() ? value.trim() : undefined;
      draft.tags = assignBoardColumnTags(task.tags, board, slug);
      if (slug && board.completeOnTerminal) {
        const col = board.columns.find(item => item.slug === slug);
        if (col?.terminal && !draft.completed) {
          draft.status = "done";
          draft.completed = true;
        }
      }
      break;
    }
    case "priority": draft.priority = value as Task["priority"]; break;
    case "duration": draft.durationMinutes = value as number | undefined; break;
    case "status": {
      // "Open" (the board column before statuses) reopens closed tasks and leaves open ones as they are.
      const status = value === "Open" ? draft.completed ? "todo" : draft.status : statusFromLabel(String(value ?? ""));
      if (status) { draft.status = status; draft.completed = isClosedStatus(status); }
      break;
    }
    case "title": if (typeof value === "string") draft.title = value; break;
  }
  return draft;
}
