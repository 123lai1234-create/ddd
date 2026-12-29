"use strict";
/* ---------- 掌機客製化（與《51隻大冒險》play.html 共用 localStorage 'hh51p-shell'） ---------- */
const SHELLS = [['gb','GB 磚頭'],['gbc','GBC 圓潤'],['gba','GBA 橫式'],['sp','SP 掀蓋'],['psp','PSP 寬螢幕'],['switch','Switch']];
const SHELL_COLORS = {
  purple:{ n:'經典紫', v:['#c9c2d6','#a89ec0','#968bb0','#4a4266'] },
  black:{ n:'曜石黑', v:['#55555e','#33333b','#232329','#d8d3e6'] },
  red:{ n:'火焰紅', v:['#e79a97','#c85a56','#a03a3c','#571f22'] },
  blue:{ n:'海洋藍', v:['#a9c8ee','#6f97cc','#4e71a6','#20354f'] },
  clear:{ n:'透明紫', v:['rgba(205,188,240,.88)','rgba(165,134,224,.80)','rgba(133,99,196,.72)','#3a2a5e'] },
  pink:{ n:'櫻花粉', v:['#f8d3e4','#f2a9c9','#e284ae','#6e2a4a'] }
};
const AB_COLORS = {
  red:{ n:'紅', v:['#d1607e','#a02c50','#7c1f3c','#57152a','#ffd9e2'] },
  blue:{ n:'藍', v:['#6fa8dc','#2f5aa0','#1f3d70','#14294d','#dceeff'] },
  green:{ n:'綠', v:['#7ed491','#2e8b47','#1e6132','#144325','#e2ffe9'] },
  yellow:{ n:'黃', v:['#ffe27a','#e0a81e','#a87c10','#75560a','#5c430a'] },
  purple:{ n:'紫', v:['#b48ce0','#6d3fa0','#4c2a72','#331c4d','#f0e2ff'] },
  black:{ n:'黑', v:['#6a6a72','#33333a','#1d1d22','#101013','#e8e8ee'] }
};
const DPAD_STYLES = [['cross','經典十字'],['disc','圓盤'],['stick','搖桿頭']];
const shellCfg = { shell:'gb', color:'purple', dpad:'cross', ab:'red', gripL:'blue', gripR:'red' };
try {
  const s = JSON.parse(localStorage.getItem('hh51p-shell') || 'null');
  if (s) for (const k in shellCfg) if (s[k] !== undefined) shellCfg[k] = s[k];
} catch(e){}
if (!SHELLS.some(([v])=>v===shellCfg.shell)) shellCfg.shell = 'gb';
if (!SHELL_COLORS[shellCfg.color]) shellCfg.color = 'purple';
if (!SHELL_COLORS[shellCfg.gripL]) shellCfg.gripL = 'blue';
if (!SHELL_COLORS[shellCfg.gripR]) shellCfg.gripR = 'red';
if (!AB_COLORS[shellCfg.ab]) shellCfg.ab = 'red';
if (!DPAD_STYLES.some(([v])=>v===shellCfg.dpad)) shellCfg.dpad = 'cross';
function saveShellCfg(){ try{ localStorage.setItem('hh51p-shell', JSON.stringify(shellCfg)); }catch(e){} }
function applyShell(){
  const b = document.body;
  b.classList.remove('shell-gb','shell-gbc','shell-gba','shell-sp','shell-psp','shell-switch');
  b.classList.add('shell-' + shellCfg.shell);
  const c = SHELL_COLORS[shellCfg.color].v;
  b.style.setProperty('--sh1', c[0]);
  b.style.setProperty('--sh2', c[1]);
  b.style.setProperty('--sh3', c[2]);
  b.style.setProperty('--ink', c[3]);
  if (shellCfg.shell === 'switch'){
    b.style.setProperty('--sideL', SHELL_COLORS[shellCfg.gripL].v[1]);
    b.style.setProperty('--sideR', SHELL_COLORS[shellCfg.gripR].v[1]);
  } else {
    b.style.setProperty('--sideL', c[0]);
    b.style.setProperty('--sideR', c[2]);
  }
  const ab = AB_COLORS[shellCfg.ab].v;
  b.style.setProperty('--ab-hi', ab[0]);
  b.style.setProperty('--ab', ab[1]);
  b.style.setProperty('--ab-dk', ab[2]);
  b.style.setProperty('--ab-sh', ab[3]);
  b.style.setProperty('--ab-ink', ab[4]);
  const dp = document.querySelector('.dpad');
  if (dp){
    dp.classList.toggle('pad-disc', shellCfg.dpad === 'disc');
    dp.classList.toggle('pad-stick', shellCfg.dpad === 'stick');
  }
  saveShellCfg();
  markCustSel();
}
let custOpen = false;
function openCust(){ custOpen = true; document.getElementById('custPanel').hidden = false; }
function closeCust(){ custOpen = false; document.getElementById('custPanel').hidden = true; }
function custOption(rowId, key, val, label, swatchBg){
  const row = document.getElementById(rowId);
  if (!row) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cust-opt' + (swatchBg ? ' cust-swatch' : '');
  b.dataset.k = key; b.dataset.v = val;
  if (swatchBg){ b.style.background = swatchBg; b.title = label; }
  else b.textContent = label;
  b.addEventListener('click', ()=>{ shellCfg[key] = val; applyShell(); });
  row.appendChild(b);
}
function buildCustPanel(){
  SHELLS.forEach(([v, n])=>custOption('custShell', 'shell', v, n));
  Object.keys(SHELL_COLORS).forEach(k=>{
    const c = SHELL_COLORS[k];
    const bg = 'linear-gradient(135deg,' + c.v[0] + ',' + c.v[2] + ')';
    custOption('custColor', 'color', k, c.n, bg);
    custOption('custGripL', 'gripL', k, '左手把 ' + c.n, bg);
    custOption('custGripR', 'gripR', k, '右手把 ' + c.n, bg);
  });
  DPAD_STYLES.forEach(([v, n])=>custOption('custDpad', 'dpad', v, n));
  Object.keys(AB_COLORS).forEach(k=>{
    const c = AB_COLORS[k];
    custOption('custAb', 'ab', k, c.n, 'radial-gradient(circle at 35% 30%,' + c.v[0] + ',' + c.v[1] + ' 60%,' + c.v[2] + ')');
  });
}
function markCustSel(){
  document.querySelectorAll('#custPanel .cust-opt').forEach(b=>{
    b.classList.toggle('sel', shellCfg[b.dataset.k] === b.dataset.v);
  });
}
document.getElementById('custBtn').addEventListener('click', ()=>{
  custOpen ? closeCust() : openCust();
});
document.getElementById('custClose').addEventListener('click', closeCust);
document.getElementById('custPanel').addEventListener('pointerdown', e=>{
  if (e.target === e.currentTarget) closeCust();
});
buildCustPanel();
applyShell();
