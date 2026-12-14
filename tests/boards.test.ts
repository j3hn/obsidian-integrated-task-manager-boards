// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App } from "obsidian";
import {
  assignBoardColumnTags,
  boardColumnTag,
  findMultiColumnTagConflicts,
  isBoardColumnTag,
  repairedTagsForTask,
  sanitizeBoards,
  setRegisteredBoards,
  stripBoardColumnTags,
  taskBoardColumn,
  validateBoardDefinition
} from "../src/boards";
import { boardKanbanColumns } from "../src/kanban";
import { draftForGroup } from "../src/list-drag";
import { parseTaskLine, scanTasks } from "../src/parser";
import { setTagFormat, taskTagSummaries } from "../src/task-tags";
import { isIgnoredTag, visibleTasks } from "../src/ignore";
import { TaskStore } from "../src/task-store";
import { matchesFilter } from "../src/task-properties";
import type { BoardDefinition, Task } from "../src/types";

const BOARD: BoardDefinition = {
  id: "main-board",
  name: "Daily & Projects",
  tagPrefix: "col",
  exclusive: true,
  hideEmpty: false,
  columns: [
    { slug: "backlog", name: "Backlog", color: "gray", order: 0 },
    { slug: "doing", name: "Doing", color: "blue", order: 1, wipLimit: 2 },
    { slug: "waiting", name: "Waiting", color: "#ff8800", order: 2 },
    { slug: "review", name: "Review", color: "purple", order: 3 },
    { slug: "done", name: "Done", color: "green", order: 4, terminal: true }
  ]
};

function makeStore(initial: Record<string, string>) {
  const contents = new Map<string, string>(Object.entries(initial));
  const files = new Map<string, TFile>();
  for (const path of Object.keys(initial)) {
    files.set(path, Object.assign(new TFile(), { path, name: path.split("/").pop()!, extension: "md" }));
  }
  const app = {
    vault: {
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      getMarkdownFiles: () => [...files.values()],
      read: async (file: TFile) => contents.get(file.path)!,
      process: async (file: TFile, fn: (data: string) => string) => {
        const next = fn(contents.get(file.path)!);
        contents.set(file.path, next);
        return next;
      }
    },
    metadataCache: { getFileCache: () => null, getFirstLinkpathDest: () => null },
    fileManager: { processFrontMatter: vi.fn(), trashFile: vi.fn() }
  } as unknown as App;
  const store = new TaskStore(app, () => "YYYY-MM-DD", () => "top", () => false, () => 1, () => true);
  return { store, contents };
}

beforeEach(() => {
  setTagFormat("hash");
});

afterEach(() => {
  setRegisteredBoards([]);
  setTagFormat("hash");
});

describe("board registry and columns", () => {
  it("renders ordered columns, empty columns, unassigned bucket, colours, WIP limit styling, and hidden columns", () => {
    setRegisteredBoards([BOARD]);
    const tasks = scanTasks("Notes/Daily/2026-12-14.md", [
      "- [ ] One #col/doing",
      "- [ ] Two #col/doing",
      "- [ ] Three #col/doing",
      "- [ ] Untracked task",
      "- [ ] Finished item #col/done"
    ].join("\n"));

    const columns = boardKanbanColumns(tasks, BOARD);
    expect(columns.map(c => c.title)).toEqual(["Backlog", "Doing", "Waiting", "Review", "Done", "Unassigned"]);
    expect(columns.map(c => c.tasks.length)).toEqual([0, 3, 0, 0, 1, 1]);
    expect(columns[1].wipLimit).toBe(2);
    expect(columns[1].overWip).toBe(true);
    expect(columns[2].color).toBe("#ff8800");
    expect(columns[1].color).toBe("var(--color-blue)");
    expect(columns[4].terminal).toBe(true);

    // hideEmpty hides columns with 0 tasks
    const compact = boardKanbanColumns(tasks, { ...BOARD, hideEmpty: true });
    expect(compact.map(c => c.title)).toEqual(["Doing", "Done", "Unassigned"]);

    // visibleColumns subsets and orders columns without turning hidden-column tasks into Unassigned
    const subset = boardKanbanColumns(tasks, { ...BOARD, visibleColumns: ["review", "doing"] });
    expect(subset.map(c => c.title)).toEqual(["Review", "Doing", "Unassigned"]);
    expect(subset[2].tasks.map(t => t.title)).toEqual(["Untracked task"]);
  });

  it("rejects slugs with spaces, duplicates, and collisions with existing user tags", () => {
    expect(validateBoardDefinition(BOARD, ["work", "design"], [])).toBeUndefined();
    expect(validateBoardDefinition(BOARD, ["col/doing"], [])).toMatch(/shadows an existing tag/i);
    expect(validateBoardDefinition({
      ...BOARD,
      columns: [{ slug: "in progress", name: "In progress", order: 0 }]
    }, [], [])).toMatch(/cannot contain spaces/i);
    expect(validateBoardDefinition({
      ...BOARD,
      columns: [
        { slug: "doing", name: "Doing", order: 0 },
        { slug: "doing", name: "Also Doing", order: 1 }
      ]
    }, [], [])).toMatch(/Duplicate column slug/i);
  });
});

describe("board assignment writes, atomicity, undo, and non-movement", () => {
  it("replaces only the registry tag in place, preserving all metadata, subtasks, indentation, and line positions", async () => {
    setRegisteredBoards([BOARD]);
    const original = [
      "# Morning",
      "- [ ] Top anchor",
      "- [/] Ship feature 2026-12-14 09:00 1h30m {2026-12-20} p1 #writing #col/backlog #design",
      "  - Notes stay untouched",
      "  - [ ] Subtask stays indented",
      "# Afternoon",
      "- [ ] Untouched later task"
    ].join("\n");
    const { store, contents } = makeStore({ "Projects/App.md": original });
    const tasks = scanTasks("Projects/App.md", original, new Date(2026, 11, 14), "YYYY-MM-DD");
    const target = tasks[1];

    const paths = await store.bulkDrop([target], { property: "column", value: "doing", boardId: BOARD.id });
    expect(paths).toEqual(["Projects/App.md"]);

    const updated = contents.get("Projects/App.md")!;
    const oldLines = original.split("\n");
    const newLines = updated.split("\n");
    expect(newLines.length).toBe(oldLines.length);
    // Only line 2 changed; every other line (headings, anchor, notes, subtask, later task) is byte-for-byte identical.
    for (let i = 0; i < oldLines.length; i++) {
      if (i !== 2) expect(newLines[i]).toBe(oldLines[i]);
    }
    const reparsed = parseTaskLine(newLines[2], new Date(2026, 11, 14), "YYYY-MM-DD")!;
    expect(reparsed).toMatchObject({
      title: "Ship feature",
      scheduledDate: "2026-12-14",
      scheduledTime: "09:00",
      durationMinutes: 90,
      deadline: "2026-12-20",
      priority: 1,
      tags: ["writing", "design", "col/doing"]
    });
    // Completing status is unchanged (columns are not statuses).
    expect(newLines[2].startsWith("- [/] ")).toBe(true);

    // Undo restores the exact original file content.
    await store.undo();
    expect(contents.get("Projects/App.md")).toBe(original);
  });

  it("respects #[[tag]] wikilink format including space-separated tags", async () => {
    setTagFormat("wikilink");
    setRegisteredBoards([BOARD]);
    const original = "- [ ] Draft memo #[[client notes]] #[[col/backlog]]";
    const { store, contents } = makeStore({ "Work.md": original });
    const [task] = scanTasks("Work.md", original);

    await store.bulkDrop([task], { property: "column", value: "review", boardId: BOARD.id });
    expect(contents.get("Work.md")).toBe("- [ ] Draft memo #[[client notes]] #[[col/review]]");

    // Dropping onto Unassigned clears only the column tag.
    const [updatedTask] = scanTasks("Work.md", contents.get("Work.md")!);
    await store.bulkDrop([updatedTask], { property: "column", value: undefined, boardId: BOARD.id });
    expect(contents.get("Work.md")).toBe("- [ ] Draft memo #[[client notes]]");
  });

  it("batches a 30-card move across multiple files into one undo step with a clear label", async () => {
    setRegisteredBoards([BOARD]);
    const files: Record<string, string> = {};
    for (let f = 0; f < 5; f++) {
      files[`Notes/Note-${f}.md`] = Array.from({ length: 6 }, (_, i) => `- [ ] Task ${f}-${i} #col/backlog`).join("\n");
    }
    const { store, contents } = makeStore(files);
    const allTasks: Task[] = [];
    for (const [path, text] of Object.entries(files)) {
      allTasks.push(...scanTasks(path, text));
    }
    expect(allTasks).toHaveLength(30);

    const changedPaths = await store.bulkDrop(allTasks, { property: "column", value: "doing", boardId: BOARD.id });
    expect(changedPaths).toHaveLength(5);
    expect(store.lastChange()?.label).toBe("Moved 30 tasks to Doing");
    for (const text of contents.values()) {
      expect(text).not.toContain("#col/backlog");
      expect(text.match(/#col\/doing/g)).toHaveLength(6);
    }

    // One undo reverts all 30 tasks across all 5 notes.
    await store.undo();
    for (const [path, original] of Object.entries(files)) {
      expect(contents.get(path)).toBe(original);
    }
  });

  it("keeps column tag when a recurring task advances on completion and does not move column on normal completion", async () => {
    setRegisteredBoards([BOARD]);
    const original = [
      "- [ ] Weekly review 2026-12-14 every week #col/doing",
      "- [ ] One-off task #col/review"
    ].join("\n");
    const { store, contents } = makeStore({ "Work.md": original });
    const [recurring] = scanTasks("Work.md", original, new Date(2026, 11, 14), "YYYY-MM-DD");

    await store.toggle(recurring, true);
    expect(contents.get("Work.md")!.split("\n")[0]).toContain("#col/doing");
    expect(contents.get("Work.md")!.split("\n")[0]).toContain("2026-12-21");

    const [, currentOneOff] = scanTasks("Work.md", contents.get("Work.md")!, new Date(2026, 11, 14), "YYYY-MM-DD");
    await store.toggle(currentOneOff, true);
    expect(contents.get("Work.md")!.split("\n")[1]).toContain("#col/review");
    expect(contents.get("Work.md")!.split("\n")[1]).toMatch(/^- \[x\] /);
  });
});

describe("destructive tag drop regression fix (independent of boards)", () => {
  it("preserves unrelated tags when dropping onto a tag-grouped board column", () => {
    const [task] = scanTasks("Work.md", "- [ ] Draft post #writing #design");
    const dropped = draftForGroup(task, { property: "tags", value: "#writing" });
    expect(dropped.tags).toEqual(["writing", "design"]);

    const [single] = scanTasks("Work.md", "- [ ] Sketch hero #design");
    const added = draftForGroup(single, { property: "tags", value: "#writing" });
    expect(added.tags).toEqual(["design", "writing"]);

    const removedOne = draftForGroup(task, { property: "tags", value: undefined, removeTag: "writing" });
    expect(removedOne.tags).toEqual(["design"]);
  });
});

describe("reserved tag isolation and multi-tag conflict repair", () => {
  it("excludes registered column tags from tag summaries, tag filters, and ignored-tag checks", () => {
    setRegisteredBoards([BOARD]);
    const tasks = scanTasks("Work.md", [
      "- [ ] First #work #col/doing",
      "- [ ] Second #col/backlog"
    ].join("\n"));

    expect(isBoardColumnTag("col/doing")).toBe(true);
    expect(isBoardColumnTag("work")).toBe(false);
    expect(stripBoardColumnTags(tasks[0].tags)).toEqual(["work"]);
    expect(taskTagSummaries(tasks)).toEqual([{ name: "work", openTasks: 1, completedTasks: 0 }]);

    // Even if `col` or `col/doing` is configured in ignoredTags, column tags never hide tasks.
    expect(isIgnoredTag("col/doing", ["col", "col/doing"])).toBe(false);
    expect(visibleTasks(tasks, ["col", "col/doing"])).toHaveLength(2);

    // Task with only a column tag has `tags: missing` true.
    expect(matchesFilter(tasks[1], { property: "tags", operator: "missing", values: [] })).toBe(true);
    expect(matchesFilter(tasks[1], { property: "column", operator: "is", values: ["backlog"] })).toBe(true);
  });

  it("renders multi-tagged tasks under the first column by registry order and repairs conflicts", () => {
    setRegisteredBoards([BOARD]);
    const [ambiguous] = scanTasks("Work.md", "- [ ] Hand edited #work #col/review #col/doing");
    expect(taskBoardColumn(ambiguous, BOARD)?.slug).toBe("doing");

    const conflicts = findMultiColumnTagConflicts([ambiguous], [BOARD]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].keepTag).toBe("col/doing");
    expect(conflicts[0].removeTags).toEqual(["col/review"]);
    expect(repairedTagsForTask(ambiguous, conflicts)).toEqual(["work", "col/doing"]);
    expect(assignBoardColumnTags(ambiguous.tags, BOARD, "waiting")).toEqual(["work", "col/waiting"]);
    expect(boardColumnTag("col", "waiting")).toBe("col/waiting");
    expect(sanitizeBoards([BOARD])[0].columns).toHaveLength(5);
  });
});
