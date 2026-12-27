# Dual Review Gate 2 · Reviewer B (Antigravity Carbon High)

**结论：PASS WITH CONDITIONS（2 项 Critical + 3 项 High + 3 项 Medium 须在接入 Phase 4 路由交互前清零）**

核心实测发现（遍历 84 个步行连通分量、48,840 组站点路由与 14:30–21:35 全时段矩阵）：
1. **[Critical-1] `pathViaBus()` 缺失慢速余量与天黑闸门**：16:25 乃至 20:30 在 Col de la Chal / Varet 上站仍引导摸黑滑行去 1950 坐班车；Funiculaire 下站 15:35 会坐 Cachette 绕去 1800 坐车；后山谷底 15:45 强制班车绕行 91 分钟覆盖直滑；`liftCount===0` 分支对纯步行爬坡输出「往家滑就到」且无天黑限制。
2. **[Critical-2] `walk-ucpa-1600-arc-1600-front`（420m / ±105m）劫持日间滑雪路由**：爬升惩罚缺失导致白天从 Arc 1600 / Combettes 回 UCPA 要求扛板徒步爬升 105–114m（38 层楼）。
3. **[High-1] Arc 2000 枢纽偏上坡 + `Lanchettes 下站` 蓝道死锁 + `Millerette (1215m)` 文案不一致**：`hub:arc-2000-bowl` 应钉在 Varet 下站平雪面并补齐 `Varet↔Saint-Jacques` (55m) 与 `Lanchettes↔Cabriolet/2000` 双向雪前连线；`Bois de Saule` 下段须如实说明离线图不含缆索铁路中途站。
4. **[High-2] `computeMeetupPlans` 晚间负余量与去程慢速校验缺口**：必须剔除 `returnMarginMinutes < 0` 方案，去程过 `1.4x` 慢速关门校验，过滤从 UCPA 出发的咫尺无滑行 `arc-1600-front`。
5. **[Medium-1] `snapPisteEnd` 补齐最大向下落差上限（≤8m）**，防 `w12`（28m 跌 13m）式陡坎吸附。
6. **[Medium-2] `buildSteps` 绝不静默吞并人工审核爬坡步行（`Aiguille Rouge / Grizzly` 出站）并独立累计爬升 `climbM`；`junctionsOf` 支持绿道遇蓝道预警、消除 77 处跨步重报、结合 `maxGrade` 降噪**。
7. **[Medium-3] 压缩 `les-arcs-graph.json` 重复文本字典**，并保持纯数据异步分包/预缓存以保障 iPhone Safari 首屏极速加载。
