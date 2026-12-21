import { useInfiniteQuery } from "@tanstack/react-query";
import type { EdgeEverRepository } from "@/lib/repository";
import type { MemoSortMode } from "@/lib/app-helpers";
import { CreateMemoMenu } from "./CreateMemoMenu";
import type { ReactNode } from "react";
import { Folder, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getMemoDisplayTitle, type MemoSummary, type Notebook, type NoteCreateKind } from "@edgeever/shared";
import { buildNotebookTree, getNotebookSortComparator, readNotebookSortPreference, type NotebookNode } from "@/lib/app-helpers";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "./ui/dropdown-menu";

type RenderMemos = (notebookId: string, depth: "menu") => ReactNode;
const menuClass = "w-60 max-w-[100vw] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-xl";

const BreadcrumbLevel = ({ nodes, path, parent, renderMemos }: {
  nodes: NotebookNode[];
  path: Notebook[];
  parent?: Notebook;
  renderMemos: RenderMemos;
}) => (
  <>
    {nodes.map(node => (
      <DropdownMenuSub key={node.id}>
        <DropdownMenuSubTrigger className={cn("gap-2 rounded-md", path.some(item => item.id === node.id) && "edgeever-workspace-selection")}>
          <Folder className="h-4 w-4 shrink-0 text-slate-500" />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className={menuClass}>
          <BreadcrumbLevel nodes={node.children} path={path} parent={node} renderMemos={renderMemos} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ))}
    {parent && renderMemos(parent.id, "menu")}
  </>
);

// Resolve the clicked segment's siblings only while its menu is mounted.
const BreadcrumbMenu = ({ notebooks, path, index, renderMemos }: {
  notebooks: Notebook[];
  path: Notebook[];
  index: number;
  renderMemos: RenderMemos;
}) => {
  const { t } = useTranslation();
  let nodes = buildNotebookTree(notebooks, getNotebookSortComparator(readNotebookSortPreference()));
  for (const ancestor of path.slice(0, index)) {
    const parent = nodes.find(node => node.id === ancestor.id);
    // A cycle in an imported path has no root in the notebook tree.
    if (!parent) return <div role="alert" className="p-2 text-xs text-rose-700">{t("memoList.retry")}</div>;
    nodes = parent.children;
  }
  return <BreadcrumbLevel nodes={nodes} path={path} parent={path[index - 1]} renderMemos={renderMemos} />;
};

const getNotebookPath = (notebooks: readonly Notebook[], notebookId: string | null) => {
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

type NotebookMenuProps = {
  repository: EdgeEverRepository;
  sort: MemoSortMode;
  notebookId: string;
  onOpen: (memo: MemoSummary) => void;
};

function NotebookMenu({ repository, sort, notebookId, onOpen }: NotebookMenuProps) {
  const { t } = useTranslation();
  const query = useInfiniteQuery({
    queryKey: ["memos", "notebook", notebookId, "", "all", sort, [notebookId], null, "breadcrumbs"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => repository.listMemos({
      notebookId, notebookIds: [notebookId], filter: "all", sort, includeTotal: false,
      cursor: pageParam, offset: Number(pageParam) || 0,
    }),
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  return <>
    {query.data?.pages.flatMap(page => page.memos).map(note => (
      <DropdownMenuItem key={note.id} onSelect={() => onOpen(note)}>
        <span className="truncate">{getMemoDisplayTitle(note.title, t("common.untitledMemo"))}</span>
      </DropdownMenuItem>
    ))}
    {(query.hasNextPage || query.isError || query.isPending) && (
      <DropdownMenuItem disabled={query.isFetching} onSelect={event => {
        event.preventDefault();
        if (query.isError && !query.data) void query.refetch();
        else void query.fetchNextPage();
      }}>
        {t(query.isError ? "memoList.retry" : query.isFetching ? "memoList.loadingMore" : "memoList.more")}
      </DropdownMenuItem>
    )}
  </>;
}

export function WebWorkspaceToolbar({ notebooks, notebookId, title, onCreate, ...menu }: Omit<NotebookMenuProps, "notebookId"> & {
  notebooks: Notebook[];
  notebookId: string | null;
  title?: string | null;
  onCreate?: (kind?: NoteCreateKind) => void;
}) {
  const { t } = useTranslation();
  const path = getNotebookPath(notebooks, notebookId);
  const labels = path.map(item => item.name);
  if (title !== undefined) labels.push(getMemoDisplayTitle(title, t("common.untitledMemo")));
  return (
    <header data-web-workspace-toolbar className="flex h-10 min-w-0 shrink-0 items-center gap-1 px-3">
      <nav aria-label={t("notebookPane.notebooks")} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-xs">
        {labels.map((label, index) => (
          <span key={path[index]?.id ?? "memo"} className="flex min-w-0 items-center gap-1">
            {index > 0 && <span aria-hidden="true">/</span>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="truncate rounded-md px-1.5 py-1 hover:bg-workspace-hover">{label}</button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={menuClass}>
                <BreadcrumbMenu notebooks={notebooks} path={path} index={index}
                  renderMemos={id => <NotebookMenu {...menu} notebookId={id} />} />
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        ))}
      </nav>
      {onCreate && <CreateMemoMenu onCreateMemo={onCreate}>
        <Button size="icon" variant="ghost" aria-label={t("notebookPane.newMemo")}><Plus className="size-4" /></Button>
      </CreateMemoMenu>}
    </header>
  );
}
