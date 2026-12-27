# Mandatory Dual Review Gate V2-2 终审审计报告 · Reviewer B（Antigravity Carbon High）

**日期**：2026-12-27
**审计人**：Reviewer B（Antigravity Carbon High — 首席 3D 图形、空间交互与安全验证架构师）
**审计对象**：Stage V2-2 全部规格（`03`、`04`）、烘焙管线（`bake-terrain-v2.py` / `public/terrain-v2/*`）、Lookdev Round 2 八张实渲样张与 `metrics.json`、路由引擎安全契约（`router.ts` / `closures.ts` / `les-arcs-graph.json`）及 V2-3 拆旧边界（`useResortState.ts` / `vite.config.ts` / `tests/*`）。

---

## 一、总裁决与八张 Lookdev Round 2 视觉评估

### 裁决：**`PASS WITH CONDITIONS`**

- **放行理由**：Round 2 已彻底摆脱 v1 的玻璃拟态卡片堆叠与 AI 塑料霓虹味。待机 0 底板、0 胶囊、0 发光、95.1% 纯山体与天空；双环 81 km 外缘与天空 $\Delta L^* = 0.004$；27 m 高程 36/36 地标遮挡表全过；雪道留白边 + 虚实线型四色觉最差 5.26:1；`public/terrain-v2/*` 合计 631,852 B（≤ 650 KB）；B612 双字重 25,076 B（≤ 40 KB，SIL OFL，等宽数字 1300/2000）。
- **核心未闭环项**：
  1. 高山岩壁因 `8°` 宽羽化带呈现柔边喷枪团块，红针岩石仅 23.7%（未达 35–60%），Mont Pourri 成图对比比值 0.565（超 0.48）；
  2. 背光松林上缆车线对比度仅 1.07:1；
  3. `back-bowl` 右上角 `后山` 压在 Mont Pourri 暗岩（$L^* = 61.9 < 68$），四机位边缘导航字压线；
  4. **`Bois de Saule` 不仅在地图染色漏出 2 段，`Tommelet`（96% 陷阱）等亦漏出短段，且从 `Mont-Blanc 下站` (`n150558623`) 去 6 个目的地时 `findRoute` 第一步竟直接输出 `滑蓝道 Bois de Saule`**；
  5. WebGL 实时落地的五个工程陷阱（`tier=0` 量化步长 15 在 2.4× 放大出马赫带、超宽窗 `>2.15` 露出 `tier=2` 方块、`png16.ts` 须识别 3 通道 RGB 与多 `IDAT`、`Signal de l'Aiguille Rouge` 吸附造成 19.7% 狭长三角、单遍雪道 VBO 急弯尖刺与岔口白边切蓝芯、`StillStage` `2:3` 静帧在宽屏垂直裁切错位）。

---

## 二、五项关键决策裁定

1. **前山相机高度**：正式采用 **`2,750 m`**（`a = -3787 m, r = 0, alt = 2750 m, pitch = 5.81°`），红针高出背景从 `15.0 px` 跃升至 **`21.2 px` (+41%)**，36/36 遮挡表与离地 1,817 m 全过。必须同步更新 `bake-terrain-v2.py` 的 `RIG["front-core"]` 重烘并导出机位至 `terrain-meta.json`。
2. **字体栈**：锁定 **`B612` + 系统中文 + `BlinkMacSystemFont`**；所有 `→ ← ▾` 必须为内联 SVG，窄空格为 `0.22em` span；`< 400 px` 屏下 `现在动身` 用 `28 px` 确保距 `SOS` 热区 ≥ 80 px。
3. **岩石与 Mont Pourri**：严禁程序随机噪声，雪面 100% 纯净无噪；采用高海拔（`2500–2950 m`）收窄至 `31.5°–35.5°` 水粉硬边 + `skyAO` 脊露沟藏耦合（`N.y - 0.038*(L.q - 0.55)`）+ 红针身后锚定雾（`a > 6500 m`，尺度 `2200.0`），同步拉升红针岩石至 ~46%、压低成图对比比值至 `≤ 0.48`。
4. **缆车对比度与后山顶栏**：缆车改用 `#2B3642` + 留白护边（最差对比 ≥ 3.63:1）；`applyAir` 对 `a > 6500 m` 侵入顶部 `s < 0.145` 区域的地形加顶部空气幕，使 `back-bowl` 右上角原生达 $L^* \ge 69.4 \ge 68$；`back-bowl` 红针引线缩短错开顶栏；四机位边缘导航字避开高密线团。
5. **`Bois de Saule` / `Tommelet` 零硬编码根治**：保留引擎 `computeNoReturnEdgeIds` 契约不动（保证现有 184 项单测原样通过），在 `classifyPistes` / `sceneAdapter.ts` 中实现 **规则 A（排除 `derived-snap` 的惯性陷阱反向传播）+ 规则 B（复用 `closureIdsForEdge`，具名雪道簇陷阱长度占比 > 50% 时全簇待机降级为 `trap`，零误伤主雪道）**；并在 v2 路牌文案层拦截短于 120 m 且命中 >50% 陷阱簇的村口借道段（杜绝 `跟蓝牌 Bois de Saule` 出现在界面上）。

---

## 三、WebGL 实时管线与 V2-3 拆旧要点

1. **烘焙量化升级**：利用剩余 18 KB 预算将可见区 `SHADOW_STEP[0]` 与 `FOREST_STEP[0]` 从 `15` 降至 **`6`**（消除 2.4× 放大时的半影马赫带与扇贝林缘），总大小仍 `≤ 650,000 B`。
2. **超宽视口防穿帮**：`rig.ts` 对 `aspect > 2.15` 钳制最大水平张角 `≤ 68°`，永不露出 `tier = 2`。
3. **网格与解码**：`png16.ts` 动态按 `IHDR.colorType` 取 `bpp`（核心高度图为 RGB `bpp = 3`）、拼接多 `IDAT`、有符号 Paeth；`terrain.ts` 256² `Uint32` 端点网格 + 峰顶吸附后采用与 `heightfield.ts` 共享的**较短 2D 对角线自适应剖分**（消除 19.7% 狭长片）；`vUv` 不减 `0.5/N`。
4. **雪道双子遍圆头胶囊**：改用 **Instanced Round-Cap Capsules + 先全网留白边后全网彩色芯线双子遍** + 规范屏幕像素弧长 `aScreenS` + 紧凑深度偏移 `1.2 + 0.00025 * d`（总 Draw Call 7 次 < 10）。
5. **静帧全比例像素对齐**：真实 WebGL 截取 `16:10` WebP 静帧（四张 ≤ 340 KB），`<StillStage>` 锁死 `height: 100%; width: auto; left: 50%; transform: translateX(-50%)`，手机/平板/桌面全比例 0.0 px 对齐。
6. **无损拆旧与 PWA**：先将 `useResortState.ts` 与 `app-wiring.test.ts` 依赖的纯函数剥离至无 UI 模块，保留 `design-tokens.test.ts` 守门员；`vite.config.ts` 补齐 `webp` 预缓存、`theme_color: '#6E95C2'`，且断言主包与 SOS 零引用 `three`。
