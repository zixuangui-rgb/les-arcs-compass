<div align="center">

<img src="public/icon-192.png" width="88" alt="ArcCompass 图标" />

# ArcCompass · Les Arcs

**看懂山，分头滑，一起回**

[**打开在线版 →**](https://zixuangui-rgb.github.io/les-arcs-compass/)

[![Test and deploy](https://github.com/zixuangui-rgb/les-arcs-compass/actions/workflows/deploy.yml/badge.svg)](https://github.com/zixuangui-rgb/les-arcs-compass/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/code-MIT-1E5641.svg)](LICENSE)
[![Data: ODbL](https://img.shields.io/badge/map%20data-ODbL-1560BD.svg)](https://www.openstreetmap.org/copyright)

</div>

> **In English.** ArcCompass is an offline-first trail map for mixed-ability groups staying at UCPA Les Arcs 1600, France. Set the hardest colour you are willing to ski, and it plans routes within that limit, finds a place where two squads can meet and both still get home, and tells you the latest time to head back. It runs entirely in the browser: no account, no backend, no map tiles. The interface is in Chinese, with French cards to show to people on the mountain. **Unofficial. It does not know what is open today: always follow the signs and the pisteurs.**

![桌面版：左边是山形示意，右边是手机界面](docs/screenshots/10-desktop-1280.png)

## 不在雪场也能试

路线和回程都跟时间有关。用下面的链接可以把时钟拨到白天：

| 链接 | 试什么 |
|---|---|
| [`?now=10:30`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=10:30) 上午 | 点「汇合」，给两组人各选一个难度，看看能在哪里碰头 |
| [`?now=15:15`](https://zixuangui-rgb.github.io/les-arcs-compass/?now=15:15) 傍晚前 | 点底部「回 UCPA 1600」，把位置选成 Arc 1950，看看还来不来得及 |

演示时间会标上「演示」。切到别的应用再回来，它会自动恢复成真实时间，免得昨天的演示变成今天的建议。

## 长什么样

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/01-home-390.png" alt="首页地图，只突出蓝道以内的雪道" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/03-route-peek-stepper-390.png" alt="路线逐段查看，底部一行显示当前步骤" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/07-return-1515-390.png" alt="从 Arc 1950 回 UCPA，显示最晚动身时间" /></td>
  </tr>
  <tr>
    <td valign="top"><b>地图</b><br />瑞士地形图风格的等高线和晕渲，只突出你能滑的雪道</td>
    <td valign="top"><b>一段一段看</b><br />面板收成一行，吊椅、雪道、步行逐段往下翻</td>
    <td valign="top"><b>一键回 UCPA 1600</b><br />最晚几点动身，哪条路别顺着滑下去</td>
  </tr>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/04-meetup-390.png" alt="两组人的路线和汇合点" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/05-meetup-ticket-demo-390.png" alt="汇合票卡，写明地点、时间和备用地点" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/06-help-top-390.png" alt="求助页，顶部是雪道救援和 112 直拨" /></td>
  </tr>
  <tr>
    <td valign="top"><b>混合小队汇合</b><br />两组各走各的难度，只推荐都到得了、也都回得来的地方</td>
    <td valign="top"><b>一屏汇合卡</b><br />截屏发群，没网也能看；没等到人去哪，也写在上面</td>
    <td valign="top"><b>求助</b><br />雪道救援和 112 直拨，还有可以全屏举给旁人看的法语卡</td>
  </tr>
</table>

## 为什么做这个

一群朋友第一次来 Les Arcs，住在 UCPA 1600。有人想去滑黑道，有人刚学会刹车，有人踩单板，看见拖牵就紧张。

然后大家打开雪道图：约 200 km 的雪道挤在一张纸上。每个人都在找同样的几个答案：哪些我能滑？中午在哪见？要是滑到了山那边，几点之前必须往回走？

最后一个问题最要紧。1600 和 1800 在山的这一面，1950 和 2000 在山脊另一面。翻过去很容易，回来要靠缆车，而缆车会关。

所以 ArcCompass 不排名，也不记速度。它想做的只有一件事：让厉害的人放心去滑，让害怕的人放心停下，晚饭前大家都回到 1600。

## 它怎么替你留余地

- **难度上限是硬的。** 选了蓝道，路线里就不会有红道、未压雪道或等级不明的雪道。没有合规的路，它会直说，不会悄悄放宽。
- **你的路线默认避开拖牵。** 单板、双板都一样，要坐得自己打开。汇合时每组单独设置，预设的黑道组可以坐。选单板时，平路还会多算时间。
- **不赶末班缆车。** 截止时间按慢速计算，并留出排队和 20 分钟余量。关闭时间没有核实的缆车，最晚按 16:00 算。
- **不往天黑里带人。** 全季按最早的日落（约 16:50）计算，要求 16:20 前离开雪面。来不及就改成免费班车，或者直接让你去看求助页。
- **看到关了，就标一下。** 点一次，整条雪道或整部缆车都会避开，路线重新计算。标记只存在你的手机里，第二天自动清空。
- **不把猜测当事实。** 定位附近有好几条雪道时，它会让你自己选。

## 数字

| | |
|---|---|
| 路网 | 772 个节点，1 468 条有向边，9 个枢纽 |
| 雪道 | 来自 OpenStreetMap，共约 198 km |
| 高程 | 源瓦片约 27 m；路网计算用的是抽稀后约 63 m 的网格 |
| 测试 | 184 个 Vitest 用例，包括四个难度上限下所有枢纽和缆车站的两两组合，以及从午间到夜里 11 个时刻的回程 |
| 离线 | 预缓存 14 个文件；首次联网打开、缓存完成后即可离线使用 |
| 外部请求 | 没有地图瓦片、外部字体、统计或后端 |

63 m 的网格看不见窄陡坎、路堤和挡墙。路网里还有 335 条按距离自动推导的短连接，意思是「几何上很近」，**不是「有人走过」**。每一条都列在[图数据审计报告](docs/graph-audit-report.md)里。

## 数据怎么变成路线

```mermaid
flowchart LR
  OSM["OpenStreetMap<br/>Overpass 快照"] --> G
  DEM["Terrarium DEM<br/>zoom 12，9 张瓦片"] --> T["build:topo<br/>Python 标准库"]
  T --> GRID["dem-grid.json"] --> G["build:graph<br/>TypeScript"]
  T --> MAP["等高线底图 PNG"]
  CUR["curated-overrides.json<br/>关闭时间、换乘、险情"] --> G
  G --> GRAPH["路由图 JSON"] --> R["离线路由引擎<br/>纯函数"]
  G --> SHOW["展示包 JSON"]
  G --> AUDIT["审计报告"]
  R --> APP["React PWA"]
  SHOW --> APP
  MAP --> APP
```

生成好的路由图、展示包和底图都在仓库里，**开发、测试和构建不需要原始数据**。

原始缓存 `data/raw-cache/` 没有提交。`build:topo` 需要其中的 9 张瓦片，`build:graph` 需要 OSM 快照和高程网格。目前还没有自动抓取脚本，所以刚克隆的仓库不能直接重建路网，做法见 [CONTRIBUTING.md](CONTRIBUTING.md#重建路网)。

## 本地开发

需要 Node 22 和 pnpm 10。

```bash
pnpm install
pnpm dev        # 本地开发
pnpm test       # 全部测试
pnpm build      # 类型检查 + 生产构建
```

| 其他命令 | 做什么 | 额外需要 |
|---|---|---|
| `pnpm preview` | 预览生产构建 | 先运行 `pnpm build` |
| `pnpm typecheck` | 只做类型检查 | |
| `pnpm test:watch` | 改动时自动重跑测试 | |
| `pnpm build:graph` | 重建路由图、展示包和审计报告 | `data/raw-cache/` |
| `pnpm build:topo` | 重建高程网格和等高线底图 | Python 3，`data/raw-cache/terrarium/` |
| `pnpm build:icons` | 重新生成主屏图标 | Python 3，Playwright 和 Chromium |

技术栈：React 19、TypeScript、Vite 6、Tailwind CSS 4、vite-plugin-pwa。

## 上山前请读

**这是非官方作品，与 UCPA、Les Arcs 和雪场运营方没有隶属关系。它是计划时的参考，不是导航仪，也不是安全设备。**

- 它不知道今天的天气、雪崩风险，也不知道哪条雪道、哪部缆车开着。**一切以现场指示牌、工作人员和 pisteurs 为准。**
- 路网只对照过 OSM 几何和高程数据，**没有人到现场逐条核对**。
- 只有 6 部缆车的关闭时间参考了 lesarcs.com 的冬季常规时间，其余是保守估计。班车时间也要看站牌。
- 它不做雪道外（hors-piste）导航，也不判断雪崩风险。**如果你选了黑道，又打开「含未压雪 Natur'」**，路线可能经过 OSM 标为 freeride 或 backcountry 的雪道，去之前先问 pisteurs。
- **它不会替你报警。** 雪道救援 [+33 4 79 07 85 66](tel:+33479078566)，欧洲紧急电话 [112](tel:112)。

## 数据与许可

- **代码**：[MIT](LICENSE)。
- **雪道、缆车和由此生成的路网**：© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，按 [ODbL](https://opendatacommons.org/licenses/odbl/) 提供，不在 MIT 范围内。
- **高程**：AWS Open Data 上的 Terrain Tiles（Terrarium 格式），各来源见 [Tilezen Joerd 署名说明](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。
- **缆车冬季关闭时间**：参考 [lesarcs.com](https://www.lesarcs.com/)，人工转录。

## 这些决定从哪来

| 文档 | 内容 |
|---|---|
| [用户研究](docs/01-user-research.md) | 四种滑雪者、五个关键时刻。属于案头研究，没有做过真实访谈，文中写明了 |
| [竞品分析](docs/02-competitive-analysis.md) | 现有工具做了什么，缺了什么 |
| [产品需求与信息架构](docs/03-prd-and-ia.md) | 范围、流程，以及哪些事不做 |
| [设计系统](docs/04-design-system.md) | 颜色、字号、对比度和文案规则 |
| [图数据审计报告](docs/graph-audit-report.md) | 每条推导连接、剔除项和坐标更正 |
| [评审记录](docs/reviews/) | 全部六个阶段的双模型评审和综合裁决 |

## 一起改进

最缺的是滑过 Les Arcs 的人。一个核实过的关闭时间，或者一句「这里其实走不通」，都很有用。请看 [CONTRIBUTING.md](CONTRIBUTING.md)。
