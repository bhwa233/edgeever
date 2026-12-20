import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, Columns3, ExternalLink, EyeOff, Link2, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  addTableField,
  addTableRecord,
  calculationFields,
  createTableId,
  evaluateFormulaExpression,
  getTableViews,
  getTargetRecordLabel,
  isTableAttachment,
  removeTableField,
  removeTableRecord,
  resolveLookupCellValues,
  TABLE_FIELD_LIMIT,
  TABLE_FIELD_TYPES,
  TABLE_RECORD_LIMIT,
  tableAttachmentUrl,
  updateTableCell,
  updateTableField,
  validateFormulaExpression,
  type TableAttachment,
  type TableCellValue,
  type TableDocument,
  type TableField,
  type TableFieldType,
  type TableRecord,
  type TableViewSort,
} from "@edgeever/shared";
import {
  CellType,
  DraggableType,
  Grid,
  RowControlType,
  SelectableType,
  type CombinedSelection,
  type ICell,
  type ICellItem,
  type IEditorProps,
  type IEditorRef,
  type IGridColumn,
  type IGridRef,
  type IInnerCell,
  type IRange,
  type IRectangle,
  type ISpriteMap,
} from "@/components/teable-grid";
import { TableOption, TableSelect } from "@/components/TableSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toDesktopResourceUrl } from "@/lib/desktop-resources";
import { resolveSafeTableUrl } from "@/lib/table-url";
import {
  availableStatisticsForField,
  buildColumnStatistics,
  buildSelectChoices,
  buildTeableGridTheme,
  buildTsvFromSelection,
  coercePastedText,
  defaultWidthForField,
  emptyValueForField,
  parseCellEditValue,
  parseTsvMatrix,
  readTableColumnLayout,
  reorderVisibleColumns,
  resolveOrderedColumns,
  resolveSelectionBounds,
  statisticLabel,
  writeTableColumnLayout,
  type ColumnStatisticKind,
  type TableColumnLayout,
} from "@/lib/teable-grid-adapter";

const optionText = (field: TableField) => (field.options ?? []).join(", ");
const parseOptionText = (value: string) =>
  value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);

const attachmentItems = (value: TableCellValue): TableAttachment[] =>
  Array.isArray(value) ? value.filter(isTableAttachment) : [];
const stringItems = (value: TableCellValue): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
const isImageAttachment = (item: TableAttachment) => item.mimeType.toLowerCase().startsWith("image/");

const FIELD_SVG_PATHS: Record<TableFieldType, string> = {
  text: '<path d="M4 7V4h16v3M9 20h6M12 4v16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  number: '<path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  checkbox: '<rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 12l2 2 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  date: '<rect x="3" y="4" width="18" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 2v4M8 2v4M3 10h18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  datetime: '<rect x="3" y="4" width="18" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 2v4M8 2v4M3 10h18M12 14v3l2 1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  select: '<circle cx="8" cy="12" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 12h7M4 6h16M4 18h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  multi_select: '<path d="M4 6h7M4 12h16M4 18h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="6" r="2" fill="currentColor"/><circle cx="19" cy="18" r="2" fill="currentColor"/>',
  url: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  attachment: '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  relation: '<path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  lookup: '<circle cx="11" cy="11" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M21 21l-4.35-4.35M11 8v6M8 11h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  formula: '<path d="M9 20c1.5 0 2.5-1 3-3l2-10c.4-2 1.3-3 3-3M8 11h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
};

const FIELD_SPRITE_ICONS: ISpriteMap = Object.fromEntries(
  (Object.entries(FIELD_SVG_PATHS) as [TableFieldType, string][]).map(([type, body]) => [
    `field-${type}`,
    ({ fgColor }) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" style="color:${fgColor}">${body}</svg>`,
  ]),
);

const useDocumentDarkMode = (): boolean => {
  const [dark, setDark] = useState(() =>
    typeof window !== "undefined" && window.document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = window.document.documentElement;
    const sync = () => setDark(root.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
};

const formatDateTimeDisplay = (value: string, withTime: boolean): string => {
  if (!value) return "";
  if (!withTime) return value;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(parsed.getFullYear()).padStart(4, "0")}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
};

type DateCellEditorProps = IEditorProps & {
  mode: "date" | "datetime";
  label: string;
};

const DateCellEditor = forwardRef<IEditorRef, DateCellEditorProps>(
  ({ cell, isEditing, style, mode, label, onChange, setEditing }, ref) => {
    const initial = typeof cell.data === "string" ? cell.data : "";
    const [value, setValue] = useState(initial);

    useEffect(() => {
      setValue(typeof cell.data === "string" ? cell.data : "");
    }, [cell.data]);

    useImperativeHandle(ref, () => ({
      focus: () => {},
      setValue: (next) => {
        setValue(typeof next === "string" ? next : "");
      },
      saveValue: () => {
        onChange?.(value || null);
      },
    }));

    if (!isEditing) return null;

    return (
      <div
        className="flex items-center rounded-sm bg-card shadow-md"
        style={style}
      >
        <DatePicker
          label={label}
          withTime={mode === "datetime"}
          value={value}
          defaultOpen
          className="h-full w-full rounded-sm border-primary text-xs"
          onChange={(next) => {
            setValue(next);
            onChange?.(next || null);
            setEditing?.(false);
          }}
          onOpenChange={(open) => {
            if (!open) setEditing?.(false);
          }}
        />
      </div>
    );
  },
);
DateCellEditor.displayName = "DateCellEditor";

export type WorkspaceTableOption = {
  id: string;
  title: string;
};

export type TeableCanvasTableGridProps = {
  storageKey: string;
  document: TableDocument;
  records: TableRecord[];
  totalRowCount?: number;
  maxRecordLimit?: number;
  getRecordAt?: (rowIndex: number) => TableRecord | undefined;
  onVisibleRegionChanged?: (rect: IRectangle) => void;
  sorts: TableViewSort[];
  readOnly: boolean;
  filtered: boolean;
  availableTables?: WorkspaceTableOption[];
  targetTablesByMemoId?: ReadonlyMap<string, TableDocument>;
  onEnsureTargetTable?: (memoId: string) => void;
  onSort?: (sorts: TableViewSort[]) => void;
  onUndo?: () => void;
  onChangeDocument: (next: TableDocument) => void;
  onCommitDefinition: (next: TableDocument) => void;
  onEditTable: (mutator: (table: TableDocument) => TableDocument) => void;
  renderAttachmentManager: (field: TableField, record: TableRecord) => ReactNode;
};

type ColumnMenuState = {
  fieldId: string;
  bounds: IRectangle;
};

type StatisticMenuState = {
  fieldId: string;
  bounds: IRectangle;
};

export function TeableCanvasTableGrid({
  storageKey,
  document,
  records,
  totalRowCount,
  maxRecordLimit = TABLE_RECORD_LIMIT,
  getRecordAt,
  onVisibleRegionChanged,
  sorts,
  readOnly,
  filtered,
  availableTables = [],
  targetTablesByMemoId = new Map<string, TableDocument>(),
  onEnsureTargetTable,
  onSort,
  onUndo,
  onChangeDocument,
  onCommitDefinition,
  onEditTable,
  renderAttachmentManager,
}: TeableCanvasTableGridProps) {
  const { t, i18n } = useTranslation();
  const isChinese = (i18n.language || "").toLowerCase().startsWith("zh");
  const isDark = useDocumentDarkMode();
  const gridRef = useRef<IGridRef>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [layout, setLayout] = useState<TableColumnLayout>(() => readTableColumnLayout(storageKey));
  const [columnMenu, setColumnMenu] = useState<ColumnMenuState | null>(null);
  const [statisticMenu, setStatisticMenu] = useState<StatisticMenuState | null>(null);
  const [menuFieldName, setMenuFieldName] = useState("");
  const [menuFieldOptions, setMenuFieldOptions] = useState("");
  const [menuFormulaExpression, setMenuFormulaExpression] = useState("");
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [attachmentModal, setAttachmentModal] = useState<{ recordId: string; fieldId: string } | null>(null);
  const [relationModal, setRelationModal] = useState<{ recordId: string; fieldId: string } | null>(null);
  const [relationSearch, setRelationSearch] = useState("");

  const effectiveRowCount = totalRowCount ?? records.length;
  const resolveRecord = useCallback(
    (rowIndex: number): TableRecord | undefined => (getRecordAt ? getRecordAt(rowIndex) : records[rowIndex]),
    [getRecordAt, records],
  );

  useEffect(() => {
    setLayout(readTableColumnLayout(storageKey));
    setColumnMenu(null);
    setStatisticMenu(null);
  }, [storageKey]);

  const saveLayout = useCallback(
    (next: TableColumnLayout) => {
      setLayout(next);
      writeTableColumnLayout(storageKey, next);
    },
    [storageKey],
  );

  const { ordered: orderedFields, visible: visibleFields } = useMemo(
    () => resolveOrderedColumns(document.fields, layout),
    [document.fields, layout],
  );

  const hiddenCount = orderedFields.length - visibleFields.length;
  const computedFieldIds = useMemo(() => new Set(Object.keys(document.computed ?? {})), [document.computed]);
  const calcFields = useMemo(() => calculationFields(document), [document]);
  const views = useMemo(() => getTableViews(document), [document]);
  const sortByField = useMemo(() => new Map(sorts.map((rule) => [rule.fieldId, rule.direction])), [sorts]);

  const theme = useMemo(() => buildTeableGridTheme(isDark), [isDark]);

  const gridColumns = useMemo<IGridColumn[]>(
    () =>
      visibleFields.map((field, index) => {
        const direction = sortByField.get(field.id);
        const suffix = direction === "asc" ? " ↑" : direction === "desc" ? " ↓" : "";
        const computedPrefix = computedFieldIds.has(field.id) ? "ƒ " : "";
        return {
          id: field.id,
          name: `${computedPrefix}${field.name}${suffix}`,
          icon: `field-${field.type}`,
          width: layout.widths[field.id] ?? defaultWidthForField(field),
          hasMenu: !readOnly,
          readonly: readOnly || computedFieldIds.has(field.id) || field.type === "lookup" || field.type === "formula",
          isPrimary: index === 0,
        };
      }),
    [visibleFields, sortByField, layout.widths, readOnly, computedFieldIds],
  );

  const getLookupValues = useCallback(
    (field: TableField, record: TableRecord) =>
      resolveLookupCellValues(document, record, field, targetTablesByMemoId),
    [document, targetTablesByMemoId],
  );

  const columnStatistics = useMemo(
    () => buildColumnStatistics(visibleFields, records, layout.statistics, isChinese, getLookupValues),
    [visibleFields, records, layout.statistics, isChinese, getLookupValues],
  );

  const resolveRelationLabels = useCallback(
    (field: TableField, ids: string[]): string[] => {
      const targetMemoId = field.relation?.targetMemoId;
      const targetDoc = targetMemoId ? targetTablesByMemoId.get(targetMemoId) : undefined;
      if (!targetDoc) return ids;
      const byId = new Map(targetDoc.records.map((row) => [row.id, row]));
      return ids.map((id) => {
        const row = byId.get(id);
        return row ? getTargetRecordLabel(targetDoc, row, field.relation?.displayFieldId) : id;
      });
    },
    [targetTablesByMemoId],
  );

  const freezeColumnCount = useMemo(() => {
    const desired = layout.freezeColumnCount ?? 1;
    return Math.max(0, Math.min(desired, Math.max(0, visibleFields.length - 1)));
  }, [layout.freezeColumnCount, visibleFields.length]);

  const rowControls = useMemo(
    () => [{ type: RowControlType.Expand }],
    [],
  );

  const getCellContent = useCallback(
    (cell: ICellItem): ICell => {
      const [colIndex, rowIndex] = cell;
      const field = visibleFields[colIndex];
      if (!field || rowIndex < 0 || rowIndex >= effectiveRowCount) {
        return { type: CellType.Text, data: "", displayData: "", readonly: true };
      }
      const record = resolveRecord(rowIndex);
      if (!record) {
        return { type: CellType.Loading };
      }
      const value = record.cells[field.id] ?? null;
      const cellReadOnly = readOnly || computedFieldIds.has(field.id) || field.type === "formula";

      switch (field.type) {
        case "checkbox":
          return {
            type: CellType.Boolean,
            data: value === true,
            readonly: cellReadOnly,
          };
        case "number": {
          const num = typeof value === "number" && Number.isFinite(value)
            ? value
            : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
              ? Number(value)
              : null;
          return {
            type: CellType.Number,
            data: num,
            displayData: num === null ? "" : String(num),
            readonly: cellReadOnly,
          };
        }
        case "select": {
          const str = typeof value === "string" && value.trim() ? value : null;
          const { choiceMap, choiceSorted } = buildSelectChoices(field.options, str, isDark);
          return {
            type: CellType.Select,
            data: str ? [str] : [],
            displayData: str ? [str] : [],
            choiceMap,
            choiceSorted,
            isMultiple: false,
            readonly: cellReadOnly,
          };
        }
        case "multi_select": {
          const selected = stringItems(value);
          const { choiceMap, choiceSorted } = buildSelectChoices(field.options, selected, isDark);
          return {
            type: CellType.Select,
            data: selected,
            displayData: selected,
            choiceMap,
            choiceSorted,
            isMultiple: true,
            readonly: cellReadOnly,
          };
        }
        case "relation": {
          const ids = stringItems(value);
          const labels = resolveRelationLabels(field, ids);
          const choiceMap = Object.fromEntries(
            labels.map((label) => [
              label,
              {
                id: label,
                name: label,
                backgroundColor: isDark ? "#1e3a5f" : "#e0e7ff",
                color: isDark ? "#c7d2fe" : "#3730a3",
              },
            ]),
          );
          return {
            type: CellType.Select,
            data: labels,
            displayData: labels,
            choiceMap,
            isMultiple: true,
            readonly: true,
          };
        }
        case "lookup": {
          const values = getLookupValues(field, record);
          const choiceMap = Object.fromEntries(
            values.map((label) => [
              label,
              {
                id: label,
                name: label,
                backgroundColor: isDark ? "#27272a" : "#f1f5f9",
                color: isDark ? "#e4e4e7" : "#334155",
              },
            ]),
          );
          return {
            type: CellType.Select,
            data: values,
            displayData: values,
            choiceMap,
            isMultiple: true,
            readonly: true,
          };
        }
        case "url": {
          const str = typeof value === "string" ? value.trim() : "";
          const safe = str ? resolveSafeTableUrl(str) : null;
          return {
            type: CellType.Link,
            data: str ? [str] : [],
            displayData: str,
            readonly: cellReadOnly,
            onClick: safe
              ? () => {
                  window.open(safe, "_blank", "noopener,noreferrer");
                }
              : undefined,
          };
        }
        case "date":
        case "datetime": {
          const str = typeof value === "string" ? value : "";
          const withTime = field.type === "datetime";
          return {
            type: CellType.Text,
            data: str,
            displayData: formatDateTimeDisplay(str, withTime),
            readonly: cellReadOnly,
            customEditor: (editorProps, editorRef) => (
              <DateCellEditor
                {...editorProps}
                ref={editorRef}
                mode={field.type as "date" | "datetime"}
                label={field.name}
              />
            ),
          };
        }
        case "attachment": {
          const items = attachmentItems(value);
          const imageItems = items.filter(isImageAttachment);
          if (imageItems.length > 0) {
            return {
              type: CellType.Image,
              data: imageItems.map((item) => ({
                id: item.resourceId,
                url: toDesktopResourceUrl(tableAttachmentUrl(item.resourceId)),
              })),
              displayData: items.map((item) => item.filename),
              readonly: true,
              onPreview: () => setAttachmentModal({ recordId: record.id, fieldId: field.id }),
            };
          }
          const labels = items.map((item) => `📎 ${item.filename}`);
          const choiceMap = Object.fromEntries(
            labels.map((label) => [
              label,
              {
                id: label,
                name: label,
                backgroundColor: isDark ? "#334155" : "#f1f5f9",
                color: isDark ? "#e2e8f0" : "#334155",
              },
            ]),
          );
          return {
            type: CellType.Select,
            data: labels,
            displayData: labels,
            choiceMap,
            isMultiple: true,
            readonly: true,
          };
        }
        case "formula": {
          if (typeof value === "number" && Number.isFinite(value)) {
            return {
              type: CellType.Number,
              data: value,
              displayData: String(value),
              readonly: true,
            };
          }
          if (typeof value === "boolean") {
            return {
              type: CellType.Boolean,
              data: value,
              readonly: true,
            };
          }
          const str = value === null || value === undefined ? "" : String(value);
          return {
            type: CellType.Text,
            data: str,
            displayData: str,
            readonly: true,
          };
        }
        case "text":
        default: {
          const str = value === null || value === undefined ? "" : String(value);
          return {
            type: CellType.Text,
            data: str,
            displayData: str,
            readonly: cellReadOnly,
          };
        }
      }
    },
    [visibleFields, effectiveRowCount, resolveRecord, readOnly, computedFieldIds, isDark, resolveRelationLabels, getLookupValues],
  );

  const handleCellEdited = useCallback(
    (cell: ICellItem, newValue: IInnerCell) => {
      if (readOnly) return;
      const [colIndex, rowIndex] = cell;
      const field = visibleFields[colIndex];
      const record = resolveRecord(rowIndex);
      if (!field || !record || computedFieldIds.has(field.id) || field.type === "attachment" || field.type === "relation" || field.type === "lookup" || field.type === "formula") return;
      const parsed = parseCellEditValue(field, newValue);
      onEditTable((table) => updateTableCell(table, record.id, field.id, parsed));
    },
    [readOnly, visibleFields, resolveRecord, computedFieldIds, onEditTable],
  );

  const handleCellDblClick = useCallback(
    (cell: ICellItem) => {
      const [colIndex, rowIndex] = cell;
      const field = visibleFields[colIndex];
      const record = resolveRecord(rowIndex);
      if (!field || !record) return;
      if (field.type === "attachment") {
        setAttachmentModal({ recordId: record.id, fieldId: field.id });
      } else if (field.type === "relation" && !readOnly) {
        if (field.relation?.targetMemoId) onEnsureTargetTable?.(field.relation.targetMemoId);
        setRelationSearch("");
        setRelationModal({ recordId: record.id, fieldId: field.id });
      }
    },
    [visibleFields, resolveRecord, readOnly, onEnsureTargetTable],
  );

  const handleCopy = useCallback(
    (selection: CombinedSelection, event: React.ClipboardEvent) => {
      const tsv = buildTsvFromSelection(selection, visibleFields, records);
      if (tsv === null) return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", tsv);
      void navigator.clipboard?.writeText(tsv).catch(() => undefined);
    },
    [visibleFields, records],
  );

  const handlePaste = useCallback(
    (selection: CombinedSelection, event: React.ClipboardEvent) => {
      if (readOnly) return;
      const text = event.clipboardData?.getData("text/plain");
      if (!text) return;
      const matrix = parseTsvMatrix(text);
      if (!matrix.length) return;

      const bounds = resolveSelectionBounds(selection, visibleFields.length, Math.max(records.length, 1));
      const startCol = bounds?.startCol ?? 0;
      const startRow = bounds?.startRow ?? 0;

      event.preventDefault();
      onEditTable((table) => {
        let next = table;
        const visibleIds = records.map((row) => row.id);
        for (let rOffset = 0; rOffset < matrix.length; rOffset += 1) {
          const rowValues = matrix[rOffset]!;
          const targetRowIndex = startRow + rOffset;
          let targetRecordId = visibleIds[targetRowIndex];
          if (!targetRecordId) {
            if (next.records.length >= TABLE_RECORD_LIMIT) break;
            const beforeCount = next.records.length;
            next = addTableRecord(next);
            if (next.records.length === beforeCount) break;
            targetRecordId = next.records[next.records.length - 1]!.id;
            visibleIds.push(targetRecordId);
          }
          for (let cOffset = 0; cOffset < rowValues.length; cOffset += 1) {
            const field = visibleFields[startCol + cOffset];
            if (!field || computedFieldIds.has(field.id)) continue;
            const coerced = coercePastedText(field, rowValues[cOffset]!);
            if (coerced === undefined) continue;
            next = updateTableCell(next, targetRecordId, field.id, coerced);
          }
        }
        return next;
      });
    },
    [readOnly, visibleFields, records, computedFieldIds, onEditTable],
  );

  const handleDelete = useCallback(
    (selection: CombinedSelection) => {
      if (readOnly) return;
      const bounds = resolveSelectionBounds(selection, visibleFields.length, records.length);
      if (!bounds) return;
      onEditTable((table) => {
        let next = table;
        for (let r = bounds.startRow; r <= bounds.endRow; r += 1) {
          const record = records[r];
          if (!record) continue;
          for (let c = bounds.startCol; c <= bounds.endCol; c += 1) {
            const field = visibleFields[c];
            if (!field || computedFieldIds.has(field.id)) continue;
            next = updateTableCell(next, record.id, field.id, emptyValueForField(field.type));
          }
        }
        return next;
      });
    },
    [readOnly, visibleFields, records, computedFieldIds, onEditTable],
  );

  const handleFillSelection = useCallback(
    (selectionRanges: [IRange, IRange], targetEndRealRowIndex: number) => {
      if (readOnly) return;
      const [[c1, r1], [c2, r2]] = selectionRanges;
      const startCol = Math.max(0, Math.min(c1, c2));
      const endCol = Math.min(visibleFields.length - 1, Math.max(c1, c2));
      const startRow = Math.max(0, Math.min(r1, r2));
      const sourceEndRow = Math.min(records.length - 1, Math.max(r1, r2));
      const targetEndRow = Math.min(records.length - 1, targetEndRealRowIndex);
      if (targetEndRow <= sourceEndRow) return;

      const patternHeight = Math.max(1, sourceEndRow - startRow + 1);
      onEditTable((table) => {
        let next = table;
        for (let r = sourceEndRow + 1; r <= targetEndRow; r += 1) {
          const targetRecord = records[r];
          const sourceRecord = records[startRow + ((r - startRow) % patternHeight)];
          if (!targetRecord || !sourceRecord) continue;
          for (let c = startCol; c <= endCol; c += 1) {
            const field = visibleFields[c];
            if (!field || computedFieldIds.has(field.id) || field.type === "attachment") continue;
            next = updateTableCell(next, targetRecord.id, field.id, sourceRecord.cells[field.id] ?? null);
          }
        }
        return next;
      });
    },
    [readOnly, visibleFields, records, computedFieldIds, onEditTable],
  );

  const handleColumnResize = useCallback(
    (column: IGridColumn, newSize: number) => {
      if (!column.id) return;
      const clamped = Math.max(80, Math.min(640, Math.round(newSize)));
      saveLayout({
        ...layout,
        widths: { ...layout.widths, [column.id]: clamped },
      });
    },
    [layout, saveLayout],
  );

  const handleColumnOrdered = useCallback(
    (dragColIndices: number[], dropColIndex: number) => {
      saveLayout(reorderVisibleColumns(document.fields, layout, dragColIndices, dropColIndex));
    },
    [document.fields, layout, saveLayout],
  );

  const handleColumnFreeze = useCallback(
    (nextFreezeCount: number) => {
      saveLayout({ ...layout, freezeColumnCount: Math.max(0, nextFreezeCount) });
    },
    [layout, saveLayout],
  );

  const cycleFieldSort = useCallback(
    (fieldId: string) => {
      if (!onSort || readOnly) return;
      const current = sorts.find((rule) => rule.fieldId === fieldId);
      if (!current) onSort([{ fieldId, direction: "asc" }]);
      else if (current.direction === "asc") onSort(sorts.map((rule) => (rule === current ? { ...rule, direction: "desc" } : rule)));
      else onSort(sorts.filter((rule) => rule !== current));
    },
    [onSort, readOnly, sorts],
  );

  const handleColumnHeaderClick = useCallback(
    (colIndex: number) => {
      const field = visibleFields[colIndex];
      if (!field) return;
      cycleFieldSort(field.id);
    },
    [visibleFields, cycleFieldSort],
  );

  const handleColumnHeaderMenuClick = useCallback(
    (colIndex: number, bounds: IRectangle) => {
      if (readOnly) return;
      const field = visibleFields[colIndex];
      if (!field) return;
      setStatisticMenu(null);
      setMenuFieldName(field.name);
      setMenuFieldOptions(optionText(field));
      setMenuFormulaExpression(field.formula?.expression ?? "");
      setColumnMenu({ fieldId: field.id, bounds });
    },
    [readOnly, visibleFields],
  );

  const handleColumnStatisticClick = useCallback(
    (colIndex: number, bounds: IRectangle) => {
      const field = visibleFields[colIndex];
      if (!field) return;
      setColumnMenu(null);
      setStatisticMenu({ fieldId: field.id, bounds });
    },
    [visibleFields],
  );

  const handleRowAppend = useCallback(() => {
    if (readOnly || effectiveRowCount >= maxRecordLimit) return;
    onEditTable((table) => addTableRecord(table));
  }, [readOnly, effectiveRowCount, maxRecordLimit, onEditTable]);

  const handleColumnAppend = useCallback(() => {
    if (readOnly || document.fields.length >= TABLE_FIELD_LIMIT) return;
    onChangeDocument(
      addTableField(document, {
        id: createTableId("fld"),
        name: t("structuredTable.newField", { index: document.fields.length + 1 }),
        type: "text",
      }),
    );
  }, [readOnly, document, onChangeDocument, t]);

  const handleRowExpand = useCallback(
    (rowIndex: number) => {
      const record = resolveRecord(rowIndex);
      if (record) setExpandedRecordId(record.id);
    },
    [resolveRecord],
  );

  const activeMenuField = columnMenu ? document.fields.find((field) => field.id === columnMenu.fieldId) ?? null : null;
  const activeMenuFieldIndex = activeMenuField ? visibleFields.findIndex((field) => field.id === activeMenuField.id) : -1;
  const activeMenuFieldBound = activeMenuField
    ? views.some((view) => view.layout?.fieldId === activeMenuField.id) || calcFields.has(activeMenuField.id)
    : false;

  const applyFieldMutation = (next: TableDocument) => {
    if (next.schemaVersion === document.schemaVersion) onChangeDocument(next);
    else onCommitDefinition(next);
  };

  const commitMenuFieldName = () => {
    if (!activeMenuField) return;
    const trimmed = menuFieldName.trim();
    if (trimmed && trimmed !== activeMenuField.name) {
      applyFieldMutation(updateTableField(document, activeMenuField.id, { name: trimmed }));
    } else {
      setMenuFieldName(activeMenuField.name);
    }
  };

  const commitMenuFieldOptions = () => {
    if (!activeMenuField) return;
    applyFieldMutation(updateTableField(document, activeMenuField.id, { options: parseOptionText(menuFieldOptions) }));
  };

  const expandedRecord = expandedRecordId ? records.find((row) => row.id === expandedRecordId) ?? document.records.find((row) => row.id === expandedRecordId) ?? null : null;
  const attachmentField = attachmentModal ? document.fields.find((f) => f.id === attachmentModal.fieldId) ?? null : null;
  const attachmentRecord = attachmentModal ? document.records.find((r) => r.id === attachmentModal.recordId) ?? null : null;
  const relationField = relationModal ? document.fields.find((f) => f.id === relationModal.fieldId) ?? null : null;
  const relationRecord = relationModal ? document.records.find((r) => r.id === relationModal.recordId) ?? null : null;
  const relationTargetDoc = relationField?.relation?.targetMemoId ? targetTablesByMemoId.get(relationField.relation.targetMemoId) ?? null : null;
  const statisticField = statisticMenu ? document.fields.find((f) => f.id === statisticMenu.fieldId) ?? null : null;
  const relationFieldsInDoc = useMemo(() => document.fields.filter((field) => field.type === "relation"), [document.fields]);

  const menuLeft = useMemo(() => {
    if (!columnMenu) return 8;
    const containerWidth = containerRef.current?.clientWidth ?? 900;
    return Math.max(8, Math.min(columnMenu.bounds.x, containerWidth - 272));
  }, [columnMenu]);

  const statMenuLeft = useMemo(() => {
    if (!statisticMenu) return 8;
    const containerWidth = containerRef.current?.clientWidth ?? 900;
    return Math.max(8, Math.min(statisticMenu.bounds.x, containerWidth - 200));
  }, [statisticMenu]);

  return (
    <div
      ref={containerRef}
      data-testid="teable-canvas-grid-container"
      className="relative flex h-full min-h-[260px] w-full flex-1 flex-col overflow-hidden bg-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 py-1 text-xs text-muted-foreground">
        <span>
          {t("webTree.columns")} · {visibleFields.length}/{orderedFields.length}
        </span>
        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 gap-1 px-2 text-xs"
                aria-label={t("webTree.columns")}
              >
                <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                {hiddenCount > 0 ? `${t("webTree.columns")} (${hiddenCount})` : t("webTree.columns")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {orderedFields.map((field) => {
                const isVisible = !layout.hidden.includes(field.id);
                const disableHide = isVisible && visibleFields.length <= 1;
                return (
                  <DropdownMenuCheckboxItem
                    key={field.id}
                    checked={isVisible}
                    disabled={disableHide}
                    onCheckedChange={(checked) => {
                      const nextHidden = checked
                        ? layout.hidden.filter((id) => id !== field.id)
                        : [...new Set([...layout.hidden, field.id])];
                      saveLayout({ ...layout, hidden: nextHidden });
                    }}
                  >
                    {field.name}
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <Grid
          ref={gridRef}
          style={{ width: "100%", height: "100%" }}
          theme={theme}
          columns={gridColumns}
          columnStatistics={columnStatistics}
          rowCount={effectiveRowCount}
          rowHeight={36}
          columnHeaderHeight={34}
          freezeColumnCount={freezeColumnCount}
          rowControls={rowControls}
          rowIndexVisible
          customIcons={FIELD_SPRITE_ICONS}
          draggable={readOnly ? DraggableType.None : DraggableType.Column}
          selectable={SelectableType.All}
          isMultiSelectionEnable
          getCellContent={getCellContent}
          onVisibleRegionChanged={onVisibleRegionChanged}
          onCellEdited={readOnly ? undefined : handleCellEdited}
          onCellDblClick={handleCellDblClick}
          onCopy={handleCopy}
          onPaste={readOnly ? undefined : handlePaste}
          onDelete={readOnly ? undefined : handleDelete}
          onUndo={readOnly ? undefined : onUndo}
          onFillSelection={readOnly ? undefined : handleFillSelection}
          onColumnResize={handleColumnResize}
          onColumnOrdered={readOnly ? undefined : handleColumnOrdered}
          onColumnFreeze={handleColumnFreeze}
          onColumnHeaderClick={handleColumnHeaderClick}
          onColumnHeaderMenuClick={readOnly ? undefined : handleColumnHeaderMenuClick}
          onColumnStatisticClick={handleColumnStatisticClick}
          onRowAppend={readOnly || effectiveRowCount >= maxRecordLimit ? undefined : handleRowAppend}
          onColumnAppend={readOnly || document.fields.length >= TABLE_FIELD_LIMIT ? undefined : handleColumnAppend}
          onRowExpand={handleRowExpand}
        />

        {effectiveRowCount === 0 ? (
          <div className="pointer-events-none absolute inset-x-0 top-14 flex justify-center px-4 py-6">
            <p className="rounded-md bg-card/90 px-3 py-1.5 text-sm text-muted-foreground shadow-sm ring-1 ring-border/60">
              {filtered ? t("structuredTable.noMatches") : t("structuredTable.empty")}
            </p>
          </div>
        ) : null}

        {columnMenu && activeMenuField ? (
          <>
            <div
              className="fixed inset-0 z-40"
              onMouseDown={() => setColumnMenu(null)}
            />
            <div
              role="dialog"
              aria-label={t("structuredTable.editField", { name: activeMenuField.name })}
              className="absolute z-50 w-64 space-y-2.5 rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-lg"
              style={{
                left: menuLeft,
                top: Math.max(36, columnMenu.bounds.y + columnMenu.bounds.height + 2),
              }}
            >
              <label className="block space-y-1 text-xs text-muted-foreground">
                <span>{t("structuredTable.fieldName")}</span>
                <Input
                  value={menuFieldName}
                  aria-label={t("structuredTable.fieldName")}
                  onChange={(event) => setMenuFieldName(event.target.value)}
                  onBlur={commitMenuFieldName}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      commitMenuFieldName();
                      setColumnMenu(null);
                    }
                  }}
                />
              </label>

              <label className="block space-y-1 text-xs text-muted-foreground">
                <span>{t("structuredTable.fieldType")}</span>
                <TableSelect
                  className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
                  value={activeMenuField.type}
                  disabled={activeMenuFieldBound}
                  aria-label={t("structuredTable.fieldType")}
                  onValueChange={(next) => {
                    applyFieldMutation(updateTableField(document, activeMenuField.id, { type: next as TableFieldType }));
                  }}
                >
                  {TABLE_FIELD_TYPES.map((type) => (
                    <TableOption key={type} value={type}>
                      {type === "datetime" ? t("calculations.datetime") : t(`structuredTable.types.${type}`)}
                    </TableOption>
                  ))}
                </TableSelect>
              </label>

              {activeMenuField.type === "select" || activeMenuField.type === "multi_select" ? (
                <label className="block space-y-1 text-xs text-muted-foreground">
                  <span>{t("structuredTable.selectOptions")}</span>
                  <Input
                    value={menuFieldOptions}
                    placeholder={t("structuredTable.selectOptionsHint")}
                    aria-label={t("structuredTable.selectOptions")}
                    onChange={(event) => setMenuFieldOptions(event.target.value)}
                    onBlur={commitMenuFieldOptions}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        commitMenuFieldOptions();
                        setColumnMenu(null);
                      }
                    }}
                  />
                </label>
              ) : null}

              {activeMenuField.type === "relation" ? (
                <div className="space-y-2">
                  <label className="block space-y-1 text-xs text-muted-foreground">
                    <span>{isChinese ? "关联数据表" : "Target table"}</span>
                    <TableSelect
                      className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
                      value={activeMenuField.relation?.targetMemoId ?? ""}
                      onValueChange={(targetMemoId) => {
                        if (!targetMemoId) return;
                        onEnsureTargetTable?.(targetMemoId);
                        applyFieldMutation(updateTableField(document, activeMenuField.id, { relation: { targetMemoId } }));
                      }}
                    >
                      <TableOption value="">{isChinese ? "选择数据表..." : "Select a table..."}</TableOption>
                      {availableTables.map((tbl) => (
                        <TableOption key={tbl.id} value={tbl.id}>
                          {tbl.title}
                        </TableOption>
                      ))}
                    </TableSelect>
                  </label>
                  {activeMenuField.relation?.targetMemoId && targetTablesByMemoId.get(activeMenuField.relation.targetMemoId) ? (
                    <label className="block space-y-1 text-xs text-muted-foreground">
                      <span>{isChinese ? "展示字段" : "Display field"}</span>
                      <TableSelect
                        className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
                        value={activeMenuField.relation.displayFieldId ?? ""}
                        onValueChange={(displayFieldId) => {
                          applyFieldMutation(
                            updateTableField(document, activeMenuField.id, {
                              relation: {
                                targetMemoId: activeMenuField.relation!.targetMemoId,
                                ...(displayFieldId ? { displayFieldId } : {}),
                              },
                            }),
                          );
                        }}
                      >
                        <TableOption value="">{isChinese ? "默认首列" : "Default primary field"}</TableOption>
                        {targetTablesByMemoId.get(activeMenuField.relation.targetMemoId)!.fields.map((f) => (
                          <TableOption key={f.id} value={f.id}>
                            {f.name}
                          </TableOption>
                        ))}
                      </TableSelect>
                    </label>
                  ) : null}
                </div>
              ) : null}

              {activeMenuField.type === "lookup" ? (
                <div className="space-y-2">
                  <label className="block space-y-1 text-xs text-muted-foreground">
                    <span>{isChinese ? "关联字段" : "Relation field"}</span>
                    <TableSelect
                      className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
                      value={activeMenuField.lookup?.relationFieldId ?? ""}
                      onValueChange={(relationFieldId) => {
                        const rel = relationFieldsInDoc.find((f) => f.id === relationFieldId);
                        const targetMemoId = rel?.relation?.targetMemoId;
                        if (targetMemoId) onEnsureTargetTable?.(targetMemoId);
                        const targetDoc = targetMemoId ? targetTablesByMemoId.get(targetMemoId) : undefined;
                        const firstTargetField = targetDoc?.fields[0]?.id ?? "";
                        if (relationFieldId && firstTargetField) {
                          applyFieldMutation(
                            updateTableField(document, activeMenuField.id, {
                              lookup: { relationFieldId, targetFieldId: firstTargetField },
                            }),
                          );
                        }
                      }}
                    >
                      <TableOption value="">{isChinese ? "选择关联字段..." : "Select relation field..."}</TableOption>
                      {relationFieldsInDoc.map((rel) => (
                        <TableOption key={rel.id} value={rel.id}>
                          {rel.name}
                        </TableOption>
                      ))}
                    </TableSelect>
                  </label>
                  {activeMenuField.lookup?.relationFieldId ? (() => {
                    const rel = relationFieldsInDoc.find((f) => f.id === activeMenuField.lookup?.relationFieldId);
                    const targetDoc = rel?.relation?.targetMemoId ? targetTablesByMemoId.get(rel.relation.targetMemoId) : undefined;
                    if (!targetDoc) return null;
                    return (
                      <label className="block space-y-1 text-xs text-muted-foreground">
                        <span>{isChinese ? "引用字段" : "Target field"}</span>
                        <TableSelect
                          className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground"
                          value={activeMenuField.lookup.targetFieldId}
                          onValueChange={(targetFieldId) => {
                            applyFieldMutation(
                              updateTableField(document, activeMenuField.id, {
                                lookup: { relationFieldId: activeMenuField.lookup!.relationFieldId, targetFieldId },
                              }),
                            );
                          }}
                        >
                          {targetDoc.fields.map((f) => (
                            <TableOption key={f.id} value={f.id}>
                              {f.name}
                            </TableOption>
                          ))}
                        </TableSelect>
                      </label>
                    );
                  })() : null}
                </div>
              ) : null}

              {activeMenuField.type === "formula" ? (() => {
                const validation = validateFormulaExpression(menuFormulaExpression, document.fields, activeMenuField.id);
                let previewText = "";
                if (validation.ok && menuFormulaExpression.trim() && records[0]) {
                  try {
                    const out = evaluateFormulaExpression(menuFormulaExpression, document, records[0], {
                      visiting: new Set([activeMenuField.id]),
                    });
                    previewText = out === null || out === undefined ? "—" : String(out);
                  } catch (err) {
                    previewText = err instanceof Error ? err.message : String(err);
                  }
                }
                const commitFormula = () => {
                  if (!validation.ok) return;
                  applyFieldMutation(
                    updateTableField(document, activeMenuField.id, {
                      formula: { expression: menuFormulaExpression.trim() },
                    }),
                  );
                };
                return (
                  <div className="space-y-2">
                    <label className="block space-y-1 text-xs text-muted-foreground">
                      <span>{isChinese ? "公式表达式" : "Formula expression"}</span>
                      <Textarea
                        rows={2}
                        className="font-mono text-xs"
                        placeholder={isChinese ? "例: {单价} * {数量} 或 IF({分数}>=60, '及格', '补考')" : 'e.g. {Price} * {Qty} or IF({Score}>=60, "Pass", "Fail")'}
                        aria-label={isChinese ? "公式表达式" : "Formula expression"}
                        value={menuFormulaExpression}
                        onChange={(event) => setMenuFormulaExpression(event.target.value)}
                        onBlur={commitFormula}
                      />
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {document.fields
                        .filter((f) => f.id !== activeMenuField.id)
                        .slice(0, 8)
                        .map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] text-foreground hover:bg-muted"
                            onClick={() => setMenuFormulaExpression((prev) => `${prev}{${f.name}}`)}
                          >
                            {`{${f.name}}`}
                          </button>
                        ))}
                    </div>
                    {!validation.ok ? (
                      <p className="text-[11px] text-destructive">{validation.error}</p>
                    ) : previewText ? (
                      <p className="truncate text-[11px] text-muted-foreground">
                        {isChinese ? "首行预览" : "Preview"}: <span className="font-medium text-foreground">{previewText}</span>
                      </p>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 w-full text-xs"
                      disabled={!validation.ok}
                      onClick={() => {
                        commitFormula();
                        setColumnMenu(null);
                      }}
                    >
                      {isChinese ? "应用公式" : "Apply formula"}
                    </Button>
                  </div>
                );
              })() : null}

              <div className="space-y-1 border-t border-border pt-2">
                {onSort ? (
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 flex-1 justify-start px-2 text-xs"
                      onClick={() => {
                        onSort([{ fieldId: activeMenuField.id, direction: "asc" }]);
                        setColumnMenu(null);
                      }}
                    >
                      <ArrowUp className="mr-1 h-3.5 w-3.5" />
                      A → Z
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 flex-1 justify-start px-2 text-xs"
                      onClick={() => {
                        onSort([{ fieldId: activeMenuField.id, direction: "desc" }]);
                        setColumnMenu(null);
                      }}
                    >
                      <ArrowDown className="mr-1 h-3.5 w-3.5" />
                      Z → A
                    </Button>
                  </div>
                ) : null}

                {activeMenuFieldIndex >= 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-full justify-start px-2 text-xs"
                    onClick={() => {
                      const nextFreeze = freezeColumnCount === activeMenuFieldIndex + 1 ? 0 : activeMenuFieldIndex + 1;
                      handleColumnFreeze(nextFreeze);
                      setColumnMenu(null);
                    }}
                  >
                    {freezeColumnCount === activeMenuFieldIndex + 1 ? (
                      <>
                        <PinOff className="mr-1.5 h-3.5 w-3.5" />
                        Unfreeze column
                      </>
                    ) : (
                      <>
                        <Pin className="mr-1.5 h-3.5 w-3.5" />
                        Freeze up to column
                      </>
                    )}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 w-full justify-start px-2 text-xs"
                  disabled={visibleFields.length <= 1}
                  onClick={() => {
                    saveLayout({ ...layout, hidden: [...new Set([...layout.hidden, activeMenuField.id])] });
                    setColumnMenu(null);
                  }}
                >
                  <EyeOff className="mr-1.5 h-3.5 w-3.5" />
                  Hide field
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 w-full justify-start px-2 text-xs text-destructive hover:text-destructive"
                  disabled={activeMenuFieldBound || document.fields.length <= 1}
                  onClick={() => {
                    applyFieldMutation(removeTableField(document, activeMenuField.id));
                    setColumnMenu(null);
                  }}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  {t("structuredTable.deleteField")}
                </Button>
              </div>
            </div>
          </>
        ) : null}

        {statisticMenu && statisticField ? (
          <>
            <div className="fixed inset-0 z-40" onMouseDown={() => setStatisticMenu(null)} />
            <div
              role="menu"
              aria-label={isChinese ? "列汇总统计" : "Column summary"}
              className="absolute bottom-10 z-50 w-44 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              style={{ left: statMenuLeft }}
            >
              {availableStatisticsForField(statisticField.type).map((kind) => {
                const activeKind: ColumnStatisticKind =
                  layout.statistics?.[statisticField.id] ??
                  (visibleFields[0]?.id === statisticField.id ? "count" : "none");
                return (
                  <button
                    key={kind}
                    type="button"
                    role="menuitemradio"
                    aria-checked={activeKind === kind}
                    className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-accent"
                    onClick={() => {
                      saveLayout({
                        ...layout,
                        statistics: { ...layout.statistics, [statisticField.id]: kind },
                      });
                      setStatisticMenu(null);
                    }}
                  >
                    <span>{statisticLabel(kind, isChinese)}</span>
                    {activeKind === kind ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </div>

      {/* Relation Record Picker Dialog */}
      <Dialog
        open={Boolean(relationModal && relationField && relationRecord)}
        onOpenChange={(open) => {
          if (!open) setRelationModal(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5">
              <Link2 className="h-4 w-4" />
              {relationField?.name ?? (isChinese ? "关联记录" : "Link records")}
            </DialogTitle>
          </DialogHeader>
          {relationField && relationRecord ? (
            !relationField.relation?.targetMemoId ? (
              <p className="text-sm text-muted-foreground">
                {isChinese ? "请先在列头菜单中选择要关联的数据表。" : "Choose a target table in the column header menu first."}
              </p>
            ) : !relationTargetDoc ? (
              <p className="text-sm text-muted-foreground">
                {isChinese ? "正在加载关联表数据..." : "Loading target table..."}
              </p>
            ) : (
              <div className="space-y-3">
                <Input
                  value={relationSearch}
                  placeholder={isChinese ? "搜索关联记录..." : "Search records..."}
                  onChange={(event) => setRelationSearch(event.target.value)}
                />
                <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
                  {relationTargetDoc.records
                    .map((row) => ({
                      id: row.id,
                      label: getTargetRecordLabel(relationTargetDoc, row, relationField.relation?.displayFieldId),
                    }))
                    .filter((item) => !relationSearch.trim() || item.label.toLowerCase().includes(relationSearch.trim().toLowerCase()))
                    .map((item) => {
                      const currentIds = stringItems(relationRecord.cells[relationField.id] ?? null);
                      const selected = currentIds.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-left text-sm transition-colors ${
                            selected ? "border-primary bg-primary/10 text-foreground" : "border-border/70 hover:bg-muted/60"
                          }`}
                          onClick={() => {
                            const nextIds = selected
                              ? currentIds.filter((id) => id !== item.id)
                              : [...currentIds, item.id];
                            onEditTable((table) => updateTableCell(table, relationRecord.id, relationField.id, nextIds));
                          }}
                        >
                          <span className="truncate">{item.label}</span>
                          {selected ? <Check className="h-4 w-4 shrink-0 text-primary" /> : <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                        </button>
                      );
                    })}
                </div>
              </div>
            )
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Attachment Manager Dialog */}
      <Dialog
        open={Boolean(attachmentModal && attachmentField && attachmentRecord)}
        onOpenChange={(open) => {
          if (!open) setAttachmentModal(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{attachmentField?.name ?? t("structuredTable.types.attachment")}</DialogTitle>
          </DialogHeader>
          {attachmentField && attachmentRecord ? renderAttachmentManager(attachmentField, attachmentRecord) : null}
        </DialogContent>
      </Dialog>

      {/* Record Detail Dialog (Row Expand) */}
      <Dialog
        open={Boolean(expandedRecord)}
        onOpenChange={(open) => {
          if (!open) setExpandedRecordId(null);
        }}
      >
        <DialogContent className="max-h-[82vh] max-w-xl overflow-y-auto">
          <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-6">
            <DialogTitle className="truncate">
              {expandedRecord
                ? String(expandedRecord.cells[orderedFields[0]?.id ?? ""] || expandedRecord.id)
                : ""}
            </DialogTitle>
            {expandedRecord && !readOnly ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  onChangeDocument(removeTableRecord(document, expandedRecord.id));
                  setExpandedRecordId(null);
                }}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                {t("structuredTable.deleteRecord")}
              </Button>
            ) : null}
          </DialogHeader>

          {expandedRecord ? (
            <div className="space-y-3 pt-1">
              {orderedFields.map((field) => {
                const value = expandedRecord.cells[field.id] ?? null;
                const fieldReadOnly = readOnly || computedFieldIds.has(field.id);
                return (
                  <div key={field.id} className="space-y-1">
                    <div className="text-xs font-medium text-muted-foreground">{field.name}</div>
                    {field.type === "checkbox" ? (
                      <div className="flex items-center gap-2 py-1">
                        <Checkbox
                          checked={value === true}
                          disabled={fieldReadOnly}
                          onCheckedChange={(checked) => {
                            onEditTable((table) => updateTableCell(table, expandedRecord.id, field.id, checked === true));
                          }}
                        />
                      </div>
                    ) : field.type === "select" ? (
                      <TableSelect
                        className="h-8 w-full rounded-md border border-input bg-card px-2 text-sm text-foreground"
                        value={typeof value === "string" ? value : ""}
                        disabled={fieldReadOnly}
                        onValueChange={(next) => {
                          onEditTable((table) => updateTableCell(table, expandedRecord.id, field.id, next || null));
                        }}
                      >
                        <TableOption value="">—</TableOption>
                        {(field.options ?? []).map((opt) => (
                          <TableOption key={opt} value={opt}>
                            {opt}
                          </TableOption>
                        ))}
                      </TableSelect>
                    ) : field.type === "multi_select" ? (
                      <div className="flex flex-wrap gap-1.5 py-1">
                        {(() => {
                          const selected = stringItems(value);
                          const allChoices = [...new Set([...(field.options ?? []), ...selected])];
                          const { choiceMap } = buildSelectChoices(field.options, selected, isDark);
                          return allChoices.map((option) => {
                            const active = selected.includes(option);
                            const style = choiceMap[option];
                            return (
                              <button
                                key={option}
                                type="button"
                                disabled={fieldReadOnly}
                                onClick={() => {
                                  const next = active ? selected.filter((item) => item !== option) : [...selected, option];
                                  onEditTable((table) => updateTableCell(table, expandedRecord.id, field.id, next));
                                }}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium transition-opacity ${
                                  active ? "ring-1 ring-primary" : "opacity-55 hover:opacity-85"
                                }`}
                                style={{
                                  backgroundColor: style?.backgroundColor,
                                  color: style?.color,
                                }}
                              >
                                {active ? <Check className="h-3 w-3" /> : null}
                                {option}
                              </button>
                            );
                          });
                        })()}
                      </div>
                    ) : field.type === "relation" ? (
                      <div className="flex flex-wrap items-center gap-1.5 py-1">
                        {resolveRelationLabels(field, stringItems(value)).map((label, idx) => (
                          <span
                            key={`${label}-${idx}`}
                            className="inline-flex items-center rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200"
                          >
                            {label}
                          </span>
                        ))}
                        {!fieldReadOnly ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={() => {
                              if (field.relation?.targetMemoId) onEnsureTargetTable?.(field.relation.targetMemoId);
                              setRelationSearch("");
                              setRelationModal({ recordId: expandedRecord.id, fieldId: field.id });
                            }}
                          >
                            <Plus className="mr-1 h-3 w-3" />
                            {isChinese ? "选择关联" : "Link"}
                          </Button>
                        ) : null}
                      </div>
                    ) : field.type === "lookup" ? (
                      <div className="flex flex-wrap gap-1.5 py-1">
                        {getLookupValues(field, expandedRecord).length > 0 ? (
                          getLookupValues(field, expandedRecord).map((val, idx) => (
                            <span
                              key={`${val}-${idx}`}
                              className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                            >
                              {val}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </div>
                    ) : field.type === "formula" ? (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5 text-sm">
                        <span className="font-medium text-foreground">
                          {value === null || value === undefined || value === "" ? "—" : String(value)}
                        </span>
                        {field.formula?.expression ? (
                          <code className="max-w-[60%] truncate text-[11px] text-muted-foreground">
                            ƒ {field.formula.expression}
                          </code>
                        ) : null}
                      </div>
                    ) : field.type === "date" || field.type === "datetime" ? (
                      <DatePicker
                        label={field.name}
                        withTime={field.type === "datetime"}
                        value={typeof value === "string" ? value : ""}
                        disabled={fieldReadOnly}
                        onChange={(next) => {
                          onEditTable((table) => updateTableCell(table, expandedRecord.id, field.id, next || null));
                        }}
                      />
                    ) : field.type === "attachment" ? (
                      <div className="rounded-md border border-border/70 p-2">
                        {renderAttachmentManager(field, expandedRecord)}
                      </div>
                    ) : field.type === "number" ? (
                      <Input
                        type="number"
                        disabled={fieldReadOnly}
                        value={value === null || value === undefined ? "" : String(value)}
                        onChange={(event) => {
                          const raw = event.target.value.trim();
                          const parsed = raw === "" ? null : Number(raw);
                          onEditTable((table) =>
                            updateTableCell(table, expandedRecord.id, field.id, parsed !== null && Number.isFinite(parsed) ? parsed : null),
                          );
                        }}
                      />
                    ) : field.type === "url" ? (
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="url"
                          disabled={fieldReadOnly}
                          value={typeof value === "string" ? value : ""}
                          onChange={(event) => {
                            onEditTable((table) => updateTableCell(table, expandedRecord.id, field.id, event.target.value || null));
                          }}
                        />
                        {typeof value === "string" && resolveSafeTableUrl(value) ? (
                          <a
                            href={resolveSafeTableUrl(value)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={t("structuredTable.openUrl", { url: resolveSafeTableUrl(value)! })}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border text-foreground hover:bg-muted"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    ) : (
                      <Textarea
                        rows={2}
                        disabled={fieldReadOnly}
                        value={value === null || value === undefined ? "" : String(value)}
                        onChange={(event) => {
                          onEditTable((table) => updateTableCell(table, expandedRecord.id, field.id, event.target.value || null));
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
