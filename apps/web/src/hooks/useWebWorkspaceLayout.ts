import { defaultCategories, type Category } from "@/lib/web-categories";
import { useCallback, useEffect, useState } from "react";
import type { Notebook } from "@edgeever/shared";
import { MEMO_ID_REMAPPED_EVENT } from "@/lib/sync-events";
import { isNativeDesktopRuntime } from "@/lib/runtime";

export type WebWorkspaceLayout = "columns" | "tree";
export type WebVisit = { id: string; at: number };
type WebWorkspaceState = {
  visits: WebVisit[];
  categories: Category[];
  previousCategories?: unknown;
  layout: WebWorkspaceLayout;
  expandedNotebookIds: string[];
  selectedMemoId: string | null;
  selectedNotebookId: string | null;
};

export const webWorkspaceStorageKey = (scope: string) => `edgeever:web-workspace:${scope}`;

export const readWebWorkspaceState = (scope: string): WebWorkspaceState => {
  const initial: WebWorkspaceState = { layout: "columns", visits: [], categories: defaultCategories, expandedNotebookIds: [], selectedMemoId: null, selectedNotebookId: null };
  if (isNativeDesktopRuntime()) return initial;
  try {
    const value = JSON.parse(window.localStorage.getItem(webWorkspaceStorageKey(scope)) ?? "null");
    if (!value) return initial;
    // An incompatible stored value crashes startup at categories.find. Preserve
    // the original alongside the repaired list without resetting other preferences.
    const valid = Array.isArray(value.categories) && value.categories[0]?.id === "all"
      && value.categories.every((item: Category) => typeof item?.id === "string" && Array.isArray(item.rules));
    if (!valid && value.categories != null) console.warn("EdgeEver: incompatible workspace categories preserved in previousCategories");
    return {
      visits: Array.isArray(value.visits) ? value.visits.filter((item: WebVisit) => typeof item?.id === "string" && Number.isFinite(item.at)) : [],
      categories: valid ? value.categories : defaultCategories,
      previousCategories: valid ? value.previousCategories : value.categories,
      layout: value.layout === "tree" ? "tree" : "columns",
      expandedNotebookIds: Array.isArray(value.expandedNotebookIds) ? value.expandedNotebookIds.filter((id: unknown): id is string => typeof id === "string") : [],
      selectedMemoId: typeof value.selectedMemoId === "string" ? value.selectedMemoId : null,
      selectedNotebookId: typeof value.selectedNotebookId === "string" ? value.selectedNotebookId : null,
    };
  } catch {
    // Follow existing workspace preference handling for restricted storage or invalid persisted JSON.
    return initial;
  }
};

export const getNotebookPath = (notebooks: readonly Notebook[], notebookId: string | null) => {
  const path: Notebook[] = [];
  const seen = new Set<string>();
  let notebook = notebooks.find(item => item.id === notebookId);
  // Imported notebook hierarchies can contain cycles and must not hang navigation.
  while (notebook && !seen.has(notebook.id)) {
    seen.add(notebook.id);
    path.unshift(notebook);
    const parentId = notebook.parentId;
    notebook = notebooks.find(item => item.id === parentId);
  }
  return path;
};

export const recordWebVisit = (visits: WebVisit[], id: string, at: number) =>
  [{ id, at }, ...visits.filter(visit => visit.id !== id)];

export const useWebWorkspaceLayout = (scope: string) => {
  const [initial] = useState(() => readWebWorkspaceState(scope));
  const [layout, setLayout] = useState(initial.layout);
  const [expandedNotebookIds, setExpandedNotebookIds] = useState(() => new Set(initial.expandedNotebookIds));
  const treeLayout = !isNativeDesktopRuntime() && layout === "tree";
  const [visits, setVisits] = useState(initial.visits);
  const [categories, setCategories] = useState(initial.categories);
  const removeVisits = useCallback((ids: string[]) => {
    const removed = new Set(ids);
    setVisits(current => current.filter(visit => !removed.has(visit.id)));
  }, []);
  useEffect(() => {
    if (!treeLayout) return;
    const remap = (event: Event) => {
      const mappings = (event as CustomEvent<ReadonlyMap<string, string>>).detail;
      setVisits(current => current.map(visit => ({ ...visit, id: mappings.get(visit.id) ?? visit.id })));
    };
    window.addEventListener(MEMO_ID_REMAPPED_EVENT, remap);
    return () => window.removeEventListener(MEMO_ID_REMAPPED_EVENT, remap);
  }, [treeLayout]);

  const [drawerOpen, setDrawerOpen] = useState(false);

  const setNotebookOpen = useCallback((id: string, open: boolean) => {
    setExpandedNotebookIds(current => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const revealNotebook = useCallback((notebooks: readonly Notebook[], id: string | null) => {
    setExpandedNotebookIds(current => {
      const path = getNotebookPath(notebooks, id);
      if (path.every(notebook => current.has(notebook.id))) return current;
      return new Set([...current, ...path.map(notebook => notebook.id)]);
    });
  }, []);

  const save = useCallback((selectedMemoId: string | null, selectedNotebookId: string | null) => {
    if (isNativeDesktopRuntime()) return;
    try {
      window.localStorage.setItem(webWorkspaceStorageKey(scope), JSON.stringify({
        layout, visits, categories, previousCategories: initial.previousCategories, expandedNotebookIds: [...expandedNotebookIds], selectedMemoId, selectedNotebookId,
      }));
    } catch {
      // Match existing preference behavior. Restricted storage keeps changes in this session only.
    }
  }, [scope, layout, expandedNotebookIds, visits, categories, initial.previousCategories]);

  return { initial, visits, setVisits, removeVisits, categories, setCategories, layout, setLayout, treeLayout, expandedNotebookIds, setNotebookOpen, revealNotebook, drawerOpen, setDrawerOpen, save };
};
