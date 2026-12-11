// auth-ui.js — 全站會員小顯示（2026-12-11 新增）。
//
// 登入 gate 在 Cloudflare Pages Functions（repo 根 functions/），這支只是
// 顯示層：打 /auth/me 拿目前登入者，在右上角放一顆小膠囊（頭像＋名字＋
// 登出）。未登入時 /auth/me 回 401，這支什麼都不顯示（未登入者本來就會
// 被 middleware 擋去 /login，這裡只是保險）。樣式全部由 JS 注入，不依賴
// 任何 CSS 檔，避免跟各頁既有樣式互相干擾。
(function () {
  if (window.__dtAuthUi) return;
  window.__dtAuthUi = true;

  function render(user) {
    if (document.getElementById("dt-auth-chip")) return;
    var chip = document.createElement("div");
    chip.id = "dt-auth-chip";
    chip.style.cssText = [
      "position:fixed", "top:12px", "right:12px", "z-index:4500",
      "display:flex", "align-items:center", "gap:8px",
      "background:rgba(10,14,18,.78)", "border:1px solid rgba(255,255,255,.14)",
      "border-radius:999px", "padding:4px 6px 4px 4px",
      "backdrop-filter:blur(6px)", "font-family:inherit", "font-size:.82rem",
      "color:#e9f0ec", "box-shadow:0 4px 16px rgba(0,0,0,.35)",
    ].join(";");

    if (user.picture) {
      var img = document.createElement("img");
      img.src = user.picture;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.style.cssText = "width:28px;height:28px;border-radius:50%;display:block";
      chip.appendChild(img);
    }
    var name = document.createElement("span");
    name.textContent = user.name || user.email || "會員";
    name.style.cssText = "max-width:10em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    chip.appendChild(name);

    var out = document.createElement("a");
    out.href = "/auth/logout";
    out.textContent = "登出";
    out.style.cssText = [
      "color:#0a1116", "background:linear-gradient(135deg,#58d7ff,#7bf0be)",
      "border-radius:999px", "padding:3px 10px", "text-decoration:none",
      "font-weight:600", "font-size:.78rem",
    ].join(";");
    chip.appendChild(out);

    document.body.appendChild(chip);
  }

  function init() {
    fetch("/auth/me", { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { if (data && data.user) render(data.user); })
      .catch(function () {});
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
