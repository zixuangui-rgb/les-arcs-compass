# V3 · 01 · MapLibre 真 3D 滑雪地图架构

**阶段**：V3-1（数据与架构）。本文是 V3-2 起所有实现的依据。
**数据**：`python3 scripts/build-map-v3.py` 生成 `public/map-v3/*.geojson` 与 `src/data/les-arcs-destinations.json`。
**一句话**：打开就是一张可以随便拖、随便转的 3D 雪场图；唯一的功能「想去哪」收在默认关闭的侧边栏里。

## 0. v2 为什么被推翻，v3 怎么回应

| 用户的否定 | v3 的回应 |
|---|---|
| 不能自由拖动，缩放是假的（裁切 2.4×） | MapLibre 原生相机：单指平移带惯性、连续缩放、360° 旋转、0–72° 俯仰。没有机位，没有导轨 |
| 看不懂：没有道名、缆车名、海拔、方向 | 全部 OSM 雪道与缆车矢量化，带名称、等级色、下坡箭头、上行箭头、站点海拔、等高线、房屋 |
| 功能太多，界面挡地图 | 只留一个功能，默认收起；关着的时候屏幕 100% 是地图 |

## 1. 自由 3D 相机与手势

### 1.1 初始化参数

| 参数 | 值 | 说明 |
|---|---|---|
| `center` / `zoom` | `[6.8195, 45.572]` / 按屏幕高度算，限在 `11.9–13.0` | `src/map/homeView.ts`：375×667、390×844、1440×900 都框得下 UCPA 1600 到 Aiguille Rouge |
| `pitch` / `bearing` | `55` / `143` | 从 1600 沿山脊往上看 |
| `minZoom` / `maxZoom` | `11.2` / `17.5` | |
| `maxPitch` | `72` | 库的默认值是 60，必须显式设置 |
| `bearingSnap` | `0` | 默认 7 会在接近正北时自动吸过去，像被抢了方向盘 |
| `maxBounds` | `[[6.45, 45.36], [7.20, 45.80]]` | 要足够宽，否则会被动抬高最小缩放。实测 1440 px 宽可到 11.2，2560 px 宽停在 11.23 |
| `dragPan` / `touchZoomRotate` / `touchPitch` | 全开，惯性用默认值 | 不要自己写手势 |
| `cooperativeGestures` | `false` | 否则单指拖动会变成滚动页面 |

容器设 `touch-action: none`，页面设 `overscroll-behavior: none`，避免 iOS 橡皮筋和下拉刷新抢手势。

### 1.2 控件

右侧一列，44 px 触控区，避开安全区：

1. **罗盘**：指针随 `rotate` 事件实时转；点一下 `easeTo({ bearing: 143, pitch: 55 })`。库自带的罗盘只会归正北，所以要自己写。
2. **3D / 2D**：`easeTo({ pitch: 0 })` ↔ `easeTo({ pitch: 55 })`。地形始终开着，只改俯仰，切换时不跳。
3. **雪图 / 卫星**：同一份样式里切换图层的 `visibility`，不调 `setStyle`，相机和高亮都不丢。
4. **定位**：点一下才请求权限；位置点画在地图上，`accuracy > 100 m` 时画误差圈并写明「位置不准」。
5. **＋ / −**：只在 `(hover: hover) and (pointer: fine)` 的设备上出现。

`prefers-reduced-motion` 下，`flyTo` / `easeTo` 改为 `jumpTo`。

### 1.3 版本：本阶段按任务书锁定 v5，建议改用 v6（待定）

任务书指定 v5，最后一版是 `5.24.2`；npm 当前版本是 `6.23.1`。官方 changelog 中，与地形手势直接相关的修复列在 6.x，5.24 的条目里没有看到对应回移：

- 6.3.0（#8067）：在地形上拖动、捏合时，手指下的地点不再滑走；
- 6.7.0（#7989）、6.11.1（#8471）、6.14.0（#8692）：手势结束时相机跳动、回弹；
- 6.9.0（#8368）：松手后不再一次重绘全部地形瓦片。

用户第一条否定就是手感，所以**建议 V3-2 直接用 v6**。代价：仅 ESM，必须有 WebGL2，worker 是单独的文件（gzip 约 270 + 144 KB；v5 是 276 KB）。同一份样式在两个版本里都画出了全部图层；v6 的手感要在真机上确认。两版都要动态 `import()`，不进首包。

## 2. 雪图制图

### 2.1 数据层

| 文件 | 内容 | 要素 | KB | gzip |
|---|---|---:|---:|---:|
| `pistes` | 每条图边一条线，几何与 OSM 顶点一致 | 1002 | 409 | 74 |
| `piste-names` | 同名同级首尾相接的最长线，只用来放道名 | 155 | 113 | 27 |
| `piste-areas` | OSM `area=yes` 的雪道面，垫在线下的淡色 | 82 | 88 | 21 |
| `lifts` | 缆车，含缆索铁路 | 77 | 33 | 7 |
| `stations` | 有名字的缆车上下站 | 136 | 30 | 4 |
| `places` | 家、枢纽、Vallandry、18 座山峰、19 家山上餐厅 | 47 | 10 | 2 |
| `contours` | 50 m 细线、200 m 粗线 | 54 | 144 | 38 |
| `forests` | 森林，林间空地已挖洞 | 233 | 125 | 29 |
| `buildings` | 滑雪村房屋，带高度，UCPA 有 `isUcpa` | 1455 | 365 | 53 |

`piste-areas` 不在任务书里：OSM 有 82 块雪道面，硬塞进 `pistes` 会破坏「每条线都朝下坡」，丢掉又可惜。

### 2.2 字段约定

```ts
type Grade = 'green' | 'blue' | 'red' | 'black' | 'natur' | 'unknown';

interface PisteProps {
  id: string;            // 图边 id；不在图里的是 osm-<way id>
  osmId: number; name: string | null; ref: string | null; grade: Grade;
  lengthM: number; eleStart: number; eleEnd: number; dropM: number; // eleStart >= eleEnd 恒成立
  edgeIds: string[];     // 空数组 = 只画出来，不参与路线
  flow: boolean;         // false = 不画箭头，见下
}
interface LiftProps {
  id: string; osmId: number; name: string | null; aerialway: string; tier: 1 | 2 | 3;
  eleMin: number; eleMax: number; lengthM: number;
  edgeIds: string[];     // 上行边；可下行的缆车还有 ~down
  routable: boolean; flow: boolean;
}
```

- `pistes` 与 `lifts` 的源都设 `promoteId: 'id'`，高亮、关闭、变淡全部走 `setFeatureState`，不重传数据。
- **箭头**：图层过滤必须带 `['get', 'flow']`。有 91 小段（共 3.5 km）几乎是平的，27 m DEM 与实际滑行方向相反；线仍按 DEM 朝下存放，但不画箭头。宁可少一个箭头，也不画反。
- **难度**：图边一律沿用路由图的等级。`piste:grooming=backcountry` 是 `natur`，不管 OSM 写的是 advanced 还是 expert。若按难度映射成黑道，地图会承诺一条路由拒绝走的压雪道。
- **海拔**：新图层取自 z12 DEM（约 27 m 一格），路由图取自约 63 m 的网格，同一地点可能差几米。界面上的海拔一律用 GeoJSON 和 destinations 里的值。

### 2.3 底图样式

**雪图**（从下往上）

1. 背景 `#F6F9FC`；`sky` 用浅蓝到近白，远处加雾
2. 森林 `#A9C7AE`，不透明度 0.75，不描边（数据在范围边界处被切直）
3. 山影：`hillshade-method: 'igor'`，暗部钴蓝 `#3D62A8`，亮部暖白 `#FFF6E3`，光从西北来，`anchor: 'map'`（转图时影子不跟着转）
4. 等高线：200 m 用 1 px，50 m 用 0.5 px（z ≥ 13）；粗线标海拔
5. 雪道面（不透明度 0.14）→ 雪道白边 → 雪道色芯
6. 缆车白边 → 深灰线 `#2B3642`
7. 箭头 → 房屋挤出 → 文字

地形源是 AWS Terrarium，`encoding: 'terrarium'`、`tileSize: 256`、z10–14，`exaggeration: 1.18`。地形和山影各用一个 `raster-dem` 源。

**卫星**：法国 IGN 正射影像贴在同一地形上，隐藏森林、山影、等高线，矢量层加粗白边。
注意：**IGN 影像是夏天拍的**，看到的是绿山和岩石，不是雪。按钮旁要写「夏季影像」，免得误会成当前雪况。

| 等级 | 颜色 | 备注 |
|---|---|---|
| green / blue / red / black | `#1E9E57` / `#1B66C9` / `#D92B2B` / `#17191C` | 法国雪场标准色 |
| natur | `#8A5A00` | 再加虚线，色觉障碍者也能分清 |
| unknown | `#7A7F87` | 点开写「难度未知」 |
| UCPA 1600 | `#C8553D` | 其他房屋 `#E9DCCB` |

### 2.4 随缩放逐级出现

| 缩放 | 新出现的内容 |
|---|---|
| `< 12.5` | 村子、3000 m 以上山峰、大缆车 / 厢式缆车 / 缆索铁路（`tier 1`）、全部雪道颜色 |
| `12.5–14` | 缆车名、吊椅（`tier 2`）、长雪道的名字、下坡与上行箭头、其余山峰、50 m 等高线 |
| `≥ 14` | 所有道名、站点海拔、拖牵（`tier 3`）、3D 房屋、餐厅；`≥ 16` 魔毯与绳拖的站点 |

- 道名用 `symbol-placement: line`，`symbol-sort-key: -lengthM`，撞在一起时长的先留。
- 过滤器里的 `zoom` 只按整数级求值，`12.5` 会拖到 13 才生效。**每一档单独建图层，用图层自己的 `minzoom`**，不要写 `['>=', ['zoom'], ['get', 'minZoom']]`。
- `places` 里 `label: false` 的是 Aiguille Rouge 枢纽，与同名山峰重合，只画山峰的字。

### 2.5 点一下看详情

- 命中范围为手指周围 ±12 px，优先级：地点 > 站点 > 缆车 > 雪道 > 房屋。
- 小卡片贴在点击处，一次只开一张，点空白处关闭：
  - 雪道：名称、等级、长度、落差、起止海拔。整条道的数字取 `runSummaryForEdge`，不是只取点中的一小段。
  - 缆车：类型、上下站海拔、末班时间。没核实的写「没有核实」。
  - 山峰、餐厅：名称和海拔。
- 两个按钮：`去这里`、`设为起点`。没有 `nodeId` 的地方（17 座山峰、餐厅、不在图里的线）**不出现**这两个按钮，也不会悄悄换成最近的点。

## 3. 离线

| 资源 | 策略 |
|---|---|
| 应用、`sos.html`、路由图、destinations、`map-v3/*.geojson` | 预缓存 |
| Terrarium DEM | 运行时 `CacheFirst`，`maxEntries: 200`，只收状态 200 |
| 字形 pbf | 运行时 `CacheFirst` |
| IGN 影像 | 运行时 `CacheFirst`，`maxEntries: 600`，30 天 |

- `vite.config.ts` 的 `globPatterns` 现在**没有 `geojson`，必须加上**，否则离线时整张矢量图都没有。
- **断网实测**（5.24.2 与 6.23.1，拦掉字形和 DEM）：雪道、缆车、道名、地名照常画出；文字改用系统字体，地形变平。也就是说，断网时丢的是立体感，不是地图。
- `CacheFirst` 只存看过的瓦片。为了第一天上山就有地形，首次联网空闲时主动取雪场范围 z10–13 的 DEM（约 35 张、4 MB）；`navigator.connection.saveData` 时跳过。
- OpenFreeMap 有 `Noto Sans Regular / Bold / Italic`，**没有 `Medium`**（404）。中文由 MapLibre 用本机字体渲染，不下载字形。山峰的三角用图标，不用字符 `▲`，省一个字形区段。
- 断网时在角落写一行「离线：地形可能不完整」。卫星图没有缓存就自动回到雪图，并说明原因。

## 4. 唯一的功能：「想去哪」侧边栏

### 4.1 开关

- **默认关闭**，每次打开应用都是关闭的，不记住上次状态。
- 左上角一个按钮「想去哪」。手机从左滑出，宽 `min(88vw, 380px)`；桌面 380 px。
- 打开后地图不缩小，用 `easeTo({ padding: { left } })` 把视野中心让出来。露出的地图照常可以拖。
- 关闭方式：✕、`Esc`、向左滑。有路线时关闭侧边栏，路线仍留在地图上，左上角按钮变成「第 2 / 5 步」。

### 4.2 内容（从上往下）

1. **我的水平**：`绿道` / `蓝道以内` / `红道以内` / `黑道全山`，加 `避开拖牵`（默认开）。
2. **从哪 → 去哪**：两个搜索框。起点可一键 `用我的位置`；终点可一键 `回 UCPA 1600`；两个都可 `在地图上点`（侧边栏暂时收起，点完自动回来）。
3. **路线**：每步写清跟哪块牌子、坐哪部缆车、多长、落差多少。点一步，地图 `flyTo` 并高亮；每步有 `这里关了`，整条道一起关（`closureIdsForEdge`），立即重算。
4. **页脚**：一行小字链接到 `sos.html`，零 JS 可用。

### 4.3 目的地目录 `les-arcs-destinations.json`

```ts
interface Destination {
  id: string;                     // hub:… / village:… / lift:… / piste:…
  kind: 'home' | 'hub' | 'village' | 'lift' | 'piste';
  name: string;                   // 法语原名，与现场牌子一致
  subtitle: string;               // 中文：类型 · 海拔 · 长度 · 哪一侧
  nodeId: string;                 // 默认终点：村口 / 缆车下站 / 雪道起点
  lon: number; lat: number; ele: number;
  points: { role: 'hub' | 'bottom' | 'top' | 'start' | 'end'; nodeId: string; lon: number; lat: number; ele: number }[];
  edgeIds: string[];
  search: string;                 // 已去重音、转小写
  hubId?: string; liftType?: LiftType; grade?: Grade;
}
```

- 共 208 个：9 个枢纽（含家）、Vallandry、48 部有名字的缆车、150 条有名字的雪道。
- 雪道按「同名 + 同级 + 相距 300 m 内」归为一条，与 `closures.ts` 的「整条道关闭」完全同一套规则：150 条的边集合与上下端点逐一核对，全部一致。
- 重名靠副标题区分，例如 1600 上方和 1800 上方各有一条 Belvédère。
- 搜索时把输入同样去重音、转小写后做子串匹配：`ecureuils` 能找到 `Écureuils`。
- `viewOnly` 是 17 座没有路线的山峰，搜到后只能「在地图上看」。单独成组，防止误当终点。

### 4.4 安全规则（不通过就不能上线）

`router.ts`、`classify.ts`、`closures.ts` 不改。界面必须守住：

1. **选终点要过两道关，只问路由器不够。** `findRoute` 只负责走到终点，不管从那里出不出得来。实测从 UCPA 出发、蓝道以内、避开拖牵时，有 21 条雪道含陷阱段，其中 15 条的起点路由器会照样给路线，包括 `Bois de Saule` 和 `Tommelet`。所以：
   - 终点是雪道：任一 `edgeIds` 在 `classifyPistes` 中为 `trap`，就不给路线，写明「滑下去回不来」；
   - 终点是缆车：`classifyLifts` 不是 `safe` 时，可以带到下站，但必须写明「到顶以后没有核实过的回程」。蓝道水平去 Aiguille Rouge 就是这种情况。
2. 等级上限绝不放宽。失败时显示路由器给的原因，**不建议「提高一级试试」**。
3. `natur` 和 `unknown` 永远不当作黑道。
4. 末班时间、天黑、Navette 的说法沿用现有文案，没核实的写「没有核实」。
5. `isUnverifiedDownloadRoute` 为真的路线不画。
6. GPS 只在用户点了以后用；定位不准或在雪场外就直说，不猜起点。
7. 有 5 个目的地在图中没有任何可用路线，要如实显示「地图数据里没有连到这里的路」：缆车 `Éterlou`、`Lac des Combes`，雪道 `Droset`、`Route des Espagnols`、`Woodstock` 的其中一段。

## 5. 代码结构与 v2 清除

```text
src/map/       createMap.ts  style.ts（两套图层）  controls.tsx  popover.tsx  highlight.ts（只写 feature-state）
src/sidebar/   Drawer.tsx  LevelPicker.tsx  PlaceSearch.tsx  Itinerary.tsx  destinations.ts（类型、搜索、4.4 的关卡）
src/engine/    不动
src/copy/  src/state/  src/sos/   保留；其中只服务汇合功能的部分删除
```

地图只收两样东西：要高亮的 `edgeIds`，要飞去的位置。路线逻辑不进 `src/map/`。

| 删除 | 连带处理 |
|---|---|
| `src/world/`、`src/v2/` | `App.tsx` 重写；`main.tsx` 用到的 `TopErrorBoundary` 先移到 `src/` 下再删目录 |
| `three`、`@types/three` | 从 `package.json` 移除，换成 `maplibre-gl` |
| `public/terrain-v2/`、`public/stills-v2/` | `index.html:14` 有一条 `stills-v2` 预加载，要一起删 |
| 汇合与汇合票 | `useResortState.ts` 从 `meetupCard.ts` 引用 `parisToday`，先把它移到 `mountainClock.ts` |
| `v2-world`、`v2-ui-safety`、`app-wiring`、`design-tokens` 测试 | **先迁移再删**：等级不泄漏、陷阱、关闭、文案等断言要搬到 v3 测试；只测 three 的才直接删 |
| v2 脚本（`bake-terrain-v2` 等） | 删除；`verify-live-pages.py` 改为检查 v3 |

`les-arcs-display.json` 保留：GPS 匹配（`findNearestLocation`）和 `sos.html` 的救援电话都从它读取。

## 6. 数据构建的保证

`build-map-v3.py` 只用标准库、不联网、约 2 秒，结果逐字节可复现。以下任一条不成立就报错退出，不写文件：

- 雪道 100% 朝下、缆车 100% 朝上（用输出的坐标重新采样 DEM 验证）；
- 1056 / 1056 条雪道与缆车图边都有对应的线，长度误差不超过 1 m（容许上限 3 m 或 2%）；
- 地图与路由图的等级完全一致；
- 9 个枢纽、18 座山峰、1 栋 UCPA；每条有名字的图边都能搜到；
- 无 NaN、无空几何、无退化多边形；等高线、森林、房屋不超过各自的体积上限。

**没有画进来的**（构建时逐条列出）：范围外的 Sainte-Foy、La Rosière、La Plagne 雪道 41 条，OSM 标为废弃的 6 条，货运索道和溜索 9 条，不足 12 m² 的房屋碎片。

## 7. 仍要人确认

1. **v5 还是 v6**（1.3）。
2. **UCPA 的海拔**：DEM 给出 1738 m，比 Arc 1600 中心高约 107 m，而步行只有 420 m。图数据审计早已标出这个疑点，要到门口读一次 GPS。
3. 数据来自 OSM 快照（2026-12-26）与 DEM，没有与当季官方雪道图核对。
4. 手感、发热、低端机帧率只能在真机上判断。

## 8. 下一步

- **V3-2**：地图、两套样式、控件、点击详情、离线缓存。验收：真机上拖、捏、转、俯仰都跟手；飞行模式下冷启动仍能看到全部雪道和道名。
- **V3-3**：侧边栏、搜索、路线、关闭；4.4 每条都有自动测试；清除 v2。
- **V3-4**：真机打磨与上线。
