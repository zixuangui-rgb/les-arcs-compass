# V2 · Gate V2-2 双模型综合裁决与 Stage V2-3 开工总令

**日期**：2026-12-27（03:30 CET）
**综合裁决人**：Commander
**复审输入**：
- Reviewer A（Fable 5.2）：`docs/v2/reviews/v2-gate2-fable.md` — **`PASS WITH CONDITIONS`**
- Reviewer B（Antigravity Carbon High）：`docs/v2/reviews/v2-gate2-carbon.md` — **`PASS WITH CONDITIONS`**

---

## 1. 综合裁决：**`PASS WITH CONDITIONS` — 03:30–03:58 完成定稿重烘，04:00 准时进入 Stage V2-3 Three.js 开发**

两位独立复审员均高度认可 Lookdev Round 2 在空间定向、日光颜料、零塑料/零盒子的极简方向上的决定性突破，同时联手挖掘出多个极其宝贵的深层安全漏洞与实时图形工程隐患。所有 P0/P1 项高度收敛、无根本分歧；凡两方有细微差异处，由司令官按“更克制、更安全、更贴近物理真实”原则统一仲裁如下。

---

## 2. 司令官统一仲裁表（10 项约束性规格锁定）

| # | 议题 | 统一裁定 |
|---:|---|---|
| **1** | **前山默认机位** | **锁定 `2,750 m`**（`a = -3787, r = 0, alt = 2750, pitch = 5.81°`，红针高出背景 **21.2 px**，UCPA 78%，天空 24%，36/36 遮挡全过）。淘汰 `2,950 m` 与 `3,200 m`。机位表直接写入 `terrain-meta.json` 供 `rig.ts` 单点读取。 |
| **2** | **字体与排版** | **锁定 `B612`（400/700，25 KB OFL）+ 系统中文 + `BlinkMacSystemFont`**。字体迁入 `public/fonts/`，随包附带 `OFL-B612.txt` 并 `<link rel="preload">` + 度量匹配回退。全部 `→ ← ▾` 使用内联 SVG，窄空格使用 `0.22em` span + `aria-label`；`< 400 px` 屏 `现在动身` 用 `28 px` 保证距 `SOS` ≥ 80 px。 |
| **3** | **岩石边缘、红针占比与 Mont Pourri 退后** | **零程序随机噪声、雪面 100% 纯净。** 采用两方合流方案：① 松林与岩石掩码均采用屏幕导数 **`fwidth` 锐利等值线**（消除喷枪糊边，获得 Novat 水粉硬边）；② 高海拔（`2500–2950 m`）岩石阈值放宽至 **`31.5°–35.5°`** 并叠加 **`skyAO` 脊露沟藏**（`N.y - 0.038 * (L.q - 0.55)`）+ **岩面两调明暗**，红针岩石目标 **35–48%**；③ 红针身后世界锚定雾收紧为 **`a > 6500 m`，尺度 `2200.0`**，硬门槛 **成图对比比值 `5b ≤ 0.48`**（前山、后山均过）。 |
| **4** | **缆车线对比度与区分度** | **缆车颜色 `#2B3642` + `0.75 px` 纸白留边**（受光雪隐形，背光松林 `10.3:1`，深雪影 `3.63:1`，四色觉全过）+ **两端 3 px 墨色方点**（区分缆车站与标注引线）。不画横齿（遵循 Fable 极简仲裁：绝对直线 + 更细宽度 + 两端方点已与弯曲雪道彻底区分）。 |
| **5** | **顶部空气幕、底部雾与标注细节** | ① `applyAir` 加入顶部远山空气幕（`a > 6500 m` 侵入 `s < 0.145` 时柔和溶入天顶），四机位顶部文字行原生 **$L^* \ge 68$**，**严禁给界面文字加护边**；② 底部文字雾提至 **0.94** 且随地形高度微幅呼吸过渡，消除“横线感”与林影鬼影；③ **天空上的标注不画白晕护边**，地形上的标注收紧至 `1.5 px`；④ **截断引线终点画 `5 px` 空心圆**（实心点 = 在这里，空心圆 = 在山脊后）；⑤ `back-bowl` 红针采用单行紧凑变体 `Aiguille Rouge 3 226 m`（12 px 引线）错开顶栏；四机位边缘导航字避开高密线团。 |
| **6** | **`Bois de Saule` / `Tommelet` 与缆车陷阱（最高安全红线）** | **零硬编码黑名单，不改现有引擎单测契约。** ① `classifyPistes` 叠加**重力惯性闭包**（排除 `derived-snap` 步行边）+ **`closureIdsForEdge` > 50% 陷阱长度整道降级**（同步封堵 `Bois de Saule`、`Tommelet`、`Premiers Virages`、`Route des Espagnols` 全部漏段，0 误伤主雪道）；② 新增 **`classifyLifts`**（上站不在 `canGetHome` 的缆车退为 `0.75 px` `#9FB4D6` 淡线且无方点，蓝道新手绝不会看到通向红针峰顶的黑线！）；③ **`signpost.ts` 封堵**：短于 `120 m` 且命中 >50% 陷阱簇的村口借道段（如 `n150558623` 的 `p1311601678.1`）绝不渲染 `跟蓝牌 Bois de Saule`，改写为无名雪滩衔接提示（如 `滑向 Cachette 下站`），并写入全图自动化安全单测。 |
| **7** | **独立 `sos.html` 零 JS / 零 3D 生存架构** | 采用 Fable 强化版：**`sos.html` 作为独立 Vite HTML 入口**，构建时从 `display.info` 注入真实静态 `<a href="tel:+33479078566">` 与 `<a href="tel:112">`，零引用 `three`、零引用 `App` 或图 JSON；`index.html` 在 `#root` 之外保留真实 `<a href="sos.html">SOS</a>` 静态底兜；Workbox `navigateFallbackDenylist` 放行 `sos.html` 并预缓存 `webp` + `woff2`；同时保留应用内无闪烁 SOS 面板与完整法语卡/定位/WakeLock 渐进增强。 |
| **8** | **烘焙重跑（03:45 前完成）** | 立即以 `2,750 m` 新前山机位 + 可见区 **`SHADOW_STEP[0] = 6`、`FOREST_STEP[0] = 6`**（消除 2.4× 放大色阶）+ 新岩石/雾参数重烘 `public/terrain-v2/*`（严守总大小 **≤ 650,000 B**），同步导出 `rig` 相机参数至 `terrain-meta.json`，归档 Round 1 旧图至 `docs/v2/lookdev/round1/`。 |
| **9** | **WebGL 实时管线四条硬规** | ① `png16.ts` 动态按 `IHDR` 识别 `bpp`（核心 RGB `bpp = 3`）、拼接多 `IDAT`、有符号 Paeth；② `terrain.ts` `256²` `Uint32` 端点网格 + 18 峰吸附后采用与 `heightfield.ts` 共享的**较短 2D 对角线自适应剖分**（消除红针西侧 19.7% 狭长片），`vUv` 不减 `0.5/N`；③ `lines.ts` 采用 **Instanced Round-Cap Capsules + 先全网留白边后全网彩色芯线双子遍**（7 次 Draw Call < 10）+ 规范屏幕像素弧长 + `1.2 + 0.00025 * d` 紧凑深度偏移 + 独立 ≤500 m `walk_home` 点线；④ `rig.ts` 对 `aspect > 2.15` 钳制水平视场 ≤ 68°（永不露 `tier = 2`），落定 200 ms 内归 **0 fps**。 |
| **10** | **`StillStage` 与拆旧保护** | ① 真实 WebGL 截取 4 张 **`16:10` WebP 静帧**（≤ 340 KB），`<StillStage>` 锁死 `height: 100%; width: auto; left: 50%; transform: translateX(-50%)` 实现手机/平板/桌面 0.0 px 对齐；② Stage V2-3 **第一笔提交**先无损剥离 `useResortState.ts` 与 `app-wiring.test.ts` 对 v1 组件的反向依赖，保持全部 184 项既有单测 + `design-tokens.test.ts` 守门员 100% GREEN；③ `vite.config.ts` 补齐 `webp` 与 `theme_color: '#6E95C2'`。 |

---

## 3. 03:30–04:00 AM CET 收尾行动（零 `src/` 业务代码改动！）

1. 将上述 10 项裁决同步写回 `docs/v2/03-art-direction-and-ui-minimalism.md` 与 `docs/v2/04-3d-terrain-and-shader-spec.md`（消除全部 12 处文档矛盾，更新 `front-core = 2,750 m` 与遮挡表）。
2. 将 Lookdev Round 1 遗留旧图归档至 `docs/v2/lookdev/round1/`。
3. 更新 `scripts/bake-terrain-v2.py`（`front-core = 2,750 m`、`SHADOW_STEP[0] = 6`、`FOREST_STEP[0] = 6`、新岩石/雾/外环色标、导出 `rig` 至 `terrain-meta.json`）并重烘验证总大小 `≤ 650,000 B`。
4. 提交 Stage V2-1 & V2-2 完整研究/设计/烘焙里程碑 commit，核对系统时钟 `≥ 04:00 AM CET` 后正式打响 **Stage V2-3 Three.js 3D 引擎开发**！
