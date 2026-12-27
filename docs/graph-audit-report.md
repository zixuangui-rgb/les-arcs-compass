# 图数据审计报告

由 `pnpm build:graph` 自动生成，请勿手改。OSM 快照 2026-12-26T22:41:50Z；人工数据 2026-12-27。

> 本报告只对照了 OSM 几何与 DEM 高程，没有人到现场核对。正式使用前，回程关键连接仍须由熟悉当地的人或当季官方雪道图确认。

> **高程精度**：构建用的 `dem-grid.json` 是 160×160 的**下采样网格，格距约 63 m**，由约 27 m 的 Terrarium 源瓦片抽稀而来。窄于一个格子的陡坎、路堤、挡墙它看不见；OSM 抓取里也没有悬崖和护栏。下文所有「高差」都是这张 63 m 网格的双线性插值，不是实测。

## 1. 规模

- 节点 772，边 1468，枢纽 9
- 路由包 666 KB，展示包 157 KB（未压缩）

| 类型 | 数量 |
|---|---|
| piste | 997 |
| walk | 404 |
| lift | 51 |
| lift（下行） | 8 |
| navette | 8 |

| 雪道等级 | 段数 | 总长 km |
|---|---|---|
| blue | 631 | 108.2 |
| red | 222 | 52.2 |
| green | 50 | 4.8 |
| black | 41 | 13.9 |
| natur | 34 | 14.7 |
| unknown | 19 | 3.9 |

平路标记：no 810，possible 165，yes 22。雪猫道（OSM 带 highway 标签）最多标 possible，因为 63 m 格距的 DEM 在陡坡侧面不可靠。

## 2. 从 UCPA 1600 出发的可达性

不坐拖牵、不坐 Navette、不坐缆车下行。「能回来」= 从该处能滑或坐缆车回到 UCPA。

| 上限 | 能到的节点 | 能到且能回来 | UCPA 1600 | Arc 1600 | Arc 1800 | Arc 1950 | Arc 2000 | Col de la Chal | Plan Peisey | Aiguille Rouge 峰顶 | Villaroger |
|---|---|---|---|---|---|---|---|---|---|---|---|
| green | 23 | 13 | 往返 | 往返 | — | — | — | — | — | — | — |
| blue | 559 | 508 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 仅去 | 仅回 |
| red | 694 | 660 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 仅去 | 往返 |
| black | 718 | 686 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 | 往返 |

## 3. 自动吸附

规则：雪道断头 ≤ 35 m 接到最近雪道，且爬升 ≤ 3 m、下降 ≤ 8 m；缆车站 ≤ 35 m 双向连接，且高差 ≤ 8 m；不吸附到桥和隧道。

这些连接的意思是「几何上很近」，**不是「验证过能走」**：上限 35 m 小于格距 63 m，两端多半落在同一个格子里，高差限制只能挡住大的落差。其中长于 15 m 的 231 条，连同第 4 节全部人工换乘，都应列入现场核对清单。

断头缺口分布：≤10 m 14，10–25 m 20，25–35 m 6，35–60 m 10，60–250 m 5。

共 335 条推导连接：

| 连接 | 长度 m | 落差 m |
|---|---|---|
| Génépi [50118208] 末端 → Réservoir [971767784] | 0 | 0 |
| Sollières [126049348] 末端 → (无名) [1550315510] | 12 | -2 |
| Edelweiss [583583811] → (无名) [363933839] 起点 | 9 | 3 |
| (无名) [438166567] 末端 → Marmottes [971772424] | 20 | 2 |
| (无名) [1081323848] → (无名) [508694375] 起点 | 29 | 0 |
| (无名) [508694375] 末端 → Marais [126049346] | 12 | 1 |
| (无名) [1150711151] → (无名) [819113268] 起点 | 30 | -1 |
| Rhonaz [819371485] → Rhonaz [819371478] 起点 | 14 | 0 |
| (无名) [866671301] 末端 → Ours [1246822944] | 12 | -1 |
| Vers Arc 1800 [819361576] → Legend [970426796] 起点 | 14 | 1 |
| (无名) [971778133] 末端 → Vallée de l'Arc 1 [819164863] | 20 | -1 |
| (无名) [1144432529] 末端 → (无名) [156076305] | 20 | -1 |
| (无名) [1151213287] → (无名) [1151213286] 起点 | 13 | -1 |
| (无名) [1151213286] 末端 → (无名) [1151213288] | 5 | 1 |
| Chemin du Front de Neige [1151213304] 末端 → Chantel [1151213296] | 31 | -1 |
| Belvédère [226837864] → (无名) [1246919974] 起点 | 31 | 2 |
| (无名) [1264973744] 末端 → Cachette [156819908] | 1 | 0 |
| (无名) [908460166] → (无名) [1344121890] 起点 | 16 | 2 |
| (无名) [1344121890] 末端 → (无名) [908460166] | 16 | 1 |
| (无名) [1344121891] 末端 → (无名) [908460166] | 34 | -2 |
| Edelweiss [819164858] → (无名) [1344768059] 起点 | 22 | 0 |
| Lanches [48830858] → Crêtes [1557581191] 起点 | 5 | 1 |
| Rhonaz [819371478] → Rhonaz [819371485] 起点 | 14 | 0 |
| Arpette [317190849] → Les Cabanes [970432931] 起点 | 6 | 0 |
| Route des Espagnols [1151213289] 末端 → Legend [970426796] | 6 | -1 |
| (无名) [1152407523] 末端 → La Forêt [42838058] | 11 | -3 |
| (无名) [1158635342] 末端 → (无名) [334484749] | 8 | -1 |
| Lac [1252364700] 末端 → Dents du Peigne [156096004] | 17 | 0 |
| Eldorador [243663382] → Eldorador [1252364706] 起点 | 8 | -1 |
| Droset [819837100] → Droset [819837101] 起点 | 8 | 1 |
| Droset [15219674] bottom ↔ Aiguille Rouge [156087137] | 23 | 0 |
| Droset [15219674] bottom ↔ Aiguille Rouge [156087137] | 23 | 0 |
| Droset [15219674] bottom ↔ (无名) [128191318] | 25 | -4 |
| Droset [15219674] bottom ↔ (无名) [128191318] | 25 | 4 |
| Marmottes [15219734] bottom ↔ (无名) [819164861] | 29 | 1 |
| Marmottes [15219734] bottom ↔ (无名) [819164861] | 29 | -1 |
| Marmottes [15219734] bottom ↔ (无名) [971778134] | 33 | 0 |
| Marmottes [15219734] bottom ↔ (无名) [971778134] | 33 | 0 |
| Marmottes [15219734] top ↔ Accès Arc 2000 [220863529] | 20 | -2 |
| Marmottes [15219734] top ↔ Accès Arc 2000 [220863529] | 20 | 2 |
| Marmottes [15219734] top ↔ (无名) [438166564] | 24 | -1 |
| Marmottes [15219734] top ↔ (无名) [438166564] | 24 | 1 |
| Saint-Jacques [15219735] bottom ↔ (无名) [1148139757] | 15 | 4 |
| Saint-Jacques [15219735] bottom ↔ (无名) [1148139757] | 15 | -4 |
| Saint-Jacques [15219735] bottom ↔ (无名) [1157734514] | 17 | 5 |
| Saint-Jacques [15219735] bottom ↔ (无名) [1157734514] | 17 | -5 |
| Saint-Jacques [15219735] bottom ↔ (无名) [156076319] | 21 | -1 |
| Saint-Jacques [15219735] bottom ↔ (无名) [156076319] | 21 | 1 |
| Saint-Jacques [15219735] bottom ↔ (无名) [156071903] | 22 | 5 |
| Saint-Jacques [15219735] bottom ↔ (无名) [156071903] | 22 | -5 |
| Saint-Jacques [15219735] top ↔ Saint-Jacques [220863528] | 19 | -2 |
| Saint-Jacques [15219735] top ↔ Saint-Jacques [220863528] | 19 | 2 |
| Varet [15219736] bottom ↔ (无名) [156071903] | 16 | 3 |
| Varet [15219736] bottom ↔ (无名) [156071903] | 16 | -3 |
| Vagère [15219739] bottom ↔ (无名) [1151213300] | 29 | -2 |
| Vagère [15219739] bottom ↔ (无名) [1151213300] | 29 | 2 |
| Vagère [15219739] top ↔ Arpette [367871536] | 8 | -3 |
| Vagère [15219739] top ↔ Arpette [367871536] | 8 | 3 |
| Vagère [15219739] top ↔ Arpette [1080304353] | 23 | -7 |
| Vagère [15219739] top ↔ Arpette [1080304353] | 23 | 7 |
| Vagère [15219739] top ↔ Grands Mélèzes [367871537] | 33 | -4 |
| Vagère [15219739] top ↔ Grands Mélèzes [367871537] | 33 | 4 |
| Vagère [15219739] top ↔ Grands Mélèzes [49802720] | 34 | -1 |
| Vagère [15219739] top ↔ Grands Mélèzes [49802720] | 34 | 1 |
| Derby [15219740] bottom ↔ La Forêt [1131285531] | 24 | 1 |
| Derby [15219740] bottom ↔ La Forêt [1131285531] | 24 | -1 |
| Derby [15219740] bottom ↔ Myrtilles [156782325] | 25 | 2 |
| Derby [15219740] bottom ↔ Myrtilles [156782325] | 25 | -2 |
| Derby [15219740] bottom ↔ Plan Bois [1148319655] | 26 | 3 |
| Derby [15219740] bottom ↔ Plan Bois [1148319655] | 26 | -3 |
| Derby [15219740] bottom ↔ Renard [50056817] | 29 | 1 |
| Derby [15219740] bottom ↔ Renard [50056817] | 29 | -1 |
| Derby [15219740] top ↔ Renard [971113612] | 0 | 0 |
| Derby [15219740] top ↔ Renard [971113612] | 0 | 0 |
| Vallandry [15219741] top ↔ (无名) [819113268] | 30 | 6 |
| Vallandry [15219741] top ↔ (无名) [819113268] | 30 | -6 |
| Peisey [15219742] top ↔ (无名) [49965051] | 12 | 0 |
| Peisey [15219742] top ↔ (无名) [49965051] | 12 | 0 |
| Peisey [15219742] top ↔ (无名) [820205618] | 16 | -2 |
| Peisey [15219742] top ↔ (无名) [820205618] | 16 | 2 |
| Peisey [15219742] top ↔ Stade Slalom Peisey [770747421] | 26 | 2 |
| Peisey [15219742] top ↔ Stade Slalom Peisey [770747421] | 26 | -2 |
| Peisey [15219742] top ↔ Écureuils [770747422] | 27 | 2 |
| Peisey [15219742] top ↔ Écureuils [770747422] | 27 | -2 |
| Grand Col [15219743] bottom ↔ Vallée de l'Arc [438141189] | 24 | 4 |
| Grand Col [15219743] bottom ↔ Vallée de l'Arc [438141189] | 24 | -4 |
| Grand Col [15219743] top ↔ Refuge [1080055985] | 5 | -1 |
| Grand Col [15219743] top ↔ Refuge [1080055985] | 5 | 1 |
| Grand Col [15219743] top ↔ Refuge [239779747] | 32 | -1 |
| Grand Col [15219743] top ↔ Refuge [239779747] | 32 | 1 |
| Aiguille Rouge [15219868] bottom ↔ (无名) [1544584164] | 16 | 0 |
| Aiguille Rouge [15219868] bottom ↔ (无名) [1544584164] | 16 | 0 |
| Bois de l'Ours [15219957] bottom ↔ (无名) [971778134] | 23 | -1 |
| Bois de l'Ours [15219957] bottom ↔ (无名) [971778134] | 23 | 1 |
| Bois de l'Ours [15219957] bottom ↔ (无名) [819164861] | 24 | -1 |
| Bois de l'Ours [15219957] bottom ↔ (无名) [819164861] | 24 | 1 |
| Bois de l'Ours [15219957] bottom ↔ Vallée de l'Arc 1 [970345175] | 34 | -2 |
| Bois de l'Ours [15219957] bottom ↔ Vallée de l'Arc 1 [970345175] | 34 | 2 |
| Bois de l'Ours [15219957] bottom ↔ (无名) [971778132] | 34 | 3 |
| Bois de l'Ours [15219957] bottom ↔ (无名) [971778132] | 34 | -3 |
| Bois de l'Ours [15219957] top ↔ Fond Blanc [220721134] | 17 | -2 |
| Bois de l'Ours [15219957] top ↔ Fond Blanc [220721134] | 17 | 2 |
| Arcabulle [15219958] bottom ↔ (无名) [438166565] | 24 | 2 |
| Arcabulle [15219958] bottom ↔ (无名) [438166565] | 24 | -2 |
| Arcabulle [15219958] bottom ↔ (无名) [971777838] | 33 | -1 |
| Arcabulle [15219958] bottom ↔ (无名) [971777838] | 33 | 1 |
| Arcabulle [15219958] bottom ↔ Plan [583583809] | 35 | 1 |
| Arcabulle [15219958] bottom ↔ Plan [583583809] | 35 | -1 |
| Arcabulle [15219958] top ↔ (无名) [156096005] | 16 | -2 |
| Arcabulle [15219958] top ↔ (无名) [156096005] | 16 | 2 |
| Arcabulle [15219958] top ↔ Tuffes [226708644] | 19 | -3 |
| Arcabulle [15219958] top ↔ Tuffes [226708644] | 19 | 3 |
| Arcabulle [15219958] top ↔ Grand Renard [1131286340] | 21 | -4 |
| Arcabulle [15219958] top ↔ Grand Renard [1131286340] | 21 | 4 |
| Arcabulle [15219958] top ↔ Grand Renard [1080055023] | 26 | -4 |
| Arcabulle [15219958] top ↔ Grand Renard [1080055023] | 26 | 4 |
| Arcabulle [15219958] top ↔ 相邻缆车站 | 22 | 1 |
| Mont-Blanc [15220105] bottom ↔ Bois de Saule [1311601678] | 25 | 4 |
| Mont-Blanc [15220105] bottom ↔ Bois de Saule [1311601678] | 25 | -4 |
| Mont-Blanc [15220105] top ↔ Belvédère [226837864] | 33 | -8 |
| Mont-Blanc [15220105] top ↔ Belvédère [226837864] | 33 | 8 |
| Cachette [15220106] bottom ↔ Mont-Blanc [819364369] | 8 | 2 |
| Cachette [15220106] bottom ↔ Mont-Blanc [819364369] | 8 | -2 |
| Cachette [15220106] bottom ↔ Bois de Saule [1311601678] | 27 | 1 |
| Cachette [15220106] bottom ↔ Bois de Saule [1311601678] | 27 | -1 |
| Cachette [15220106] top ↔ Arolles [1148307731] | 14 | 2 |
| Cachette [15220106] top ↔ Arolles [1148307731] | 14 | -2 |
| Cachette [15220106] top ↔ Arolles [1148307729] | 16 | -1 |
| Cachette [15220106] top ↔ Arolles [1148307729] | 16 | 1 |
| Cachette [15220106] top ↔ Cachette [156819908] | 27 | -1 |
| Cachette [15220106] top ↔ Cachette [156819908] | 27 | 1 |
| Cachette [15220106] top ↔ Belvédère [226837864] | 29 | -5 |
| Cachette [15220106] top ↔ Belvédère [226837864] | 29 | 5 |
| Cachette [15220106] top ↔ Clapet [819153494] | 30 | -4 |
| Cachette [15220106] top ↔ Clapet [819153494] | 30 | 4 |
| Grizzly [32337088] bottom ↔ Aigle [821737672] | 15 | 3 |
| Grizzly [32337088] bottom ↔ Aigle [821737672] | 15 | -3 |
| Grizzly [32337088] bottom ↔ Aigle [42838055] | 32 | -1 |
| Grizzly [32337088] bottom ↔ Aigle [42838055] | 32 | 1 |
| Grizzly [32337088] bottom ↔ Aigle [263348077] | 33 | -6 |
| Grizzly [32337088] bottom ↔ Aigle [263348077] | 33 | 6 |
| Grizzly [32337088] top ↔ La Forêt [42838058] | 25 | -6 |
| Grizzly [32337088] top ↔ La Forêt [42838058] | 25 | 6 |
| 2300 [48064388] bottom ↔ Grive [42838056] | 20 | 1 |
| 2300 [48064388] bottom ↔ Grive [42838056] | 20 | -1 |
| 2300 [48064388] bottom ↔ Ours [48064820] | 23 | 4 |
| 2300 [48064388] bottom ↔ Ours [48064820] | 23 | -4 |
| 2300 [48064388] bottom ↔ (无名) [820205617] | 27 | -2 |
| 2300 [48064388] bottom ↔ (无名) [820205617] | 27 | 2 |
| Plagnettes [48229722] bottom ↔ (无名) [971777839] | 10 | 0 |
| Plagnettes [48229722] bottom ↔ (无名) [971777839] | 10 | 0 |
| Plagnettes [48229722] bottom ↔ (无名) [971777838] | 14 | 1 |
| Plagnettes [48229722] bottom ↔ (无名) [971777838] | 14 | -1 |
| Plagnettes [48229722] top ↔ (无名) [42838051] | 22 | -1 |
| Plagnettes [48229722] top ↔ Col de la Chal [156096003] | 26 | -5 |
| Plagnettes [48229722] top ↔ Col de la Chal [156096003] | 26 | 5 |
| Plagnettes [48229722] top ↔ Tuffes [226708644] | 29 | -5 |
| Plagnettes [48229722] top ↔ Tuffes [226708644] | 29 | 5 |
| Arpette [48229729] top ↔ Fond Blanc [220721134] | 13 | -3 |
| Arpette [48229729] top ↔ Fond Blanc [220721134] | 13 | 3 |
| Comborcière [48230175] bottom ↔ (无名) [1251048971] | 26 | 1 |
| Comborcière [48230175] bottom ↔ (无名) [1251048971] | 26 | -1 |
| Comborcière [48230175] bottom ↔ Vallée de l'Arc 1 [620138796] | 28 | -2 |
| Comborcière [48230175] bottom ↔ Vallée de l'Arc 1 [620138796] | 28 | 2 |
| Comborcière [48230175] top ↔ Comborcière [241935033] | 16 | -3 |
| Comborcière [48230175] top ↔ Comborcière [241935033] | 16 | 3 |
| Comborcière [48230175] top ↔ Belvédère [226837864] | 23 | -4 |
| Comborcière [48230175] top ↔ Belvédère [226837864] | 23 | 4 |
| Comborcière [48230175] top ↔ Secret [681212023] | 28 | -3 |
| Comborcière [48230175] top ↔ Secret [681212023] | 28 | 3 |
| Cabriolet [48830856] bottom ↔ (无名) [1158635342] | 14 | 2 |
| Cabriolet [48830856] bottom ↔ (无名) [1158635342] | 14 | -2 |
| Cabriolet [48830856] bottom ↔ (无名) [334484749] | 18 | 1 |
| Cabriolet [48830856] bottom ↔ (无名) [334484749] | 18 | -1 |
| Cabriolet [48830856] top ↔ (无名) [1144432529] | 6 | -1 |
| Cabriolet [48830856] top ↔ (无名) [1144432529] | 6 | 1 |
| Cabriolet [48830856] top ↔ (无名) [156076305] | 21 | -2 |
| Cabriolet [48830856] top ↔ (无名) [156076305] | 21 | 2 |
| Cabriolet [48830856] top ↔ Eldorador [243663382] | 31 | -5 |
| Cabriolet [48830856] top ↔ Eldorador [243663382] | 31 | 5 |
| Cabri [49802715] bottom ↔ (无名) [1464122715] | 6 | 1 |
| Cabri [49802715] bottom ↔ (无名) [1464122715] | 6 | -1 |
| Cabri [49802715] bottom ↔ (无名) [49965051] | 19 | 3 |
| Cabri [49802715] bottom ↔ (无名) [49965051] | 19 | -3 |
| Cabri [49802715] top ↔ (无名) [49965051] | 13 | 1 |
| Cabri [49802715] top ↔ (无名) [49965051] | 13 | -1 |
| Cabri [49802715] top ↔ (无名) [820205618] | 32 | -6 |
| Cabri [49802715] top ↔ (无名) [820205618] | 32 | 6 |
| Snow Park [49802717] bottom ↔ Arpette [1080302743] | 8 | 2 |
| Snow Park [49802717] bottom ↔ Arpette [1080302743] | 8 | -2 |
| Snow Park [49802717] top ↔ Fond Blanc [1544588709] | 21 | -1 |
| Snow Park [49802717] top ↔ Fond Blanc [1544588709] | 21 | 1 |
| Snow Park [49802717] top ↔ Fond Blanc [822124228] | 24 | -3 |
| Snow Park [49802717] top ↔ Fond Blanc [822124228] | 24 | 3 |
| Clocheret [49802727] bottom ↔ Clocheret [1080302744] | 23 | -1 |
| Clocheret [49802727] bottom ↔ Clocheret [1080302744] | 23 | 1 |
| Premiers Virages [53224368] bottom ↔ Myrtilles [436944757] | 27 | 1 |
| Premiers Virages [53224368] bottom ↔ Myrtilles [436944757] | 27 | -1 |
| Premiers Virages [53224368] top ↔ (无名) [1152407523] | 19 | -3 |
| Premiers Virages [53224368] top ↔ (无名) [1152407523] | 19 | 3 |
| Premiers Virages [53224368] top ↔ La Forêt [42838058] | 25 | -6 |
| Premiers Virages [53224368] top ↔ La Forêt [42838058] | 25 | 6 |
| Rhodos [155711856] bottom ↔ (无名) [156076305] | 8 | 1 |
| Rhodos [155711856] bottom ↔ (无名) [156076305] | 8 | -1 |
| Rhodos [155711856] top ↔ (无名) [1144432529] | 13 | -2 |
| Rhodos [155711856] top ↔ (无名) [1144432529] | 13 | 2 |
| Rhodos [155711856] top ↔ Eldorador [243663382] | 14 | -2 |
| Rhodos [155711856] top ↔ Eldorador [243663382] | 14 | 2 |
| Rhodos [155711856] top ↔ Route des Lanchettes [583583818] | 15 | -3 |
| Rhodos [155711856] top ↔ Route des Lanchettes [583583818] | 15 | 3 |
| Parchey [186247435] bottom ↔ Poney [819142766] | 26 | -5 |
| Parchey [186247435] bottom ↔ Poney [819142766] | 26 | 5 |
| Combettes [218622728] bottom ↔ Violettes [255697305] | 15 | -1 |
| Combettes [218622728] bottom ↔ Violettes [255697305] | 15 | 1 |
| Tommelet [220450188] bottom ↔ Tommelet [1311601659] | 28 | -3 |
| Tommelet [220450188] bottom ↔ Tommelet [1311601659] | 28 | 3 |
| Tommelet [220450188] top ↔ Gollet [243173642] | 7 | -3 |
| Tommelet [220450188] top ↔ Gollet [243173642] | 7 | 3 |
| Tommelet [220450188] top ↔ Tommelet [243173640] | 12 | 0 |
| Tommelet [220450188] top ↔ Tommelet [243173640] | 12 | 0 |
| Rhonaz [220712919] bottom ↔ Villaroger [220712920] | 28 | -2 |
| Rhonaz [220712919] bottom ↔ Villaroger [220712920] | 28 | 2 |
| Rhonaz [220712919] top ↔ Villaroger [1247317977] | 5 | -2 |
| Rhonaz [220712919] top ↔ Villaroger [1247317977] | 5 | 2 |
| Vezaille [220758942] bottom ↔ Ski tranquille [263009655] | 8 | 3 |
| Vezaille [220758942] bottom ↔ Ski tranquille [263009655] | 8 | -3 |
| Millerette [220758954] bottom ↔ (无名) [1410960075] | 31 | -7 |
| Millerette [220758954] bottom ↔ (无名) [1410960075] | 31 | 7 |
| Jardin Alpin [227963406] top ↔ Charmettoger [1080732171] | 10 | -2 |
| Jardin Alpin [227963406] top ↔ Charmettoger [1080732171] | 10 | 2 |
| Jardin Alpin [227963406] top ↔ Belvédère [819148800] | 26 | -5 |
| Jardin Alpin [227963406] top ↔ Belvédère [819148800] | 26 | 5 |
| Jardin Alpin [227963406] top ↔ Charmettoger [819161391] | 28 | 3 |
| Jardin Alpin [227963406] top ↔ Charmettoger [819161391] | 28 | -3 |
| Charmettoger [227971860] top ↔ Barmont [1152667583] | 13 | -3 |
| Charmettoger [227971860] top ↔ Barmont [1152667583] | 13 | 3 |
| Charmettoger [227971860] top ↔ Barmont [1152667581] | 21 | -4 |
| Charmettoger [227971860] top ↔ Barmont [1152667581] | 21 | 4 |
| Charmettoger [227971860] top ↔ Barmont [53224372] | 23 | 3 |
| Charmettoger [227971860] top ↔ Barmont [53224372] | 23 | -3 |
| Charmettoger [227971860] top ↔ Rêches [971113609] | 28 | 0 |
| Charmettoger [227971860] top ↔ Rêches [971113609] | 28 | 0 |
| Tétras [263347888] bottom ↔ Chemin du Front de Neige [1151213304] | 18 | 2 |
| Tétras [263347888] bottom ↔ Chemin du Front de Neige [1151213304] | 18 | -2 |
| Tétras [263347888] bottom ↔ (无名) [686189958] | 25 | 0 |
| Tétras [263347888] bottom ↔ (无名) [686189958] | 25 | 0 |
| Tétras [263347888] bottom ↔ Chantel [1151213296] | 33 | 1 |
| Tétras [263347888] bottom ↔ Chantel [1151213296] | 33 | -1 |
| 1ers virages 1800 [317191114] bottom ↔ Arpette [317190849] | 13 | 2 |
| 1ers virages 1800 [317191114] bottom ↔ Arpette [317190849] | 13 | -2 |
| 1ers virages 1800 [317191114] bottom ↔ Les Cabanes [317821505] | 25 | 2 |
| 1ers virages 1800 [317191114] bottom ↔ Les Cabanes [317821505] | 25 | -2 |
| 1ers virages 1800 [317191114] bottom ↔ (无名) [430933889] | 35 | 0 |
| 1ers virages 1800 [317191114] bottom ↔ (无名) [430933889] | 35 | 0 |
| 1ers virages 1800 [317191114] top ↔ Belvédère [819148800] | 15 | 0 |
| 1ers virages 1800 [317191114] top ↔ Belvédère [819148800] | 15 | 0 |
| 1ers virages 1800 [317191114] top ↔ (无名) [430933889] | 34 | 0 |
| 1ers virages 1800 [317191114] top ↔ (无名) [430933889] | 34 | 0 |
| Villards [324233050] bottom ↔ Les Cabanes [363932956] | 12 | 2 |
| Villards [324233050] bottom ↔ Les Cabanes [363932956] | 12 | -2 |
| Villards [324233050] bottom ↔ (无名) [156785175] | 14 | 3 |
| Villards [324233050] bottom ↔ (无名) [156785175] | 14 | -3 |
| Villards [324233050] bottom ↔ (无名) [1549150479] | 18 | 0 |
| Villards [324233050] bottom ↔ (无名) [1549150479] | 18 | 0 |
| Villards [324233050] bottom ↔ Grands Mélèzes [1080443413] | 18 | 1 |
| Villards [324233050] bottom ↔ Grands Mélèzes [1080443413] | 18 | -1 |
| Villards [324233050] bottom ↔ Grands Mélèzes [1080443414] | 20 | -2 |
| Villards [324233050] bottom ↔ Grands Mélèzes [1080443414] | 20 | 2 |
| Villards [324233050] top ↔ (无名) [363932957] | 24 | -2 |
| Villards [324233050] top ↔ (无名) [363932957] | 24 | 2 |
| Villards [324233050] top ↔ Arpette [317190849] | 32 | -3 |
| Villards [324233050] top ↔ Arpette [317190849] | 32 | 3 |
| Villards [324233050] top ↔ Les Cabanes [970432931] | 35 | -2 |
| Villards [324233050] top ↔ Les Cabanes [970432931] | 35 | 2 |
| Dahu [363932951] bottom ↔ Chemin du Front de Neige [1151213304] | 31 | 1 |
| Dahu [363932951] top ↔ (无名) [1151213286] | 13 | -1 |
| Dahu [363932951] top ↔ (无名) [1151213286] | 13 | 1 |
| Dahu [363932951] top ↔ Legend [970426796] | 13 | 2 |
| Dahu [363932951] top ↔ Legend [970426796] | 13 | -2 |
| Dahu [363932951] top ↔ (无名) [1151213287] | 14 | -3 |
| Dahu [363932951] top ↔ (无名) [1151213287] | 14 | 3 |
| Dahu [363932951] top ↔ (无名) [1151213285] | 27 | 5 |
| Dahu [363932951] top ↔ (无名) [1151213285] | 27 | -5 |
| Dahu [363932951] top ↔ (无名) [1151213288] | 34 | 4 |
| Dahu [363932951] top ↔ (无名) [1151213288] | 34 | -4 |
| Carreley [363932952] bottom ↔ Chantel [156810422] | 32 | 1 |
| Carreley [363932952] bottom ↔ Chantel [156810422] | 32 | -1 |
| Carreley [363932952] top ↔ (无名) [363933839] | 16 | -5 |
| Carreley [363932952] top ↔ (无名) [363933839] | 16 | 5 |
| Pré-Saint-Esprit [558838697] bottom ↔ Vallée de l'Arc 1 [1148139762] | 15 | -2 |
| Pré-Saint-Esprit [558838697] bottom ↔ Vallée de l'Arc 1 [1148139762] | 15 | 2 |
| Lac des Combes [570474824] bottom ↔ (无名) [1081323849] | 13 | 2 |
| Lac des Combes [570474824] bottom ↔ (无名) [1081323849] | 13 | -2 |
| Lac des Combes [570474824] top ↔ (无名) [1081323848] | 7 | -1 |
| Lac des Combes [570474824] top ↔ (无名) [1081323848] | 7 | 1 |
| (无名) [1080050654] bottom ↔ Chalets [1131149808] | 9 | 1 |
| (无名) [1080050654] bottom ↔ Chalets [1131149808] | 9 | -1 |
| (无名) [1080050654] bottom ↔ Chalets [1030803019] | 15 | 1 |
| (无名) [1080050654] bottom ↔ Chalets [1030803019] | 15 | -1 |
| (无名) [1080050654] bottom ↔ Chalets [1148317812] | 18 | 0 |
| (无名) [1080050654] bottom ↔ Chalets [1148317812] | 18 | 0 |
| (无名) [1080050654] top ↔ Chalets [1148317812] | 14 | 1 |
| (无名) [1080050654] top ↔ Chalets [1148317812] | 14 | -1 |
| (无名) [1080050654] top ↔ (无名) [1157734515] | 30 | -1 |
| (无名) [1080050654] top ↔ (无名) [1157734515] | 30 | 1 |
| (无名) [1201464682] top ↔ Saint-Jacques [220863528] | 25 | 2 |
| (无名) [1201464682] top ↔ Saint-Jacques [220863528] | 25 | -2 |
| (无名) [1201464682] top ↔ (无名) [156076319] | 34 | 4 |
| (无名) [1201464682] top ↔ (无名) [156076319] | 34 | -4 |
| (无名) [1201464682] top ↔ 相邻缆车站 | 34 | -2 |
| (无名) [1201464683] top ↔ 相邻缆车站 | 34 | 2 |
| Transarc II [1344604208] bottom ↔ Accès Transarc [156260477] | 26 | 2 |
| Transarc II [1344604208] bottom ↔ Accès Transarc [156260477] | 26 | -2 |
| Transarc II [1344604208] bottom ↔ Accès Transarc [971113610] | 31 | -1 |
| Transarc II [1344604208] bottom ↔ Accès Transarc [971113610] | 31 | 1 |
| Transarc II [1344604208] bottom ↔ Traversée [77825102] | 35 | -6 |
| Transarc II [1344604208] bottom ↔ Traversée [77825102] | 35 | 6 |
| Transarc I [1344604210] bottom ↔ (无名) [818781230] | 31 | 2 |
| Transarc I [1344604210] bottom ↔ (无名) [818781230] | 31 | -2 |
| Transarc I [1344604210] bottom ↔ (无名) [1080447630] | 29 | 6 |
| Transarc I [1344604210] bottom ↔ (无名) [1080447630] | 29 | -6 |
| Tétras [1361150095] bottom ↔ (无名) [769363524] | 10 | -2 |
| Tétras [1361150095] bottom ↔ (无名) [769363524] | 10 | 2 |
| Tétras [1361150095] bottom ↔ Liaison Plan des Violettes [245615656] | 12 | 2 |
| Tétras [1361150095] bottom ↔ Liaison Plan des Violettes [245615656] | 12 | -2 |
| Tétras [1361150095] top ↔ (无名) [769363524] | 8 | -3 |
| Tétras [1361150095] top ↔ (无名) [769363524] | 8 | 3 |
| Villaroger [1372011632] top ↔ Aiguille Rouge [156087137] | 27 | -4 |
| Villaroger [1372011632] top ↔ Aiguille Rouge [156087137] | 27 | 4 |
| Villaroger [1372011632] top ↔ Aiguille Rouge [803838368] | 31 | -4 |
| Villaroger [1372011632] top ↔ Aiguille Rouge [803838368] | 31 | 4 |
| Funiculaire Les Arcs' Express [15220104] top ↔ Bois de Saule [227634404] | 20 | 4 |
| Funiculaire Les Arcs' Express [15220104] top ↔ Bois de Saule [227634404] | 20 | -4 |
| Funiculaire Les Arcs' Express [15220104] top ↔ Bois de Saule [973151498] | 20 | 6 |
| Funiculaire Les Arcs' Express [15220104] top ↔ Bois de Saule [973151498] | 20 | -6 |

## 4. 人工列出的换乘步行（≤ 250 m）

| 从 | 到 | 长度 m | 落差 m | 难度 | 理由 |
|---|---|---|---|---|---|
| Aiguille Rouge 上站 | n619485260 | 35 | -10 | — | 下缆车后要往上走一小段才到雪道起点。DEM 显示是上坡，所以记为步行而不是雪道。 |
| Arpette 上站 | n636852042 | 55 | -11 | — | 下缆车后要往上走一小段才到雪道起点。DEM 显示是上坡，所以记为步行而不是雪道。 |
| Grizzly 上站 | n1687765696 | 34 | -12 | — | 下缆车后要往上走一小段才到雪道起点。DEM 显示是上坡，所以记为步行而不是雪道。 |
| Clocheret 上站 | n9935655826 | 76 | -6 | — | 下缆车后要往上走一小段才到雪道起点。DEM 显示是上坡，所以记为步行而不是雪道。 |
| Derby 上站 | n2226939862 | 84 | -2 | — | 下缆车后要往上走一小段才到雪道起点。DEM 显示是上坡，所以记为步行而不是雪道。 |
| Varet 上站 | Aiguille Rouge 下站 | 65 | 10 | — | Varet 与 Aiguille Rouge 两段缆车之间的步行换乘。 |
| Aiguille Rouge 下站 | Varet 上站 | 65 | -10 | — | Varet 与 Aiguille Rouge 两段缆车之间的步行换乘。 |
| Cabriolet 上站 | Varet 下站 | 239 | 6 | — | Arc 2000 雪前：Cabriolet 上站到 Varet 下站。 |
| Varet 下站 | Cabriolet 上站 | 239 | -6 | — | Arc 2000 雪前：Cabriolet 上站到 Varet 下站。 |
| Transarc II 上站 | n1683961922 | 62 | 7 | — | Transarc II 出站到 Col de la Chal 雪道起点。 |
| n1683961922 | Transarc II 上站 | 62 | -7 | — | Transarc II 出站到 Col de la Chal 雪道起点。 |
| n7649609248 | n611063798 | 116 | 14 | blue | Vallandry 缆车上站平台：La Forêt 上段到下段。 |
| n7649609248 | Vallandry 上站 | 48 | -6 | — | La Forêt 上段末端到 Vallandry 缆车上站。 |
| Vallandry 上站 | n7649609248 | 48 | 6 | — | La Forêt 上段末端到 Vallandry 缆车上站。 |
| Vallandry 上站 | n611063798 | 99 | 20 | blue | Vallandry 缆车上站到 La Forêt 下段起点。 |
| n6778878305 | n632795476 | 75 | 10 | red | Marsupilami 末端并入 Grands Mélèzes。 |
| n3415775321 | Arc 1950 | 213 | -17 | — | Arc 1950 村内：村下方雪道末端走回村口。 |
| n2299498373 | n10773641289 | 27 | 1 | — | Arc 2000 雪前：无名蓝道末端并入旁边 26 m 的 Réservoir，再滑到 Saint-Jacques / Varet 下站。 |
| n2299498373 | Lanchettes 下站 | 193 | 9 | — | Arc 2000 雪前：雪道末端到 Lanchettes 吊椅下站。 |
| n9911315967 | Villaroger 下站 | 57 | 10 | — | Villaroger 雪前：Pré 末端到厢式缆车下站。 |
| n612972886 | n5407590610 | 39 | -2 | — | Arpette 末端横过 Mont-Blanc 雪道，接上经过 UCPA 上方的连接道，省去从 1600 村口扛板上坡。 |
| Varet 下站 | Saint-Jacques 下站 | 55 | 1 | — | Arc 2000 雪前：Varet 下站与 Saint-Jacques 下站同在一片平雪面，相距约 55 m。 |
| Saint-Jacques 下站 | Varet 下站 | 55 | -1 | — | Arc 2000 雪前：Varet 下站与 Saint-Jacques 下站同在一片平雪面，相距约 55 m。 |
| Lanchettes 下站 | Cabriolet 上站 | 151 | 19 | — | Arc 2000 雪前：Lanchettes 下站到 Cabriolet 上站。没有它，蓝道滑到 Lanchettes 下站就出不来。 |
| Cabriolet 上站 | Lanchettes 下站 | 151 | -19 | — | Arc 2000 雪前：Lanchettes 下站到 Cabriolet 上站。没有它，蓝道滑到 Lanchettes 下站就出不来。 |
| UCPA 1600 | n5407590931 | 96 | -16 | — | UCPA 1600 ↔ osm:5407590931 |
| n5407590931 | UCPA 1600 | 96 | 16 | — | UCPA 1600 ↔ osm:5407590931 |
| Arc 1600 | Cachette 下站 | 71 | 15 | — | Arc 1600 ↔ lift:Cachette:bottom |
| Cachette 下站 | Arc 1600 | 71 | -15 | — | Arc 1600 ↔ lift:Cachette:bottom |
| Arc 1600 | Mont-Blanc 下站 | 91 | 9 | — | Arc 1600 ↔ lift:Mont-Blanc:bottom |
| Mont-Blanc 下站 | Arc 1600 | 91 | -9 | — | Arc 1600 ↔ lift:Mont-Blanc:bottom |
| Arc 1600 | Combettes 下站 | 178 | 8 | — | Arc 1600 ↔ lift:Combettes:bottom |
| Combettes 下站 | Arc 1600 | 178 | -8 | — | Arc 1600 ↔ lift:Combettes:bottom |
| Arc 1600 | Funiculaire Les Arcs' Express 上站 | 210 | 12 | — | Arc 1600 ↔ lift:Funiculaire Les Arcs' Express:top |
| Funiculaire Les Arcs' Express 上站 | Arc 1600 | 210 | -12 | — | Arc 1600 ↔ lift:Funiculaire Les Arcs' Express:top |
| Arc 1800 | Transarc I 下站 | 163 | 18 | — | Arc 1800 ↔ lift:Transarc I:bottom |
| Transarc I 下站 | Arc 1800 | 163 | -18 | — | Arc 1800 ↔ lift:Transarc I:bottom |
| Arc 1800 | Villards 下站 | 128 | 24 | — | Arc 1800 ↔ lift:Villards:bottom |
| Villards 下站 | Arc 1800 | 128 | -24 | — | Arc 1800 ↔ lift:Villards:bottom |
| Arc 1800 | Vagère 下站 | 128 | 16 | — | Arc 1800 ↔ lift:Vagère:bottom |
| Vagère 下站 | Arc 1800 | 128 | -16 | — | Arc 1800 ↔ lift:Vagère:bottom |
| Arc 1800 | Dahu 下站 | 183 | 13 | — | Arc 1800 ↔ lift:Dahu:bottom |
| Dahu 下站 | Arc 1800 | 183 | -13 | — | Arc 1800 ↔ lift:Dahu:bottom |
| Arc 1950 | Bois de l'Ours 下站 | 144 | 7 | — | Arc 1950 ↔ lift:Bois de l'Ours:bottom |
| Bois de l'Ours 下站 | Arc 1950 | 144 | -7 | — | Arc 1950 ↔ lift:Bois de l'Ours:bottom |
| Arc 1950 | Marmottes 下站 | 97 | 6 | — | Arc 1950 ↔ lift:Marmottes:bottom |
| Marmottes 下站 | Arc 1950 | 97 | -6 | — | Arc 1950 ↔ lift:Marmottes:bottom |
| Arc 1950 | Cabriolet 下站 | 217 | -19 | — | Arc 1950 ↔ lift:Cabriolet:bottom |
| Cabriolet 下站 | Arc 1950 | 217 | 19 | — | Arc 1950 ↔ lift:Cabriolet:bottom |
| Arc 2000 | Varet 下站 | 25 | 5 | — | Arc 2000 ↔ lift:Varet:bottom |
| Varet 下站 | Arc 2000 | 25 | -5 | — | Arc 2000 ↔ lift:Varet:bottom |
| Arc 2000 | Saint-Jacques 下站 | 60 | 7 | — | Arc 2000 ↔ lift:Saint-Jacques:bottom |
| Saint-Jacques 下站 | Arc 2000 | 60 | -7 | — | Arc 2000 ↔ lift:Saint-Jacques:bottom |
| Col de la Chal | Transarc II 上站 | 78 | -6 | — | Col de la Chal ↔ lift:Transarc II:top |
| Transarc II 上站 | Col de la Chal | 78 | 6 | — | Col de la Chal ↔ lift:Transarc II:top |
| Col de la Chal | Arcabulle 上站 | 59 | 4 | — | Col de la Chal ↔ lift:Arcabulle:top |
| Arcabulle 上站 | Col de la Chal | 59 | -4 | — | Col de la Chal ↔ lift:Arcabulle:top |
| Col de la Chal | Plagnettes 上站 | 46 | 5 | — | Col de la Chal ↔ lift:Plagnettes:top |
| Plagnettes 上站 | Col de la Chal | 46 | -5 | — | Col de la Chal ↔ lift:Plagnettes:top |
| Plan Peisey | Télévillage 上站 | 37 | 8 | — | Plan Peisey ↔ lift:Télévillage:top |
| Télévillage 上站 | Plan Peisey | 37 | -8 | — | Plan Peisey ↔ lift:Télévillage:top |
| Plan Peisey | Peisey 下站 | 48 | -9 | — | Plan Peisey ↔ lift:Peisey:bottom |
| Peisey 下站 | Plan Peisey | 48 | 9 | — | Plan Peisey ↔ lift:Peisey:bottom |
| Aiguille Rouge 峰顶 | Aiguille Rouge 上站 | 98 | -8 | — | Aiguille Rouge 峰顶 ↔ lift:Aiguille Rouge:top |
| Aiguille Rouge 上站 | Aiguille Rouge 峰顶 | 98 | 8 | — | Aiguille Rouge 峰顶 ↔ lift:Aiguille Rouge:top |
| Villaroger | Villaroger 下站 | 4 | -1 | — | Villaroger ↔ lift:Villaroger:bottom |
| Villaroger 下站 | Villaroger | 4 | 1 | — | Villaroger ↔ lift:Villaroger:bottom |

## 5. 方向翻转（DEM 与 OSM 画法相反且高差 > 6 m）

- (无名) [160474268]：DEM 15 m，已翻转
- Lys [189016297]：DEM 7 m，已翻转
- Arpette [226837862]：DEM 11 m，已翻转
- Plan Bois [819156172]：DEM 6 m，已翻转
- Rhonaz [819371478]：DEM 8 m，已翻转
- Ski tranquille [819532438]：DEM 11 m，已翻转
- (无名) [819542772]：DEM 6 m，已翻转
- (无名) [971772426]：DEM 7 m，已翻转
- La Forêt [1080295480]：DEM 12 m，已翻转
- Écureuils [1080295481]：DEM 12 m，已翻转
- Arandelières [1080299167]：DEM 10 m，已翻转
- Woodstock [1081323837]：DEM 8 m，已翻转
- Planay [1084248511]：DEM 6 m，已翻转
- (无名) [1131149811]：DEM 10 m，已翻转
- (无名) [1246919974]：DEM 6 m，已翻转
- Bois de Saule [1311601678]：DEM 6 m，已翻转
- (无名) [1344121887]：DEM 9 m，已翻转
- Ninja [1484821622]：DEM 34 m，已翻转
- (无名) [1550315509]：DEM 9 m，已翻转

## 6. 剔除清单

### Sainte-Foy（lon > 6.878）：37

Grand Plan [23137723]；Arpettaz [23137724]；Natur'Renard [124116473]；Marmottes [224982630]；Marmottes [224982631]；Marmottes [224982632]；Galopins [224982633]；Galopins [224982638]；Retour Bataillettaz [224982640]；Retour Bataillettaz [224982641]；La Savonnette [224984288]；Plan Bois [224984289]；Plan Bois [224984290]；La Savonnette [224984292]；Les Charmettes [224984650]；Les Charmettes [225131894]；La Chapelle [225131910]；Creux de Formeïan [225131919]；L'Arpettaz [227757711]；The Big Bosses [227757712]；Les Combes [227757715]；L'Arpettaz [227757716]；The Big Bosses [227757717]；Creux de Formeïan [370345623]；La Chapelle [837890331]；Plan Bois [1172594938]；Plan Bois [1172594939]；Plan Bois [1172594941]；Plan Bois [1172594942]；Plan Bois [1172594943]；Plan Bois [1172594945]；Plan Bois [1429956447]；Marmottes [1429956450]；Les Combes [1429956457]；Plan Bois [1512019697]；Natur'Renard [1512019698]；(无名) [1512277694]

### 一端在地图外（La Plagne 方向，仅展示）：3

Petit Bois [23656200]；Vanoise Express 1 [48061002]；Vanoise Express 2 [818116169]

### 超出地图 / DEM 范围：6

Esselet [48014754]；Route des Bauches [224526998]；Retour Seez et Villard-Dessus [242705461]；Marcassin [257128546]；Marmottes [1223734603]；Route des Bauches [1597665325]

### area=yes 闭合面：83

Rêches [48229724]；Belvédère [48229730]；Fond Blanc [49802726]；Combe [53227073]；Combe [199575920]；Dents du Peigne [199576634]；Renard [218243517]；Arpette [225825475]；Clair Blanc [225827896]；Rouelles [225831789]；Combes [225901264]；Bois de l'Ours [226836589]；Mont-Blanc [226837871]；Lac [239871474]；Écureuils [241935042]；Ecureuils [241935043]；Col des Frettes [367871541]；Arpette [368599276]；Froide Fontaine [404611464]；Arolles [430166741]；Cachette [430185448]；La Forêt [430185473]；Chantel [430933890]；Edelweiss [430933893]；Golf [430933910]；Grands Mélèzes [430933914]；Aigle [431040284]；Charmettoger [431040285]；Liaison Grizzly [431040288]；La Forêt [436944759]；Ours [436944760]；Grand Col [438036084]；Refuge [438036091]；Arandelières [438141173]；Col de la Chal [438141176]；Vallée de l'Arc [438141180]；Aiguille Rouge [438166569]；Aiguille Rouge [438166570]；Arandelières [438166572]；(无名) [438166573]；Lys [438166582]；Marmottes [438166583]；Plagnettes [438166584]；(无名) [438166585]；Plan-Vert [438166586]；Plan-Vert [438166587]；Plan [438166588]；Réservoir [438166589]；(无名) [570474825]；Aiguille Rouge [612010235]；Esselet [628020823]；Clapet [819153495]；Stade de Slalom [821729126]；Ourson [821729127]；Morey [821729130]；Morey [821729131]；Myrtilles [821735353]；Myrtilles [821735354]；Myrtilles [821735356]；Myrtilles [821735357]；Barmont [821735358]；Rhodos [821735359]；(无名) [821735360]；Belette [821735362]；Morey [822083668]；Stade de Slalom [822086043]；Espace débutant Club Med [931397056]；Espace débutant Club Med [931397057]；Clocheret [1084242296]；Clocheret [1084242297]；Clocheret [1084242298]；Bosses [1149904574]；(无名) [1158635341]；Marmottes [1225518433]；(无名) [1227214725]；(无名) [1227436379]；(无名) [1233515676]；(无名) [1233515677]；Col des Frettes [1267479436]；Aigle [1310849258]；(无名) [1460352759]；(无名) [1460352762]；(无名) [1460505482]

### piste:abandoned=yes 已废弃雪道：6

Deux-Têtes [156821267]；Violettes [220758947]；Varet [222285535]；Tommelet [243173641]；Violettes [255697307]；Violettes [1550317203]

### 非载客索道 aerialway=station：16

(无名) [225825470]；(无名) [225825472]；(无名) [555763263]；(无名) [931397058]；(无名) [931397059]；(无名) [931397060]；(无名) [931397062]；(无名) [931397063]；(无名) [931397066]；(无名) [931397069]；(无名) [931397070]；Catex [1149732639]；Catex de l'Aiguille Grive [1150433858]；Catex des Frettes [1150711145]；Catex des Dents du peigne [1150711146]；Catex [1150961550]

### 非载客索道 aerialway=yes：1

(无名) [1030114706]

### 非载客索道 aerialway=zip_line：1

La Tyrolienne [1044571988]

### 非载客索道 aerialway=goods：7

catex [1143561453]；(无名) [1150161329]；Catex de l'Aiguille Grive [1150433859]；(无名) [1150711144]；catex [1194472876]；(无名) [1201464678]；(无名) [1361150093]

### 首尾相接的闭合线：1

(无名) [1227204202]

### 缆索铁路的会车岔线 / 站内短轨：2

Funiculaire 1 [173434124]；Funiculaire 1 [971341091]

### 缆车方向 DEM 无法确认（高差 < 3 m）：3

Plan Vert [367871549]；(无名) [1080049565]；(无名) [1253287509]

### 雪道方向无法确认（平或微上坡，且上下游不支持）：3

Rhonaz [819371486]：0 m；(无名) [972045672]：0 m；(无名) [1081323847]：1 m

### 岔口间净爬升 > 6 m 的雪道段：2

Renard [971113612]：+18 m；Clapet [1084242295]：+8 m

## 7. 未连接的断头（保持断开，不补线）

| 位置 | 最近 m | 最近的雪道 |
|---|---|---|
| finish Droset [49802722] natur z=1839 | 37 | (无名) [1251048971] |
| finish (无名) [77819463] unknown z=1848 | 37 | Vers Arc 1800 [263347883] |
| start Bois de Saule [227634404] blue z=1622 | 40 | Mont-Blanc [430166745] |
| start Bois de Saule [1311601678] blue z=1622 | 40 | Mont-Blanc [430166745] |
| finish (无名) [971772426] blue z=1820 | 41 | (无名) [1157734516] |
| finish Pré [1084248521] blue z=1204 | 41 | Lys [1460509244] |
| lift-top (无名) [1201464683] drag_lift z=2147 | 45 | Chalets [583583821] |
| start Traversée 2 [1423221394] blue z=2088 | 46 | Accès Transarc [156260477] |
| finish (无名) [819113268] green z=2120 | 48 | Ours [156542685] |
| finish La Forêt [1080295478] blue z=2120 | 48 | Ours [156542685] |
| lift-top Télévillage [199575254] gondola z=1589 | 49 | Ours [1246822944] |
| lift-top Transarc II [1344604208] gondola z=2536 | 52 | Grand Renard [1080055023] |
| lift-bottom (无名) [1201464682] drag_lift z=2139 | 54 | (无名) [156076319] |
| start (无名) [1344121891] green z=1737 | 55 | Grands Mélèzes [49802720] |
| lift-top Tétras [263347888] drag_lift z=1723 | 56 | Chantel [1151213296] |
| lift-bottom (无名) [1201464683] drag_lift z=2142 | 64 | Chalets [1148317812] |
| start La Forêt [819155499] blue z=2106 | 69 | Myrtilles [156782325] |
| finish Marsupilami [820205610] blue z=1932 | 71 | Grands Mélèzes [49802720] |
| finish (无名) [1081323849] unknown z=2127 | 119 | (无名) [1081323848] |
| finish (无名) [1158903652] blue z=2015 | 209 | (无名) [971778133] |
| finish Violettes [255697305] red z=1587 | 209 | - |
| finish (无名) [1550315510] red z=1311 | 223 | Sollières [126049348] |
| finish Dou de l'Homme [1150161332] black z=2466 | 373 | - |
| finish (无名) [160403654] unknown z=2492 | 556 | - |
| finish (无名) [1131149811] unknown z=2492 | 556 | - |
| lift-bottom Télévillage [199575254] gondola z=1300 | 754 | Ours [1246822944] |
| lift-bottom Funiculaire Les Arcs' Express [15220104] funicular z=808 | 1341 | Bois de Saule [822092036] |

## 8. 对任务书坐标的更正

- **Arc 2000 高山雪碗**：任务书 (45.5685, 6.8295)，改为 (45.5693, 6.8283)，相距 129 m。原坐标在 Varet 下站东南约 150 m、高约 25 m 的坡上，和「Varet 下站门口」这个汇合点对不上，还让 Varet 与 Saint-Jacques 之间绕行约 550 m。改到 Varet 下站前的平雪面。
- **Col de la Chal 观景鞍部**：任务书 (45.5605, 6.811)，改为 (45.5505, 6.811)，相距 1112 m。原坐标落在 Plan-Vert 雪道中段（DEM 2353 m）。OSM 的 Col de la Chal 雪道起点和 Transarc II、Arcabulle、Plagnettes 三部缆车上站都在 45.5505 附近（约 2530 m），看起来是纬度错了一位。
- **Peisey-Vallandry / Vanoise Express 站**：任务书 (45.5558, 6.7652)，改为 (45.5511, 6.7632)，相距 545 m。原坐标是 Vallandry 的 Grizzly / Vallandry 缆车下站。名称里的 Vanoise Express 站在 OSM 中位于 45.5511, 6.7632。汇合点必须和名字指的是同一栋建筑。

**仍未解决，要到现场量**：UCPA 枢纽的 DEM 高程是 1736 m，Arc 1600 枢纽是 1631 m；任务书却说两者步行 420 m、约 7 分钟。请在 UCPA 正门口读一次 GPS 坐标和海拔，再改枢纽坐标与 `minutesBack`。在那之前，上坡方向按 17 分钟计。

## 9. 人工险情标注的依据

- **vallee-de-larc-slip**（15 处）：OSM：该道从 2182 m 落到 1826 m，经过 1950 后只通向 Comborcière / Pré-Saint-Esprit 下站。平缓来自任务书的人工标注；DEM 平均坡度约 14%，所以标 possible 而不是 yes。
- **vallee-de-larc-upper**（15 处）：任务书人工标注；DEM 平均坡度约 11%。
- **col-de-la-chal-ridge**（8 处）：DEM：2455 m → 2450 m，306 m 几乎无落差；位于山脊鞍部。
- **courbaton-flat**（7 处）：OSM：Route de Courbaton 是路名，雪道牌子上的名字是 Bois de Saule（piste:name）。DEM：林道起始 231 m 只落 7 m；全线落到 1215 m，低于 Arc 1600。缆索铁路中途站不在图里，所以图上从那里没有回程。
- **varet-transfer**（1 处）：OSM：Varet 上站到 Aiguille Rouge 下站约 60 m；上站附近接红道 Arandelières。同处也有蓝道 Vallée de l'Arc 3，所以只提醒观景者，不说「只有黑红道」。
- **aiguille-rouge-wind**（1 处）：上行末班来自 liftClosing；大风停运是双评审 Gate 2 要求的提醒，没有统计数据。图上峰顶只有黑道和未压雪道往下。
- **cachette-ridge-backside**（1 处）：DEM：上站约 2162 m，山脊在其东约 600 m（约 2334 m），之后向 1831 m 谷底陡降。任务书写作「上站背面陡降」，但上站本身在山脊西侧，所以改写为与高程相符的说法。
- **comborciere-top-backside**（1 处）：OSM：同名黑道 / 未压雪道与 Malgovert 都从上站附近出发；DEM 上站 2304 m。
- **mont-blanc-crossing**（1 处）：人工换乘：Arpette 末端到 UCPA 上方连接道，约 39 m，横穿 Mont-Blanc 雪道。
