# EdgeEver 插件开发指南

[English](plugin-development.md)

EdgeEver 支持 **客户端插件（JavaScript）** 与 **无代码主题扩展（声明式 JSON）**，可通过官方/社区市场、公开 GitHub 仓库或 Manifest 地址安装，并随工作区在 Web 与桌面端自动同步（Android / iOS 原生端暂不运行插件）。

> [!NOTE]
> **安全模型**：客户端插件采用受信任代码模型（类似 Obsidian），启用即在客户端 JS 环境运行；`permissions` 与 `networkHosts` 仅用于安装/更新披露，不构成强制沙箱；桌面插件可通过宿主桥访问本地数据、定时任务、窗口材质与本机 Agent。主题包为纯声明式 JSON，不执行任何 JS。

---

## 目录

- [插件规范与 API 速查](#插件规范与-api-速查)
  - [1. 插件清单（`manifest.json`）与入口](#1-插件清单manifestjson与入口)
  - [2. 核心 API 速查（笔记、编辑器、存储、网络、定时任务、AI）](#2-核心-api-速查笔记编辑器存储网络定时任务ai)
  - [3. 宿主托管设置（`settings` Schema）](#3-宿主托管设置settings-schema)
  - [4. 自定义工作台与仪表盘（`ui.sidebar` + `ui.panels`）](#4-自定义工作台与仪表盘uisidebar--uipanels)
  - [5. 桌面窗口材质（`ui.window`）](#5-桌面窗口材质uiwindow)
  - [6. 结构化笔记（图表、多维表格、海报、信息图）](#6-结构化笔记图表多维表格海报信息图)
  - [7. 事件清单（`PluginEventMap`）](#7-事件清单plugineventmap)
  - [8. 标准错误码（`PLUGIN_API_ERROR_CODES`）](#8-标准错误码plugin_api_error_codes)
  - [9. 本机 AI Agent 会话只读扫描（`agentSessions`）](#9-本机-ai-agent-会话只读扫描agentsessions)
  - [10. 执行进度与日志记录（`ui.withProgress` + `logger`）](#10-执行进度与日志记录uiwithprogress--logger)
- [无代码主题扩展（Theme Manifest）](#无代码主题扩展theme-manifest)
- [打包、分发与本地调试](#打包分发与本地调试)

---

## 插件规范与 API 速查

完整 TypeScript 类型以 `@edgeever/plugin-api`（[packages/plugin-api/src/index.ts](../packages/plugin-api/src/index.ts)、[structured-notes.ts](../packages/plugin-api/src/structured-notes.ts)）为准，以下只列项目特有契约与边界。

### 1. 插件清单（`manifest.json`）与入口

```json
{
  "type": "plugin",
  "id": "com.example.recent-notes",
  "name": "Recent Notes",
  "version": "1.0.0",
  "apiVersion": "2",
  "settingsUi": "host",
  "entry": "./main.js",
  "platforms": ["web", "desktop"],
  "permissions": ["notes:read", "ui:commands", "ui:panels"],
  "locales": { "zh-CN": { "name": "最近笔记", "description": "查看最近更新的笔记。" } }
}
```

- **必填**：`type: "plugin"`、`id`（反向域名）、`name`、`version`（SemVer）、`apiVersion: "2"`、`settingsUi: "host"`、`entry`（GitHub 分发固定 `./main.js`）。
- **可选**：`description`、`author`、`locales`（BCP 47 键覆盖 `name`/`description`，≤ 50 项）、`platforms`（`"web" | "desktop" | "android" | "ios"`）、`permissions`、`networkHosts`（纯主机名不含协议/端口/路径，支持 `*.example.com`）、`settings`（宿主表单 Schema，≤ 50 字段）。
- **可用权限标识（披露用）**：`notes:read` `notes:write` `notes:delete` `metadata:read` `metadata:write` `resources:read` `resources:write` `templates:read` `templates:write` `editor:read` `editor:write` `ui:commands` `ui:navigation` `ui:notices` `ui:panels` `ui:embeds` `storage` `secrets` `network` `network:public` `schedules` `ai:generate` `agent-sessions:read`。
- **入口生命周期**：`main.js` 默认导出 `{ activate(context), deactivate?() }`（TS 可用 `definePlugin(...)`）。`activate` 可返回清理函数；所有注册方法均返回 dispose 函数，停用时宿主自动回收。

### 2. 核心 API 速查（笔记、编辑器、存储、网络、定时任务、AI）

| 命名空间 | 对应权限（披露用） | 核心方法 | 项目特有约束 / 说明 |
| :--- | :--- | :--- | :--- |
| **`context.notes`** | `notes:read/write/delete` | `query`, `queryContent`, `get`, `create`, `update`, `editMarkdown`, `delete`, `move`, `pin`, `restore`, `revisions.{list,restore}` | `query` 每页上限 200；`sort` 支持 `updated/created-desc/asc` 与 `title-asc/desc`；`editMarkdown` 用 UTF-16 半开区间 `[from, to)` + `expectedRevision` + `expectedContentHash` |
| **`context.diagrams`** | `notes:read/write` | `get`, `edit` | 结构化图表编辑（见第 6 节） |
| **`context.tables`** | `notes:read/write` | `get`, `edit` | 结构化多维表格编辑（见第 6 节） |
| **`context.posters`** | `notes:read/write` | `capabilities`, `get`, `edit` | 结构化海报编辑（见第 6 节） |
| **`context.infographics`** | `notes:read/write` | `capabilities`, `get`, `edit` | 结构化信息图编辑（见第 6 节） |
| **`context.notebooks`** | `metadata:read/write` | `list`, `create`, `update`, `delete` | `update` 支持 `name`、`parentId`、`sortOrder` |
| **`context.tags`** | `metadata:read/write` | `list`, `rename`, `delete` | 全局标签统计、重命名与删除 |
| **`context.templates`** | `templates:read/write` | `list`, `create`, `update`, `delete`, `use` | `create` 可传正文或 `noteId`；`use(templateId, notebookId)` 创建笔记 |
| **`context.resources`** | `resources:read/write` | `list`, `read`, `upload`, `update`, `rename`, `delete` | 单文件上限 100 MiB；`update` 需 `expectedContentHash` 乐观锁校验 |
| **`context.editor`** | `editor:read/write`, `ui:embeds` | `getSelection`, `replaceSelection`, `insertAtCursor`, `getDocument`, `editMarkdown`, `insertEmbed`, `embeds.register` | 实时编辑保留未保存草稿；`insertEmbed` **必填 `resourceId`**，可选 `previewResourceId`，`data` ≤ 64 KiB，序列化为 `edgeever-plugin-embed` 块 |
| **`context.ui`** | `ui:notices`, `ui:navigation`, `ui:panels` | `showNotice`, `withProgress`, `openNote`, `openNotebook`, `openTag`, `sidebar.{registerItem,registerView,openView,closeView}`, `notifications`, `theme.get`, `window.{getCapabilities,setMaterial}`, `panels.{register,open}` | `withProgress(options, task)` 在右下角托管非阻塞进度卡片与取消信号（无需额外权限，见第 10 节）；`openNote(id, { search?, exitSidebarView? })` 关键词定位（插件侧栏激活时默认停留在当前侧栏，传 `exitSidebarView: true` 切回原生笔记本栏）；`openNotebook(id)` / `openTag(tag)`（自动剥离 `#`）直达视图；`sidebar.registerItem` / `sidebar.registerView` + `panels` 支持按需搭建自定义侧栏与工作台/仪表盘（见第 4 节，`panels` **必填 `purpose`**：`"workflow" \| "dashboard" \| "preview" \| "onboarding"`，禁止自定义设置页，`presentation`: `"dialog" \| "fullscreen" \| "workspace"`）；`shell.set()` 复用宿主 header/toolbar/empty，`beforeClose()` 返回 `boolean` 或确认弹窗对象；`theme.get()` 只读无需权限；`window` 见第 5 节 |
| **`context.logger`** | *(无)* | `debug`, `info`, `warn`, `error` | 写入本机插件日志（最多保留 300 条，自动脱敏并提取 `Error` 堆栈/错误码，用户可在「插件详情 → 日志」查看与复制；见第 10 节） |
| **`context.commands`** | `ui:commands` | `register` | `listed?: boolean`（市场卡片）与 `menu?: boolean`（工具栏菜单）均默认 `true` |
| **`context.settings`** | *(无)* | `get`, `set`, `remove` | 当前插件的宿主托管配置；`get(key)` **不接受泛型**，返回 `Promise<string \| number \| boolean \| string[] \| null>`；仅存本机不同步 |
| **`context.storage`** | `storage` | `get<T>`, `set`, `remove` | 按工作区 + 插件 ID 隔离的本机 KV 存储 |
| **`context.secrets`** | `secrets` | `get`, `set`, `remove` | 按工作区 + 插件 ID 隔离的本机加密凭据存储 |
| **`context.network`** | `network`, `network:public` | `fetch(url, init)` | `transport: "direct"`（默认，受 CORS 约束）；`transport: "public"` 免凭据跨域只读，仅 443 端口 HTTPS `GET`/`HEAD` |
| **`context.schedules`** | `schedules` | `upsert`, `list`, `remove` | **仅桌面端**；按 `key` 幂等更新，应用开启期间运行，`missedRunPolicy`: `"run-once" \| "skip"` |
| **`context.events`** | *(无)* | `on(event, handler)` | 订阅工作区、设置与主题事件（见第 7 节） |
| **`context.ai`** | `ai:generate` | `status`, `generate`, `transcribeResource`, `transcribeMedia` | 凭据由宿主保管；桌面端启用「本机 Agent (ACP)」时自动路由至所选本机 Agent（串行、单次无状态纯文本，禁用笔记 MCP 与工具权限审批，失败直接报错不回退内置模型）；`transcribeMedia` 接受独立音频/视频 `Blob`/`File` |
| **`context.agentSessions`** | `agent-sessions:read` | `listSources`, `scan` | **仅桌面端**；只读扫描本机常见 AI Agent（`claude-code`、`codex`、`antigravity`、`hermes-agent`、`workbuddy`、`deepseek-harness`）历史会话，按 `since` 增量过滤，宿主内置常见密钥脱敏、符号链接逃逸防护及大小/条数上限；旧桌面端抛 `HOST_UPGRADE_REQUIRED` |

### 3. 宿主托管设置（`settings` Schema）

- 字段类型：`text`、`secret`（本地加密不明文回显，禁止 `default`）、`number`（`min`/`max`/`step`）、`boolean`、`select`（1–100 项）。
- 可选父级设置分组：声明 `settings.groups: [{ id, label, description?, locales? }]`，即可把相邻相关字段作为同一父配置项下的子项列表渲染（按同点前缀如 `sources.*` 自动归组，或通过 `field.group` 显式指定）。
- 可选宿主托管字段图标：通过 `field.icon` 声明 `PLUGIN_SETTING_ICONS` 白名单内的图标 token（如 `"agent:claude-code"`、`"agent:codex"`、`"agent:antigravity"`）；遇到旧宿主未内置的合法 token 会自动忽略降级。
- 任意字段支持 `locales`（覆盖文案）与只读 `list: { title?, actionLabel?, items }`（1–100 项，弹窗展示）。
- 宿主全权控制布局与样式，剥离任意自定义 HTML/CSS 属性。

从「个人中心 → 插件设置」搜索已安装插件或字段。插件市场的详情页和这里共用表单。普通设置按工作区、账号和插件 ID 保存在当前设备，修改时触发 `settings.changed`。安装清单单独同步。入口显隐、替代「全部笔记」、启动面板和停靠位置属于宿主偏好。插件设置文件不包含这些偏好、分类规则、访问记录或密钥。

- 用 `group` 为连续字段分组，通过 `locales[语言].group` 翻译组名。`visibleWhen` 和 `disabledWhen` 使用 `{ key, equals }`，只能引用之前声明的非密钥标量字段。
- `number` 支持 `control: "slider"`，需提供默认值、上下限。`text` 支持 `color` 与 `hotkey` 控件。颜色格式为 `#RRGGBB`，快捷键控件只负责记录组合键。
- `multi` 的选项与 `select` 一致，值为无重复的字符串数组。开启 `sortable` 后支持拖拽与上下按钮，设置 `required` 时必须至少选择一项。
- `settings.commands` 是插件已注册的命令 ID 数组。只在用户点击时运行，可以打开插件的工作区面板处理复杂交互。工作区仪表盘与侧栏入口共用 ID 时，可由用户设为启动面板，直接笔记链接优先。
- `settings.version` 是独立的正整数版本号，默认 1。升级时，声明 `previousKey` 可以把兼容的旧值复制到尚未配置的新字段。导入 JSON 时校验插件 ID、版本、所有键和值，拒绝未知或密钥字段。旧文件按 `previousKey` 迁移，新版本文件会被拒绝。恢复默认仅删除普通字段的用户值。

### 4. 自定义工作台与仪表盘（`ui.sidebar` + `ui.panels`）

EdgeEver 不强制内置默认工作台；有需求的用户可安装插件，通过 **`context.ui.sidebar.registerItem()`**（向原生导航追加入口）或 **`context.ui.sidebar.registerView()`**（注册完整自定义左侧栏视图）结合 **`context.ui.panels.register({ purpose: "dashboard", presentation: "workspace" })`** 按需构建专属工作台、项目门户或仪表盘（未安装插件时零入口、零干扰）：

- **嵌入式全宽画布（`presentation: "workspace"`）**：打开后保留左侧笔记本边栏、收起中间笔记列表，将右侧整块全宽区域交给 `mount(container, ctx)`。桌面端不调用 `shell.set()` 时为**无外框透明画布**，可直接承接 `ui.window.setMaterial` 毛玻璃效果并自由排版卡片、图表与监控面板；移动端保留宿主返回栏。
- **弹窗叠加**：在 `workspace` 面板打开期间，插件仍可调用 `panels.open()` 弹出 `"dialog"` 表单/详情弹窗，不会卸载底层工作台。
- **自定义左侧栏视图（`sidebar.registerView`）**：单插件最多注册 1 个完整自定义侧边栏视图（支持 `mount(container, { close })`，需要 `ui:navigation` 权限），用于构建带专属品牌头部、搜索、分组菜单、角标与独立深浅皮肤的垂直工作台：
  - **零干扰切换**：无插件注册侧栏视图时界面零变化；有插件注册时，桌面端最左侧自动出现 48px 宿主切换栏（含「笔记」、已注册工作台、设置与折叠按钮，移动端退化为抽屉顶部切换条），用户可随时一键切回原生笔记侧栏，插件异常或停用时自动回退。
  - **右侧混排原生编辑器与插件面板**：自定义侧栏激活期间，右侧既可调用 `panels.open()` 打开 `"workspace"` 插件画布，也可调用 `openNote(noteId)` 直接打开 EdgeEver 原生 Markdown / 多维表格 / 图表 / 白板编辑器，**左侧保持停留在当前工作台侧栏不跳走**。`layout` 默认 `"two-column"`（隐藏中间笔记列表，左侧插件菜单直连右侧全宽编辑器），也可声明 `"three-column"` 保留中间笔记列表；显式传 `openNote(id, { exitSidebarView: true })` 可切回原生笔记本栏。
  - **独立视觉作用域**：激活时宿主在 `<aside id="edgeever-notebook-sidebar">` 写入 `data-plugin-sidebar-view="<pluginId>:<viewId>"`，在 `.edgeever-workspace-shell` 写入 `data-edgeever-plugin-sidebar-view="<pluginId>:<viewId>"`，插件 `styles.css` 可仅针对自身视图定制深色背景、渐变或装饰元素，不影响默认笔记界面。
- **侧边栏入口与选中态**：`sidebar.registerItem` 支持 `layout-grid` 等内置图标、`badge` 与 `active`。在 `mount()` 中 `update({ active: true })` 并在返回的清理函数中 `update({ active: false })`——用户点击任意笔记本/笔记或停用插件时，宿主自动卸载画布并触发清理。
- **数据与直达导航**：结合 `notes.query` / `notebooks.list` / `tables.get` / `network.fetch` 汇总工作区或外部数据，点击卡片通过 `ui.openNote()` / `ui.openNotebook()` / `ui.openTag()` 直达对应内容。

```ts
// 方式一：向原生侧栏追加轻量入口 + 右侧工作台画布
const nav = context.ui.sidebar.registerItem({
  id: "ops-dashboard",
  label: "Dashboard",
  icon: "layout-grid",
  onClick: () => context.ui.panels.open("ops-portal"),
});

context.ui.panels.register({
  id: "ops-portal",
  title: "运维工作台",
  purpose: "dashboard",
  presentation: "workspace",
  async mount(container) {
    nav.update({ active: true });
    const { notes } = await context.notes.query({ limit: 8, sort: "updated-desc" });
    container.innerHTML = `<div class="ops-grid"></div>`;
    // 自由挂载卡片、图表、实时状态；点击条目调用 context.ui.openNote / openNotebook / openTag
    return () => nav.update({ active: false });
  },
});

// 方式二：注册完整自定义左侧栏视图（右侧可混排插件面板与 EdgeEver 原生笔记/多维表格）
context.ui.sidebar.registerView({
  id: "project-hub",
  title: "项目工作台",
  icon: "layout-grid",
  layout: "two-column", // 默认值；传 "three-column" 可保留中间笔记列表
  mount(container, { close }) {
    container.innerHTML = `
      <div class="hub-nav">
        <button data-action="gantt">进度甘特图</button>
        <button data-action="table">需求变更台账</button>
        <button data-action="exit">返回笔记</button>
      </div>
    `;
    const onClick = (event: Event) => {
      const action = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-action]")?.dataset.action;
      if (action === "gantt") void context.ui.panels.open("ops-portal");
      if (action === "table") void context.ui.openNote(tableNoteId); // 右侧直开原生多维表格，左侧不跳走
      if (action === "exit") close(); // 或 context.ui.openNote(noteId, { exitSidebarView: true })
    };
    container.addEventListener("click", onClick);
    return () => container.removeEventListener("click", onClick);
  },
});
```

```css
/* styles.css：仅在当前插件侧栏激活时生效，不污染默认笔记侧栏 */
#edgeever-notebook-sidebar[data-plugin-sidebar-view="com.example.project-hub:project-hub"] {
  --workspace-sidebar: #1d1a33;
  --workspace-divider: rgba(255, 255, 255, 0.08);
  color: #f4f2ff;
}
```

#### 可停靠视图与布局预设

在「个人中心 → 侧边栏 → 自定义 → 工作区布局」启用已注册的目录树。替换列表的目录树仅在选中具体笔记本时生效，搜索作用于已展开的笔记本。「全部笔记」、标签和回收站使用原生列表。

**目录树节点 API**。先检查 `ui.sidebar.registerTree` 是否可用。它和 `registerView`、`registerItem` 共用每插件两个入口的限额。声明 `ui:navigation`、`ui:panels` 和 `metadata:read`，使用笔记摘要时再声明 `notes:read`，修改笔记时声明 `notes:write`。沿用宿主的受信任代码模型。

- 注册参数包含 `id`、`label` 和可选的 `icon`，另需提供以下至少一个回调。注册项仅在布局设置中出现。
- `mapNote(note)` 同步将单条笔记摘要映射为节点，宿主负责加载、分页及更新。只显示笔记本直接拥有的笔记。设置 `replaceMemoList: true` 时必须提供该回调。默认保留原生中栏。
- `getChildren(notebook, signal)` 可同步或异步返回额外节点数组。收起目录、刷新或停用时宿主中止信号并丢弃迟到结果。注册句柄的 `refresh()` 使已展开目录重新获取节点，`dispose()` 注销该提供者。
- 节点需提供同一父级内稳定唯一的 `id`、文本 `label` 和 `onClick`。图标可选侧栏图标、笔记类型或 `star`。操作数组 `actions` 中每项包含 `label` 和 `run`，右键菜单与悬停菜单共享。指定 `noteId` 后支持选中高亮，配合 `draggable: true` 可拖入笔记本。自定义目标可通过 `onDropNotes(ids)` 接收笔记 ID，具体操作由插件决定。

在「个人中心 → 侧边栏 → 自定义」调整入口顺序、显隐、停靠位置和尺寸。同一区域的多个视图以标签切换。布局和命名预设按账号保存在本机。导出文件只包含当前布局，导入不会安装插件、执行脚本或覆盖命名预设。停用插件或隐藏入口时，宿主保留配置并移除对应视图。窄屏和专注模式会暂时收起停靠视图。

- API v2 的 `ui.sidebar.registerView` 是可选能力，注册前检查宿主支持情况。它与 `registerItem` 共用每个插件两个入口的限制。声明 `ui:navigation` 和 `ui:panels`，读取导航时再声明 `notes:read`。
- 视图声明 `id`、`label`、可选的 `icon` 和默认 `placement`（`sidebar`、`right`、`bottom`、`top`、`status`、`activity`）。宿主在选中标签时调用 `mount(container, signal)`。切换、关闭或移动视图会中止 signal 并调用返回的清理函数。需要在笔记本树中直接显示原生笔记节点时，可设置 `memoList: "inline"` 并省略 mount。
- 通过 `ui.getNavigation?.()` 读取初始导航，通过 `workspace.navigation-changed` 订阅变化。笔记标题可能晚于 ID 到达。插件停用时宿主释放订阅。
- Web 本地镜像就绪时，`notes.localSnapshot?.()` 最多返回 2,000 条「全部笔记」范围内的摘要。其他情况返回 null 或不提供该方法。使用 `notes.query({ scope: "all-notes", offset, limit: 200 })` 按需继续加载。

### 5. 桌面窗口材质（`ui.window`）

通过 `context.ui.window`（无需额外权限）在桌面端主窗口动态启用原生窗口材质与透明底色：

- **能力探测与降级**：`await context.ui.window.getCapabilities()` 返回 `{ platform, supportsMaterial, materials }`。仅 macOS 与 Windows 11 22H2+（build ≥ 22621）支持；Web、Linux 与 Windows 10 返回 `supportsMaterial: false`，`setMaterial()` 返回 `{ applied: false, material: "none", transparentBackground: false }`。
- **语义材质映射**：`"none"`、`"glass"`（macOS `under-window` / Windows `acrylic`）、`"mica"`（macOS `window` / Windows `mica`）、`"sidebar"`（macOS `sidebar` / Windows `tabbed`）、`"hud"`（macOS `hud` / Windows `acrylic`）；传 `null` 或 `"none"` 恢复不透明。
- **透明底色、根属性与样式变量**：非 `"none"` 默认 `transparentBackground: true`（桌面底色 `#00000000`）。生效时宿主在 `<html>` 写入 `data-edgeever-window-material="<material>"` 与 `data-edgeever-window-transparent="true"`（自动将 `html, body` 设为 `transparent`），并同步 Electron `nativeTheme.themeSource` 匹配当前明暗模式。插件 `styles.css` 可直接覆写工作区核心 CSS 变量：`--workspace-canvas`、`--workspace-sidebar`、`--workspace-memo-list`、`--workspace-editor`、`--workspace-divider`、`--workspace-memo-divider`、`--workspace-selection`、`--workspace-hover`。
- **生命周期与边界**：宿主按插件栈式托管所有权；插件停用、卸载、激活失败或页面重载/崩溃时自动回退或恢复不透明。仅作用于桌面端主窗口（不改系统标题栏；独立笔记窗口不运行 JS 插件，保持不透明）。

```ts
if ((await context.ui.window.getCapabilities()).supportsMaterial) {
  await context.ui.window.setMaterial({ material: "glass", transparentBackground: true });
}
```

### 6. 结构化笔记（图表、多维表格、海报、信息图）

`notes.query()` / `queryContent()` / `get()` 返回 `kind`（`text`、`mind-map`、`flowchart`、`architecture`、`table`、`poster`、`infographic`、`video`）；完整笔记附带只读 `contentJson`，持久化载荷在 `contentMarkdown`。

- **读取-编辑基线**：须先调用专用 `get()`，再用返回的 `note.revision`、`note.contentHash` 和 `editToken` 调用 `edit()`。每批全量校验后原子写入；`dryRun: true` 仅返回预览，不保存不发事件。
- **图表（`diagrams`）**：`add/update/remove_node`、`add/update/remove_edge`（1–100 项/批）；删含子节点需 `cascade: true`；默认保留布局，`reflow: "all"` 重排且保持主题结构不变。
- **表格（`tables`）**：`add/update/remove_field`、`add/update/remove_record`（1–100 项/批）；单元格按字段 ID 索引，附件传当前笔记的资源 ID 数组。涉及非空数据的结构变更须先 `dryRun` 检查 `changedCellCount` / `removedAttachmentCount`，再显式传 `allowDataChanges: true`。
- **海报（`posters`）**：`edits: [{ id, patch }]` + `operations`（`add`/`remove`/`duplicate`/`reorder`/`group`/`ungroup`/`align`/`lock`/`apply_template`），顺序为 patch → operations → 画布/平台尺寸。锁定元素须先解锁；`apply_template` 替换全部元素；图片须属于当前笔记；修改清除旧预览但不重渲染。能力上限见 `posters.capabilities()`。
- **信息图（`infographics`）**：`set_data` / `remove_data` / `insert_data`（1–100 项/批，路径为字段名与下标数组）及 `set_template` / `set_theme`（可用值见 `infographics.capabilities()`）。普通数据编辑保留模板、主题覆盖、画布和会话历史；经 AntV 解析器校验，不能无损回读的值抛 `INVALID_STRUCTURED_EDIT`。
- **事务与跨端保护**：写入在本地事务内二次校验快照；未解决同步冲突阻塞写入。桌面端走原生事务保存桥，旧宿主抛 `HOST_UPGRADE_REQUIRED` 不回退。云端历史沿用 5 分钟快照策略。

### 7. 事件清单（`PluginEventMap`）

| 事件名 | Payload | 说明 |
| :--- | :--- | :--- |
| `settings.changed` | `{ key: string }` | 当前插件设置变更 |
| `note.created` | `{ note, origin?: { kind: "template", templateId: string } }` | 当前客户端新建笔记；从模板新建（含 `templates.use`）时带 `origin`，普通新建/复制/合并及远端同步（含 MCP/API）不带 |
| `note.updated` / `note.deleted` | `{ note }` / `{ noteId }` | 更新或删除笔记 |
| `tag.changed` | `{ previousName?, name?, deleted? }` | 标签重命名或删除 |
| `template.created` / `template.updated` / `template.deleted` | `{ template }` / `{ templateId }` | 模板增改删 |
| `resource.created` / `resource.updated` / `resource.deleted` | `{ resource }` / `{ resourceId }` | 附件增改删 |
| `workspace.sync-queue-changed` / `workspace.synced` | `{}` / `{ bootstrapped, changed }` | 同步队列与同步完成 |
| `theme.changed` | `{ appearance, activeThemeId, applied, tokens }` | 明暗外观或激活扩展主题变更 |

### 8. 标准错误码（`PLUGIN_API_ERROR_CODES`）

均挂载于 `error.code`：

- `NOTE_CONFLICT`：快照过期或编辑器有未保存修改
- `RESOURCE_CONFLICT`：资源哈希不匹配
- `INVALID_MARKDOWN_EDIT`：`editMarkdown` 区间非法或重叠
- `STRUCTURED_NOTE_REQUIRED`：对特殊笔记调用通用 Markdown/Embed 写入（仅改标题/标签用 `notes.update()` 允许）
- `NOTE_TYPE_MISMATCH`：特殊笔记类型与专用接口不匹配
- `INVALID_STRUCTURED_EDIT`：结构化批次非法或无法无损回读
- `TABLE_DATA_CHANGES_REQUIRED`：表格结构变更影响已有非空数据，缺 `allowDataChanges: true`
- `HOST_UPGRADE_REQUIRED`：旧版桌面宿主缺少所需原生桥（如事务保存桥或本机 AI 会话扫描桥）

### 9. 本机 AI Agent 会话只读扫描（`agentSessions`）

仅桌面端可用，需声明 `agent-sessions:read` 权限（建议在 `manifest.json` 声明 `"platforms": ["desktop"]`）：

- **支持的会话源与固定目录**：
  - `claude-code`：`~/.claude/projects/*/*.jsonl`（优先读取 `CLAUDE_CONFIG_DIR`），自动跳过 `subagents/`、`agent-*`、侧链与元信息记录。
  - `codex`：`~/.codex/sessions` 与 `archived_sessions`（优先读取 `CODEX_HOME`），兼容 `.jsonl` 与 `.jsonl.zst`，跳过 `developer` 提示词并优先保留最终回复。
  - `antigravity`：`~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`，仅提取用户输入与有正文的规划回复。
  - `hermes-agent`：`~/.hermes/state.db` 及 `~/.hermes/profiles/*/state.db`（优先读取 `HERMES_HOME`），只读打开 SQLite，自动跳过已归档会话、非活跃回退消息与内置背景评审提示。
  - `workbuddy`：`~/.workbuddy-ai/projects` 与 `~/.workbuddy/projects` 下的 JSONL（优先读取 `WORKBUDDY_HOME`），清理 `<system-reminder>` 上下文注入并解包 `<user_query>`，忽略 ACP 连通性探测记录。
  - `deepseek-harness`：`~/.dsh/sessions`（优先读取 `DSH_HOME`），按会话目录选取最高代 `session[.vN].jsonl[.zstd]`（支持多帧 Zstandard 拼接流），自动跳过子 Agent 会话与合成上下文注入。
- **能力探测与增量扫描**：
  - `await context.agentSessions.listSources()` 返回各源的 `{ source, available, rootPath, sessionCount, latestUpdatedAt }`（仅做目录与文件元信息探测，不解析正文）。
  - `await context.agentSessions.scan(input?)` 返回 `{ scannedAt, sessions, skippedCount, truncated, warnings }`；支持 `sources`、`since`（ISO-8601 增量水位线，仅返回此后的会话/消息）及上限参数 `maxSessions`（默认 40，上限 200）、`maxMessagesPerSession`（默认 40，上限 200）、`maxCharsPerMessage`（默认 2000，上限 8000）、`maxTotalChars`（默认 120000，上限 500000）。按最近更新时间倒序优先返回最新会话。
- **宿主侧安全边界与降级**：只读访问固定目录，拒绝逃逸根目录的符号链接，限制单文件体积，并在返回渲染进程前对常见 API Key、Token、Bearer/Basic、JWT 与私钥块执行内置脱敏。Web 端调用抛出桌面端专用提示；旧版桌面宿主抛出 `HOST_UPGRADE_REQUIRED`。

```ts
const sources = await context.agentSessions.listSources();
const { scannedAt, sessions } = await context.agentSessions.scan({
  sources: sources.filter((item) => item.available).map((item) => item.source),
  since: lastSyncedAt,
  maxSessions: 40,
});
```

### 10. 执行进度与日志记录（`ui.withProgress` + `logger`）

- **宿主默认兜底**：点击插件命令时，详情页按钮与工具栏菜单自动共享运行态并展示 loading 旋转态；超过 600ms 且插件未显式调用 `withProgress` 的长命令，宿主会自动在右下角浮现通用运行中卡片，失败时附带「查看日志」入口。
- **精细进度与取消（`context.ui.withProgress`）**：无需额外权限，单插件最多并发 3 个显式进度任务；Promise 结束或插件停用/卸载时自动回收。`progress.report({ message?, percent? })` 支持不定进度（仅文案）与确定进度（`0–100`）；`cancellable: true` 时提供取消按钮，透传的 `AbortSignal` 可直接交给 `context.ai.generate` / `transcribeMedia` / `network.fetch`。
- **结构化日志与错误详情（`context.logger`）**：无需额外权限，提供 `debug` / `info` / `warn` / `error(message, detail?)`。`detail` 可直接传 `Error` 对象或含 `error` 字段的普通对象，宿主自动提取错误名、错误码、`stack` 与 `cause` 链并对常见密钥/Token 脱敏。宿主同时自动记录插件激活、命令起止、进度阶段及未捕获异常；日志仅存于本机 IndexedDB（每插件上限 300 条），用户可在「插件详情 → 日志」按级别筛选、展开完整错误堆栈并一键复制。
- **旧宿主渐进增强**：插件可使用 `context.ui.withProgress ? await context.ui.withProgress(...) : await run()` 与 `context.logger?.info(...)` 保持对旧版本 EdgeEver 的向后兼容。

```ts
await context.ui.withProgress(
  { title: "扫描并整合", message: "准备扫描…", cancellable: true },
  async (progress, signal) => {
    context.logger.info("开始扫描任务", { trigger: "manual" });
    progress.report({ message: "正在扫描会话…", percent: 25 });
    const scan = await context.agentSessions.scan({ maxSessions: 40 });
    if (signal.aborted) return;
    progress.report({ message: `正在整合 ${scan.sessions.length} 条会话…`, percent: 70 });
    try {
      await context.ai.generate({ system: "...", prompt: "...", signal });
    } catch (error) {
      context.logger.error("AI 整合失败", { sessionCount: scan.sessions.length, error });
      throw error;
    }
  },
);
```

---

## 无代码主题扩展（Theme Manifest）

纯声明式 `manifest.json`，驱动宿主语义 CSS 变量，自动同步到主窗口、多标签页与桌面独立笔记窗口。若同时启用非默认编辑器排版主题，正文排版由编辑器主题控制，显式代码块令牌以扩展主题优先。

```json
{
  "type": "theme",
  "id": "com.example.theme",
  "name": "Nord Emerald",
  "version": "1.0.0",
  "themeApiVersion": "1",
  "platforms": ["web", "desktop"],
  "modes": ["light", "dark"],
  "common": { "font.body": "Inter, \"PingFang SC\", sans-serif", "radius.medium": "0.625rem", "editor.contentWidth": "840px" },
  "light": { "color.background": "#eceff4", "color.surface": "#ffffff", "color.text": "#2e3440", "color.accent": "#168f6a" },
  "dark": { "color.background": "#242933", "color.surface": "#2e3440", "color.text": "#eceff4", "color.accent": "#5ec49a" }
}
```

- **清单约束与模式匹配**：必填 `type: "theme"`、`id`、`name`、`version`、`themeApiVersion: "1"`、`modes`（`["light"]` / `["dark"]` / `["light", "dark"]`）；`modes` 含 `"light"` 必有 `light`，含 `"dark"` 必有 `dark`（未声明模式时回退默认外观）；可选 `common`（跨模式共享，`light`/`dark` 覆盖）、`platforms`、`locales`、`description`、`author`。运行时 `parseExtensionManifest` 默认忽略未知令牌保证向前兼容，提审与 CI 传 `{ strictThemeTokens: true }` 严格校验。`@edgeever/plugin-api` 导出 `defineTheme`、`resolveThemeTokens(theme, appearance)`、`getThemeContrastWarnings(tokens)`；亦可在「设置 → 自定义编辑器主题」一键导出标准 `ThemeManifest`。
- **基础与语义色**（`#RRGGBB` / `#RRGGBBAA`）：`color.background`, `color.surface`, `color.surfaceMuted`, `color.text`, `color.textMuted`, `color.border`, `color.accent`, `color.accentForeground`, `color.createMemoButton`, `color.createMemoButtonForeground`, `color.success`, `color.warning`, `color.danger`（`color.createMemoButton*` 仅作用于左上角「新建笔记」圆形 `+` 按钮底色与图标前景色，未设置时默认跟随 `color.accent` / `color.accentForeground`）
- **工作区细粒度表面**（可选，默认回退 `surface`/`surfaceMuted`）：`color.sidebar`, `color.sidebarText`, `color.sidebarTextMuted`, `color.activityBar`, `color.memoList`, `color.editorBackground`, `color.selection`, `color.hover`（`color.sidebarText*` 与 `color.activityBar` 仅作用于左侧边栏与 48px 活动栏，可用于「深色左侧栏 + 浅色编辑区」撞色主题；`color.activityBar` 未设置时默认跟随 `color.sidebar`）
- **阅读与代码块**：`color.link`, `color.codeBlockBackground`, `color.codeBlockText`, `color.codeBlockBorder`, `editor.codeBlockHighlight`（`"light" | "dark"`）, `color.inlineCodeBackground`, `color.inlineCodeText`, `color.blockquoteBackground`, `color.blockquoteText`
- **排版与布局（强制安全范围）**：
  - `font.body`, `font.mono`：支持 Unicode/CJK 字体名，≤ 200 字符，禁 CSS 语法字符
  - `font.size`：`11–24px` / `0.75–1.5rem|em` / `75–150%`
  - `lineHeight.body`：`1.1–2.4`（无单位或 `rem`/`em`）/ `14–48px` / `110–240%`
  - `radius.medium`：`0–24px` / `0–1.5rem|em`
  - `editor.contentWidth`：`480–1600px` / `30–100rem|em` / `50–100%`
  - `density.scale`：`0.75–1.35`

---

## 打包、分发与本地调试

- **打包规范**：单文件无相对依赖产物，将 `@edgeever/plugin-api` 内联打入 `main.js`：
  - `manifest.json`：扩展清单
  - `main.js`：单文件入口脚本（≤ 5 MB）
  - `styles.css`：可选样式表（≤ 1 MB，启用时注入 `<head>`，停用时移除）
- **GitHub 分发**：在公开仓库根目录放 `manifest.json` → 创建与 `version` 匹配的 Release Tag（如 `1.0.0` 或 `v1.0.0`）并上传上述资产 → 在插件市场输入 `https://github.com/owner/repo` 安装。提交官方市场见 [官方插件市场上架政策](plugin-marketplace-policy.zh-CN.md)。
- **本地调试**：在插件市场输入本地 Manifest 地址即可加载官方示例：`/extensions/recent-notes/manifest.json`（插件）、`/extensions/nord-emerald/manifest.json`（主题）。
