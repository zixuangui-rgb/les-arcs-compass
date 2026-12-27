# Gate 6 终审：开源发布与生产部署（Reviewer A · Claude Fable 5.2）

日期：2026-12-27 · 对象：`zixuangui-rgb/les-arcs-compass` @ `914b5d2`

## 1. 发布裁决

**PASS WITH MINOR NOTES（放行，附 5 条小备注）**

没有阻断项。5 条备注都不影响线上版本的安全和可用，可以在发布后处理。

**验证范围说明**：本次我只读了仓库文件（README、LICENSE、CONTRIBUTING、deploy.yml、package.json，以及用于交叉核对的源码和审计报告）。线上遥测（HTTP 200、Service Worker、离线重载、CI 184/184）是任务方提供的数据，我没有独立复测，也没有在本地跑测试。

## 2. 开源质量审计

| 项目 | 结论 | 依据 |
|---|---|---|
| README 诚实度、无 AI 吹嘘 | 通过 | 全文没有「AI 驱动」「智能」之类的词。主动写明短处：335 条推导连接「不是有人走过」、63 m 网格看不见陡坎、用户研究是案头研究、只有 6 部缆车时间核实过、新克隆的仓库不能重建路网 |
| 数字可核对 | 通过 | 772 节点 / 1468 边 / 9 枢纽 / 335 条推导连接，与 `docs/graph-audit-report.md` 第 11、52 行一致。「预缓存 14 个文件」未核对 |
| 截图链接 | 通过 | README 引用的 7 张截图和 `public/icon-192.png` 都在仓库里，路径大小写一致 |
| MIT + ODbL 许可 | 通过，有备注 | README 和 CONTRIBUTING 都分开写明代码 MIT、OSM 派生数据 ODbL。应用内也有署名（`HelpPanel.tsx:850`、`AlpineMap.tsx:2103`、`MobileShell.tsx:855`）。见备注 2、3 |
| 安全声明醒目度 | 通过 | 英文摘要第一屏就有加粗的「Unofficial… follow the signs and the pisteurs」；「上山前请读」一节单列非官方、不知当日开放情况、未现场核对、不做雪道外、不会替你报警。救援电话与 `router.ts:852` 一致 |
| CI 流程 | 通过，有备注 | `--frozen-lockfile` → typecheck → test → build 在同一个 job 里，任何一步失败都不会部署。权限最小化，并发设置不会打断进行中的部署。见备注 1、5 |

### 小备注（均不阻断）

1. **PR 不跑 CI。** `deploy.yml` 只在 push 到 `main` 和手动触发时运行。CONTRIBUTING 欢迎外部 PR，但 PR 上不会自动跑那 184 个用例。建议加 `pull_request` 触发，并给 deploy job 加 `if: github.event_name != 'pull_request'`。这是 5 条里最值得先做的。
2. **`LICENSE` 只有 MIT 正文。** ODbL 的界线只写在 README 里。只看 LICENSE 文件或 GitHub 侧栏的人，会以为 `src/data/*.json` 也是 MIT。建议加一个 `NOTICE`，或在 LICENSE 顶部加两行说明。
3. **`package.json` 没有 `license` 字段。** 加上 `"license": "MIT"` 即可。`"private": true` 没问题，只是防止误发到 npm。
4. **README 一处过期。** 「评审记录」一行写的是「前四个阶段」，而 `docs/reviews/` 里已有第 5 阶段，加上本文件是第 6 阶段。
5. **Actions 按标签引用（`@v4`、`@v3`），没有固定到 commit SHA。** 对这个规模的项目可以接受，要更严可以固定 SHA 并开 Dependabot。

## 3. 给 08:00 醒来的你

线上版已经部署：<https://zixuangui-rgb.github.io/les-arcs-compass/>。按任务方的遥测，页面、图标、离线重载和 CI 都正常。仓库文档我读过，诚实、没有夸大，许可和安全声明都到位，可以公开。

起床后建议做两件事：

- **用自己的手机实测一次**：打开链接，加到主屏，开飞行模式再打开。遥测是自动化跑的，真机上的 iOS Safari 我没有验证过。
- **有空时处理备注 1**（PR 触发 CI），大约 5 行改动。其余 4 条可以攒到一个 PR 里。

上山时请记得 README 自己说的话：路网没有人现场逐条核对，一切以现场指示牌和 pisteurs 为准。
