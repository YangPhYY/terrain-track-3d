# 山地 3D 沙盘 + 轨迹叠加 · 制作规则

> 用途：换一片区域时按本文重做，不用重新推导。全部结论来自 `terrain-hd` 的实战（新密小顶山区域）。
> 配套技能：`~/.workbuddy/skills/terrain-track-3d/SKILL.md`（下次说「做另一个区域的 3D 模型」会自动加载）。

---

## 0. 一句话流程

```
准备 GeoJSON（区域轮廓） + KML（轨迹）
   → bootstrap_bbox.py  只从 KML 算外接框，写占位 track.json（新目录必需）
   → 问用户建模范围（贴轨迹 / 包山 / 按轮廓）→ build.py --dry-run 确认窗口
   → build.py           建地形（DEM + 卫星 + 网格）
   → track.py           贴轨迹 + 注入页面 + 出单文件版
   → video.py（可选）
   → 页面调参 → 面板顶部「⬇ 导出 MP4」网页直出（秒级）
   →（需要极高画质 / 无人值守时才走）复制参数 → render_frames.mjs
```

为什么第一步不能省：`build.py` 要读 `track.json` 的经纬度来定窗口，`track.py` 又要读 `mesh.json` 才能贴地。
新目录里两个文件都不存在，直接跑哪一步都会失败——`bootstrap_bbox.py` 就是解这个死循环的。

**铁律：只改生成源（`.py` / `.mjs`），绝不直接改生成出来的 `index.html` / `track.html` / `video.html`。**
每次改完必须重建 + 跑浏览器自检，否则改了会被下次重建覆盖。

---

## 1. 开工前：需要什么

| 输入 | 必需 | 说明 |
|---|---|---|
| 区域轮廓 GeoJSON | **可选** | 只用来在模型上画边界线（蓝=纠偏后 / 橙=原始），**不参与地形、不决定窗口**。不给也能建 |
| 轨迹 KML | **必需** | 两步路 `gx:Track`（带时间戳，WGS84）或奥维 `LineString`（CGCS2000） |
| 网络 | **必需** | 建模要在线拉 DEM 瓦片和卫星瓦片，离线建不了 |
| 天地图 tk | 可选 | 只有要「可对外发布」的合规底图才用；自用剪辑走 Esri |

**环境**（本机已具备，换机要确认）：
- Python：`~/.workbuddy/binaries/python/versions/3.13.12/python3`（Git Bash 里 `python3` 可直接调）
- 依赖：`PIL`（Pillow）
- Node 22（`render_frames.mjs` 用，内置 WebSocket）
- Edge：`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`
- 预览服务：`python3 -m http.server 8766 --directory D:\agent\svg3d\terrain-hd`

---

## 2. 建模窗口：按「轨迹」定，不按「蓝线」定

这是第一版返工最多的地方。蓝线只是地块，最终画面主体是轨迹，窗口必须以轨迹为准。

```python
# build.py 顶部
BUFFER  = 80.0   # 轨迹外接框每边外扩（m）
GRID_M  = 18.0   # 目标格距（m），NX/NY 自动取整
Z_DEM   = 13     # DEM 瓦片层级（Terrarium ≈ 30 m）
Z_SAT   = 16     # 脚本默认；实际重跑用 --z-sat=18
BASE    = -22.0  # 底座厚度（负数向下）
```

- 窗口 = 轨迹 WGS84 外接框 + 每边 80 m，原点平移到轨迹中心。
- 结论数据（本区域）：轨迹 bbox ≈ 662×588 m → 窗口 **821.9×748.3 m**，网格 **46×42**，格距 ≈ 17.9 m，高程 **362.1–588.7 m**，底座 22 m。
- **外扩为什么是 80 m**：小于 60 m 山体侧壁会切到轨迹投影；大于 120 m 主体在画面里变小、轨迹细节丢失。80 m 是「轨迹占屏 60–70%」的甜点。
- 底座别用旧值 `-60`：插画风需要薄侧壁，-60 会形成大块深色悬崖，白底上很脏。

### 2.1 窗口三种口径（开跑前必须和用户确认）

| 口径 | 参数 | 适用 | 本区域结果 |
|---|---|---|---|
| **贴轨迹裁**（默认） | `--box=auto --buffer=80` | 轨迹就是主角，要最大主体 | 821.9×748.3 m，46×42 |
| **包住整座山** | `--buffer=250`（可 150–400 调） | 轨迹只是路过，山体要完整 | 1161.9×1088.3 m，65×60 |
| **按区域轮廓** | `--box=geo --buffer=80` | 要保住整块地（需 GeoJSON） | 1387.5×1066.3 m，77×59 |
| 手填矩形 | `--box=minlon,minlat,maxlon,maxlat`（WGS84） | 山顶范围/人工微调 | 按输入 |

判断依据：**轨迹是否占满画面**。轨迹横跨整片山 → 用 auto；轨迹只走一条沟/一段山脊 → 用 250 或更大，否则模型会窄成一条带子。

### 2.2 先干跑，再真建

```bash
python3 build.py --dry-run --buffer=250      # 只打印窗口，不拉瓦片、不写文件
```

会输出窗口尺寸、网格、格距，以及 **track in window 百分比**。低于 95% 说明有轨迹点在框外被裁掉了，要放大窗口或改 `--box`。

```bash
python3 build.py --box=geo --dry-run         # 按轮廓
python3 build.py --geo="新区域.geojson" --dry-run   # 换一份边界文件
```

---

## 3. 坐标与朝向：两条独立铁律

### 3.1 坐标纠偏（横向错位）

不同来源的坐标系不一样，**判错就是整条轨迹平移几十米**：

| 来源 | 坐标系 | 处理 |
|---|---|---|
| 两步路 KML `gx:Track` | WGS84 | **原样使用，不要纠偏** |
| 奥维 KML `LineString` | CGCS2000（≈WGS84） | 基本等同，不纠偏。文件里会写 `OvCoordType>CGCS2000` |
| DataV / 高德 / 腾讯系导出的 GeoJSON | GCJ02（火星坐标） | **必须 `gcj2wgs()`** |

本工程已跑过两种来源，可作对照：

| 轨迹 | 来源 | 点数 | 处理 | corr / RMSE |
|---|---|---|---|---|
| `山顶人家小顶山环线.kml` | 奥维 LineString，CGCS2000 | 295 | 不纠偏 | 0.9344 / 21.87 m |
| `山顶人家小顶山徐霞客古道环线.kml` | 两步路 `gx:Track`，WGS84 | 285 | 不纠偏 | **0.9806 / 21.59 m** |

地形那份 GeoJSON 走 `gcj2wgs()`、轨迹那份不动，两者才对得上。

判定方法：把 KML 点打在地形上，看 KML 高程与 DEM 高程的相关性 ——
**未纠偏 0.93–0.98；强行纠偏 −0.73 / RMSE 113.56 m**。相关性为负就说明纠错了。
`track.py` 现在每次按当前轨迹实算 corr/RMSE 并写进 `track.json.meta`，换区域先看这个数：
**> 0.9 可信，0.5 以下大概率坐标系错了，负值一定错。**

### 3.2 轴向（整图镜像）

```
x = 东    y = 高程    -z = 北      （右手系）
```

把北映射到 `+z` 会让整个场景变左手系，**俯视时东西镜像**，而且从斜视角看不出来。这是最隐蔽的坑。
所有坐标转换统一走同一个 `to_m()`，不要在别处手写一遍。

---

## 4. 建地形：`build.py`

```bash
cd /d/agent/svg3d/terrain-hd
python3 build.py --sat=esri --z-sat=18        # 正式重建（自用/剪辑，清晰度最高）
python3 build.py --sat=tianditu --z-sat=18    # 合规底图（需 D:\agent\svg3d\tk.txt）
python3 build.py --sat=esri --sat-only        # 只拉贴图自检，不动模型文件
```

**注意**：脚本默认 `Z_SAT=16`，**重跑一定要显式带 `--sat=esri --z-sat=18`**，否则卫星图会退回较糊的层级，而且不会报错。

输出：`mesh.json`（页面数据）、`terrain.stl`、`terrain.glb`（内嵌卫星贴图）、`satellite.jpg`、`index.html`。

### 4.1 网格索引（会造成轨迹悬空/埋地）

顶点按 `i` 外层、`j` 内层追加，索引必须是：

```python
def idx(i, j): return i * (NY + 1) + j
```

写成 `j*(NX+1)+i` 会让轨迹与地表完全错位（本区域实测最大高差 **249 m**）。
`build.py` 里那个同名函数是**未被调用的死代码**，别照抄它。

### 4.2 自检指标

重建后必须看这行输出：

```
elevation=362.1..588.7 m  relief=226.6 m  V=... T=... non_manifold=0
```

`non_manifold` 必须 **0**（水密、无非流形边）。另外 `track.py` 开头有一段强校验，会逐点比对 `x` / `z` / `y` 与网格位置，误差 > 0.1 m 直接 assert 失败——留着，别删。

---

## 5. 贴轨迹：`track.py`

```bash
python3 track.py     # 出 track.json / track_in_model.geojson / track.html / index.html
```

### 5.1 贴地算法（必须按三角面插值）

页面网格是 `(a,b,c)+(a,c,d)` 两个三角形剖分的。用**双线性插值**会在陡坡上产生最高约 **20 m** 偏差，轨迹看着穿进山体或断续。正确做法：

```python
return a + (b-a)*u + (c-b)*v if u >= v else a + (c-d)*u + (d-a)*v
```

`track.py` 和页面 JS 必须用**同一套**公式，否则预览和导出不一致。

### 5.2 高度基准

- `LIFT = 7.0`：贴地后再抬 7 m，只为避免 z-fighting，不是"让轨迹飞起来"。
- **不要直接用 KML/GPS 高程**：GPS 高程与 DEM 有系统偏差，直接用会整条飘。代码里算 `BIAS`（平均差）后只作参考/剖面用，实际 y 走 DEM。
- 页面默认开「自适应离地」，实测平均抬升 2.51 m；配合「贴地假投影」给低角度一个接触线索。**穿透显示（xray）默认必须关**。

### 5.3 框外点处理

「有多少落多少」：框外的点一律丢弃，按 `inside()` + 连续段切分，不相连的段各自成段。起终点标注自动降级为「进入建模区 / 离开建模区」；环线（首尾 < 30 m）只标一次「起 / 终点」。

### 5.4 默认外观（可页面调，这里是出厂值）

```python
TUBE_R = 4.2          # 管半径（m）
TRACK_COLOR = "ff4d1a"  # 主色，6 位 hex 不带 #
HALO_SCALE = 1.8      # 白色包边倍数，0 = 关
```

### 5.5 建管前必须去重（两步路轨迹的高发事故）

两步路 `gx:Track` 是 1 秒一采，站着不动/信号抖动会产生**连续相同坐标**。
`CatmullRomCurve3` 在零长度线段上算切向得到零向量 → `TubeGeometry` 全部顶点 NaN →
**整条轨迹管静默消失，控制台不报错，只剩贴地影带**（表现为「轨迹变成一条深棕色细带」）。

```js
function dedupeSeg(seg){                    // 相邻点 < 0.5 m 视为重复
  const out=[seg[0]];
  for(let i=1;i<seg.length;i++){
    const a=out[out.length-1], b=seg[i];
    if(Math.hypot(b[0]-a[0],b[3]-a[3])>=0.5) out.push(b);
  }
  return out;
}
```

首末距离 < 2.5 m 判为环线 → 去掉末点 + `new THREE.CatmullRomCurve3(pts, true, 'centripetal')`，
`TubeGeometry(..., closed=true)`；否则接缝处会出现反向切向。GLB 导出走同一份逻辑。

**快速验伪**：`trkw=40&trkc=00ff00&trkshadow=0&trkhl=0` 打开——如果这么粗的绿管都看不见，
就是 NaN，不是被地形挡住。

### 5.6 地标模型（如山顶千尺塔）

真实尺度放进大窗口会小到看不见，必须给「尺度」而不是改几何：

- **几何**：程序化六棱台堆叠（`CylinderGeometry(6 段)` 底面贴 y=0，一层层加），不贴照片、不做贴图。
  形制按真实数据：千尺塔七级六角密檐、通高 15 m、底边周长 16 m（六边形外接圆半径 = 边长 2.667 m）；
  九层塔基 → 三级六棱台；每级叠涩 7+5 层 → 三层外挑 + 一层回叠；最后整体 `scale` 归一化到 15 m。
- **落位**：`PEAK_PT = max(mesh["verts"], key=lambda p: p[1])` 注入成 `__PEAK__`（本区域 544.5 m ≈ 官方塔山 544.9 m）；
  再取 8 m 半径内最低 DEM 坐底，陡坡一侧才不悬空。
- **尺度**：真实 15 m 在 1275 m 窗口的 1080 竖屏里只有约 13 px。用滑块 `tg=`（0–8，0=隐藏，默认 3），
  并写进「复制参数」串，渲染脚本直接带 `tg=3` 走同一条 URL。
- **和垂直夸张的关系**：塔挂在 `group` 下会被 `group.scale.y`（默认 1.0）拉长，
  必须 `towerRoot.scale.set(k, k/group.scale.y, k)`，并监听 `ex` 滑块的 `input` 重算。
- **位置微调**：必须有「东移 / 北移」滑块（±200 m，`tdx` / `tdn`，北 = `-z`），改偏移时用 `demAtLocal()` 重采样 8 m 半径最低点，塔才会跟着坡面走；配一个「回到山顶」复位。面板里给一行 `塔位 113.38057°E 34.63050°N` 读数，方便和地图/实拍点核对。
- **GLB**：导出时 `g.add(towerRoot.clone(true))`，与页面同一比例。
- 新状态常量（`const TWR`）**必须声明在 `styleParams()` 之前**，否则页面初始化先调 `styleParams` 会踩 TDZ 白屏（坑 25）。

---

## 6. 页面能力（都已实现，调参即可）

| 模块 | 能力 | 关键参数 |
|---|---|---|
| 底图 | 卫星写实（默认，实际出片用这个）/ 插画沙盘 双模式；风格下拉常驻，随时切回 | `art=sat|art` |
| 沙盘边缘 | 顶面按圆角矩形裁真实地形网格（四角 r 可调）+ 12 m 圆弧唇口 + 侧壁；侧壁配色 `auto` 跟着地图走（卫星按边界逐点取色压暗，插画用调色板边界色），另有 earth/porc/rock/flat/mix 五档手选 | `edge=0|1` `erad=0..400` `etk=0..300` `esch=auto|earth|porc|rock|flat|mix`（面板「沙盘边缘」一行可调，改完自动重载） |
| 接地柔影 | 模型脚下一圈沿真实轮廓的柔灰影（不是日照阴影），卫星模式默认开；插画勾了托盘时自动让位，取消托盘时接上 | `gsh=1`（默认，只有关掉才进参数串 `gsh=0`）；面板「接地柔影」勾选框 |
| 色板 | 秋冬赭褐 / 暖黄土坡 / 灰岩冷调 / 素模石膏 | `pal=autumn|loess|slate|mono` |
| 轨迹 | 粗细、颜色、包边、透明度、离地、自动离地、假投影、穿透 | `trkw/trkc/trkhl/trkhc/trkop/trklift/trkauto/trkshadow/trkx` |
| 途径点 | 画面点选添加（屏幕 18 px 就近吸附，点中弹 toast / 命中环）、改大小/字号/标签/加粗/颜色/标签透视 | `wp/wpsz/wpfs/wplbl/wpb/wpocc` |
| 途径点显隐 | 标题行「显示」总开关一键全隐藏；每行 ◉/◌ 单独开关（关掉的行灰显）。总开关只影响画面，数据和运镜模板照旧；单点开关同时决定运镜用不用它 | `wpshow=0/1`，单点在 `wp=` 串的第三段 |
| 标注点 | KML 航点（「左转沿小路下山」这类）与起终点分开控制 | `mk=0/1`；「起终点标记」走 `ends=0/1` |
| 地标塔 | 山顶示意模型，尺度与位置可调（0=隐藏） | `tg=0..8` `tdx/tdn=±200` |
| 面板 | 左右两侧面板各自收/放：屏边中部的竖条把手，或 `[` 收左、`]` 收右、`H` 一起收放；状态刷新后仍记得 | `localStorage['terrain.panel']`；`video.html` 自动隐藏 |
| 镜头 | 7 滑块精调 + 分镜关键帧 + 播放预览 + 9:16 / 16:9 安全框 | `cam/shots/dur/asp` |
| 导出 | STL / GLB（含轨迹）/ 轨迹 JSON / 复制参数 | 页面按钮 |
| 时长 / 生长速度 | 总时长 **3–600 s**（原 60 s 上限已放开）；轨迹生长 0.5×/1×/2×/3×/4×/铺满 五档 + 手填用时，旁边实时显示「多少秒走完 · 等效倍率 · 片尾到几成」，超出片长变橙。导出提示 >6000 帧时提醒降 fps | `dur/grow/growd`，1× = 全程 6 s |
| 画幅预览 | 16:9 / 9:16 取景框自动避开两侧面板（框内即成品，所见即所得）；画幅行「沉浸」一键收起两侧面板、框用满窗口 | 避让留 14 px；沉浸 = 模拟点两下侧边把手（共用记忆） |
| 标签字号联动 | 基准字号默认 **34 px**（1080p 画布）；**只有相机推近到「放大距离」以内才放大**，且只放最近的 1 个，默认 800 m 起、420 m 到底、上限 3×，中间 smoothstep 过渡；「小窗」按钮按成片占比（100/50/40/33%）出小窗预览，直接看缩完还能不能读 | `wpfs=9..48` `lblk=1..4（0=关闭）` `lbln=1..9` `lbld0/lbld1`（起/止距离 m） |
| 方位插值与读数 | 分镜之间的方位按**最短路径**插值（跨 0° 不再倒退一整圈）； 模板刻意整圈（40→400、120→420、330→500）自动打 `abs:1`，原样正向绕； 分镜列表把超 360 的值显示成 `420° (+1圈)`；拖画布 / 滚轮实时回写方位读数，跳帧与套模板后滑块同步到当前画面 | 参数串第 9 段携带 `abs`（老串 8 段仍可读） |
| 视频导出 | **网页直出 MP4**：面板顶部一键导出，本机 GPU 编码，不跑 Node/ffmpeg | `fps` 24/30/60、清晰度 720p/1080p/1440p/4K；尺寸跟「画幅」走 |

### 沙盘边缘（圆角轮廓 + 随图取色）

默认开启（`edge=1, erad=170, etk=0, esch=auto`）：顶面按圆角矩形裁真实地形网格 → 12 m 圆弧唇口 → 竖直侧壁 → 底盖，整体水密。

- **几何**：`clipTop(rad)`（Sutherland–Hodgman × 0.1 m 量化焊接 × 扇形三角化）→ 环点按 `(seg,frac)` 沿同一条路径内缩（不能逐点沿内法线位移，会自交）→ `buildShellGeo()`。
- **实测（r=170 / 厚 0）**：24 278 面、边界 404 边单一闭环、`nonmanifold=0`、`volRatio 0.9553`、`minArea 0.33 m²`。改 `erad=220` 仍水密（边界变 414 边，别把 404 写死成断言）。
- **取色 `esch=auto`**：卫星模式沿边界逐点采 `satellite.jpg`（512 宽降采样 + 环形平滑 ±9 点 + 压向区域均值 62%），再按 sRGB 口径压三段（卫星 0.92/0.76/0.56，插画 0.80/0.62/0.46）；插画模式色源换成调色板边界色；采样失败回退深橄榄。
- **五个坑**：
  1. `let satTex` 必须声明在 `paintShell()` 首次执行之前，否则 `let` 的 TDZ 直接白屏；
  2. `D.uv` 是 `[u,v]` 成对数组，取 uv 必须 `D.uv[vid][k]`；写成 `D.uv[vid*2+k]` 会让裁剪新点 uv = NaN（顶面边缘取错色）；
  3. 采样坐标要 `(u, 1-v)`（`build.py` 写 uv 时已翻转行号）；
  4. 全页只允许一处 `'./satellite.jpg'` 字面量（`make_standalone.py` 有唯一引用断言），采样只能复用 `satTex.image`；
  5. 几何参数是模块级 `const`，**不能热重建**：面板改完走「存本地 → `styleParams()` 拼串 → `location.search` 重载」，别忘了补 `top=1`/`tk=0` 这类不在参数串里的 UI 状态。
- **调试钩子**：`__shellProbe()`（流形/面数/体积比/环长）、`__satProbe()`（采样均值 + 侧壁实际色）、`__hideGrid()`（出图前关 CAD 网格）。

### 接地柔影（卫星写实 / 插画浮岛）

卫星模式没有托盘，模型浮在 `#f4f6f9` 上会「飘」。给脚下一圈沿真实边界的柔灰影，不加托盘：

- **做法**：`BND`（404 点闭环）画进 1024×1492 canvas → 两遍 `ctx.filter='blur(σ)'`（σ = 9 m / 26 m，alpha 0.62 / 0.46）→ `CanvasTexture` → `PlaneGeometry(1663×2423)` 平铺在 `y = base_m − 0.6`。
  窄的一遍给贴边暗带，宽的一遍铺长尾；两遍 alpha 相乘叠加，没有硬边。
- **为什么不用径向渐变**：本区 1346×2106 的长条 + 404 点圆角边界，椭圆/渐变贴图必然露馅；多边形才能贴住轮廓。
- **材质**：`MeshBasicMaterial({transparent, depthWrite:false, toneMapped:false, polygonOffset:-2/-2})`，`opacity` 卫星 0.50 / 插画 0.38（白底更显眼，压轻一点）。
- **挂载**：放进 `group`，y 自动跟 `group.scale.y`(EX0)；`exportGroup()` 只 clone 顶面+侧壁，所以 STL/GLB 里没有这层影。
- **显隐**（`syncShadows()`，唯一判定处）：卫星常开；插画且勾了托盘 → 隐藏（托盘自带硬边影，不能压在白边上）；切片 `etk>0` → 隐藏并让旧的径向 `softShadow` 接管，永远只有一层影。
- **探针**：`__gshProbe()` 返回 `vis/worldY/aC/aEdge/aCorner/featherM`；`aCorner<0.02` 证明画布没把模糊尾巴裁成硬切，`featherM` 是羽化宽度的客观锚点（本区 34 m）。
- **坑**：① 3800 m 处 24-bit 深度精度约 0.86 m，柔影只比底面低 0.6 m，**光靠高差挡不住 z-fighting，必须开 polygonOffset**；② 画布每边外扩 2.4×羽化宽度，否则模糊尾巴撞到画布边就是一条直线；③ 带 `gsh=0` 的链接打开后 `applyArt()` 会把 0 写进 localStorage（和 `art=`/`pal=` 的行为一致），要「只这一次关」就别让它落盘。

### 运镜模板（右侧「镜头控制」下方，点一下即写入分镜表）

| 按钮 | 生成逻辑 | 时长 | 生成条数（本区实测） |
|---|---|---|---|
| 途径点巡礼 | **沿轨迹连续前进**，每次靠近途径点自动放慢（最多 2.2×）并轻微推近（0.9×），末段拉回全览定格 | 点数×1.5（8–20 s）+ 4.2 s | 43 条 / 20.7 s |
| 沿线跟拍 | 机位在轨迹后上方（0.34×对角线、0.20×高），朝前进方向，结尾全览定格 | 14 + 3.8 s | 19 条 |
| 环绕展示 | 匀速绕一圈，az 40→400，首尾同角可接；全程都是全览 | 10 s | 5 条 |
| 高程跟随 | 贴地（0.23×/0.11×）沿轨迹随坡起伏，结尾全览定格 | 16 + 3.8 s | 23 条 |
| 俯冲进场 | 高空 → 起点低角度，再拉回全览定格 | 4.2 + 3.4 s | 6 条 |
| 拉升退场 | 终点低角度 → 全局 | 5.6 s | 4 条 |
| 俯视平面 | el 89°、北朝上（`applyCam` 里 >88.9° 自动换 up=-z），推进后定格 | 4.4 s | 3 条 |
| 单点环绕 | 绕离当前取景中心最近的途径点转一圈，结尾全览定格 | 5 + 3.8 s | 7 条 |

**结尾一律是全览**：除「环绕 / 俯视」本身全程全览外，其它模板都由 `endGlobal()` 追加两帧 ——
沿用末帧方位（不甩镜头）「拉远 + 抬高到 el 34 + 中心 tx/ty/tz」，再定格 `hold` 秒。
用户要的是「无论哪种镜头，最后定格都是 3D 模型全览、不被画幅边框切」。

- 所有模板都靠 `fitR()` 二分求「刚好装下」的距离，**不写死数字**，换区域/换模型尺寸不会跑偏；取景盒用 `DIAG` 比例。
- **取景比例必须按画幅算**：`fitR()` 用 `fitAr()`（16:9→16/9、9:16→9/16、自由→窗口比例），不能直接用 `innerWidth/innerHeight`。
- **取景框要避开面板**：可用宽 = 窗口宽 − 左面板 `rect.right` − 右面板 `innerWidth - rect.left`，再留 14 px 间距。面板收起时 `transform` 把 rect 推到屏幕外，L/R 自动变 0，框跟着放大；用 `MutationObserver` 听 `body` 的 class，等 0.22 s 过渡走完再重算，否则量到的是动画中间值。
  竖屏横向视野只有横屏的 1/3，沿用横屏距离求 r，模型必然左右出框（这也是「竖版模型超出屏幕」的根因）。
- **环绕类要对整圈求距离**：`orbitR()` 取一圈 4 个方位的最大 `fitR`。只按起始方位算，转到「宽边」就会裁角
  （单点环绕原来按 az=90 窄边算，转到 60° 横向差 37%）。
- **要求完整的镜头不能用 `globalFit()`**：它乘 0.86，把 `fitR(margin 0.9)` 放大到 ndc≈1.05（出画），
  只适合初始视角这种允许裁角的场景；环绕 / 全览定格 / 收尾用 `overviewR()`（`allPts()` + margin 0.90）。
- **`allPts()` 要带标签锚点**：只按 8 个角点求距离，贴着模型边缘的地名（「于号村」这类）会正好压在画幅边框上被切。
- **载入分镜要按当前画幅校核**：`normOverview()` 对「取景中心在沙盘内 + r > 0.72×对角线」的机位，
  距离不足就拉到当前画幅的全览距离（**只加不减**，特写和小范围机位不碰）。16:9 写的分镜直接放进 9:16，
  r 只有所需的一半，模型必然左右出框 —— 这是「预览被边框切」的第二个来源。
- **竖屏跟拍要抬远**：9:16 的横向视野只有 16:9 的 1/3，同样的 back/h 只剩一条窄带、上半屏全空白。
  `tourShots()` 里按 `fitAr()<1` 乘 `pf=1.6`（后退）、`ph=2.0`（抬高）。
- **模板帧一律标 `sm:0`（线性插值）**：跟拍 16 段、每段 0.9 s，`smoothstep` 会让每段末速度归零，
  变成「走一下停一下」的顿挫；手调「记录当前画面」的帧不带 `sm`，仍走缓入缓出。
- **顶视要连 `fitR` 的 up 一起换**：`applyCam` 在 el>88.9° 时用 `up=(0,0,-1)`，临时相机不跟着换，
  判定的 roll 就和实际画面差 90°，长条形模型会「算着装下了、实际超框」。
- **巡礼 / 单点环绕读 `readCam()`，不要读 `CAM`**：拖动视角不会回写 `CAM`，
  按 `CAM.az / CAM.tx` 选「离当前视角最近的途径点」会用到上一次的旧位置。
- 跟拍切线必须取「前一点→后一点」，只朝前采样在终点会退化成零向量，机位会跑到正上方（el≈90°）。
- **轨迹生长**：勾选框 + 起/用时（参数 `grow=1&grows=0&growd=4`），靠 `setDrawRange` 切 tube / halo / 影带。
  生长时途径点的球/杆/环与标签按各自里程比例 `t` 一起出现（`WPMESH` + `GROWP`），KML 标注点用 `nearestT()` 折算；
  **环线首尾重合**：`growT()` 把 `t≥0.98` 的末位途径点按 `t=0` 处理，起点标签在动画一开始就出来，不用等整圈画完；
  **相机跟得上生长**：`_growcam.py 8 > _grow_shots.txt` 按生长前沿方位角生成分镜（±0.6 s 圆均值平滑 + 40°/s 限速），
  实测生长末端全程落在画面中心 26% 内；固定角速度的环绕会与轨迹反向，前沿经常出画；
  标签是「display 常开 + opacity 淡入」，所以 `__waypointProbe` 与探针必须把 `opacity=0` 的排除，否则会误判成「未显示/重叠」。
  逐帧渲染页必须 `.lbl{transition:none}`：CSS 过渡走墙上时间，而渲帧是动画时间，否则标签会半透明卡住。逐帧渲染时页面 rAF 循环（PLAY 恒 0）会和 `__setFrame` 抢着改 drawRange 把轨迹抹掉，`video.py` 里置 `window.__frameMode=true` 让 `syncGrow()` 让位。

**镜头默认值**：页面 `fov=44`；分镜默认 5 帧 / 10 s / `fov=58`。

**面板收放的两种实现**：本目录（terrain-hd）是「屏边竖条把手 + `[` `]` `H` + 记忆」，是标准做法；
`qianchita-hd` 里还留着早期那版「顶部胶囊按钮 `隐藏面板` + `H`，两侧同时收」，翻新区域时照本目录的模板改，别再新建第三种。
把手代码只写在 `index.template.html`（CSS `.pHandle` / `#tgL` `#tgR` + 一段普通 `<script>`），`track.py`、`video.py` 不用动；
`video.py` 的 `VIDEO_CSS` 已把 `.pHandle` 和 `.panel` 一起 `display:none`。

**途径点标签**：默认**不透视**——`labelBlocked()` 沿「相机→锚点」按 DEM 采样，地表高过视线就判定被山挡住、直接不画；
再叠一层防拥挤：**按屏幕 x 从左到右**落位（谁在左谁先占位，右边的往右让，不会互相抢同一边）；
候选行只有四档「正上方 → 上移一格 → 正下方 → 下移一格」，每行先居中，撞了就在**同一行**向左/右让开刚好够的距离
（右缘贴对方左缘 / 左缘贴对方右缘，取挪得少的一侧，上限 `1.2×盒宽`），
最后按位移代价取最优——**竖直位移按 4.5 倍计权**，所以宁可横移 200 px 也不往上飘一格（旧做法上移 3 格，近点会飞到半空）。
只要标签被挪过位（`pick.lead > 18.5`，`lead` = 落点到盒边的最近距离）就补一条 **1.5 px 实线 + 4 px 圆点**，
起点取盒子边框上离落点最近的一点（横移过的从侧边角上拉线），颜色取标签自己的 `border-color`（不是文字色，深底白字时白线看不见）。
落点上方默认留 **18 px**，给途径点球留出位置，避免标签压住自己的球。导出 `expDrawLabels()` 用同一套 `lblPlace()` 与引导线（按 `scl` 缩放）。
想看全貌勾「标签透视（被山挡也显示）」，参数 `wpocc=1` 会写进「复制参数」串。

### 画幅裁切（9:16 / 16:9 取景框）

切画幅**不是只画一个虚框**：`applyAspect()` 同时把渲染视口收进框内（`renderer.setViewport/setScissor` + `camera.aspect`），
否则框里看到的是窗口比例取景被遮掉两侧，模型「超出屏幕」，而导出又是真 9:16 —— 预览和成片对不上。

| 项 | 做法 | 说明 |
|---|---|---|
| 视口 | `CUTF={x,y,w,h}`，CSS 语义（y=距顶） | `setViewport` 时翻成 GL 坐标 `innerHeight-y-h` |
| 框外 | 每帧先关 scissor 整屏 `renderer.clear()` 再按 CUTF 画 | 不先清会留上一帧残影 |
| 标签 | `x=CUTF.x+(ndc*0.5+0.5)*CUTF.w`，出画判定也用 CUTF | DOM 标签绝对定位，原来按整窗换算会跑到框外 |
| 切画幅 | 中远景机位 / 分镜按新比例重算 `globalFit` | 特写（r < 旧全局×0.55）保持不动，别把用户要的局部拉远 |
| 视频页 | `window.__frameMode` 时跳过裁切 | 窗口本身就是成片尺寸，再裁一圈出片会带黑边 |
| 视频页画幅 | `ASP` 按**窗口真实比例**校正后再 `normOverview()` | URL 里的 `asp=` 是页面预览用的；拿它算取景，16:9 的分镜在 9:16 里 r 只有一半 |
| 视频页分镜 | 校正必须在 `const VSHOTS = SHOTS…` **之前** | `normOverview()` 会重建数组，晚一步 `VSHOTS` 还指着旧的那份 |
| 标签贴边 | 页面与导出都做 `x=clamp(x, 左边+hw, 右边-hw)`、`y=clamp(y, 顶+14, 底-8)` | 只藏不夹，最外侧的地名会被框线切掉半截 |
| 导出 | `expSize()` 按 `expAr()` 算 W/H | 与预览的 `fitAr()` 同一口径 |

**关键**：调完点「复制参数」，那一串就是视频渲染的唯一输入源，页面预览与 `video.html` 共用同一套 `applyCam / shotAt`，构图一致。
**注意**：开 9:16 遮罩 + 拖播放头看到的才是最终视频构图，直接看全屏窗口会误判。

---

## 7. 出片前：单文件版与视频页

```bash
python3 make_standalone.py   # → index_standalone.html（约 4 MB，file:// 双击可用）
python3 video.py             # → video.html（无 UI、确定性镜头）
```

- **单文件版存在的唯一原因**：`file://` 下浏览器拦截 ES module（CORS origin null），页面会永远停在「正在加载 three.js」。普通 `index.html` 硬开就是这个现象，不是 bug。
- 打包要求：`three.core.js` / `three.module.js` / `OrbitControls` / `STLExporter` / `GLTFExporter` 各放进**独立函数作用域**再内联，否则不同模块的同名内部变量会重复声明报错；卫星图要 base64 内联。
- `video.py` 的 `SHOTS` **不要写死**，从 `track.json` 读（单一数据源），否则页面改了分镜、视频还用旧镜头。

---

## 8. 渲染

**默认走 §8.2 网页直出**：右侧面板顶部「⬇ 导出 MP4」，10 s 1080p60 约 4 s 出片，
构图与页面完全一致。下面的 `render_frames.mjs` 链路只在需要「无人值守批量 / 断点续渲」时用。

```bash
python3 -m http.server 8766 --directory D:\agent\svg3d\terrain-hd   # 先起服务
node render_frames.mjs "" 1080 1920 30 12       # 尺寸 / 帧率 / 时长
FRAME_LIST=0,72,144,204,239 node render_frames.mjs   # 先出 5 张关键帧验构图
TEST_FRAMES=3 node render_frames.mjs                 # 冒烟测试
```

- **先 5 帧确认构图，再全量渲**。全量渲一次十几分钟，构图错了白跑。
- 时长：不传第 6 个参数时自动读 `track_style.json` 的 `dur`（上限 60 s，与页面一致）；传了以传的为准。
- 轨迹样式：`TRACK_STYLE="trkw=8&trkc=ffcc00"` 环境变量优先于 `track_style.json`。
- 断点续渲靠 `frames_*/` 里已有帧，**重渲前必须把旧帧挪走**（项目里 `frames_*_old` 就是这么来的），否则会拼进上一次的画面。
- 竖屏 1080×1920 / 720×1280，24 或 30 fps，输出 H.264 + yuv420p（剪映能直接吃）。

### 8.1 渲染后端与分段（长片必看）

| 后端 | 开关 | 1920×1080 单帧 | 稳定性 |
|---|---|---|---|
| **D3D11 硬件光栅（默认）** | 不用加 | **≈0.35 s** | 1800 帧一口气跑完不降速 |
| SwiftShader 软件渲染 | `RENDER_GPU=0` | ≈2 s，且越跑越慢 | **跑到 100 帧左右标签页必挂**，`CDP timeout: Runtime.evaluate` |

- 软件渲染挂死后重试是死循环：整段从头再渲、渲到同一个位置又挂。先在软件后端上死磕过一轮，5 次重试全废（日志留着 `_render_chunks.log`）。
- 两种后端画面几乎一致（同参数同机位，PSNR 46–48 dB，肉眼只看得出抗锯齿差异），换后端不值得重调构图。
- 长片走 `bash _render_chunks.sh`：默认 300 帧一段、每段新开浏览器、失败重试 6 次，最后自动合成 MP4。
- 分段脚本**不要**逐帧 `stat` 扫目录来决定渲染哪几帧：Windows 上 300 次 `stat` 要 14 s，放到后台 shell 里会直接卡住不动。整段帧号交给 `render_frames.mjs`，它自己的续渲逻辑（`existsSync + size>20000`）会跳过已有帧。


### 8.2 网页直出 MP4（右侧面板顶部「视频导出」）

页面自己把分镜逐帧渲染 → WebCodecs 编 H.264 → `mp4-muxer` 封 MP4，全程在本机浏览器里，
**不需要 http 服务外的任何依赖**（`vendor/mp4-muxer.js` 已内置，单文件版也内联进了 `__THREE_BUNDLE__`）。

| 项 | 做法 | 备注 |
|---|---|---|
| 逐帧驱动 | `shotAt → applyCam → __applyGrowAt`，与 `video.html` 的 `__setFrame` 同源 | 页面预览的构图 = 导出构图 |
| 出帧渲染器 | 单独建一个 `THREE.WebGLRenderer({preserveDrawingBuffer:true})`，不挂 DOM | 主画布不参与，合成器不抢 GPU |
| 标签 | 用 canvas 2D 按 `updateLabels()` 同一套规则（可见性/遮挡/生长/撞车）重画 | DOM 标签在导出时由 `body.exporting` 隐藏，避免重影 |
| 编码 | `VideoEncoder` + `avc1.640028→…→640034` 由低到高试，取第一个 supported | 1080p 落 High 4.0，4K 自动跳 5.1/5.2 |
| 封装 | `Muxer({video:{codec:'avc',…},fastStart:'in-memory'})` | **v5 的 `codec` 只认族名 `'avc'`**，传 `avc1.xxxx` 会直接抛错 |
| 尺寸 | 短边 = 720/1080/1440/2160，长边按当前画幅（16:9 / 9:16 / 窗口比例）算，强制偶数 | 与窗口大小无关，1080p 就是 1920×1080 |
| 实测速度 | 1920×1080@60，600 帧 ≈ **4 s**；4K 约 150 ms/帧 | 比 `render_frames.mjs` 快两个数量级 |

- 导出期间 `window.__exporting=true`：rAF 循环让位，`syncGrow()` 也不再按 `PLAY` 改 drawRange（否则轨迹会被抹回 0）。
- 取消 / 关闭会把 `camera.aspect`、UI、`__exporting` 全部还原；每次导出重建离屏渲染器，结束后 `dispose()+forceContextLoss()`。
- 自检：`node _exp_check.mjs 1920 1080 600 60`（宽 高 帧数 fps，走真实下载 + ffprobe）；
  `T=0.8 node _exp_cmp.mjs` 出页面同帧截图做像素比对；`node _exp_ui.mjs` 验遮罩/取消/关闭。

---

## 9. 踩坑清单（症状 → 根因 → 修法）

| # | 症状 | 根因 | 修法 |
|---|---|---|---|
| 1 | 俯视整图东西镜像 | 北映射到 `+z`，变左手系 | 统一 `-z=North`，走同一个 `to_m()` |
| 2 | 轨迹整条错位/悬空，误差上百米 | 网格索引写成 `j*(NX+1)+i` | `i*(NY+1)+j`，并保留强校验 assert |
| 3 | 轨迹在陡坡穿地、忽隐忽现 | 用双线性插值算地表高度 | 按三角面剖分插值，JS/Python 同一套 |
| 4 | 某些角度看着轨迹腾空 | 低角度 + 白底 + 垂直夸张 + 穿透显示 | 自适应离地(≤3 m) + 假投影 + xray 默认关 |
| 5 | 山体范围不对，轨迹贴边 | 按蓝线（地块）定窗口 | 按轨迹 bbox + 80 m/边 |
| 6 | 卫星图糊 | 默认 `z16`，重跑没带参数 | 显式 `--sat=esri --z-sat=18` |
| 7 | 天地图 418 / 403 | 缺 tk 或 UA / tk 非 32 位 | tk 32 位 + 带浏览器 UA；但成图更糊，自用别选它 |
| 8 | `file://` 双击一直「正在加载」 | ES module 被 CORS 拦 | 用 `index_standalone.html`，或走 http 服务 |
| 9 | 单文件版布局重叠 | 多个模块内联后同名变量冲突 | 各放独立函数作用域；提示条横移避让面板 |
| 10 | 记录的关键帧不是屏幕上的画面 | 记录时读的是滑块缓存 `CAM` | 记录走 `readCam()` 读真实机位，再回写滑块 |
| 11 | 总时长超过 12 s 后加不了镜头 | 改时长时「等比缩放」把末帧永远贴到新末尾 | **只缩不扩**；同刻容差 0.06→0.005 s；时刻框可手填并自动延长 |
| 12 | 页面设 45 s、只渲了 10 s | 渲染脚本写死 `dur<=30` | 上限统一 60 s，未传参时读 `dur` |
| 13 | 面板底部被罗盘盖住 | 两者 `z-index` 相同 | 面板 `z-index` 提到罗盘之上 |
| 14 | 自检打印全 PASS 但退出码 1 | `taskkill /PID <edge> /T /F` 把当前 shell 一起杀了 | 只 `edge.kill('SIGKILL')` |
| 15 | 参数串里 `~` 变成 `%7E` | URLSearchParams 编码 | 正常现象，`unpackShots()` 能解，不用改 |
| 16 | **整条轨迹管消失，只剩一条深色影带，控制台无报错** | 两步路 GPS 高频采样有相邻重复点（本次 285 点里 47 个），`CatmullRomCurve3` 在零长度线段上算出零切向 → `TubeGeometry` 顶点 NaN → 整个 mesh 静默不渲染 | 建曲线前按 **0.5 m 去重**（`dedupeSeg()`），首末重合改 `closed=true` 并去掉末点；GLB 导出走同一份逻辑 |
| 17 | 页面标题出现 `<![CDATA[…]]>` 字面量 | 两步路把 `<name>` 包在 CDATA 里，`html.unescape` 不剥 | `strip_cdata()` 处理 Document 名与 Placemark 名 |
| 18 | 满屏无意义小圆点 | 两步路导出大量无名 `realPoint`，且 `startPoint/endPoint` 与 endpoints 重复 | 只保留有名字的标注，跳过 start/end |
| 19 | 信息栏显示的相关性对不上当前轨迹 | `corr/rmse` 是上一区域硬编码常量 | 每次按当前轨迹实算（KML 高程 vs DEM）；判坐标系时 **corr<0.5 或为负就是纠错了** |
| 20 | 两帧之间镜头突然横扫大半圈 | 方位角按数值线性插值，`268° → 2°` 会走 −266° 而不是 +94° | 把后一帧 az 写成等价角 `+360`（`2 → 362`），**机位完全不变、只改转向**；后续帧同批 +360 保持原速，列表显示用 `azN()` 归一化 |
| 21 | **换区域后渲染出的画面「是另一座山」** | `render_frames.mjs` 的默认 `URL_BASE` 写死 `127.0.0.1:8766`，那是上一个区域的 http 服务；不传第 1 个参数就直接渲了旧工程，画面看着正常、不报错 | 新目录必须把 `URL_BASE` 的端口改成新区域（且 `python3 -m http.server <新端口> --directory <新目录>` 起着），或显式传 `node render_frames.mjs http://127.0.0.1:<端口>/video.html` |
| 22 | 换机位试构图，改 `r` 画面却不变、或几张图字节完全相同 | ①`render_frames` 会跳过已存在的帧（`skipped N`），不删旧帧等于没渲；②`video.py` 里 `VSHOTS = SHOTS.length >= 2 ? SHOTS : __SHOTS__`，**只给 1 个分镜会被整个丢弃**，回落到默认分镜表 | 删掉目标帧再渲；单帧试镜时给两条重复分镜（`A~A`）才能生效；核验用 `__camDebug()`（video.py 已内置）读真实 fov/aspect/距离 |
| 23 | 1920×1080 长片渲到 100 帧上下必挂：`CDP timeout: Page.captureScreenshot` / `Runtime.evaluate`，重试 5 次都在同一位置失败 | SwiftShader 软件渲染跑久了显存/内存膨胀，标签页被拖死并逐渐降速（1.2 s/帧 → 2.5 s/帧） | 默认改 **D3D11 硬件光栅**（`--use-angle=d3d11`，0.35 s/帧）；确要软件渲染时 `RENDER_GPU=0` 且分段压到 40–60 帧 |
| 24 | 分段渲染脚本在后台「启动后没反应」，`[start]` 之后再也不输出 | 脚本里用 `for` + `stat -c%s` 逐帧扫 300 个文件，Windows 上 14 s/段，放到后台 shell 直接卡死 | 别在分段脚本里扫目录，整段帧号交给 `render_frames.mjs` 的断点续渲去跳过 |
| 25 | 加了新控件后整页白屏 / `status` 一直显示加载，控制台报 `Cannot access 'X' before initialization` | 新状态常量（`const TWR` 之类）写在 `styleParams()` 之后，而初始化流程会先调 `styleParams()` → TDZ | 状态变量必须声明在 `styleParams()` **之前**（挨着 `TS` 那组），UI 与几何体再放后面 |
| 27 | 网页导出跑到 ~1 s 就假死：`Runtime.evaluate` 全超时、画面卡住，像编码器挂了 | `drawImage(WebGL canvas)` / `new VideoFrame()` 在 Chrome 里是**异步**的（循环里 R/D/L/V 每项都 0 ms），几百帧 1080p 纹理全排进 GPU 队列（>1 GB），最后 `flush()` 把主线程拖死 | 每帧 `XR.getContext().finish()` 强制同步；出帧渲染器独立成**不挂 DOM 的离屏 renderer**（合成器不再参与） |
| 28 | 编码器 `isConfigSupported` 说支持，`new Muxer()` 却抛 `Unsupported video codec: avc1.640034` | `mp4-muxer` v5 的 `video.codec` 要的是族名 `'avc'/'hevc'/'vp9'/'av1'`；完整串只给 `VideoEncoder.configure` | muxer 传 `'avc'`，编码器另传 `avc1.xxxx` |
| 29 | 导出完自动下载没出现 / 第二次导出不自动落盘 | Chrome 对同一站点连续的「自动下载」会拦截（点遮罩里「下载 MP4」按钮是用户手势，不受影响） | 遮罩保留下载按钮；自动化测试每次换下载目录（`_expdl_<pid>`） |
| 30 | 竖屏 9:16 下模型左右超出画面，导出视频被裁 | `fitR()` 用 `innerWidth/innerHeight`（窗口 16:9）求距离，导出时 `camera.aspect` 是 9/16 | 新增 `fitAr()` 与 `expAr()` 同口径；切画幅时中远景机位 / 分镜按新比例重算 |
| 31 | 环绕转到某个角度，沙盘角被切掉 | 只按起始方位求一次 r；本区模型 822×748，az=90 是窄边、az=60 宽 37% | `orbitR()` 取整圈 4 个方位的最大距离 |
| 32 | 「环绕展示」四角仍轻微出画（自检 corner=7） | `globalFit()` 乘 0.86，把 fitR 的 margin 0.9 放大到 1.047 > 1 | 要求完整的镜头改用 `fitFull()`（margin 0.96 不缩） |
| 33 | 沿线跟拍一顿一顿，像每 0.9 s 停一下 | `shotAt` 每段都套 smoothstep，段末速度归零；跟拍 16 段 / 14 s 正好把脉冲暴露出来 | 模板帧标 `sm:0` 走线性；手调分镜不带 sm，保持原样 |
| 34 | 竖屏预览里标签跑到取景框外 | `updateLabels()` 按 `innerWidth/innerHeight` 算屏幕坐标，没考虑画幅视口 | 用 `CUTF` 映射 + 出画判定；`CUTF=null`（视频页 / 自由比例）时退回整窗 |
| 35 | 每种镜头的最后一帧都是特写/半截，用户要求「结尾定格必须是全览」 | 模板各自收尾，跟拍/跟随停在轨迹末端，俯冲停在落点 | 统一 `endGlobal()`：沿用末帧方位拉远抬高到 el 34 + 中心，再定格 2 s |
| 36 | 16:9 调好的分镜切到 9:16，沙盘左右被边框切掉 | 分镜里的 `r` 是 16:9 算出来的，竖屏视野只有 1/3 | `normOverview()` 载入 / 切画幅时按当前画幅校核，只加不减 |
| 37 | 视频页渲染 9:16，模型左右出框；页面预览却是对的 | 视频页拿 URL 里的 `asp=169` 算 `fitAr()`，窗口其实是 1080×1920 | FRAME_JS 最前面按 `innerWidth/innerHeight` 校正 ASP 再 `normOverview()` |
| 38 | 视频页的结尾全览还是被切 | `const VSHOTS` 在 `normOverview()` 之前捕获，后者重建了 SHOTS 数组，VSHOTS 仍指旧的 | 校正块必须放在 `VSHOTS` 之前 |
| 39 | 视频比页面预览「陡」60%，全览上下被切 | `video.py` 写死 `group.scale.y=1.6`，页面 `ex` 默认 1.0 | 删掉写死值，统一听 `ex=`（要夸张就传 ex=1.6） |
| 40 | **切到「卫星写实」后，画面风格下拉消失，再也切不回插画** | `#artMode` 放在了 `#artOnly` 容器里，而 CSS 有 `body:not(.art) #artOnly{display:none}`，切卫星时连入口一起隐藏；状态还会写进 localStorage，下次打开照样进不去 | 风格下拉移出 `#artOnly`（`#artModeRow`），CSS 选择器补 `#artMode`；切风格这类「模式开关」永远不能放在被它自己隐藏的容器里 |
| 41 | 侧壁上沿出现一条浅色描边 / 竖向条纹 | ①描边：卫星模式顶面走贴图、顶点色不参与渲染，但边界那一圈仍是调色板色，侧壁第一道插值就从它起步；②竖纹：逐点采卫星色不做平滑，地块/道路各走各的 | ①卫星模式把边界环也刷成侧壁色（`BC && !ART`）；②采样先 ±9 点环形平滑，再压向区域均值 62% |
| 42 | 自检脚本报 `CDP timeout: Runtime.evaluate`，页面却早就画完了 | `__expStill()` 返回的是 MB 级 dataURL，`returnByValue` 把它整条塞回 CDP，卫星图一帧 3.4 MB 直接把 30 s 超时吃满（插画模式只有 0.3 MB，所以以前没暴露） | 只把长度/耗时带回来（`window.__expLen`），别把 dataURL 本体经 CDP 传 |
| 40 | 竖屏跟拍只剩一条窄带、上半屏全空 | 跟拍机位按 16:9 视野设计，9:16 横向只有 1/3 | 竖屏时 back/look ×1.6、h ×2.0 |
| 41 | 「拾取」加途径点，有时能加上、有时点半天没反应 | 旧实现用射线精确打 4.2 m 细管：1300 m 窗口里管只有 1–3 px 宽，实测屏幕命中窗口仅 **±3 px**，远视距更窄；鼠标抖一点就 miss | 改成屏幕空间就近吸附：把 `TRKP` 投影到屏幕，`PICK_TOL=18` px 内取最近点。实测各视距命中窗口 ±18–21 px，一致；命中时提示「就近吸附 N px」 |
| 42 | 转完视角后第一次点轨迹必定没反应，得点两次 | `pointerdown` 记下的 `pickDown` 只在 canvas 的 `pointerup` 里清；拖拽时松手落到面板/画布外，canvas 收不到 `pointerup` → 残留坐标让下一次点击的 `moved` 变成几十上百 px，被当拖拽丢掉 | 在 `pointercancel`、window `pointerup`、`blur` 三处都清 `pickDown`；`PICK_MOVE` 放宽到 7 px（DPR 2 的触控板抖动不吃亏） |
| 43 | 开着拾取在左侧面板区域点，一点动静都没有，提示也不变 | 面板是 DOM 覆盖层，`pointerdown` 到不了 canvas；轨迹投影跑到面板后面时既看不见也点不到，用户只会觉得功能坏了 | 进拾取时用 `pickVisibleCount()` 数「左右面板之间」还露出多少采样点，<6 个直接 toast 提示先「聚焦轨迹」；所有点不中/重复点都弹画面内 toast，不再只改面板里的小字 |
| 44 | 点「导出 MP4」立刻弹「导出失败 · Assignment to constant variable.」 | `expDrawLabels()` 里 `const x=(c.v.x*.5+.5)*W;` 之后又 `x=Math.max(hw,Math.min(W-hw,x))` 把贴边标签往里收（避免切字）。只要画面里有标签（起终点 / 途径点 / 塔）就走这段，必抛；无标签的分镜不会触发，所以之前测导出没暴露 | 改成 `let x`。这类 `const` 被重新赋值的静态粗筛很容易漏（同名变量、箭头函数参数一堆干扰），直接用 CDP `Debugger.setPauseOnExceptions('all')` 点一次导出，`Debugger.paused` 的 `callFrames[0].location` 就指到具体行，比猜快 |
| 45 | 开 16:9 后框外压暗失效，一片白；`box-shadow` 的 computed 值明明还在 | `box-shadow: 0 0 0 9999px` 这种超大 spread 在部分显卡 / 无头浏览器下会被整块丢弃（样式在、就是画不出来） | 改用 4 块实心 `.aspMask`（上/下/左/右）在 `applyAspect()` 里按框位置摆；顺带把 `#aspFrame` 改成 `left/top` 显式定位，不再用 `50% + translate(-50%,-50%)` |
| 48 | **标签贴着画面/面板边缘时只剩半截**（右上角那张「古寨墙」被右面板切掉一半），代码却认为它"在框内" | 旧做法是「贴边往里夹」：`x=clamp(VX+hw, VX+VW-hw, x)`。夹回来只保证不被**画幅边框**切，保证了画幅却夹出了两个新问题：①标签脱开落点、在边上飘；②面板是 DOM 覆盖层，夹进 `innerWidth` 内不等于夹出面板外，于是半截压在面板底下 | 改成**压边即隐藏**：算出标签盒（`hwB=offsetWidth/2`、`bh=lblBoxH`），盒子越界就 `display:none`，不再夹。边界 `BX/BW` 在有画幅时用 `CUTF`，自由比例用「两块面板之间」的可见区（`VIEW`，`applyAspect` 里顺带算）；导出 `expDrawLabels` 用 `0..W/H`。自检 `_lbl_check.mjs` 第 10 组逐机位断言"任何可见标签都在框内" |
| 49 | **video.html / 单文件版里标签全部消失**（页面正常） | `applyAspect()` 里用 `panel.getBoundingClientRect()` 算面板占位，视频页的面板是 `display:none`，rect 全是 0 → `innerWidth - left = innerWidth` → 可用宽度被算成 0，标签全被判到界外 | 抽 `panelInsets()`：`rect.width > 0` 才算面板占位，否则当 0；自由比例与画幅两支共用。改完必须**渲染一帧**看标签还在不在（面板检查脚本只测 DOM，抓不到这个） |
| 50 | **镜头绕远路 / 方位过了 0° 还在转、度数却不动**：分镜 350°→10° 时相机反向转 340°（多绕一整圈）；滑块拖到 360 再往回拖也是倒转 | ①`shotAt()` 对 az 直接线性插值，跨 0° 接缝时 350→10 被当成 −340；②方位滑块 `min=0 max=360`，表达不了模板用的 420/500 这类连续值，手动也造不出多转一圈；③`azN()` 把 360 显示成 0、420 显示成 60，看起来像「角度不变」；④没有 `controls.change` 监听，拖画布时面板读数不动 | 插值前把 B 折算到离 A 最近的等价角（`azFold`，d 归到 (−180,180]）；模板序列若含 az<0 或 ≥360，整条打 `abs:1` 跳过折算，并把标记写进参数串第 9 段；列表用 `azTxt()` 显示 `420° (+1圈)`；`syncCamFromView()` 在跳帧/套模板/拖播放头后回写滑块，`controls.change` 里实时回写（`CAM_SYNC_LOCK` 挡掉 applyCam 自己触发的、`PLAYING/__exporting/__frameMode` 时跳过，700 ms 防抖落盘） |
| 26 | 低角度掠视时几个途径点标签叠成一串、糊成一片 | ①标签从不做遮挡判断，山背后的标签照样画出来（透视）；②撞车时循环上移 8×20 px，越撞越往上堆 | `labelBlocked()` 按 DEM 采样判遮挡（默认关透视）；撞车改成 `lblPlace()`：同高度左右让位优先（让位量按撞到的盒子精确算，上限 1.2×盒宽），竖直位移按 4.5 倍计权，实在放不下才上移/下移；挪过位补引导线 + 落点圆点，仍放不下才隐藏 |
| 46 | **导出的 3D 画面叠进剪映小窗后，地名标签完全看不见**（源片里明明有字） | 标签是屏幕空间 DOM，字号固定 12 px。1080p 源片叠成 1/3 宽的小窗后只剩 4 px，等于没有。字号跟着相机推近变大只是「近景更明显」，救不了**整体基准偏小** | 基准字号按成片口径定：**34 px**（小窗里约 11 px）。做三件事——①`label()` 给所有标签写行内 `font-size=WP.fs`；②`updateLabels()` 每帧按相机到取景点距离算门控：`d≥lbld0` 恒等 1×，`d≤lbld1` 取 `lblk`，中间 `smoothstep`；配合 `lbln=1` 只让最近那个吃满（窗口收窄到 1.06×）；**画外标签不参与也不放大**（锚点出框、只靠贴边夹回来的那条，放大只会在边框冒大字，还会把「最近」算错，实测 r=420 时 648 m 的标签比 267 m 的更大）；③`expDrawLabels()` 用同一个 `lblSizeMap()` 逐帧算，网页预览 = 成片。旧存档 `lblv<2` 一律按新默认起（否则沿用 12 px 白改）；`lblv<3` 的存档不读 `near/lbld0/lbld1`，按「只放最近 1 个 + 800/420」重来 |
| 47 | 字号放大后标签互相压住、贴边被切，自检「任意两个标签不重叠」开始报错 | 避让里 `17 px` 行高、`y-=20`、`VY+14` 全是按 12 px 字写的常量，34–102 px 的盒子必然叠 | 高度统一走 `lblBoxH(fs)=fs*1.56+2`（line-height 1.2 + 上下 `.18em` + 边框），撞车判据改成 `abs(Δy) < max(两盒高)`、上移 `bh+4`、贴边收 `VY+bh+2`；`.lbl` 的内边距/圆角必须用 `em`，否则字大字小框不变 |
| 51 | 接地柔影在低机位/斜俯视下偶尔闪一下（z-fighting），或影子边缘出现一条直边 | ①3800 m 视距下 24-bit 深度精度约 0.86 m，柔影只比底面低 0.6 m，光靠高差不够；②画布外扩不足，高斯尾巴被画布边裁断 | ①材质开 `polygonOffset:-2/-2`；②画布每边外扩 2.4×羽化宽度（≥3σ），自检断言 `__gshProbe().aCorner < 0.02` |
| 52 | 带 `?gsh=0` 打开一次，之后再正常打开也没有影子了 | `applyArt()` 在初始化时会整份写 localStorage（`art/pal/base/ex/gsh`），URL 覆盖值顺带落盘 —— 和 `art=sat` 的行为一致 | 这是既定行为不是 bug；要「只这一次关」就把 gsh 从 `applyArt()` 的存档里摘出去，或改完链接后手动勾回来 |


---

## 10. 换区域 Checklist

改之前先备份：`mkdir -p backup_<主题> && cp track.py build.py index.html track.html index_standalone.html video.html track.json backup_<主题>/`

**要改的行**：

| 文件:行 | 常量 | 改成 |
|---|---|---|
| `build.py:8` | `HERE` | 新项目目录（建议 `D:\agent\svg3d\<区域名>`） |
| `build.py:9` | `GEO` | 新区域 GeoJSON 路径 |
| `build.py:17` | `BUFFER` | 一般保持 80；轨迹特别碎可降到 60 |
| `build.py:18` | `GRID_M` | 窗口 > 1.2 km 时提到 22–25，控面数 |
| `build.py:20` | `BASE` | 保持 -22 |
| `track.py:11` | `HERE` | 同上新目录 |
| `track.py:13` | `KML` | 新轨迹 KML 路径 |
| `track.py:14` | `LIFT` | 保持 7.0 |
| `video.py:14` | `HERE` | 同上新目录 |
| `render_frames.mjs:21` | `ROOT` | 同上新目录 |
| `render_frames.mjs:25` | `URL_BASE` 端口 | 改成新区域的 http 端口（旧区域 8766，勿复用） |

`make_standalone.py` 用 `Path(__file__).parent` 定位，**不用改**；`index.template.html` 是页面模板，换区域也不用改。
`_cam_check.mjs` / `_play_check.mjs` / `_diag.mjs` 里的 ROOT 和 URL 是写死的，换目录后要同步改，否则自检跑的是旧项目。
`render_frames.mjs` 的 `URL_BASE` 端口同理（默认 8766 = 旧区域服务），新区域要改端口，否则渲出来是上一座山（踩坑 #21）。

需要一起复制的东西：`build.py` `track.py` `bootstrap_bbox.py` `video.py` `make_standalone.py`
`render_frames.mjs` `index.template.html` `vendor/`（5 个 three.js 文件）`MAKING_RULES.md`。

**顺序不能乱**：`build.py` 读 `track.json` 取轨迹 bbox，`track.py` 读 `mesh.json`。
新目录第一次按这三步走：

```bash
python3 bootstrap_bbox.py --kml "E:\下载\新区域.kml"      # 0) 占位 track.json（只含经纬度）
python3 build.py --sat=esri --z-sat=18                    # 1) 定窗口 + 建地形
python3 track.py                                          # 2) 覆盖成完整 track.json + 贴地
```

`bootstrap_bbox.py` 已用现有 KML 验证：295 点、外接框 662×588 m，与 `track.json` 完全一致。
它只算外接框，不贴地、不纠偏，所以新区域坐标判断仍要按第 3.1 节确认。

**验收顺序**（缺一项就可能带病交付）：
0. **先和用户确认窗口口径**（贴轨迹 / 包山 / 按轮廓），再 `--dry-run` 看尺寸与 `track in window` 是否 100%
1. `build.py` 输出 `non_manifold=0`，窗口尺寸/高程范围合理
2. `track.py` assert 通过，框内轨迹占比打印出来（低于 60% 说明窗口偏了）
3. 浏览器开 `http://127.0.0.1:8766/index.html`：默认视角无镜像、轨迹贴地、无 console 报错
4. 正俯视对照真实地图（`?top=1`）：山脊走向、道路、轨迹形状一致
5. 低角度掠视：轨迹不穿地、不腾空
6. 拖播放头 + 开 9:16：主体不出安全框
7. `index_standalone.html` 双击能开
8. `video.html` 逐帧接口正常（`__setCamera` 可调用）
9. 跑既有自检：`node _cam_check.mjs` / `_play_check.mjs` / `_diag.mjs`（新区域要改脚本里的 `ROOT`/URL）

---

## 11. 设计口径（避免反复返工）

- **风格**：插画沙盘（非绿色调）+ 薄底座 + 白底柔光 + 圆角。用户明确不要绿色山体、不要水面。
- **轨迹**：橙红 `#ff4d1a` + 白包边，粗细 4.2 m 起步；在 800 m 窗口下这个值在 1080 竖屏里约 3–4 px。
- **占比**：轨迹占画面 60–70%，剩余留给山体轮廓和留白。
- **竖直夸张**：保持 1:1（不要为了"好看"拉高），拉了会导致坡度观感失真、轨迹更容易腾空。
- **文案**：不虚构地名，途径点由用户自己加。
