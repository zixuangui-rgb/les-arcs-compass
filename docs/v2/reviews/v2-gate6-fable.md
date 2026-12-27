# V2 · Gate V2-6 最终发布签核 — Reviewer A（Fable 5.2）

**审查对象**：线上 `https://zixuangui-rgb.github.io/les-arcs-compass/`（据任务书：Actions run `52060348041` `success`，commit `c58ecfd`）
**日期**：2026-12-27　**用途**：08:00 晨间交接

## 裁决：`PASS WITH CONDITIONS`

产品本身无 P0 / P1 阻塞，线上版可以交给用户使用。条件只涉及证据归档与两处文案，均不需要重新部署（见第 4 节）。

## 0. 我实际核了什么，没核什么

- **核了**：`README.md`、`CONTRIBUTING.md`、`LICENSE`、`live-report.json`、`scripts/verify-live-pages.py` 全文；4 张线上截图逐张目视；README 引用的全部图片与文档路径是否存在；报告字节数与 README 指标的交叉核算。
- **没核**：本次审查环境没有 shell 与网络，**我没有亲自访问线上地址，也没有复跑 `pnpm test`**。线上结论全部建立在 `live-report.json` 与截图之上；「337 测试」沿用 Gate V2-5 双审的复跑记录（`commit 8f72fbd`，337/337），`c58ecfd` 只改文档。
- **无法确认**：`live-report.json` 不含 commit SHA、run ID 与采集时间戳，所以「线上内容即 `c58ecfd`」这一条我只能采信任务书，无法从证据本身证明。

## 1. 线上验活

| 项目 | 结论 | 依据与保留 |
|---|---|---|
| 17 个资产 HTTP 200 | 通过 | 报告 17 项全 200 且非空。地形 6 件合计 637,393 字节、静帧 4 件合计 193,286 字节，与 README 的 637 KB / 193 KB 吻合 |
| 线上 WebGL 3D | 通过 | 390 与 1440 两张截图均为真实 3D 山体：143° 机位、Aiguille Rouge 3 226 m、Arc 2000 空心圆引线、UCPA 1600 赭色木屋、蓝道走廊、缆车直线加站点方点、雾线、`© OpenStreetMap`；待机无卡片无毛玻璃 |
| 在线 / 离线一致 | 通过 | 断网冷重载后的截图与在线截图目视逐处一致，标题正常，`canvas` 选择器在离线下命中 |
| Service Worker 激活 | 通过 | `swActive: true` |
| 离线 `sos.html?from=singlemessage` | 通过 | 离线截图完整：+33 4 79 07 85 66、112、「离线运行，不会自动报警」、四张法语卡；`tel:` 两个链接齐全 |
| 巴黎真实时钟 `06:05` | 通过（仅截图） | 截图显示「现在 06:05（法国时间）」，而主页面用的是 `?now=10:30`，说明 SOS 页没有沿用演示时间。报告未记录采集时刻，无法对表 |
| 零 JS SOS + 法语卡 | 通过（仅 JSON） | `telHrefs` 齐全、`injuredCardVisible: true`。**本轮没有零 JS 的线上截图**，目视证据只有 Gate V2-5 的本地 15 / 16 号图 |
| 控制台零错误 | 通过 | `consoleErrors: []`，覆盖 390 与 1440 两个上下文的 console error 与 pageerror |

**验活脚本的三处薄弱点**（不推翻结论，但要如实记下）：

1. 脚本第 81 行注释写着校验 canvas 非空白，实际没有任何像素采样代码，只等到了 `canvas` 元素。WebGL 是否出画靠的是我目视截图，而不是自动断言。
2. 无头 Chromium 未强制硬件 GPU，很可能走软件光栅。它证明着色器与管线在线上正确，不等于真机 GPU 性能证明。
3. 没有真机验证：iOS Safari、微信内置浏览器都未在线上实测，`?from=singlemessage` 只是在 Chromium 里带了这个参数。

## 2. README 与 CONTRIBUTING

**安全声明：诚实，通过。**「上山前请读」明确写了非官方、不是导航仪或救生设备、不知道当天开放情况、路网未实地逐段勘测、只有部分关闭时间核实、不做道外、不会自动报警。英文导语同样带粗体免责。CONTRIBUTING 的「不知道就写不知道」「宁可说没有路」与之一致。

**数字与链接：准确。**

- 337 在 README 两处、CONTRIBUTING 一处，与 Gate V2-5 一致。
- README 引用的 7 张截图在 `docs/screenshots/` 全部存在；「19 张实证」对应 `docs/v2/screenshots/` 01–19，齐全。
- 5 份设计文档、`public/fonts/OFL-B612.txt`、`public/icon-192.png`、CONTRIBUTING 提到的 6 个测试文件与 `docs/graph-audit-report.md` 均存在。

**署名：合规。** 代码 MIT（`LICENSE` 附数据声明）、OSM © 与 ODbL 链接、Terrarium 高程附 Tilezen Joerd 署名页、B612 按 OFL 1.1 随包分发且线上 `fonts/OFL-B612.txt` 返回 200，应用内可见 `© OpenStreetMap`。

**夸大检查：没有实质夸大，两处措辞偏满。**

- 英文导语「every squad still gets home before last lifts」是绝对承诺，而多数关闭时间是 16:00 保守估值。建议改成「plans meetups so every squad can still get home before last lifts」。
- 「19 张 GPU WebGL 实证」里的 GPU 未经证实为硬件 GPU，建议去掉「GPU」或注明无头 Chromium。
- 7 Draw Calls、293,593 三角形、0 fps 等指标本轮未复测，沿用前序 Gate 记录。

## 3. 小问题（不阻塞）

- `LICENSE` 的数据声明只列了两个 JSON，没有提 `public/terrain-v2/core-maps-512.png`（含 OSM 松林）与 B612 的 OFL。README 已覆盖，建议 `LICENSE` 补一句。
- 应用内只署 OSM，高程来源只在 README 出现。

## 4. 放行条件

1. **提交证据**：`docs/v2/live-verify/` 与 `scripts/verify-live-pages.py` 目前是未跟踪文件，Gate V2-6 的评审文件在 `c58ecfd` 里也不存在，而 README 已经写了「Gate V2-1 至 Gate V2-6」。需要把这些连同 Reviewer B 与综合裁决一起提交，否则 README 这一行是空头引用。
2. **补全报告字段**：在 `live-report.json` 里写入 commit SHA、run ID、采集时间与 SOS 页读到的时钟文本，并把 canvas 像素非空断言真正实现；顺手存一张零 JS 线上截图。
3. **交接时告诉用户**：线上验证只在无头 Chromium 上做过，上山前请用自己的手机（含微信内打开）走一遍离线冷启动与 SOS 页。
4. 可选：按第 2 节改两处措辞。

条件 1 与 3 建议在 08:00 交接前完成；条件 2 与 4 可以随下一次提交。
