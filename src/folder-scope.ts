import { TFolder, type App } from "obsidian";
import type { Task, TaskFilter } from "./types";

/** Dynamic token resolving to the folder of the currently active/source note. */
export const THIS_FOLDER_TOKEN = "this folder";

/**
 * Normalise a folder path for prefix matching:
 * - convert backslashes to `/`
 * - strip repeated leading `./`
 * - strip leading and trailing `/`
 * - collapse repeated `//`
 * Returns `""` for the vault root (`""`, `"."`, `"/"`).
 */
export function normalizeFolderPath(value: string): string {
  let path = value.trim().replace(/\\/g, "/");
  path = path.replace(/\/{2,}/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  path = path.replace(/^\/+/, "").replace(/\/+$/, "");
  if (path === ".") return "";
  return path.replace(/\/{2,}/g, "/");
}

/** Parent folder of a note path, normalised (`""` for notes at vault root). */
export function folderOfPath(notePath: string): string {
  const normalized = normalizeFolderPath(notePath);
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? "" : normalized.slice(0, slash);
}

/** Display label for a normalised folder value (`"/"` for vault root, `"This folder"` for token). */
export function folderDisplayLabel(value: string): string {
  if (isThisFolderToken(value)) return "This folder";
  const normalized = normalizeFolderPath(value);
  return normalized || "/";
}

export function isThisFolderToken(value: string): boolean {
  return value.trim().toLowerCase() === THIS_FOLDER_TOKEN;
}

/**
 * Resolve a folder filter value against an optional source note path.
 * Returns `undefined` if `this folder` is used without a source note.
 */
export function resolveFolderValue(value: string, sourcePath?: string): string | undefined {
  if (isThisFolderToken(value)) {
    if (!sourcePath) return undefined;
    return folderOfPath(sourcePath);
  }
  return normalizeFolderPath(value);
}

/**
 * Prefix match a note path against a folder path:
 * - `Notes/Daily` matches `Notes/Daily/2026-12-14.md` and `Notes/Daily/Sub/x.md`
 * - `Notes/Daily` does NOT match `Notes/Daily Archive/x.md` or `Notes/Daily.md`
 * - Vault root (`""` / `"/"`) matches every note in the vault.
 */
export function matchesFolderPrefix(notePath: string, folder: string, sourcePath?: string): boolean {
  const resolved = resolveFolderValue(folder, sourcePath);
  if (resolved === undefined) return false;
  const normPath = normalizeFolderPath(notePath).toLowerCase();
  const normFolder = resolved.toLowerCase();
  if (!normFolder) return true;
  return normPath.startsWith(`${normFolder}/`);
}

/** Whether a filter list includes any active folder condition. */
export function hasFolderFilter(filters?: readonly TaskFilter[]): boolean {
  return Boolean(filters?.some(filter => filter.property === "folder"));
}

/**
 * Collect every folder path in the vault (normalised, sorted), falling back to folders
 * observed in indexed tasks when `vault.getAllLoadedFiles` is unavailable (e.g. unit tests).
 */
export function vaultFolderPaths(app?: App, tasks: readonly Task[] = []): string[] {
  const folders = new Set<string>();
  const loaded = app?.vault?.getAllLoadedFiles?.();
  if (Array.isArray(loaded)) {
    for (const entry of loaded) {
      if (entry instanceof TFolder && !entry.isRoot()) {
        const normalized = normalizeFolderPath(entry.path);
        if (normalized) folders.add(normalized);
      }
    }
  }
  // Also include parent folders of indexed tasks so test doubles without TFolder trees still work.
  for (const task of tasks) {
    let current = folderOfPath(task.path);
    while (current) {
      folders.add(current);
      const slash = current.lastIndexOf("/");
      current = slash < 0 ? "" : current.slice(0, slash);
    }
  }
  return [...folders].sort((a, b) => a.localeCompare(b));
}

/**
 * Resolve a folder name/path against the vault's folder tree (case-insensitive).
 * Returns the canonical folder path when found, `""` for vault root (`/`), or `undefined` when missing.
 */
export function resolveVaultFolder(raw: string, app: App): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === "/" || trimmed === ".") return "";
  const normalized = normalizeFolderPath(trimmed);
  if (!normalized) return undefined;
  const direct = app.vault.getAbstractFileByPath?.(normalized);
  if (direct instanceof TFolder) return normalizeFolderPath(direct.path);
  const lower = normalized.toLowerCase();
  for (const folder of vaultFolderPaths(app)) {
    if (folder.toLowerCase() === lower) return folder;
  }
  return undefined;
}
