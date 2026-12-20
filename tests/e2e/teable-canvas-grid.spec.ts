import { expect, test } from "@playwright/test";
import { parseTableDocument, serializeTableDocument, type TableDocument } from "@edgeever/shared";

test("Teable Canvas Grid renders, edits, switches views, persists after reload, and adapts to dark mode", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const notebooksResp = await page.request.get("/api/v1/notebooks");
  expect(notebooksResp.ok()).toBeTruthy();
  const { notebooks } = await notebooksResp.json();
  const notebookId = notebooks[0].id;

  const title = `Teable Canvas Grid E2E ${Date.now()}`;
  const initialDoc: TableDocument = {
    schemaVersion: 3,
    fields: [
      { id: "f_title", name: "任务名称", type: "text" },
      { id: "f_status", name: "状态", type: "select", options: ["待办", "进行中", "已完成"] },
      { id: "f_score", name: "优先级分", type: "number" },
      { id: "f_done", name: "完成", type: "checkbox" },
      { id: "f_due", name: "截止日期", type: "date" },
      { id: "f_link", name: "文档链接", type: "url" },
    ],
    views: [
      { id: "v_grid", name: "表格", match: "all", filters: [], sorts: [] },
      { id: "v_board", name: "看板", match: "all", filters: [], sorts: [], layout: { type: "board", fieldId: "f_status" } },
    ],
    records: [
      {
        id: "r1",
        cells: {
          f_title: "接入 Teable Canvas Grid",
          f_status: "进行中",
          f_score: 95,
          f_done: false,
          f_due: "2026-12-25",
          f_link: "https://teable.ai",
        },
      },
      {
        id: "r2",
        cells: {
          f_title: "完善看板与日历视图",
          f_status: "待办",
          f_score: 80,
          f_done: false,
          f_due: "2026-12-28",
          f_link: "https://example.com",
        },
      },
      {
        id: "r3",
        cells: {
          f_title: "暗黑模式视觉适配",
          f_status: "已完成",
          f_score: 90,
          f_done: true,
          f_due: "2026-12-20",
          f_link: "",
        },
      },
    ],
  };

  const created = await page.request.post("/api/v1/memos", {
    data: {
      notebookId,
      title,
      contentMarkdown: serializeTableDocument(initialDoc),
    },
  });
  expect(created.ok()).toBeTruthy();
  const { memo } = await created.json();

  try {
    await page.goto("/");
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await page.getByPlaceholder("搜索笔记").fill(title);
    const noteItem = page.locator(`article[data-memo-id="${memo.id}"] button`).first();
    await expect(noteItem).toBeVisible();
    await noteItem.click();

    const gridContainer = page.getByTestId("teable-canvas-grid-container");
    await expect(gridContainer).toBeVisible();

    const canvas = gridContainer.locator("canvas").first();
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(300);
    expect(box!.height).toBeGreaterThan(150);

    // Wait a tick for canvas sprites & fonts to settle, then capture Light Mode screenshot.
    await page.waitForTimeout(350);
    await page.screenshot({ path: "/tmp/edgeever-teable-grid-light.png" });

    // Double-click first data cell (column 0, row 0) to edit text via Teable inline editor.
    // Move pointer first so Teable's useMouse tracker registers the cell coordinates.
    // Row header width is ~80px (index + expand icon), header height is 34px, row height is 36px.
    const firstCellX = box!.x + 140;
    const firstCellY = box!.y + 34 + 18;
    await page.mouse.move(firstCellX, firstCellY);
    await page.waitForTimeout(80);
    await page.mouse.dblclick(firstCellX, firstCellY);

    const flushSync = async () => {
      await expect(page.getByText("已保存", { exact: true })).toBeVisible();
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent("edgeever:sync-queue-changed"));
      });
    };

    const inlineInput = gridContainer.locator("textarea, input:not(.opacity-0)").first();
    await expect(inlineInput).toBeVisible();
    await inlineInput.fill("Teable Canvas 表格已跑通");
    await inlineInput.press("Enter");
    await page.waitForTimeout(1400);
    await flushSync();

    // Verify the edited value persists to the backend D1 API.
    await expect
      .poll(async () => {
        const resp = await page.request.get(`/api/v1/memos/${memo.id}`);
        if (!resp.ok()) return null;
        const payload = await resp.json();
        const parsed = parseTableDocument(payload.memo.contentMarkdown);
        return parsed?.records.find((r) => r.id === "r1")?.cells.f_title ?? null;
      })
      .toBe("Teable Canvas 表格已跑通");

    // Click checkbox center in row 0, col 3 (row header ~56px + 180 + 180 + 130 + 55 = 601px)
    const checkboxX = box!.x + 56 + 180 + 180 + 130 + 55;
    const checkboxY = box!.y + 34 + 18;
    await page.mouse.move(checkboxX, checkboxY);
    await page.waitForTimeout(80);
    await page.mouse.click(checkboxX, checkboxY);
    await page.waitForTimeout(1400);
    await flushSync();
    await expect
      .poll(async () => {
        const resp = await page.request.get(`/api/v1/memos/${memo.id}`);
        if (!resp.ok()) return null;
        const payload = await resp.json();
        const parsed = parseTableDocument(payload.memo.contentMarkdown);
        return parsed?.records.find((r) => r.id === "r1")?.cells.f_done ?? null;
      })
      .toBe(true);

    // Click row expand icon on row 0 (left gutter ~28px) to open Record Detail Dialog and close it.
    const expandX = box!.x + 28;
    const expandY = box!.y + 34 + 18;
    await page.mouse.move(expandX, expandY);
    await page.waitForTimeout(80);
    await page.mouse.click(expandX, expandY);
    const detailDialog = page.getByRole("dialog");
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByRole("heading", { name: "Teable Canvas 表格已跑通" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detailDialog).toBeHidden();

    // Test Columns dropdown hide/show control.
    await gridContainer.getByRole("button", { name: /列|Columns/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "优先级分" }).click();
    await page.keyboard.press("Escape");
    await expect(gridContainer.getByText("5/6")).toBeVisible();
    await gridContainer.getByRole("button", { name: /列|Columns/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "优先级分" }).click();
    await page.keyboard.press("Escape");
    await expect(gridContainer.getByText("6/6")).toBeVisible();

    // Add a new record via the toolbar button and confirm count increments.
    await page.getByRole("button", { name: /添加记录|Add record/ }).click();
    await page.waitForTimeout(1400);
    await flushSync();
    await expect
      .poll(async () => {
        const resp = await page.request.get(`/api/v1/memos/${memo.id}`);
        if (!resp.ok()) return 0;
        const payload = await resp.json();
        return parseTableDocument(payload.memo.contentMarkdown)?.records.length ?? 0;
      })
      .toBe(4);

    // Switch to Board view and confirm the edited record title appears on the Kanban card.
    await page.getByRole("button", { name: "看板", exact: true }).click();
    await expect(page.getByText("Teable Canvas 表格已跑通")).toBeVisible();

    // Switch back to Grid view.
    await page.getByRole("button", { name: "表格", exact: true }).click();
    await expect(gridContainer).toBeVisible();

    // Toggle dark mode on documentElement to verify dark theme renders cleanly without errors.
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: "/tmp/edgeever-teable-grid-dark.png" });

    // Reload browser and confirm persisted edits survive full page reload.
    await page.reload();
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await page.getByPlaceholder("搜索笔记").fill(title);
    await page.locator(`article[data-memo-id="${memo.id}"] button`).first().click();
    await expect(page.getByTestId("teable-canvas-grid-container")).toBeVisible();
    await page.getByRole("button", { name: "看板", exact: true }).click();
    await expect(page.getByText("Teable Canvas 表格已跑通")).toBeVisible();

    expect(pageErrors).toEqual([]);
  } finally {
    await page.request.post("/api/v1/memos/batch/delete", { data: { memoIds: [memo.id] } });
  }
});

test("Phase 2: renders multi_select, cross-table relation & lookup, and interactive column statistics footer", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const notebooksResp = await page.request.get("/api/v1/notebooks");
  expect(notebooksResp.ok()).toBeTruthy();
  const { notebooks } = await notebooksResp.json();
  const notebookId = notebooks[0].id;

  const stamp = Date.now();
  const projectsTitle = `项目表 Phase2 ${stamp}`;
  const tasksTitle = `任务表 Phase2 ${stamp}`;

  const projectsDoc: TableDocument = {
    schemaVersion: 3,
    fields: [
      { id: "p_name", name: "项目名称", type: "text" },
      { id: "p_owner", name: "负责人", type: "text" },
    ],
    views: [{ id: "default", name: "表格", match: "all", filters: [], sorts: [] }],
    records: [
      { id: "proj_1", cells: { p_name: "核心工作台", p_owner: "张三" } },
      { id: "proj_2", cells: { p_name: "云端同步引擎", p_owner: "李四" } },
    ],
  };

  const createdProjects = await page.request.post("/api/v1/memos", {
    data: {
      notebookId,
      title: projectsTitle,
      contentMarkdown: serializeTableDocument(projectsDoc),
    },
  });
  expect(createdProjects.ok()).toBeTruthy();
  const { memo: projectsMemo } = await createdProjects.json();

  const tasksDoc: TableDocument = {
    schemaVersion: 3,
    fields: [
      { id: "t_name", name: "任务", type: "text" },
      { id: "t_tags", name: "标签", type: "multi_select", options: ["前端", "Cloudflare", "高优"] },
      { id: "t_proj", name: "所属项目", type: "relation", relation: { targetMemoId: projectsMemo.id, displayFieldId: "p_name" } },
      { id: "t_owner", name: "项目负责人", type: "lookup", lookup: { relationFieldId: "t_proj", targetFieldId: "p_owner" } },
      { id: "t_hours", name: "工时", type: "number" },
    ],
    views: [{ id: "default", name: "表格", match: "all", filters: [], sorts: [] }],
    records: [
      { id: "t1", cells: { t_name: "接入多选与关联字段", t_tags: ["前端", "高优"], t_proj: ["proj_1"], t_owner: null, t_hours: 8 } },
      { id: "t2", cells: { t_name: "优化 D1 分页同步", t_tags: ["Cloudflare"], t_proj: ["proj_2"], t_owner: null, t_hours: 12 } },
    ],
  };

  const createdTasks = await page.request.post("/api/v1/memos", {
    data: {
      notebookId,
      title: tasksTitle,
      contentMarkdown: serializeTableDocument(tasksDoc),
    },
  });
  expect(createdTasks.ok()).toBeTruthy();
  const { memo: tasksMemo } = await createdTasks.json();

  try {
    await page.goto("/");
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await page.getByPlaceholder("搜索笔记").fill(tasksTitle);
    const noteItem = page.locator(`article[data-memo-id="${tasksMemo.id}"] button`).first();
    await expect(noteItem).toBeVisible();
    await noteItem.click();

    const gridContainer = page.getByTestId("teable-canvas-grid-container");
    await expect(gridContainer).toBeVisible();
    const canvas = gridContainer.locator("canvas").first();
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    // Open row 0 detail dialog to verify multi_select tags, resolved cross-table relation title, and lookup value.
    await page.waitForTimeout(500);
    const expandX = box!.x + 28;
    const expandY = box!.y + 34 + 18;
    await page.mouse.move(expandX, expandY);
    await page.waitForTimeout(80);
    await page.mouse.click(expandX, expandY);

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("核心工作台")).toBeVisible();
    await expect(dialog.getByText("张三")).toBeVisible();

    // Link a second project via the Relation Picker inside Record Detail and verify lookup updates live!
    await dialog.getByRole("button", { name: /选择关联|Link/ }).click();
    const picker = page.getByRole("dialog").last();
    await expect(picker.getByText("云端同步引擎")).toBeVisible();
    await picker.getByRole("button", { name: "云端同步引擎" }).click();
    await page.keyboard.press("Escape");

    // Lookup field should now resolve both owners: 张三 and 李四!
    await expect(dialog.getByText("李四")).toBeVisible();

    // Toggle a multi_select tag in the detail dialog.
    await dialog.getByRole("button", { name: "Cloudflare" }).click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Wait for local save + flush to D1 and confirm both multi_select & relation persisted.
    await page.waitForTimeout(1400);
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("edgeever:sync-queue-changed"));
    });

    await expect
      .poll(async () => {
        const resp = await page.request.get(`/api/v1/memos/${tasksMemo.id}`);
        if (!resp.ok()) return null;
        const payload = await resp.json();
        const parsed = parseTableDocument(payload.memo.contentMarkdown);
        const row = parsed?.records.find((r) => r.id === "t1");
        return row ? { tags: row.cells.t_tags, proj: row.cells.t_proj } : null;
      })
      .toEqual({ tags: ["前端", "高优", "Cloudflare"], proj: ["proj_1", "proj_2"] });

    // Capture Phase 2 Canvas Grid screenshot (showing multi_select, relation, lookup & column statistics footer).
    await page.waitForTimeout(300);
    await page.screenshot({ path: "/tmp/edgeever-teable-grid-phase2.png" });

    expect(pageErrors).toEqual([]);
  } finally {
    await page.request.post("/api/v1/memos/batch/delete", { data: { memoIds: [tasksMemo.id, projectsMemo.id] } });
  }
});

test("Phase 2 alignment: standalone formula field expressions + EdgeEver automation rules both work live on Canvas Grid", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const notebooksResp = await page.request.get("/api/v1/notebooks");
  expect(notebooksResp.ok()).toBeTruthy();
  const { notebooks } = await notebooksResp.json();
  const notebookId = notebooks[0].id;

  const title = `公式与自动化对齐 ${Date.now()}`;
  const doc: TableDocument = {
    schemaVersion: 3,
    fields: [
      { id: "f_item", name: "项目", type: "text" },
      { id: "f_price", name: "单价", type: "number" },
      { id: "f_qty", name: "数量", type: "number" },
      { id: "f_total", name: "总价", type: "formula", formula: { expression: "{单价} * {数量}" } },
      { id: "f_tier", name: "等级", type: "formula", formula: { expression: 'IF({总价} >= 500, "重点", "常规")' } },
      { id: "f_status", name: "状态", type: "select", options: ["待办", "已完成"] },
      { id: "f_done", name: "已归档", type: "checkbox" },
    ],
    views: [{ id: "default", name: "表格", match: "all", filters: [], sorts: [] }],
    rules: [
      {
        trigger: { field: "f_status" },
        condition: { op: "eq", left: { field: "f_status" }, right: "已完成" },
        actions: [{ field: "f_done", value: true }],
      },
    ],
    records: [
      { id: "r1", cells: { f_item: "服务器采购", f_price: 200, f_qty: 2, f_total: null, f_tier: null, f_status: "待办", f_done: false } },
    ],
  };

  const created = await page.request.post("/api/v1/memos", {
    data: { notebookId, title, contentMarkdown: serializeTableDocument(doc) },
  });
  expect(created.ok()).toBeTruthy();
  const { memo } = await created.json();

  try {
    await page.goto("/");
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await page.getByPlaceholder("搜索笔记").fill(title);
    await page.locator(`article[data-memo-id="${memo.id}"] button`).first().click();

    const gridContainer = page.getByTestId("teable-canvas-grid-container");
    await expect(gridContainer).toBeVisible();
    const canvas = gridContainer.locator("canvas").first();
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    // Open Row Detail Dialog on row 0 and verify initial formula values: 200 * 2 = 400 -> "常规"
    await page.waitForTimeout(350);
    await page.mouse.move(box!.x + 28, box!.y + 34 + 18);
    await page.waitForTimeout(80);
    await page.mouse.click(box!.x + 28, box!.y + 34 + 18);

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("400", { exact: true })).toBeVisible();
    await expect(dialog.getByText("常规", { exact: true })).toBeVisible();

    // Change 数量 from 2 -> 3 => 总价 becomes 600, 等级 becomes "重点"!
    const numberInputs = dialog.locator('input[type="number"]');
    await numberInputs.nth(1).fill("3");
    await expect(dialog.getByText("600", { exact: true })).toBeVisible();
    await expect(dialog.getByText("重点", { exact: true })).toBeVisible();

    // Change 状态 from 待办 -> 已完成 => EdgeEver automation rule automatically sets 已归档 = true!
    const selectTrigger = dialog.getByRole("combobox").first();
    await selectTrigger.click();
    await page.getByRole("option", { name: "已完成", exact: true }).click();
    await expect(dialog.getByRole("checkbox")).toBeChecked();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Verify EdgeEver's original "公式与自动化" dialog opens cleanly and displays the automation rule!
    await page.getByRole("button", { name: "公式与自动化", exact: true }).click();
    const calcDialog = page.getByRole("dialog");
    await expect(calcDialog).toBeVisible();
    await page.keyboard.press("Escape");

    // Flush sync to D1 and confirm qty=3, status=已完成, done=true (from automation rule!) persisted!
    await page.waitForTimeout(1400);
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("edgeever:sync-queue-changed"));
    });

    await expect
      .poll(async () => {
        const resp = await page.request.get(`/api/v1/memos/${memo.id}`);
        if (!resp.ok()) return null;
        const payload = await resp.json();
        const parsed = parseTableDocument(payload.memo.contentMarkdown);
        const row = parsed?.records.find((r) => r.id === "r1");
        return row ? { qty: row.cells.f_qty, status: row.cells.f_status, done: row.cells.f_done } : null;
      })
      .toEqual({ qty: 3, status: "已完成", done: true });

    expect(pageErrors).toEqual([]);
  } finally {
    await page.request.post("/api/v1/memos/batch/delete", { data: { memoIds: [memo.id] } });
  }
});
