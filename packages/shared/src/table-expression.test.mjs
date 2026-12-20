import { describe, expect, test } from "bun:test";
import {
  evaluateFormulaExpression,
  extractFormulaFieldRefs,
  validateFormulaExpression,
} from "./table-expression.ts";

const doc = {
  schemaVersion: 3,
  fields: [
    { id: "f_name", name: "商品", type: "text" },
    { id: "f_price", name: "单价", type: "number" },
    { id: "f_qty", name: "数量", type: "number" },
    { id: "f_tags", name: "标签", type: "multi_select", options: ["热门", "新品"] },
    { id: "f_start", name: "开始", type: "date" },
    { id: "f_end", name: "结束", type: "date" },
    { id: "f_total", name: "总价", type: "formula", formula: { expression: "{单价} * {数量}" } },
    { id: "f_label", name: "摘要", type: "formula", formula: { expression: 'CONCAT({商品}, ": ¥", ROUND({总价}, 1))' } },
  ],
  views: [{ id: "default", name: "", match: "all", filters: [], sorts: [] }],
  records: [
    {
      id: "r1",
      cells: {
        f_name: "咖啡豆",
        f_price: 49.5,
        f_qty: 3,
        f_tags: ["热门", "新品"],
        f_start: "2026-12-01",
        f_end: "2026-12-10",
        f_total: null,
        f_label: null,
      },
    },
  ],
};

describe("table-expression Notion/Teable formula engine", () => {
  test("evaluates arithmetic, prop() / {} references, nested formulas, and functions", () => {
    const row = doc.records[0];
    expect(evaluateFormulaExpression("{单价} * {数量}", doc, row)).toBe(148.5);
    expect(evaluateFormulaExpression('prop("单价") * prop("数量")', doc, row)).toBe(148.5);
    expect(evaluateFormulaExpression('CONCAT({商品}, ": ¥", ROUND({总价}, 1))', doc, row)).toBe("咖啡豆: ¥148.5");
    expect(evaluateFormulaExpression('IF({总价} > 100, "大单", "小单")', doc, row)).toBe("大单");
    expect(evaluateFormulaExpression("DAYS_BETWEEN({开始}, {结束})", doc, row)).toBe(9);
    expect(evaluateFormulaExpression("COUNT({标签})", doc, row)).toBe(2);
    expect(evaluateFormulaExpression('INCLUDES({标签}, "热门")', doc, row)).toBe(true);
    expect(evaluateFormulaExpression('JOIN({标签}, " / ")', doc, row)).toBe("热门 / 新品");
    expect(evaluateFormulaExpression("AVG(10, 20, 30)", doc, row)).toBe(20);
  });

  test("validates syntax, unknown fields, and prevents circular self-references", () => {
    expect(validateFormulaExpression("{单价} * {数量}", doc.fields, "f_total")).toEqual({ ok: true });
    expect(validateFormulaExpression("{不存在} + 1", doc.fields, "f_total").ok).toBe(false);
    expect(validateFormulaExpression("{总价} + 1", doc.fields, "f_total").ok).toBe(false);
    expect(validateFormulaExpression("IF({单价} > 0", doc.fields, "f_total").ok).toBe(false);
    expect(extractFormulaFieldRefs('IF({单价} > 0, prop("数量"), 0)')).toEqual(["单价", "数量"]);
  });

  test("detects indirect circular formula chains cleanly", () => {
    const cyclic = {
      ...doc,
      fields: [
        { id: "a", name: "A", type: "formula", formula: { expression: "{B} + 1" } },
        { id: "b", name: "B", type: "formula", formula: { expression: "{A} + 1" } },
      ],
      records: [{ id: "r1", cells: { a: null, b: null } }],
    };
    expect(() => evaluateFormulaExpression("{B} + 1", cyclic, cyclic.records[0], { visiting: new Set(["a"]) })).toThrow("#CYCLE!");
  });
});
