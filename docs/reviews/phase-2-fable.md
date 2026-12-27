# Phase 2 双评审 · Reviewer A（安全 / 高山领域 / 工程）

**评审对象**：`docs/graph-audit-report.md`、`src/engine/types.ts`、`src/engine/router.ts`、`data/curated-overrides.json`、`tests/router.test.ts`、`scripts/build-ski-graph.ts`
**评审人**：Claude Fable 5.2
**日期**：2026-12-27

**证据等级**：六个文件逐行读过；`pnpm vitest run` 61 项全绿；另写了三个只读探针脚本直接调用引擎和图数据（放在仓库外的 `/tmp/gate2probe/`，没有改动仓库任何文件）。下文带时刻和数字的结论都是探针实际输出。我没有联网，也没到过现场：凡涉及「现实里这条道是不是 Natur'」「UCPA 门口到底多高」的判断都标了【待现场核对】。

---

## 1. 结论：PASS WITH CONDITIONS（分两半）

- **图 + `findRoute` 的难度闸门：通过。** `refusal()` 单点把关，等级 / Natur' / 拖牵 / 下行白名单 / 未知等级在全站点对扫描里没有一次泄漏，这部分可以放心往上盖。
- **`computeReturnToUCPA` 和 `computeMeetupPlans`：不准接 UI，直到 C1–C4 修完并有测试。** 这两个函数现在会平静地给出不安全的答案（见 2.3、2.4），而它们正是产品承诺的那一屏。

Phase 3 可以先做地图、路线展示和手动选点；「回家」和「汇合」两个按钮等 Critical 清零。

---

## 2. 安全与图完整性审计

### 2.1 401 条步行边 / 336 条自动吸附

**先说结论：没有发现翻山脊、走 250 m 上坡代替缆车的步行边。但「没有悬崖」这件事，现有数据证明不了。**

实测：

| 检查 | 结果 |
|---|---|
| 构成 | 336 条自动吸附 + 63 条人工换乘/枢纽连接 + 2 条 UCPA↔Gare Routière |
| 跨山体（两端 `side` 不同） | 只有 1 对：Bois de l'Ours 上站 ↔ Arpette 侧雪道点，17 m，±2 m。上站本来就在山脊上，合理 |
| 自动吸附上限 | 35 m；缆车站吸附高差 ≤ 8 m（最陡：Mont-Blanc 上站 ↔ Belvédère 33 m / 8 m） |
| 人工换乘上限 | 最长 239 m（Cabriolet 上站 ↔ Varet 下站，±6 m）；最大爬升 27 m（Saint-Jacques 下站 → Arc 2000，157 m） |
| 路由实际用到的步行 | 蓝道上限下 8345 条站点对路线：连续步行爬升最大 27 m；只有 16 条用到 UCPA 那段 105 m 上坡 |

问题在下面五处。

**(a)【Critical】DEM 实际是 63 m 网格，不是报告写的「27 m 级」。** `dem-grid.json` 是 160×160，格距约 63 m（源瓦片才是 27 m）。吸附上限 35 m，意味着一条吸附边的两端几乎总落在同一个格子里，「爬升 ≤ 3 m」「高差 ≤ 8 m」比的是同一个双线性平面上的两个点。这些阈值防不住任何窄于 60 m 的陡坎、路堤、挡墙。构建脚本也只比两端，从不沿线采样；OSM 抓取里没有 `natural=cliff`、`barrier`、建筑。所以 336 条吸附边的真实状态是「几何上很近」，不是「验证过能走」。审计报告开头那句免责声明是对的，但第 3 节的规则描述会让人以为高差被检查过。

**(b)【High】雪道末端吸附只限爬升，不限下降。** `SNAP_RISE_M` 只管往上。`Dou de l'Homme 末端 → Lanches`：28 m 落 13 m，46% 坡度，被记成 0.5 分钟的「步行」。

**(c)【High】步行边没有等级，是难度闸门唯一的后门。** `refusal()` 对 `walk` 无条件放行。三条人工「步行」其实是下滑段：Vallandry 上站 → La Forêt 下段 99 m 落 20 m（20%），La Forêt 上段 → 下段 116 m 落 14 m，Marsupilami → Grands Mélèzes 75 m 落 10 m。绿道上限的人会被直接送上去。雪上的下坡连接应该是带等级的 `piste` 边（等级取两端较难者），不是 `walk`。

**(d)【Critical】家的坐标自相矛盾。** UCPA 枢纽 DEM 高程 1736 m，Arc 1600 枢纽 1631 m。任务书说两者相距 420 m、步行 7 分钟；DEM 说要爬 105 m（25% 坡）。`generate-topo-and-dem.py` 自己的检查点期望 UCPA 在 1650–1700 m，现在超出 36 m 以上却只打印不报错。两个说法只能有一个对：要么枢纽坐标偏到了坡上，要么这段路穿雪鞋扛板 17 分钟根本走不完（按 400 m/h 的爬升算要 25 分钟以上）。所有回家路线的最后一步、所有 Navette 方案的最后一步都压在这一个点上。你们人就在现场：站到 UCPA 正门口读一次 GPS 经纬度和海拔，五分钟关掉。

**(e)【Medium】枢纽是人造高点。** Arc 1800 枢纽比它连的四个缆车下站都高 13–24 m，Arc 2000 枢纽比 Varet / Saint-Jacques 下站高 25–27 m，而 `meetSpot` 写的是「Varet 厢式缆车下站门口」——汇合点名字和坐标差 154 m、25 m。Aiguille Rouge 峰顶枢纽离上站 98 m，沿直线 DEM 中间鼓起 15 m：3200 m 的山脊上，一条只凭 63 m DEM 画的步行边，还会被 `transportOnly` 的非滑雪者走到。枢纽应直接钉在 `meetSpot` 所指的那个站上。

### 2.2 方向、Natur' / 蘑菇、拖牵、下行白名单、Aiguille Rouge

**方向验证【High】**
- 接受画法只要求 DEM 落差 ≥ 1 m；翻转要求 > 6 m。在 63 m 网格上，这两个数都在噪声里。图里有 66 条雪道边净落差为负，最差 −6 m（Droset 黑道 30 m；一条无名蓝道 29 m 爬 6 m，等于 20% 上坡）。
- 19 条被 DEM 翻转的路里，有 2 条在回家黄金路线上：无名 `[819542772]`（Arc 2000 → UCPA，蓝、红都经过）和 Plan Bois `[819156172]`（Plan Peisey → UCPA），证据都只有「DEM 6 m」。翻转是在否定 OSM 绘图者的意图，应该进人工确认清单，而不是自动生效。
- 只比首尾：一段先落 40 m 再爬 15 m 的路会通过。岔口间的净爬升检查抓不到段内起伏。
- OSM 里 21 条 `oneway=no` 的下坡道（可双向的平路）被当成单向。偏保守，可以接受，但它们很可能就是部分「蓝道陷阱」的出口。

**Natur' / 蘑菇【High】**
- 闸门本身正确：`natur` 必须 `black + includeNatur`；蘑菇和 `groomed=no` 不进绿蓝路线；测试逐边覆盖。
- 但分类完全靠 OSM 标签，而标签按 way 打、不按雪道打。同一个名字一半是 natur 一半不是：Robert Blanc（`expert/backcountry` 与 `advanced/无`）、Écureuils（`advanced/backcountry`、`advanced/classic`、`advanced/无`）、Comborcière（`advanced/backcountry` 与 `advanced/classic`）。黑道上限、没开 Natur' 的人会被送上这些「普通黑道」段。【待核对】拿当季雪道图抄一份 Natur' 名单放进 `curated-overrides.json`，按名字整条强制为 `natur`。
- 「未知即否」在压雪状态上没有兑现：631 条蓝道边里 607 条 `groomed=unknown`，照样放行。这是现实所迫，但 `types.ts` 顶上那句承诺要改写，别让 UI 以为蓝道都核实过压雪。
- 小毛病：`Dou de l'Homme` 与 `Dou de l'homme` 大小写不一，步骤合并和岔口去重都按名字，会当成两条道。

**拖牵：通过。** 默认避开，只有显式 `false` 放行；乱填选项回落到最严；无名拖牵和魔毯都进不了路线。

**下行白名单：通过，有一个缺口。** 八部全部来自人工名单，不看 OSM `oneway`，下行班次一律按未核实处理。缺口是**成批发车的设备按连续循环计时**：Aiguille Rouge 大缆车「2 分钟 + 排队 4 分钟」，缆索铁路「7 + 4」。前者一厢一厢地发，后者 20–30 分钟一班。等待时间要按班距算。

**Aiguille Rouge**
- 结构对：峰顶 → 黑道起点（红道上限没有下山路，审计表「仅去」属实）；非黑道用户只能两段缆车下行；`findRoute` 会在 notes 第一条说「滑不回来」。
- 【Critical，见 C4】末班陷阱：15:10 从 Arc 2000 出发，`findRoute` 说可以上（15:30 到顶）；到顶那一刻调 `computeReturnToUCPA`，结果是 `too_late`「找工作人员安排下山」。引擎亲手把一个不滑雪的人送上 3200 m，再告诉他下不来。
- Aiguille Rouge 缆车本身没有险情标注（大风停运、末班）。Varet 有，它没有。

**不可回头的蓝道【High】** 从 UCPA 出发按蓝道能到、但按蓝道回不来的节点有 53 个（加上缆车下行和班车仍有 51 个）；绿道 10 个，红道 34 个。里面有 **Bois de Saule 约 4.5 km**（落到 1215 m，图里没有回程）、Lanchettes 上站、Grand Col 上站、Marsupilami、Lutins、Tommelet。`junctionsOf` 只对「更难的道」报警，所以回家路上经过 Bois de Saule 的岔口时——蓝对蓝——**一个字都不提**。这正是 Phase 1 研究里新手最怕的那种错：不是滑进黑道，是滑进一条回不来的蓝道。

### 2.3 `computeReturnToUCPA`

规则骨架是对的：15:00 / 15:45 两档；15:00 后给谷底的 Comborcière / Pré-Saint-Esprit 加 45 分钟惩罚，15:05 从 1950 出发确实走 Bois de l'Ours → Arpette；班车方案带「420 m 上坡、留 17 分钟」；Villaroger / Peisey 带「没有免费班车」。下面是实测出的四个坑。

**【Critical · C1】天黑以后照样让人滑下山去坐车。** Col de la Chal（2530 m），蓝道上限：

| 时刻 | status | headline | primary |
|---|---|---|---|
| 16:30 | `navette` | 现在往回走吧……去坐 Navette | 4 km 蓝道滑到 1950 → 班车 |
| 17:30 | `navette` | 同上 | 同上 |
| 20:00 | `navette` | 同上 | 同上 |
| 22:00 | `too_late` | 找工作人员 | — |

`pathViaBus` 里滑到车站那一段没有任何天黑检查，`HOME_BY` 只管纯滑雪方案。20:00 的山脊上，App 语气平静地让人摸黑滑 4 km，不给救援电话（电话只在 `too_late` / `no_route` 才出现）。直到 21:30 班车收车才改口。

**【Critical · C2】「班车方案」其实卡在末班缆车上，而且没有任何余量。**

- Plan Peisey 15:50：`navette`，「滑回去来不及了，没关系。我们坐 Navette 回家。」第一步是 15:52 上 Peisey 吊椅（计划关闭 16:00），然后 3.2 km 蓝道滑到 1800。
- Villaroger 15:30（红）：同一句「没关系」，实际要连坐 Villaroger 厢式缆车和 Droset 吊椅，慢速上 Droset 是 15:47，关闭 16:00；同一屏的备注却写着「Villaroger 没有免费班车」。

`pathViaBus` 的注释说「避开缆车，因为它们可能已经关了」，代码只是加了 60 分钟惩罚，没有禁止；时间检查用的是名义配速，没乘 `SLOW`，没减 `SAFETY_BUFFER`；`latestDepartureMinutes` 返回 `null`，UI 连倒计时都画不出来。纯滑雪方案被 20 分钟余量判了「来不及」，换成班车方案后同一部缆车的余量变成 8 分钟——判据前后不一致。

**【Critical · C3】`on_time` 的含义不成立。** Arc 1600 村口 22:00：`status: on_time`，`latestDepartureMinutes: 15:56`，文案「往家滑就到，不用再坐缆车。天快黑了，现在就走。」实际路线是纯步行。`liftCount === 0` 分支把步行当成滑行，把过去的时刻当成最晚出发时间。UI 拿到的是一个状态、时刻、文案三者互相打架的对象。

**【High】其余**
- **15:00 前不避谷底。** 14:30 在 Arc 1950，主方案是顺 Vallée de l'Arc 滑到谷底坐 Comborcière（43 分钟），而不是脚边的 Bois de l'Ours（46 分钟）。为省 3 分钟，把人送到一个缆车一停就没有班车的地方——正是那条险情备注警告的事。回家函数应该全天偏向「留着班车退路」的走法。
- **家门口的缆车一部都没核实。** 51 部里只核实了 6 部，全在后山。Mont-Blanc、Cachette、Vagère、Arpette、Transarc、Peisey、Villaroger、Droset 全按 16:00 算。后果：Plan Peisey 14:30 的答案是「最晚 14:30 动身」，14:31 就变成「来不及了」。这不是安全，是让用户学会无视这个按钮。
- **排队只算 4 分钟，每条路线只加一次 20 分钟余量。** 今天是圣诞周。三部缆车的回程按 3×4 分钟排队算，不现实。
- **配速偏乐观。** 蓝道上限 160 m/min（约 9.6 km/h，含停顿）用在 UCPA 初级单板身上，`SLOW=1.4` 之后仍有 6.9 km/h。截止时间全靠这个数。
- **`noFreeNavette` 按经纬度方框判定，不按图。** 红道上限下有 65 个节点必须靠 Villaroger 侧的缆车才能回家，其中 5 个标成了 `back`（Aiguille Rouge 红道段、Rhonaz、Villaroger 上段），不触发警告；Peisey 蓝道有 7 个漏报、71 个误报。应该直接从图上算「不坐这一侧的缆车就回不了家」。
- **`backup` 语义不定。** 有时是班车，有时是引擎自己判了来不及的滑行方案（`too_late` 分支）。UI 无从区分。
- `isLateBackLift` 只比名字不比 `kind`，同名黑道 Comborcière 也吃惩罚。无害，但顺手改掉。

### 2.4 `computeMeetupPlans`：不保证两队都能安全回家

`safe()` 只要求 `primary !== null`。于是 C1、C2 的所有问题原样漏进来，另有三条自己的：

- **负余量照样推荐。** 15:00 从 UCPA 出发，返回的方案里有 Col de la Chal 16:35（余量 −15）、Arc 1950 16:45（−25）、Arc 2000 16:50（−30），两队回程都是 `navette`，也就是 16:35 以后从 2530 m 滑下来赶车。15:30 从 1950 出发，会推荐 16:05 在 Col de la Chal 见。这些只是被排到后面并标 `tight`，没有被剔除。
- **`returnMarginMinutes` 对班车方案没有意义。** 班车方案的 `latestDepartureMinutes` 是 `null`，代码用 `HOME_BY − meetAt` 顶替。Arc 1600 村口 16:45 的方案余量是 −49，状态却是 `on_time`。
- **零停留。** 回程从 `meetAt` 那一分钟算起。没人碰了头立刻掉头，至少要留 15 分钟，午饭时段更长。
- **只有一个 `startId`。** 产品叫「分头滑，一起回」，两队按定义不在同一处。现在的签名只能回答「我们一起从这里出发去哪见」，Phase 4 要的是 `startA` / `startB`。这是契约问题，越晚改越贵。
- 测试里「峰顶和 Villaroger 不会成为汇合点」是空断言：这两个枢纽 `meetup: false`，循环第一行就跳过了，和安全逻辑无关。

### 2.5 分享链接、GPS、步骤文案

**URL 编解码：基本可用。**
- 好的：放在 fragment 里；有版本号和 4 位校验；去掉了易混字符；坏链接、旧版本、超长输入都礼貌失败。
- 【High】`decodeMeetupPlan` 不拿图，所以不校验 `hubId` / `fallbackHubId` 是否存在。UI 必须自己查，查不到按坏链接处理。建议解码函数直接收 `graph`。
- 【High】不校验日期是否合法（`20269999` 能过），也不判过期。昨天的链接今天打开会显示「12:30 见」。解码结果要带 `stale` 标记。
- 【Low】`waitMinutes` 无上限；`mover` 字段为空串时 `Number('')` 得 0，被解成 `'A'`。有校验码兜着，只有手工构造才触发。

**GPS 30 m 歧义门：逻辑对，三个现实漏洞。**
- 【High】**坐在缆车上会被认成脚下的雪道。** 缆车只有两个站点参与匹配。沿 Mont-Blanc 吊椅取点（精度 10 m）：30% 处返回 `matched`「你在 Mont-Blanc 附近」，70% 处 `matched`「你在 Arolles 附近」。用户最常掏手机的地方就是吊椅上。缆线全程应作为候选，命中即 `ambiguous`。
- 【High】`accuracyM` 默认值是 0，等于「精度完美」。UI 漏传一次，歧义门就只剩 30 m。缺省应视为未知并返回 `ambiguous`。
- 【Medium】被剔除的雪道（83 个面状雪道、6 条废弃道、方向未定的道）不在候选里，人站在上面会被说成在旁边那条。
- 【Medium】起点取所在边的下游端。最长的蓝道边是 Bois de Saule 4.1 km，剩余路程不计入时间，这条边自己的险情备注和岔口提醒也丢了。

**步骤合并：读起来清楚，有三处会藏东西。**
- 实际输出是好的：「坐吊椅 Bois de l'Ours → 滑蓝道 Arpette（5.0 km，落差 581 m）→ 滑蓝道连接段 → 步行到 UCPA 1600」，五步以内，等级取段内最难。
- 【High】回家的最后一个岔口是最含糊的一步。「滑蓝道连接段（500 m）」前面那条 39 m 的人工步行（「横过 Mont-Blanc 雪道」）因为 ≤ 40 m 被静默折叠。横穿一条主雪道是需要说出口的动作，也是全程最容易错过的一处。
- 【Medium】≤ 40 m 的步行并入前后步骤时，爬升也一起消失（实测最多藏 10 m）。
- 【Medium】`junctionsOf` 不对 `unknown` 等级报警（19 段 3.9 km），也看不见被剔除出图的道。未知应按危险处理。
- 【Low】「步行换道（180 m）」没有目的地；各步分钟数四舍五入后与 `totalMinutes` 对不上。

### 2.6 测试的盲区

全站点对的泄漏扫描加独立的洪泛比对，是这套测试最硬的部分，保留。但下面几条断言比名字弱：

- 「never boards a lift after its planning close」比的是关闭时间 ≥ **出发时间**，不是上车时间。抽样里有 8 条 `findRoute` 成功的路线按慢速会错过缆车（例：Villaroger 15:40 红道，Bois de l'Ours 慢速上车 16:32，关闭 16:20）。
- 「never lets a lift route hide a bus」在 16:30 只断言 `usesNavette`，正好把 C1 固化成了预期行为。
- `findRoute` 带 `departAtMinutes: 22:00` 从 Col de la Chal 到 1950 返回 `ok: true`，`notes` 为空。时钟只管缆车，不管天黑。
- `package.json` 里的 `fetch:osm` 和 `validate:graph` 指向不存在的脚本，原始 OSM 缓存目前无法复现。

---

## 3. 进入 Phase 3/4 前必须修的

### Critical（不修，「回家」和「汇合」不接 UI）

| # | 修什么 | 怎么修 | 验收测试 |
|---|---|---|---|
| C1 | 天黑闸门 | 任何含 `piste` 边的回程方案（含去班车站那段），慢速到达雪道终点晚于 `HOME_BY` 时不得作为 `primary`。超时后状态改为新的 `after_dark`，带救援电话。 | Col de la Chal 17:30 / 20:00 不再返回含雪道的 `navette` |
| C2 | 班车方案里的缆车 | 班车路径中的每部缆车用和滑雪方案相同的 `latestDeparture()` 判据（`SLOW` + `SAFETY_BUFFER`）；过不了就不成立。`latestDepartureMinutes` 对班车方案也要填。文案里出现缆车时不许说「没关系」。 | Plan Peisey 15:50、Villaroger 15:30 不再是无条件 `navette` |
| C3 | `ReturnPlan` 契约 | `on_time` 必须满足 `now ≤ latestDepartureMinutes`。纯步行、纯下滑、天黑后各用独立状态和文案。`backup` 加 `backupKind: 'navette' | 'ski_unverified'`。 | Arc 1600 22:00 不再出现「天快黑了」和过去的时刻 |
| C4 | 汇合与末班往返 | `safe()` 改为：两队回程都非 `too_late` / `after_dark`，且 `meetAt + 停留（默认 15 分钟）≤ 各自最晚出发`；负余量直接剔除。`findRoute` 去往只能靠缆车下行返回的终点时，检查到达后下行是否还开，否则拒绝。 | 15:00 从 UCPA 不再推荐 16:35 的 Col de la Chal；15:10 从 Arc 2000 上峰顶被拒 |
| C5 | UCPA 坐标 | 现场读一次门口的 GPS 和海拔，更新枢纽与 `minutesBack`；DEM 检查点超范围时让构建失败。 | 枢纽高程落在检查点范围内 |
| C6 | 诚实写出 DEM 的能力 | 报告改成「63 m 网格」；把源瓦片的 27 m 数据原样导出给构建用，或者把吸附边在报告里明说为「未经高差验证」。所有 > 15 m 的吸附和全部人工换乘进一张现场/雪道图核对清单。 | 报告与数据一致 |

### High（Phase 3 结束前）

1. **不可回头的道**：导出 `noReturnEdges(maxGrade)`；`junctionsOf` 对「同级但回不来」的岔口报警（先保证 Bois de Saule）；地图上画出来。
2. **步行边带等级**：下降超过 8 m 或坡度超过 15% 的雪上连接改成带等级的 `piste`；雪道末端吸附加下降上限（建议 ≤ 6 m）。
3. **Natur' 名单**：按当季雪道图人工列名，整条强制 `natur`。
4. **方向翻转进人工确认**：19 条逐条核对，先核 `[819542772]` 和 Plan Bois `[819156172]`；接受画法的门槛从 1 m 提到与网格精度相称的值，或对平缓长道要求邻接证据。
5. **核实回家必经缆车的关闭时间**：Mont-Blanc、Cachette、Arpette、Vagère、Transarc I/II、Peisey、Villaroger、Droset。站牌上就有。
6. **等待模型**：排队按设备类型和周次取值（假期周吊椅 ≥ 10 分钟）；大缆车和缆索铁路按班距；余量按缆车数量累加。
7. **回家全天偏向有班车退路的走法**：Comborcière / Pré-Saint-Esprit 的惩罚不限 15:00 以后。
8. **`computeMeetupPlans(startA, startB, …)`**：现在就改签名。
9. **GPS**：缆线全程作候选；`accuracyM` 缺省视为未知；被剔除的雪道以「不可路由」候选出现。
10. **解码校验**：`hubId` 对图校验、日期合法性、过期标记。
11. **`noFreeNavette` 从图计算**，不用经纬度方框。
12. **补测试**：上车时刻对关闭时刻（慢速）；16:50 以后各枢纽的回程内容；汇合余量非负；把上表的验收项写成用例。

### Nice-to-have

- 枢纽坐标钉到 `meetSpot` 所指的缆车站；Aiguille Rouge 峰顶步行边现场确认前先并到上站。
- ≤ 40 m 步行折叠时保留爬升；横穿主雪道的连接永不折叠；最后一段「连接段」写上地标。
- `unknown` 等级和出图外的道进入岔口提醒。
- 段内起伏检查（沿线采样，不只比首尾）；处理 `oneway=no` 的平路。
- 统一 `Dou de l'Homme` 的大小写；`isLateBackLift` 加 `kind === 'lift'`。
- 补上 `fetch:osm` 脚本或删掉 `package.json` 里的两个空指令。
- 给 Aiguille Rouge 缆车加险情备注（大风停运、末班）。
- 用面状雪道做 GPS 的包含判断。

---

## 4. 这些不要动

- `refusal()` 单点把关，以及「乱填选项 = 最严」。
- 下行白名单只认人工名单、下行班次一律未核实。
- 失败时只给已验证的替代方案，从不建议升难度。
- 岔口提醒不说左右。
- 审计报告把每一条吸附、翻转、剔除都列出来——正是这份清单让这次评审能在一小时内查到实处。
- 文案的语气。问题只在它有时说得比事实更宽心（C1–C3），语气本身是对的。
