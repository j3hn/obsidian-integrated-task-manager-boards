// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";

const { notices } = vi.hoisted(() => ({ notices: [] as string[] }));
vi.mock("obsidian", async importOriginal => {
  const actual = await importOriginal<typeof import("./obsidian-mock")>();
  return {
    ...actual,
    Notice: class { constructor(message: unknown) { notices.push(String(message)); } },
    setIcon: vi.fn(),
    Platform: { isMobile: false, isPhone: false, isMacOS: true }
  };
});

import type { WorkspaceLeaf } from "obsidian";
import { TaskMainView } from "../src/task-view";
import { setRegisteredBoards } from "../src/boards";
import { setTagFormat } from "../src/task-tags";
import { scanTasks } from "../src/parser";
import { DEFAULT_SETTINGS, type BoardDefinition, type Project, type Task, type TaskManagerSettings } from "../src/types";
import type TaskManagerPlugin from "../src/main";

beforeAll(() => installObsidianDom());
beforeEach(() => setTagFormat("hash"));
afterEach(() => {
  notices.length = 0;
  setRegisteredBoards([]);
  document.body.empty();
  vi.restoreAllMocks();
});

const BOARD: BoardDefinition = {
  id: "b-work",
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
    { slug: "doing", name: "Doing", color: "blue", order: 1, wipLimit: 1 },
    { slug: "done", name: "Done", color: "green", order: 2, terminal: true }
  ]
};

function setupView(tasks: Task[], projects: Project[] = [], settingsOverrides: Partial<TaskManagerSettings> = {}) {
  const settings: TaskManagerSettings = { ...DEFAULT_SETTINGS, boards: [BOARD], ...settingsOverrides };
  setRegisteredBoards(settings.boards);
  const byId = new Map(tasks.map(t => [t.id, t]));
  const bulkDrop = vi.fn().mockResolvedValue(["Notes/Daily/2026-12-14.md"]);
  const refreshPath = vi.fn().mockResolvedValue(undefined);
  const openEditor = vi.fn();
  const plugin = {
    settings,
    dateFormat: () => "YYYY-MM-DD",
    saveViewOptions: vi.fn(),
    saveViewLayout: vi.fn(),
    saveViewPeriod: vi.fn(),
    refreshTaskSidebar: vi.fn(),
    followTaskView: vi.fn(),
    openEditor,
    newTaskDraft: () => ({ title: "", completed: false, destination: settings.inboxPath, indent: 0 }),
    projectDraft: () => ({ tags: "project" }),
    index: {
      subscribe: () => () => {},
      allTasks: () => tasks,
      query: (q: { filters?: TaskManagerSettings["smartLists"][number]["filters"] }) =>
        tasks.filter(t => !q.filters?.length || q.filters.every(f => f.property !== "folder" || t.path.startsWith("Notes/Daily/") || t.path.startsWith("Projects/"))),
      taskById: (id: string) => byId.get(id),
      tasksForPath: (path: string) => tasks.filter(t => t.path === path),
      projects: () => projects,
      projectColor: () => undefined,
      headingsForPath: () => [],
      tagSummaries: () => [],
      refreshPath
    },
    store: { bulkDrop }
  } as unknown as TaskManagerPlugin;

  const view = new TaskMainView({} as WorkspaceLeaf, plugin);
  view.app = { workspace: { getActiveFile: () => null }, vault: { getAllLoadedFiles: () => [] } } as never;
  view.addAction = () => document.createElement("button") as never;
  const content = document.body.createDiv();
  view.containerEl = { children: [document.createElement("div"), content], ownerDocument: document, win: window } as never;
  return { view, content, bulkDrop, refreshPath, openEditor, settings };
}

describe("TaskMainView boards and folder scope integration", () => {
  it("renders board columns with counts, colours, WIP limit styling, and strips column tags when hideBoardColumnTags is enabled", async () => {
    const tasks = [
      ...scanTasks("Notes/Daily/2026-12-14.md", "- [ ] First #work #col/doing\n- [ ] Second #col/doing\n- [ ] Loose task\n"),
      ...scanTasks("Archive/Old.md", "- [ ] Archived #col/doing\n")
    ];
    const { view, content } = setupView(tasks, [], { hideBoardColumnTags: true });
    await view.setState({ mode: "boards", boardId: BOARD.id });

    const columns = Array.from(content.querySelectorAll<HTMLElement>(".tm-kanban-column"));
    expect(columns.map(col => col.querySelector("h2")?.textContent)).toEqual(["Backlog", "Doing", "Done", "Unassigned"]);
    expect(columns.map(col => col.querySelector(".tm-kanban-column-count")?.textContent)).toEqual(["0", "2/1", "0", "1"]);
    expect(columns[1].querySelector(".tm-kanban-column-header")?.classList.contains("is-over-wip")).toBe(true);
    expect(columns[2].classList.contains("is-terminal")).toBe(true);

    // Column tags are stripped from rendered rows when hideBoardColumnTags is on, while #work remains visible.
    const renderedTags = Array.from(content.querySelectorAll(".tm-task-tag")).map(el => el.textContent);
    expect(renderedTags).toEqual(["work"]);
  });

  it("drops cards into a board column without passing an anchor/placement and without switching sort to source", async () => {
    const tasks = scanTasks("Notes/Daily/2026-12-14.md", "- [ ] Card A #col/backlog\n- [ ] Card B #col/doing\n");
    const { view, bulkDrop, refreshPath } = setupView(tasks);
    await view.setState({ mode: "boards", boardId: BOARD.id });

    const internals = view as unknown as {
      sort: string;
      dropListTask(task: Task, group?: unknown, anchor?: Task, placement?: "before" | "after" | "child"): Promise<void>;
    };
    expect(internals.sort).toBe("priority");
    await internals.dropListTask(tasks[0], { property: "column", value: "doing", boardId: BOARD.id }, tasks[1], "before");

    // Must drop with NO anchor and NO placement, refresh the affected path, and keep sort as "priority" (never "source").
    expect(bulkDrop).toHaveBeenCalledExactlyOnceWith([tasks[0]], { property: "column", value: "doing", boardId: BOARD.id }, undefined, undefined);
    expect(refreshPath).toHaveBeenCalledWith("Notes/Daily/2026-12-14.md");
    expect(internals.sort).toBe("priority");
  });

  it("warns once when capturing a task whose Inbox note falls outside an active folder filter, and shows project progress hint", async () => {
    const tasks = scanTasks("Notes/Daily/2026-12-14.md", "- [ ] Daily item\n");
    const projects: Project[] = [{
      path: "Projects/Website.md",
      name: "Website",
      openTasks: 5,
      completedTasks: 2,
      totals: { open: 5, completed: 2 }
    }];
    const { view, content, openEditor } = setupView(tasks, projects, { inboxPath: "Inbox.md", taskDetails: "view" });
    await view.setState({ mode: "boards", boardId: BOARD.id });

    // Quiet hint appears when project rows are rendered under a folder filter.
    expect(content.querySelector(".tm-folder-scope-hint")?.textContent).toContain("outside the folder filter");

    // Capturing warns once for Inbox.md outside Notes/Daily + Projects, and does not spam on a second capture.
    view.newTask();
    view.newTask();
    expect(openEditor).toHaveBeenCalledTimes(2);
    expect(notices.filter(msg => msg.includes("Inbox.md") && msg.includes("outside the active folder filter"))).toHaveLength(1);
  });
});
