# Gate V2-3 强制双模复审报告 — Reviewer B（Antigravity Carbon High）

**日期**：2026-12-27
**审查对象**：Stage V2-3（`commit f2b74f2`）· 7 张真实 Three.js WebGL 渲染图 + 4 张 16:10 裸地形 WebP 静帧 + `src/world/*` + `src/engine/classify.ts` + `src/copy/signpost.ts` + `sos.html` / `src/sos/*` / `vite.config.ts`。

## 1. 总裁决：**`PASS WITH CONDITIONS`**

真实 Three.js WebGL 渲染忠实还原了 Lookdev Round 3（`front-core` 抗锯齿优于离线样张，后山雪碗折痕已根除，Vanoise Express 全长补齐且按 `routable: false` 正确淡出，4 张 `1920×1200` 裸山体 WebP 静帧合计 193,286 B，`zeroFps.delta = 0`，`consoleErrors = []`）。`png16.ts`、`heightfield.ts`、`shaders.ts`、`rig.ts`、`loop.ts`、`classify.ts`、`signpost.ts` 与 `sos.html` 核心架构均通过深度审计。

## 2. 必须在 Stage V2-4 闭环的条件

### P0
1. **[P0-1] 收缩 Squad B `hollows` 实例缓冲并补拍真实分道汇合证据**：Pass 2 当前提交全部 32,254 实例（+64,508 三角 -> 357k > 300k 上限）；须改为仅提交 `ACTIVE_B` 紧凑子集确保总三角形严格 `≤ 300,000`，并在 V2-4/V2-5 使用不同起点实拍 `ACTIVE_A`（实心松墨）、`ACTIVE_B`（空心赭红）与 `ACTIVE_AB` 同框画面。
2. **[P0-2] 闭合不变量 6 上行终点未核实下行闸门**：`SceneAdapter.goalEdges` 仅查路线自身边，未拦截蓝/红道去往 `aiguille-rouge-summit` 的纯上行路线；须在 `SceneAdapter` 与控制器两端同时以 `isUnverifiedDownloadRoute(graph, route, options)`（`options` 改必填）封堵。

### P1
1. **[P1-1] 加固 Workbox `navigateFallbackDenylist`**：改为 `[/\/sos\.html(?:$|\?)/]`，确保极端缓存失效时微信参数亦不回退 `index.html`。
2. **[P1-2] 路线/步进自动机位对准与动态雾高**：切换路线/步进时自动 `goTo()` 至包含该步的机位，雾幕紧贴文字顶边而不盖住家与当前步。
3. **[P1-3] 短借道步进眉题防误标**：导出 `isBorrowedStep` / `formatStepHeader`，短借道眉题显示 `1 / 4 · 滑 109 m`，绝不出现 `跟蓝牌` 配 `Cachette 下站`。
4. **[P1-4] `index.html` 补齐静帧预加载与沉浸式状态栏**：`<link rel="preload" href="%BASE_URL%stills-v2/front-core.webp" as="image" type="image/webp" />`、`apple-mobile-web-app-status-bar-style="black-translucent"`、字体 preload 统一 `%BASE_URL%`。

### P2
1. 清理误提交的 `scripts/__pycache__/*.pyc` 并将 `__pycache__/`、`*.pyc` 加入 `.gitignore`。
