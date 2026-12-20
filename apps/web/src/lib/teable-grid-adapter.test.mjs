import { describe, expect, test } from "bun:test";
import {
  buildSelectChoices,
  buildTeableGridTheme,
  buildTsvFromSelection,
  coercePastedText,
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
});
