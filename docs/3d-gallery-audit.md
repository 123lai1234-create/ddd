# 3D 檢視鑑摩（/3d-gallery）模型稽核與修復

2026-12-06 對 55 隻角色（51 隻監獄角色 ＋ 睡衣四隻 ＋ 6 隻手作物件）的完整稽核、分級與修復記錄。

## 工具

Blender 4.5.17（portable 版，`C:\Users\USER\tools\blender-4.5.17-windows-x64`），全部 headless 執行，結果可重跑：

| 腳本 | 用途 |
|---|---|
| `blender/gallery_audit.py` | 匯入每個 GLB、量測（面數／材質／貼圖／物件數／bbox）、渲染正面與 3/4 視角，輸出 `stats.json` + PNG |
| `blender/gallery_clean.py` | 移除輔助物件後重新匯出 Draco GLB（skin／動畫／貼圖皆保留）並重新量測 |
| `blender/gallery_material_fix.py` | 材質修正：護目鏡鏡片 alpha、色階校正 |
| `blender/gallery_prune.py` | 刪除指定名稱的碎塊／重複配件後重新匯出，rig／skin／動畫不動 |
| `blender/gallery_facing.py` | 用骨架左右手骨骼判定角色正面方向 |

```powershell
$blender = 'C:\Users\USER\tools\blender-4.5.17-windows-x64\blender.exe'
& $blender --background --factory-startup --python blender\gallery_audit.py -- `
    <models_dir> <out_dir> <roster.json>
```

> **評分要看線上實拍，不要看離線渲染。** 離線渲染（自訂燈光）會把貼圖汙漬與過曝放大，
> 分級會失真。本次的分級一律以 model-viewer 實拍為準。

## 分級結果

| 等級 | 隻數 | 角色 | 問題 |
|---|---|---|---|
| D 需重做 | 1 | 哨兵 sentinel | 寫實風格，與其餘 54 隻 chibi 不一致，頭身比與配件都非 chibi 比例 |
| B 輕微瑕疵 | 2 | 晴、化學家 | 晴頭側仍有碎塊；化學家臉卡自繪護目鏡仍略壓眼 |
| C 需修 | 0 | — | — |
| A 可上線 | 52 | 其餘 | — |

肥宅／肥宅2 的黑色面罩是 VR 頭戴、黑社會老大與賭徒是墨鏡、鐵血老兵是面罩 —— 屬角色設定，不是模型缺陷。
**基因怪人 geneFreak 的異色瞳（洋紅＋綠）是原設定**，臉卡原圖 `geneFreak-card-256.png` 就是如此，
不是貼圖缺陷。

## 本次實際修掉的東西

所有修改都保留 rig／skin／21 通道 dance 動畫，發布在 **`gallery-v4`** tag（累計修掉 9 隻）。

1. **晴 qing**：頭上 4 塊 `HairShade` 灰板與 3 片 `Fringe` 面板懸在臉卡正前方，五官被完全遮住。
   刪除這 7 塊碎塊後臉部完整露出（先前另有一輪 `Qing*` 材質色階 ×0.72 修正）。D → B
2. **化學家 chemist**：13 個 3D 護目鏡零件與臉卡完全對不上 —— 單片鏡片 0.34 m 寬（頭寬僅 0.85 m）、
   左眼比右眼低 0.07 m，兩片都蓋住眼睛。移除後藍色大眼睛露出，臉卡自繪的護目鏡保留。C → B
3. **賭徒 gambler**：臉卡已畫好墨鏡，3D 墨鏡卻整組偏左 0.10 m、左右鏡片差 0.05 m 高。移除 5 個零件。B → A
4. **黑社會老大 boss**：臉卡已畫好墨鏡，3D 墨鏡單片 0.40 m 寬、糊住整張臉。移除 5 個零件。B → A
5. **醫官 medic**：臉卡已畫好眼鏡，3D 眼鏡框浮在臉前且與卡面眼鏡不同高。移除 11 個零件。B → A
6. **6 隻手作物件**（椅／鐵櫃／棉被／襪子／罐頭／手電筒）：頁面上的取景值一直是佔位值
   `0m 1.05m 0m` / `orbit 5`，改用實測 bbox 算出的值（誤差 < 2 cm）。

### 第二批：浮空碎塊（第四輪，`gallery-v4`）

7. **狂戰士 berserker**：嘴上多一塊白色方塊 `Grin`；右側還插著一把斧頭，斧刃沒進地面
   z = −0.02 m，整把像長在地上。刪除 `Grin` 與 `AxeR_Blade_L/R`、`AxeR_Gear`、`AxeR_Handle`、
   `AxeR_Rune`、`AxeR_Spike`。剩下的斧頭確實握在左手 —— 手柄下緣 z = 0.375 落在
   `Hand_L` 的 z = 0.245–0.395 內。B → A
8. **礦工 miner**：嘴部一塊白方塊加一條紅邊（`Teeth` + `MouthLower`）、兩頰各一塊矩形鬍子
   （`Moustache_L/R`）。全數刪除。臉上的泥汙是臉卡原設定，不是缺陷。B → A
9. **吸血鬼 vampire**：嘴部一團紅白塊 `SmileOpen`、胸口浮著一塊白板 `ShirtFront`。全數刪除。B → A
10. **鐵血老兵 veteran**：左臉頰浮著一條紅色細長片 `Scar`。刪除後下顎的暗塊經比對是
    **臉卡衣領的投影**（隱藏 `Head` 後即消失），屬 UV 映射問題，不影響五官判讀。B → A

複查後確認**不需修改**、直接升 A 的兩隻：**馬拉松跑者 runner**（胸口白板是號碼布
`Bib` + `BibNum_0–2` + `BibTop`）、**富豪 tycoon**（墨鏡是臉卡自繪，沒有重複的 3D 配件）。

## 五個必須記錄的發現

### 1. 這批模型最普遍的缺陷是「3D 配件與臉卡重複」，不是貼圖品質

頭部是用一張 2D 臉卡投影（material `CardProj` / `FaceBlend`，FLAT 投影 + head 的 UV）貼上去的，
臉卡本身已經畫好墨鏡、護目鏡、五官。但部分模型額外做了一份 3D 配件放在臉前，兩者尺寸與位置
對不上，就變成糊住五官的色塊。逐一比對「有／無 3D 配件」的渲染後確認，
**55 隻模型中有臉卡投影的 46 隻**只有下列四隻有此問題：chemist、gambler、boss、medic。
（chef 是廚具場景、diver 是潛水裝具、sentinel 的頭部網格名為 `Face`、10 隻手作物件與睡衣四隻沒有頭部，
皆不適用此檢查。）修法一律是**刪掉 3D 那份，保留臉卡**，而不是去微調 3D 配件的位置。

同理，晴 qing 的 4 塊 `HairShade` ＋ 3 片 `Fringe` 也是懸在臉卡前的重複部件，刪掉即可露出五官。
狂戰士的 `Grin`、礦工的 `Teeth` / `MouthLower` / `Moustache_L/R`、吸血鬼的 `SmileOpen` /
`ShirtFront`、鐵血老兵的 `Scar` 則是另一種「浮空碎塊」：形狀與位置都不對應臉卡任何部位，
刪掉後臉卡自己畫的五官就完整了。兩種情況的修法一致 —— **刪掉 3D 那份，保留臉卡**。

### 2. 「模型裡有一顆 2 m 的 Icosphere」是誤判 —— 那是 Blender 匯入器的假體

Blender 的 glTF 匯入器在載入這些模型時，會在場景裡多生出一個 `Icosphere`
（80 面 / 42 頂點 / 半徑 1 m / 無材質），放在名為 **`glTF_not_exported`** 的 collection 裡。
任何 bbox 量測都會被它撐爆。但：

- 解析 GLB 的 JSON：`nodes` / `meshes` / `accessors` 中**沒有**對應的節點或網格，
  檔案裡本來就沒有這顆球（`glb_big.cjs` 量所有 POSITION accessor 的尺寸，最大都 < 1.5 m）。
- three.js / model-viewer 端從來沒有它：model-viewer 的 `getDimensions()` 回傳的就是乾淨 bbox
  （縱火犯 1.245 × 1.6445 × 0.902 m），而且 A/B 實拍「原始檔 vs 重匯出檔」完全一致。

所以「清掉環境球」這個動作對線上畫面沒有任何改變；`v16` / `v17` 的重匯出只是
統一編碼（Draco 6）並去掉一個空的根節點（`CHAR_qing`），視覺與原檔等價。
之後要量 bbox，必須先排除 `glTF_not_exported` collection，或直接用 JSON 層的量測腳本。

### 3. 臉卡貼圖會繞到後腦 —— 別被「背對鏡頭」騙了

臉卡投影到整顆頭上，所以**從背面看也會出現一張左右相反的臉**。chemist 與 gambler 一開始被判定
為「整隻朝向反了」，但實測：

- chemist 的 13 個護目鏡零件是**正面**的（從背面只看得到鏡框從側邊露出一點），
  胸口蝴蝶結也只在正面 → 正面本來就是 −Y，模型沒有轉。
- gambler 的紅領帶與撲克牌同樣只在 −Y 面 → 正面也是 −Y。

而且**旋轉整隻模型去改朝向是無效的**：glTF 的蒙皮公式是
`final = u_meshWorld × (Σ w·u_jointWorld·IBM)`，而蒙皮網格節點是骨架節點的子節點，
骨架的旋轉因此被套了兩次（一次經關節矩陣、一次經網格節點），互相抵消 —— 匯出後朝向完全不變。
實測（把根節點旋轉 180° 再匯出，渲染前後像素差 0.0835，等同原檔）確認這條路走不通。

正確做法是**把問題部件本身修掉**（刪除或重新定位），而不是旋轉模型。

### 4. jsDelivr 對 GitHub CDN 有 50 MB 套件大小上限

超過上限後，位於檔案清單尾端的檔案會回
`403 Package size exceeded the configured limit of 50 MB`（字母越靠後越先被擋）。

`ddd-models` 主分支的樹是 54.6 MB（`models/` 非 dance 版約 25 MB ＋ `models/dance/` 約 28 MB
＋ fish），本來就超過上限；`bomb`／`gourmet`／`veteran` 等尾段檔案在 `@main` 會 403。
（實測：`@v12` 23.4 MB → 全數 200；`@main` 54.6 MB → 尾段 403。）

解法：新增 **`gallery` 分支 / `gallery-v1`～`gallery-v4` tags**，只帶 `models/dance/*.glb`（24.2 MB），
檢視器頁的 42 個 CDN URL 改指這個 ref，實測全數 200。`@v12` 仍作為載入失敗時的備援
（備援是舊的靜態版非 dance 模型，會看到修前的樣子）。

> `ddd-models` 主分支仍為 54.6 MB，`@main` 的尾段檔案在 jsDelivr 仍會 403；
> 若要讓 `@main` 全部可用，需把主分支控制在 50 MB 內（例如移除已被 tag 取代的舊版非 dance 模型）。

## 已驗證的相機慣例（別再用反的）

- **正面角**：model-viewer `θ=0` = 角色正面（Blender 的 −Y 面 = glTF +Z 面）。
  已用 θ=0 / 90 / 180 / 270 四向實拍確認。
- **`getCameraOrbit()` 回報的是「目標角」，不是當前角。** 頁面的 `auto-rotate` 會讓相機持續旋轉，
  凍結旋轉後 `getCameraOrbit()` 仍顯示目標值；截圖前務必明確指定 `cameraOrbit` 並等待，
  否則截到的是轉到一半的畫面（本次有兩次誤判都來自這裡）。
- **取景**：頁面 `frameModel()` 以 `getDimensions()` 計算，與靜態 `target/orbit` 一致（誤差 < 2 cm），
  可安心留用。

### 5. 離線渲染不能拿來判「修好了沒」

渲染的相機、燈光、背景都與線上 model-viewer 不同，貼圖汙漬與過曝會被放大，
分級一律以線上實拍為準。離線渲染只拿來做「有／無 3D 配件」的對照驗證 ——
同一支腳本、同樣設定重跑一次，輸出與既有圖的像素差為 `0.0000`，可用來確認
線上發布的模型與稽核用的渲染是同一個檔案。

## 尚未處理

- **哨兵 sentinel**（唯一 D 級）：寫實風格，需以 `blender-chibi-parametric` 參數化管線重做。
  repo 既有的 skill 已載明：chibi 走 AI 重建必然出石頭／貼圖錯位，必須手工參數化建模。
- **晴／化學家**（B 級）：已修到可用，殘留瑕疵如上表。
- **鐵血老兵的下顎暗塊**：經比對是臉卡衣領投影（隱藏 `Head` 後消失），屬 UV 映射問題，
  修頭部成本高，暫列可接受。
- **備援網址仍是 `@v12`**：49 筆 fallback 指向修前的靜態版，只有在 CDN 載入失敗時才會用到。
- **`ddd-models` 主分支仍 54.6 MB**：`@main` 的尾段檔案在 jsDelivr 仍會 403，需使用者決定是否 prune。
