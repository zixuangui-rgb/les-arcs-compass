# V3 · Gate V3-2 / V3-3 双模型综合裁决与精修清单

**日期**：2026-12-27
**独立复审输入**：
- **Reviewer A（Fable 5.2）**：`docs/v3/reviews/v3-gate2-fable.md` — **`PASS WITH CONDITIONS`**
- **Reviewer B（Antigravity Carbon High）**：`docs/v3/reviews/v3-gate2-carbon.md` — **`PASS WITH CONDITIONS`**

## 综合裁决：**`PASS WITH CONDITIONS` — 执行一轮彻底的 P0 + P1 + 关键 P2 精修，更新文档与线上巡检脚本，全绿复测后再部署上线**

### 必须清零的 4 项 P0
1. **P0-1（安全闸门漏洞 — Carbon 实测发现）**：`src/routing/mapState.ts` 中点击目录外短拖牵下站（`Tétras`/`Éterlou`/`Lac des Combes`，`kind: 'station'` 且 `id.endsWith(':bottom')`）被误标为 `hub` 而绕过 Step 5（`avoidDragLifts`/`closedEdgeIds`/`liftTopWarning`）。立即归类为 `'lift'` 并补齐自动化回归测试。
2. **P0-2（雪道滑降校验缺失 — 双审一致指出）**：`src/routing/gateDestination.ts` 计算雪道滑降 `down = findRoute(graph, dest.nodeId, leaveFrom, ...)` 时必须传入 `departAtMinutes`，对陷阱重试，并强制校验 `down.ok && !onTrap(down)`。
3. **P0-3（移动端首屏 SOS 重叠 + SE 375×667 构图裁切 — 双审一致指出）**：
   - `#static-sos-link` 增加实色 `#f7f5f0` 纸面底色与 `1px solid #121c26` 边框，防止缆车线与文字穿过 `SOS`；
   - MapLibre `AttributionControl` 在 `< 640px` 初始默认折叠，并加 `max-width: calc(100vw - 96px)`，彻底杜绝与 `SOS` 碰撞；
   - `HOME_VIEW` 改用响应式 `cameraForBounds`（从 `UCPA 1600` 到 `Aiguille Rouge`，`bearing: 143, pitch: 55`），保证 `375×667` SE、`390×844` 手机与 `1440×900` 桌面端均完整框入 `UCPA 1600`、`Arc 1600`、`Arc 1950/2000` 与主峰。
4. **P0-4（验证报告全绿 + 文档与上线脚本迁移 — 双审一致指出）**：
   - `scripts/verify-v3-map.py` 真正旋转 `> 170°` 实证倒转箭头方向正确，新增 `SOS` vs `Attribution` 零交集断言、SE `UCPA 1600` 屏内断言、真实雪道弹窗与 `Bois de Saule` 陷阱弹窗截图，确保 `report.json` 100% 全绿；
   - 迁移 `scripts/verify-live-pages.py`、`README.md`、`CONTRIBUTING.md`、`package.json` 全面切换至 v3。

### 一并落地的全部 P1 & 高价值 P2 精修
- **防手套双点误开缆车（Fable P1-2）**：`FeaturePopover` 的 `这里关了` 改走单向只增的 `onMarkClosed`（`addClosedEdges`），重开统一叫 `恢复` 并置于顶部关闭提示栏。
- **陷阱弹窗与未选水平提示（Fable P1-3, P1-4, P2-7）**：`trap`/`over_limit`/`closed` 卡片不显示主按钮 `去这里`，警告条改用深墨 `#121c26` 避免借用红道色；未选水平点击默认陷阱雪道时给出一句克制提示并附「选水平」入口。
- **返程路线陷阱不变量测试（Fable P1-5）**：在 `tests/v3-app-wiring.test.ts` 中覆盖 `kind: 'return'`。
- **滑行途中 1 分钟时钟跳变保护（Carbon P1-1）**：仅在用户切换起终点或设置时自动 `fitBounds`，背景时钟刷新绝不抢镜或静默抹掉进行中的路线（临近超窗时显示原地提示，仍严格遵守 `HOME_BY` 日落硬截止）。
- **路线编号与终点标注避让（Carbon P1-2）**：`stepMarkers` 放至分段中点 `stepFocus`，且 `route-end-markers` 置于 `route-step-markers` 之后确保 `Arc 2000` 等终点名永远不被撞掉。
- **红绿盲全缩放层级区分（Carbon P1-3）**：降低雪道箭头 `minzoom` 至 `12.4`，并给红道增加长虚线冗余（区别于绿/蓝实线、`natur` 短虚线与 `unknown` 点线），在红绿色盲与 `z=12.6` 下也一眼可辨。
- **移动端抽屉展开洁净度 & 桌面 `Esc` 优先级（Carbon P1-4, Fable P2-20, P2-21）**：移动端打开侧边栏时隐藏被截半的右侧控件与署名；桌面端按 `Esc` 优先关弹窗再关侧边栏；对齐左右顶部边距为 `safe + 12px`。
- **0px 纸面设计语言统一 & 清理 v2 死代码（Carbon P1-5, Fable P1-6, P1-8, P1-9, P2-17, P2-18）**：移除 `src/map/*` 的 `rounded-[4px]`、清理 `screen.ts`/`stepState.ts`/`useResortState.ts` 无用 v2 导出、`#root` 增加 `<noscript>` 与静态加载降级文、修正 `Navette` 步骤文案为 `在 {name} 上车`、合并同类 `勿入红道` 列表、去除抽屉内重复 SOS 链接。
- **地形插值与上下文恢复细节（Carbon P2-1, P2-3, Fable P2-1）**：`demProtocol.ts` 优先从最近本地 `z=11` 父瓦片裁切并升级为 4×4 Catmull-Rom 浮点双三次插值消除外环山影方块感；`webglcontextrestored` 清空 `failure`。
