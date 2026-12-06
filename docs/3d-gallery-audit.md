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
| D 需重做 | 2 | 哨兵 sentinel、晴 qing | sentinel 為寫實風格，與其餘 54 隻 chibi 不一致；qing 過亮、臉部比例小 |
| C 需修 | 2 | 化學家 chemist、基因怪人 geneFreak | chemist 頭部貼圖不投貼、護目鏡位置偏；geneFreak 雙眼不對稱（一綠一紫） |
| B 輕微瑕疵 | 9 | 狂戰士、黑社會老大、賭徒、醫官、礦工、馬拉松跑者、吸血鬼、鐵血老兵、富豪 | 配件（眼鏡／面罩／斧頭）與臉部貼圖互相干擾，觀感可接受 |
| A 可上線 | 42 | 其餘 | — |

肥宅／肥宅2 的黑色面罩是 VR 頭戴、黑社會老大與賭徒是墨鏡、鐵血老兵是面罩、醫官是粗框眼鏡
—— 屬角色設定，不是模型缺陷。

## 本次實際修掉的東西

1. **晴 qing**：整套 `Qing*` 材質色階落在 0.66–0.94，在 HDR 環境下整隻過曝成白團塊、臉幾乎看不見。
   整組色階 ×0.72 後，編髮、羽毛、金飾與五官都浮現（見 v17）。
2. **化學家 chemist**：護目鏡鏡片 alpha 0.10 → 0.45。原本鏡片幾乎全透明，只剩白色鏡框，
   看起來像浮在臉前的鐵線框；調高後才讀得出是眼鏡。
3. **6 隻手作物件**（椅／鐵櫃／棉被／襪子／罐頭／手電筒）：頁面上的取景值一直是佔位值
   `0m 1.05m 0m` / `orbit 5`，改用實測 bbox 算出的值（誤差 < 2 cm）。

## 兩個必須記錄的發現

### 1. 「模型裡有一顆 2 m 的 Icosphere」是誤判 —— 那是 Blender 匯入器的假體

Blender 的 glTF 匯入器在載入這些模型時，會在場景裡多生出一個 `Icosphere`
（80 面 / 42 頂點 / 半徑 1 m / 無材質），任何 bbox 量測都會被它撐爆。
但：

- 解析 GLB 的 JSON：`nodes` / `meshes` / `accessors` 中**沒有**對應的節點或網格，
  檔案裡本來就沒有這顆球（`glb_big.cjs` 量所有 POSITION accessor 的尺寸，最大都 < 1.5 m）。
- three.js / model-viewer 端從來沒有它：model-viewer 的 `getDimensions()` 回傳的就是乾淨 bbox
  （縱火犯 1.245 × 1.6445 × 0.902 m），而且 A/B 實拍「原始檔 vs 重匯出檔」完全一致。

所以「清掉環境球」這個動作對線上畫面沒有任何改變；`v16` / `v17` 的重匯出只是
統一編碼（Draco 6）並去掉一個空的根節點（`CHAR_qing`），視覺與原檔等價。
之後要量 bbox，必須先 `bpy.ops.object.delete` 掉匯入器的假體，或直接用 JSON 層的量測腳本。

### 2. jsDelivr 對 GitHub CDN 有 50 MB 套件大小上限

超過上限後，位於檔案清單尾端的檔案會回
`403 Package size exceeded the configured limit of 50 MB`（字母越靠後越先被擋）。

`ddd-models` 主分支的樹是 54.1 MB（`models/` 非 dance 版約 25 MB ＋ `models/dance/` 約 28 MB
＋ fish），本來就超過上限；`bomb`／`gourmet`／`veteran` 等尾段檔案在 `@main` 會 403。
（實測：`@v12` 23.4 MB → 全數 200；`@main` 54.6 MB → 尾段 403。）

解法：新增 **`gallery` 分支 / `gallery-v1` tag**，只帶 `models/dance/*.glb`（24.3 MB），
檢視器頁的 42 個 CDN URL 改指這個 ref，實測 45 隻全數 200。`@v12` 仍作為載入失敗時的備援。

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

- **哨兵 sentinel、晴 qing**（D 級）：需以 `blender-chibi-parametric` 參數化管線重做。
  repo 既有的 skill 已載明：chibi 走 AI 重建必然出石頭／貼圖錯位，必須手工參數化建模。
- **化學家、基因怪人**（C 級）：頭部貼圖投影錯誤，需重建頭部或重貼臉部 UV。
