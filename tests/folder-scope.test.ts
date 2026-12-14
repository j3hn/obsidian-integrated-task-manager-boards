// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { TFile, TFolder, type App } from "obsidian";
import {
  folderDisplayLabel,
  folderOfPath,
  hasFolderFilter,
  matchesFolderPrefix,
  normalizeFolderPath,
  resolveVaultFolder,
  THIS_FOLDER_TOKEN,
  vaultFolderPaths
} from "../src/folder-scope";
import { filterOperators, matchesFilter, propertyValue } from "../src/task-properties";
import { taskMatchesQuery } from "../src/query";
import { TaskIndex } from "../src/task-index";
import { boardKanbanColumns } from "../src/kanban";
import { setRegisteredBoards } from "../src/boards";
import { DEFAULT_SETTINGS, type BoardDefinition, type Task, type TaskFilter, type TaskManagerSettings } from "../src/types";

function makeTask(path: string, overrides: Partial<Task> = {}): Task {
  return {
    id: `${path}:0`,
    path,
    line: 0,
    endLine: 0,
    raw: `- [ ] Task in ${path}`,
    indent: 0,
    status: "todo",
    completed: false,
    title: `Task in ${path}`,
    childIds: [],
    ...overrides
  };
}

describe("folder scoping — path normalisation and prefix matching", () => {
  it("normalises ./, leading/trailing slashes, backslashes, and repeated //", () => {
    expect(normalizeFolderPath("./Notes//Daily/")).toBe("Notes/Daily");
    expect(normalizeFolderPath("/Notes/Daily///")).toBe("Notes/Daily");
    expect(normalizeFolderPath("Notes\\Daily\\")).toBe("Notes/Daily");
    expect(normalizeFolderPath("././Projects/Sub")).toBe("Projects/Sub");
    expect(normalizeFolderPath("/")).toBe("");
    expect(normalizeFolderPath(".")).toBe("");
    expect(folderOfPath("Notes/Daily/2026-12-14.md")).toBe("Notes/Daily");
    expect(folderOfPath("Inbox.md")).toBe("");
    expect(folderDisplayLabel("")).toBe("/");
    expect(folderDisplayLabel(THIS_FOLDER_TOKEN)).toBe("This folder");
  });

  it("matches folder prefixes including subfolders without matching sibling folders or files", () => {
    expect(matchesFolderPrefix("Notes/Daily/2026-12-14.md", "Notes/Daily")).toBe(true);
    expect(matchesFolderPrefix("Notes/Daily/2026/12/14.md", "Notes/Daily")).toBe(true);
    expect(matchesFolderPrefix("Notes/Daily/2026-12-14.md", "./Notes//Daily/")).toBe(true);
    expect(matchesFolderPrefix("Notes/Daily Archive/2026-12-14.md", "Notes/Daily")).toBe(false);
    expect(matchesFolderPrefix("Notes/Daily.md", "Notes/Daily")).toBe(false);
    expect(matchesFolderPrefix("Projects/Alpha.md", "Notes/Daily")).toBe(false);
  });

  it("supports multiple folders (OR), negation (isNot), and does not offer has/missing operators", () => {
    expect(filterOperators("folder")).toEqual([["is", "Is"], ["isNot", "Is not"]]);

    const daily = makeTask("Notes/Daily/2026-12-14.md");
    const project = makeTask("Projects/Site/Plan.md");
    const archive = makeTask("Archive/Old.md");
    const sibling = makeTask("Notes/Daily Archive/x.md");

    const includeTwo: TaskFilter = { property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] };
    expect(matchesFilter(daily, includeTwo)).toBe(true);
    expect(matchesFilter(project, includeTwo)).toBe(true);
    expect(matchesFilter(archive, includeTwo)).toBe(false);
    expect(matchesFilter(sibling, includeTwo)).toBe(false);

    const excludeArchive: TaskFilter = { property: "folder", operator: "isNot", values: ["Archive", "Notes/Daily Archive"] };
    expect(matchesFilter(daily, excludeArchive)).toBe(true);
    expect(matchesFilter(archive, excludeArchive)).toBe(false);
    expect(matchesFilter(sibling, excludeArchive)).toBe(false);
    expect(hasFolderFilter([includeTwo])).toBe(true);
    expect(hasFolderFilter([{ property: "priority", operator: "is", values: ["1"] }])).toBe(false);
  });

  it("resolves `this folder` dynamically against the active source note", () => {
    const filter: TaskFilter = { property: "folder", operator: "is", values: [THIS_FOLDER_TOKEN] };
    const dailyA = makeTask("Notes/Daily/2026-12-14.md");
    const dailySub = makeTask("Notes/Daily/Sub/a.md");
    const other = makeTask("Projects/Work.md");

    expect(matchesFilter(dailyA, filter, { sourcePath: "Notes/Daily/2026-12-15.md" })).toBe(true);
    expect(matchesFilter(dailySub, filter, { sourcePath: "Notes/Daily/2026-12-15.md" })).toBe(true);
    expect(matchesFilter(other, filter, { sourcePath: "Notes/Daily/2026-12-15.md" })).toBe(false);
    // Without a source note, `this folder` matches nothing safely.
    expect(matchesFilter(dailyA, filter)).toBe(false);
  });

  it("discovers and resolves folders from the vault folder tree", () => {
    const root = Object.assign(new TFolder(), { path: "/", name: "", isRoot: () => true });
    const notes = Object.assign(new TFolder(), { path: "Notes", name: "Notes", isRoot: () => false });
    const daily = Object.assign(new TFolder(), { path: "Notes/Daily", name: "Daily", isRoot: () => false });
    const projects = Object.assign(new TFolder(), { path: "Projects", name: "Projects", isRoot: () => false });
    const map = new Map<string, TFolder>([["Notes", notes], ["Notes/Daily", daily], ["Projects", projects]]);
    const app = {
      vault: {
        getAllLoadedFiles: () => [root, notes, daily, projects],
        getAbstractFileByPath: (p: string) => map.get(p) ?? null
      }
    } as unknown as App;

    expect(vaultFolderPaths(app)).toEqual(["Notes", "Notes/Daily", "Projects"]);
    expect(resolveVaultFolder("./notes//daily/", app)).toBe("Notes/Daily");
    expect(resolveVaultFolder("Missing/Folder", app)).toBeUndefined();
    expect(propertyValue(makeTask("Notes/Daily/a.md"), "folder")).toBe("Notes/Daily");
  });
});

describe("folder scoping — query modes, boards, and global ignore precedence", () => {
  it("applies folder filters across modes and board columns/counts", () => {
    const board: BoardDefinition = {
      id: "b1",
      name: "Work",
      tagPrefix: "col",
      exclusive: true,
      hideEmpty: false,
      columns: [
        { slug: "backlog", name: "Backlog", order: 0 },
        { slug: "doing", name: "Doing", order: 1 }
      ],
      filter: [{ property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] }]
    };
    setRegisteredBoards([board]);
    const today = "2026-12-14";
    const now = new Date(2026, 11, 14, 12);
    const tasks = [
      makeTask("Notes/Daily/2026-12-14.md", { scheduledDate: today, tags: ["col/doing"] }),
      makeTask("Projects/App.md", { scheduledDate: "2026-12-16", tags: ["col/backlog"] }),
      makeTask("Archive/Old.md", { scheduledDate: today, tags: ["col/doing"] }),
      makeTask("Inbox.md", { scheduledDate: today, tags: ["col/backlog"] })
    ];
    const folderFilter: TaskFilter[] = [{ property: "folder", operator: "is", values: ["Notes/Daily", "Projects"] }];

    expect(tasks.filter(t => taskMatchesQuery(t, { mode: "all", showCompleted: false, filters: folderFilter }, "Inbox.md", now)).map(t => t.path))
      .toEqual(["Notes/Daily/2026-12-14.md", "Projects/App.md"]);
    expect(tasks.filter(t => taskMatchesQuery(t, { mode: "today", showCompleted: false, filters: folderFilter }, "Inbox.md", now)).map(t => t.path))
      .toEqual(["Notes/Daily/2026-12-14.md"]);
    expect(tasks.filter(t => taskMatchesQuery(t, { mode: "upcoming", showCompleted: false, filters: folderFilter }, "Inbox.md", now)).map(t => t.path))
      .toEqual(["Projects/App.md"]);
    expect(tasks.filter(t => taskMatchesQuery(t, { mode: "inbox", showCompleted: false, filters: folderFilter }, "Inbox.md", now)))
      .toEqual([]);

    const boardTasks = tasks.filter(t => taskMatchesQuery(t, { mode: "boards", boardId: "b1", showCompleted: false, filters: board.filter }, "Inbox.md", now));
    const cols = boardKanbanColumns(boardTasks, board);
    expect(cols.map(c => [c.title, c.tasks.length])).toEqual([["Backlog", 1], ["Doing", 1], ["Unassigned", 0]]);
    setRegisteredBoards([]);
  });

  it("global ignoredPaths and ignoredTags always win over folder include filters", async () => {
    const files = new Map<string, { file: TFile; content: string }>([
      ["Notes/Daily/Good.md", { file: Object.assign(new TFile(), { path: "Notes/Daily/Good.md", extension: "md" }), content: "- [ ] Visible task\n- [ ] Secret task #private\n" }],
      ["Notes/Daily/Templates/T.md", { file: Object.assign(new TFile(), { path: "Notes/Daily/Templates/T.md", extension: "md" }), content: "- [ ] Template task\n" }]
    ]);
    const settings: TaskManagerSettings = {
      ...DEFAULT_SETTINGS,
      ignoredPaths: ["Notes/Daily/Templates/"],
      ignoredTags: ["private"]
    };
    const app = {
      vault: {
        on: vi.fn(() => ({})),
        offref: vi.fn(),
        getMarkdownFiles: () => [...files.values()].map(v => v.file),
        cachedRead: async (file: TFile) => files.get(file.path)!.content
      },
      metadataCache: {
        on: vi.fn(() => ({})),
        offref: vi.fn(),
        getFileCache: () => ({})
      }
    } as unknown as App;

    const index = new TaskIndex(app, () => settings, () => "YYYY-MM-DD");
    await index.initialize();
    const matched = index.query({
      mode: "all",
      showCompleted: false,
      filters: [{ property: "folder", operator: "is", values: ["Notes/Daily"] }]
    });
    expect(matched.map(t => t.title)).toEqual(["Visible task"]);
    index.destroy();
  });
});
