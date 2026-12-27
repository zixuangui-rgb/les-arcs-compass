# 参与贡献

*English issues and pull requests are welcome.*

最有用的贡献来自山上：你亲眼看到的关闭时间、走不通的连接、容易滑错的岔口。**不会写代码也没关系，[开一个 issue](https://github.com/zixuangui-rgb/les-arcs-compass/issues) 就好。**

## 在山上记什么

先滑雪，停在雪道边安全的地方再记。

- 日期和时间
- 缆车或雪道的名字，照牌子上的法语写
- 你看到了什么，最好附一张站牌照片（请避开人脸）
- 是**常规时间**，还是当天因为风、雪况或故障临时改的

临时关闭不用提交。在应用里点「我看到它关了」就行，第二天会自动清空。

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

## 重建路网

`pnpm build:graph` 需要 `data/raw-cache/`，而这个目录不在仓库里。如果你没有，**只提交 `curated-overrides.json` 和测试的改动，并在 PR 里写明「路网待重建」**，由维护者用同一份快照重建。重建之前，相关测试可能会失败，这是正常的。

请不要自己重新抓取 OSM 再提交：新快照会改变节点，人工换乘引用的节点可能失效。更新快照请单独开 issue。

只想重建底图和高程网格的话，把下面 9 张瓦片存成 `data/raw-cache/terrarium/12_{x}_{y}.png`，再运行 `pnpm build:topo`：

```text
https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/{x}/{y}.png
x = 2124, 2125, 2126    y = 1463, 1464, 1465
```

## 改代码

需要 Node 22 和 pnpm 10。提交前运行：

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` 会跑全部 184 个用例，其中两类值得先了解：

- **全量扫描**（`tests/sweep-*.test.ts`）：在每个难度上限下检查所有枢纽和缆车站的两两组合，并在 11 个时刻检查蓝道和红道上限的回程。失败信息会写出具体的起点和终点。
- **设计 token 守卫**（`tests/design-tokens.test.ts`）：拦下 Tailwind 默认颜色、默认字号、`backdrop-blur` 和 `lucide-react`。能用的 token 见[设计系统速查卡](docs/04-design-system.md)。

几条不能破的规则：

- **宁可说没有路，也不放宽难度。** 不要为了让测试通过而削弱断言。
- **不知道就写不知道。** 未核实的数据不能显示成已核实。
- **不加外部请求。** 没有瓦片、网络字体或统计脚本，离线时也要能用。
- 界面文案说人话：先说动作，再说原因。

## 提交 PR

一个 PR 只做一件事，说明里写清楚：

- 改了什么，为什么改
- 山上的信息：**哪天、在哪看到的**，还是来自哪个网页
- 界面改动：附一张 390 px 宽的截图
- 没有验证过的部分

代码按 [MIT](LICENSE) 提交，由 OSM 生成的数据仍按 ODbL 提供。
