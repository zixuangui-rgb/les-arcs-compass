# Phase 5 双评审 · Gate 5 签核 · Reviewer A（Fable）

**日期**：2026-12-27
**对照**：`docs/reviews/phase-4-fable.md` 第 4 节的 C1–C6、H1–H10
**方法**：只做了静态阅读。**没有跑测试，没有构建，没有真机**。提交信息里的「184 tests」我没有复核。`AlpineMap.tsx`、`RoutePanel.tsx`、`MeetupCardModal.tsx`、`LocationPicker.tsx` 只读了和清单相关的段落，其余文件通读。

---

## 1. 结论：PASS WITH MINOR NOTES

可以发 GitHub Pages。6 条 Critical 里 4 条关干净，2 条部分完成；10 条 High 里 8 条关干净，2 条各缺后半句。没有一条还开着，也没有发现新的「会把人带上关闭雪道或超限雪道」的问题。

发布前请先做三件我做不了的事：

1. `npm test` 和 `npm run build` 各跑一次，确认 `dist/index.html` 里有 `registerSW.js`（见 H10）。
2. 由人对照 Les Arcs 官方来源核对一次雪道救援电话 `+33 (0)4 79 07 85 66`。代码和测试只保证各处一致，不保证号码本身是对的。
3. 在一部 iPhone 上走一遍：Safari 打开 → 添加到主屏幕 → 从图标联网打开一次 → 开飞行模式再打开。

四条部分完成的事项（C4、C6、H2、H8）都不拦发布，建议营期前补 C4 和 H2。

---

## 2. 清单核对

### Critical

| # | 状态 | 证据 |
|---|---|---|
| C1 演示卡不出分享链接 | ✅ Closed | `MeetupCardModal.tsx:375-376` `shareMessage` 对演示卡返回 `null`；`:523` 按钮禁用，`:539-543` 写明原因和「切回后要重新生成」。测试 `app-wiring.test.ts:114-117`。「上一张汇合卡」也补了演示角标（`MeetupPanel.tsx:292-294`）。 |
| C2 关闭以整条雪道为单位 | ✅ Closed | 纯函数 `closures.ts:101-103` `closureIdsForEdge`、`:120-146` `runSummaryForEdge`、`:197-224` `groupClosedEdges`。四个入口共用：地图卡片 `FeatureDrawerCard.tsx:150,187,349-357`（长度、落差、导航终点也改成整条，`:157-158,185`）；路线步骤 `RouteBriefView.tsx:34-40`；药丸 `RoutePanel.tsx:993-1026`；地图徽标 `AlpineMap.tsx:1403-1409`。撤销对称由 `useResortState.ts:98-118` `toggleClosedGroup` 保证，半关状态再点一次是补齐而不是放开。同名雪道按 300 m 聚类分开（`closures.ts:17-44`）。 |
| C3 求助页坐标不过期 | ✅ Closed | `useResortState.ts:227-232,279,285`：`lastFix` 永不过期，`position` 仍是 5 分钟。`App.tsx:157-160,537-538` 只把 `lastFix` / `lastMatch` 交给求助页。`HelpPanel.tsx:414-425` 和 `FrenchCardOverlay.tsx:248-258` 都带「14:32 取得 · 6 分钟前」/「relevé à 14:32」。测试 `app-wiring.test.ts:169-174`。 |
| C4 救援电话单一来源 | ⚠️ Partial | 求助页和法语卡已全部从 `display.info` 读（`HelpPanel.tsx:45-49,152-169,187-218`），`app-wiring.test.ts:189-196` 用源码扫描守住这两个文件。**但 `router.ts:852,980-981,1005` 仍把同一个号码、112 和 UCPA 客服电话硬写在回程文案里**，这些句子会出现在回程页和汇合页的「回程」一行。现在数值一致，改 `display.json` 时会漏这四处。「由人核对一次」在仓库里没有任何记录。 |
| C5 PNG 图标 | ✅ Closed | `index.html:11` 指向 `apple-touch-icon.png`；`vite.config.ts:30-34` 是 192 / 512 / maskable 512 三张 PNG；`public/` 下四个文件都在。我看了 180 和 maskable 两张：底色不透明，maskable 的图形在安全区内。`public/apple-touch-icon.svg` 是遗留文件，会被白白预缓存一份，可以删。 |
| C6 接线测试 | ⚠️ Partial | `tests/app-wiring.test.ts` 有 273 行，覆盖了整条关闭与撤销、跨天清除、链接尾部粘连、演示卡、坐标年龄、电话来源、底栏文案。**但测试环境仍是 `node`（`vite.config.ts:55`），用的是 `renderToStaticMarkup`，`App.tsx` 的 `Compass` 从未被挂载过。** 所以「进求助页清演示时间」（`App.tsx:195`）、「记下了」清 hash（`App.tsx:93-96`）、损坏链接的提示这三条接线仍然只靠人读。测的是接线用到的纯函数，不是接线本身。 |

### High

| # | 状态 | 证据 |
|---|---|---|
| H1 进求助页即结束演示 | ✅ Closed | `App.tsx:195` 在 `openTab('help')` 里直接清；`:147` 盖住中间那一帧；`openReturn`（`:213-218`）里的特判已删。 |
| H2 底栏带地名、按目的地算、位置变旧时提问 | ⚠️ Partial | 地名：`RoutePanel.tsx:206-212`，`App.tsx:338-340`。按目的地算：`App.tsx:329-337` + `RoutePanel.tsx:199-203`。**「位置太旧改成提问」没做**：`place` 没有时间戳，`App.tsx:131-133` 只有 `placeConfirmed` 一个布尔值。上午在 Arc 2000 确认、下午人到 Peisey 的场景仍然会得到一句心平气和的「从 Arc 2000 · 15:40 前走」。另外，按目的地算的那句话只在抽屉收起时的整条底栏里出现，抽屉打开后的药丸仍按 UCPA 算，显示「回 UCPA」（`App.tsx:466-467`）。 |
| H3 药丸文字区分 `tight` | ✅ Closed | `MobileShell.tsx:314-321`：「现在走 15:10」/「15:10 前走」；求助页里只写「回 UCPA」。`App.tsx:467` 传入 `returnUrgent`。 |
| H4 标记关闭后的可撤销回执 | ✅ Closed | `RouteBriefView.tsx:43-66` 吸顶回执条；`RoutePanel.tsx:403-416` 只撤销这一次加进去的 id，雪道一旦被别处放开回执就消失，不会「撤销两次变成关闭」。 |
| H5 一条雪道一个带名字的徽标，独立线型 | ✅ Closed | `AlpineMap.tsx:1403-1409` 每组一个「Belvédère 已关」；`:1019-1051` 赭色短划加墨色叉，不再借用「太难」的灰虚线。小遗留：徽标仍是 `z=20`（`:1957`），压在枢纽标记上面。 |
| H6 求助页定位状态 | ✅ Closed | 进行中禁用并显示状态：`HelpPanel.tsx:428-431`。任何一次成功都收下：`useResortState.ts:235-262`（`answeredUpTo` + `newerFix`）。展开「有人受伤」自动请求一次：`HelpPanel.tsx:131-143`。超时 8 秒放宽到 12 秒：`useResortState.ts:270`。失败文案只留事实：`FrenchCardOverlay.tsx:115`。 |
| H7 选点器改用 `useGps` | ✅ Closed | 全仓库只剩一处 `getCurrentPosition`（`useResortState.ts:251`）。`LocationPicker.tsx:222-226,483-518` 只消费传进来的 `gpsPosition` / `gpsMatch`，5 分钟过期规则随之生效。 |
| H8 导航去汇合点先问位置，再和约定时间比较 | ⚠️ Partial | 先问位置：`MeetupPanel.tsx:828` 传 `askOrigin`，`App.tsx:200-209,527-530` 直接开选点器。**和约定时间比较没做**：路线页里没有任何地方知道约定的 12:30，「按慢速 12:50 到，比约定晚 20 分钟」这句话不存在。另外，选点器不选直接关掉的话，路线仍会默默从 UCPA 出发（`App.tsx:248-251`）。 |
| H9 有效链接可关闭，微信内提示 | ✅ Closed | 「记下了 · 关闭」`MeetupPanel.tsx:847-851` → `App.tsx:93-96,518` 用 `replaceState` 清 hash。微信提示 `MeetupPanel.tsx:764,785-789`。接收端「等到 12:45」也改了（`:810`）。 |
| H10 更新策略 | ✅ Closed（需构建复核） | `vite.config.ts:16` 改为 `autoUpdate`，`:37-38` 加了 `skipWaiting` + `clientsClaim`。`src/` 里没有引入 `virtual:pwa-register`，所以注册靠插件自动注入的 `registerSW.js`。按我对 vite-plugin-pwa 的理解，这种组合下新版本会在后台装好，**但已经打开的页面不会自己刷新，要到下一次启动才换成新版**。对一周的营期够用；我没有构建，请按第 1 节第 1 条确认。 |

---

## 3. 上山前要知道的事

**早上 08:00 在宿舍测试时**

- 08:30 之前，路线页按「上午 09:30 出发」算（`RoutePanel.tsx:177-181`），这是有意的，不是时钟坏了。回程页始终按现在算。
- 底栏会写「还在山上？点这里选你在哪」。位置没确认过时就是这句，正常。
- 室内定位多半失败或精度很差。别拿宿舍里的结果判断 GPS 好不好用，出门到开阔处再试。
- 在宿舍演示时随手标的关闭是真的，会留到巴黎时间午夜。测完记得点药丸放开。
- 推了新版本以后，装在主屏幕上的人要**打开两次**才用上新版：第一次在后台下载，第二次才生效。出门前在 Wi-Fi 下开两次。

**在雪场**

- 这个应用不知道今天哪部缆车开着。「已关」全是你自己标的，同伴的手机上没有。以现场屏幕和工作人员为准。
- 下午换了地方，先点底栏重新确认位置，再信那个「几点前走」。它是按你上次确认的地点算的，不会自己变旧（H2 的遗留）。
- 没名字的雪道只能一段一段标关闭（`closures.ts:72,100`）。标完看一眼路线有没有绕回同一条。
- 收到队友的汇合链接，点「导航去汇合点」后一定要选自己的位置。算出的到达时间要自己和约定时间比（H8 的遗留）。
- 山上冷启动定位可能超过 12 秒。求助时不要等坐标：先打电话，报雪道名、颜色和柱子上的数字。坐标旁边的「几分钟前」要一起读出来。
- 法语卡的屏幕常亮在省电模式和旧版 iOS 上不生效。举给别人看时手指搭在屏幕上。
- 汇合卡最可靠的发法仍然是截屏。微信内置浏览器里既存不了图，也留不住离线内容。
- 缆车末班时间是官网的冬季常规时间，一部分没有核实，下行末班全部没有核实。应用留的余量不能代替站牌。
- 低温下电量掉得快。出门前把汇合卡截屏，手机贴身放。

**建议营期前补的两处**（各不到一小时）

1. `router.ts:852,980-981,1005` 的电话改成从参数传入，或者至少加一条测试断言它们和 `display.info` 一致。
2. `place` 记下确认时刻，超过约 90 分钟时底栏改成「还在 Arc 2000 吗？」。
