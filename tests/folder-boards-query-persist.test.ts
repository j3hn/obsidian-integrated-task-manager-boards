// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { parseTaskQuery, type TaskQueryContext } from "../src/task-query";
import { setRegisteredBoards, sanitizeBoards } from "../src/boards";
import { forgetUnknownProperties, smartListDraft } from "../src/task-filters";
import { DEFAULT_SETTINGS, type BoardDefinition, type SmartList, type TaskManagerSettings } from "../src/types";

const BOARD: BoardDefinition = {
  id: "daily-board",
  name: "Work Board",
  tagPrefix: "col",
  exclusive: true,
  hideEmpty: false,
  filter: [{ property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] }],
  sort: "priority",
  grouping: "column",
  layout: "kanban",
  columns: [
    { slug: "backlog", name: "Backlog", color: "gray", order: 0 },
    { slug: "doing", name: "Doing", color: "blue", order: 1, wipLimit: 3 },
    { slug: "review", name: "Review", color: "purple", order: 2 },
    { slug: "done", name: "Done", color: "green", order: 3, terminal: true }
  ]
};

const FOLDERS = new Map<string, string>([
  ["notes/daily", "Notes/Daily"],
  ["projects", "Projects"],
  ["archive", "Archive"]
]);

function ctx(overrides: Partial<TaskQueryContext> = {}): TaskQueryContext {
  return {
    sourcePath: "Notes/Daily/2026-12-14.md",
    dateFormat: "YYYY-MM-DD",
    smartLists: [],
    boards: [BOARD],
    resolveNote: name => name === "Inbox" ? "Inbox.md" : undefined,
    resolveFolder: name => FOLDERS.get(name.trim().replace(/^\/+|\/+$/g, "").toLowerCase()),
    now: new Date(2026, 11, 14, 12),
    ...overrides
  };
}

afterEach(() => {
  setRegisteredBoards([]);
});

describe("task-query DSL — folder scoping and boards", () => {
  it("parses folder: single, multiple, negation, and this folder", () => {
    expect(parseTaskQuery("folder: Notes/Daily", ctx())).toMatchObject({
      errors: [],
      query: { filters: [{ property: "folder", operator: "is", values: ["Notes/Daily"] }] }
    });

    expect(parseTaskQuery("folder: Notes/Daily, Projects", ctx())).toMatchObject({
      errors: [],
      query: { filters: [{ property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] }] }
    });

    expect(parseTaskQuery("folder: is not Archive", ctx())).toMatchObject({
      errors: [],
      query: { filters: [{ property: "folder", operator: "isNot", values: ["Archive"] }] }
    });

    expect(parseTaskQuery("folder: this folder", ctx())).toMatchObject({
      errors: [],
      query: { filters: [{ property: "folder", operator: "is", values: ["Notes/Daily"] }] }
    });
  });

  it("reports per-line errors naming missing folders and rejects has/missing on folder:", () => {
    const missing = parseTaskQuery("folder: Missing/Dir", ctx());
    expect(missing.errors).toEqual([`Line 1: Can't find the folder "Missing/Dir".`]);

    const unsupported = parseTaskQuery("folder: has\nfolder: missing", ctx());
    expect(unsupported.errors).toHaveLength(2);
    expect(unsupported.errors[0]).toMatch(/Line 1: Folder doesn't support/);
    expect(unsupported.errors[1]).toMatch(/Line 2: Folder doesn't support/);
  });

  it("parses board:, group: column, and column: filters (matching slugs and names) and reports unknown names", () => {
    setRegisteredBoards([BOARD]);
    const parsed = parseTaskQuery([
      "board: Work Board",
      "column: doing, Review"
    ].join("\n"), ctx());
    expect(parsed.errors).toEqual([]);
    expect(parsed.boardId).toBe("daily-board");
    expect(parsed.layout).toBe("board");
    expect(parsed.grouping).toBe("column");
    expect(parsed.sort).toBe("priority");
    expect(parsed.opens).toEqual({ mode: "boards", boardId: "daily-board" });
    expect(parsed.query.filters).toEqual([
      { property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] },
      { property: "column", operator: "is", values: ["doing", "review"] }
    ]);

    const grouped = parseTaskQuery("group: column\ncolumn: is not done", ctx());
    expect(grouped.errors).toEqual([]);
    expect(grouped.grouping).toBe("column");
    expect(grouped.query.filters).toEqual([{ property: "column", operator: "isNot", values: ["done"] }]);

    const bad = parseTaskQuery("board: Ghost\ncolumn: nonexistent", ctx());
    expect(bad.errors).toEqual([
      `Line 1: There's no board named "Ghost".`,
      `Line 2: There's no column named "nonexistent".`
    ]);
  });
});

describe("smart list persistence and backwards compatibility with previous data.json", () => {
  it("preserves folder and column filters and board scopes in smart lists", () => {
    const list: SmartList = {
      id: "sl-1",
      name: "Active Daily",
      filters: [
        { property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] },
        { property: "column", operator: "is", values: ["doing", "review"] }
      ],
      sort: "column",
      descending: false,
      grouping: "folder",
      scope: { mode: "board", boardId: "daily-board" }
    };
    const draft = smartListDraft(list);
    forgetUnknownProperties(draft);
    expect(draft.filters).toEqual(list.filters);
    expect(draft.sort).toBe("column");
    expect(draft.grouping).toBe("folder");
    expect(draft.scope).toEqual({ mode: "board", boardId: "daily-board" });
  });

  it("loads an older plugin data.json cleanly with optional boards defaults and sanitises partial data", () => {
    const legacySaved: Partial<TaskManagerSettings> = {
      inboxPath: "Inbox.md",
      smartLists: [{ id: "old", name: "Old", filters: [], sort: "date", descending: false, grouping: "default" }],
      ignoredPaths: ["Templates/"]
    };
    const merged: TaskManagerSettings = Object.assign({}, DEFAULT_SETTINGS, legacySaved);
    merged.boards = sanitizeBoards(merged.boards);
    expect(merged.boards).toEqual([]);
    expect(merged.hideBoardColumnTags).toBe(false);
    expect(merged.smartLists).toHaveLength(1);

    // Malformed entries in boards are safely dropped without throwing.
    const sanitized = sanitizeBoards([
      null,
      { id: "", name: "No ID", columns: [] },
      { id: "ok", name: "Valid", columns: [{ name: "Doing", slug: "Doing", color: "blue", order: 0 }] }
    ]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0]).toMatchObject({ id: "ok", name: "Valid", tagPrefix: "col", exclusive: true, hideEmpty: false });
  });
});
