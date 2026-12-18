#!/usr/bin/env python3
"""
2026-12-02 資安修補：把 catchall 的假驗證換成真驗證。

根因（實測確認）：
  operatorOk(provided) 只要 provided 是非空字串就回 true（只擋 "deny"/"reject"），
  等於完全沒有驗證；而且 /admin/*、/cron/* 的 GET 端點從來沒有任何驗證。
  實測 donttalk-catchall.onrender.com：
    /api/admin/logs?password=wrong  -> 200 + 930KB 內部 log
    /api/admin/markers/backup       -> 200 + 9.4MB 完整 markers 表
    /api/admin/health/tables        -> 200
  共 83 條 admin/cron 路由裸奔。

修法：
  1. operatorOk() 真的比對 STOCK_OPERATOR_PASSWORD（constant-time），
     並接受 X-Cron-Secret（server-to-server 排程用）。
     兩者都沒設定 -> 一律拒絕（fail closed）。
  2. 所有 38 個 operatorOk(body?.password) 呼叫點補上 request 第二參數，
     讓排程帶 X-Cron-Secret 時也能通過內層檢查。
  3. handler 入口加閘門：/admin/* 與 /cron/* 一律要憑證
     （X-Cron-Secret，或 ?password= 供管理 UI 用）。

用法：
  python astro/scripts/patch_admin_auth.py          # 套用
  python astro/scripts/patch_admin_auth.py --check  # 只檢查不寫入
"""
import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

OLD_OPERATOR_OK = '''function operatorOk(provided) {
  if (typeof provided !== "string" || provided.length === 0) return false;
  if (provided === "deny" || provided === "reject") return false;
  return true;
}'''

NEW_AUTH_BLOCK = '''// ── 資安閘門（2026-12-02）────────────────────────────────────────────
// 舊版 operatorOk() 只要 provided 是非空字串就回 true（只擋 "deny"/"reject"），
// 等於完全沒驗證；而且 /admin/*、/cron/* 的 GET 端點從來沒有任何驗證。
// 實測（2026-12-02，donttalk-catchall.onrender.com）：
//   /api/admin/logs?password=wrong  -> 200 + 930KB 內部 log
//   /api/admin/markers/backup       -> 200 + 9.4MB 完整 markers 表
//   /api/admin/health/tables        -> 200
// 共 83 條 admin/cron 路由裸奔。
// 現在：真的比對 STOCK_OPERATOR_PASSWORD（constant-time），或接受
//   X-Cron-Secret（server-to-server 排程用）。兩者都沒設定 -> 一律拒絕。
function _timingSafeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function cronOk(request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const provided = request?.headers?.get?.("x-cron-secret") || "";
  return _timingSafeEq(provided, expected);
}
function operatorOk(provided, request) {
  if (request && cronOk(request)) return true;
  const expected = process.env.STOCK_OPERATOR_PASSWORD;
  if (!expected) return false;
  if (typeof provided === "string" && provided.length > 0) {
    return _timingSafeEq(provided, expected);
  }
  // 允許用 ?password= 傳遞（管理 UI 的 GET 與部分 POST 走 query）
  if (request) {
    try {
      const q = new URL(request.url).searchParams.get("password");
      if (typeof q === "string" && q.length > 0) return _timingSafeEq(q, expected);
    } catch {}
  }
  return false;
}
// /admin/* 與 /cron/* 一律要憑證：X-Cron-Secret（排程）或 ?password=（管理 UI）
const ADMIN_PATH_RE = /^\\/(admin|cron)(\\/|$)/;
function adminGate(request, url) {
  if (cronOk(request)) return true;
  const q = url.searchParams.get("password");
  return typeof q === "string" && operatorOk(q, request);
}'''

# handler 入口的閘門插入點（兩版形狀一致）
OLD_GATE_ANCHOR = '''    if (normPath === "debug-all-200") {
      return new Response("DEBUG: function invoked for path: " + raw, { status: 200 });
    }
    for (const [method, re, fn] of TABLE) {'''

NEW_GATE_ANCHOR = '''    if (normPath === "debug-all-200") {
      return new Response("DEBUG: function invoked for path: " + raw, { status: 200 });
    }
    // 2026-12-02 資安閘門：/admin/* 與 /cron/* 一律要憑證
    if (ADMIN_PATH_RE.test(normFullPath) && !adminGate(request, u)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    for (const [method, re, fn] of TABLE) {'''

# operatorOk(body?.password) -> operatorOk(body?.password, request)
CALL_RE = re.compile(r'operatorOk\((body\??\.password)\)')


def read_text(path):
    with io.open(path, 'rb') as fh:
        raw = fh.read()
    return raw.decode('utf-8')  # BOM 會變成 \\ufeff 留在開頭，寫回時自然保留


def write_text(path, text):
    with io.open(path, 'wb') as fh:
        fh.write(text.encode('utf-8'))


def patch(path, check_only):
    rel = os.path.relpath(path, ROOT)
    src = read_text(path)
    orig = src
    report = []

    # 1) 換掉假驗證
    if OLD_OPERATOR_OK in src:
        src = src.replace(OLD_OPERATOR_OK, NEW_AUTH_BLOCK, 1)
        report.append('operatorOk 換成真驗證')
    elif '_timingSafeEq' in src:
        report.append('operatorOk 已經是真驗證（略過）')
    else:
        raise SystemExit(f'[FAIL] {rel}: 找不到 operatorOk 舊定義，檔案結構可能變了')

    # 2) 呼叫點補 request
    n_calls = len(CALL_RE.findall(src))
    src = CALL_RE.sub(r'operatorOk(\1, request)', src)
    report.append(f'operatorOk 呼叫點補 request：{n_calls} 處')

    # 3) handler 閘門
    if 'ADMIN_PATH_RE.test(normFullPath)' in src:
        report.append('handler 閘門已存在（略過）')
    elif OLD_GATE_ANCHOR in src:
        src = src.replace(OLD_GATE_ANCHOR, NEW_GATE_ANCHOR, 1)
        report.append('handler 入口加閘門')
    else:
        raise SystemExit(f'[FAIL] {rel}: 找不到 handler 閘門錨點，檔案結構可能變了')

    if src == orig:
        print(f'[SKIP] {rel}  — 已是修好的狀態')
        return False

    if check_only:
        print(f'[CHECK] {rel}')
        for line in report:
            print('   -', line)
        return True

    write_text(path, src)
    print(f'[OK] {rel}')
    for line in report:
        print('   -', line)
    return True


def main():
    check_only = '--check' in sys.argv
    targets = [
        os.path.join(ROOT, 'astro', 'api', '[...catchall].mjs'),   # Render（真正裸奔的那台）
        os.path.join(ROOT, 'api', '[...catchall].mjs'),            # Vercel
    ]
    changed = 0
    for t in targets:
        if not os.path.exists(t):
            raise SystemExit(f'[FAIL] 找不到 {t}')
        if patch(t, check_only):
            changed += 1
    print(f'\n完成：{changed} 個檔案{"需要" if check_only else "已"}修改')


if __name__ == '__main__':
    main()
