# Dual Review Gate 3 · 司令官综合裁决与 Phase 3B 封口指令

**裁决**：✅ **Phase 3 审美方向与反 AI 味架构获双审高度肯定；执行 5 分钟 Phase 3B 封口精修（合并 Fable C1–C8 与 Carbon P0–P1）后立即全速开启 Phase 4 四路并发 Swarm！**

封口清单：
1. `MobileShell.tsx`：面板展开态在紧凑回营按钮上**始终可见截止时刻**（如 `回 UCPA · 15:10`）；演示时间下明确加「演示」前缀并在切回后台时重置；求助态强制 `simulatedMinutes = null`；`{map}` `isolate z-0` + `ReturnHomeDock` `z-10`；抽屉滚动区 `key={activeTab}` 归零；开放受控 `sheetSize: 'peek' | 'half' | 'full'`、`sheetTitle`、`sheetFooter` 与 Esc/焦点归位；顶栏左标签去掉重复装备字（仅留等级+图标）；时间预设改「出门 / 午后 / 傍晚 / 末班」与 `−15 分 / +15 分`；桌面剖面加多地形点与准确坐标标注。
2. `ProfileSheet.tsx`：选项改平实文案「蓝道以内 / 红道以内 / 黑道全山」，删除「推荐」角标，对勾常驻 `invisible` 防跳行，顶栏扣除 `safe-area-inset-top`，底部主按钮改「完成」。
3. `src/index.css`：锁死 `--blur-*: initial` 与 `--text-*: initial`，`--color-terracotta: #af3d1c`，`.paper-pill` 与 `.paper-sheet` 顶边用 `var(--color-line-strong)` 增强雪地强光可见度，高对比 `--color-sunken: #e5e5e5`，桌面双栏断点升至 `960px` 防 iPad 拥挤。
4. `AlpineIcons.tsx`：将救生圈换为高山救援十字标 `RescueCrossIcon`，补齐 `LiftTypeIcon`、`WalkIcon`、`LocateIcon`、`PhoneIcon`、`LayersIcon`、`ShareIcon`、`CloseIcon`、`AlertIcon`，SVG 加 `overflow="visible"`；新增 `tests/design-tokens.test.ts` 静态防呆单测拦截默认 Tailwind 灰/红/黑/毛玻璃与 `lucide-react` 混用。
