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
