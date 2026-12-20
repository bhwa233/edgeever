import { TableSelect, TableOption } from "./TableSelect";
import { Checkbox } from "./ui/checkbox";
import { useState } from "react";
import { Calculator, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { checkCalculationTypes, evaluateFormula, getTableViews, TABLE_LAYOUT_SCHEMA_VERSION, type Formula, type TableDocument, type TableField, type TableRule } from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const control = "min-w-0 w-auto max-w-full text-sm";
const binary = ["eq", "add", "subtract", "multiply", "divide", "minutesBetween"] as const;

function Expression({ value, change, fields, variables }: {
  value: Formula; change: (value: Formula) => void; fields: TableField[]; variables?: string[];
}) {
  const { t } = useTranslation();
  const node = value !== null && typeof value === "object" ? value : null;
  const kind = !node ? value === null ? "null" : typeof value : "op" in node ? node.op : "field" in node ? node.previous ? "previous" : "field" : "variable" in node ? "variable" : "triggerTime";
  const choices: Record<string, Formula> = { field: { field: fields[0]!.id }, string: "", number: 0, boolean: true, null: null,
    empty: { op: "empty", value: "" }, if: { op: "if", condition: true, yes: "", no: "" } };
  for (const op of binary) choices[op] = { op, left: 0, right: 0 };
  if (variables) {
    choices.previous = { field: fields[0]!.id, previous: true };
    choices.triggerTime = { triggerTime: true };
    if (variables.length) choices.variable = { variable: variables[0]! };
  }
  const child = (label: string, input: Formula, update: (next: Formula) => void) => <div className="grid gap-1 border-l pl-3">
    <span className="text-xs text-muted-foreground">{t(`calculations.${label}`)}</span>
    <Expression fields={fields} variables={variables} value={input} change={update} />
  </div>;
  return <div className="grid min-w-0 gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <TableSelect aria-label={t("calculations.expression")} className={control} value={kind} onValueChange={next => change(choices[next]!)}>
        {Object.keys(choices).map(key => <TableOption key={key} value={key}>{t(`calculations.${key}`)}</TableOption>)}
      </TableSelect>
      {node && "field" in node && <TableSelect aria-label={t("calculations.field")} className={control} value={node.field} onValueChange={next => change({ ...node, field: next })}>
        {fields.map(field => <TableOption key={field.id} value={field.id}>{field.name}</TableOption>)}
      </TableSelect>}
      {node && "variable" in node && <TableSelect className={control} value={node.variable} onValueChange={next => change({ variable: next })}>
        {variables?.map(name => <TableOption key={name} value={name}>{name}</TableOption>)}
      </TableSelect>}
      {(typeof value === "string" || typeof value === "number") && <Input className="w-40 flex-1" type={typeof value === "number" ? "number" : "text"} value={value}
        onChange={event => change(typeof value === "number" ? Number(event.target.value) : event.target.value)} />}
      {typeof value === "boolean" && <label className="flex items-center gap-2 text-sm"><Checkbox checked={value} onCheckedChange={checked => change(checked === true)} />{String(value)}</label>}
    </div>
    {node && "op" in node && (node.op === "empty" ? child("value", node.value, value => change({ ...node, value })) : node.op === "if" ? <>
      {child("condition", node.condition, condition => change({ ...node, condition }))}
      {child("yes", node.yes, yes => change({ ...node, yes }))}
      {child("no", node.no, no => change({ ...node, no }))}
    </> : <>{child("left", node.left, left => change({ ...node, left }))}{child("right", node.right, right => change({ ...node, right }))}</>)}
  </div>;
}

export function TableCalculations({ document, commit }: { document: TableDocument; commit: (next: TableDocument) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [computed, setComputed] = useState(document.computed ?? {});
  const [rules, setRules] = useState(document.rules ?? []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fields = document.fields.filter(field => field.type !== "attachment" && field.type !== "multi_select" && field.type !== "relation" && field.type !== "lookup" && field.type !== "formula");
  const targets = fields.filter(field => !Object.hasOwn(computed, field.id));
  const views = getTableViews(document);
  const update = (index: number, rule: TableRule) => setRules(rules.map((item, i) => i === index ? rule : item));
  const preview = (id: string) => {
    const record = document.records[0];
    if (!record) return "";
    try { return String(evaluateFormula({ field: id }, record, computed)); }
    catch (failure) { return String(failure); }
  };
  const save = async () => {
    if (!Object.keys(computed).length && !rules.length && !Object.keys(document.computed ?? {}).length && !document.rules?.length) {
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      checkCalculationTypes(fields, computed, rules);
      for (const row of document.records) for (const field of Object.keys(computed)) evaluateFormula({ field }, row, computed);
      const next: TableDocument = { schemaVersion: TABLE_LAYOUT_SCHEMA_VERSION, fields: document.fields, records: document.records,
        views, cellEncoding: document.cellEncoding, computed, rules };
      if (await commit(next)) setOpen(false);
    } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  };
  return <Dialog open={open} onOpenChange={next => {
    if (next) { setComputed(document.computed ?? {}); setRules(document.rules ?? []); setError(""); }
    setOpen(next);
  }}>
    <DialogTrigger asChild><Button variant="ghost" size="sm" disabled={!fields.length}><Calculator className="size-4" />{t("calculations.title")}</Button></DialogTrigger>
    <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{t("calculations.title")}</DialogTitle>
      {Object.keys(computed).map(id => <section key={id} className="grid gap-2 border-b pb-3">
        <div className="flex items-center gap-2"><strong>{fields.find(field => field.id === id)?.name}</strong>
          <output className="min-w-0 flex-1 break-words text-sm text-muted-foreground">{t("calculations.preview")}: {preview(id)}</output>
          <Button variant="ghost" size="icon" aria-label={t("calculations.remove")} onClick={() => { const next = { ...computed }; delete next[id]; setComputed(next); }}><Trash2 /></Button></div>
        <Expression value={computed[id]!} fields={fields} change={value => setComputed({ ...computed, [id]: value })} />
      </section>)}
      <TableSelect aria-label={t("calculations.formula")} placeholder={t("calculations.formula")} className="w-full" value="" onValueChange={next => setComputed({ ...computed, [next]: "" })}>
        {targets.filter(field => !views.some(view => view.layout?.fieldId === field.id)
          && !rules.some(rule => (rule.trigger !== "create" && rule.trigger.field === field.id)
            || rule.actions.some(action => "field" in action && action.field === field.id)))
          .map(field => <TableOption key={field.id} value={field.id}>{field.name}</TableOption>)}
      </TableSelect>
      {rules.map((rule, index) => <section key={index} className="grid gap-3 border-t pt-3">
        <div className="flex items-center gap-2"><strong>{t("calculations.when")}</strong>
          <TableSelect aria-label={t("calculations.when")} className={`${control} flex-1`} value={rule.trigger === "create" ? "" : rule.trigger.field}
            onValueChange={next => update(index, { ...rule, trigger: next ? { field: next } : "create" })}>
            <TableOption value="">{t("calculations.create")}</TableOption>
            {targets.map(field => <TableOption key={field.id} value={field.id}>{field.name} · {t("calculations.changed")}</TableOption>)}
          </TableSelect>
          <Button size="icon" variant="ghost" aria-label={t("calculations.remove")} onClick={() => setRules(rules.filter((_, i) => i !== index))}><Trash2 /></Button>
        </div>
        <span className="text-xs">{t("calculations.condition")}</span>
        <Expression value={rule.condition} variables={[]} fields={fields} change={condition => update(index, { ...rule, condition })} />
        {rule.actions.map((action, i) => {
          const replace = (item: typeof action) => update(index, { ...rule, actions: rule.actions.map((old, pos) => pos === i ? item : old) });
          return <div className="grid gap-2 border-l-2 pl-3" key={i}>
            <div className="flex items-center gap-2">{t("calculations.set")}
              {"field" in action ? <TableSelect aria-label={t("calculations.set")} className={control} value={action.field} onValueChange={next => replace({ ...action, field: next })}>
                {targets.map(field => <TableOption key={field.id} value={field.id}>{field.name}</TableOption>)}
              </TableSelect> : <Input value={action.variable} onChange={event => replace({ ...action, variable: event.target.value })} />}
              <Button size="icon" variant="ghost" aria-label={t("calculations.remove")} onClick={() => update(index, { ...rule, actions: rule.actions.filter((_, pos) => pos !== i) })}><Trash2 /></Button>
            </div>
            <Expression value={action.value} fields={fields} variables={rule.actions.slice(0, i).flatMap(item => "variable" in item ? [item.variable] : [])}
              change={value => replace({ ...action, value })} />
          </div>;
        })}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={!targets.length} onClick={() => update(index, { ...rule, actions: [...rule.actions, { field: targets[0]!.id, value: { triggerTime: true } }] })}><Plus />{t("calculations.set")}</Button>
          <Button variant="outline" size="sm" onClick={() => update(index, { ...rule, actions: [...rule.actions, { variable: "", value: 0 }] })}><Plus />{t("calculations.variable")}</Button>
        </div>
      </section>)}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={() => setRules([...rules, { trigger: "create", condition: true, actions: [] }])}><Plus />{t("calculations.rule")}</Button>
        <Button disabled={busy || rules.some(rule => !rule.actions.length)} onClick={save}>{t("structuredTable.views.apply")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
