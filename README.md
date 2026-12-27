<div align="center">

<img src="public/icon-192.png" width="88" alt="ArcCompass 图标" />

# ArcCompass · Les Arcs

**看懂山，分头滑，一起回**

[**打开在线版 →**](https://zixuangui-rgb.github.io/les-arcs-compass/)

[![Test and deploy](https://github.com/zixuangui-rgb/les-arcs-compass/actions/workflows/deploy.yml/badge.svg)](https://github.com/zixuangui-rgb/les-arcs-compass/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/code-MIT-1E5641.svg)](LICENSE)
[![Data: ODbL](https://img.shields.io/badge/map%20data-ODbL-1560BD.svg)](https://www.openstreetmap.org/copyright)

</div>

> **In English.** ArcCompass is an offline-first 3D alpine compass for mixed-ability friend groups staying at UCPA Les Arcs 1600, France. Built on real 27 m & 107 m Savoie elevation tiles rendered in Three.js along the natural 143° SE mountain spine (Pierre Novat × Eduard Imhof palette, B612 cockpit numerals, zero cards or glass boxes at rest), it highlights only runs within your ceiling, plans split-ability meetups where both squads still have a planned way back within conservative closing estimates, and ships a standalone zero-JavaScript offline `sos.html` page with French pisteur cards. **Unofficial. It does not know what is open today: always follow on-mountain signs and pisteurs.**

![桌面版：真实 3D 地形、143° 锁定视角、松林雪道走廊与 UCPA 1600 木屋](docs/screenshots/14-desktop-1440.png)

## 不在雪场也能试

路线与回程判断都跟随法国当地时间。用下面的演示链接可以把时钟拨到白天或傍晚：

| 链接 | 试什么 |
|---|---|
| [`?now=10:30`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=10:30) 上午 | 点山上的 `Arc 2000` 或切到 `1800` 点 `在这里碰头`，看黑道组与蓝道组在三维雪坡上分头汇合 |
| [`?now=15:15`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=15:15) 傍晚前 | 点左下 `回 UCPA`，选 `Arc 1800` 或 `Arc 2000`，看最晚动身时间与步进路线 |
| [`?now=20:00`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=20:00) 入夜 | 看全山雪道静音退为雪痕，直接给出雪道救援与 `112` 急救电话 |
| [`sos.html`](https://zixuangui-rgb.github.io/les-arcs-compass/sos.html) 独立救援页 | 断网、禁用 JS 或主页面崩溃时仍可独立打开拨号与出示法语卡 |

演示时间下的汇合票会明确标出「演示」且不生成分享链接；切出应用再切回会自动恢复真实时间。

## 真实 3D 画面

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/01-idle-front-390.png" alt="首屏前山 3D 视图：Aiguille Rouge、山脊后 Arc 2000、UCPA 1600 木屋" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/06-black-runs-390.png" alt="切换至黑道全山：红道长虚线与黑道炭黑短虚线" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/17-route-step2-390.png" alt="步进导航第 2 步：视角自动上抬，UCPA 与吊椅全程在雾线之上" /></td>
  </tr>
  <tr>
    <td valign="top"><b>第 0 秒看懂山</b><br />锁定 143° 东南主轴：脚下是 UCPA 1600 赭色木屋，跨过前山山脊是 Arc 2000（空心圆引线），主峰 Aiguille Rouge 3 226 m 刺入天空。待机零方框、零毛玻璃，画面落定后 0 fps。</td>
    <td valign="top"><b>不靠颜色也能读</b><br />蓝道实线、红道 16/4 长划、黑道 7/3 短划、缆车笔直加站点方点，统一带纸白留边。在深蓝雪影、背光松林与色盲模拟下均清晰可辨。</td>
    <td valign="top"><b>步进路牌与现场关闭</b><br />展开路线时山体平滑上抬至雾线之上，牌名全宽展示；看到缆车或雪道临时关闭，点一下「这里关了」立即整道避开并重算。</td>
  </tr>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/09-meetup-dual-390.png" alt="黑道组与蓝道组分头出发，松墨实心与赭红空心带在 Arc 1800 汇合" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/10-meetup-ticket-390.png" alt="瑞士印刷风格满屏汇合票" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/15-sos-nojs-390.png" alt="禁用 JavaScript 仍完整可用的独立 SOS 救援页" /></td>
  </tr>
  <tr>
    <td valign="top"><b>分头滑，准时见</b><br />黑道组（松墨实心带）与蓝道组（赭红双边空心带）各滑各的难度，在三维山体上直观汇合，只推荐两边都能安全回 1600 的地点。</td>
    <td valign="top"><b>一屏瑞士印刷汇合票</b><br />时间、地点、等待时限、没等到去哪与核对码一屏排清；微信内直接输出可长按转发的高清图，无网可看。</td>
    <td valign="top"><b>零 JS 独立 `sos.html`</b><br />物理隔离于 Three.js 与主包，号码在构建期写入静态 HTML，哪怕断网、禁用脚本或 3D 崩溃也能一键拨号并全屏展开四张法语卡。</td>
  </tr>
</table>

## 为什么重做这版 3D

一群水平悬殊的朋友第一次去 Les Arcs 的 UCPA 1600：有人能滑黑道，有人刚学会换刃，还有人踩单板见了拖牵就犯怵。

传统的平面雪道图把将近 200 km 雪道压成一团，而且正北朝上把山翻了个底朝天——站在 Arc 1600 仰望，**UCPA 1600 → 前山山脊 → Arc 1950 / 2000 后山雪碗 → Aiguille Rouge (3 226 m)** 恰好几乎落在一条 **143° 东南直线**上。

ArcCompass 把镜头顺着这条 143° 轴线锁定四个平移机位（`前山 · 后山 · 1800 · Peisey`）：**左右永不颠倒、上方永远是上山**；借鉴 Pierre Novat 的松林白道走廊与 Eduard Imhof 的日光暖雪 / 蓝影空气透视，把多余的卡片、按钮与标签栏全部拿掉，让手机屏幕上 95% 的面积还给真实雪山。

## 它怎么替你守住安全底线

- **难度上限与拓扑防呆（零硬编码）**：选了蓝道，路线与画面只点亮合规雪道；通过重力惯性闭包与同名簇占比规则自动封堵滑下去回不来的陷阱雪道（如 `Bois de Saule` 与避拖牵时的 `Tommelet`），且上站无已核实蓝道归途的高山缆车（如 `Aiguille Rouge`、`Grand Col`）自动退为淡痕。
- **默认避开拖牵**：对所有人默认开启，可在顶栏展开后按需切换；黑道上限默认不含未压雪 Natur'。
- **不赶末班，不进天黑**：按保守滑速 + 排队 + 20 分钟余量倒推最晚动身时间；未核实关闭时间的缆车保守按 16:00 计，16:20 后全山待机自动静音、拒绝滑行路线并直出雪道救援与 `112` 电话。
- **班车不乱画线，备选绝不冒充主路**：免费班车（Navette）绝不跨山脊画假直线，止于车站并以文字说明步行爬升；引擎不承诺路线时，画面严格绘制 0 条活跃路线。
- **断网、崩溃、无 WebGL 皆可用**：离线预缓存全部 3D 地形贴图、4 张 16:10 裸山体 WebP 静帧（WebGL 丢失时自动无缝降级）、`B612` 字体与独立 `sos.html`。

## 工程指标

| | |
|---|---|
| 真实三维地形 | 核心 20.4 × 20.4 km（z=12 约 27 m 源瓦片，18 座测绘峰顶 C² 恢复 + 768² 离线法线 + 16 向 Sky AO + OSM 实景松林白道走廊）+ 外环 81.4 × 81.5 km 萨瓦群峰（z=10），全套地形贴图合计 **637 KB** |
| 实时渲染性能 | 自定义单遍线性 Imhof GLSL 着色器 + 双子遍圆头胶囊雪道，静置 **7 Draw Calls**、异地分道汇合 **293,593 三角形（≤ 30 万）**，镜头落定 200 ms 后归 **0 fps** |
| 首屏与分包 | `three` 100% 懒加载隔离（`AlpineStage` 149 KB gzip）；主入口 `main` 约 48 KB gzip；独立 `sos` 脚本约 1.5 KB gzip（开启 JS 时共享 React 运行时，禁 JS 时 0 KB 脚本）；4 张 16:10 裸山体 WebP 静帧共 193 KB |
| 路网与测试 | 772 节点、1 468 条有向边、约 198 km 雪道；**337 个 Vitest 自动化测试**（含四档全站对扫描、11 时刻回程、拓扑防呆、3D 视口投影与零 AI 味设计令牌守门员）+ **19 张无头 Chromium WebGL / 色盲 / 离线 SOS 端到端实证** |
| 外部请求 | **0** — 无地图瓦片请求、无外链字体、无统计埋点、无后端 |

## 数据与渲染管线

```mermaid
flowchart LR
  OSM["OpenStreetMap<br/>雪道 / 缆车 / 松林 / 居住区"] --> G["build:graph<br/>TypeScript"]
  OSM --> B["bake-terrain-v2.py<br/>Python 标准库离线烘焙"]
  DEM12["Terrarium DEM<br/>z=12 核心 27m + z=10 外环 81km"] --> B
  CUR["curated-overrides.json<br/>核实关闭时间 / 换乘 / 班车"] --> G
  G --> GRAPH["les-arcs-graph.json<br/>纯函数离线路由与安全分类"]
  B --> MAPS["public/terrain-v2/*<br/>637 KB 高度 / 法线 / 阴影 / 松林"]
  GRAPH --> UI["React 19 零方框空间界面"]
  MAPS --> WEBGL["Three.js 懒加载 3D 引擎<br/>Imhof GLSL + 圆头胶囊线网"]
  UI --> WEBGL
  G --> SOS["构建期静态注入<br/>零 JS 独立 sos.html"]
```

烘焙好的 `public/terrain-v2/*`、静帧 `public/stills-v2/*` 与路由图 `src/data/*.json` 均已提交入库，**本地开发、测试和构建无需原始缓存**。

## 本地开发

需要 Node 22 与 pnpm 10。

```bash
pnpm install
pnpm dev        # 本地开发
pnpm test       # 全部 337 项测试
pnpm build      # 类型检查 + 生产构建 + PWA 离线预缓存
```

| 其他命令 / 脚本 | 做什么 | 额外需要 |
|---|---|---|
| `pnpm preview --port 4199` | 预览生产构建 | 先运行 `pnpm build` |
| `pnpm typecheck` | TypeScript 严格类型检查 | |
| `python3 scripts/bake-terrain-v2.py` | 重烘双环 3D 地形贴图与 `terrain-meta.json` | `data/raw-cache/` |
| `python3 scripts/capture-stills-v2.py` | 用真实 WebGL 截取 4 张 16:10 裸山体 WebP 静帧 | Python 3 + Playwright Chromium |
| `python3 scripts/capture-v2-portfolio.py` | 跑全量 19 图 WebGL + 色盲 + 离线 SOS 端到端实证 | 先运行 `pnpm build` |

技术栈：Three.js 0.188（自定义 GLSL3 着色器）、React 19、TypeScript、Vite 6、Tailwind CSS 4、vite-plugin-pwa、Vitest。

## 上山前请读

**这是非官方开源作品，与 UCPA、Les Arcs 及雪场运营方无任何隶属关系。它仅作行程规划参考，不是专业导航仪，也不是安全救生设备。**

- 它不知道今天的天气、雪崩等级，也不知道当天哪条雪道或缆车开放。**一切以现场指示牌、工作人员和 pisteurs 为准。**
- 路网由 OpenStreetMap 几何与公开高程数据构建，**尚未在现场逐段实地勘测**。
- 仅部分核心缆车的冬季常规关闭时间核自 lesarcs.com，其余均为保守估值；免费班车时刻请以站牌为准。
- 不做道外（hors-piste）导航，不评估雪崩风险；若在黑道上限下主动开启「不压雪道」，出行前务必向 pisteurs 核实雪况。
- **它完全离线运行，不会自动替你报警。** Les Arcs 雪道救援 [+33 4 79 07 85 66](tel:+33479078566)，欧洲紧急电话 [112](tel:112)。

## 数据、字体与许可

- **代码**：[MIT](LICENSE)。
- **雪道、缆车、松林与路网数据**：© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，按 [ODbL](https://opendatacommons.org/licenses/odbl/) 许可。
- **高程数据**：AWS Open Data Terrain Tiles（Terrarium 格式），来源见 [Tilezen Joerd 署名说明](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。
- **数字与法文字体**：[B612](https://github.com/polarsys/b612)（原空客驾驶舱仪表字体），按 [SIL Open Font License 1.1](public/fonts/OFL-B612.txt) 随包分发。

## 设计理论、研究与全阶段双模型评审档案

| 文档 | 内容 |
|---|---|
| [设计理论与竞品研究](docs/v2/01-design-theory-and-benchmarks.md) | Imhof、Novat、Tufte、Rams、FATMAP / PeakVisor 深度研究与 12 条视觉铁律 |
| [空间认知与用户调研](docs/v2/02-spatial-cognition-and-user-research.md) | 143° 山体共线主轴发现、四个雪场真实时刻与极简减法 |
| [美术指导与极简界面规格](docs/v2/03-art-direction-and-ui-minimalism.md) | Novat × Imhof 日光颜料表、B612 字阶、零方框第 0 秒与路牌语法 |
| [三维地形、着色器与相机规格](docs/v2/04-3d-terrain-and-shader-spec.md) | 双环 81 km 网格、离线烘焙、线性 GLSL、143° 机位轨道与 8 条安全不变量 |
| [微交互与实山边界规格](docs/v2/06-micro-interaction-and-edge-cases.md) | 七态状态机、手套触控安全区与 10 大实山边界场景 |
| [全阶段双模型评审记录](docs/v2/reviews/) | Gate V2-1 至 Gate V2-6 每阶段独立双审与综合裁决 |

## 一起改进

最宝贵的贡献来自雪场现场：亲眼核实的缆车末班时间、容易滑错的岔口、或实机体验反馈。详情见 [CONTRIBUTING.md](CONTRIBUTING.md)。
