# EdgeEver Table Formula and Automation Engine

Status: future architecture design, not fully implemented. This document describes target architecture and decisions that still require confirmation. It is not a current capability list.

## 1. Goals and constraints

EdgeEver has extended its existing table model with multiple views, basic formulas, and record-level rules. The next stage should provide composable formulas and automation for status logs, time in state, rework counts, and completion times.

- Reuse table documents, records, field IDs, shared code, and synchronization. Do not create a separate project-task model.
- Apply the same field and rule semantics to tables, boards, calendars, public forms, and MCP.
- Use formula fields for dynamic calculation, automation for triggers and writes, and attribute history for real changes.
- Share one expression model between visual and formula editors.
- Prevent offline replay, undo, restore, and multi-device conflicts from rerunning automation or silently overwriting history.

## 2. Boundary between the first version and future design

The first version includes multiple views, basic formulas, conditions, and record-level rules. General attribute history, history-list functions, dual-mode editors, cascade configuration, and custom function libraries are future design work.

Before expanding the feature set, the following contracts must be fixed.

- Whether formula fields can participate in server-side filtering, sorting, and full-text search.
- Which snapshot conditions and actions read when multiple rules match.
- The semantics of nulls, field clearing, and timezone-aware timestamps.
- How sync, restore, conflict resolution, and undo avoid rerunning rules.
- The read and storage budget after SharedTableStore version snapshots grow.

## 3. Design choices

| Decision | Current recommendation | Constraint |
| --- | --- | --- |
| Formula configuration | Visual and text editing share one model | Preserve complex expressions as formula blocks. |
| Attribute history | Define event semantics before choosing storage | Do not lock storage before payload and sync budgets are measured. |
| History retention | Retain by default and require explicit cleanup | Cleanup is a synchronized change with visible impact. |
| Custom function scope | Create in a table and publish to a workspace explicitly | Publishing needs stable versions, references, and upgrade impact. |
| Formula syntax | Multiple editing forms share evaluation rules | Editors must not interpret the same expression differently. |
| Automation cascade | Disabled by default and explicitly enabled | Record the source and detect cycles. |
| User-defined logic | Pure functions plus separate actions | Keep side effects in actions for preview and rollback. |

## 4. Target architecture

```text
Visual editor ───┐
Formula editor ──┴── Shared expression model
                           │
                  Parse, type-check, evaluate
                  ├── Formula fields
                  ├── Automation rules and actions
                  ├── Custom pure functions
                  └── Attribute history reads
                           │
                  Current values and event results
                           │
                    EdgeEver persistence and sync
```

| Layer | Responsibility |
| --- | --- |
| Expression model | Reference fields by stable ID and support serialization, validation, and round trips between editors. |
| Function catalog and type system | Provide signatures, parameter and return types, descriptions, and completion metadata. |
| Evaluator | Compute from current values, history, and trigger context with locatable errors. Never silently replace errors with null. |
| Automation executor | Process triggers, conditions, ordered actions, and variables with one shared operation time and atomic commit. |
| Attribute history | Create events only for real changes and persist them under an explicit synchronization protocol. |
| Editor | Provide type hints, function documentation, error locations, and record previews. |
| Sync and restore | Apply data results without rerunning rules. Merge history and current-value conflicts separately. |

## 5. Calculation and automation semantics

### 5.1 Formulas

Formulas reference fields by ID. Renaming a field does not change the reference. A formula field is a read-time projection. Materialization requires a separate decision.

Numeric operations require numeric operands in the current implementation. Null does not silently become zero. An explicit null function can be added later, but its semantics must be defined first.

Calendar dates and timezone-aware timestamps are different types. Calendar-date calculations must not shift with the client timezone. Timestamp calculations use timezone-aware values. The clock-skew policy for offline devices must be defined before cross-device duration claims are made.

### 5.2 Rule execution

Rules have triggers, conditions, and ordered actions. A rule runs once at the business-operation entry point. Sync replay, conflict handling, import, backup restore, and undo restore apply results without rerunning rules.

The target contract is as follows.

- Trigger matching uses the original user change. Action writes do not implicitly trigger another rule.
- Matching rules run in configuration order.
- A later rule reads one current result snapshot for both its condition and actions. This prevents conditions from seeing the original value while actions see a modified value.
- One business operation shares one trigger time and execution context.
- Calculation, type-checking, or action-validation failure rolls back the complete operation.
- Explicit cascades record source rules and execution associations. Cycles are observable and report a failure reason.

The current shared implementation has conditions read `edited` and actions read `result`, which differs from the target contract. Code and tests must converge before the target behavior is presented as complete.

### 5.3 Field writes

Formula fields are read-only. Ordinary writes validate field types, date formats, select options, and attachment structure. Null and select-clearing behavior must be unified before multiple assignment is described as fully supported.

## 6. Data and history model

### 6.1 Configuration location

Table configuration stores formulas, automation rules, and table-private functions. Workspace-published functions belong to workspace configuration, and tables reference stable identifiers and versions. The exact workspace storage location must be checked against current workspace sync, permissions, and backup behavior.

### 6.2 Field tracking

Each field can enable history tracking and a retention policy. Disabling tracking does not delete existing events. Re-enabling starts a new history interval. History cannot reconstruct changes from before tracking was enabled. Renaming preserves the field ID. Formula projections are not tracked by default.

### 6.3 Event contract

An event contains at least a unique event ID, field ID, old value, new value, event time, change source, and an operation association when available. Event IDs support multi-device deduplication. Event time is the time of the change rather than sync arrival time. Sources distinguish user edits, automation, import, and external API operations.

Enum events should retain enough option information to remain understandable after an option is renamed or removed. Record actor information only when the identity context is reliable. Offline or anonymous changes do not always have an actor.

### 6.4 Storage location remains open

The earlier preference was to embed events in `TableRecord`. That decision remains provisional. SharedTableStore currently writes a complete `cells_json` row into version snapshots when a record changes. If each snapshot repeats an increasingly large event array, a record with `k` historical events can create quadratic cumulative snapshot payload growth.

This risk must be measured with Markdown payloads, Base64 expansion, `memo_revisions`, D1 row limits, backups, and offline-sync reads. Candidate designs include embedded events and append-only events in SharedTableStore. The final choice requires synchronization cursors, deletion markers, and restore semantics.

## 7. Server queries and formula projections

When formula fields have no materialized storage value, local Web views and server SQL queries can produce different results. One of the following designs must be selected with evidence.

- The first version rejects formula fields in server-side filters, sorts, and indexes with a clear error.
- The server implements the same queryable computed projection as Web and documents the cost and budget.
- Writes materialize formula results and formula-definition changes trigger backfill and index rebuilds.

Until a design is selected, the server must not use an empty raw cell as a substitute for a computed result. Full-text projections must also define whether formula values are included and how definition changes refresh the projection.

## 8. Sync, conflicts, undo, and restore

- Merge history events by event ID. Keep current-value conflict handling separate. History merge does not resolve the current value conflict.
- Current table writes use table-level revision and content-hash protection. Concurrent changes to different records can still conflict at table scope. Safe disjoint-row merging requires a separate design.
- Cleanup is a synchronized change. The system must retain enough information to stop an old offline copy from re-uploading deleted events. Reclamation depends on devices, sync cursors, and backups. It must not use an unsupported fixed retention period.
- Undo and restore apply data results without rerunning rules. Current Web behavior is mainly single-snapshot undo, so the first version must not promise a complete undo stack or Redo.
- Offline events keep local event time and use one display-time policy. The product must decide whether clock skew is accepted, surfaced, or corrected.

## 9. Compatibility and migration

- Tables without new features keep their existing read and write behavior.
- New configuration uses explicit versions or compatible parsing. Legacy clients cannot overwrite configuration they cannot represent.
- Do not fabricate history for old records. Record real changes only after tracking is enabled.
- Define history references for field deletion, option renaming, copying, import and export, and backup restore.
- Rollback stops new-format writes while preserving reads and backups. It does not force a downgrade or silently delete data.
- Maintain a read/write matrix for every version and entry point. Desktop Sidecar, Android USB devices, iOS, MCP, and public forms require their own evidence.

## 10. Phased implementation and acceptance

| Phase | Content | Acceptance focus |
| --- | --- | --- |
| P1 Shared engine | Unify expression, type, and invocation paths, plus function metadata and editor contracts. | Consistent behavior across entries, visible type errors, and atomic MCP batch paths. |
| P2 Query boundary | Define formula semantics for server filtering, sorting, indexes, and full-text search. | No frontend/server result divergence, with observable cost and failure behavior. |
| P3 Attribute history | Field tracking, event contract, transactions, undo, and multi-device merge. | Storage design passes payload and read-budget measurements. Offline events are deduplicated. |
| P4 History calculations | List, date, adjacent-event, and aggregate functions. | User formulas can implement logs, durations, rework counts, and status paths. |
| P5 Dual-mode editor | Visual configuration, formula editing, completion, and previews. | Lossless round trips and locatable errors for complex formula blocks. |
| P6 Custom functions and cascades | Workspace publishing, version references, cascades, and observable cycles. | Upgrade impact is explicit and existing formulas do not change meaning silently. |
| P7 Cross-client acceptance | Desktop Sidecar, mobile, MCP, public forms, and offline devices. | The version matrix covers read, write, restore, conflict, and rule execution count. |

## 11. Risks and open questions

| Risk | Direction |
| --- | --- |
| Record and sync payload growth | Measure embedded and append-only event designs before choosing storage. |
| Old offline copies reviving cleaned history | Design deletion markers and reclamation around cursors, devices, and backups. |
| Dates, timezones, and daylight saving time | Separate calendar dates from time points and define clock-skew behavior. |
| Function updates affecting tables | Use stable version references, list callers, and require user-confirmed upgrades. |
| Expensive formula evaluation | Use representative measurements to choose visible limits. Do not silently truncate. |
| Source and actor privacy | Define public-form and API sources and record only reliable identity data. |
| Workspace function storage | Review workspace configuration, permissions, sync, and backup before P6. |

## 12. Status-log example

After enabling history on a status field, a formula field can read the history, sort it by time, and format the time, old status, and new status as lines of text. The same history can calculate rework count, accumulated work, testing time, or the latest completion time.

When a dynamic result must be persisted, automation can write it into an ordinary field. History facts, formula projections, and persisted fields should remain distinct.
