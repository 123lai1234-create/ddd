# 3D 檢視鑑摩（/3d-gallery）模型稽核與修復

2026-12-06 對 55 隻角色（51 隻監獄角色 ＋ 睡衣四隻 ＋ 6 隻手作物件）的完整稽核、分級與修復記錄。

## 工具

Blender 4.5.17（portable 版，`C:\Users\USER\tools\blender-4.5.17-windows-x64`），全部 headless 執行，結果可重跑：

| 腳本 | 用途 |
|---|---|
| `blender/gallery_audit.py` | 匯入每個 GLB、量測（面數／材質／貼圖／物件數／bbox）、渲染正面與 3/4 視角，輸出 `stats.json` + PNG |
| `blender/gallery_clean.py` | 移除輔助物件後重新匯出 Draco GLB（skin／動畫／貼圖皆保留）並重新量測 |
| `blender/gallery_material_fix.py` | 材質修正：護目鏡鏡片 alpha、色階校正 |
| `blender/gallery_facing.py` | 用骨架左右手骨骼判定角色正面方向 |
| `blender/gallery_prune.py` | 刪除指定名稱的碎塊（擋住五官的部件）後重新匯出，skin／動畫不動 |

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
| B 輕微瑕疵 | 12 | 狂戰士、黑社會老大、賭徒、醫官、礦工、馬拉松跑者、吸血鬼、鐵血老兵、富豪、基因怪人、晴、化學家 | 配件與臉部貼圖互相干擾；基因怪人雙眼一綠一紫；晴頭側仍有碎塊；化學家臉卡自繪護目鏡仍略壓眼 |
| C 需修 | 0 | — | — |
| A 可上線 | 42 | 其餘 | — |

肥宅／肥宅2 的黑色面罩是 VR 頭戴、黑社會老大與賭徒是墨鏡、鐵血老兵是面罩、醫官是粗框眼鏡
—— 屬角色設定，不是模型缺陷。

## 本次實際修掉的東西

1. **晴 qing**：頭上 4 塊 `HairShade` 灰板與 3 片 `Fringe` 面板懸在臉卡正前方，五官被完全遮住。
   刪除這 7 塊碎塊後臉部完整露出（先前另有一輪 `Qing*` 材質色階 ×0.72 修正）。
2. **化學家 chemist**：13 個 3D 護目鏡零件與臉卡完全對不上 —— 單片鏡片 0.34 m 寬（頭寬僅 0.85 m）、
   左眼比右眼低 0.07 m，兩片都蓋住眼睛。移除後藍色大眼睛露出，臉卡自繪的護目鏡保留。
3. **6 隻手作物件**（椅／鐵櫃／棉被／襪子／罐頭／手電筒）：頁面上的取景值一直是佔位值
   `0m 1.05m 0m` / `orbit 5`，改用實測 bbox 算出的值（誤差 < 2 cm）。

上述修改都保留 rig／skin／21 通道 dance 動畫，並發布為 **`gallery-v2`** tag。

## 三個必須記錄的發現

### 1. 「模型裡有一顆 2 m 的 Icosphere」是誤判 —— 那是 Blender 匯入器的假體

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

### 2. 臉卡貼圖會繞到後腦 —— 別被「背對鏡頭」騙了

角色頭部是用一張 2D 臉卡投影（material `CardProj` / `FaceBlend`，FLAT 投影 + head 的 UV）貼上去的，
因此**從背面看也會出現一張左右相反的臉**。chemist 與 gambler 一開始被判定為「整隻朝向反了」，
但實測：

- chemist 的 13 個護目鏡零件是**正面**的（從背面只看得到鏡框從側邊露出一點），
  胸口蝴蝶結也只在正面 → 正面本來就是 −Y，模型沒有轉。
- gambler 的紅領帶與撲克牌同樣只在 −Y 面 → 正面也是 −Y。

而且**旋轉整隻模型去改朝向是無效的**：glTF 的蒙皮公式是
`final = u_meshWorld × (Σ w·u_jointWorld·IBM)`，而蒙皮網格節點是骨架節點的子節點，
骨架的旋轉因此被套了兩次（一次經關節矩陣、一次經網格節點），互相抵消 —— 匯出後朝向完全不變。
實測（把根節點旋轉 180° 再匯出，渲染前後像素差 0.0835，等同原檔）確認這條路走不通。

正確做法是**把問題部件本身修掉**（刪除或重新定位），而不是旋轉模型。

### 3. jsDelivr 對 GitHub CDN 有 50 MB 套件大小上限

超過上限後，位於檔案清單尾端的檔案會回
`403 Package size exceeded the configured limit of 50 MB`（字母越靠後越先被擋）。

`ddd-models` 主分支的樹是 54.6 MB（`models/` 非 dance 版約 25 MB ＋ `models/dance/` 約 28 MB
＋ fish），本來就超過上限；`bomb`／`gourmet`／`veteran` 等尾段檔案在 `@main` 會 403。
（實測：`@v12` 23.4 MB → 全數 200；`@main` 54.6 MB → 尾段 403。）

解法：新增 **`gallery` 分支 / `gallery-v1`、`gallery-v2` tag**，只帶 `models/dance/*.glb`（24.2 MB），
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

## 尚未處理

- **哨兵 sentinel**（D 級）：寫實風格，需以 `blender-chibi-parametric` 參數化管線重做。
  repo 既有的 skill 已載明：chibi 走 AI 重建必然出石頭／貼圖錯位，必須手工參數化建模。
- **基因怪人 geneFreak**（B 級）：雙眼一綠一紫，是臉卡圖本身畫錯，需重貼臉卡。
- **賭徒 gambler**（B 級）：墨鏡與髮片互相干涉，頭髮部件有脫離軀幹的碎塊。
- **晴／化學家**（B 級）：已修到可用，殘留瑕疵如上表。
