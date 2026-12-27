# Dual Review Gate 2 · 司令官综合裁决（修复冲刺指令）

**裁决**：**合并 Fable 5.2 与 Antigravity Carbon 全部 Critical/High 发现，立即执行 Phase 2C 专项修复冲刺并补齐全部对抗性回归单测；同时并行启动 Phase 3 视觉设计体系与无数据依赖基础组件构建。**

## 必清零项（Phase 2C Fix Sprint）
1. **天黑禁滑闸门（C1）**：任何含 `piste` 的回程/班车前置路径必须在 `1.4x` 慢速下于 `HOME_BY (16:20)` 前抵达终点/班车站；超时返回 `'after_dark'` + 救援电话（`+33 (0)4 79 07 85 66` / `112`），绝不引导摸黑滑行。
2. **班车前置缆车同标准余量 + 消除绕行（C2）**：`pathViaBus` 中每部缆车强制过 `latestDeparture`（`1.4x + 20m`），填充 `latestDepartureMinutes`，禁止从 `arc-1600-front` / `Funiculaire` 坐吊椅绕 1800 坐车，后山谷底禁止 91 分钟班车绕行覆盖安全直滑；Villaroger/Peisey 混合方案明确写「先坐缆车翻回再坐班车」。
3. **隔离 UCPA 105m 上坡步道 & 严格 `ReturnPlan` 状态契约（C3）**：爬升步行加权重惩罚，UCPA↔Gare Routière 公路上坡步道仅在班车接驳 / `transportOnly` / 缆车停运时启用；拆分 `'walk_home' | 'on_time' | 'tight' | 'navette' | 'after_dark' | 'too_late' | 'no_route'`，增加 `backupKind`，绝不对纯步行打出「往家滑就到」或过期最晚出发时间。
4. **汇合与登顶往返安全闭环（C4）**：`computeMeetupPlans` 升级支持 `(startA, startB?)`、默认 15 分钟停留、去程慢速关门校验、硬性剔除负余量与天黑方案、降权 UCPA 出发的无滑行家门口点；`findRoute` 对仅靠缆车下行的峰顶检查抵达后下行末班是否仍开放（15:10 从 Arc 2000 上红针峰须拒行/警示）。
5. **图谱拓扑与精度修正（C5–C6 / High）**：校准 `arc-2000-bowl` 坐标至 Varet 下站雪面、补齐 `Varet↔Saint-Jacques` 与 `Lanchettes` 雪前连线、`snapPisteEnd` 限最大落差 ≤8m、标记 `Bois de Saule` 不可回头岔口提醒、全天温和偏向留有 1950 班车退路的 `Bois de l'Ours`、从图算 `noFreeNavette`、缆线全程进 GPS 候选且缺省 `accuracyM` 视为 `ambiguous`、`decodeMeetupPlan` 校验枢纽存在与过期 `stale`、`buildSteps` 保留人工爬坡步行与独立 `climbM`、`junctionsOf` 支持绿道遇蓝道预警并去重、压缩 `les-arcs-graph.json` 重复字典、审计报告如实写明 63m 下采样网格（源自 27m Terrarium）。
