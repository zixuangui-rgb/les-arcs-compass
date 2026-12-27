# Dual Review Gate 4 · Reviewer B (Antigravity Carbon High)

**结论：PASS WITH CONDITIONS（4 项 Critical + 4 项 High + 1 项 Medium 全部纳入 Phase 5 Polish Sprint 清零）**

核心发现：
1. **[Critical 1 · PWA 图标与更新死锁]** 缺少 iOS/Android 光栅 PNG 图标（`apple-touch-icon.png` 180、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`），`manifest` 缺 `lang: 'zh-CN'` 且存在重复预缓存条目；`registerType: 'prompt'` 无更新激活 UI 导致新版本永久卡死 `waiting`，须切 `autoUpdate` + `skipWaiting/clientsClaim`。
2. **[Critical 2 · 关闭粒度分裂与 35 枚贴纸糊图]** 地图 `FeatureDrawerCard` 仅关闭 1/33 个 OSM 碎段（路由器仍会把人导回同条关闭雪道），而路线页关闭整条后地图会在每个分段画 32–35 枚 `[⚠ 已关]` 贴纸糊死全图；两端须共用整道聚类函数，地图按雪道只画 1 枚。
3. **[Critical 3 · 求助页安全合规与定位反馈]** 补齐 PRD 强制声明「本工具离线运行，不会自动替你通知救援」，传入 `gpsStatus` 显示定位加载态，全屏法语卡支持缺坐标时一键补定位与 `balise n°` 提示，超时放宽至 `12s`。
4. **[High 1 · Mobile Safari 触控与低温续航]** 绑定 `onLostPointerCapture` 与 `blur` 防幽灵触点锁死地图；忽略第 3+ 触点防手套/雪水跳变；捏合途中推迟 `onBand` 至 `settle()`；移除 `routeSvgRef` 冗余 `will-change-transform`（省 ~47MB 显存）并限制 `.arc-flow` 动画次数保护零下续航。
5. **[High 2 · 小屏叠层与软键盘挤压]** 地图点选要素时自动将半屏抽屉缩至 `peek` 防卡片正文压成 `0px`；搜索框聚焦升至 `full` 防 iOS 软键盘遮挡结果；抽屉顶栏补上下拖拽手势；放开未开抽屉时的 `GpsNote` 高度限制。
6. **[High 3 · iOS 汇合卡一键存相册]** `MeetupCardModal` 优先调用 `navigator.canShare({ files })` 拉起原生系统分享发微信/存相册，并及时释放 Canvas 显存。
7. **[High 4 · `#m=` 分享容错与闭环]** 剥离微信尾部附加参数、校验码统一大写、`IncomingCard` 加关闭清 hash 并联动地图聚焦。
8. **[Medium · 消除冗余重算与状态毛刺]** 复用顶层 `returnPlan`、切 `meetup` 未选方案时不清空原路线、闭屏改时间同步重算地图路线、保留 `apart === true` 的 B 组独立起点、`MapCamera.detach` 清空 `markers`。
