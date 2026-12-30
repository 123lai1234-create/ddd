/* Abyssal Garden 程序化海底背景（/diving/ 專用）
 * 只有裝置支援 WebGPU 才注入 iframe 鋪底；不支援就完全不載入，
 * 頁面維持原本的 .immersive-bg 靜態底。背景版來源：
 * Noniv/abyssal-garden（MIT License），改作版見 /diving/abyssal-bg.html。
 * 手機（小螢幕或觸控）帶 ?q=low 降低生成負載。 */
(function () {
  if (!("gpu" in navigator)) return;
  var done = false;
  function inject() {
    if (done) return;
    done = true;
    var small = Math.min(window.innerWidth, window.innerHeight) < 720;
    var q = small ? "?q=low" : "";
    var iframe = document.createElement("iframe");
    iframe.id = "abyssalBg";
    iframe.src = "/diving/abyssal-bg.html" + q;
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("tabindex", "-1");
    iframe.style.cssText =
      "position:fixed;inset:0;width:100%;height:100%;border:0;" +
      "pointer-events:none;z-index:-1;";
    document.body.appendChild(iframe);
    // WebGPU 背景啟用後，藏掉原本的靜態漸層底，避免兩層疊加變暗
    var legacy = document.querySelector(".immersive-bg");
    if (legacy) legacy.style.display = "none";
    var credit = document.createElement("div");
    credit.textContent = "Abyssal Garden © Noniv · MIT License";
    credit.style.cssText =
      "position:fixed;right:10px;bottom:8px;z-index:5;pointer-events:none;" +
      "font-size:11px;letter-spacing:.04em;color:rgba(230,237,243,.55);" +
      "text-shadow:0 1px 3px rgba(0,0,0,.8);";
    document.body.appendChild(credit);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inject);
  } else {
    inject();
  }
})();
