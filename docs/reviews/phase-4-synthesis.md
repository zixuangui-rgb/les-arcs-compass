# Dual Review Gate 4 · 司令官综合裁决与 Phase 5 精修总指令

**裁决**：✅ **综合 Fable 5.2、Antigravity Carbon High 与 16 张 Playwright 真机视口截图实测，立刻执行三路 Phase 5 Polish Sprint（5A 底座/PWA/聚类 → 5B 地图/壳体触控精修 + 5C 路线/汇合/求助/App 接线闭环），随后进行 Round 2 全套真机截图复验与 Dual Review Gate 5！**

## 合并清零矩阵
- **Wave 5A（底座与公共安全工具）**：抽出整条雪道关闭聚类模块 `src/engine/closures.ts`；生成对齐新色板的 `apple-touch-icon.png` / `icon-192.png` / `icon-512.png` / `icon-maskable-512.png` 并升级 `index.html` + `vite.config.ts`（`autoUpdate` + `lang: zh-CN` + 去重预缓存）；升级 `useResortState.ts`（求助页永久保留最后坐标+取得时刻、12s 超时、收下任何成功定位、关闭带时间戳）；升级 `router.ts`（导出 `AMBIGUITY_M`、`decodeMeetupPlan` 容忍尾部微信粘连字符与 `&` 参数并规范大写短码）。
- **Wave 5B（地图与移动壳体视觉/性能/触控精修）**：半屏抽屉打开时自动收起 `FeatureDrawerCard`、隐藏底部图层栏与比例尺防压路线起点、增大 `fitToRoute` 上边距防「到家」徽标碰顶栏；微调 `Aiguille Rouge 峰顶` 标签防碰 `Col de la Chal`、统一显示 `3 226 m`、过滤场外 `Mont Pourri` 防碰缩放钮；每条关闭雪道全图只画 1 枚带名徽标并改独立关闭线型；`onLostPointerCapture` + 三指防护 + 捏合推迟 `onBand` + 删 `routeSvgRef` `will-change-transform` + 限流 `.arc-flow` 护电池；`MobileShell` 紧凑药丸去「回 UCPA」改「`15:10 前走` / `现在走 · 15:10`」彻底解决 320px 标题截断，补抽屉顶栏拖拽手势与 `text-clock` 大数字字号。
- **Wave 5C（路线/汇合/求助/App 接线闭环与测试）**：演示态禁止复制汇合分享链接；`IncomingCard` 加「记下了」清 hash + 微信换浏览器提示 + 导航前先问当前位置；汇合卡接入 `navigator.share({ files })` 进 iPhone 相册/微信 + 复制完整约见话术；路线 `peek` 态做一行式吊椅逐段条、`sheetFooter` 放「一段一段看」、未设位置点底栏直开选点器、关闭加可撤销回执、`LocationPicker` 复用 `useGps` 并聚焦升全屏；求助页顶部常驻直拨按钮 + 离线不自动报警声明 + 伤员持久坐标年龄 + 复制位置 + 法语卡常亮与雪道法语颜色；`App.tsx` 进求助永久清演示时间、复用 `returnPlan`、闭屏改时间重算路线、补齐接线集成单测 `tests/app-wiring.test.ts`。
