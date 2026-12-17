import { lazy, type ComponentType } from "react";

// React.lazy suspends on first render even if a previous import has resolved.
// Reuse the resolved component when startup has already loaded it.
function preloadable<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const preload = () => pending ??= load().then(component => {
    ready = component;
    return component;
  }).catch(error => {
    pending = undefined;
    throw error;
  });
  const fallback = lazy(async () => ({ default: await preload() }));
  return { preload, component: () => ready ?? fallback };
}

export const workspacePane = preloadable(() => import("@/components/WorkspaceApp").then(module => module.WorkspaceApp));
export const textEditorPane = preloadable(() => import("@/components/EditorPane").then(module => module.EditorPane));
export const notebookPane = preloadable(() => import("@/components/NotebookPane").then(module => module.NotebookPane));
