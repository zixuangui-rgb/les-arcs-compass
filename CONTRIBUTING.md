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

## 重建路网与 3D 地形贴图

`pnpm build:graph` 与 `python3 scripts/bake-terrain-v2.py` 需要本地原始缓存 `data/raw-cache/`（不提交进仓库）。如果你没有原始缓存，**只提交 `curated-overrides.json` 和测试的改动，并在 PR 里写明「路网待重建」**，由维护者用同一份快照重建。

重建双环 3D 地形贴图需要：
- 核心 z=12 瓦片：`data/raw-cache/terrarium/12_{2124..2126}_{1463..1465}.png`
- 外环 z=10 瓦片：`data/raw-cache/terrarium-z10/10_{530..532}_{365..367}.png`
- OSM 松林与居住区快照：`data/raw-cache/les-arcs-forests.json`

运行 `python3 scripts/bake-terrain-v2.py` 会重新生成 `public/terrain-v2/*` 并严格断言总量 `≤ 650,000` 字节；若相机或着色参数有变，需接着运行 `python3 scripts/capture-stills-v2.py` 更新 `public/stills-v2/*.webp`。

## 改代码

需要 Node 22 和 pnpm 10。提交前运行：

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` 会跑全部 **337 个用例**，其中四类守门员值得先了解：

- **全量安全扫描**（`tests/sweep-*.test.ts`）：在四个难度上限下检查所有枢纽和缆车站的两两组合，并在 11 个时刻检查回程。
- **拓扑防呆与路牌守卫**（`tests/v2-classify-and-signpost.test.ts`）：验证重力闭包、同名簇传染、未核实下行拒绝与零硬编码雪道名。
- **3D 引擎与取景不变量**（`tests/v2-world.test.ts`）：验证 16 位 PNG 解码、18 峰顶恢复、143° 锁定、≤ 30 万三角形预算与抬升后主体立于雾上。
- **零 AI 味设计令牌与隔离守卫**（`tests/design-tokens.test.ts`、`tests/v2-ui-safety.test.ts`）：拦下 Tailwind 默认色/字阶、`backdrop-blur`、`lucide-react`、管家式禁用文案、以及在主包或 `sos.html` 中意外引入 `three`。规则见[美术指导与极简界面规格](docs/v2/03-art-direction-and-ui-minimalism.md)。

几条不能破的规则：

- **宁可说没有路，也不放宽难度。** 不要为了让测试通过而削弱断言。
- **不知道就写不知道。** 未核实的数据不能显示成已核实。
- **不加外部请求。** 没有外部瓦片、网络字体或统计脚本，离线与禁用 JS 时 `sos.html` 也必须可用。
- **界面文案遵循路牌语法**：名词、数字、动词；禁用感叹号、emoji 与管家腔。

## 提交 PR

一个 PR 只做一件事，说明里写清楚：

- 改了什么，为什么改
- 山上的信息：**哪天、在哪看到的**，还是来自哪个网页
- 界面改动：运行 `python3 scripts/capture-v2-portfolio.py` 并附 390 px 截图
- 没有验证过的部分

代码按 [MIT](LICENSE) 提交，由 OSM 生成的数据仍按 ODbL 提供。
