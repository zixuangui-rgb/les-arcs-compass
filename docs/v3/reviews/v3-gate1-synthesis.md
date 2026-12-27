# V3 · Gate V3-1 双模型综合裁决与 Stage V3-2/V3-3 执行总令

**日期**：2026-12-27
**复审输入**：
- Reviewer A（Fable 5.2）：`docs/v3/reviews/v3-gate1-fable.md` — **`PASS WITH CONDITIONS`**
- Reviewer B（Antigravity Carbon High）：`docs/v3/reviews/v3-gate1-carbon.md` — **`PASS WITH CONDITIONS`**

## 综合裁决：**`PASS WITH CONDITIONS` — 立即锁定 `maplibre-gl@6.23.1`，按下列 8 项硬规启动 Stage V3-2 & V3-3**

1. **引擎版本**：精确安装锁定 `maplibre-gl@6.23.1`（移除 `three` / `@types/three`），验证独立 Worker 与 CSS 全部纳入 Workbox 预缓存，并实现 WebGL2 不可用时的静态降级与 `#static-sos-link` 零 JS 保底。
2. **真离线 3D 地形 + 本地字形（彻底根治高山 Lie-Fi）**：
   - 将 `Noto Sans Regular` & `Noto Sans Bold` 的 `0-255.pbf`、`256-511.pbf` 打包至 `public/glyphs/`（~110 KB）并预缓存；
   - 将覆盖 Les Arcs 的本地 Terrarium DEM（z=10 外环萨瓦群峰 + z=12 核心 27m 瓦片，通过轻量本地瓦片与 `z=13` 在线平滑增强或原生同源 `public/dem-v3/{z}/{x}/{y}.png` `maxzoom: 12`）同源托管并预缓存，保证飞行模式首日冷启动依然是真 3D 雪山 + 全部法文道名！
   - `vite.config.ts` `globPatterns` 补入 `geojson,pbf,mjs`。
3. **砍掉夏季绿色航拍层，极致打磨唯一冬季 3D 雪图**：
   - 移除夏季 IGN 卫星切换按钮，保持画布纯粹干净；右侧仅留极简 **罗盘（1 点回 143° 3D，再点切 2D 正北俯视）**、**定位**，以及仅桌面端出现的 **`+` / `−`**；左上唯一 **`想去哪`** 手动侧边栏入口；左下安静极简 **`SOS`** 静态保底链接；右下折叠式署名。
4. **GIS 数据精度立刻修正（`scripts/build-map-v3.py`）**：
   - `Vanoise Express 1 / 2` 设 `flow: false`、合并单一标注、不叫上下站；非路由魔毯尊重 OSM 方向（矛盾置 `flow: false`）；
   - 村庄与枢纽（`UCPA 1600`、`Arc 1600/1800/1950/2000`、`Plan Peisey`、`Vallandry`）标注**只写名字，不印矛盾的 DEM 海拔**；山峰与缆车站点显示统一海拔（站点取整 10 m，`Aiguille Rouge` 统一一致）；
   - 清理 `< 150 m` 或落差 `< 15 m` 的 18 条雪道碎片与新手区 2 条孤立小拖牵（`Éterlou`、`Lac des Combes`）出搜索目录，强制断言 `start !== end && eleStart > eleEnd`，清洗 `U+00A0`；
   - `piste-areas` 等级与图一致。
5. **3D 渲染管线硬规**：
   - 雪道下坡箭头与缆车上行箭头**一律采用 `map.addImage` 图标 + `icon-rotation-alignment: 'map'` + `icon-keep-upright: false` + `['==', ['get', 'flow'], true]`**，彻底杜绝 360° 旋转时箭头倒指上坡；
   - `buildings`（`fill-extrusion`）严格置于所有 `line` 层之上、所有 `symbol` 层之下；`terrain` 与 `hillshade` 分用两个独立 `raster-dem` source 防抖动；`bearingSnap: 0`、`maxPitch: 72`、`cooperativeGestures: false`、`pixelRatio` 上限 2。
6. **唯一核心功能「想去哪」手动侧边栏（Stage V3-3）**：
   - 默认严格关闭（不记开关状态），仅手动点击左上角按钮或地图弹窗「去这里」呼出；彻底拆除 v2 刚性 3D、底部雾条、双队汇合与汇合票；
   - 侧边栏内含：`我的水平`（首次不默认黑道，清晰选择并记忆）+ `避开拖牵` + `从哪 → 去哪`（分级搜索全山村落/山峰/缆车/雪道 + 1 点 `回 UCPA 1600` + `点地图选点` + `清除路线`）+ 完整步骤（含 `step.junctions`、`step.hazards`、`route.notes`、单步 `flyTo`、`这里关了` 整道重算）+ 底部 `SOS`。
7. **7 步统一安全闸门 `gateDestination`（Stage V3-3 必测）**：
   - 搜索、地图点选、弹窗 `去这里` 共用唯一 `gateDestination`：严格封堵蓝道下 34 条红/黑/野雪道顶、6 部陷阱下站缆车（`Millerette`/`Grand Col`/`Tommelet`/`Rhonaz`/`Premiers Virages`/`Rhodos`）、4 个单向死点及未核实下行缆车；`UCPA 1600` 强制走 `computeReturnToUCPA`；全程使用 `Europe/Paris` 实时时钟；雪道弹窗「设为起点」绑定下坡端 `edge.to`；208 目的地全量扫描自动化单测 100% 变绿。
