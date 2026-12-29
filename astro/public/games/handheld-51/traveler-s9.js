"use strict";
/* ---------- 全服戰力排行榜（遊戲加強第 4 項）：接既有 /api/game 分榜 traveler-51，呼叫 pattern 同禁閉逃殺 cloud.js ---------- */
const PB_SCORE_URL = 'https://donttalk.vercel.app/api/game/score';
const PB_BOARD_URL = 'https://donttalk.vercel.app/api/game/leaderboard?game=traveler-51&limit=50';
const PB_NAME_KEY = 'traveler51-board-name';
const PB_TIMEOUT = 6000;
function pbWithTimeout(promise, ms){ return Promise.race([promise, new Promise((_, rej)=>setTimeout(()=>rej(new Error('timeout')), ms))]); }
function pbEsc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function pbName(){ try{ return localStorage.getItem(PB_NAME_KEY) || '不說'; }catch(e){ return '不說'; } }
function pbSetName(n){ try{ localStorage.setItem(PB_NAME_KEY, n); }catch(e){} }
function pbFmtDate(iso){ if(!iso) return ''; const d = new Date(iso); if(isNaN(d)) return ''; return d.getFullYear()+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+String(d.getDate()).padStart(2,'0'); }
let pbRows = null;   // null=尚未載入成功（失敗或載入中）
let pbLoading = false;
async function pbFetchBoard(){
  const res = await pbWithTimeout(fetch(PB_BOARD_URL), PB_TIMEOUT);
  if(!res.ok) throw new Error('http '+res.status);
  const data = await res.json();
  return (data && Array.isArray(data.rows)) ? data.rows : [];
}
function pbRender(statusMsg, statusCls){
  const body = document.getElementById('pbBody'); if(!body) return;
  const pw = (typeof partyPower==='function') ? partyPower() : 0;
  let html = '<div class="pb-me"><div class="pw">目前全隊戰力 <b>'+pw+'</b>'+(pw>0?'':'（先開始或繼續一趟旅程，累積戰力後就能上傳）')+'</div>'+
    '<div class="pb-namerow"><input class="pb-name" id="pbName" type="text" maxlength="24" value="'+pbEsc(pbName())+'" aria-label="排行榜顯示名稱"></div>'+
    '<button class="btn pb-up" id="pbUpload" type="button"'+(pw>0?'':' disabled')+'>⬆️ 上傳我的戰力</button>'+
    '<div class="pb-status'+(statusCls?' '+statusCls:'')+'" id="pbStatus">'+(statusMsg||'')+'</div></div>';
  html += '<div class="pb-list">';
  if(pbLoading){ html += '<div class="pb-empty">載入排行榜中…</div>'; }
  else if(pbRows === null){ html += '<div class="pb-empty">排行榜連不上（離線或後端忙碌），稍後再開來看看。</div>'; }
  else if(!pbRows.length){ html += '<div class="pb-empty">榜上還沒有人 — 成為第一個上榜的旅人吧！</div>'; }
  else{
    const myName = pbName();
    html += pbRows.slice(0,20).map((r,i)=>{
      const mine = pw>0 && r.name===myName && Number(r.score)===pw;
      return '<div class="pb-row'+(i===0?' top1':'')+(mine?' me':'')+'"><span class="pb-rank">'+(i+1)+'</span>'+
        '<span class="pb-nm">'+pbEsc(r.name)+'</span>'+
        '<span class="pb-sc">'+Number(r.score||0).toLocaleString()+'</span>'+
        '<span class="pb-dt">'+pbFmtDate(r.createdAt)+'</span></div>';
    }).join('');
  }
  html += '</div>';
  body.innerHTML = html;
  const up = document.getElementById('pbUpload');
  if(up) up.onclick = pbUpload;
  const nm = document.getElementById('pbName');
  if(nm) nm.addEventListener('change', ()=>{ const v = nm.value.trim().slice(0,24) || '不說'; nm.value = v; pbSetName(v); });
}
async function openPowerBoard(){
  document.getElementById('powerBoard').classList.add('on');
  pbRows = null; pbLoading = true;
  pbRender('載入排行榜中…');
  try{ pbRows = await pbFetchBoard(); pbLoading = false; pbRender(''); }
  catch(e){ pbLoading = false; pbRows = null; pbRender(''); }
  const sheet = document.querySelector('#powerBoard .pb-sheet'); if(sheet) sheet.scrollTop = 0;
}
async function pbUpload(){
  const nmEl = document.getElementById('pbName');
  const name = ((nmEl && nmEl.value.trim().slice(0,24)) || '不說');
  pbSetName(name);
  const pw = partyPower();
  const up = document.getElementById('pbUpload');
  const st = document.getElementById('pbStatus');
  if(up) up.disabled = true;
  if(st){ st.className = 'pb-status'; st.textContent = '上傳中…'; }
  try{
    const res = await pbWithTimeout(fetch(PB_SCORE_URL, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ game:'traveler-51', name:name, score:pw }) }), PB_TIMEOUT);
    if(!res.ok) throw new Error('http '+res.status);
    const data = await res.json();
    if(!data || !data.ok) throw new Error('bad response');
    let rank = 0;
    try{ pbRows = await pbFetchBoard(); const idx = pbRows.findIndex(r=>r.name===name && Number(r.score)===pw); if(idx>=0) rank = idx+1; }catch(e){ /* 名次查不到就只顯示已上傳 */ }
    pbRender(rank>0 ? '✅ 已上傳，目前第 '+rank+' 名' : '✅ 已上傳', 'ok');
  }catch(e){
    if(st){ st.className = 'pb-status err'; st.textContent = '上傳失敗：排行榜連不上（離線或後端忙碌），稍後再試。'; }
    if(up) up.disabled = false;
  }
}
function closePowerBoard(){ document.getElementById('powerBoard').classList.remove('on'); }
document.getElementById('pbClose').addEventListener('click', closePowerBoard);
document.getElementById('powerBoard').addEventListener('click', e=>{ if(e.target.id==='powerBoard') closePowerBoard(); });
const pbTitleBtn = document.getElementById('btnPowerBoard');
if(pbTitleBtn) pbTitleBtn.addEventListener('click', openPowerBoard);

/* ---------- 雲端存檔（遊戲加強第 5 項方案 A）：同源 Pages Function /api/game-saves，伺服器端驗登入 ---------- */
const CS_URL = '/api/game-saves';
const CS_GAME = 'traveler-51';
let csState = 'loading';   // loading | anon | offline | ready
let csCloudData = null;    // 雲端存檔物件（null = 尚無雲端存檔或未載入）
let csCloudTime = null;    // 雲端 updated_at（ms）
let csConfirm = '';        // '' | 'up' | 'down'：對側較新時的兩段式覆寫確認
let csBusy = false;
let csReload = false;      // 下載完成後顯示重新載入鈕
function csLocalRaw(){ try{ return localStorage.getItem(SAVE_KEY); }catch(e){ return null; } }
function csLocalTime(){ try{ const t = parseInt(localStorage.getItem(SAVE_TIME_KEY) || '', 10); return Number.isFinite(t) && t > 0 ? t : null; }catch(e){ return null; } }
function csFmtTime(ms){ if(!ms) return '—'; const d = new Date(ms); if(isNaN(d)) return '—';
  return d.getFullYear() + '/' + String(d.getMonth()+1).padStart(2,'0') + '/' + String(d.getDate()).padStart(2,'0') +
    ' ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); }
function csRender(statusMsg, statusCls){
  const body = document.getElementById('csBody'); if(!body) return;
  let html = '<div class="cs-box">';
  if(csState === 'loading'){
    html += '<div class="cs-note">載入雲端存檔狀態中…</div>';
  } else if(csState === 'anon'){
    html += '<div class="cs-note">請先登入網站再用雲端存檔。<br>本機存檔不受影響，離線照常遊玩；登入後回到這裡就能上傳／下載。</div>';
  } else if(csState === 'offline'){
    html += '<div class="cs-note">雲端存檔連不上（離線或後端忙碌），稍後再試。<br>本機存檔不受影響，照常遊玩。</div>';
  } else {
    const hasLocal = !!csLocalRaw();
    const lt = csLocalTime();
    html += '<div class="cs-row"><span>☁️ 雲端存檔</span><b>' + (csCloudData ? csFmtTime(csCloudTime) : '尚無') + '</b></div>' +
      '<div class="cs-row"><span>💾 本機存檔</span><b>' + (hasLocal ? (lt ? csFmtTime(lt) : '有（時間未記錄）') : '無') + '</b></div>' +
      '<button class="btn cs-act" id="csUpload" type="button"' + ((!hasLocal || csBusy) ? ' disabled' : '') + '>' +
        (csConfirm === 'up' ? '⚠️ 雲端較新，確定要用本機覆蓋？再按一次' : '⬆ 上傳到雲端') + '</button>' +
      '<button class="btn cs-act" id="csDownload" type="button"' + ((!csCloudData || csBusy) ? ' disabled' : '') + '>' +
        (csConfirm === 'down' ? '⚠️ 本機較新，確定要用雲端覆蓋？再按一次' : '⬇ 從雲端下載') + '</button>' +
      (csReload ? '<button class="btn cs-act" id="csReloadBtn" type="button">🔄 重新載入遊戲（讓下載生效）</button>' : '') +
      '<div class="cs-note">雲端存檔綁你的網站登入帳號，換裝置登入同一帳號就能取回。本機存檔仍是主存檔，雲端只是同步備份。</div>';
  }
  html += '<div class="cs-status' + (statusCls ? ' ' + statusCls : '') + '" id="csStatus">' + (statusMsg || '') + '</div></div>';
  body.innerHTML = html;
  const up = document.getElementById('csUpload'); if(up) up.onclick = csUpload;
  const dn = document.getElementById('csDownload'); if(dn) dn.onclick = csDownload;
  const rl = document.getElementById('csReloadBtn'); if(rl) rl.onclick = ()=>location.reload();
}
async function openCloudSave(){
  document.getElementById('cloudSave').classList.add('on');
  csState = 'loading'; csConfirm = ''; csReload = false;
  csRender('載入雲端存檔狀態中…');
  try{
    const res = await pbWithTimeout(fetch(CS_URL + '?game=' + CS_GAME), PB_TIMEOUT);
    if(res.status === 401){ csState = 'anon'; csRender(''); }
    else if(!res.ok){ csState = 'offline'; csRender(''); }
    else{
      const out = await res.json();
      if(!out || !out.ok){ csState = 'offline'; csRender(''); }
      else{
        csState = 'ready';
        csCloudData = out.data || null;
        const t = out.updated_at ? Date.parse(out.updated_at) : NaN;
        csCloudTime = Number.isFinite(t) ? t : null;
        csRender('');
      }
    }
  }catch(e){ csState = 'offline'; csRender(''); }
  const sheet = document.querySelector('#cloudSave .cs-sheet'); if(sheet) sheet.scrollTop = 0;
}
async function csUpload(){
  if(csBusy) return;
  if(P) saveGame(); // 先把目前進度落本機並更新本機時間
  const raw = csLocalRaw();
  if(!raw){ csRender('本機還沒有存檔，先開始一趟旅程再來上傳。', 'err'); return; }
  let data;
  try{ data = JSON.parse(raw); }catch(e){ csRender('本機存檔讀不出來，上傳取消。', 'err'); return; }
  const lt = csLocalTime();
  if(csCloudData && (csCloudTime == null || lt == null || csCloudTime > lt) && csConfirm !== 'up'){
    csConfirm = 'up';
    csRender('雲端存檔（' + csFmtTime(csCloudTime) + '）比本機（' + (lt ? csFmtTime(lt) : '時間未記錄') + '）新，上傳會覆蓋雲端。確定就再按一次「上傳」。', 'err');
    return;
  }
  csConfirm = '';
  csBusy = true; csRender('上傳中…');
  try{
    const res = await pbWithTimeout(fetch(CS_URL, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ game: CS_GAME, data }) }), PB_TIMEOUT);
    if(res.status === 401){ csBusy = false; csState = 'anon'; csRender(''); return; }
    if(!res.ok) throw new Error('http ' + res.status);
    const out = await res.json();
    if(!out || !out.ok) throw new Error('bad response');
    csBusy = false;
    if(!out.stored){ csRender('伺服器沒有存下這份存檔（資料庫未設定或忙碌），本機存檔不受影響。', 'err'); return; }
    csCloudData = data;
    const t = out.updated_at ? Date.parse(out.updated_at) : NaN;
    csCloudTime = Number.isFinite(t) ? t : Date.now();
    csRender('✅ 已上傳到雲端（' + csFmtTime(csCloudTime) + '）', 'ok');
  }catch(e){
    csBusy = false;
    csRender('上傳失敗：雲端存檔連不上（離線或後端忙碌），稍後再試。', 'err');
  }
}
function csDownload(){
  if(csBusy || !csCloudData) return;
  const hasLocal = !!csLocalRaw();
  const lt = csLocalTime();
  if(hasLocal && (lt == null || csCloudTime == null || lt > csCloudTime) && csConfirm !== 'down'){
    csConfirm = 'down';
    csRender('本機存檔（' + (lt ? csFmtTime(lt) : '時間未記錄') + '）比雲端（' + csFmtTime(csCloudTime) + '）新，下載會覆蓋本機。確定就再按一次「下載」。', 'err');
    return;
  }
  csConfirm = '';
  const d = csCloudData;
  if(!(d && d.ver === 2 && d.members && d.party)){ csRender('雲端存檔格式不正確，沒有套用，本機存檔不受影響。', 'err'); return; }
  try{
    localStorage.setItem(SAVE_KEY, JSON.stringify(d));
    if(csCloudTime) try{ localStorage.setItem(SAVE_TIME_KEY, String(csCloudTime)); }catch(e){}
  }catch(e){ csRender('寫入本機失敗（瀏覽器儲存空間不足？），沒有套用。', 'err'); return; }
  csReload = true;
  csRender('✅ 已下載雲端存檔（' + csFmtTime(csCloudTime) + '），重新載入後生效。', 'ok');
}
function closeCloudSave(){ document.getElementById('cloudSave').classList.remove('on'); }
document.getElementById('csClose').addEventListener('click', closeCloudSave);
document.getElementById('cloudSave').addEventListener('click', e=>{ if(e.target.id==='cloudSave') closeCloudSave(); });
const csTitleBtn = document.getElementById('btnCloudSave');
if(csTitleBtn) csTitleBtn.addEventListener('click', openCloudSave);
