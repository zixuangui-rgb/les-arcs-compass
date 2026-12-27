# V2 · Gate V2-4 双模型综合裁决与 Stage V2-5 奢品级打磨总令

**日期**：2026-12-27（05:23 CET）
**复审输入**：
- Reviewer A（Fable 5.2）：`docs/v2/reviews/v2-gate4-fable.md` — **`PASS WITH CONDITIONS`**
- Reviewer B（Antigravity Carbon High）：`docs/v2/reviews/v2-gate4-carbon.md` — **`PASS WITH CONDITIONS`**

## 综合裁决：**`PASS WITH CONDITIONS` — 立即执行 Stage V2-5 奢品级打磨冲刺，全部 P0/P1 闭环并经 Gate V2-5 复验后部署 GitHub Pages**

### 必须 100% 闭环的 6 项 P0 与核心 P1 清单
1. **[P0-1] 抬清路线/返程/汇合/地点视野（修复 `08`、`09`、`11`、`07`）**：
   - 在 `Rig` / `AlpineWorld` 中新增平滑相机取景上移能力（底部条/地点面打开时，将山体构图平滑上移约 `bottomCoveredPx * 0.48`，控制在已烘焙安全倾角/视口偏移内，关闭时平滑归零），同时收紧 `--above-row` 至 `+34px` 并压缩 `RouteStrip` 头部为紧凑行；
   - 保证 `08`、`09`、`11`、`07` 中 **`UCPA` 木屋、当前高亮步、汇合村落与所选地点均清晰立于雾幕/纸面之上**，并新增自动化投影断言（每枢纽第 1 步投影在雾线之上）；
   - `12-after-dark` 拒绝态自动将机位滑至用户所在地点（如 `Col de la Chal`）并改写为 `你在 Col de la Chal · 改`！
2. **[P0-2] 夜禁拒绝页同时提供 `112` 与 `+33 4 79 07 85 66`**：
   - `after_dark` 拒绝态（及 `too_late` 在山上）并排提供两条带 `2px` 下划线的可拨 `tel:` 链接（雪道救援 `+33 4 79 07 85 66` + 欧洲急救 `112`），消除夜间雪道巡逻下班隐患。
3. **[P0-3] 彻底重构 `RouteStrip`：全宽大牌名（绝不与第 2 步双按钮相撞）+ 离开警告与 `然后 ...` 同屏 + 消除双 `1 / N`**：
   - 40px 法文牌名独占一整行（超宽自动降 28px/22px，绝不溢出），`上一段` / `下一段` 落于独立底行（并把 `下一步` 改为 `然后`，消除与 `下一段` 一字撞车）；
   - `leaveWarning`（`后段回不来，按指示转出`）与 `然后 ...` 永久同屏显示，绝不折叠转出指示；多处岔口改用清晰文案（`另一处岔口`），消除与左上角步进计数 `1 / N` 撞车；
   - 步进眉题中为“标记关闭”提供清晰克制的可发现文字动作（`已关？`），避免仅靠盲点大标题。
4. **[P0-4] 修复真机触控死锁、过期 GPS 泄漏、微信分享诚实性与 `OFL-B612.txt` 缓存**：
   - `AskStrip` 改为按当前机位优先的 `flex-wrap` 多行直选（零横滑盲区、零右缘裁字），`.strip { overflow-x: hidden; touch-action: pan-x pan-y; }`；
   - 非步进途中 `origin.gpsAtMs` 满 5 分钟自动过期失效；`candidates` 变化自动重置 `none`；`ask === 'choose'` 时不透出残余 `locating`；
   - `Compass.tsx` 接入 `ownSquad` + `followPhone`；`ticketImage.ts` 长地名自动降 `28px` 防横向压扁；微信内无系统分享时绝不虚报 `图片已保存`，改为清晰可长按 `<img>` 预览与诚实引导；`MeetupTicket` 平衡版心并隐藏底栏 `回 UCPA / SOS` 令截屏干净纯粹；
   - `vite.config.ts` `globPatterns` 补入 `txt` 预缓存 `OFL-B612.txt`。
5. **[P0-5] 首屏与细节奢品打磨（Fable + Carbon P1 合流）**：
   - 首屏 `front-core` 启用第 4 个空余地标名额标注 **`UCPA`**（温柔克制锚定在四栋赭色木屋旁，让首次访客一眼认出家在哪！）；
   - 打开 `PlaceSurface` 时隐去地图上同名重复标签，并对背景 `<TopBar>` 与 `<LandmarksLayer>` 设 `inert` + 屏蔽对话框/控件内相机方向键 + 保持 `TopBar` 展开焦点；
   - `LandmarksLayer` 增加缩放态顶部 `.sky-row` 与左右边距防撞、按钮热区下延至 `stemEndY` 消除 28px 引线死区；`AlpineWorld.pickAll` 随 `zoom` 适度扩大 `HUB_PICK_PX`；`StillWorld` 超宽屏锁 `32°` 视场；
   - 加重黑道虚线视觉分量（不再轻于红道）；等距重排 `MeetupStrip` 动作行与桌面机位行；`MeetupStrip` `<select>` 增补 `<CaretDown />` 与窄屏折行；`BottomAnchors` 窄屏有 `footnote` 时折叠 `OpenStreetMap` 为 `©`；`SceneInput.muted` 与 `unverifiedDownload` 改为必填；桌面 `.surface` 放宽至 `460px`；`sos.css` 拉开段距并统一 `返回` 样式 + `sos.html` 预加载 `b612-700-latin.woff2`。
6. **[P0-6] 补齐全部 Gate V2-4 自动化实证**：
   - 去掉 `capture-v2-portfolio.py` 全部静默 `if count() > 0` 分支，补充记录 `09-meetup-dual` 真实 WebGL 三角形数（`≤ 300,000`），增拍：**第 2 步长站名防碰撞实图（`320/375/390` 包围盒零相交断言）**、**长陷阱簇（`Lys` / `Premiers Virages`）同屏离开警告实图**、**`09-meetup-dual` 红/绿色盲双模拟图**，以及 **SOS 4 张法语卡全开合 + 主包断链真点击静态 SOS 跳转** 全量验证。
