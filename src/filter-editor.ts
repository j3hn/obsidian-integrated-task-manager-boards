import { filterOperators, PRIORITY_FILTER_VALUES, propertyLabel, propertyValue, type TASK_PROPERTIES } from "./task-properties";
import { columnChoices } from "./boards";
import { folderDisplayLabel, THIS_FOLDER_TOKEN } from "./folder-scope";
import { STATUS_LABELS, TASK_STATUSES } from "./task-status";
import type { FilterOperator, Task, TaskFilter } from "./types";

export interface FilterEditorOptions {
  folders?: () => string[];
  hasSourceNote?: () => boolean;
  boardId?: () => string | undefined;
}

type Clause = { operator: FilterOperator | ""; values: string[]; join: "and" | "or" };
const complete = (clause: Clause): boolean => Boolean(clause.operator && (
  clause.operator === "has" || clause.operator === "missing" ||
  (clause.values[0]?.trim() && (clause.operator !== "between" || clause.values[1]?.trim()))
));

export function renderPropertyFilter(container: HTMLElement, property: typeof TASK_PROPERTIES[number], initial: TaskFilter | undefined,
  tasks: Task[] | (() => Task[]), onChange: (filter: TaskFilter | undefined) => void, options: FilterEditorOptions = {}): void {
  const clauses: Clause[] = [{ operator: initial?.operator ?? "", values: [...initial?.values ?? []], join: "and" },
    ...(initial?.conditions ?? []).map(condition => ({ ...condition, values: [...condition.values] }))];
  const apply = (): void => {
    const valid: Clause[] = [];
    for (const clause of clauses) { if (!complete(clause)) break; valid.push(clause); }
    const first = valid.shift();
    onChange(first ? { property: property.key, operator: first.operator as FilterOperator, values: [...first.values],
      ...(valid.length ? { conditions: valid.map(clause => ({ join: clause.join, operator: clause.operator as FilterOperator, values: [...clause.values] })) } : {}) } : undefined);
  };
  const syncControls: Array<() => void> = [];
  const render = (): void => {
    container.empty();
    syncControls.length = 0;
    clauses.forEach((clause, index) => {
      const row = container.createDiv({ cls: "tm-filter-clause" });
      if (index) {
        const join = row.createEl("select", { cls: "tm-filter-join", attr: { "aria-label": `${property.label} connector ${index}` } });
        join.createEl("option", { value: "and", text: "AND" });
        join.createEl("option", { value: "or", text: "OR" });
        join.value = clause.join;
        join.addEventListener("change", () => { clause.join = join.value === "or" ? "or" : "and"; apply(); });
      }
      const operator = row.createEl("select", { attr: { "aria-label": `${property.label} condition${index ? ` ${index + 1}` : ""}` } });
      operator.createEl("option", { value: "", text: "Any value" });
      for (const [value, text] of filterOperators(property.kind)) operator.createEl("option", { value, text });
      operator.value = clause.operator;
      const inputs = row.createDiv({ cls: "tm-filter-values" });
      if (index) {
        const remove = row.createEl("button", { text: "×", attr: { "aria-label": `Remove ${property.label} condition ${index + 1}` } });
        remove.addEventListener("click", () => { clauses.splice(index, 1); render(); apply(); });
      }
      const add = row.createEl("select", { cls: "tm-filter-join", attr: { "aria-label": `Add ${property.label} condition` } });
      add.createEl("option", { value: "", text: "AND / OR…" });
      add.createEl("option", { value: "and", text: "AND" });
      add.createEl("option", { value: "or", text: "OR" });
      const sync = (): void => { add.hidden = index !== clauses.length - 1 || !clauses.every(complete); };
      syncControls.push(sync);
      add.addEventListener("change", () => {
        if (!add.value) return;
        clauses.push({ join: add.value === "or" ? "or" : "and", operator: "", values: [] });
        render();
      });
      const changed = (): void => { apply(); syncControls.forEach(update => update()); };
      const renderValues = (): void => {
        inputs.empty();
        if (!clause.operator || ["has", "missing"].includes(clause.operator)) return;
        if (property.kind === "folder") {
          const allFolders = options.folders ? options.folders() : [...new Set((typeof tasks === "function" ? tasks() : tasks).map(task => propertyValue(task, "folder")).filter((v): v is string => typeof v === "string" && Boolean(v)))].sort((a, b) => a.localeCompare(b));
          const choices = [
            ...(options.hasSourceNote?.() ? [THIS_FOLDER_TOKEN] : []),
            ...allFolders,
            ...clause.values.filter(v => v && v !== THIS_FOLDER_TOKEN && !allFolders.includes(v))
          ];
          const search = inputs.createEl("input", { type: "text", cls: "tm-options-input tm-folder-search", attr: { placeholder: "Filter folders…", "aria-label": `Search ${property.label.toLowerCase()}s` } });
          const list = inputs.createDiv({ cls: "tm-folder-choices" });
          const renderFolders = (): void => {
            list.empty();
            const q = search.value.trim().toLowerCase();
            const matched = choices.filter(value => !q || folderDisplayLabel(value).toLowerCase().includes(q) || value.toLowerCase().includes(q));
            for (const value of matched) {
              const label = list.createEl("label");
              const check = label.createEl("input", { type: "checkbox" });
              check.checked = clause.values.includes(value);
              label.createSpan({ text: folderDisplayLabel(value) });
              check.addEventListener("change", () => {
                clause.values = check.checked ? [...clause.values, value] : clause.values.filter(item => item !== value);
                changed();
              });
            }
            if (!matched.length) list.createSpan({ cls: "tm-filter-hint", text: "No matching folders" });
          };
          search.addEventListener("input", renderFolders);
          renderFolders();
        } else if (property.kind === "choice") {
          // Older smart lists may hold "Open" or "Completed"; keep them listed so they can be cleared.
          const statuses = TASK_STATUSES.map(status => STATUS_LABELS[status]);
          const boardId = options.boardId?.();
          const choices = property.key === "priority" ? PRIORITY_FILTER_VALUES
            : property.key === "status" ? [...statuses, ...clause.values.filter(value => !statuses.includes(value))]
            : property.key === "column" ? [...new Set([...columnChoices(undefined, boardId).map(c => c.slug), ...clause.values])]
            : [...new Set((typeof tasks === "function" ? tasks() : tasks).map(task => propertyValue(task, property.key)).filter(value => value !== undefined && value !== "").map(String))].sort();
          for (const value of choices) {
            const label = inputs.createEl("label");
            const check = label.createEl("input", { type: "checkbox" });
            check.checked = clause.values.includes(value);
            label.createSpan({ text: propertyLabel(property.key, value, boardId ? { boardId } : undefined) });
            check.addEventListener("change", () => {
              clause.values = check.checked ? [...clause.values, value] : clause.values.filter(item => item !== value); changed();
            });
          }
        } else {
          // Date filters are text inputs so they can hold relative tokens such as today-30 as well as a date.
          const inputType = property.kind === "number" ? "number" : property.kind === "date" ? "text" : property.kind;
          for (let i = 0; i < (clause.operator === "between" ? 2 : 1); i++) {
            const input = inputs.createEl("input", { type: inputType, attr: {
              "aria-label": `${property.label} ${i ? "upper bound" : "value"}${index ? ` ${index + 1}` : ""}`,
              ...(property.kind === "number" ? { min: "0", step: "1", placeholder: "Minutes" }
                : property.kind === "date" ? { placeholder: "YYYY-MM-DD or today-30" } : {})
            } });
            input.value = clause.values[i] ?? "";
            input.addEventListener("input", () => { if (!input.validity.valid) return; clause.values[i] = input.value; changed(); });
          }
          if (property.kind === "number") inputs.createSpan({ text: "Duration in minutes", cls: "tm-filter-hint" });
          else if (property.kind === "date") inputs.createSpan({ text: "Date or today, today-30, today+7", cls: "tm-filter-hint" });
        }
      };
      operator.addEventListener("change", () => { clause.operator = operator.value as Clause["operator"]; clause.values = []; renderValues(); changed(); });
      renderValues(); sync();
    });
  };
  render();
}
