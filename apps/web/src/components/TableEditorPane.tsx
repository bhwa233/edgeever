import { TeableCanvasTableGrid } from "./TeableCanvasTableGrid";
import { useTableViewportLoader } from "@/hooks/useTableViewportLoader";
import { tableSyncBase } from "@/lib/table-sync";
import { liveQuery } from "dexie";
import { localDb } from "@/lib/local-db";
import { advanceStructuredMemoSyncBase, retainNewerStructuredMemoSyncBase } from "@/lib/structured-memo-sync";
import { MEMO_SYNC_ACKNOWLEDGED_EVENT, SYNC_QUEUE_CHANGED_EVENT } from "@/lib/sync-events";
import { AI_ASSISTANT_LAUNCHER_POSITION } from "@/lib/ai-assistant-launcher";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronLeft, Copy, Download, Form, Paperclip, Plus, RefreshCw, Sparkles, Table2, Undo2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  addTableField,
  addTableRecord,
  tableFormFields,
  applyTableView,
  buildTableDocumentMarkdown,
  createTableId,
  markdownToDoc,
  parseTableDocument,
  getTableViews,
  isTableAttachment,
  saveTableViews,
  listTableAttachmentResourceIds,
  SHARED_TABLE_RECORD_LIMIT,
  TABLE_ATTACHMENT_LIMIT,
  TABLE_FIELD_LIMIT,
  TABLE_RECORD_LIMIT,
  tableAttachmentUrl,
  tableDocumentToCsv,
  updateTableCell,
  type MemoDetail,
  type Notebook,
  type TableAttachment,
  type TableCellValue,
  type TableDocument,
  type TableField,
  type TableRecord,
} from "@edgeever/shared";
import { AiSidebar, readAiSidebarOpen, writeAiSidebarOpen } from "@/components/ai-sidebar/AiSidebar";
import { AiSidebarErrorBoundary } from "@/components/ai-sidebar/AiSidebarErrorBoundary";
import { IconTooltip } from "@/components/editor/EditorPaneChrome";
import { MemoTitleInput } from "@/components/MemoTitleInput";
import { TableFormDialog } from "@/components/dialogs/TableFormDialog";
import { TableViewControls } from "@/components/TableViewControls";
import { TableLayout } from "@/components/TableLayout";
import { TableCalculations } from "@/components/TableCalculations";
import { tableDisplayRecord, parseTableDocumentJson } from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, getConfiguredDesktopApiBaseUrl } from "@/lib/api";
import { acknowledgeTableUploads } from "@/lib/table-upload-lifecycle";
import { copyImageUrlToClipboard } from "@/lib/clipboard";
import { toDesktopResourceDownloadUrl, toDesktopResourceUrl } from "@/lib/desktop-resources";
import { EDITOR_LOCAL_SAVE_DELAY_MS, formatShortcutBinding, getNotebookMoveOptions, type ShortcutSettings } from "@/lib/app-helpers";
import { createLocalEditSession } from "@/components/editor/editor-pane-helpers";
import { isLocalMemoId } from "@/lib/local-mirror";
import type { EdgeEverRepository } from "@/lib/repository";

type TableEditorPaneProps = {
  scope: string;
  memo: MemoDetail;
  notebooks: Notebook[];
  repository: EdgeEverRepository;
  readOnly: boolean;
  onBackToList: () => void;
  onSaved: (memo: MemoDetail) => Promise<void>;
  aiAssistantOpenToken: number;
  shortcutSettings: ShortcutSettings;
  companionAvailable: boolean;
  beforeCompanionApply?: () => Promise<void>;
  onCompanionNotesChanged?: () => Promise<void>;
  onOpenCompanionNote?: (id: string, notebookId: string) => void;
};

type AttachmentUploadState = "uploading" | { error: string };
const attachmentUploadKey = (recordId: string, fieldId: string) => JSON.stringify([recordId, fieldId]);

type TableDraft = { title: string; document: TableDocument };

const markdownCache = new WeakMap<TableDocument, ReturnType<typeof buildTableDocumentMarkdown>>();
const markdownFor = (document: TableDocument) => {
  const cached = markdownCache.get(document);
  if (cached) return cached;
  const rendered = buildTableDocumentMarkdown(document);
  markdownCache.set(document, rendered);
  return rendered;
};
const isSameDraft = (left: TableDraft | null, right: TableDraft) =>
  left?.title === right.title && (left.document === right.document
    || markdownFor(left.document).markdown === markdownFor(right.document).markdown);

const viewSelectionKey = (id: string) => `edgeever.table-view.v1:${id}`;
const readTableViewSelection = (id: string) => {
  try { return window.localStorage.getItem(viewSelectionKey(id)); } catch { return null; }
};

const attachmentItems = (value: TableCellValue): TableAttachment[] =>
  Array.isArray(value) ? value.filter(isTableAttachment) : [];

const isImageAttachment = (item: TableAttachment) => item.mimeType.toLowerCase().startsWith("image/");

const downloadTableAttachment = (href: string, filename: string) => {
  const anchor = document.createElement("a");
  anchor.href = toDesktopResourceDownloadUrl(href, filename);
  anchor.download = filename;
  anchor.rel = "noreferrer";
  anchor.click();
};

const AttachmentCell = ({
  field,
  record,
  memoId,
  readOnly,
  repository,
  onAdd,
  onRemove,
  onUploaded,
  uploadState,
  onUploadState,
}: {
  field: TableField;
  record: TableRecord;
  memoId: string;
  readOnly: boolean;
  repository: EdgeEverRepository;
  onAdd: (attachment: TableAttachment) => boolean;
  onRemove: (resourceId: string) => void;
  onUploaded: (resourceId: string) => void;
  uploadState: AttachmentUploadState | undefined;
  onUploadState: (state: AttachmentUploadState | undefined) => void;
}) => {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number | null>(null);
  const uploading = uploadState === "uploading";
  const uploadError = typeof uploadState === "object" ? uploadState.error : null;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const items = attachmentItems(record.cells[field.id] ?? null);
  const limitReached = items.length >= TABLE_ATTACHMENT_LIMIT;

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  const copyImage = async (href: string, resourceId: string) => {
    setCopyError(null);
    const copied = await copyImageUrlToClipboard(href);
    if (!copied) {
      setCopiedId(null);
      setCopyError(t("structuredTable.copyImageFailed"));
      return;
    }
    setCopiedId(resourceId);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      setCopiedId((current) => current === resourceId ? null : current);
    }, 2000);
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length || readOnly || uploading) return;
    onUploadState("uploading");
    try {
      for (const file of files) {
        const { resource } = await repository.uploadMemoResource(memoId, file);
        const added = onAdd({
          resourceId: resource.id,
          filename: resource.filename || file.name,
          mimeType: resource.mimeType || file.type,
          byteSize: resource.byteSize ?? file.size,
        });
        if (!added) {
          void repository.deleteResource(resource.id).catch(() => undefined);
          break;
        }
        onUploaded(resource.id);
      }
      onUploadState(undefined);
    } catch (error) {
      onUploadState({ error: error instanceof Error ? error.message : t("structuredTable.saveError") });
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1 px-2">
      {items.map((item) => {
        const href = toDesktopResourceUrl(tableAttachmentUrl(item.resourceId));
        const image = isImageAttachment(item);
        const openLabel = t("structuredTable.openAttachment", { name: item.filename });
        const copied = copiedId === item.resourceId;
        return (
          <div key={item.resourceId} className="group/attachment flex items-center gap-1">
            {image ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="h-8 w-8 shrink-0 overflow-hidden rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                    aria-label={openLabel}
                  >
                    <img src={href} alt="" className="h-full w-full object-cover" />
                  </a>
                </TooltipTrigger>
                <TooltipContent>{openLabel}</TooltipContent>
              </Tooltip>
            ) : (
              <>
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <a href={href} className="min-w-0 flex-1 truncate text-sm text-slate-800 underline-offset-2 hover:underline" target="_blank" rel="noreferrer">{item.filename}</a>
              </>
            )}
            <div className="hidden items-center gap-1 group-hover/attachment:flex group-focus-within/attachment:flex">
              {image ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={copied ? t("structuredTable.imageCopied") : t("structuredTable.copyImage")}
                      onClick={() => { void copyImage(href, item.resourceId); }}
                    >
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{copied ? t("structuredTable.imageCopied") : t("structuredTable.copyImage")}</TooltipContent>
                </Tooltip>
              ) : null}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={t("structuredTable.downloadAttachment", { name: item.filename })}
                    onClick={() => downloadTableAttachment(href, item.filename)}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("structuredTable.downloadAttachment", { name: item.filename })}</TooltipContent>
              </Tooltip>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={t("structuredTable.removeAttachment", { name: item.filename })}
              disabled={readOnly}
              onClick={() => onRemove(item.resourceId)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        );
      })}
      <input
        ref={inputRef}
        type="file"
        multiple
        className="sr-only"
        aria-label={t("structuredTable.addAttachment")}
        disabled={readOnly || uploading || limitReached}
        onChange={(event) => { void uploadFiles(event.target.files); }}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 justify-start px-0 text-xs"
        disabled={readOnly || uploading || limitReached}
        aria-label={limitReached ? t("structuredTable.attachmentLimit") : t("structuredTable.addAttachment")}
        onClick={() => inputRef.current?.click()}
      >
        <Plus className="h-3.5 w-3.5" />
        {uploading ? t("structuredTable.uploading") : limitReached ? t("structuredTable.attachmentLimit") : t("structuredTable.addAttachment")}
      </Button>
      {uploadError ? <p className="text-xs text-rose-600">{uploadError}</p> : null}
      {copyError ? <p className="text-xs text-rose-600" role="alert">{copyError}</p> : null}
    </div>
  );
};

export const TableEditorPane = ({
  scope,
  memo,
  notebooks,
  repository,
  readOnly: locked,
  onBackToList,
  onSaved,
  aiAssistantOpenToken,
  shortcutSettings,
  companionAvailable,
  beforeCompanionApply,
  onCompanionNotesChanged,
  onOpenCompanionNote,
}: TableEditorPaneProps) => {
  const { t } = useTranslation();
  const [webConflict, setWebConflict] = useState<TableDocument | null>(null);
  const desktop = !!window.edgeeverDesktop?.isAvailable;
  const desktopConflict = useQuery({
    queryKey: ["desktop-table-conflict", memo.id],
    enabled: desktop && !locked,
    queryFn: async () => {
      const { getDesktopSyncIssues } = await import("@/lib/desktop-sync");
      const { items } = await getDesktopSyncIssues();
      const item = items.find(entry => entry.entityId === memo.id && entry.kind === "memo.update" && entry.status === "conflict");
      if (!item) return null;
      const { contentMarkdown } = item.payload;
      const draft = typeof contentMarkdown === "string" ? parseTableDocument(contentMarkdown) : null;
      if (!draft) throw new Error(t("structuredTable.unreadable"));
      return draft;
    },
  });
  const conflict = desktop ? desktopConflict.data : webConflict;
  const refreshConflict = desktopConflict.refetch;
  const [adopting, setAdopting] = useState(false);
  useEffect(() => {
    if (locked) return;
    if (desktop) {
      const refresh = () => { void refreshConflict(); };
      window.addEventListener("edgeever:sync-completed", refresh);
      window.addEventListener(SYNC_QUEUE_CHANGED_EVENT, refresh);
      return () => {
        window.removeEventListener("edgeever:sync-completed", refresh);
        window.removeEventListener(SYNC_QUEUE_CHANGED_EVENT, refresh);
      };
    }
    const subscription = liveQuery(() => localDb.syncQueue.get(`memo.update:${memo.id}`)).subscribe(item => {
      setWebConflict(item?.status === "conflict" && item.kind === "memo.update" && "contentMarkdown" in item.payload
        && typeof item.payload.contentMarkdown === "string" ? parseTableDocument(item.payload.contentMarkdown) : null);
    });
    return () => subscription.unsubscribe();
  }, [desktop, locked, memo.id, refreshConflict]);
  const readOnly = locked || !!conflict || adopting || (desktop && (desktopConflict.isPending || desktopConflict.isError));
  const parsed = useMemo(() => conflict ?? parseTableDocument(memo.contentMarkdown), [conflict, memo.contentMarkdown]);
  const [title, setTitle] = useState(memo.title ?? "");
  const [document, setDocument] = useState<TableDocument | null>(parsed);
  const [selectedViewId, setSelectedViewId] = useState(() => readTableViewSelection(memo.id));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [undoDocument, setUndoDocument] = useState<TableDocument | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [aiAssistantOpen, setAiAssistantOpenState] = useState(readAiSidebarOpen);
  const setAiSidebarOpen = useCallback((open: boolean) => {
    setAiAssistantOpenState(open);
    writeAiSidebarOpen(open);
  }, []);
  const handledAiAssistantOpenTokenRef = useRef(aiAssistantOpenToken);
  const notebookOptions = useMemo(() => getNotebookMoveOptions(notebooks), [notebooks]);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const formQuery = useQuery({
    queryKey: ["table-form", memo.id],
    queryFn: () => api.getTableForm(memo.id),
    enabled: !readOnly && !isLocalMemoId(memo.id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const formAccepting = formQuery.data?.form?.enabled === true;
  const workspaceTablesQuery = useQuery({
    queryKey: ["workspace-structured-tables", scope],
    queryFn: async () => {
      const response = await repository.listMemos({ limit: 200 });
      return response.memos
        .filter((item) => item.structuredTable)
        .map((item) => ({ id: item.id, title: item.title?.trim() || t("structuredTable.name") }));
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const availableTables = useMemo(() => {
    const items = workspaceTablesQuery.data ?? [];
    if (items.some((item) => item.id === memo.id)) return items;
    return [{ id: memo.id, title: title.trim() || t("structuredTable.name") }, ...items];
  }, [workspaceTablesQuery.data, memo.id, title, t]);

  const [loadedTargetTables, setLoadedTargetTables] = useState<Map<string, TableDocument>>(() => new Map());
  const loadingTargetIdsRef = useRef(new Set<string>());
  const ensureTargetTable = useCallback(
    (targetMemoId: string) => {
      if (!targetMemoId || targetMemoId === memo.id) return;
      if (loadedTargetTables.has(targetMemoId) || loadingTargetIdsRef.current.has(targetMemoId)) return;
      loadingTargetIdsRef.current.add(targetMemoId);
      void repository
        .getMemo(targetMemoId)
        .then(({ memo: targetMemo }) => {
          const parsedTarget = parseTableDocument(targetMemo.contentMarkdown);
          if (!parsedTarget) return;
          setLoadedTargetTables((current) => {
            const next = new Map(current);
            next.set(targetMemoId, parsedTarget);
            return next;
          });
        })
        .catch(() => undefined)
        .finally(() => {
          loadingTargetIdsRef.current.delete(targetMemoId);
        });
    },
    [loadedTargetTables, memo.id, repository],
  );

  useEffect(() => {
    if (!document) return;
    for (const field of document.fields) {
      if (field.type === "relation" && field.relation?.targetMemoId) {
        ensureTargetTable(field.relation.targetMemoId);
      }
    }
  }, [document, ensureTargetTable]);

  const targetTablesByMemoId = useMemo(() => {
    const next = new Map(loadedTargetTables);
    if (document) next.set(memo.id, document);
    return next;
  }, [loadedTargetTables, document, memo.id]);
  const memoRef = useRef(memo);
  const acknowledgedMemoRef = useRef<MemoDetail | null>(null);
  const titleRef = useRef(title);
  const documentRef = useRef(document);
  const pendingUploadIdsRef = useRef(new Set<string>());
  const [attachmentUploads, setAttachmentUploads] = useState<Map<string, AttachmentUploadState>>(() => new Map());
  const savingRef = useRef(false);
  const savedDraftRef = useRef<TableDraft | null>(parsed ? { title: memo.title ?? "", document: parsed } : null);
  const saveRef = useRef<() => void>(() => undefined);
  titleRef.current = title;
  documentRef.current = document;

  useEffect(() => {
    const acknowledge = (event: Event) => {
      const receipt = (event as CustomEvent<MemoDetail>).detail;
      const advanced = advanceStructuredMemoSyncBase(memoRef.current, receipt);
      if (advanced === memoRef.current) return;
      acknowledgedMemoRef.current = receipt;
      memoRef.current = advanced;
    };
    window.addEventListener(MEMO_SYNC_ACKNOWLEDGED_EVENT, acknowledge);
    return () => window.removeEventListener(MEMO_SYNC_ACKNOWLEDGED_EVENT, acknowledge);
  }, []);

  useEffect(() => {
    // Keep the displayed table and its save base in sync after AI/server edits.
    // An active local edit must retain its original revision for conflict checks.
    if (!parsed || dirty || saving || memo.revision < memoRef.current.revision) return;
    const next = { title: memo.title ?? "", document: parsed };
    memoRef.current = memo;
    if (isSameDraft(savedDraftRef.current, next)) return;
    setTitle(next.title);
    titleRef.current = next.title;
    setDocument(parsed);
    setUndoDocument(null);
    setEditError(null);
    documentRef.current = parsed;
    savedDraftRef.current = next;
    setSaveError(null);
    setSaveFailed(false);
  }, [dirty, memo, parsed, saving]);

  useEffect(() => {
    if (handledAiAssistantOpenTokenRef.current === aiAssistantOpenToken) return;
    handledAiAssistantOpenTokenRef.current = aiAssistantOpenToken;
    if (readOnly || formOpen) return;
    setAiSidebarOpen(true);
    if (dirty) saveRef.current();
  }, [aiAssistantOpenToken, dirty, formOpen, readOnly, setAiSidebarOpen]);

  const changeDocument = (next: TableDocument) => {
    setUndoDocument(null);
    setEditError(null);
    setDocument(next);
    documentRef.current = next;
    setDirty(next !== savedDraftRef.current?.document || titleRef.current !== savedDraftRef.current?.title);
    setSaveFailed(false);
  };

  const editRecord = (apply: (current: TableDocument) => TableDocument) => {
    const current = documentRef.current;
    if (!current) return;
    try {
      const next = apply(current);
      if (next === current) return;
      changeDocument(next);
      setUndoDocument(current);
    } catch (error) {
      setEditError(String(error));
    }
  };

  const acknowledgeUploads = (saved: TableDocument) => {
    const pending = pendingUploadIdsRef.current;
    if (!pending.size) return;
    const savedIds = listTableAttachmentResourceIds(saved);
    const current = documentRef.current;
    const currentIds = current && current !== saved ? listTableAttachmentResourceIds(current) : savedIds;
    for (const id of acknowledgeTableUploads(pending, savedIds, currentIds)) {
      void repository.deleteResource(id).catch(() => undefined);
    }
  };

  const save = async () => {
    const currentMemo = memoRef.current;
    const currentDocument = documentRef.current;
    if (!currentDocument || readOnly || savingRef.current) return false;
    const nextDocument = documentRef.current;
    if (!nextDocument) return false;
    const next = { title: titleRef.current, document: nextDocument };
    if (isSameDraft(savedDraftRef.current, next)) {
      acknowledgeUploads(nextDocument);
      setDirty(false);
      return true;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    setSaveFailed(false);
    try {
      const { fallback, markdown } = markdownFor(nextDocument);
      const acknowledged = acknowledgedMemoRef.current;
      const base = acknowledged?.id === currentMemo.id && acknowledged.revision === currentMemo.revision
        && acknowledged.contentHash === currentMemo.contentHash ? acknowledged : currentMemo;
      const result = await repository.updateMemo(currentMemo, {
        expectedRevision: currentMemo.revision,
        expectedContentHash: currentMemo.contentHash,
        editSessionId: createLocalEditSession(currentMemo).id,
        title: next.title,
        contentJson: markdownToDoc(fallback),
        contentMarkdown: markdown,
        tags: currentMemo.tags,
        tableBase: tableSyncBase(base),
      });
      memoRef.current = retainNewerStructuredMemoSyncBase(result.memo, memoRef.current);
      savedDraftRef.current = next;
      acknowledgeUploads(nextDocument);
      const hasNewChanges = titleRef.current !== next.title || documentRef.current !== next.document;
      setDirty(hasNewChanges);
      if (!hasNewChanges) await onSaved(result.memo);
      return true;
    } catch (error) {
      setSaveFailed(true);
      setSaveError(error instanceof Error ? error.message : t("structuredTable.saveError"));
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  saveRef.current = () => { void save(); };

  useEffect(() => {
    if (readOnly || !dirty || saving || saveFailed) return;
    const timer = window.setTimeout(() => saveRef.current(), EDITOR_LOCAL_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [dirty, readOnly, saveFailed, saving]);

  const views = useMemo(() => document ? getTableViews(document) : [], [document]);
  const activeView = views.find((view) => view.id === selectedViewId) ?? views[0];
  const [weekRevision, refreshWeek] = useState(0);
  const relativeWeek = activeView?.filters.some((filter) => filter.operator === "thisWeek") ?? false;
  useEffect(() => {
    if (!relativeWeek) return;
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (7 - (now.getDay() + 6) % 7));
    const timer = window.setTimeout(() => refreshWeek((value) => value + 1), next.getTime() - now.getTime());
    return () => window.clearTimeout(timer);
  }, [weekRevision, relativeWeek]);
  const visibleRecords = useMemo(() => {
    if (!document || !activeView) return [];
    const hasDerived = Boolean(document.computed && Object.keys(document.computed).length)
      || document.fields.some((field) => field.type === "formula");
    const records = hasDerived ? document.records.map((row) => tableDisplayRecord(document, row)) : document.records;
    return applyTableView(document, records, activeView);
  }, [activeView, document, weekRevision]);

  const viewport = useTableViewportLoader({
    memoId: memo.id,
    memoRevision: memo.revision,
    document,
    activeView,
    inlineRecords: visibleRecords,
    enabled: Boolean(document && activeView && !activeView.layout),
  });
  const selectView = (id: string) => {
    setSelectedViewId(id);
    try { window.localStorage.setItem(viewSelectionKey(memo.id), id); } catch { /* device preference only */ }
  };
  const commitDefinition = async (next: TableDocument, selected: string) => {
    const current = documentRef.current;
    if (!current || readOnly) return false;
    if (!parseTableDocumentJson(JSON.stringify({ ...next, records: [] }), true)) throw new Error(t("calculations.invalid"));
    if (current.schemaVersion !== next.schemaVersion
      && (!window.edgeeverDesktop?.isAvailable || getConfiguredDesktopApiBaseUrl())) {
      const health = await api.getInstanceHealth().catch(() => null);
      if (!health) throw new Error(t("structuredTable.views.connectToUpgrade"));
      if ((health.tableSchemaVersion ?? 0) < next.schemaVersion) {
        throw new Error(t("structuredTable.views.upgradeServer"));
      }
      if (documentRef.current !== current) throw new Error(t("structuredTable.views.changed"));
    }
    changeDocument(next);
    selectView(selected);
    return true;
  };
  const rows = visibleRecords;
  const assistantMarkdown = aiAssistantOpen && document ? markdownFor(document).markdown : memo.contentMarkdown;
  const assistantLauncher = !readOnly && !aiAssistantOpen ? (
    <IconTooltip
      side="left"
      label={`${t("aiAssistant.open")} (${formatShortcutBinding(shortcutSettings.openAiAssistant)})`}
    >
      <Button
        type="button"
        variant="outline"
        size="icon"
        data-ai-assistant-launcher=""
        className={`${AI_ASSISTANT_LAUNCHER_POSITION} absolute z-30 size-11 rounded-full border-slate-200 bg-card text-slate-950 shadow-[0_8px_24px_rgba(15,23,42,0.14)] hover:bg-card hover:text-slate-950`}
        aria-label={t("aiAssistant.open")}
        onClick={() => {
          setAiSidebarOpen(true);
          if (dirty) saveRef.current();
        }}
      >
        <Sparkles className="size-5" strokeWidth={1.75} />
      </Button>
    </IconTooltip>
  ) : null;
  const assistantSidebar = (
    <AiSidebarErrorBoundary open={aiAssistantOpen} onOpenChange={setAiSidebarOpen}>
      <AiSidebar
        open={aiAssistantOpen}
        onOpenChange={setAiSidebarOpen}
        companionAvailable={companionAvailable}
        contentMarkdown={assistantMarkdown}
        memoId={memo.id}
        notebookId={memo.notebookId}
        notebookTitle={notebookOptions.find((notebook) => notebook.id === memo.notebookId)?.name}
        noteTitle={title}
        beforeCompanionApply={async () => {
          if (dirty && !(await save())) throw new Error("save failed");
          await beforeCompanionApply?.();
        }}
        onCompanionNotesChanged={onCompanionNotesChanged}
        onOpenCompanionNote={onOpenCompanionNote}
      />
    </AiSidebarErrorBoundary>
  );

  if (!document || !activeView) {
    return (
      <div className="relative flex h-full min-h-0 min-w-0 bg-card">
        <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
            <Button type="button" variant="ghost" size="sm" onClick={onBackToList}>
              <ChevronLeft className="h-4 w-4" />
              {t("structuredTable.back")}
            </Button>
          </div>
          <p className="p-6 text-sm text-slate-500">{t("structuredTable.unreadable")}</p>
          {assistantLauncher}
        </div>
        {assistantSidebar}
      </div>
    );
  }

  const filtered = activeView.filters.length > 0;
  const countLabel = filtered
    ? t("structuredTable.recordCountFiltered", { count: visibleRecords.length, total: document.records.length })
    : t("structuredTable.recordCount", { count: document.records.length });
  const saveLabel = saveError ? saveError : saving ? t("structuredTable.saving") : dirty ? t("structuredTable.unsaved") : !readOnly && document ? t("structuredTable.saved") : "";
  const maxRecordLimit = viewport.sharedTableBacked ? SHARED_TABLE_RECORD_LIMIT : TABLE_RECORD_LIMIT;
  const fieldLimitReached = document.fields.length >= TABLE_FIELD_LIMIT;
  const recordLimitReached = viewport.totalRowCount >= maxRecordLimit;

  const refreshBlocked = refreshing || saving || dirty || isLocalMemoId(memo.id);
  const refreshTable = async () => {
    if (refreshBlocked || refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setSaveError(null);
    try {
      const latest = (await api.getMemo(memo.id)).memo;
      if (latest.revision < memoRef.current.revision) return;
      const next = parseTableDocument(latest.contentMarkdown);
      if (!next) {
        setSaveError(t("structuredTable.unreadable"));
        return;
      }
      const nextTitle = latest.title ?? "";
      setTitle(nextTitle);
      titleRef.current = nextTitle;
      setDocument(next);
      setUndoDocument(null);
      setEditError(null);
      documentRef.current = next;
      savedDraftRef.current = { title: nextTitle, document: next };
      setDirty(false);
      setSaveFailed(false);
      memoRef.current = latest;
      await onSaved(latest).catch(() => undefined);
    } catch (error) {
      setSaveError(error instanceof Error && error.message ? error.message : t("structuredTable.refreshError"));
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  };

  const renderAttachmentManager = (field: TableField, record: TableRecord) => (
    <AttachmentCell
      field={field}
      record={record}
      memoId={memo.id}
      readOnly={readOnly || Object.hasOwn(document.computed ?? {}, field.id)}
      repository={repository}
      onAdd={(attachment) => {
        const current = documentRef.current;
        const rowRecord = current?.records.find((item) => item.id === record.id);
        const existing = attachmentItems(rowRecord?.cells[field.id] ?? null);
        if (!current || !rowRecord || !current.fields.some((candidate) => candidate.id === field.id && candidate.type === "attachment")
          || existing.length >= TABLE_ATTACHMENT_LIMIT || existing.some((item) => item.resourceId === attachment.resourceId)) return false;
        changeDocument(updateTableCell(current, record.id, field.id, [...existing, attachment]));
        return true;
      }}
      onRemove={(resourceId) => {
        const current = documentRef.current;
        const rowRecord = current?.records.find((item) => item.id === record.id);
        if (!current || !rowRecord) return;
        const next = updateTableCell(current, record.id, field.id,
          attachmentItems(rowRecord.cells[field.id] ?? null).filter((item) => item.resourceId !== resourceId));
        changeDocument(next);
        // The active snapshot may still need this file. Its acknowledgement
        // will either transfer ownership or retire the abandoned upload.
        if (!savingRef.current && pendingUploadIdsRef.current.has(resourceId)
          && !listTableAttachmentResourceIds(next).has(resourceId)) {
          pendingUploadIdsRef.current.delete(resourceId);
          void repository.deleteResource(resourceId).catch(() => undefined);
        }
      }}
      onUploaded={(resourceId) => pendingUploadIdsRef.current.add(resourceId)}
      uploadState={field.type === "attachment" ? attachmentUploads.get(attachmentUploadKey(record.id, field.id)) : undefined}
      onUploadState={(state) => {
        const key = attachmentUploadKey(record.id, field.id);
        setAttachmentUploads((current) => {
          const next = new Map(current);
          if (state === undefined) next.delete(key);
          else next.set(key, state);
          return next;
        });
      }}
    />
  );

  const exportCsv = () => {
    const blob = new Blob([tableDocumentToCsv(document, visibleRecords)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    const fileName = (title.trim() || t("structuredTable.name")).replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);
    link.href = url;
    link.download = `${fileName}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 overflow-clip bg-card">
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="lg:hidden" aria-label={t("structuredTable.back")} onClick={onBackToList}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("structuredTable.back")}</TooltipContent>
        </Tooltip>
        <Table2 className="h-4 w-4 text-slate-900" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <MemoTitleInput
            ariaLabel={t("structuredTable.title")}
            placeholder={t("structuredTable.title")}
            readOnly={readOnly}
            value={title}
            onValueChange={(value) => {
              setTitle(value);
              titleRef.current = value;
              if (documentRef.current) setDirty(value !== savedDraftRef.current?.title || documentRef.current !== savedDraftRef.current?.document);
            }}
          />
        </div>
        <span className="text-xs text-slate-500">{countLabel}</span>
        {saveLabel ? <span className={saveError ? "text-xs text-rose-600" : "text-xs text-slate-400"}>{saveLabel}</span> : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={refreshBlocked}
                aria-label={t("structuredTable.refresh")}
                onClick={() => { void refreshTable(); }}
              >
                <RefreshCw className={refreshing ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
                {t("structuredTable.refresh")}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{t(dirty ? "structuredTable.unsaved" : "structuredTable.refreshTooltip")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={readOnly}
              className={formAccepting ? "border-slate-900 bg-slate-100 text-slate-950 hover:bg-slate-200" : undefined}
              onClick={() => setFormOpen(true)}
            >
              <Form className="h-4 w-4" />
              {t(formAccepting ? "structuredTable.formLive" : "structuredTable.openForm")}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t(formAccepting ? "structuredTable.formLiveTooltip" : "structuredTable.openFormTooltip")}</TooltipContent>
        </Tooltip>
        <Button type="button" variant="outline" size="sm" onClick={exportCsv}>
          <Download className="h-4 w-4" />
          {t("structuredTable.exportCsv")}
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={readOnly || fieldLimitReached}
              aria-label={fieldLimitReached ? t("structuredTable.fieldLimit") : t("structuredTable.addField")}
              onClick={() => changeDocument(addTableField(document, {
                id: createTableId("fld"),
                name: t("structuredTable.newField", { index: document.fields.length + 1 }),
                type: "text",
              }))}
            >
              <Plus className="h-4 w-4" />
              {t("structuredTable.addField")}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{fieldLimitReached ? t("structuredTable.fieldLimit") : t("structuredTable.addField")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="solid"
              size="sm"
              disabled={readOnly || recordLimitReached}
              aria-label={recordLimitReached ? t("structuredTable.recordLimit") : t("structuredTable.addRecord")}
              onClick={() => editRecord(table => addTableRecord(table))}
            >
              <Plus className="h-4 w-4" />
              {t("structuredTable.addRecord")}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{recordLimitReached ? t("structuredTable.recordLimit") : t("structuredTable.addRecord")}</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex flex-wrap items-center">
        <div className="min-w-0 flex-1"><TableViewControls fields={document.fields.map(field => ({ ...field, computed: Object.hasOwn(document.computed ?? {}, field.id) || field.type === "formula" || field.type === "lookup" }))}
          views={views} active={activeView} readOnly={readOnly}
          onSelect={selectView} onCommit={(next, selected) => commitDefinition(saveTableViews(document, next), selected)} /></div>
        {!readOnly && undoDocument && <Tooltip>
          <TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={t("calculations.undo")}
            onClick={() => changeDocument(undoDocument)}><Undo2 /></Button></TooltipTrigger>
          <TooltipContent>{t("calculations.undo")}</TooltipContent>
        </Tooltip>}
        {!readOnly && <TableCalculations document={document} commit={next => commitDefinition(next, activeView.id)} />}
      </div>
      {conflict && <div role="alert" className="flex flex-wrap items-center gap-2 px-3 py-1 text-sm text-destructive">
        <span>{t("calculations.conflict")}</span>
        <Button size="sm" variant="outline" disabled={adopting || dirty || saving} onClick={async () => {
          if (!window.confirm(t("calculations.confirmCloud"))) return;
          setAdopting(true);
          setEditError(null);
          try {
            const { memo: remote } = await repository.adoptCloudMemo(memo.id);
            await onSaved(remote);
          } catch (error) {
            setEditError(String(error));
          } finally {
            setAdopting(false);
          }
        }}>{t("calculations.adoptCloud")}</Button>
      </div>}
      {desktopConflict.error && <p role="alert" className="break-words px-3 py-1 text-sm text-destructive">{desktopConflict.error.message}</p>}
      {editError && <p role="alert" className="break-words px-3 py-1 text-sm text-destructive">{editError}</p>}
      <TableFormDialog
        memoId={memo.id}
        memoTitle={title}
        fields={tableFormFields(document)}
        open={formOpen}
        onOpenChange={setFormOpen}
      />
      <div className={activeView.layout ? "min-h-0 flex-1 overflow-auto" : "flex min-h-0 flex-1 flex-col overflow-hidden"}>
        {activeView.layout ? (
          <>
            <TableLayout key={activeView.id} layout={activeView.layout} fields={document.fields}
              records={visibleRecords} readOnly={readOnly || Object.hasOwn(document.computed ?? {}, activeView.layout.fieldId)}
              onMove={(id, value) => editRecord(table => updateTableCell(table, id, activeView.layout!.fieldId, value))} />
            {visibleRecords.length === 0 ? (
              <p className="px-4 py-8 text-sm text-slate-500">{filtered ? t("structuredTable.noMatches") : t("structuredTable.empty")}</p>
            ) : null}
          </>
        ) : (
          <TeableCanvasTableGrid
            key={activeView.id}
            storageKey={`edgeever.table-columns:${scope}:memo:${memo.id}:${activeView.id}`}
            document={document}
            records={rows}
            totalRowCount={viewport.totalRowCount}
            maxRecordLimit={maxRecordLimit}
            getRecordAt={viewport.pagedMode ? viewport.getRecordAt : undefined}
            onVisibleRegionChanged={viewport.pagedMode ? viewport.onVisibleRegionChanged : undefined}
            sorts={activeView.sorts}
            readOnly={readOnly}
            filtered={filtered}
            availableTables={availableTables}
            targetTablesByMemoId={targetTablesByMemoId}
            onEnsureTargetTable={ensureTargetTable}
            onSort={readOnly ? undefined : sorts => {
              const next = views.map(view => view.id === activeView.id ? { ...view, sorts } : view);
              void commitDefinition(saveTableViews(document, next), activeView.id).catch(error => setEditError(String(error)));
            }}
            onUndo={undoDocument ? () => changeDocument(undoDocument) : undefined}
            onChangeDocument={changeDocument}
            onCommitDefinition={next => {
              void commitDefinition(next, activeView.id).catch(error => setEditError(String(error)));
            }}
            onEditTable={editRecord}
            renderAttachmentManager={renderAttachmentManager}
          />
        )}
      </div>
      {assistantLauncher}
    </div>
    {assistantSidebar}
    </div>
  );
};

export default TableEditorPane;
