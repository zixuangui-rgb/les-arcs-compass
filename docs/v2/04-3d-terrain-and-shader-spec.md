# V2 · 04 · 三维地形、着色器与相机规格

**阶段**：V2-2
**日期**：2026-12-27
**作者**：Architect B
**状态**：Lookdev 第 2 轮，已按 Gate V2-2 收敛（2026-12-27 03:30 CET）
**上位裁决**：`reviews/v2-gate2-synthesis.md`（最高）、`reviews/v2-gate2-fable.md`、`reviews/v2-gate2-carbon.md`，以及 Gate V2-1 三份
**分工**：颜色、线型、文字以 `03-art-direction-and-ui-minimalism.md` 为准。坐标、烘焙、着色公式、相机、几何与渲染循环以本文为准。安全契约以 `src/engine/router.ts` 为准，本文无权放宽。

**证据标记**

| 标记 | 含义 |
|---|---|
| [数据] | 从本仓库文件直接读出 |
| [DEM] | 用 `data/raw-cache/dem-grid.json`（真实高程，63 m 格距）沿视线取样后手算 |
| [计算] | 由本文公式手算，编码时写成断言 |
| [估算] | 经验估计，必须由脚本或真机测量替换 |
| [样张] | `docs/v2/lookdev/metrics.json` 与同目录第 2 轮样张，由 `render-lookdev-v2.py` 从发布贴图渲染并测量。第 1 轮旧图在 `lookdev/round1/`，**只作存档，不得引用** |

四个机位都已出图并逐项测量。样张来自离线软件渲染器，与 WebGL 是两个渲染器，所以 [样张] 证明的是公式、贴图和构图，不证明抗锯齿、帧时间和手势。

着色参数、空气参数和机位的**唯一数值来源是 `terrain-meta.json` 的 `look` 与 `rig`**。本文抄录的数值若与它不同，以它为准，并当作错误上报。

---

## 0. 裁定

1. **光只算一次，在离线阶段。** 运行时只查表、混色、加空气。
2. **世界是两层网格。** 20 km 核心，外面是 81 km 的真实群峰。四个机位朝向锁死，因此只有东、南两条外缘可能入画，二者都溶进天空。
3. **镜头 32°，四个机位，零旋转。** 缩放是对已验收画面的裁切，不是移动相机，所以缩放永远不会露出新的边缘。
4. **画线的唯一入口是引擎。** 班车没有几何体，想画也画不出来。
5. **7 次绘制调用，落定后 0 fps。**

### 0.1 任务书中不能照写的地方

逐条核对数据和几何后，下列各项按右栏执行。

| # | 任务书 | 核对结果 | 本文规定 |
|---:|---|---|---|
| 1 | 前山山脊落在约 46% | UCPA 78%、红针 24% 与之不可兼得。三者的角度比例由地形决定，改视场角无效 [DEM] | 山脊顶线 **41%**，前肩 Signal des Têtes 44% |
| 2 | 红针刺破 ≥ 20% 的天空 | 峰顶以上确有 24% 天空。但峰尖在 2,750 m 机位也只比身后山体高 **21.2 px** [样张] | 机位锁 2,750 m，再靠空气透视（3.6 节）与岩石（3.5 节）分离 |
| 3 | 后山机位「越过山脊」 | 相机真正越过山脊顶线（a ≈ 2,400）后，Arc 1950 到红针的张角超过 40°，32° 镜头装不下 [DEM] | 相机停在山脊之前，a = 500、3,230 m，与红针峰顶几乎等高。**视线**越过山脊 |
| 4 | Mont Pourri 对比度为红针的 35–48%，用距离雾 | 二者只差 2.7 km。纯距离雾要做到这点，会先把红针抹掉 | 雾锚定在世界坐标上，从红针身后才开始（3.6 节）。硬门槛改为**成片**对比之比 ≤ 0.48 |
| 5 | 512 法线图是 27 m | 20.4 km / 512 = **39.9 m**。27 m 需要 768 图 | 法线图存为 **768²**，每个原生高程样本一个纹素 |
| 6 | 高度图 0.1 m 精度 | 编码精度 0.05 m，但当前脚本为省体积，按 0.83 m 取整 [数据] | 接受 0.83 m。80 m 网格下约为 0.3 px |
| 7 | `+0.35 m` 抬升足以防穿插 | 80 m 网格与真实地形可相差数米，雪道会被埋住 | 雪道贴在**渲染网格**上，不贴 DEM（5.2 节） |
| 8 | 总量 ≤ 650 KB | 实际 637,393 字节 [数据] | 上限 650,000，超出则脚本报错退出（2.6 节） |
| 9 | A 通道存村庄掩码 | A = 0 处，浏览器可能清掉 RGB。**已在图片查看器里看到这一现象** | A 反相存放，永不低于 128（2.5 节） |
| 10 | 四种雪道状态 | 列出的是五种，还缺「两队共用」和默认隐藏 | 共七个枚举值（5.3 节） |
| 11 | 太阳方位 216° 称 WSW | 216° 是西南（SW），WSW 是 247.5° | 数值不变，改称西南 |

---

## 1. 世界坐标与双环地形

### 1.1 坐标系

以 `(45.570° N, 6.815° E)` 为原点的 WGS84 切平面。`x` 向东，`y` 为海拔，`z` 向南。1 单位 = 1 米，垂直夸张**恒为 1.0**。

```text
s = sin(lat)   c = cos(lat)   d = lon − lon0
N(lat) = a / sqrt(1 − e²·s²)          a = 6378137   e² = 0.00669437999014

x =  N·c·sin(d)
z = −( s0·(N0·c0 − N·c·cos(d)) + c0·(1 − e²)·(N·s − N0·s0) )
y =  海拔，直接使用
```

`terrain-meta.json` 的 `projection` 已按此写出 [数据]。运行时**只读这一份参数**，不得另写一套经纬度近似。

- `display.json` 的像素坐标先还原为墨卡托，再转经纬度，最后进入本坐标系。做法与烘焙脚本的 `display_to_geo` 相同。
- `y` 不含地球曲率下沉：14 km 处约 15 m，40 km 处约 0.12 km。远山在那里已溶入天空，可以忽略。

### 1.2 轴线坐标 (a, r)

朝向锁死 143°，因此全文用「沿轴距离 a、右偏距离 r」描述位置，原点是 UCPA。

```text
F = ( sin143°, −cos143° ) = (  0.601815, 0.798636 )     // (x, z)，画面深处
R = ( −F.z,     F.x     ) = ( −0.798636, 0.601815 )     // 画面右方
P(a, r) = UCPA + a·F + r·R          UCPA = ( −1248.4, −3123.2 )
```

| 地点 | 海拔 m | a | r |
|---|---:|---:|---:|
| UCPA 1600 | 1,737 | 0 | 0 |
| Signal des Têtes（前肩） | 2,385 | 1,775 | +24 |
| 前山山脊顶线，轴上 | 约 2,429 | 约 2,400 | 0 |
| Arc 1950 | 2,032 | 3,532 | +23 |
| Arc 2000 | 2,119 | 3,933 | +100 |
| **Aiguille Rouge** | **3,226** | **6,435** | **−9** |
| *Mont Pourri* | 3,779 | 9,083 | +870 |
| Arc 1800 | 1,730 | 1,403 | +2,866 |
| Aiguille Grive | 2,732 | 4,548 | +2,935 |
| Col de la Chal | 2,531 | 4,789 | +2,436 |
| Plan Peisey | 1,596 | 2,488 | +5,376 |
| Villaroger | 1,194 | 3,377 | −3,855 |

山脊顶线取自 63 m 网格。Carbon 用 27 m 瓦片测得 2,423.1 m，两者吻合。

### 1.3 两层网格

| | 核心 Core | 外环 Outer |
|---|---|---|
| 数据源 | z=12，9 张，26.7 m/px | z=10，9 张，约 107 m/px |
| x 范围 | −10,481.82 … 9,939.76 | −37,565.49 … 43,854.49 |
| z 范围 | −8,243.32 … 12,135.36 | −28,498.39 … 53,027.28 |
| 边长 | 20.42 × 20.38 km | 81.4 × 81.5 km |
| 高度图 | 512²，39.9 m/texel | 256²，约 318 m/texel |
| 网格 | 256²，格距 80.1 m，130,050 三角 | 128²，格距约 641 m，挖洞前 32,258 三角 |
| 着色 | 法线 + 掩码，实时混色 | 已烘好的 `outer-shade`，只加空气 |

范围取自 `terrain-meta.json` [数据]。它比瓦片的 20.55 km 略小，因为脚本在瓦片内取了一个轴对齐矩形。

**高度解码**

```ts
// 纹素中心登记：第 i 列 x = minX + (i + 0.5) / N * (maxX − minX)，第 0 行为 minZ（北），flipY = false
ele = encodeMin + (R * 256 + G) / 65535 * (encodeMax - encodeMin);   // core 600–4000，outer 0–5000
```

在 CPU 上解码一次，得到 `Float32Array`，直接写进顶点位置。**着色器不采样高度图**，海拔就是 `vPos.y`。标注、遮挡和雪道贴地共用这份数组。

高度 PNG 必须用自带解码器读取：`DecompressionStream('deflate')` 加五种 PNG 滤波还原。不得经过 `canvas.getImageData`，因为部分浏览器的反指纹功能会给读回的像素加噪，低字节错一位就是一根尖刺。

核心网格有 65,536 个顶点，最大索引 65,535 正好是 WebGL2 的图元重启值，因此**必须用 `Uint32` 索引**。

解码器从 `IHDR` 读颜色类型来定每像素字节数：高度图与法线图是 RGB（`bpp = 3`），掩码图是 RGBA（`bpp = 4`）。多个 `IDAT` 先拼接再解压，Paeth 预测用有符号整数。纹素中心已经登记在 `(i + 0.5) / N`，`vUv` **不再减 `0.5 / N`**。

### 1.4 峰顶必须是顶点

高度图恢复了峰顶，80 m 的网格又会把它削掉：离峰顶最近的顶点最远可差 57 m，而红针一带坡度超过 45°。

```ts
for (const p of meta.peaks) {
  const [i, j] = nearestVertex(p.x, p.z);        // 每轴偏移 ≤ 半格，约 40 m
  position.setXYZ(idx(i, j), p.x, p.y, p.z);
  uv.setXY(idx(i, j), ...uvOf(p.x, p.z));        // UV 同步移动，否则贴图错位
}
```

吸附会把红针西侧的一个三角形拉成 19.7% 的狭长片。所以每个网格单元按**较短的那条 2D 对角线**剖分，不固定方向：

```ts
// 单元四角 a(i,j) b(i+1,j) c(i,j+1) d(i+1,j+1)，距离只算 x、z，在峰顶吸附之后
const split = dist2(a, d) <= dist2(b, c) ? "ad" : "bc";
```

这个函数只写一次，`terrain.ts` 建索引与 `heightfield.ts` 查三角形高度共用。两处各写一份，雪道就会在不同的对角线上穿插。

断言：18 座峰各占一个不同的顶点；改动后没有翻转或零面积的三角形。Grand Rocher 与 Mont de la Gurraz 只相距约 119 m，重点检查这一对。

### 1.5 接缝

1. **烘焙时**，核心最外 900 m 平滑过渡到外环高度。实测边缘高差最大 15.8 m（`rimStepM`）[数据]。
2. **外环挖洞**：删去三个顶点都在核心边界以内 700 m 之外的三角形，保留一圈重叠。
3. **重叠圈下沉**：`y −= 60 · smoothstep(0, 700, 进入核心的深度)`，避免两层互相闪烁。
4. **核心裙边**：四边向下垂 40 m，颜色与边缘顶点相同。
5. **颜色**：核心最外 900 m 的颜色同步过渡到 `outer-shade`。

### 1.6 为什么看不到边 [计算]

桌面 1440 × 900 的水平视场角是 49.3°，视线方位落在 118.3°–167.7°。这个扇区里每条视线都同时向东、向南，所以**西缘和北缘在任何机位都不可能入画**。

| 边界，前山机位 | 离相机 | 地形透过率 T | 看到的 |
|---|---:|---:|---|
| 核心东缘，桌面最左 | 15.3 km | 0.16 | 外环群峰接续，已很淡 |
| 核心南缘，桌面最右 | 18.7 km | 0.04 | 几乎是天色 |
| 外环，桌面最左 | 53.8 km | < 10⁻⁷ | 与天空同色 |
| 外环，桌面最右 | 60.6 km | < 10⁻⁸ | 与天空同色 |

T 由 3.6 节给出。地形的空气色与天空用**同一个函数在同一屏幕高度**取值，所以 T 趋于 0 时 ΔL\* 也趋于 0，满足 ≤ 1.5。外环最远角约 76 km，略超远裁剪面，但那里早已等于天色，裁掉也看不出来。

---

## 2. 离线烘焙

脚本：`scripts/bake-terrain-v2.py`，已按本节定稿并重烘。对齐情况见 7.1 节。

### 2.1 为什么不用实时阴影

| | 实时阴影贴图 | 离线烘焙 |
|---|---|---|
| 20 km 地形，2048 贴图 | 约 10 m/texel，掠射坡面出现条纹 | 在 27 m 源网格上直接求地平线角 |
| 偏移参数 | 小了出条纹，大了影子脱离山脚 | 不需要 |
| 半影 | 多次采样，每帧付费 | 连续解析值 |
| 每帧代价 | 整个地形多画一遍 | 一次纹理采样 |

光永远不变，每帧重算同一个答案没有意义。

### 2.2 峰顶恢复

原始瓦片把 Mont Pourri 削矮约 92 m（Carbon 实测）。对每座峰加一个 C² 紧支撑隆起：

```text
W(ρ) = (1 − ρ)⁴ · (4ρ + 1)，ρ < 1；否则为 0            // Wendland C²
R    = clamp(6·亏量, 200 m, 480 m)
h   += 亏量 · W(d / R) · S(u³)，   u = (真值 − h) / 亏量
```

`S` 在 u ≤ 1 时为恒等，之后平滑饱和，保证邻近像素不会高过峰顶。重采样到 512 后再做一次小半径修正，使**双线性读数**等于测绘高度。

- Aiguille Rouge 固定为 **3,226 m**。OSM 标签是 3,227，在脚本里以显式覆盖记录。
- 已发布的数据：红针 3,226.2，Mont Pourri 3,779.1 [数据]。
- Brèche Poccard 的 DEM 本就高于标注，保持不动。Mont de la Gurraz 读数比标注低 3 m，可以接受。

### 2.3 主光与投影

```text
SUN(az = 216°, el = 25°) = ( −0.53271, 0.42262, 0.73322 )      // 2 月中旬 15:00，西南
```

沿太阳方位步进，取最大遮挡角 `H`，再与三个太阳高度比较，每次比较自带软边：

```text
S = ⅓ · Σ [ 1 − smoothstep(tan(e − 0.75°), tan(e + 0.75°), tan H) ]，  e ∈ {23.5°, 25°, 26.5°}
```

任务书要求的「4 次硬采样」只有五级灰度，在 40 m 纹素上会看出台阶。这里的结果连续，因此以本式为准。半影比真实太阳宽，这是为画面做的选择。

### 2.4 天空可见度

```text
AO = 1/n · Σ cos²(H_k)，   n = 16 个方位，搜索半径 ≥ 2.4 km
```

用 16 个方位，开阔雪碗里就不会出现米字形方向痕迹。

### 2.5 贴图通道

| 文件 | 通道 | 含义 |
|---|---|---|
| `core-height-512.png` | R, G | 16 位海拔 |
| `core-normal-768.png` | R, B | `n.x`、`n.z`，编码 `0.5 + 0.5n` |
| | G | **写 0**。`n.y` 由着色器重建 |
| `core-maps-512.png` | R | 软投影 S，1 = 受光 |
| | G | 天空可见度 AO |
| | B | 森林覆盖率，已减去雪道走廊 |
| | A | 村庄，**反相**：`A = 255 − round(127 · 覆盖率)` |
| `outer-height-256.png` | R, G | 16 位海拔 |
| `outer-shade-256.png` | RGB | 受光后的 sRGB 颜色，不含空气 |

**A 通道的坑**：绝大部分地面没有村庄，A = 0。浏览器一旦按预乘透明度解码，那里的投影、AO 和森林会全部丢失。反相后 A 恒 ≥ 128，同时强制：

```ts
createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
```

PNG 不得带 `iCCP`、`gAMA`、`sRGB` 块。法线与掩码用 `NoColorSpace`，`outer-shade` 用 `SRGBColorSpace`。

**森林与白道**

- 来源：`les-arcs-forests.json`，24,556 个元素，556 条路径，12 个多边形关系。带标签的有 `natural=wood` 246 处、`landuse=forest` 134 处、`landuse=residential` 63 处 [数据]。
- 多边形关系的成员路径往往没有标签，必须经由关系取用。内外环一起按奇偶规则填充，林中空地才会留出来。
- 在 3072² 上栅格化，减去雪道走廊，再缩到 512²。走廊宽 45 m，Natur' 与等级不明的 32 m。
- 45 m 走廊在 40 m 纹素上，最坏会被两列各分走一半，中心覆盖率约 0.44。着色用 **0.60 处的锐利等值线**（3.3 节），走廊无论落在哪里都是干净的白 [计算]。实测：200 个林区雪道中心点里 99% 低于 0.48，比 0.60 还多留了 0.12 的余量 [样张]。
- 林线柔化带 **2,020–2,200 m**，与 `03` 第 1.6 节一致。以 OSM 边界为主，海拔只做柔化。

**村庄**：OSM 居住区多边形。村庄枢纽另补一个半径 55 m 的圆。

### 2.6 体积预算

`public/terrain-v2/*` 合计 **≤ 650,000 字节**，超出则脚本以非零状态退出。

当前合计 **637,393 字节**，余 12,607 字节 [数据]：

| 文件 | 字节 |
|---|---:|
| `core-height-512.png` | 193,865 |
| `core-maps-512.png` | 99,085 |
| `core-normal-768.png` | 309,067 |
| `outer-height-256.png` | 12,375 |
| `outer-shade-256.png` | 14,104 |
| `terrain-meta.json` | 8,897 |

体积靠**按可见性分级取整**守住。每张图分三级：0 = 某个机位或滑动途中看得清，1 = 看得到但在红针身后 3 km 以外的雾里，2 = 永远不入画。

| 量 | 0 级 | 1 级 | 2 级 |
|---|---:|---:|---:|
| 软投影 `SHADOW_STEP` | **6** | 17 | 51 |
| 森林 `FOREST_STEP` | **6** | 15 | 51 |
| 天空可见度 | 8 | 12 | 32 |
| 法线 | 2 | 5 | 24 |

投影与森林的 0 级从 15 降到 6：放大 2.4 倍时，步长 15 会在半影里显出台阶，在林缘显出锯齿。若以后超标，先放宽 1 级和外环，**不得动 0 级**。分级由机位算出，所以改机位必须重烘。

静帧与代码另计：四张 WebP 合计 ≤ 340 KB（6.1 节）。

---

## 3. 着色器

### 3.1 管线约定

| 项 | 规定 |
|---|---|
| 材质 | 全部 `ShaderMaterial`。禁止 Standard、Physical、Phong |
| 色调映射 | `NoToneMapping` |
| 混色 | **线性空间**。最后一步由我们自己的代码编码为 sRGB |
| 高光、环境贴图、实时灯 | 不存在 |
| 精度 | `highp` |
| 抗锯齿 | MSAA，像素比上限 2 |
| 裁剪面 | near 80 m，far 75,000 m，24 位深度。10 km 处分辨率约 0.07 m |

### 3.2 公共块：天空、空气、输出

```glsl
precision highp float;

uniform vec2  uRes;        // 绘制缓冲像素
uniform vec4  uCrop;       // 缩放裁切：构图坐标 = uCrop.xy + s * uCrop.zw
uniform vec2  uHome;       // UCPA (x, z)
uniform vec2  uFwd;        // (0.601815, 0.798636)
uniform float uVeilTop;    // 待机 0.850；路线展开时 0.670
uniform float uVeilFull;   // 待机 0.905；路线展开时 0.725
uniform float uVeilY;      // 该机位底部地面的中位海拔，rig.veilY；滑动时随机位插值

const vec3 SKY_ZENITH  = vec3(.156, .301, .539);   // #6E95C2
const vec3 SKY_HORIZON = vec3(.716, .799, .888);   // #DCE7F2
const vec3 MIST_WARM   = vec3(.863, .823, .745);   // #EFEAE0

// s：构图高度，0 = 顶，1 = 底。停靠点来自 03 第 1.3 节
float composedS() {
  return uCrop.y + (1.0 - gl_FragCoord.y / uRes.y) * uCrop.w;
}
float skyStop(float s) {
  if (s < 0.065) return mix(0.00, 0.28, max(s, 0.0) / 0.065);
  if (s < 0.250) return mix(0.28, 0.66, (s - 0.065) / 0.185);
  return mix(0.66, 1.00, min((s - 0.250) / 0.030, 1.0));
}
vec3 airColor(float s) {
  // 三点平均，消除停靠点处的马赫带
  float t = (skyStop(s - .012) + skyStop(s) + skyStop(s + .012)) / 3.0;
  return mix(mix(SKY_ZENITH, SKY_HORIZON, t), MIST_WARM, smoothstep(0.28, 0.36, s));
}

vec3 applyAir(vec3 c, vec3 wp, float s) {
  float d = distance(cameraPosition, wp);
  float a = dot(wp.xz - uHome, uFwd);

  // 1. 空气透视：全局极淡 + 红针身后的世界锚定项
  float e = max(a - 6500.0, 0.0);
  float T = exp(-d / 45000.0) * exp(-e * e / ((e + 400.0) * 2200.0));

  // 1b. 顶部空气幕：远山伸进文字行时溶入同高度的天色。只在地形上，天空不变
  T *= 1.0 - 0.76 * smoothstep(6500.0, 6900.0, a) * (1.0 - smoothstep(0.098, 0.145, s));
  c = mix(airColor(s), c, T);

  // 2. 谷雾：1,850 m 以下；雪碗内雾顶抬到 2,700 m
  float bowl  = smoothstep(2700.0, 3400.0, a) * (1.0 - smoothstep(5200.0, 6000.0, a));
  float top   = mix(1850.0, 2700.0, bowl);
  float mist  = 0.62 * (1.0 - smoothstep(top - 600.0, top, wp.y))
                     * smoothstep(3500.0, 9500.0, d);
  return mix(c, SKY_HORIZON, mist);
}

// 底部文字雾。加在一切之后，文字永远有亮底。用屏幕高度，不随缩放裁切移动
// 起始线随地面高低浮动 ±2% 屏高，满强度线不动。天空传 y = uVeilY
vec3 applyVeil(vec3 c, float y) {
  float s = 1.0 - gl_FragCoord.y / uRes.y;
  float top = uVeilTop + 0.02 * clamp((y - uVeilY) / 50.0, -1.0, 1.0);
  return mix(c, SKY_HORIZON, 0.94 * smoothstep(top, uVeilFull, s));
}

vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 o = mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // 交错梯度噪声，两次相减得三角分布，±1/255，图案不随帧变化
  vec2 p = gl_FragCoord.xy;
  float n1 = fract(52.9829189 * fract(dot(p,        vec2(.06711056, .00583715))));
  float n2 = fract(52.9829189 * fract(dot(p + 47.0, vec2(.06711056, .00583715))));
  return o + (n1 - n2) / 255.0;
}
```

天空是一个全屏三角形，深度写在远平面，输出 `encode(applyVeil(airColor(composedS()), uVeilY))`。它与地形调用同一个 `airColor`，这是边缘能够消失的全部原因。

### 3.3 核心地形

```glsl
uniform sampler2D uNormal, uMaps, uOuterShade;
in vec3 vPos;  in vec2 vUv;  in vec2 vOuterUv;  in float vRim;   // vRim：到核心边界的距离，m

const vec3 SUN = vec3(-0.53271, 0.42262, 0.73322);

const vec3 SNOW_SUN    = vec3(.965, .913, .807), SNOW_GRAZE   = vec3(.863, .761, .631);
const vec3 SNOW_SKY    = vec3(.347, .456, .672), SNOW_DEEP    = vec3(.159, .238, .479);
const vec3 ROCK_SUN    = vec3(.479, .366, .254), ROCK_SHADE   = vec3(.102, .127, .198);
const vec3 SPRUCE_SUN  = vec3(.061, .114, .089), SPRUCE_SHADE = vec3(.028, .060, .048);
const vec3 OCHRE       = vec3(.578, .153, .044);

struct Light { float direct; float q; float ndl; };

Light lightAt(vec3 N, vec4 m) {
  Light L;
  L.ndl = dot(N, SUN);
  float t = clamp((L.ndl - 0.04) / 0.56, 0.0, 1.0);
  L.q = clamp((m.g - 0.45) / 0.52, 0.0, 1.0);          // 天空可见度，重标定
  L.direct = t * (1.6 - 0.6 * t)                       // 软肩：平地 0.81，满光 1.0
           * m.r                                       // 烘焙软投影
           * (1.0 - 0.16 * (1.0 - L.q));               // 受光面也保留一点沟壑
  return L;
}

// 本项目的光照方程：暖直射 + 冷天光，两项互补，永不过曝
vec3 snowColor(Light L) {
  vec3 uSunColor  = mix(SNOW_GRAZE, SNOW_SUN, smoothstep(0.15, 0.55, L.ndl));
  vec3 uSkyShadow = mix(SNOW_DEEP, SNOW_SKY, L.q);     // skyAO 改变的是蓝的深浅，不是灰度
  return uSunColor * L.direct + uSkyShadow * (1.0 - L.direct);
}

// 等值线：过渡带约 1.5 个屏幕像素。上限防止山脊线处的大导数把整面抹糊
float crisp(float v, float mid, float lo, float hi) {
  float w = clamp(fwidth(v) * 0.75, lo, hi);
  return smoothstep(mid - w, mid + w, v);
}

// 岩石：坡度等值线随海拔移动，见天多的脊先露岩，见天少的沟留雪
float rockLevel(vec3 N, float q, float y) {
  float ny  = N.y - 0.038 * (q - 0.55);
  float mid = mix(0.7413, 0.8141, smoothstep(2500.0, 2950.0, y));   // 38°–46° 带的中点 → 31.5°–35.5° 带的陡端
  mid -= 0.25 * (1.0 - smoothstep(1500.0, 2100.0, y));              // 低处几乎不露岩
  return mid - ny;                                                  // > 0 为岩石
}

void main() {
  vec3 nt = texture(uNormal, vUv).rgb * 2.0 - 1.0;
  vec3 N  = vec3(nt.r, sqrt(max(1.0 - nt.r * nt.r - nt.b * nt.b, 0.02)), nt.b);
  vec4 m  = texture(uMaps, vUv);
  Light L = lightAt(N, m);

  vec3 snow   = snowColor(L);
  float face  = 0.08 * L.direct + 0.92 * crisp(L.direct, 0.70, 0.02, 0.15);   // 岩面两调，断口干净
  vec3 rock   = mix(ROCK_SHADE * mix(0.78, 1.0, L.q), ROCK_SUN, face);
  vec3 spruce = mix(SPRUCE_SHADE * mix(0.85, 1.0, L.q), SPRUCE_SUN, L.direct);

  vec3 c = mix(snow, rock, crisp(rockLevel(N, L.q, vPos.y), 0.0, 0.004, 0.06));
  c = mix(c, spruce, 0.94 * crisp(m.b, 0.60, 0.02, 0.30));

  // 村庄：只染色，不发光
  float village = clamp((1.0 - m.a) * 255.0 / 127.0, 0.0, 1.0);
  c = mix(c, OCHRE * mix(0.55, 1.0, L.direct) + 0.22 * snow, 0.18 * village);

  // 核心边缘过渡到外环颜色
  c = mix(texture(uOuterShade, vOuterUv).rgb, c, smoothstep(0.0, 900.0, vRim));

  outColor = vec4(encode(applyVeil(applyAir(c, vPos, composedS()), vPos.y)), 1.0);
}
```

`fwidth` 必须在任何分支之外求值。外环着色器只有一句不同：`c = texture(uOuterShade, vOuterUv).rgb`。

**与任务书公式的对应**：`uSunColor * directDiffuse * castShadow` 即第一项。`uSkyShadow * skyAO * (1.0 - direct)` 即第二项，但 AO 用来在两档蓝之间选色。若直接相乘，深影会变成又暗又灰的蓝，达不到 `#6F86B8`。

### 3.4 直射项在真实坡面上的取值 [计算]

| 坡面 | n·l | direct | 读感 |
|---|---:|---:|---|
| 平地 | 0.42 | 0.81 | 暖白 |
| 朝镜头 20° | 0.31 | 0.62 | 奶油 |
| 朝镜头 30° | 0.23 | 0.48 | 暖冷各半 |
| 朝镜头 40° | 0.15 | 0.30 | 偏蓝 |
| 朝西南 35° | 0.87 | 1.00 | 最亮 |
| 投影内 | — | 0 | `#6F86B8` 至 `#9FB4D6` |

太阳在画面右前方，朝镜头的坡面正好落在明暗过渡段，体积感由此而来。

### 3.5 岩石校准

红针西坡实测约 36°–46°，东坡约 55°–57° [DEM]。若全山统一用 40°–44°，它朝镜头的一面会有近一半仍是雪，所以高处放宽到 31.5°–35.5°。

锐利等值线只有一个位置，不再是一条宽带。高处取这条带的**陡端 35.5°**：取中点 33.5° 时岩石占 55%，超出上限 [样张]。低处仍取 38°–46° 的中点。

岩面分受光、背光两调，断口在 `direct = 0.70`。红针朝镜头的岩面大多受光，断口设在 0.36 时几乎全是一个颜色，读作泥。

验收：峰顶 600 m 半径内、朝镜头的坡面上，岩石占 **35%–52%**。实测前山 47%，后山 46% [样张]。最终由司令官看图判断它像不像一座岩峰。

不加方向性花岗岩纹理，不加噪声。源数据在 100 m 以下没有真实细节，加了就是伪造。

### 3.6 Mont Pourri 为什么能退后

红针离相机 10.2 km，Mont Pourri 12.9 km。纯距离雾只能让后者略淡一点，两座峰会抢戏。

本文把主要的一项锚定在世界坐标上，从 a = 6,500 m 开始，恰在红针（6,435 m）身后，尺度 2,200：

```text
T_红针   = exp(−10,233 / 45,000) × 1       = 0.797
T_Pourri = exp(−12,940 / 45,000) × 0.361   = 0.271
峰顶之比 = 0.271 / 0.797                    = 0.34
```

**硬门槛是成片画面里的对比度之比 `5b` ≤ 0.48**，前山、后山都要过。它把岩石和光影也算进去，比峰顶透过率之比更接近眼睛看到的。实测前山 **0.472**，后山 **0.331** [样张]。旧规格给峰顶之比设过 0.35 的下限，本轮锁定的雾参数得 0.34，该下限随之作废。

因为锚在世界上，两个机位的峰顶之比相同，滑动时不会忽浓忽淡。这不是物理大气，是 Imhof 式的主次安排，文档里应当如实这样称呼。

### 3.7 谷雾与文字雾

| 位置，前山机位 | 离相机 | 雾量 | 结果 |
|---|---:|---:|---|
| UCPA | 3.9 km | 0.1% | 清晰 |
| 雪碗，Arc 2000 一带 | 7.7 km | 约 49% | 山脊与红针之间出现一层凹下去的空间 |
| Arc 1950，后山机位 | 3.3 km | 0 | 清晰 |

任务书只要求 1,850 m 以下的谷雾。但 Arc 1950 和 2000 都在 2,000 m 以上，按原式前山机位的雪碗里没有雾，「山脊后面还有地方」就读不出来。因此在雪碗范围内把雾顶抬到 2,700 m，执行 Fable 2.4(4)。

**文字雾**：从屏幕高度 0.850 起，0.905 处达到 **0.94**，起始线随地形高度浮动 ±2% 屏高，满强度线不动。实测四机位底部文字行最暗 **L\* = 89.0** [样张]，满足 > 82。UCPA 在 0.78，不受影响。

**顶部空气幕**：a > 6,500 m 的地形在 s < 0.145 处溶入天色，s ≤ 0.098 时满强度 0.76。实测四机位与桌面的顶部文字行最暗 **L\* = 69.3**，全部 ≥ 68 [样张]。界面文字因此不需要、也**不允许**有护边。

路线展开时，`uVeilTop` 与 `uVeilFull` 用 240 ms 过渡到路线值，随后静止。

---

## 4. 相机

### 4.1 共同参数

朝向 143°，`vFOV = 32°`，`near = 80`，`far = 75000`，镜头竖移 **0**，`up = (0, 1, 0)`。俯角已经把构图放到位，不需要移轴。

390 × 844 的水平视场角为 15.1°，1440 × 900 为 49.3°。

**超宽窗口**：宽高比 > 2.15 时，水平视场角钳制在 **≤ 68°**，约在 2.35 处触到上限，此后按 `vFOV = 2·atan(tan 34° / aspect)` 收窄。烘焙只保证 ±36° 以内的地面有完整精度，超出就会露出 2 级方块。除此之外，垂直构图在任何宽高比下都相同。

### 4.2 四个机位

目标点取相机前方水平 10 km 处，因此 `target − position` 的水平分量恒为 `10000·F`，朝向天然锁死。`rig.ts` **只从 `terrain-meta.json` 的 `rig` 读取**，代码里不另抄一份。

| id | a | r | 俯角 | position (x, y, z) | target (tx, ty, tz) |
|---|---:|---:|---:|---|---|
| `front-core` | **−3,787** | 0 | **5.81°** | (−3527.4, **2750**, −6147.7) | (2490.7, 1732.5, 1838.7) |
| `back-bowl` | 500 | 0 | 10.6° | (−947.4, **3230**, −2723.9) | (5070.7, 1358.6, 5262.4) |
| `front-1800` | −2,200 | 2,750 | 5° | (−4768.6, **2600**, −3225.3) | (1249.6, 1725.1, 4761.1) |
| `front-peisey` | −1,450 | 5,200 | 5° | (−6273.9, **2450**, −1151.8) | (−255.7, 1575.1, 6834.5) |

前山在 2,750、2,950、3,200 m 三个高度比较过（`lookdev/compare-front-elevations.png`），锁定 2,750 m：红针高出背景 21.2 px，另两个只有 15 px 和 8 px。

### 4.3 构图落点 [样张，390 × 844]

`y` 从顶部量起，`x` 从左边量起。

**前山 `front-core`**

| 目标 | x | y | 状态 |
|---|---:|---:|---|
| Mont Pourri | 76% | 18% | 可见，已退后，不标名 |
| **Aiguille Rouge** | 50% | **24%** | 可见，压在天空上 |
| 地平线 | — | 32% | |
| 山脊顶线 | 50% | 41% | 可见 |
| Signal des Têtes | 52% | 44% | 可见，前肩 |
| Arc 2000 | 55% | （46%） | **被挡**，余量 −1.92° |
| Arc 1950 | 51% | （49%） | **被挡**，余量 −2.69° |
| **UCPA** | 50% | **78%** | 可见 |

相机低于红针 476 m，满足 Fable C3。画面宽度在 UCPA 处约 1.0 km，红针处约 2.7 km。

**后山 `back-bowl`**

| 目标 | x | y | 状态 |
|---|---:|---:|---|
| Mont Pourri | 89% | 6% | 可见，约 48 px，贴近状态栏 |
| **Aiguille Rouge** | 50% | 17% | 可见，峰尖压在天空上 |
| 地平线 | — | 17% | |
| Arc 2000 | 61% | 72% | 可见 |
| Arc 1950 | 53% | 84% | 可见，**视线余量 +0.54°** |
| 山脊顶线 | 50% | 86% | 前景，托住雪碗 |

三点说明：

- 相机与红针几乎等高，峰尖仍露在天空里，比身后山体高约 14 px。再升高，它就会沉进 Mont Pourri 的山体。
- 27 m 数据复核：Arc 1950 的余量为 **+0.54°**，高于 +0.4° 的门槛 [样张]。
- 第 1 轮的 `cam2`（视场 35°）已否决并归档。各机位视场不统一，滑动时透视会呼吸。**四个机位一律 32°，没有备选。**

**1800 `front-1800`**

| 目标 | x | y | 状态 |
|---|---:|---:|---|
| Aiguille Grive | 61% | 31% | 可见，高出地平线 |
| 地平线 | — | 35% | |
| Roc du Grand Renard | 46% | 35% | 可见 |
| Col de la Chal | 33% | 37% | 可见，余量约 +0.7° |
| **Arc 1800** | 62% | 76% | 可见 |

**Peisey `front-peisey`**

| 目标 | x | y | 状态 |
|---|---:|---:|---|
| 地平线 | — | 35% | |
| 前方林脊，约 1,805 m | 51% | 55% | 可见，松林主体 |
| **Plan Peisey** | 67% | 72% | 可见 |
| Vallandry 缆车下站 | 33% | 79% | 可见 |
| Vanoise Express | 67% → 右缘外 | 72% 起 | 部分可见 |
| Aiguille Rousse | 画外左侧 | — | 手机不可见 |

林脊以上是 Nancroix 山谷对岸的山体。第 2 轮样张确认这里成立：远山层次清楚，没有露边 [样张]。

### 4.4 遮挡清单与截断引线

| 地标 | 前山 | 后山 | 1800 | Peisey |
|---|---|---|---|---|
| Aiguille Rouge | 完整引线 | 完整引线 | 画外 | 画外 |
| Arc 2000 | **截断引线** | 完整引线 | 画外 | 画外 |
| Arc 1950 | 被挡，不标 | 完整引线 | 画外 | 画外 |
| Arc 1800 | `1800 →` | 画外 | 完整引线 | `← 1800` |
| Col de la Chal | 画外 | 画外 | 完整引线 | 画外 |
| Plan Peisey | 画外 | 画外 | `Peisey →` | 完整引线 |
| Villaroger | 画外 | `← Villaroger` | 画外 | 画外 |
| UCPA | 一点赭色，不写字 | 脚下，画外 | `← 1600` | 画外 |
| Mont Pourri | 可见，不标 | 可见，不标 | 画外 | 画外 |

36 格与 27 m 数据逐格一致 [样张]。表中「画外」按手机计。桌面在前山机位能看到 Col de la Chal [样张]，但仍看不到 Arc 1800：它偏 27°，半视场角只有 24.7°。`1800 →` 在桌面同样保留。

**截断算法**：引线从标注竖直落向目标。沿「相机 → 目标」在高度数组上步进，若目标被挡，则对目标正上方的高度二分，找到刚好露出的 `yClear`。引线画到 `yClear` 为止，**终点画一个 5 px 空心圆**（1 px 墨线，圆心在 `yClear`）。目标可见时终点是 3 px 实心点。实心 = 在这里，空心 = 在这道山脊后面。每机位至多 4 条，只在镜头移动或落定时计算。

**名字的高度与护边**（手机，CSS px）

| 机位 | 边缘名字，文字顶边 y | 护边 |
|---|---|---|
| `front-core` | `1800 →` 352（桌面 576） | `Aiguille Rouge` 无；`Arc 2000` 有 |
| `back-bowl` | `← Villaroger` 436 | 三个名字都有 |
| `front-1800` | `← 1600` 444，`Peisey →` 348 | 两个名字都有 |
| `front-peisey` | `← 1800` 380 | `Plan Peisey` 有 |

- 名字整个落在天空上就没有护边。由天空掩码判断，不按名字写死。压在地形上的用 1.5 px 纸白边。
- `back-bowl` 的红针写成单行 `Aiguille Rouge 3 226 m`，引线 12 px，落在顶部文字行之下。
- 边缘名字的高度取「底下没有雪道、没有缆车」的最近位置，数值与机位放在一起，不在运行时搜索。

### 4.5 手势

```text
         back-bowl
        ╱         ╲
  front-core ── front-1800 ── front-peisey
```

`back-bowl` 与 `front-1800` 之间有一条直达边。没有它，从后山到 Peisey 需要三划，违反 Fable C2 的「任意两点 ≤ 两划」。

| 手势 | 行为 |
|---|---|
| 单指横拖 | 手指拖的是山：向左拖，镜头向右滑。松手吸附 |
| 单指纵拖 | 在前山向下拖，把山拉近，滑向后山。向上拖返回 |
| 双指捏合 | 缩放 1.0–2.4 |
| 双指同向纵移 | 俯角微调 −2.0° 至 +1.5°，松手归零 |
| 放大后单指拖 | 在画面内平移，不切换机位 |

- **吸附**：松手时用 `位置 + 速度 × 180 ms` 预测落点，超过 35% 即前往下一机位。
- **过渡**：临界阻尼，`x += (目标 − x) · (1 − exp(−dt / 0.16))`，1.2 s 内必定完成，无回弹，触摸即断。
- **减少动态效果**：改为静帧之间 ≤ 150 ms 淡切。
- **缩放是裁切**：用 `camera.setViewOffset` 取已验收画面的一个子矩形，相机不动。缩放因此不会露边、不会穿山。`uCrop` 同步传入，天空保持连续；底部文字雾按屏幕坐标计算，不随裁切移动。
- **俯角微调**时，四个机位的地平线始终落在画面高度 12%–41% 之间 [计算]，不会出框。
- 不存在任何修改朝向或滚转的代码路径。每帧断言相机右向量等于 `(−0.798636, 0, 0.601815)`，误差 ≤ 10⁻⁴。
- 四条过渡路径都从河谷上方经过。沿每条路径采样 200 点，最低离地 **1,390 m**，门槛 400 m [样张]。

---

## 5. 雪道、缆车与安全绑定

### 5.1 绘制调用

| # | 对象 | 几何 |
|---:|---|---|
| 1 | 核心地形 + 裙边 | 256² |
| 2 | 外环群峰 | 128²，挖洞 |
| 3 | 天空 | 1 个全屏三角形 |
| 4 | 全部线的留白边 | 实例化圆头胶囊 |
| 5 | 全部线的彩色芯 | 同一份实例缓冲，第二个子遍 |
| 6 | 缆车站方点与 `walk_home` 点线 | 实例化四边形 |
| 7 | UCPA 与各村小屋 | 1 个 `InstancedMesh`，共用立方体，实例自带尺寸与颜色 |

合计 **7 次**，断言 < 10。文字与引线是 DOM 加一张 SVG，不进 WebGL。

### 5.2 贴地

雪道总长约 198 km，997 条边 [数据]。

1. 按 ≤ 10 m 重采样。
2. **高度取自渲染网格的三角形**（80 m 网格，1.4 节同一个对角线函数），不取 DEM。
3. 在每条线与三角形边的交点处**补一个顶点**。此后每一小段都严格落在同一平面内，不会穿插。
4. 沿法线抬 0.35 m，再向相机方向偏移深度。

**几何是实例化圆头胶囊，不是连续条带。** 连续条带在急弯处会长出尖刺，在岔口处后画的白边会切断先画的蓝芯。每个 10 m 小段是一个实例，共用一个四边形；圆头让相邻两段自然咬合。

**两个子遍**：先画**全网**的留白边，再画**全网**的彩色芯。这样任何一条线的边都不会盖住另一条线的芯。

固定的裁剪空间偏移不可用：近处够用的值，到 10 km 外会相当于几十米，雪道会从山脊背后透出来。改用固定米数换算：

```glsl
in vec2 aCorner;                       // 四边形角点，−1..1
in vec3 aP0;  in vec3 aP1;             // 实例：小段两端，世界坐标
in vec2 aScreenS;                      // 实例：两端的屏幕弧长，CSS px，镜头落定时写入
in float aGrade;  in float aState;
uniform mat4 uVP;  uniform vec2 uCss;  uniform float uPass;     // 0 = 留白边，1 = 彩色芯
out vec2 vPx;  out float vLen;  out float vS;

void main() {
  vec4 c0 = uVP * vec4(aP0, 1.0), c1 = uVP * vec4(aP1, 1.0);
  vec2 s0 = c0.xy / c0.w * uCss * 0.5, s1 = c1.xy / c1.w * uCss * 0.5;     // CSS px
  float len = length(s1 - s0);
  vec2 dir = len > 1e-3 ? (s1 - s0) / len : vec2(1.0, 0.0);

  bool head = aCorner.x > 0.0;
  vec4 c  = head ? c1 : c0;
  vec3 p  = head ? aP1 : aP0;
  float d = distance(cameraPosition, p);
  float r = corePx(aState, aGrade, d) * 0.5 + (uPass < 0.5 ? rimPx(aState) : 0.0) + 1.0;   // 末尾 1 px 供抗锯齿

  // 屏幕空间展宽，两端各多出一个半径作圆头：白边在任何角度都不会被透视压没
  vec2 off = dir * aCorner.x * r + vec2(-dir.y, dir.x) * aCorner.y * r;
  c.xy += off / (uCss * 0.5) * c.w;

  // 紧凑深度偏移：近处约 2 m，10 km 处约 3.7 m，按真实米数
  vec3 toCam = normalize(cameraPosition - p);
  vec4 b = uVP * vec4(p + toCam * (1.2 + 0.00025 * d), 1.0);
  c.z = b.z / b.w * c.w;

  vPx = vec2(aCorner.x * r + (head ? len : 0.0), aCorner.y * r);           // 片元里求到线段的距离
  vLen = len;
  vS = mix(aScreenS.x, aScreenS.y, clamp(vPx.x / max(len, 1e-3), 0.0, 1.0));
  gl_Position = aState < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : c;               // HIDDEN 移出画面
}
```

小段严格贴在渲染网格的三角形上，所以深度偏移可以这么小。`depthTest` 开，`depthWrite` 关，普通透明混合。禁止叠加混合。

样张渲染器没有三角网格，沿用 6 m + 0.0012·d 的旧偏移。山脊处的遮挡以 WebGL 画面为准，须复看。

### 5.3 状态

| 值 | 状态 | 画法（`03` 第 1.7、3.3、3.4 节） |
|---:|---|---|
| 0 | `HIDDEN` | 不画。**缓冲区初值** |
| 1 | `ACTIVE_A` | 单人路线：等级色，芯 5 px，白边 1.5 px。碰头：松墨 `#1A4D3E` 实心 |
| 2 | `ACTIVE_B` | 仅碰头：赭红 `#B54524`，双边空心 |
| 3 | `ACTIVE_AB` | 两队同段：左半 A，右半 B，外侧白边 |
| 4 | `SAFE_REACHABLE` | 等级色，芯 3 → 1.25 px，有白边 |
| 5 | `TRAP_OR_CLOSED` | 1 px 雪痕 `#9FB4D6`，无白边 |
| 6 | `OVER_LIMIT_TRACE` | 1 px 雪痕，同上。与 5 的差别在点按后的文字 |

- 蓝绿实线，红 16/4 长划，黑 7/3 短划（V2-5 加重）。划线按**规范屏幕弧长 `aScreenS`** 计，单位是 CSS px，沿整条雪道累加，不在小段处归零。只在镜头落定时重算，滑动途中沿用上一次的值，所以不会爬行。
- 有路线时，其余雪道全部退为雪痕。
- 状态变化时按「雪痕与淡缆 → 可滑 → 路线」重排一次实例。这只在用户操作后发生。

### 5.4 白边

```glsl
// 片元。px：到线段的屏幕距离；L：该点烘焙光照，与地形同源
float px     = length(vec2(vPx.x - clamp(vPx.x, 0.0, vLen), vPx.y));
vec3  ink    = GRADE[g] * mix(0.82, 1.0, L.direct);              // 芯受光
vec3  border = mix(vec3(1.0), vec3(.939, .947, .956), L.direct); // 影中 #FFFFFF，光中 #F8F9FA
float edge   = uPass < 0.5 ? core + rim : core;
float alpha  = (1.0 - smoothstep(edge - 0.5, edge + 0.5, px)) * (uPass < 0.5 ? 1.0 : dash(vS, g));
vec3  col    = uPass < 0.5 ? border : ink;
outColor = vec4(encode(applyVeil(applyInkAir(col, vPos, composedS()), vPos.y)), alpha);
```

**芯宽 3.0 → 1.25 px**（3 km → 10 km）。`applyInkAir` 与 `applyAir` 相同，只有一处例外：全局距离雾在 4 km 以内为零，到 10 km 恢复全量。颜料是标记，不是远山。照搬地形的雾，4 km 处的 `#1459B3` 会被冲成石板蓝。实测近处蓝芯中位色 **`#1457AE` 至 `#1959B1`** [样张]。

| 组合 | 对比度 |
|---|---:|
| 蓝芯 `#1459B3` : 深影 `#6F86B8` | 1.86:1，单靠蓝色会消失 |
| 白边 `#FFFFFF` : 深影 | **3.63:1** ✓ |
| 蓝芯 : 白边 | ≥ 6.4:1，处处成立 |

数值引自 `03`，我复算了深影亮度（0.239），结果一致。白边不接受投影，但从不超过纸白，不外溢。它是留白，不是发光。**白边 ≥ 0.75 px 由屏幕空间展宽保证**，与机位无关。缆车使用同一种白边，见 5.5 节。

### 5.5 缆车

- 缆索从 `display.lifts` 取两端点，沿地形剖面加 9 m 求**上凸包**，得到绷紧的折线。平面上永远是直线。
- **颜料**：`#2B3642`，芯宽 1.1 → 0.75 px，两侧各 **0.75 px 纸白留边**，两端各一个 **3 px 墨色方点**。方点只画在真实站点上，缆索被山脊截断处没有。**不画横齿，不画塔架**：OSM 没有塔架数据。
- **对比度**：缆车连同留边，对受光雪、`#6F86B8` 深影、背光松林三种地面，在四种色觉下最差 **3.49:1** [计算]，门槛 3:1。
- **分类**：上站没有已核实回家路的缆车（5.6 节 `classifyLifts`）退为 0.75 px `#9FB4D6` 淡线，无留边，无方点。
- **Vanoise Express 在 `display.json` 里被地图左边界切断**（x ≈ 0.4 px）[数据]。照画会得到一条断在半空的缆索。须从 `les-arcs-overpass.json` 的 way 48061002 取完整走向，若仍不全，末端 300 m 渐隐。
- 它的 `routable` 为 `false`，只作地标，永不进入路线。没有任何规则为它担保，所以也画成淡线。

### 5.6 从引擎到画面

`refusal()` 没有导出，界面不得自己重写一份等级判断。在 `router.ts` 增加只读函数，复用现有的唯一闸门，**不改动任何既有逻辑和 184 项既有测试**。

**为什么引擎的答案不能直接上色。** `computeNoReturnEdgeIds` 逐边回答「从这条边的终点还有没有办法回家」。这对规划路线是对的。但待机画面给每条边上色，颜色承诺的是「这是你能滑的」。`Bois de Saule` 入口那 9 m（`p227634404.1`）终点有一条系统猜出来的 20 m 吸附步行边，引擎因此判它安全，而它唯一的滑行出路是 277 m 陷阱段。所以画面在引擎之上再加两条规则：

```ts
export type PisteClass = 'safe' | 'trap' | 'closed' | 'over_limit' | 'unreachable';

export function classifyPistes(graph: SkiGraph, from: string, o: RouteOptions): Map<string, PisteClass> {
  const ix = indexOf(graph);
  const rules = rulesOf(withAids(o), true);
  const allowed = [...ix.edges.values()].filter((e) => refusal(e, rules) === null);
  const pistes = allowed.filter((e) => e.kind === 'piste');
  const trap = new Set(noReturnIn(ix, o).ids);
  // derived-snap 是导入时猜的步行边，现场看不见，不算出路
  const waysOn = (id: string) => (ix.out.get(id) ?? []).filter((e) => refusal(e, rules) === null && e.connection !== 'derived-snap');
  const metres = (es: SkiEdge[]) => es.reduce((n, e) => n + e.lengthM, 0);

  for (let changed = true; changed; ) {                    // 两条规则一起迭代到不动点
    changed = false;
    for (const e of pistes) {
      if (trap.has(e.id)) continue;
      // 规则 A · 重力闭包：终点的出路全是陷阱雪道
      const next = waysOn(e.to);
      const falls = next.length > 0 && next.every((n) => n.kind === 'piste' && trap.has(n.id));
      // 规则 B · 一块牌子一个承诺：同名雪道超过一半长度是陷阱，整道都算
      const run = closureIdsForEdge(graph, e.id).map((id) => ix.edges.get(id)!);
      if (falls || metres(run.filter((n) => trap.has(n.id))) > metres(run) / 2) { trap.add(e.id); changed = true; }
    }
  }
  const start = resolve(ix, from);
  const reach = start === null ? new Set<string>() : flood(ix, start, rules, 'forward');
  const out = new Map<string, PisteClass>();
  for (const e of ix.edges.values()) {
    if (e.kind !== 'piste') continue;
    const why = refusal(e, rules);
    out.set(e.id, why === 'closed' ? 'closed' : why !== null ? 'over_limit'
      : trap.has(e.id) ? 'trap' : reach.has(e.from) ? 'safe' : 'unreachable');
  }
  return out;
}

/** 'quiet'：上去之后没有已核实的回家路。画淡线，不画方点。 */
export function classifyLifts(graph: SkiGraph, o: RouteOptions, trap: ReadonlySet<string>): Map<string, 'safe' | 'quiet'> {
  const ix = indexOf(graph);
  const rules = rulesOf(withAids(o), true);
  const canGetHome = flood(ix, resolve(ix, HOME_HUB)!, rules, 'backward',
    (e) => !(e.isDownload && !e.closesAtVerified) && !trap.has(e.id));     // 未核实的下行不算回家路
  const out = new Map<string, 'safe' | 'quiet'>();
  for (const e of ix.edges.values())
    if (e.kind === 'lift' && !e.isDownload) out.set(e.id, refusal(e, rules) === null && canGetHome.has(e.to) ? 'safe' : 'quiet');
  return out;
}
```

`unreachable` 与 `over_limit` 同样画成雪痕。任何未覆盖的情况都落到 `HIDDEN`。`closures.ts` 只引用类型，`router.ts` 引用它不会成环。

**实测**（`render-lookdev-v2.py` 用引擎源码的临时副本运行，仓库未改动）[数据]：

- 蓝道上限下，两条规则在引擎的 67 条之外再降级 **7 条，共 226 m**：`Bois de Saule` 9 m 与 49 m、`Tommelet` 23 m、`Premiers Virages` 36 m、`Route des Espagnols` 40 m、`Vallée de l'Arc 1` 54 m、无名段 15 m。没有一条是主雪道。
- 四种上限 × 避开拖牵开关，共 8 种设置：引擎陷阱漏画 0 条，沿可滑雪道下行走进死路 0 处。另有一处短茬 `p1246919974`：11 m 的连接段，落差 6 m，通到 Mont-Blanc 吊椅上站，再走 33 m、爬 8 m 接 `Belvédère`。引擎自己的常数 `NO_RETURN_LOSS_M = 25` 把它归为可以走回去的短茬，照常点亮。
- **`classifyLifts` 必须排除未核实的下行**。直接用引擎的 `canGetHome`，红针大缆车会被判为安全，因为它把「坐缆车下来」也算作回家路，而那一段的末班时刻未核实。
- 蓝道上限下退为淡线的可路由缆车：`Aiguille Rouge`、`Grand Col`、`Lanchettes`。**`Varet` 保持墨线**：它的上站有蓝道 `Vallée de l'Arc 3` 接 `Vallée de l'Arc 2` 回 1600，按数据是能回家的。裁决文字把它与红针并举，但裁决的规则（零硬编码，按 `canGetHome` 判断）给出的是这个结果。若现场认为它不该点亮，应修正图数据，不是加名单。

**路牌文案的闸**（`signpost.ts`）：路线里的雪道段若短于 **120 m**，且它的同名簇超过一半是陷阱，不渲染 `跟蓝牌 {名字}`，改写去向，例如 `滑向 Cachette 下站`。现有的例子是从 `n150558623` 出发时的 `p1311601678.1`。全图逐边跑一条单测：任何路线文案里，都不出现被判为陷阱的雪道名，岔口警告 `勿入 …` 除外。

```ts
/** 场景只能看见这些字段。backup 不在类型里，所以画不出来。 */
type SceneReturn = Pick<ReturnPlan, 'status' | 'primary'>;

const DRAWABLE: ReadonlySet<ReturnPlan['status']> = new Set(['on_time', 'tight', 'walk_home', 'navette']);

function edgesToDraw(plan: SceneReturn): string[] {
  if (!DRAWABLE.has(plan.status) || !plan.primary?.ok) return [];
  return plan.primary.edgeIds.filter((id) => geometry.has(id));
}
```

**班车为什么画不出来**：`geometry` 只由 `display.pistes` 和 `display.lifts` 建立，班车边不在其中。路线到班车站处画一个静止的站点标记，下车后的步行另起。

**`walk_home` 单独生成**：步行边不在 `geometry` 里，会被 `edgesToDraw` 滤掉。由 `sceneAdapter.ts` 从步行边的两个端点另建一条点线，仅限单段 ≤ 500 m，超过就只有文字。

### 5.7 安全不变量

每条都有对应测试，缺一不得合并。

| # | 不变量 | 测试 |
|---:|---|---|
| 1 | `after_dark`、`too_late`、`no_route`、`home`：活动边数为 0 | 对四种状态断言 |
| 2 | `ReturnPlan.backup` 永不画线 | 类型层面不可见，另测 `ski_late` 场景 |
| 3 | `navette` 边没有几何体 | 全部 8 条逐一断言 |
| 4 | `computeNoReturnEdgeIds` 与 5.6 节闭包命中的边，不会是 `SAFE_REACHABLE`；沿可滑雪道下行，总能到达一个有真实出路的节点，或一段不爬升（< 6 m）的吸附步行。落差不足 `NO_RETURN_LOSS_M`（25 m）的短茬除外 | 四种等级 × 避开拖牵开关全扫 |
| 5 | 状态缓冲初值与异常时均为 `HIDDEN` | 注入未知 id |
| 6 | 去往某地的路线若含未核实的下行缆车段，不画 | 红针，蓝道与红道水平 |
| 7 | 等级、关闭或起点改变时，旧线先清空再计算 | 同一帧内断言 |
| 8 | 现有引擎测试原样通过 | CI |
| 9 | `src/` 里没有按名字写死的安全名单 | 代码检查 |
| 10 | 上站没有已核实回家路的缆车，不画墨线与方点 | 红针，蓝道与红道上限 |

第 2 条会改变现状：`src/App.tsx:280` 目前允许在地图上切换到备选路线。v2 里备选只能是一句话。

第 6 条的范围必须写明。59 条缆车边中，只有 **6 条**的关闭时间经过核实 [数据]。若把 Fable S3 套用到所有缆车，全山将没有一条路线可画。因此它只约束「上去之后只能坐缆车下来」的情形，其余路线照画，未核实的时刻由文字标注。

`walk_home` 用点线，不用实线，因为图中步行边只有两个端点，不是真实路径。

不变量 4 允许不爬升的吸附步行，是因为图里大量相邻雪道靠 1–20 m 的吸附边相连。全部禁用，主雪道也会断。

### 5.8 组件边界

```text
index.html                       sos.html（第二个 Vite 入口）
├─ <div id="root">               ├─ 静态 HTML：<a href="tel:+33479078566">、<a href="tel:112">
│    React 应用                   └─ 小脚本：定位、复制、法语卡、WakeLock，全部可缺席
└─ <a href="sos.html">SOS</a>    ← 在 #root 之外，JS 全挂也在
```

```tsx
<AppErrorBoundary fallback={<StillStage />}>        {/* 兜底画面 = 静帧 + SOS 链接 */}
  <App>
    <SosPanel />                                    {/* 应用内面板，不闪屏；渐进增强 */}
    <HomeAction />
    <WebGLErrorBoundary fallback={<StillStage />}>
      <Suspense fallback={<StillStage />}>
        <AlpineScene />                             {/* 懒加载 */}
      </Suspense>
    </WebGLErrorBoundary>
  </App>
</AppErrorBoundary>
```

- **`sos.html` 不引用 `three`、`App` 或路由图。** 把 SOS 放在同一个 React 根里，`App` 抛错时它会一起消失。
- 两个号码在**构建时**从 `display.info` 注入静态 HTML，界面源码里不写死。
- React 接管后，在原位替换 `#root` 之外的那个链接。
- Workbox：`navigateFallbackDenylist: [/\/sos\.html$/]`，否则离线打开会被改写成 `index.html`。`sos.html` 进预缓存。
- 验收：断网、禁用 JS、主包故意抛错，三种情况下两个号码都可拨。
- 仓库目前没有任何 `ErrorBoundary`，需要新建。
- React 的错误边界接不住 WebGL 上下文丢失。须监听 `webglcontextlost`，调用 `preventDefault()`，切到静帧；恢复后重建。
- `StillStage` 上仍有名字、点按和路线文字。没有三维，也能完成回家和求助。
- `useResortState` 与 `app-wiring.test.ts` 须先解除对 v1 组件的反向依赖。这是 V2-3 的**第一笔提交**，纯搬家，既有测试原样通过。

---

## 6. 首帧、循环与性能

### 6.1 静帧

- 四张 WebP：`public/stills-v2/{front-core,back-bowl,front-1800,front-peisey}.webp`。
- **必须由真实 WebGL 场景截取**，不能用 `render-lookdev-v2.py` 的输出。后者是另一个渲染器，抗锯齿和混色都不同，替换时会跳。
- 按 **16:10** 截取，四张合计 ≤ 340 KB。`<StillStage>` 锁死 `height: 100%; width: auto; left: 50%; transform: translateX(-50%)`。
- 垂直构图固定，所以手机、平板、16:10 桌面只是左右裁多裁少，与三维画面 0.0 px 对齐。不得用 `object-fit: cover`，它在宽屏上会改为垂直裁切。
- 比 16:10 更宽的窗口，静帧两侧露出天色底，三维就绪后补齐。
- 首屏静帧用 `<link rel="preload">`。

**现有配置会漏掉它们**：`vite.config.ts` 的 `globPatterns` 没有 `webp`，静帧不会进入离线缓存。改为：

```ts
globPatterns: ['**/*.{js,css,html,svg,png,webp,json,woff2}'],
navigateFallbackDenylist: [/\/sos\.html$/],
```

同时把 `theme_color` 改为天顶色 `#6E95C2`。截图步骤（无头浏览器）进入构建链，V2-3 结束前补上。

### 6.2 按需渲染

```ts
let dirty = false, raf = 0;

export function invalidate() {
  dirty = true;
  if (!raf) raf = requestAnimationFrame(tick);
}

function tick(now: number) {
  raf = 0;
  const moving = rig.step(now);          // 残差 < 0.25 px 时直接落到终点，返回 false
  if (dirty || moving) renderer.render(scene, camera);
  dirty = false;
  if (moving) raf = requestAnimationFrame(tick);
}
```

- 只有四类事件可以调用 `invalidate`：手势、尺寸变化、引擎状态变化、资源就绪。
- 落定后最多再画一帧，**200 ms 内归零**。
- `document.hidden` 时立即停止。
- 禁用 `setAnimationLoop`，代码检查拦截。
- 验收：落定后 5 s 内 `renderer.info.render.frame` 不增加。

### 6.3 预算

| 项 | 上限 |
|---|---|
| 绘制调用 | 7，断言 < 10 |
| 三角形 | ≤ 30 万 |
| 每像素纹理采样，核心地形 | 3 |
| 移动中 GPU 帧时间，目标老机型 | ≤ 10 ms |
| 单帧总时间 | ≤ 16.6 ms |
| 连续 3 帧超标 | 像素比 2 → 1.5，落定后恢复到 2 再画一帧 |

帧时间没有实测，须在真机上取得。目标机型由司令官指定，建议覆盖一台 A13 iPhone 和一台中端 Android。

---

## 7. 交接

### 7.1 烘焙与 Lookdev 脚本的对齐状态

初稿列出的 11 项差异**已全部对齐**：上限 650,000、A 通道反相、法线 G 写 0、线性空间混色、`03` 调色板、`outer-shade` 同公式重烘、森林边缘、16 个 AO 方位、随海拔变化的岩石、世界锚定雾、四个机位加底部文字雾。

Gate V2-2 之后又落地：

| 项 | 位置 | 状态 |
|---|---|---|
| 前山锁 2,750 m，机位导出到 `terrain-meta.json` 的 `rig` | 4.2 节 | 已对齐 |
| 松林、岩石锐利等值线，岩面两调，天空可见度耦合 | 3.3、3.5 节 | 已对齐 |
| 雾 `a > 6500`、尺度 2,200，顶部空气幕，底部雾 0.94 | 3.2、3.6、3.7 节 | 已对齐 |
| 可见区投影与森林步长 6 | 2.6 节 | 已对齐 |
| 缆车留边、方点、分类；重力闭包与过半降级 | 5.5、5.6 节 | 已对齐，脚本无硬编码名单 |
| 空心圆、单行红针、天空上无护边、边缘名字避线 | 4.4 节 | 已对齐 |
| 圆头胶囊、深度偏移、自适应对角线、超宽钳制、`sos.html` | 1.4、4.1、5.2、5.8 节 | **只有规格，待 V2-3 实现**。离线渲染器没有这些部件，样张不构成证据 |

### 7.2 新增模块

| 文件 | 职责 |
|---|---|
| `src/world/frame.ts` | 坐标转换，读 `terrain-meta.json` |
| `src/world/png16.ts` | PNG 解码：按 `IHDR` 取 `bpp`，拼接多 `IDAT`，有符号 Paeth |
| `src/world/heightfield.ts` | 取样、网格三角形高度、视线与引线截断 |
| `src/world/terrain.ts` | 两层网格、裙边、峰顶吸附 |
| `src/world/shaders/*.glsl.ts` | 第 3 节全部着色器 |
| `src/world/lines.ts` | 实例化圆头胶囊、双子遍、屏幕弧长、状态写入 |
| `src/world/rig.ts` | 读 `meta.rig`；机位图、手势、阻尼、裁切缩放、超宽钳制 |
| `src/world/loop.ts` | 按需渲染 |
| `src/world/sceneAdapter.ts` | 引擎结果到状态，5.6 节；`walk_home` 点线 |
| `src/copy/signpost.ts` | 路牌文案；短借道段不报陷阱名 |
| `sos.html` 与 `src/sos/` | 独立求助入口，5.8 节 |

依赖新增 `three` 与 `@types/three`，锁定精确版本，只进入懒加载包。

### 7.3 验收

| # | 检查 | 通过线 |
|---:|---|---|
| 1 | 首屏落点：UCPA、红针 | 78% ± 2%，24% ± 2% |
| 2 | 首屏红针以上全是天空 | ≥ 20% 画面高 |
| 3 | 27 m 数据复核遮挡表 | 与 4.4 节逐格一致 |
| 4 | Arc 1950 在后山机位的余量 | ≥ +0.4° |
| 5 | Mont Pourri 与红针之比，空气单独的作用 | ≤ 0.48 |
| 5b | 同上，成片画面，前山与后山 | **≤ 0.48，硬门槛** |
| 5c | 红针岩石占比，前山与后山 | 35%–52% |
| 6 | 外缘与天空 | ΔL\* ≤ 1.5 |
| 7 | 文字行背景，四机位与桌面，无豁免，界面文字无护边 | 天空行 L\* ≥ 68，底部 L\* > 82 |
| 8 | 走廊中心线上的森林值，取样 200 点 | 95% 以上为 0 |
| 9 | 白边宽度，雪道与缆车 | ≥ 0.75 px |
| 9b | 缆车连同留边对地面，三种地面 × 四种色觉 | ≥ 3:1 |
| 10 | 天空相邻色带 | 肉眼不可见，亮屏暗室检查 |
| 11 | 四机位往返录屏 | 朝向不变 |
| 12 | 落定后渲染帧 | 0 |
| 13 | 断网冷启动 | 静帧、三维、SOS 全部可用 |
| 14 | 5.7 节十条不变量 | 全过 |
| 15 | `terrain-v2/*` | ≤ 650,000 字节 |

以上全过，只说明没有犯错。**好不好看，由司令官看真图决定。**

### 7.4 尚未解决

1. **WebGL 真图还没有。** 今晚通过的是离线样张。V2-3 出图后，四机位加桌面须由司令官再看一次。
2. **岩面的概括程度。** 源高程在 100 m 以下没有真实细节，岩石读作大块剪影。更锋利的岩脊需要更好的高程源，留给 V2-4。
3. **`Varet` 的上站**是否应视为能回家，等现场或人工核实（5.6 节）。
4. **真机帧时间**没有测量。
