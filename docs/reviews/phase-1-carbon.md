# Dual Review Gate 1 · Reviewer B (Antigravity Carbon High)

**结论：PASS WITH CONDITIONS（10 项强制修正全部纳入 Phase 2 实施）**

核心核查发现（对照真实 `data/raw-cache/les-arcs-overpass.json` 快照）：
1. **绿道荒漠死锁**：Arc 1600 周边 3km 内无贯穿雪场的绿道，所有回 UCPA 1600 主道（`Mont-Blanc`, `Bois de Saule`, `Arpette`, `Route de Courbaton`）均标为蓝道；因此路由默认首档必须定为「初学蓝道（蓝道以内 · 默认避拖牵）」，绿道/魔毯单独作为新手练习区 POI 高亮。
2. **UCPA 1600 真实门口缆车更正**：`Clair Blanc` 已拆除（现为高处红道蘑菇道），`Comborcière` 下站位于后山 Pré Saint-Esprit 谷底（距 UCPA 3.16 km）；UCPA 1600 真正门口出发缆车是 **`Mont-Blanc` (~384m)、`Cachette` (~449m)、`Combettes` (~631m)**。
3. **前后山山脊与滑过头风险**：15:00 后从后山翻回 1600 优先经 `Bois de l'Ours → Arpette [蓝]`（靠近 1950 Navette 站），警示不要盲目顺 `Vallée de l'Arc` 滑过 1950 掉进偏远 `Comborcière` 谷底。
4. **OSM `oneway` 反向陷阱**：`Varet` 标为 `oneway=yes` 而敞开吊椅 `Cachette` 标为 `oneway=no`；严禁从 `oneway` 自动推算下行权，必须全部默认 `pedestrianDown='no'` 并仅通过人工审核白名单 `curated-overrides.json` 开启 `Aiguille Rouge`、`Varet`、`Transarc` 等下行边。
5. **OSM 建图三颗炸弹**：① 剔除 93 条 `area=yes` 闭合多边形雪道（防止逆坡幽灵边）；② `piste:grooming=backcountry`（Natur' 道如 `Tuffes`, `Esselet`）与 `expert/freeride/extreme` 默认归入未压雪并排除；③ 客运索道严格白名单（剔除 `goods`/`station`/`Catex`），将 `{drag_lift, t-bar, j-bar, platter, rope_tow}` 全集统一归为单板封禁拖牵。
6. **Navette 星型拓扑与步行末端**：Arc 1600 Gare Routière 是中枢，分 `1600↔1800` 与 `1600↔1950↔2000` 两条独立放射线（1800↔2000 无直达车），且下车后需扛板步行 350–500m（5–8 分钟）回 UCPA。
7. **375×667 镀层瘦身**：顶栏单行双胶囊 ≤52px，默认地图态无常驻收起抽屉，面板打开时 `回 UCPA` 自动停靠，净地图画布 ≥75%。
8. **高程与地图轻量化**：零外部地图库/瓦片，构建期编译 `<250KB` 静态矢量图包 + 预烘焙等高晕渲底图 + 站点阶梯标高条 + `curated-hazards.json` 标注单板长平路。
9. **裁剪高误报 GPS 自动偏航**：GPS 仅画诚实的蓝点 + 精度圈；分步卡由大按钮手动推进。
10. **GitHub Pages 与离线 PWA 封口**：移除 Google Fonts、全走静态导入 / `BASE_URL`、拆离 `any` 与 `maskable` 图标、`registerType: 'prompt'` 防半途强刷。
