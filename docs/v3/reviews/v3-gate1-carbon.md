# Gate V3-1 强制双评审审计报告 — Reviewer B（Antigravity Carbon High）

**日期**：2026-12-27
**审查对象**：`docs/v3/01-v3-maplibre-architecture.md`、`scripts/build-map-v3.py`、`public/map-v3/*.geojson`、`src/data/les-arcs-destinations.json`

## 1. 裁决：**`PASS WITH CONDITIONS`**

9 层真实 OSM + DEM GeoJSON 构建管线质量高（3,241 要素零 NaN/零退化/严格 RFC 7946，1,056/1,056 图边 100% 对齐，总计 1,316 KB / gzip ~255 KB），批准锁定 **`maplibre-gl@6.23.1`**（修复 3D 地形拖移/捏合高程锚定与松手重绘跳变）进入 Stage V3-2，但必须闭环下列 P0/P1 条件：

## 2. 关键 P0/P1 整改清单
- **[P0-1 · MapLibre v6 锁定与 WebGL2 降级]**：精确锁定 `maplibre-gl@6.23.1`（动态 `import()`），WebGL2 不可用或加载失败时优雅降级并保留 `#static-sos-link` 零 JS 求助链路，配合 `AttributionControl({ compact: true })`。
- **[P0-2 · 本地字形与离线预缓存]**：`vite.config.ts` 预缓存补入 `geojson,pbf`；将 `Noto Sans Regular / Bold` 的 `0-255.pbf` 与 `256-511.pbf` 打包进 `public/glyphs/` 彻底消除雪山 1 格弱网（Lie-Fi）道名空白挂起；本地预置 z10/z12 Terrarium DEM 保障断网首日真 3D 地形。
- **[P0-3 · 360° 旋转下坡箭头防翻转]**：雪道下坡箭头与缆车上行箭头必须使用 `map.addImage` 注册图标 + `icon-image` + `icon-rotation-alignment: 'map'` + `icon-keep-upright: false` + `['==', ['get', 'flow'], true]`，严禁使用会被自动翻转 180° 的文字字符箭头。
- **[P0-4 · Stage V3-3 完整安全闸门 `gateDestination`]**：
  1. 雪道终点校验 `classifyPistes`（封堵蓝道下 34 条红/黑/野雪道顶漏放 + 陷阱道拦截）；
  2. 任意终点与地图点选站点校验反向安全回家可达（封堵 `Millerette` / `Grand Col` / `Tommelet` / `Rhonaz` / `Premiers Virages` / `Rhodos` 6 部陷阱下站缆车及 4 个单向死点）；
  3. 终点为 `UCPA 1600`（`hub-ucpa-1600` / `ucpa-1600`）强制走 `computeReturnToUCPA`；地图弹窗点雪道「设为起点」绑定下坡端 `edge.to`；
  4. `isUnverifiedDownloadRoute` 与 `trapClusterEdgeIds` 借道消名全覆盖。
- **[P1]** `Vanoise Express` 置 `flow: false`；非路由魔毯尊重 OSM 方向；统一 `Vallandry` 海拔与清理 `U+00A0`；`buildings`（`fill-extrusion`）图层置于全部 `line` 之上、全部 `symbol` 之下。
