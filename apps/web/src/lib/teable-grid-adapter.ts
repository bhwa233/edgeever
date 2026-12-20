import type { TableAttachment, TableCellValue, TableField, TableFieldType, TableRecord } from "@edgeever/shared";
import type { IGridTheme, IInnerCell, ISelectChoice, ISelectChoiceSorted } from "@/components/teable-grid";

export type TableColumnLayout = {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
  freezeColumnCount?: number;
};

export const DEFAULT_COLUMN_WIDTH = 180;
export const DEFAULT_ATTACHMENT_COLUMN_WIDTH = 240;
export const DEFAULT_CHECKBOX_COLUMN_WIDTH = 110;
export const DEFAULT_NUMBER_COLUMN_WIDTH = 130;

export const defaultWidthForField = (field: Pick<TableField, "type">): number => {
  switch (field.type) {
    case "attachment":
      return DEFAULT_ATTACHMENT_COLUMN_WIDTH;
    case "checkbox":
      return DEFAULT_CHECKBOX_COLUMN_WIDTH;
    case "number":
      return DEFAULT_NUMBER_COLUMN_WIDTH;
    default:
      return DEFAULT_COLUMN_WIDTH;
  }
};

export const readTableColumnLayout = (storageKey: string, defaultHidden: string[] = []): TableColumnLayout => {
  const initial: TableColumnLayout = { order: [], hidden: defaultHidden, widths: {}, freezeColumnCount: 1 };
  try {
    const stored = globalThis.localStorage?.getItem(storageKey);
    if (stored === null || stored === undefined) return initial;
    const parsed = JSON.parse(stored) as Partial<TableColumnLayout>;
    if (Array.isArray(parsed?.order) && Array.isArray(parsed?.hidden) && parsed?.widths && typeof parsed.widths === "object") {
      return {
        order: parsed.order.filter((item): item is string => typeof item === "string"),
        hidden: parsed.hidden.filter((item): item is string => typeof item === "string"),
        widths: parsed.widths,
        freezeColumnCount: typeof parsed.freezeColumnCount === "number" ? Math.max(0, parsed.freezeColumnCount) : 1,
      };
    }
  } catch {
    // Ignore malformed browser storage preferences.
  }
  return initial;
};

export const writeTableColumnLayout = (storageKey: string, layout: TableColumnLayout): void => {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(layout));
  } catch {
    // Restricted storage should not break table usage.
  }
};

export const resolveOrderedColumns = <F extends Pick<TableField, "id" | "type">>(
  fields: F[],
  layout: TableColumnLayout,
): { ordered: F[]; visible: F[] } => {
  const remaining = new Map(fields.map((field) => [field.id, field]));
  const ordered: F[] = [];
  for (const id of layout.order) {
    const field = remaining.get(id);
    if (field) {
      ordered.push(field);
      remaining.delete(id);
    }
  }
  ordered.push(...remaining.values());

  const hiddenSet = new Set(layout.hidden);
  const visible = ordered.filter((field) => !hiddenSet.has(field.id));
  return {
    ordered,
    visible: visible.length > 0 ? visible : ordered,
  };
};

export const reorderVisibleColumns = <F extends Pick<TableField, "id" | "type">>(
  fields: F[],
  layout: TableColumnLayout,
  dragVisibleIndices: number[],
  dropVisibleIndex: number,
): TableColumnLayout => {
  const { ordered, visible } = resolveOrderedColumns(fields, layout);
  const draggedIds = dragVisibleIndices
    .map((index) => visible[index]?.id)
    .filter((id): id is string => Boolean(id));
  if (!draggedIds.length) return layout;

  const targetField = visible[dropVisibleIndex];
  const draggedSet = new Set(draggedIds);
  const nextOrder = ordered.map((field) => field.id).filter((id) => !draggedSet.has(id));

  if (!targetField) {
    nextOrder.push(...draggedIds);
  } else {
    const targetPos = nextOrder.indexOf(targetField.id);
    const firstDragVisible = Math.min(...dragVisibleIndices);
    const insertAt = targetPos < 0 ? nextOrder.length : firstDragVisible < dropVisibleIndex ? targetPos + 1 : targetPos;
    nextOrder.splice(insertAt, 0, ...draggedIds);
  }

  return {
    ...layout,
    order: nextOrder,
  };
};

type OptionPaletteEntry = { bg: string; fg: string };

const LIGHT_OPTION_PALETTE: OptionPaletteEntry[] = [
  { bg: "#dbeafe", fg: "#1e40af" },
  { bg: "#dcfce7", fg: "#166534" },
  { bg: "#fef3c7", fg: "#92400e" },
  { bg: "#fce7f3", fg: "#9d174d" },
  { bg: "#ede9fe", fg: "#5b21b6" },
  { bg: "#cffafe", fg: "#155e75" },
  { bg: "#ffedd5", fg: "#9a3412" },
  { bg: "#f1f5f9", fg: "#334155" },
];

const DARK_OPTION_PALETTE: OptionPaletteEntry[] = [
  { bg: "#1e3a5f", fg: "#bfdbfe" },
  { bg: "#14532d", fg: "#bbf7d0" },
  { bg: "#78350f", fg: "#fde68a" },
  { bg: "#831843", fg: "#fbcfe8" },
  { bg: "#4c1d95", fg: "#ddd6fe" },
  { bg: "#164e63", fg: "#a5f3fc" },
  { bg: "#7c2d12", fg: "#fed7aa" },
  { bg: "#334155", fg: "#e2e8f0" },
];

const hashOption = (label: string): number => {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
};

export const buildSelectChoices = (
  options: readonly string[] | undefined,
  currentValue: string | null,
  isDark: boolean,
): { choiceMap: Record<string, ISelectChoice>; choiceSorted: ISelectChoiceSorted[] } => {
  const palette = isDark ? DARK_OPTION_PALETTE : LIGHT_OPTION_PALETTE;
  const names = [...(options ?? [])];
  if (currentValue && !names.includes(currentValue)) {
    names.push(currentValue);
  }
  const choiceMap: Record<string, ISelectChoice> = {};
  const choiceSorted: ISelectChoiceSorted[] = [];

  for (let i = 0; i < names.length; i += 1) {
    const name = names[i]!;
    const color = palette[hashOption(name) % palette.length]!;
    choiceMap[name] = {
      id: name,
      name,
      backgroundColor: color.bg,
      color: color.fg,
    };
    choiceSorted.push({ id: name, name });
  }
  return { choiceMap, choiceSorted };
};

export const parseCellEditValue = (field: TableField, cell: Pick<IInnerCell, "type" | "data">): TableCellValue => {
  switch (field.type) {
    case "checkbox":
      return Boolean(cell.data);
    case "number": {
      if (cell.data === null || cell.data === undefined || cell.data === "") return null;
      if (typeof cell.data === "number") return Number.isFinite(cell.data) ? cell.data : null;
      const trimmed = String(cell.data).trim();
      if (!trimmed) return null;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : null;
    }
    case "select": {
      const raw = cell.data;
      if (raw === null || raw === undefined) return null;
      if (typeof raw === "string") return raw.trim() || null;
      if (Array.isArray(raw)) {
        const last = raw[raw.length - 1];
        if (!last) return null;
        if (typeof last === "string") return last.trim() || null;
        if (typeof last === "object" && "title" in last && typeof last.title === "string") return last.title.trim() || null;
        return null;
      }
      if (typeof raw === "object" && "title" in raw && typeof (raw as { title?: unknown }).title === "string") {
        return ((raw as { title: string }).title).trim() || null;
      }
      return null;
    }
    case "url": {
      const raw = cell.data;
      if (Array.isArray(raw)) {
        const first = raw.find((item): item is string => typeof item === "string" && item.trim().length > 0);
        return first ? first.trim() : null;
      }
      if (typeof raw === "string") return raw.trim() || null;
      return null;
    }
    case "date":
    case "datetime":
    case "text": {
      if (cell.data === null || cell.data === undefined) return null;
      const str = String(cell.data);
      return str === "" ? null : str;
    }
    case "attachment":
      return Array.isArray(cell.data) ? (cell.data as unknown as TableAttachment[]) : [];
  }
};

export const formatCellForClipboard = (field: TableField, value: TableCellValue): string => {
  if (field.type === "checkbox") return value === true ? "true" : "false";
  if (Array.isArray(value)) return value.map((item) => item.filename).join(", ");
  if (value === null || value === undefined) return "";
  return String(value);
};

export const coercePastedText = (field: TableField, raw: string): TableCellValue | undefined => {
  if (field.type === "attachment") return undefined;
  const trimmed = raw.trim();
  switch (field.type) {
    case "checkbox": {
      const lower = trimmed.toLowerCase();
      if (["true", "1", "yes", "y", "✓", "✔", "是"].includes(lower)) return true;
      if (["false", "0", "no", "n", "", "否"].includes(lower)) return false;
      return undefined;
    }
    case "number": {
      if (!trimmed) return null;
      const cleaned = trimmed.replaceAll(",", "");
      const num = Number(cleaned);
      return Number.isFinite(num) ? num : undefined;
    }
    case "select": {
      if (!trimmed) return null;
      return trimmed;
    }
    case "url":
    case "date":
    case "datetime":
      return trimmed || null;
    case "text":
      return raw === "" ? null : raw;
  }
};

export const serializeMatrixToTsv = (matrix: string[][]): string =>
  matrix
    .map((row) =>
      row
        .map((cell) => {
          if (/[\t\r\n"]/.test(cell)) {
            return `"${cell.replaceAll('"', '""')}"`;
          }
          return cell;
        })
        .join("\t"),
    )
    .join("\n");

export const parseTsvMatrix = (text: string): string[][] => {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!normalized) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === "\t") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);
  // Drop single trailing empty row produced by spreadsheet apps ending clipboard text with \n.
  if (rows.length > 1 && rows[rows.length - 1]!.length === 1 && rows[rows.length - 1]![0] === "") {
    rows.pop();
  }
  return rows;
};

export type NormalizedSelectionRange = {
  startCol: number;
  endCol: number;
  startRow: number;
  endRow: number;
};

export const resolveSelectionBounds = (
  selection: { type: string; ranges: [number, number][] },
  colCount: number,
  rowCount: number,
): NormalizedSelectionRange | null => {
  if (!selection.ranges.length || colCount <= 0 || rowCount <= 0) return null;
  if (selection.type === "Cells" && selection.ranges.length >= 2) {
    const [[c1, r1], [c2, r2]] = selection.ranges as [[number, number], [number, number]];
    return {
      startCol: Math.max(0, Math.min(c1, c2)),
      endCol: Math.min(colCount - 1, Math.max(c1, c2)),
      startRow: Math.max(0, Math.min(r1, r2)),
      endRow: Math.min(rowCount - 1, Math.max(r1, r2)),
    };
  }
  if (selection.type === "Rows") {
    const rows = selection.ranges.flatMap(([s, e]) => [Math.min(s, e), Math.max(s, e)]);
    return {
      startCol: 0,
      endCol: colCount - 1,
      startRow: Math.max(0, Math.min(...rows)),
      endRow: Math.min(rowCount - 1, Math.max(...rows)),
    };
  }
  if (selection.type === "Columns") {
    const cols = selection.ranges.flatMap(([s, e]) => [Math.min(s, e), Math.max(s, e)]);
    return {
      startCol: Math.max(0, Math.min(...cols)),
      endCol: Math.min(colCount - 1, Math.max(...cols)),
      startRow: 0,
      endRow: rowCount - 1,
    };
  }
  return null;
};

export const buildTsvFromSelection = (
  selection: { type: string; ranges: [number, number][] },
  columns: TableField[],
  records: TableRecord[],
): string | null => {
  const bounds = resolveSelectionBounds(selection, columns.length, records.length);
  if (!bounds) return null;
  const matrix: string[][] = [];
  for (let r = bounds.startRow; r <= bounds.endRow; r += 1) {
    const record = records[r];
    if (!record) continue;
    const line: string[] = [];
    for (let c = bounds.startCol; c <= bounds.endCol; c += 1) {
      const field = columns[c];
      if (!field) continue;
      line.push(formatCellForClipboard(field, record.cells[field.id] ?? null));
    }
    matrix.push(line);
  }
  return serializeMatrixToTsv(matrix);
};

export const emptyValueForField = (type: TableFieldType): TableCellValue => {
  if (type === "checkbox") return false;
  if (type === "attachment") return [];
  return null;
};

export const buildTeableGridTheme = (isDark: boolean): Partial<IGridTheme> => {
  if (!isDark) {
    return {
      themeKey: "light",
      fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
      fontSizeSM: 13,
      fontSizeXS: 12,
      cellBg: "#ffffff",
      cellBgHovered: "#f8fafc",
      cellBgSelected: "#eff6ff",
      cellLineColor: "#e2e8f0",
      cellLineColorActived: "#2563eb",
      cellTextColor: "#0f172a",
      cellOptionBg: "#f1f5f9",
      cellOptionTextColor: "#1e293b",
      columnHeaderBg: "#f8fafc",
      columnHeaderBgHovered: "#f1f5f9",
      columnHeaderBgSelected: "#e2e8f0",
      columnHeaderNameColor: "#334155",
      columnResizeHandlerBg: "#2563eb",
      rowHeaderTextColor: "#64748b",
      appendRowBg: "#f8fafc",
      appendRowBgHovered: "#f1f5f9",
      iconFgCommon: "#64748b",
      scrollBarBg: "#cbd5e1",
      interactionLineColorCommon: "#cbd5e1",
      interactionLineColorHighlight: "#2563eb",
    };
  }
  return {
    themeKey: "dark",
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    fontSizeSM: 13,
    fontSizeXS: 12,
    cellBg: "#141416",
    cellBgHovered: "#1f1f23",
    cellBgSelected: "#1d2a44",
    cellLineColor: "#27272a",
    cellLineColorActived: "#3b82f6",
    cellTextColor: "#f4f4f5",
    cellOptionBg: "#27272a",
    cellOptionTextColor: "#f4f4f5",
    columnHeaderBg: "#18181b",
    columnHeaderBgHovered: "#232327",
    columnHeaderBgSelected: "#2e2e34",
    columnHeaderNameColor: "#e4e4e7",
    columnResizeHandlerBg: "#3b82f6",
    rowHeaderTextColor: "#a1a1aa",
    appendRowBg: "#18181b",
    appendRowBgHovered: "#232327",
    iconFgCommon: "#a1a1aa",
    scrollBarBg: "#52525b",
    interactionLineColorCommon: "#3f3f46",
    interactionLineColorHighlight: "#3b82f6",
    groupHeaderBgPrimary: "#18181b",
    groupHeaderBgSecondary: "#1f1f23",
    groupHeaderBgTertiary: "#27272a",
  };
};
