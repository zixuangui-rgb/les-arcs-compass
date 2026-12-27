# V2 · Gate V2-3 双模型综合裁决与 Stage V2-4 行动令

**日期**：2026-12-27（04:32 CET）
**复审输入**：
- Reviewer A（Fable 5.2）：`docs/v2/reviews/v2-gate3-fable.md` — **`PASS WITH CONDITIONS`**
- Reviewer B（Antigravity Carbon High）：`docs/v2/reviews/v2-gate3-carbon.md` — **`PASS WITH CONDITIONS`**

## 综合裁决：**`PASS WITH CONDITIONS` — 立即启动 Stage V2-4（修完全部 7 项 P0 + 彻底拆除 v1 塑料界面 + 交付零盒子 v2 极简交互应用）**

### 必须随 Stage V2-4 一次性全部闭环的硬条件
1. **P0-1（`SceneAdapter` + `classify.ts`）**：`isUnverifiedDownloadRoute(graph, route, options)` 的 `options` 改为必填；`SceneAdapter` 直接在内部拦截未核实下行终点的上行路线（蓝/红道去 `aiguille-rouge-summit` 经 `apply()` 后 `activeCount === 0`）+ 同步处理时钟静音（`clockMinutes >= 16:20` / `after_dark` 时待机态亦全图静音，`SAFE_REACHABLE === 0`）。
2. **P0-2（`lines.ts` Squad B 紧凑缓冲 < 300k 三角）**：Pass 2（`hollows`）改用独立紧凑 `InstancedBufferGeometry` 仅上传 `state === ACTIVE_B` 实例（< 2,000 三角），使任意分道汇合场景总三角形严格 `≤ 300,000` 并写入单测；补拍不同起点分道汇合的真实 WebGL 截图（`ACTIVE_A` + `ACTIVE_B` + `ACTIVE_AB` 同框）。
3. **P0-3（路线雾幕不盖住家 + 自动机位对准）**：路线条贴底紧凑排布，底部雾幕动态跟随文字容器顶边（约 `0.78–0.83` 而非一刀切 `0.725`），保证 `UCPA` 小木屋与当前高亮步清晰立于雾上；激活路线、点选地点或切换 `上一段 / 下一段` 时自动平滑 `goTo()` 至对应机位。
4. **P0-4（`signpost.ts` 短借道眉题与长陷阱簇警告）**：导出 `formatStepHeader` / `isBorrowedStep`（短借道不标 `跟蓝牌`），对 `> 120 m` 陷阱过半雪道（如 `Lys`、`Premiers Virages`）附加醒目同屏离开警告（`后段回不来，按指示转出`），且 `on_time` 缺省时刻给出干净兜底文案。
5. **P0-5（真 `<a href="sos.html" data-sos-live>SOS</a>` + Workbox 正则 + `index.html` 完善）**：v2 底栏 `SOS` 直接为真实 `<a href="sos.html" data-sos-live>`（0 JS 也可直接跳独立 `sos.html`，卸载 React 根后静态 `#static-sos-link` 自动接班）；`vite.config.ts` `navigateFallbackDenylist` 升级为 `[/\/sos\.html(?:$|\?)/]`；`sos.css` 为 `.number` 加 `user-select: text`；`index.html` 补齐 `%BASE_URL%stills-v2/front-core.webp` 预加载、`%BASE_URL%fonts/...` 统一前缀与 `black-translucent` 状态栏。
6. **P0-6（彻底拆除 v1 塑料界面，保持全部安全与设计令牌测试 100% GREEN）**：删除 `src/components/{map,route,meetup,help,shell,icons}` 全部 v1 遗留目录，将 `tests/app-wiring.test.ts` 与 `tests/v2-classify-and-signpost.test.ts` 迁移为纯 `src/state/*` + `src/v2/*` 断言，保留并强化 `tests/design-tokens.test.ts` 守门员（禁止 `backdrop-blur`、禁止默认 Tailwind 色阶与字阶、禁止禁用管家文案、禁止 `lucide-react`）。
7. **P0-7（构建产物 Playwright 实证）**：在 `dist/` 上实测 `sos.html`（禁 JS 可拨 + 四张法语卡 `:target` 可开合 + 离线 + `?from=singlemessage` + 主 bundle 断链时首页静态 SOS 可见），并清理 `scripts/__pycache__/*.pyc` + 更新 `.gitignore`。
