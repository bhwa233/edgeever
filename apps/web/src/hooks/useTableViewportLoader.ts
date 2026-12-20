import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  tableDisplayRecord,
  tableViewWeek,
  type NamedTableView,
  type TableDocument,
  type TableRecord,
} from "@edgeever/shared";
import type { IRectangle } from "@/components/teable-grid";
import { api } from "@/lib/api";
import { isLocalMemoId } from "@/lib/local-mirror";

export const VIEWPORT_PAGE_SIZE = 100;
const VIEWPORT_PREFETCH_ROWS = 50;

export type TableViewportState = {
  /** True when the server confirmed this table is backed by shared_table_records (100k limit). */
  sharedTableBacked: boolean;
  /** True when rows are served via viewport page cache instead of inline memo records. */
  pagedMode: boolean;
  totalRowCount: number;
  getRecordAt: (rowIndex: number) => TableRecord | undefined;
  onVisibleRegionChanged: (rect: IRectangle) => void;
  patchCachedRecord: (recordId: string, next: TableRecord) => void;
};

export function useTableViewportLoader({
  memoId,
  memoRevision,
  document,
  activeView,
  inlineRecords,
  enabled,
}: {
  memoId: string;
  memoRevision: number;
  document: TableDocument | null;
  activeView: NamedTableView | undefined;
  inlineRecords: TableRecord[];
  enabled: boolean;
}): TableViewportState {
  const [sharedTableBacked, setSharedTableBacked] = useState(false);
  const [pagedMode, setPagedMode] = useState(false);
  const [totalRowCount, setTotalRowCount] = useState(inlineRecords.length);
  const [snapshotRevision, setSnapshotRevision] = useState<number | null>(null);
  const [cacheVersion, setCacheVersion] = useState(0);

  const pagesRef = useRef<Map<number, TableRecord[]>>(new Map());
  const inFlightRef = useRef<Set<number>>(new Set());
  const generationRef = useRef(0);
  const inlineCountRef = useRef(inlineRecords.length);
  inlineCountRef.current = inlineRecords.length;
  const nonSharedMemoRef = useRef<string | null>(null);

  const viewPayload = useMemo(() => {
    if (!activeView) return null;
    const hasWeek = activeView.filters.some((filter) => filter.operator === "thisWeek");
    const week = hasWeek ? ([...tableViewWeek(new Date())] as [string, string]) : undefined;
    return {
      view: {
        match: activeView.match,
        filters: activeView.filters,
        sorts: activeView.sorts,
      },
      week,
    };
  }, [activeView]);

  const viewKey = useMemo(
    () => (viewPayload ? JSON.stringify(viewPayload) : ""),
    [viewPayload],
  );

  // Probe page 0 when a table memo opens or its view / server revision changes.
  useEffect(() => {
    if (!enabled || !document || !viewPayload || isLocalMemoId(memoId) || nonSharedMemoRef.current === memoId) {
      setSharedTableBacked(false);
      setPagedMode(false);
      setTotalRowCount(inlineCountRef.current);
      return;
    }

    const gen = generationRef.current + 1;
    generationRef.current = gen;
    pagesRef.current = new Map();
    inFlightRef.current = new Set();

    let cancelled = false;
    void api
      .queryTableRecords(memoId, {
        view: viewPayload.view,
        week: viewPayload.week,
        offset: 0,
        limit: VIEWPORT_PAGE_SIZE,
        includeTotal: true,
      })
      .then((res) => {
        if (cancelled || generationRef.current !== gen) return;
        nonSharedMemoRef.current = null;
        setSharedTableBacked(true);
        const total = res.matchedRowCount ?? res.sourceRowCount;
        // Activate paged viewport mode when the server holds more rows than inline memory.
        const shouldPage = total > inlineCountRef.current;
        if (shouldPage) {
          pagesRef.current.set(0, res.records);
          setSnapshotRevision(res.revision);
          setTotalRowCount(total);
          setPagedMode(true);
          setCacheVersion((v) => v + 1);
        } else {
          setPagedMode(false);
          setTotalRowCount(inlineCountRef.current);
        }
      })
      .catch(() => {
        if (cancelled || generationRef.current !== gen) return;
        // Not backed by shared_table_records (normal for legacy inline tables) — keep inline mode silently.
        nonSharedMemoRef.current = memoId;
        setSharedTableBacked(false);
        setPagedMode(false);
        setTotalRowCount(inlineCountRef.current);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, memoId, memoRevision, viewKey, viewPayload, document]);

  const fetchPage = useCallback(
    (pageIndex: number) => {
      if (!pagedMode || !viewPayload || pageIndex < 0) return;
      if (pagesRef.current.has(pageIndex) || inFlightRef.current.has(pageIndex)) return;
      const gen = generationRef.current;
      inFlightRef.current.add(pageIndex);
      void api
        .queryTableRecords(memoId, {
          view: viewPayload.view,
          week: viewPayload.week,
          revision: snapshotRevision ?? undefined,
          offset: pageIndex * VIEWPORT_PAGE_SIZE,
          limit: VIEWPORT_PAGE_SIZE,
        })
        .then((res) => {
          if (generationRef.current !== gen) return;
          pagesRef.current.set(pageIndex, res.records);
          setCacheVersion((v) => v + 1);
        })
        .catch(() => {
          // If snapshot advanced on server (409), clear cache so next probe refreshes cleanly.
        })
        .finally(() => {
          inFlightRef.current.delete(pageIndex);
        });
    },
    [memoId, pagedMode, snapshotRevision, viewPayload],
  );

  const onVisibleRegionChanged = useCallback(
    (rect: IRectangle) => {
      if (!pagedMode || totalRowCount <= 0) return;
      const startRow = Math.max(0, Math.floor(rect.y) - VIEWPORT_PREFETCH_ROWS);
      const endRow = Math.min(totalRowCount - 1, Math.ceil(rect.y + rect.height) + VIEWPORT_PREFETCH_ROWS);
      const startPage = Math.floor(startRow / VIEWPORT_PAGE_SIZE);
      const endPage = Math.floor(endRow / VIEWPORT_PAGE_SIZE);
      for (let page = startPage; page <= endPage; page += 1) {
        fetchPage(page);
      }
    },
    [pagedMode, totalRowCount, fetchPage],
  );

  const patchCachedRecord = useCallback((recordId: string, next: TableRecord) => {
    let changed = false;
    for (const [pageIdx, rows] of pagesRef.current.entries()) {
      const pos = rows.findIndex((r) => r.id === recordId);
      if (pos >= 0) {
        const copy = rows.slice();
        copy[pos] = next;
        pagesRef.current.set(pageIdx, copy);
        changed = true;
        break;
      }
    }
    if (changed) setCacheVersion((v) => v + 1);
  }, []);

  const getRecordAt = useCallback(
    (rowIndex: number): TableRecord | undefined => {
      if (!pagedMode) return inlineRecords[rowIndex];
      void cacheVersion;
      const pageIndex = Math.floor(rowIndex / VIEWPORT_PAGE_SIZE);
      const offsetInPage = rowIndex % VIEWPORT_PAGE_SIZE;
      const raw = pagesRef.current.get(pageIndex)?.[offsetInPage];
      if (!raw) return undefined;
      return document ? tableDisplayRecord(document, raw) : raw;
    },
    [pagedMode, inlineRecords, cacheVersion, document],
  );

  return {
    sharedTableBacked,
    pagedMode,
    totalRowCount: pagedMode ? totalRowCount : inlineRecords.length,
    getRecordAt,
    onVisibleRegionChanged,
    patchCachedRecord,
  };
}
