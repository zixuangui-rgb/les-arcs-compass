# Gate V2-4 强制双模终审报告 — Reviewer B（Antigravity Carbon High）

**日期**：2026-12-27
**审查提交**：`commit 513a773`（16 张真实生产 WebGL / Zero-JS 截图 + `portfolio-report.json` + 全量 `src/v2/*`、`src/world/*`、`src/copy/*`、`src/sos/*`、构建产物与 313 项单测）

## 1. 总裁决：**`PASS WITH CONDITIONS`**

Stage V2-4 彻底清除了 v1 塑料卡片体系（`src/components/` 物理删除，初始 `main` 包仅 44 KB gzip，`three` 100% 独立懒加载，`313/313` 测试通过，禁 JS / 断链 / 离线 `?from=singlemessage` SOS 全部实证通过，异地分道实心松墨 A 带 + 空心赭红 B 带真实同框且总三角形严格 `≤ 300,000`）。

但实拍与源码审计发现 **3 项上线前必须修复的 P0 级缺陷** 与 **4 项高价值 P1 体验/安全加固项**。

## 2. 必须在 Stage V2-5 闭环的行动项

### P0（上线阻塞）
1. **[P0-1] 路线/返程/汇合底雾淹没 `UCPA`、起点村落与第 1 步（`08`、`11`、`09`）**：收紧 `--above-row` 与 `RouteStrip` 高度，并在激活底条时启用温和的相机垂直上移/微俯取景偏置（≤ +1.5° 安全倾角内），确保家、当前高亮步与汇合村落清晰立于雾幕之上。
2. **[P0-2] 真机触控死锁与负边距溢出**：`.strip { touch-action: pan-y }` 锁死了 `AskStrip` / `NoticeLine` 横滑且 `-mx-6` 放大字号溢出；将 `AskStrip` 改为按当前机位优先的 `flex-wrap` 多行直选，并设 `.strip { overflow-x: hidden; touch-action: pan-x pan-y }`。
3. **[P0-3] 拆分 `RouteStrip` 离开/岔口警告与 `下一步` 转出路牌，消除双 `1 / N` 计数器撞车**：保证 `后段回不来，按指示转出` 与转出路牌 `然后 ...` 永远同屏可见，不隐藏在点击翻页后。

### P1（强力体验、安全与无障碍加固）
1. **[P1-1] 过期（> 5 min）GPS 起点自动失效 + `AskStrip` 状态清理**：非步进途中超过 5 分钟自动失效，防止旧定位污染待机 `回 UCPA` 死线与雪道染色；`candidates` 更新时重置 `none`；`ask === 'choose'` 时不透出残留 `locating`。
2. **[P1-2] 汇合票 Canvas 自适应 `28px` + 微信内诚实可存图交互 + 接入 `followPhone`**：消除 `Col de la Chal` 横向压扁；微信内绝不虚报 `图片已保存`（改用长按 `<img>` 预览或诚实截屏引导）；`Compass.tsx` 接入 `ownSquad` + `followPhone`。
3. **[P1-3] 2.4× 缩放地标防撞顶栏、消除引线 28px 点击死区与缩放命中半径适配**：`LandmarksLayer` 加顶/左右安全边界，热区延伸至 `stemEndY` 覆盖引线与空心圆；`AlpineWorld.pickAll` 缩放 `HUB_PICK_PX`；`StillWorld` 在 `aspect > 2.15` 锁定 `32°` 视场。
4. **[P1-4] 焦点隔离、`OFL-B612.txt` 预缓存与窄屏底注避让**：`Surface` 打开时背景加 `inert`、对话框/控件内禁用相机方向键、`TopBar` 展开保持焦点；`BottomAnchors` 窄屏有 `footnote` 时同样折叠 `OpenStreetMap` 为 `©`；`vite.config.ts` `globPatterns` 补入 `txt` 防止 SW 劫持字体许可证。

### P2
- 桌面 `.surface` 放宽至 `460px`；`sos.css` 拉开无 JS 下说明与法语列表段距（`20px`）并预加载 `b612-700-latin.woff2`。
