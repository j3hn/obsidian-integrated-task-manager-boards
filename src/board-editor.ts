import { Modal, Notice, Setting, setIcon, type App } from "obsidian";
import type TaskManagerPlugin from "./main";
import {
  DEFAULT_BOARD_TAG_PREFIX,
  normalizeBoardPrefix,
  normalizeColumnSlug,
  orderedBoardColumns,
  validateBoardDefinition
} from "./boards";
import { vaultFolderPaths } from "./folder-scope";
import { PROJECT_COLORS, projectColorName } from "./project-properties";
import { cloneTaskFilters } from "./task-filters";
import type { BoardColumn, BoardDefinition, TaskFilter } from "./types";

interface EditableColumn {
  slug: string;
  slugTouched: boolean;
  name: string;
  color: string;
  wipLimit: string;
  terminal: boolean;
  visible: boolean;
}

/**
 * Create or edit a user-defined board.
 * Board definitions live in plugin settings; task column assignments live on task lines as `#<prefix>/<slug>`.
 */
export class BoardEditorModal extends Modal {
  private name: string;
  private tagPrefix: string;
  private exclusive: boolean;
  private hideEmpty: boolean;
  private completeOnTerminal: boolean;
  private layout: "kanban" | "list" | "calendar";
  private selectedFolders: Set<string>;
  private otherFilters: TaskFilter[];
  private columns: EditableColumn[];
  private errorEl?: HTMLElement;

  constructor(
    app: App,
    private readonly plugin: TaskManagerPlugin,
    private readonly existing?: BoardDefinition
  ) {
    super(app);
    this.name = existing?.name ?? "";
    this.tagPrefix = existing?.tagPrefix ?? DEFAULT_BOARD_TAG_PREFIX;
    this.exclusive = existing?.exclusive !== false;
    this.hideEmpty = existing?.hideEmpty === true;
    this.completeOnTerminal = existing?.completeOnTerminal === true;
    this.layout = existing?.layout ?? "kanban";
    const existingFilters = cloneTaskFilters(existing?.filter ?? []);
    const folderFilter = existingFilters.find(f => f.property === "folder" && f.operator === "is" && !f.conditions?.length);
    this.selectedFolders = new Set(folderFilter?.values ?? []);
    this.otherFilters = folderFilter ? existingFilters.filter(f => f !== folderFilter) : existingFilters;
    const visibleSet = existing?.visibleColumns?.length ? new Set(existing.visibleColumns.map(normalizeColumnSlug)) : undefined;
    this.columns = existing
      ? orderedBoardColumns(existing).map(col => ({
        slug: col.slug,
        slugTouched: true,
        name: col.name,
        color: col.color ?? "",
        wipLimit: col.wipLimit !== undefined ? String(col.wipLimit) : "",
        terminal: col.terminal === true,
        visible: visibleSet ? visibleSet.has(normalizeColumnSlug(col.slug)) : true
      }))
      : [
        { slug: "todo", slugTouched: false, name: "To Do", color: "gray", wipLimit: "", terminal: false, visible: true },
        { slug: "doing", slugTouched: false, name: "Doing", color: "blue", wipLimit: "", terminal: false, visible: true },
        { slug: "done", slugTouched: false, name: "Done", color: "green", wipLimit: "", terminal: true, visible: true }
      ];
  }

  onOpen(): void {
    this.modalEl.addClass("tm-board-editor-modal");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.existing ? `Edit board “${this.existing.name}”` : "Create board" });

    new Setting(contentEl)
      .setName("Board name")
      .addText(text => text.setPlaceholder("Work board").setValue(this.name).onChange(v => { this.name = v; }));

    new Setting(contentEl)
      .setName("Tag prefix")
      .setDesc("Reserved namespace written on task lines as #<prefix>/<slug> (default: col). Never written to frontmatter.")
      .addText(text => text.setPlaceholder(DEFAULT_BOARD_TAG_PREFIX).setValue(this.tagPrefix).onChange(v => { this.tagPrefix = v; }));

    new Setting(contentEl)
      .setName("One column tag per task")
      .setDesc("When enabled, moving a card replaces any other tag in this board's prefix.")
      .addToggle(toggle => toggle.setValue(this.exclusive).onChange(v => { this.exclusive = v; }));

    new Setting(contentEl)
      .setName("Hide empty columns")
      .addToggle(toggle => toggle.setValue(this.hideEmpty).onChange(v => { this.hideEmpty = v; }));

    new Setting(contentEl)
      .setName("Default layout")
      .addDropdown(dropdown => dropdown
        .addOption("kanban", "Board")
        .addOption("list", "List")
        .addOption("calendar", "Calendar")
        .setValue(this.layout)
        .onChange(v => { this.layout = v === "list" || v === "calendar" ? v : "kanban"; }));

    new Setting(contentEl)
      .setName("Complete tasks moved to terminal columns")
      .setDesc("Off by default: columns are not statuses. Enable only if dropping a task into a terminal column should also check it off.")
      .addToggle(toggle => toggle.setValue(this.completeOnTerminal).onChange(v => { this.completeOnTerminal = v; }));

    // Optional folder scope autocomplete picker
    const folders = vaultFolderPaths(this.app, this.plugin.index.allTasks());
    if (folders.length || this.selectedFolders.size) {
      const folderHeading = contentEl.createDiv({ cls: "tm-board-section-head" });
      folderHeading.createEl("h3", { text: "Folder scope (optional)" });
      const folderBox = contentEl.createDiv({ cls: "tm-board-folders" });
      const search = folderBox.createEl("input", { type: "text", cls: "tm-options-input", attr: { placeholder: "Filter folders…", "aria-label": "Filter folders" } });
      const list = folderBox.createDiv({ cls: "tm-folder-choices" });
      const allFolders = [...new Set([...folders, ...this.selectedFolders])].sort((a, b) => a.localeCompare(b));
      const renderFolders = (): void => {
        list.empty();
        const q = search.value.trim().toLowerCase();
        for (const folder of allFolders) {
          if (q && !folder.toLowerCase().includes(q)) continue;
          const label = list.createEl("label");
          const check = label.createEl("input", { type: "checkbox" });
          check.checked = this.selectedFolders.has(folder);
          label.createSpan({ text: folder });
          check.addEventListener("change", () => {
            if (check.checked) this.selectedFolders.add(folder);
            else this.selectedFolders.delete(folder);
          });
        }
      };
      search.addEventListener("input", renderFolders);
      renderFolders();
    }

    const colHeader = contentEl.createDiv({ cls: "tm-board-section-head" });
    colHeader.createEl("h3", { text: "Columns" });
    const addColBtn = colHeader.createEl("button", { text: "Add column", attr: { type: "button" } });

    const columnsHost = contentEl.createDiv({ cls: "tm-board-columns-editor" });
    const renderColumns = (): void => {
      columnsHost.empty();
      this.columns.forEach((col, index) => {
        const row = columnsHost.createDiv({ cls: "tm-board-col-row" });

        const orderControls = row.createDiv({ cls: "tm-board-col-order" });
        const up = orderControls.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Move column up" } });
        setIcon(up, "chevron-up");
        up.disabled = index === 0;
        up.addEventListener("click", () => {
          if (index === 0) return;
          [this.columns[index - 1], this.columns[index]] = [this.columns[index], this.columns[index - 1]];
          renderColumns();
        });
        const down = orderControls.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Move column down" } });
        setIcon(down, "chevron-down");
        down.disabled = index === this.columns.length - 1;
        down.addEventListener("click", () => {
          if (index >= this.columns.length - 1) return;
          [this.columns[index + 1], this.columns[index]] = [this.columns[index], this.columns[index + 1]];
          renderColumns();
        });

        const nameInput = row.createEl("input", { type: "text", cls: "tm-board-col-name", attr: { placeholder: "Column name", "aria-label": "Column name" } });
        nameInput.value = col.name;

        const slugInput = row.createEl("input", { type: "text", cls: "tm-board-col-slug", attr: { placeholder: "slug", "aria-label": "Column slug" } });
        slugInput.value = col.slug;

        nameInput.addEventListener("input", () => {
          col.name = nameInput.value;
          if (!col.slugTouched) {
            col.slug = normalizeColumnSlug(col.name);
            slugInput.value = col.slug;
          }
        });
        slugInput.addEventListener("input", () => {
          col.slugTouched = true;
          col.slug = slugInput.value;
        });

        const colorSelect = row.createEl("select", { cls: "tm-board-col-color", attr: { "aria-label": "Column colour" } });
        colorSelect.createEl("option", { value: "", text: "No colour" });
        for (const color of PROJECT_COLORS) colorSelect.createEl("option", { value: color, text: color });
        if (col.color && !(PROJECT_COLORS as readonly string[]).includes(col.color)) {
          colorSelect.createEl("option", { value: col.color, text: col.color });
        }
        colorSelect.value = col.color;
        colorSelect.addEventListener("change", () => { col.color = colorSelect.value; });

        const wipInput = row.createEl("input", { type: "number", cls: "tm-board-col-wip", attr: { min: "1", step: "1", placeholder: "WIP", title: "Optional soft WIP limit", "aria-label": "WIP limit" } });
        wipInput.value = col.wipLimit;
        wipInput.addEventListener("input", () => { col.wipLimit = wipInput.value; });

        const termLabel = row.createEl("label", { cls: "tm-board-col-flag", attr: { title: "Mark column as terminal (styling only unless completion opt-in is enabled)" } });
        const termCheck = termLabel.createEl("input", { type: "checkbox" });
        termCheck.checked = col.terminal;
        termLabel.createSpan({ text: "End" });
        termCheck.addEventListener("change", () => { col.terminal = termCheck.checked; });

        const visLabel = row.createEl("label", { cls: "tm-board-col-flag", attr: { title: "Show column on board" } });
        const visCheck = visLabel.createEl("input", { type: "checkbox" });
        visCheck.checked = col.visible;
        visLabel.createSpan({ text: "Show" });
        visCheck.addEventListener("change", () => { col.visible = visCheck.checked; });

        const remove = row.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Remove column" } });
        setIcon(remove, "trash-2");
        remove.addEventListener("click", () => {
          this.columns.splice(index, 1);
          renderColumns();
        });
      });
    };
    addColBtn.addEventListener("click", () => {
      this.columns.push({ slug: "", slugTouched: false, name: "", color: "", wipLimit: "", terminal: false, visible: true });
      renderColumns();
    });
    renderColumns();

    this.errorEl = contentEl.createDiv({ cls: "tm-editor-error", attr: { role: "alert" } });

    const footer = contentEl.createDiv({ cls: "tm-board-editor-actions" });
    const cancel = footer.createEl("button", { text: "Cancel", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const save = footer.createEl("button", { cls: "mod-cta", text: this.existing ? "Save board" : "Create board", attr: { type: "button" } });
    save.addEventListener("click", () => { void this.submit(); });
  }

  private async submit(): Promise<void> {
    const id = this.existing?.id ?? crypto.randomUUID();
    const columns: BoardColumn[] = this.columns.map((col, index) => {
      const wip = col.wipLimit.trim() ? Number(col.wipLimit.trim()) : undefined;
      const color = col.color.trim() ? (projectColorName(col.color) ?? col.color.trim()) : undefined;
      return {
        slug: col.slug.trim(),
        name: col.name.trim(),
        ...(color ? { color } : {}),
        order: index,
        ...(wip !== undefined ? { wipLimit: wip } : {}),
        ...(col.terminal ? { terminal: true } : {})
      };
    });

    const userTags = this.plugin.index.tagSummaries().map(tag => tag.name);
    const error = validateBoardDefinition(
      { id, name: this.name, tagPrefix: this.tagPrefix, columns },
      userTags,
      this.plugin.settings.boards ?? []
    );
    if (error) {
      this.errorEl?.setText(error);
      return;
    }

    const normalizedColumns = columns.map((col, index) => ({
      ...col,
      slug: normalizeColumnSlug(col.slug),
      order: index
    }));
    const hiddenAny = this.columns.some(col => !col.visible);
    const visibleColumns = hiddenAny
      ? this.columns.filter(col => col.visible).map(col => normalizeColumnSlug(col.slug)).filter(Boolean)
      : undefined;

    const folderFilters: TaskFilter[] = this.selectedFolders.size
      ? [{ property: "folder", operator: "is", values: [...this.selectedFolders] }]
      : [];
    const combinedFilters = [...folderFilters, ...this.otherFilters];

    const definition: BoardDefinition = {
      id,
      name: this.name.trim(),
      columns: normalizedColumns,
      tagPrefix: normalizeBoardPrefix(this.tagPrefix),
      exclusive: this.exclusive,
      ...(visibleColumns?.length ? { visibleColumns } : {}),
      hideEmpty: this.hideEmpty,
      ...(combinedFilters.length ? { filter: combinedFilters } : {}),
      ...(this.existing?.sort ? { sort: this.existing.sort } : {}),
      ...(this.existing?.descending ? { descending: true } : {}),
      grouping: this.existing?.grouping ?? "column",
      layout: this.layout,
      ...(this.completeOnTerminal ? { completeOnTerminal: true } : {})
    };

    try {
      const saved = await this.plugin.saveBoard(definition);
      this.close();
      if (!this.existing) await this.plugin.openTaskView({ mode: "boards", boardId: saved.id });
    } catch (cause) {
      this.errorEl?.setText(cause instanceof Error ? cause.message : "Could not save the board.");
    }
  }
}

/** Lists all configured boards with Create, Open, Edit, Delete, and Repair board tags actions. */
export class BoardManagerModal extends Modal {
  constructor(app: App, private readonly plugin: TaskManagerPlugin) {
    super(app);
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Manage boards" });
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Boards organise tasks into named columns stored on each task line as reserved tags (default #col/<slug>). Notes keep their headings and order."
    });

    const boards = this.plugin.settings.boards ?? [];
    if (!boards.length) {
      contentEl.createDiv({ cls: "tm-empty", text: "No boards configured yet." });
    }
    for (const board of boards) {
      new Setting(contentEl)
        .setName(board.name)
        .setDesc(`${board.columns.length} columns · #${board.tagPrefix}/*`)
        .addButton(btn => btn.setButtonText("Open").onClick(() => {
          this.close();
          void this.plugin.openTaskView({ mode: "boards", boardId: board.id }).catch(err => new Notice(String(err)));
        }))
        .addButton(btn => btn.setButtonText("Edit").onClick(() => {
          this.close();
          this.plugin.openBoardEditor(board);
        }))
        .addButton(btn => btn.setWarning().setButtonText("Delete").onClick(async () => {
          await this.plugin.deleteBoard(board.id);
          this.render();
        }));
    }

    const actions = contentEl.createDiv({ cls: "tm-board-editor-actions" });
    const repair = actions.createEl("button", { text: "Repair board tags", attr: { type: "button" } });
    repair.addEventListener("click", () => { this.close(); void this.plugin.repairBoardTags(); });
    const create = actions.createEl("button", { cls: "mod-cta", text: "New board", attr: { type: "button" } });
    create.addEventListener("click", () => { this.close(); this.plugin.openBoardEditor(); });
  }
}
