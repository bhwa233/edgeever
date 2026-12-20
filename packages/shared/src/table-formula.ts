import type { TableField, TableRecord } from "./table";
import { isCalendarDate } from "./table-view";

export function isTableTimestamp(value: unknown): value is string {
  return typeof value === "string" && isCalendarDate(value.slice(0, 10))
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export type FormulaValue = string | number | boolean | null;
export type Formula = FormulaValue
  | { field: string; previous?: boolean }
  | { triggerTime: true }
  | { variable: string }
  | { op: "empty"; value: Formula }
  | { op: "if"; condition: Formula; yes: Formula; no: Formula }
  | { op: "eq" | "add" | "subtract" | "multiply" | "divide" | "minutesBetween"; left: Formula; right: Formula };

export type TableRule = {
  trigger: "create" | { field: string };
  condition: Formula;
  actions: ({ field: string; value: Formula } | { variable: string; value: Formula })[];
};

function* references(node: Formula): Generator<string> {
  if (!node || typeof node !== "object") return;
  if ("field" in node) yield node.field;
  else if ("op" in node) {
    if (node.op === "empty") yield* references(node.value);
    else if (node.op === "if") {
      yield* references(node.condition);
      yield* references(node.yes);
      yield* references(node.no);
    } else {
      yield* references(node.left);
      yield* references(node.right);
    }
  }
}

export function checkFormulaDependencies(computed: Record<string, Formula>) {
  const visiting = new Set<string>();
  const checked = new Set<string>();
  function visit(id: string) {
    if (checked.has(id) || !Object.hasOwn(computed, id)) return;
    if (visiting.has(id)) throw new Error(`Circular formula: ${[...visiting, id].join(" -> ")}`);
    visiting.add(id);
    for (const dependency of references(computed[id]!)) visit(dependency);
    visiting.delete(id);
    checked.add(id);
  }
  for (const id of Object.keys(computed)) visit(id);
}

// Validate both branches even when the table is empty. Existing documents remain readable.
export function checkCalculationTypes(fields: TableField[], computed: Record<string, Formula>, rules: TableRule[]) {
  checkFormulaDependencies(computed);
  const byId = new Map(fields.map(field => [field.id, field]));
  type Kind = "number" | "boolean" | "string" | "date" | "datetime" | "null";
  const variables = new Map<string, Kind[]>();
  let location = "";
  function fieldKind(id: string): Kind {
    const field = byId.get(id);
    if (!field || field.type === "attachment" || field.type === "multi_select" || field.type === "relation" || field.type === "lookup" || field.type === "formula") {
      throw new Error(`${location}: ${field?.name ?? id}`);
    }
    if (field.type === "checkbox") return "boolean";
    if (field.type === "number" || field.type === "date" || field.type === "datetime") return field.type;
    return "string";
  }
  function expectType(actual: Kind[], expected: Kind, nullable = false) {
    for (const kind of actual) {
      if (kind === expected || (nullable && kind === "null")) continue;
      if (expected === "string" && (kind === "datetime" || kind === "date")) continue;
      throw new Error(`${location}: ${kind} → ${expected}`);
    }
  }
  function types(node: Formula): Kind[] {
    if (node === null) return ["null"];
    if (typeof node === "string") return [isTableTimestamp(node) ? "datetime" : isCalendarDate(node) ? "date" : "string"];
    if (typeof node === "boolean") return ["boolean"];
    if (typeof node === "number") return ["number"];
    if ("field" in node) return [fieldKind(node.field)];
    if ("triggerTime" in node) return ["datetime"];
    if ("variable" in node) {
      const found = variables.get(node.variable);
      if (!found) throw new Error(`${location}: ${node.variable}`);
      return found;
    }
    if (node.op === "empty") {
      types(node.value);
      return ["boolean"];
    }
    if (node.op === "if") {
      expectType(types(node.condition), "boolean");
      return [...new Set([...types(node.yes), ...types(node.no)])];
    }
    const left = types(node.left);
    const right = types(node.right);
    if (node.op === "eq") return ["boolean"];
    if (node.op === "minutesBetween") {
      const expected = left.includes("datetime") || right.includes("datetime") ? "datetime" : "date";
      // Text columns can contain legacy ISO dates; their actual values are checked at evaluation.
      expectType([...left, ...right].filter(kind => kind !== "string"), expected);
    } else {
      expectType([...left, ...right], "number");
    }
    return ["number"];
  }
  for (const [id, expression] of Object.entries(computed)) {
    location = byId.get(id)?.name ?? id;
    expectType(types(expression), fieldKind(id), true);
  }
  for (const [index, rule] of rules.entries()) {
    variables.clear();
    location = `#${index + 1}`;
    expectType(types(rule.condition), "boolean");
    for (const [step, action] of rule.actions.entries()) {
      location = `#${index + 1}.${step + 1} ${"field" in action ? byId.get(action.field)?.name ?? action.field : action.variable}`;
      const actual = types(action.value);
      if ("variable" in action) variables.set(action.variable, actual);
      else expectType(actual, fieldKind(action.field), true);
    }
  }
}

export function calculationFields({ computed = {}, rules = [] }: { computed?: Record<string, Formula>; rules?: TableRule[] }) {
  const ids = new Set(Object.keys(computed));
  for (const expression of Object.values(computed)) for (const id of references(expression)) ids.add(id);
  for (const rule of rules) {
    if (rule.trigger !== "create") ids.add(rule.trigger.field);
    for (const id of references(rule.condition)) ids.add(id);
    for (const action of rule.actions) {
      if ("field" in action) ids.add(action.field);
      for (const id of references(action.value)) ids.add(id);
    }
  }
  return ids;
}

export function evaluateFormula(expression: Formula, row: TableRecord, computed: Record<string, Formula>,
  event?: { previous: TableRecord | null; time: string; variables: Map<string, FormulaValue> }): FormulaValue {
  const path = new Set<string>();
  function read(node: Formula): FormulaValue {
    if (node === null || typeof node !== "object") return node;
    if ("triggerTime" in node) {
      if (!event) throw new Error("Trigger time requires an automation");
      return event.time;
    }
    if ("variable" in node) {
      if (!event?.variables.has(node.variable)) throw new Error(`Unknown variable: ${node.variable}`);
      return event.variables.get(node.variable)!;
    }
    if ("field" in node) {
      const id = node.field;
      if (node.previous) {
        if (!event) throw new Error("Previous values require an automation");
        return event.previous ? evaluateFormula({ field: id }, event.previous, computed) : null;
      }
      if (Object.hasOwn(computed, id)) {
        if (path.has(id)) throw new Error(`Circular formula: ${[...path, id].join(" -> ")}`);
        path.add(id);
        const result = read(computed[id]!);
        path.delete(id);
        return result;
      }
      if (!Object.hasOwn(row.cells, id)) throw new Error(`Unknown field: ${id}`);
      const value = row.cells[id]!;
      if (Array.isArray(value)) throw new Error(`Attachment is not a scalar: ${id}`);
      return value;
    }
    if (node.op === "empty") {
      const value = read(node.value);
      return value === null || value === "";
    }
    if (node.op === "if") {
      const condition = read(node.condition);
      if (typeof condition !== "boolean") throw new Error("Expected a boolean condition");
      return read(condition ? node.yes : node.no);
    }
    const left = read(node.left);
    const right = read(node.right);
    if (node.op === "eq") return left === right;
    if (node.op === "minutesBetween") {
      if (!((isCalendarDate(left) && isCalendarDate(right)) || (isTableTimestamp(left) && isTableTimestamp(right)))) {
        throw new Error("Expected two calendar dates or two timestamps with time zones");
      }
      return (Date.parse(left) - Date.parse(right)) / 60000;
    }
    if (typeof left !== "number" || typeof right !== "number") throw new Error(`Expected numbers for ${node.op}`);
    let result: number;
    switch (node.op) {
      case "add": result = left + right; break;
      case "subtract": result = left - right; break;
      case "multiply": result = left * right; break;
      case "divide": result = left / right; break;
      default: throw new Error("Unknown formula operator");
    }
    if (!Number.isFinite(result)) throw new Error(`Invalid result for ${node.op}`);
    return result;
  }
  return read(expression);
}

export function applyTableRules(fields: TableField[], rules: TableRule[], computed: Record<string, Formula>,
  previous: TableRecord | null, edited: TableRecord, time: string): TableRecord {
  const result = { ...edited, cells: { ...edited.cells } };
  for (const rule of rules) {
    // Only the original edit triggers rules. Action writes never trigger another rule.
    if (rule.trigger === "create" ? previous !== null : !previous || previous.cells[rule.trigger.field] === edited.cells[rule.trigger.field]) continue;
    const event = { previous, time, variables: new Map<string, FormulaValue>() };
    const matches = evaluateFormula(rule.condition, edited, computed, event);
    if (typeof matches !== "boolean") throw new Error("Expected a boolean rule condition");
    if (!matches) continue;
    for (const action of rule.actions) {
      const value = evaluateFormula(action.value, result, computed, event);
      if ("variable" in action) {
        event.variables.set(action.variable, value);
        continue;
      }
      const field = fields.find(item => item.id === action.field);
      if (!field || Object.hasOwn(computed, field.id) || field.type === "attachment" || field.type === "multi_select" || field.type === "relation" || field.type === "lookup" || field.type === "formula") {
        throw new Error(`Invalid target: ${action.field}`);
      }
      const expected = field.type === "checkbox" ? "boolean" : field.type === "number" ? "number" : "string";
      if (value !== null && value !== "" && ((field.type === "datetime" && !isTableTimestamp(value)) || (field.type === "date" && !isCalendarDate(value)))) {
        throw new Error(`Invalid ${field.type} value for ${field.name}`);
      }
      if (value !== null && (typeof value !== expected || (field.type === "select" && !field.options?.includes(String(value))))) {
        throw new Error(`Invalid value for ${field.name}`);
      }
      result.cells[field.id] = value;
    }
  }
  return result;
}
