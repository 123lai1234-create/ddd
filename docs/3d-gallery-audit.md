# 3D 檢視鑑摩（/3d-gallery）模型稽核與修復

2026-12-06 對 55 隻角色（51 隻監獄角色 ＋ 睡衣四隻 ＋ 6 隻手作物件）的完整稽核與修復記錄。

## 工具

Blender 4.5.17（portable 版，`C:\Users\USER\tools\blender-4.5.17-windows-x64`），
全部以 headless 執行，結果可重跑：

| 腳本 | 用途 |
|---|---|
| `blender/gallery_audit.py` | 匯入每個 GLB、量測（面數／材質／貼圖／物件數／bbox）、渲染正面與 3/4 視角，輸出 `stats.json` + PNG |
| `blender/gallery_clean.py` | 刪除輔助幾何（TRELLIS 環境球等）、重新匯出 Draco GLB、重新量測與渲染 |
| `blender/gallery_material_fix.py` | 材質修正：護目鏡鏡片 alpha、色階校正 |
| `blender/gallery_audit.py` 附帶 `facing` 工作 | 用骨架左右手骨骼判定角色正面方向 |

跑法（PowerShell）：

```powershell
$blender = 'C:\Users\USER\tools\blender-4.5.17-windows-x64\blender.exe'
& $blender --background --factory-startup --python blender\gallery_audit.py -- `
    <models_dir> <out_dir> <roster.json>
```

## 結論

### 1. 每隻 AI 角色模型都內嵌一顆 Icosphere 環境球（已修）

TRELLIS 產出的 49 隻角色／睡衣模型都含一顆 `1.90 × 2.00 × 2.00 m` 的 `Icosphere`，
座標原點在模型中心，比角色本身（高 1.6 m）還大。

影響：

- model-viewer 看不到它（法線朝內 + 背面剔除），也不把它算進 `getDimensions()`，
  所以 **model-viewer 內的取景與外觀完全沒有差異**（已用 A/B 逐隻比對確認）。
- 但任何以 bbox 計算取景的工具都會被帶偏 —— 例如本 repo 自己的稽核渲染、
  遊戲頁的 Three.js 路徑、或任何 AR／離線工具。
- 檔案本身也白帶一顆球。

修法：`blender/gallery_clean.py` 刪掉輔助幾何後重新匯出（Draco 6，skin、動畫、貼圖皆保留），
角色座標完全不動。`ddd-models` 已發 `v16`（45 隻 dance 模型全部清理），
站內另存的 7 個本地 GLB 也一併換掉。總體積 28.4 MB → 27.1 MB。

### 2. 真正的視覺缺陷：5 隻（已修 2、待重做 3）

經 model-viewer 實拍（不是離線渲染，避免打光誤判）分級如下：

| 等級 | 隻數 | 角色 | 狀態 |
|---|---|---|---|
| D 需重做 | 2 | 哨兵 sentinel、晴 qing | 見下 |
| C 需修 | 2 | 化學家 chemist、基因怪人 geneFreak | 見下 |
| B 輕微瑕疵 | 9 | 狂戰士、黑社會老大、賭徒、醫官、礦工、馬拉松跑者、吸血鬼、鐵血老兵、富豪 | 配件與臉部貼圖互相干擾，觀感可接受 |
| A 可上線 | 42 | 其餘 | — |

已修（`ddd-models` `v17`）：

- **晴 qing**：整套 `Qing*` 材質色階落在 0.66–0.94，在 HDR 環境下整隻過曝成白團塊、
  臉幾乎看不見。整組色階 ×0.72 後編髮、羽毛、金飾與五官都浮現。
- **化學家 chemist**：護目鏡鏡片 alpha 0.10 → 0.45，原本看起來像浮在臉前的白色鐵線框。

待重做（建議走 `blender-chibi-parametric` 參數化管線，不要走 AI 重建）：

- **哨兵 sentinel**：AI 重建失敗，變成寫實士兵＋盾牌，與其餘 54 隻的 chibi 風格完全不同。
- **晴 qing**：色階只是止痛藥；臉部比例偏小、整體過亮，仍應以參數化模型重做。
- **化學家 chemist**：頭部貼圖在 Blender 端不投貼（臉呈空白），護目鏡位置仍偏。
- **基因怪人 geneFreak**：雙眼不對稱（一綠一紫）、五官貼圖橫向拖曳。

## 對照基準（已驗證）

- **正面角**：model-viewer `θ=0` = 角色正面（Blender 的 −Y 面 = glTF +Z 面）。已用
  `θ=0 / 90 / 180 / 270` 四向實拍確認，勿沿用相反的假設。
- **旋轉**：`getCameraOrbit()` 回報的是「目標角」，不是當前角。檢視器頁的
  `auto-rotate` 會讓角色持續旋轉，凍結時務必以 `cameraOrbit` 明確指定角度再截圖，
  否則截到的是轉到一半的畫面（本次有兩次誤判都來自這裡）。
- **取景**：頁面 `frameModel()` 以 `getDimensions()` 計算，數值與靜態 `target/orbit`
  一致（誤差 < 2 cm），可安心留用。
