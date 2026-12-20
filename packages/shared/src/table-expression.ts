import type { TableCellValue, TableDocument, TableField, TableRecord } from "./table";

export type ExpressionValue = string | number | boolean | null | string[];

type Token =
  | { type: "number"; value: number; pos: number }
  | { type: "string"; value: string; pos: number }
  | { type: "boolean"; value: boolean; pos: number }
  | { type: "null"; pos: number }
  | { type: "field"; ref: string; pos: number }
  | { type: "ident"; value: string; pos: number }
  | { type: "op"; value: string; pos: number }
  | { type: "lparen"; pos: number }
  | { type: "rparen"; pos: number }
  | { type: "comma"; pos: number };

type AstNode =
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "field"; ref: string }
  | { kind: "unary"; op: "-" | "!"; operand: AstNode }
  | { kind: "binary"; op: string; left: AstNode; right: AstNode }
  | { kind: "call"; name: string; args: AstNode[] };

const TWO_CHAR_OPS = new Set(["==", "!=", "<=", ">=", "&&", "||"]);
const ONE_CHAR_OPS = new Set(["+", "-", "*", "/", "%", "<", ">", "!"]);

const tokenize = (source: string): Token[] => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "{") {
      const start = i;
      i += 1;
      let ref = "";
      while (i < source.length && source[i] !== "}") {
        if (source[i] === "\\" && i + 1 < source.length) {
          i += 1;
        }
        ref += source[i]!;
        i += 1;
      }
      if (i >= source.length || source[i] !== "}") {
        throw new Error(`Unclosed field reference at position ${start + 1}`);
      }
      i += 1;
      const trimmed = ref.trim();
      if (!trimmed) throw new Error(`Empty field reference at position ${start + 1}`);
      tokens.push({ type: "field", ref: trimmed, pos: start });
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i += 1;
      let str = "";
      while (i < source.length && source[i] !== quote) {
        if (source[i] === "\\" && i + 1 < source.length) {
          i += 1;
          const esc = source[i]!;
          str += esc === "n" ? "\n" : esc === "t" ? "\t" : esc;
        } else {
          str += source[i]!;
        }
        i += 1;
      }
      if (i >= source.length || source[i] !== quote) {
        throw new Error(`Unterminated string literal at position ${start + 1}`);
      }
      i += 1;
      tokens.push({ type: "string", value: str, pos: start });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < source.length && /[0-9]/.test(source[i + 1]!))) {
      const start = i;
      let raw = "";
      let hasDot = false;
      while (i < source.length && (/[0-9]/.test(source[i]!) || (!hasDot && source[i] === "."))) {
        if (source[i] === ".") hasDot = true;
        raw += source[i]!;
        i += 1;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) throw new Error(`Invalid number "${raw}" at position ${start + 1}`);
      tokens.push({ type: "number", value: num, pos: start });
      continue;
    }
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: "op", value: two, pos: i });
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ type: "op", value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", pos: i });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", pos: i });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", pos: i });
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      let ident = "";
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i]!)) {
        ident += source[i]!;
        i += 1;
      }
      const lower = ident.toLowerCase();
      if (lower === "true") tokens.push({ type: "boolean", value: true, pos: start });
      else if (lower === "false") tokens.push({ type: "boolean", value: false, pos: start });
      else if (lower === "null") tokens.push({ type: "null", pos: start });
      else tokens.push({ type: "ident", value: ident, pos: start });
      continue;
    }
    throw new Error(`Unexpected character "${ch}" at position ${i + 1}`);
  }
  return tokens;
};

class ExpressionParser {
  private index = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  private consume(): Token {
    const tok = this.tokens[this.index];
    if (!tok) throw new Error("Unexpected end of expression");
    this.index += 1;
    return tok;
  }

  parse(): AstNode {
    if (!this.tokens.length) return { kind: "literal", value: null };
    const expr = this.parseOr();
    if (this.index < this.tokens.length) {
      const extra = this.tokens[this.index]!;
      throw new Error(`Unexpected token at position ${extra.pos + 1}`);
    }
    return expr;
  }

  private parseOr(): AstNode {
    let left = this.parseAnd();
    while (this.peek()?.type === "op" && (this.peek() as { value: string }).value === "||") {
      this.consume();
      left = { kind: "binary", op: "||", left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): AstNode {
    let left = this.parseEquality();
    while (this.peek()?.type === "op" && (this.peek() as { value: string }).value === "&&") {
      this.consume();
      left = { kind: "binary", op: "&&", left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): AstNode {
    let left = this.parseComparison();
    while (this.peek()?.type === "op" && ["==", "!="].includes((this.peek() as { value: string }).value)) {
      const op = (this.consume() as { value: string }).value;
      left = { kind: "binary", op, left, right: this.parseComparison() };
    }
    return left;
  }

  private parseComparison(): AstNode {
    let left = this.parseAdditive();
    while (this.peek()?.type === "op" && ["<", "<=", ">", ">="].includes((this.peek() as { value: string }).value)) {
      const op = (this.consume() as { value: string }).value;
      left = { kind: "binary", op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    while (this.peek()?.type === "op" && ["+", "-"].includes((this.peek() as { value: string }).value)) {
      const op = (this.consume() as { value: string }).value;
      left = { kind: "binary", op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary();
    while (this.peek()?.type === "op" && ["*", "/", "%"].includes((this.peek() as { value: string }).value)) {
      const op = (this.consume() as { value: string }).value;
      left = { kind: "binary", op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): AstNode {
    const next = this.peek();
    if (next?.type === "op" && (next.value === "-" || next.value === "!")) {
      this.consume();
      return { kind: "unary", op: next.value, operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const tok = this.consume();
    if (tok.type === "number" || tok.type === "string" || tok.type === "boolean") {
      return { kind: "literal", value: tok.value };
    }
    if (tok.type === "null") {
      return { kind: "literal", value: null };
    }
    if (tok.type === "field") {
      return { kind: "field", ref: tok.ref };
    }
    if (tok.type === "lparen") {
      const inner = this.parseOr();
      const close = this.peek();
      if (close?.type !== "rparen") {
        throw new Error(`Expected ")" at position ${(close?.pos ?? tok.pos) + 1}`);
      }
      this.consume();
      return inner;
    }
    if (tok.type === "ident") {
      if (this.peek()?.type !== "lparen") {
        throw new Error(`Unknown identifier "${tok.value}". Wrap field names in {${tok.value}} or prop("${tok.value}").`);
      }
      this.consume(); // '('
      const args: AstNode[] = [];
      if (this.peek()?.type !== "rparen") {
        args.push(this.parseOr());
        while (this.peek()?.type === "comma") {
          this.consume();
          args.push(this.parseOr());
        }
      }
      if (this.peek()?.type !== "rparen") {
        throw new Error(`Expected ")" after arguments of ${tok.value}()`);
      }
      this.consume();
      const name = tok.value.toUpperCase();
      if (name === "PROP") {
        if (args.length !== 1 || args[0]?.kind !== "literal" || typeof args[0].value !== "string") {
          throw new Error('prop() requires a single string field name, e.g. prop("Price")');
        }
        return { kind: "field", ref: args[0].value.trim() };
      }
      return { kind: "call", name, args };
    }
    throw new Error(`Unexpected token at position ${tok.pos + 1}`);
  }
}

const astCache = new Map<string, AstNode>();

export const parseFormulaExpression = (source: string): AstNode => {
  const trimmed = source.trim();
  const cached = astCache.get(trimmed);
  if (cached) return cached;
  const ast = new ExpressionParser(tokenize(trimmed)).parse();
  if (astCache.size > 200) astCache.clear();
  astCache.set(trimmed, ast);
  return ast;
};

const toNumber = (value: ExpressionValue): number => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const toStringVal = (value: ExpressionValue): string => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
};

const isEmptyVal = (value: ExpressionValue): boolean =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

const isTruthy = (value: ExpressionValue): boolean => {
  if (value === null || value === undefined || value === false || value === 0 || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
};

const parseDateMs = (value: ExpressionValue): number | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? `${value.trim()}T00:00:00Z` : value.trim().replace(" ", "T");
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
};

const flattenNumbers = (values: ExpressionValue[]): number[] => {
  const nums: number[] = [];
  for (const val of values) {
    if (typeof val === "number" && Number.isFinite(val)) nums.push(val);
    else if (typeof val === "string" && val.trim() !== "" && Number.isFinite(Number(val))) nums.push(Number(val));
  }
  return nums;
};

const normalizeCellForExpression = (value: TableCellValue): ExpressionValue => {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === "string" ? item : item.filename)).filter(Boolean);
  }
  return value ?? null;
};

const resolveFieldByRef = (fields: readonly TableField[], ref: string): TableField | undefined =>
  fields.find((f) => f.id === ref) ?? fields.find((f) => f.name === ref);

const collectAstFieldRefs = (node: AstNode, out: Set<string>) => {
  if (node.kind === "field") out.add(node.ref);
  else if (node.kind === "unary") collectAstFieldRefs(node.operand, out);
  else if (node.kind === "binary") {
    collectAstFieldRefs(node.left, out);
    collectAstFieldRefs(node.right, out);
  } else if (node.kind === "call") {
    for (const arg of node.args) collectAstFieldRefs(arg, out);
  }
};

export const extractFormulaFieldRefs = (source: string): string[] => {
  if (!source.trim()) return [];
  const refs = new Set<string>();
  collectAstFieldRefs(parseFormulaExpression(source), refs);
  return [...refs];
};

export const validateFormulaExpression = (
  source: string,
  fields: readonly TableField[],
  selfFieldId?: string,
): { ok: true } | { ok: false; error: string } => {
  if (!source.trim()) return { ok: true };
  try {
    const ast = parseFormulaExpression(source);
    const refs = new Set<string>();
    collectAstFieldRefs(ast, refs);
    for (const ref of refs) {
      const target = resolveFieldByRef(fields, ref);
      if (!target) return { ok: false, error: `Unknown field: ${ref}` };
      if (selfFieldId && target.id === selfFieldId) {
        return { ok: false, error: `Circular reference to self: ${target.name}` };
      }
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

export const evaluateFormulaExpression = (
  source: string,
  document: TableDocument,
  record: TableRecord,
  options?: {
    visiting?: Set<string>;
    resolveFieldValue?: (field: TableField) => ExpressionValue;
    now?: Date;
  },
): string | number | boolean | null => {
  if (!source.trim()) return null;
  const ast = parseFormulaExpression(source);
  const visiting = options?.visiting ?? new Set<string>();
  const now = options?.now ?? new Date();

  const evalNode = (node: AstNode): ExpressionValue => {
    switch (node.kind) {
      case "literal":
        return node.value;
      case "field": {
        const field = resolveFieldByRef(document.fields, node.ref);
        if (!field) throw new Error(`#FIELD?(${node.ref})`);
        if (options?.resolveFieldValue) return options.resolveFieldValue(field);
        if (field.type === "formula") {
          if (visiting.has(field.id)) throw new Error("#CYCLE!");
          visiting.add(field.id);
          try {
            return evaluateFormulaExpression(field.formula?.expression ?? "", document, record, {
              ...options,
              visiting,
            });
          } finally {
            visiting.delete(field.id);
          }
        }
        return normalizeCellForExpression(record.cells[field.id] ?? null);
      }
      case "unary": {
        const v = evalNode(node.operand);
        return node.op === "!" ? !isTruthy(v) : -toNumber(v);
      }
      case "binary": {
        if (node.op === "&&") return isTruthy(evalNode(node.left)) && isTruthy(evalNode(node.right));
        if (node.op === "||") return isTruthy(evalNode(node.left)) || isTruthy(evalNode(node.right));
        const l = evalNode(node.left);
        const r = evalNode(node.right);
        switch (node.op) {
          case "+":
            if (typeof l === "string" || typeof r === "string") return `${toStringVal(l)}${toStringVal(r)}`;
            return toNumber(l) + toNumber(r);
          case "-":
            return toNumber(l) - toNumber(r);
          case "*":
            return toNumber(l) * toNumber(r);
          case "/": {
            const denom = toNumber(r);
            return denom === 0 ? null : toNumber(l) / denom;
          }
          case "%": {
            const denom = toNumber(r);
            return denom === 0 ? null : toNumber(l) % denom;
          }
          case "==":
            return Array.isArray(l) || Array.isArray(r) ? toStringVal(l) === toStringVal(r) : l === r;
          case "!=":
            return Array.isArray(l) || Array.isArray(r) ? toStringVal(l) !== toStringVal(r) : l !== r;
          case "<":
            return typeof l === "string" && typeof r === "string" ? l < r : toNumber(l) < toNumber(r);
          case "<=":
            return typeof l === "string" && typeof r === "string" ? l <= r : toNumber(l) <= toNumber(r);
          case ">":
            return typeof l === "string" && typeof r === "string" ? l > r : toNumber(l) > toNumber(r);
          case ">=":
            return typeof l === "string" && typeof r === "string" ? l >= r : toNumber(l) >= toNumber(r);
          default:
            throw new Error(`Unsupported operator: ${node.op}`);
        }
      }
      case "call": {
        const { name, args } = node;
        if (name === "IF") {
          return isTruthy(args[0] ? evalNode(args[0]) : false)
            ? (args[1] ? evalNode(args[1]) : null)
            : (args[2] ? evalNode(args[2]) : null);
        }
        const vals = args.map(evalNode);
        switch (name) {
          case "AND":
            return vals.every(isTruthy);
          case "OR":
            return vals.some(isTruthy);
          case "NOT":
            return !isTruthy(vals[0] ?? null);
          case "EMPTY":
            return isEmptyVal(vals[0] ?? null);
          case "COALESCE":
            return vals.find((v) => !isEmptyVal(v)) ?? null;
          case "SUM":
            return flattenNumbers(vals).reduce((a, b) => a + b, 0);
          case "AVG": {
            const nums = flattenNumbers(vals);
            return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
          }
          case "MIN": {
            const nums = flattenNumbers(vals);
            return nums.length ? Math.min(...nums) : null;
          }
          case "MAX": {
            const nums = flattenNumbers(vals);
            return nums.length ? Math.max(...nums) : null;
          }
          case "ROUND": {
            const n = toNumber(vals[0] ?? 0);
            const digits = Math.max(0, Math.min(10, Math.floor(toNumber(vals[1] ?? 0))));
            const factor = 10 ** digits;
            return Math.round(n * factor) / factor;
          }
          case "FLOOR":
            return Math.floor(toNumber(vals[0] ?? 0));
          case "CEIL":
            return Math.ceil(toNumber(vals[0] ?? 0));
          case "ABS":
            return Math.abs(toNumber(vals[0] ?? 0));
          case "CONCAT":
            return vals.map(toStringVal).join("");
          case "LOWER":
            return toStringVal(vals[0] ?? "").toLowerCase();
          case "UPPER":
            return toStringVal(vals[0] ?? "").toUpperCase();
          case "TRIM":
            return toStringVal(vals[0] ?? "").trim();
          case "LEN": {
            const first = vals[0] ?? "";
            return Array.isArray(first) ? first.length : toStringVal(first).length;
          }
          case "CONTAINS": {
            const haystack = vals[0] ?? "";
            const needle = toStringVal(vals[1] ?? "").toLowerCase();
            if (Array.isArray(haystack)) return haystack.some((item) => item.toLowerCase().includes(needle));
            return toStringVal(haystack).toLowerCase().includes(needle);
          }
          case "REPLACE":
            return toStringVal(vals[0] ?? "").replaceAll(toStringVal(vals[1] ?? ""), toStringVal(vals[2] ?? ""));
          case "LEFT":
            return toStringVal(vals[0] ?? "").slice(0, Math.max(0, Math.floor(toNumber(vals[1] ?? 0))));
          case "RIGHT": {
            const s = toStringVal(vals[0] ?? "");
            const n = Math.max(0, Math.floor(toNumber(vals[1] ?? 0)));
            return n === 0 ? "" : s.slice(-n);
          }
          case "COUNT": {
            const first = vals[0] ?? null;
            if (Array.isArray(first)) return first.length;
            return vals.filter((v) => !isEmptyVal(v)).length;
          }
          case "JOIN": {
            const first = vals[0] ?? [];
            const sep = vals[1] === undefined ? ", " : toStringVal(vals[1]);
            return Array.isArray(first) ? first.join(sep) : toStringVal(first);
          }
          case "INCLUDES": {
            const first = vals[0] ?? [];
            const target = toStringVal(vals[1] ?? "");
            return Array.isArray(first) ? first.includes(target) : toStringVal(first).includes(target);
          }
          case "NOW":
            return now.toISOString();
          case "TODAY":
            return now.toISOString().slice(0, 10);
          case "DAYS_BETWEEN": {
            const a = parseDateMs(vals[0] ?? null);
            const b = parseDateMs(vals[1] ?? null);
            return a === null || b === null ? null : Math.round((b - a) / 86_400_000);
          }
          case "MINUTES_BETWEEN": {
            const a = parseDateMs(vals[0] ?? null);
            const b = parseDateMs(vals[1] ?? null);
            return a === null || b === null ? null : Math.round((b - a) / 60_000);
          }
          case "YEAR": {
            const ms = parseDateMs(vals[0] ?? null);
            return ms === null ? null : new Date(ms).getUTCFullYear();
          }
          case "MONTH": {
            const ms = parseDateMs(vals[0] ?? null);
            return ms === null ? null : new Date(ms).getUTCMonth() + 1;
          }
          case "DAY": {
            const ms = parseDateMs(vals[0] ?? null);
            return ms === null ? null : new Date(ms).getUTCDate();
          }
          default:
            throw new Error(`#FUNC?(${name})`);
        }
      }
    }
  };

  const result = evalNode(ast);
  if (Array.isArray(result)) return result.join(", ");
  return result;
};
