<div align="center">

<img src="public/icon-192.png" width="88" alt="ArcCompass 图标" />

# ArcCompass · Les Arcs

**一张可以随便拖、随便转的 3D 雪场图，没有网络也能用**

[**打开在线版 →**](https://zixuangui-rgb.github.io/les-arcs-compass/)

[![Test and deploy](https://github.com/zixuangui-rgb/les-arcs-compass/actions/workflows/deploy.yml/badge.svg)](https://github.com/zixuangui-rgb/les-arcs-compass/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/code-MIT-1E5641.svg)](LICENSE)
[![Data: ODbL](https://img.shields.io/badge/map%20data-ODbL-1560BD.svg)](https://www.openstreetmap.org/copyright)

</div>

> **In English.** ArcCompass is an offline-first 3D ski map of Les Arcs, France, made for guests of UCPA 1600. Pan, zoom, turn and tilt it freely (MapLibre GL, real terrain, no tile server). One feature sits in a sidebar that stays closed until you open it: say where you want to go and how hard you can ski, and it draws a way there only if a planned way back exists as well. A separate `sos.html` with the rescue numbers works without a network and without JavaScript. **Unofficial. It does not know what is open today: always follow on-mountain signs and pisteurs.**

![桌面版：UCPA 1600 在下，Arc 1950、Arc 2000 在中间，Aiguille Rouge 在上](docs/v3/screenshots/03-desktop-1440.png)

## 不在雪场也能试

时间跟随法国当地。下面的链接把时钟拨到指定时刻，切出应用再回来就恢复真实时间。

| 链接 | 试什么 |
|---|---|
| [`?now=10:30`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=10:30) 上午 | 点「想去哪」，选水平，再选 `Arc 2000` |
| [`?now=15:15`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=15:15) 傍晚前 | 选 `Arc 2000`，点「交换」，看怎么回 UCPA |
| [`?now=20:00`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=20:00) 入夜 | 选任何地方：不给路线，只给雪道救援和 `112` |
| [`sos.html`](https://zixuangui-rgb.github.io/les-arcs-compass/sos.html) 救援页 | 断网、禁用 JavaScript 或主页面崩溃时仍能打开和拨号 |

## 画面

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/v3/screenshots/01-mobile-default-390.png" alt="手机首屏：整屏都是地图，侧边栏关着" /></td>
    <td width="33%" align="center"><img src="docs/v3/screenshots/13-route-arc2000-on-map.png" alt="从 UCPA 1600 到 Arc 2000 的路线，每步一个编号" /></td>
    <td width="33%" align="center"><img src="docs/v3/screenshots/09b-tap-trap-popover.png" alt="点开 Bois de Saule：按当前水平，滑下去回不来" /></td>
  </tr>
  <tr>
    <td valign="top"><b>打开就是地图</b><br />单指拖，双指缩放、旋转、俯仰。右上角的罗盘在默认视角和正北朝上的平面图之间切换。</td>
    <td valign="top"><b>只有一个功能</b><br />从哪去哪。侧边栏默认收起，只在你点开、选点之后出现，不会自己弹出来。</td>
    <td valign="top"><b>点什么看什么</b><br />雪道、缆车、站点和山峰都能点。滑下去回不来的雪道会直说，也不给「去这里」。</td>
  </tr>
</table>

- 雪道按等级着色，箭头朝下坡；缆车箭头朝上行方向。
- 红绿不只靠颜色分：红道是长虚线加双箭头，绿道和蓝道是实线加单箭头，黑道是实心箭头，未压雪道是短虚线。
- 看到雪道或缆车关了，点「这里关了」，整条避开并重算。连点两下不会误开，重开要点「恢复」。巴黎时间次日零点自动清空。

## 一条路线要过七步

所有入口（搜索、快捷地点、点地图、卡片按钮）都走同一个函数 `gateDestination`。有一步答不上来，就不给路线。

1. **回家**：目的地是 UCPA 1600 时，任何时刻都交给回程规划，路线尽量绕开回不来的雪道，绕不开就写明。
2. **时刻**：16:20 起不再给上山和滑行的路线。
3. **水平**：按所选难度、避开拖牵、今日关闭，给每段雪道分类。
4. **雪道**：目的地雪道有一段关闭、超出水平或回不来，就拒绝。
5. **缆车**：拖牵和关闭的缆车拒绝；到顶后没有核实过的回程时，只导航到下站并写明。
6. **去程**：不穿过回不来的雪道，绕不开就拒绝。
7. **回程**：从雪道顶到底必须走得通，到达后还赶得上回 UCPA，且不依赖没核实过下行时刻的缆车。

选水平之前不规划路线，也没有默认水平。未核实末班的缆车按 16:00 保守计算，画面上只写「末班未核实」。

已经在路上时，时钟走动不会抹掉路线，也不会动镜头：现在才动身会太晚的话，路线留着并加一行提示。到 16:20 一律收起。

## 离线

第一次打开后，全部文件存进手机：地图图层、字形、地形瓦片、路网和救援页，约 8 MB。之后没有网络也能冷启动。页面不向其他网站发任何请求，没有统计，位置不离开手机。

`sos.html` 是单独的页面，不加载地图。号码在构建时写成普通链接，不需要 JavaScript。主页面左下角的 SOS 也在 React 之外。

## 数据与构建

```mermaid
flowchart LR
  OSM["OpenStreetMap<br/>雪道 / 缆车 / 森林 / 房屋"] --> G["build:graph"]
  CUR["curated-overrides.json<br/>核实过的时刻 / 换乘 / 班车"] --> G
  G --> GRAPH["les-arcs-graph.json<br/>路网"]
  OSM --> M["build-map-v3.py"]
  GRAPH --> M
  DEM["Terrarium 高程"] --> M
  M --> LAYERS["public/map-v3<br/>9 个图层"]
  M --> DIR["les-arcs-destinations.json<br/>181 个目的地"]
  GRAPH --> GATE["gateDestination"]
  DIR --> GATE
  LAYERS --> MAP["MapLibre GL 3D 地图"]
  TILES["public/dem-v3<br/>22 块地形瓦片"] --> MAP
  GATE --> MAP
```

| | |
|---|---|
| 地图 | MapLibre GL 6.23.1，需要 WebGL2；9 个 GeoJSON 图层 1.3 MB，22 块地形瓦片 3.1 MB，4 个字形文件 |
| 地形 | 核心区 z12（约 27 m 一格），外围 z10–z11；没有文件的瓦片在手机上从最近的父瓦片双三次插值 |
| 路网 | 772 个节点、1 468 条有向边、约 197 km 雪道 |
| 目的地 | 126 条雪道、45 部缆车、10 个地点 |
| 外部请求 | 0 |

生成好的文件都在仓库里，**开发、测试和构建不需要原始缓存**。

## 本地开发

需要 Node 22 和 pnpm 10。

```bash
pnpm install
pnpm dev
pnpm typecheck
pnpm test
pnpm build
```

| 命令 | 做什么 | 额外需要 |
|---|---|---|
| `pnpm preview --port 4199` | 预览生产构建 | 先 `pnpm build` |
| `pnpm verify:map` | 在真实 Chromium 里检查手势、弹窗、路线、离线、三种屏幕和色盲视图，更新 `docs/v3/screenshots` | 先 `pnpm build`；Python 3、Playwright Chromium |
| `pnpm verify:live` | 检查线上：每个文件与本仓库一致，页面能用。`--url` 可指向别的地址 | Python 3、Playwright Chromium |
| `pnpm build:graph` | 重建路网 | `data/raw-cache/` |
| `pnpm build:map` | 重建地图图层和目的地目录 | `data/raw-cache/` |

技术栈：MapLibre GL、React 19、TypeScript、Vite 6、Tailwind CSS 4、vite-plugin-pwa、Vitest。

## 上山前请读

**这是非官方开源作品，与 UCPA、Les Arcs 及雪场运营方无任何隶属关系。它只供规划参考，不是专业导航仪，也不是救生设备。**

- 它不知道今天的天气、雪崩等级，也不知道哪条雪道或缆车开放。**一切以现场指示牌、工作人员和 pisteurs 为准。**
- 路网由 OpenStreetMap 几何与公开高程数据构建，**没有在现场逐段勘测**。
- 只有部分缆车的常规关闭时间核自 lesarcs.com，其余是保守估计；班车时刻以站牌为准。
- 不做道外（hors-piste）导航，不评估雪崩风险。开启「包含 Natur' 未压雪道」前，先向 pisteurs 核实雪况。
- **它不会自动报警。** Les Arcs 雪道救援 [+33 4 79 07 85 66](tel:+33479078566)，欧洲紧急电话 [112](tel:112)。

## 数据、字体与许可

- **代码**：[MIT](LICENSE)。
- **雪道、缆车、森林与房屋**：© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，按 [ODbL](https://opendatacommons.org/licenses/odbl/) 许可。
- **高程**：AWS Open Data Terrain Tiles（Terrarium 格式），见 [Tilezen Joerd 署名说明](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。
- **界面字体**：[B612](https://github.com/polarsys/b612)，按 [SIL Open Font License 1.1](public/fonts/OFL-B612.txt) 随包分发。
- **地图字形**：Noto Sans，按 SIL Open Font License 1.1。

## 设计与评审

| 文档 | 内容 |
|---|---|
| [v3 架构](docs/v3/01-v3-maplibre-architecture.md) | 相机、图层、数据和安全闸门 |
| [v3 评审](docs/v3/reviews/) | 每一阶段的两份独立评审与裁决 |
| [v3 实测截图](docs/v3/screenshots/) | 由 `pnpm verify:map` 生成，结果在 `report.json` |
| [用户调研](docs/01-user-research.md) | 谁在用，在山上的什么时刻用 |

## 一起改进

最有用的是雪场现场的信息：亲眼看到的末班时间、容易滑错的岔口、手机上的实际体验。见 [CONTRIBUTING.md](CONTRIBUTING.md)。
