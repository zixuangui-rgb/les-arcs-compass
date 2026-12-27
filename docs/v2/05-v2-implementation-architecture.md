# V2 · 05 · 实施架构与并行工程总图（Stage V2-3 & V2-4）

**阶段**：V2-2 交接蓝图（03:50 CET 定稿，04:00 CET 准时启动编码）
**上位裁决**：`docs/v2/reviews/v2-gate2-synthesis.md`、`docs/v2/03-art-direction-and-ui-minimalism.md`、`docs/v2/04-3d-terrain-and-shader-spec.md`

---

## 1. 模块边界与零耦合分层

```text
sos.html ─────────────────────▶ src/sos/main.tsx (独立入口，0 引用 three / App / graph.json)
                                  └── 构建时从 display.info 静态注入 tel:+33479078566 & tel:112

index.html (#root 外静态兜底 <a href="sos.html">SOS</a>)
  └── src/main.tsx ───────────▶ TopErrorBoundary
                                  └── App (v2 极简空间控制器)
                                        ├── 静态/3D 双模画布
                                        │     ├── StillStage (16:10 真实 WebGL 静帧，height:100% 居中对齐)
                                        │     └── WebGLErrorBoundary + lazy(AlpineScene) ──▶ three 独占分包
                                        ├── src/world/   (3D 地形、着色器、胶囊线网、143° 机位轨道、按需循环)
                                        ├── src/state/   (纯逻辑状态、脱钩后的 SkiProfile/parisToday/stepState/meetup/sos)
                                        ├── src/copy/    (03 第 5 节路牌文案 + Bois de Saule 村口借道拦截)
                                        └── src/v2/      (零盒子第 0 秒顶底锚点、地标引线、单实底地点面、路线条、汇合票、SOS 内页)
```

## 2. Stage V2-3（04:00–05:15 CET）并行工单划分

1. **Wave 3A（底座解耦 + 安全分类引擎 + Vite/SOS 构建基础设施，先落地为第一个提交）**：
   - 将 `useResortState.ts` 与 `app-wiring.test.ts` 依赖的纯函数迁至 `src/state/`（`profile.ts`、`meetupCard.ts`、`stepState.ts`、`sosFormat.ts`），不破坏 184 项既有单测；
   - 在 `src/engine/classify.ts`（复用于 `router.ts` 同源规则，不改动 `computeNoReturnEdgeIds` 既有单测契约）实现：
     * `classifyPistes`：含**重力惯性闭包**（排除 `derived-snap`）+ **`closureIdsForEdge` > 50% 陷阱长度整道降级**（零硬编码黑名单，同步封堵 `Bois de Saule`、`Tommelet`、`Premiers Virages`、`Route des Espagnols`）；
     * `classifyLifts`：上站不能无未核实下行缆车回家的缆车退为淡线且无方点；
   - 在 `src/copy/signpost.ts` 实现 `03` §5 全部路牌文案、回程八态与短借道陷阱名拦截（全图断言无 `跟蓝牌 Bois de Saule`）；
   - 复制 `b612-{400,700}-latin.woff2` + `OFL-B612.txt` 至 `public/fonts/`；升级 `vite.config.ts`（补齐 `webp` 预缓存、`theme_color: '#6E95C2'`、多入口 `index.html` + `sos.html`、构建期 HTML 注入救援号码、`navigateFallbackDenylist` 放行 `sos.html`）；安装精确版本 `three` & `@types/three`。
2. **Wave 3B（核心 Three.js 3D 雪山引擎 `src/world/`）**：
   - `frame.ts`：单点读取 `public/terrain-v2/terrain-meta.json` 投影与四机位参数（含锁定 `front-core = 2,750 m`）；
   - `png16.ts`：纯 `DecompressionStream('deflate')` 16 位 PNG 解码器（动态按 `IHDR.colorType` 取 `bpp = 3/4`、拼接全部 `IDAT`、有符号 Paeth 滤波、损坏即抛错）；
   - `heightfield.ts`：CPU 高度场、与 `terrain.ts` 共享的**较短 2D 对角线自适应剖分**、视线遮挡检测与截断引线二分求 `yClear`；
   - `terrain.ts`：`256²` `Uint32` 端点核心网格（+40 m 裙边 + 18 峰精确吸附 + 自适应短对角线）+ `128²` 挖洞外环群峰 + UCPA 4 栋雪顶赭墙小木屋 & 村庄雪顶体块 `InstancedMesh`；
   - `shaders.ts`：完整实现 Gate V2-2 定稿 GLSL（4 停靠点线性天空 + 固定三角 IGN 抖动、线性 Imhof 受光/蓝影、`fwidth` 锐利等值线松林/岩壁、`31.5°–35.5°` 高海拔岩壁 + `skyAO` 脊露沟藏 + 岩面两调、`a > 6500 m / 2200` 世界锚定雾、顶部远山空气幕 `s < 0.145`、雪碗谷雾与 `0.94` 底部文字雾）；
   - `lines.ts`：**Instanced Round-Cap Capsules + 先全网留白边后全网彩色芯线双子遍**（7 次 Draw Call < 10）+ 规范屏幕像素虚线弧长 + `1.2 + 0.00025 * d` 紧凑深度偏移 + 缆车 `#2B3642` + `0.75 px` 纸白边 + `3 px` 站方点 + Vanoise Express 完整几何 + 独立 `≤ 500 m` `walk_home` 点线；
   - `sceneAdapter.ts`：类型级隔离 `Pick<ReturnPlan, 'status' | 'primary'>`（彻底屏蔽 `backup`），对接 `classifyPistes` / `classifyLifts`；
   - `rig.ts` & `loop.ts`：锁定 143° 四机位图（含 `back-bowl ↔ front-1800` 直达边）、手势临界阻尼、`setViewOffset` 裁切缩放、超宽屏 `aspect > 2.15` 钳制水平视场 `≤ 68°`、按需渲染落定 200 ms 内归 **0 fps**、监听 `webglcontextlost`。
3. **Wave 3C（真 WebGL 无头 Chromium 渲染验收 + Dual Review Gate V2-3）**：
   - 使用 Playwright Chromium (`--use-gl=angle --use-angle=swiftshader --enable-webgl`) 实拍 WebGL 3D 场景四机位 + 桌面图并截取四张 `16:10` WebP 真实静帧至 `public/stills-v2/`，同时提交 Fable 5.2 + Antigravity Carbon High 进行 **Gate V2-3 双模型复审**。

## 3. Stage V2-4（05:15–06:25 CET）极简奢华交互界面与全面测试
- 彻底删除 v1 塑料卡片组件目录（`src/components/map/`, `route/`, `meetup/`, `help/`, `shell/`）；
- 按 `03` §2–5 构建零盒子第 0 秒画面、`蓝道以内 ▾` 原位展开行、四机位导航与无框实心/空心圆引线、单一宣纸白地点表面、底部深雾路牌步进条、双轨迹（松墨实心 vs 赭红空心）汇合与瑞士印刷汇合票、独立 `sos.html` 与应用内 SOS 全屏法语卡；
- 升级 `src/index.css` 令牌与全量安全/设计测试（`v2-safety.test.ts` + `design-tokens.test.ts` + `app-wiring.test.ts` + 全部 184 项引擎既有单测 100% GREEN）→ **Dual Review Gate V2-4**。

## 4. Stage V2-5 & V2-6（06:25–07:50 CET）多视口 WebGL 实拍打磨、上线部署与终审
- 实拍 `390×844` / `375×667` / `1440×900` 全交互状态 WebGL 截图 → **Dual Review Gate V2-5** → 奢华视觉细节打磨；
- 更新 `README.md`、推送 `origin main` 触发 GitHub Pages 自动部署、实测线上 `https://zixuangui-rgb.github.io/les-arcs-compass/`（HTTP 200、WebGL 3D、离线冷启、`sos.html` 禁 JS 可拨）→ **Final Dual Review Gate V2-6** → 08:00 AM CET 前交付。
