import { expect, test } from "@playwright/test";

test("existing workspace settings keep the inline list, category rules and notebook shortcuts", async ({ page }) => {
  const { user } = await (await page.request.get("/api/v1/auth/session")).json();
  await page.addInitScript(id => {
    const scope = location.origin.toLowerCase() + "|" + id;
    localStorage.setItem("edgeever:web-workspace:" + scope, JSON.stringify({
      layout: "tree",
      categories: [{ id: "all", rules: [] }, { id: "old", name: "已有分类", rules: [] }],
      visits: [{ id: "memo_demo_overview", at: Date.now() }],
    }));
  }, user.id);
  await page.goto("/notes/memo_demo_overview?notebook=nb_demo_features");
  const sidebar = page.locator("#edgeever-notebook-sidebar");
  await expect(sidebar.locator('[data-notebook-memos] [data-memo-id="memo_demo_overview"]')).toBeVisible();
  await expect(page.locator(".edgeever-workspace-memo-list")).toHaveCount(0);
  const toolbar = page.locator("[data-web-workspace-toolbar]");
  await toolbar.getByRole("button", { name: "功能演示", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Feature Demos" })).toBeVisible();
  await page.getByRole("menuitem", { name: "功能演示", exact: true }).hover();
  await expect(page.getByRole("menuitem", { name: /^功能全景/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await sidebar.getByRole("button", { name: "新建笔记 · 功能演示" }).click();
  await expect(page.getByRole("menuitem", { name: "普通笔记" })).toBeVisible();
  await page.keyboard.press("Escape");
  await sidebar.getByRole("button", { name: "全部笔记", exact: true }).click();
  await expect(page.locator("[data-smart-notes]").getByText("已有分类", { exact: true })).toBeVisible();
});
