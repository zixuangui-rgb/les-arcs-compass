# 参与贡献

*English issues and pull requests are welcome.*

最有用的贡献来自山上：你亲眼看到的关闭时间、走不通的连接、容易滑错的岔口。**不会写代码也没关系，[开一个 issue](https://github.com/zixuangui-rgb/les-arcs-compass/issues) 就好。**

## 在山上记什么

先滑雪，停在雪道边安全的地方再记。

- 日期和时间
- 缆车或雪道的名字，照牌子上的法语写
- 你看到了什么，最好附一张站牌照片（请避开人脸）
- 是**常规时间**，还是当天因为风、雪况或故障临时改的

临时关闭不用提交。在应用里点「这里关了」就行，第二天会自动清空。

## 更新缆车关闭时间

1. 打开 `data/curated-overrides.json`，修改 `liftClosing.verified`：

   ```json
   "verified": {
     "Varet": "16:05"
   }
   ```

   - 名字必须和 OSM 完全一致，包括重音和撇号，写错会让构建失败。
   - 时间写成 `HH:mm`，填**上行末班**。
   - 只填核实过的。没有列出的缆车，规划时最晚按 16:00 算，这是有意保守。
   - 更新 `sourceDate`。来源变了，也更新 `liftClosing.source`。

2. 在 `tests/router.test.ts` 的 `keeps verified closing times…` 用例里做同样的修改。这份清单故意写了两遍，免得有人不小心改掉一个安全时间。

3. 重建并测试：

   ```bash
   pnpm build:graph
   pnpm test
   ```

4. 看一遍 `git diff`，把改动的 `src/data/*.json` 和 `docs/graph-audit-report.md` 一起提交。这几个文件由脚本生成，不要手改。

同一个文件里还有换乘（`transfers`）、险情（`hazards`）和班车（`navette`）。换乘请在 `why` 里写依据，险情写在 `evidence` 里。

## 重建路网与地图

两个脚本都读本地原始缓存 `data/raw-cache/`（不提交进仓库），按顺序运行：

```bash
pnpm build:graph    # 路网：src/data/les-arcs-graph.json、les-arcs-display.json
pnpm build:map      # 9 个图层 public/map-v3/*.geojson 和目的地目录 src/data/les-arcs-destinations.json
```

`build:map` 会在最后逐条检查地图依赖的约定（雪道朝下坡、缆车朝上行、每条边都有对应的线），有一条不成立就停下，什么也不写。`public/dem-v3` 是原样的 Terrarium 瓦片，不需要重建。

没有原始缓存的话，**只提交 `curated-overrides.json` 和测试的改动，并在 PR 里写明「路网待重建」**，由维护者用同一份快照重建。

## 改代码

需要 Node 22 和 pnpm 10。提交前运行：

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm verify:map     # 改了界面或地图时：真实 Chromium，需要 Python 3 和 Playwright
```

先了解几类守门的测试：

- **全量扫描**（`tests/sweep-*.test.ts`）：四个难度下，所有站点两两组合、每个目的地、从每条雪道底部回家，都不许越级、穿过回不来的雪道或依赖没核实的下行。
- **分类与路牌文案**（`tests/classify-and-signpost.test.ts`）：哪些雪道回不来，步骤怎么说，`sos.html` 不带脚本也完整。
- **安全闸门与数据**（`tests/v3-safety-and-data.test.ts`）：`gateDestination` 的每种拒绝、九个图层和目的地目录。
- **侧边栏、地图与闸门的接缝**（`tests/v3-app-wiring.test.ts`、`tests/v3-sidebar.test.ts`、`tests/v3-map.test.ts`）：文字拒绝时地图上没有线，警告一条不少，红绿不只靠颜色。
- **设计令牌**（`tests/design-tokens.test.ts`）：拦下 Tailwind 默认色和字阶、圆角、阴影、模糊、`lucide-react` 和管家腔文案，并保证 MapLibre 不进首包和 `sos.html`。

几条不能破的规则：

- **宁可说没有路，也不放宽难度。** 不要为了让测试通过而削弱断言。
- **不知道就写不知道。** 未核实的数据不能显示成已核实。
- **不加外部请求。** 没有外部瓦片、网络字体或统计脚本，离线与禁用 JS 时 `sos.html` 也必须可用。
- **界面文案遵循路牌语法**：名词、数字、动词；禁用感叹号、emoji 与管家腔。

## 提交 PR

一个 PR 只做一件事，说明里写清楚：

- 改了什么，为什么改
- 山上的信息：**哪天、在哪看到的**，还是来自哪个网页
- 界面改动：运行 `pnpm verify:map`，附 390 px 截图
- 没有验证过的部分

代码按 [MIT](LICENSE) 提交，由 OSM 生成的数据仍按 ODbL 提供。
