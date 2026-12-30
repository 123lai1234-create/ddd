/* Abyssal Garden 程序化海底背景（/diving/ 專用）
 * 海報圖先鋪底（任何裝置都看得到海底畫面）；裝置支援 WebGPU 時再疊上
 * 即時渲染的 iframe 蓋住海報。背景版來源：Noniv/abyssal-garden
 * （MIT License），改作版見 /diving/abyssal-bg.html。
 * 子頁會回報 WebGPU adapter 探測結果：fail 或 15 秒無回報就撤 iframe，
 * 只留海報，不讓黑畫面蓋住。手機（小螢幕）帶 ?q=low 降低生成負載。 */
(function () {
  var done = false;
  function inject() {
    if (done) return;
    done = true;
    var poster = document.createElement("div");
    poster.id = "abyssalPoster";
    poster.style.cssText =
      "position:fixed;inset:0;z-index:-2;pointer-events:none;" +
      "background:#06222e url('/diving/abyssal-poster.jpg') center/cover no-repeat;";
    document.body.appendChild(poster);
    var legacy = document.querySelector(".immersive-bg");
    if (legacy) legacy.style.display = "none";
    var credit = document.createElement("div");
    credit.textContent = "Abyssal Garden © Noniv · MIT License";
    credit.style.cssText =
      "position:fixed;right:10px;bottom:8px;z-index:5;pointer-events:none;" +
      "font-size:11px;letter-spacing:.04em;color:rgba(230,237,243,.55);" +
      "text-shadow:0 1px 3px rgba(0,0,0,.8);";
    document.body.appendChild(credit);
    if (!("gpu" in navigator)) return;
    var small = Math.min(window.innerWidth, window.innerHeight) < 720;
    var iframe = document.createElement("iframe");
    iframe.id = "abyssalBg";
    iframe.src = "/diving/abyssal-bg.html" + (small ? "?q=low" : "");
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("tabindex", "-1");
    iframe.style.cssText =
      "position:fixed;inset:0;width:100%;height:100%;border:0;" +
      "pointer-events:none;z-index:-1;";
    document.body.appendChild(iframe);
    var settled = false;
    function drop() {
      if (settled) return;
      settled = true;
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }
    window.addEventListener("message", function (ev) {
      if (ev.source !== iframe.contentWindow || !ev.data) return;
      if (ev.data.abyssalBg === "ok") settled = true;
      if (ev.data.abyssalBg === "fail") drop();
    });
    setTimeout(function () { if (!settled) drop(); }, 15000);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inject);
  } else {
    inject();
  }
})();
