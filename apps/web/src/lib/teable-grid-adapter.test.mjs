import { describe, expect, test } from "bun:test";
import {
  applyTableView,
  getTargetRecordLabel,
  parseTableDocument,
  resolveLookupCellValues,
  serializeTableDocument,
  TABLE_RECORD_LIMIT,
  updateTableCell,
} from "@edgeever/shared";
import {
  buildColumnStatistics,
  buildSelectChoices,
  buildTeableGridTheme,
  buildTsvFromSelection,
  coercePastedText,
  computeColumnStatisticText,
  parseCellEditValue,
  parseTsvMatrix,
  reorderVisibleColumns,
  resolveOrderedColumns,
  serializeMatrixToTsv,
} from "./teable-grid-adapter.ts";

const fields = [
  { id: "f_title", name: "Title", type: "text" },
  { id: "f_status", name: "Status", type: "select", options: ["Todo", "Doing", "Done"] },
  { id: "f_score", name: "Score", type: "number" },
  { id: "f_done", name: "Done", type: "checkbox" },
  { id: "f_url", name: "Link", type: "url" },
];

describe("teable-grid-adapter", () => {
  test("resolveOrderedColumns respects saved order, hidden fields, and never hides all columns", () => {
    const layout = { order: ["f_score", "f_title"], hidden: ["f_done"], widths: {} };
    const { ordered, visible } = resolveOrderedColumns(fields, layout);
    expect(ordered.map((f) => f.id)).toEqual(["f_score", "f_title", "f_status", "f_done", "f_url"]);
    expect(visible.map((f) => f.id)).toEqual(["f_score", "f_title", "f_status", "f_url"]);

    const allHidden = resolveOrderedColumns(fields, {
      order: [],
      hidden: fields.map((f) => f.id),
      widths: {},
    });
    expect(allHidden.visible.length).toBe(fields.length);
  });

  test("reorderVisibleColumns moves dragged column accurately even with hidden columns", () => {
    const layout = { order: ["f_title", "f_status", "f_score", "f_done", "f_url"], hidden: ["f_status"], widths: {} };
    // Visible order: [f_title (0), f_score (1), f_done (2), f_url (3)]
    const next = reorderVisibleColumns(fields, layout, [0], 2);
    expect(next.order).toEqual(["f_status", "f_score", "f_done", "f_title", "f_url"]);
  });

  test("parseCellEditValue normalizes all EdgeEver field types", () => {
    expect(parseCellEditValue(fields[0], { type: "Text", data: "Hello" })).toBe("Hello");
    expect(parseCellEditValue(fields[0], { type: "Text", data: "" })).toBe(null);
    expect(parseCellEditValue(fields[1], { type: "Select", data: { id: "Doing", title: "Doing" } })).toBe("Doing");
    expect(parseCellEditValue(fields[1], { type: "Select", data: null })).toBe(null);
    expect(parseCellEditValue(fields[2], { type: "Number", data: "42.5" })).toBe(42.5);
    expect(parseCellEditValue(fields[2], { type: "Number", data: "not-a-number" })).toBe(null);
    expect(parseCellEditValue(fields[3], { type: "Boolean", data: true })).toBe(true);
    expect(parseCellEditValue(fields[4], { type: "Link", data: ["https://example.com"] })).toBe("https://example.com");
  });

  test("clipboard TSV round-trip and paste coercion handle quotes, newlines, and types", () => {
    const records = [
      { id: "r1", cells: { f_title: "Task A", f_status: "Todo", f_score: 10, f_done: false, f_url: "https://a.test" } },
      { id: "r2", cells: { f_title: "Line1\nLine2", f_status: "Done", f_score: 99, f_done: true, f_url: "" } },
    ];
    const tsv = buildTsvFromSelection({ type: "Cells", ranges: [[0, 0], [3, 1]] }, fields, records);
    expect(tsv).toBe('Task A\tTodo\t10\tfalse\n"Line1\nLine2"\tDone\t99\ttrue');
    const parsed = parseTsvMatrix(`${tsv}\n`);
    expect(parsed).toEqual([
      ["Task A", "Todo", "10", "false"],
      ["Line1\nLine2", "Done", "99", "true"],
    ]);
    expect(serializeMatrixToTsv(parsed)).toBe(tsv);

    expect(coercePastedText(fields[2], "1,234.5")).toBe(1234.5);
    expect(coercePastedText(fields[2], "abc")).toBeUndefined();
    expect(coercePastedText(fields[3], "✓")).toBe(true);
    expect(coercePastedText(fields[3], "0")).toBe(false);
  });

  test("buildSelectChoices includes unknown existing value and adapts to dark mode", () => {
    const light = buildSelectChoices(["Todo", "Done"], "Legacy", false);
    const dark = buildSelectChoices(["Todo", "Done"], "Legacy", true);
    expect(light.choiceSorted.map((c) => c.name)).toEqual(["Todo", "Done", "Legacy"]);
    expect(light.choiceMap.Todo.backgroundColor).not.toBe(dark.choiceMap.Todo.backgroundColor);
    expect(buildTeableGridTheme(false).themeKey).toBe("light");
    expect(buildTeableGridTheme(true).themeKey).toBe("dark");
  });

  test("Phase 2: supports multi_select, relation, lookup round-trip and cross-table resolution", () => {
    expect(TABLE_RECORD_LIMIT).toBeGreaterThanOrEqual(10_000);

    const projectDoc = {
      schemaVersion: 3,
      fields: [
        { id: "p_name", name: "Project", type: "text" },
        { id: "p_owner", name: "Owner", type: "text" },
      ],
      views: [{ id: "default", name: "", match: "all", filters: [], sorts: [] }],
      records: [
        { id: "proj_1", cells: { p_name: "Alpha Launch", p_owner: "Alice" } },
        { id: "proj_2", cells: { p_name: "Beta Migration", p_owner: "Bob" } },
      ],
    };

    const taskDoc = {
      schemaVersion: 3,
      fields: [
        { id: "t_name", name: "Task", type: "text" },
        { id: "t_tags", name: "Tags", type: "multi_select", options: ["Frontend", "CF", "Urgent"] },
        { id: "t_proj", name: "Project", type: "relation", relation: { targetMemoId: "memo_projects", displayFieldId: "p_name" } },
        { id: "t_owner", name: "Owner", type: "lookup", lookup: { relationFieldId: "t_proj", targetFieldId: "p_owner" } },
      ],
      views: [{ id: "default", name: "", match: "all", filters: [], sorts: [] }],
      records: [
        { id: "task_1", cells: { t_name: "Ship Grid", t_tags: ["Frontend", "CF"], t_proj: ["proj_1", "proj_2"], t_owner: null } },
      ],
    };

    const serialized = serializeTableDocument(taskDoc);
    const parsed = parseTableDocument(serialized);
    expect(parsed).not.toBeNull();
    expect(parsed.fields[1].type).toBe("multi_select");
    expect(parsed.fields[2].relation).toEqual({ targetMemoId: "memo_projects", displayFieldId: "p_name" });
    expect(parsed.fields[3].lookup).toEqual({ relationFieldId: "t_proj", targetFieldId: "p_owner" });
    expect(parsed.records[0].cells.t_tags).toEqual(["Frontend", "CF"]);
    expect(parsed.records[0].cells.t_proj).toEqual(["proj_1", "proj_2"]);

    // Test multi_select edit parsing and paste coercion
    expect(
      parseCellEditValue(parsed.fields[1], { type: "Select", data: [{ id: "CF", title: "CF" }, "Urgent"] }),
    ).toEqual(["CF", "Urgent"]);
    expect(coercePastedText(parsed.fields[1], "Frontend, Urgent; CF")).toEqual(["Frontend", "Urgent", "CF"]);

    // Test filter on multi_select
    const filtered = applyTableView(parsed, parsed.records, {
      id: "default",
      name: "",
      match: "all",
      filters: [{ fieldId: "t_tags", operator: "contains", value: "cf" }],
      sorts: [],
    });
    expect(filtered).toHaveLength(1);

    // Test cross-table relation label & lookup resolution
    const targets = new Map([["memo_projects", projectDoc]]);
    expect(getTargetRecordLabel(projectDoc, projectDoc.records[0], "p_name")).toBe("Alpha Launch");
    expect(resolveLookupCellValues(parsed, parsed.records[0], parsed.fields[3], targets)).toEqual(["Alice", "Bob"]);

    // Test updateTableCell on multi_select & relation
    const updated = updateTableCell(parsed, "task_1", "t_tags", ["Urgent"]);
    expect(updated.records[0].cells.t_tags).toEqual(["Urgent"]);
  });

  test("Phase 2: computes column statistics for text, number, checkbox, and lookup columns", () => {
    const records = [
      { id: "r1", cells: { f_title: "A", f_status: "Todo", f_score: 10, f_done: true, f_url: "" } },
      { id: "r2", cells: { f_title: "B", f_status: "Todo", f_score: 20, f_done: false, f_url: "https://x.test" } },
      { id: "r3", cells: { f_title: "", f_status: "Done", f_score: 30, f_done: true, f_url: "" } },
    ];
    expect(computeColumnStatisticText(fields[0], records, "count", true)).toBe("计数 3");
    expect(computeColumnStatisticText(fields[0], records, "filled", true)).toBe("非空 2");
    expect(computeColumnStatisticText(fields[0], records, "empty", true)).toBe("空值 1");
    expect(computeColumnStatisticText(fields[1], records, "unique", true)).toBe("去重 2");
    expect(computeColumnStatisticText(fields[2], records, "sum", true)).toBe("求和 60");
    expect(computeColumnStatisticText(fields[2], records, "avg", true)).toBe("平均 20");
    expect(computeColumnStatisticText(fields[2], records, "min", true)).toBe("最小 10");
    expect(computeColumnStatisticText(fields[2], records, "max", true)).toBe("最大 30");
    expect(computeColumnStatisticText(fields[3], records, "checked", true)).toBe("已勾选 2");
    expect(computeColumnStatisticText(fields[3], records, "percentChecked", true)).toBe("勾选率 67%");

    const stats = buildColumnStatistics(fields, records, { f_score: "sum", f_done: "percentChecked" }, false);
    expect(stats.f_title.total).toBe("Count 3");
    expect(stats.f_score.total).toBe("Sum 60");
    expect(stats.f_done.total).toBe("Checked % 67%");
  });
});
