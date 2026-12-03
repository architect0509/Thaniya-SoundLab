/* Thaniya-SoundLab — 악보 스캔 화면 (scan.html)
 * 이미지 넣기 → TSOMR.analyzePage → 화면에서 고치기 → 미리 듣기 → MIDI 저장 / 스튜디오에서 열기
 */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const E = window.TSOMR;

// ───────── 아이콘 (선) ─────────
const IC = {
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2.2h8.8a1.5 1.5 0 0 1 1.5 1.5v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M7 9h10M7 11.5h10M7 14h10"/><circle cx="10" cy="14" r="1.4" fill="currentColor"/><path d="M11.4 14V9.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-5-5-8 8.5"/>',
  camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.6-2.2h5.4L16.3 7h2.2A1.5 1.5 0 0 1 20 8.5v9A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.8" r="3.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  cursor: '<path d="M6 3.5l12 7.2-5.3 1.3 3.2 6.3-2.3 1.2-3.2-6.3L6 17z"/>',
  rest: '<path d="M10 4l3.5 4-3 3.5 3.5 4.5c-2-.8-4-.2-4 1.6 0 1 .6 1.8 1.4 2.4"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>',
  download: '<path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 20h14"/>',
  open: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/>'
};
const svg = k => `<svg class="i" viewBox="0 0 24 24">${IC[k] || ''}</svg>`;
const fillIcons = (root = document) => root.querySelectorAll('[data-ic]').forEach(e => { e.innerHTML = svg(e.dataset.ic); });
fillIcons();

let toastT = 0;
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800); }
const wait = ms => new Promise(r => setTimeout(r, ms));

// ───────── 상태 ─────────
const doc = { pages: [], srcs: [], opts: { layout: 'auto', key: 'auto', beats: 'auto', bpm: 100 }, notes: [], measures: [] };
let tool = 'sel', addDur = 1, addDot = false, sel = null, zoom = 0, dirty = false;   // zoom 0 = 폭에 맞추기
const undoStack = [];
const DUR_NAME = { 4: '온음표', 2: '2분음표', 1: '4분음표', 0.5: '8분음표', 0.25: '16분음표', 0.125: '32분음표' };
const REST_NAME = { 4: '온쉼표', 2: '2분쉼표', 1: '4분쉼표', 0.5: '8분쉼표', 0.25: '16분쉼표', 0.125: '32분쉼표' };

// 조표 고르기 목록
{
  const k = $('oKey'); k.innerHTML = '<option value="auto">자동</option>';
  const nm = ['다장조 · 가단조 (없음)', '사장조 (♯1)', '라장조 (♯2)', '가장조 (♯3)', '마장조 (♯4)', '나장조 (♯5)', '올림바장조 (♯6)', '올림다장조 (♯7)'];
  const fl = ['', '바장조 (♭1)', '내림나장조 (♭2)', '내림마장조 (♭3)', '내림가장조 (♭4)', '내림라장조 (♭5)', '내림사장조 (♭6)', '내림다장조 (♭7)'];
  for (let i = 7; i >= 1; i--) k.insertAdjacentHTML('beforeend', `<option value="${-i}">${fl[i]}</option>`);
  for (let i = 0; i <= 7; i++) k.insertAdjacentHTML('beforeend', `<option value="${i}">${nm[i]}</option>`);
}

// ───────── 이미지 넣기 ─────────
$('pickBtn').onclick = () => $('fileIn').click();
$('addPg').onclick = () => $('fileIn').click();
$('camBtn').onclick = () => $('camIn').click();
$('fileIn').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('camIn').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
const stage = $('stage'), drop = $('drop');
stage.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
stage.addEventListener('dragleave', e => { if (!stage.contains(e.relatedTarget)) drop.classList.remove('over'); });
stage.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });
window.addEventListener('paste', e => {
  const fs = [...(e.clipboardData && e.clipboardData.files || [])].filter(f => /^image\//.test(f.type));
  if (fs.length) { e.preventDefault(); addFiles(fs); }
});

function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 열지 못했어요')); };
    img.src = url;
  });
}
function imageData(img) {
  const MAX = 3200, f = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * f), h = Math.round(img.naturalHeight * f);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}
function busy(on, tx, p, sub) {
  $('busy').classList.toggle('show', !!on);
  if (tx != null) $('busyTx').textContent = tx;
  if (p != null) $('busyBar').style.width = Math.round(p * 100) + '%';
  if (sub != null) $('busySub').textContent = sub;
}
async function addFiles(files) {
  files = files.filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name));
  if (!files.length) { toast('이미지 파일(JPG · PNG · WEBP)을 넣어 주세요. PDF는 이미지로 저장해서 넣어 주세요'); return; }
  if (!$('oName').value && files[0]) $('oName').value = files[0].name.replace(/\.[^.]+$/, '').slice(0, 40);
  let ok = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    busy(true, `악보 읽는 중 (${doc.pages.length + 1}쪽)`, 0, f.name);
    await wait(30);
    try {
      const img = await loadImage(f), id = imageData(img);
      await wait(10);
      const P = E.analyzePage(id, { layout: doc.opts.layout }, (p, msg) => { $('busyBar').style.width = Math.round(p * 100) + '%'; $('busySub').textContent = msg; });
      if (!P.staves.length) { toast(`'${f.name}'에서 오선을 찾지 못했어요. 더 밝고 똑바로 찍은 사진으로 해 보세요`); continue; }
      doc.pages.push(P); doc.srcs.push(id); ok++;
    } catch (e) {
      toast(/heic|heif/i.test(f.name) ? 'HEIC 사진은 이 브라우저에서 열 수 없어요. JPG로 바꿔서 넣어 주세요' : `'${f.name}': ${e.message}`);
    }
  }
  busy(false);
  if (!ok) return;
  undoStack.length = 0; dirty = true;
  relayout(); buildPages(); renderThumbs();
  toast(doc.badMeasures ? `다 읽었어요 · 빨간 테두리 마디 ${doc.badMeasures}개를 확인해 주세요` : '다 읽었어요 · 틀린 음이 있으면 눌러서 고쳐 주세요');
}
async function reanalyze() {   // 악보 모양을 바꿨을 때 처음부터 다시 읽기
  if (!doc.srcs.length) return;
  busy(true, '다시 읽는 중', 0, '');
  await wait(30);
  const pages = [];
  for (let i = 0; i < doc.srcs.length; i++) {
    busy(true, `다시 읽는 중 (${i + 1}/${doc.srcs.length}쪽)`, 0, '');
    await wait(10);
    pages.push(E.analyzePage(doc.srcs[i], { layout: doc.opts.layout }, p => { $('busyBar').style.width = Math.round(p * 100) + '%'; }));
  }
  doc.pages = pages; busy(false); undoStack.length = 0; sel = null;
  relayout(); buildPages(); renderThumbs();
}

// ───────── 계산 + 화면 ─────────
function relayout() {
  E.layout(doc);
  // 박자 표시 (6/8 · 2/2 는 MIDI 박자표만 따로)
  doc.tsMeta = doc.opts.beats === '6/8' ? [6, 3] : doc.opts.beats === '2/2' ? [2, 1] : null;
  const has = doc.pages.length > 0;
  drop.hidden = has; $('viewBar').hidden = !has;
  ['resSec', 'editSec', 'saveSec'].forEach(id => $(id).hidden = !has);
  $('sMeas').textContent = doc.measures.length;
  $('sNotes').textContent = doc.notes.length;
  $('sBad').textContent = doc.badMeasures || 0;
  $('sBadBox').classList.toggle('bad', !!doc.badMeasures);
  const bl = $('badList'); bl.innerHTML = '';
  doc.measures.filter(M => !M.ok).slice(0, 40).forEach(M => {
    const b = document.createElement('button'); b.textContent = M.no + '마디'; b.title = `음표 길이를 더하면 ${fmtBeats(M.total)}박 — ${fmtBeats(doc.beatsUsed)}박이어야 해요`;
    b.onclick = () => scrollToMeasure(M); bl.appendChild(b);
  });
  const keyTx = doc.keyUsed > 0 ? '♯' + doc.keyUsed : doc.keyUsed < 0 ? '♭' + (-doc.keyUsed) : '없음';
  $('resNote').textContent = `조표 ${keyTx} · 한 마디 ${fmtBeats(doc.beatsUsed)}박${doc.opts.key === 'auto' ? ' (자동)' : ''}. 빨간 마디는 음표 길이를 더한 값이 박자와 달라요 — 빠진 음 · 쉼표나 길이를 확인해 주세요.`;
  drawAll(); renderSel();
}
const fmtBeats = b => Number.isInteger(b) ? String(b) : b.toFixed(2).replace(/0+$/, '');

function buildPages() {
  const box = $('pages'); box.innerHTML = '';
  doc.pages.forEach((P, pi) => {
    const pg = document.createElement('div'); pg.className = 'page' + (tool !== 'sel' ? ' add' : ''); pg.dataset.p = pi;
    const base = document.createElement('canvas'); base.width = P.w; base.height = P.h;
    const im = new ImageData(P.w, P.h), d = im.data;
    for (let i = 0, j = 0; i < P.gray.length; i++, j += 4) { const v = P.gray[i]; d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255; }
    base.getContext('2d').putImageData(im, 0, 0);
    const ov = document.createElement('canvas'); ov.className = 'ov';
    const no = document.createElement('div'); no.className = 'pgNo'; no.textContent = (pi + 1) + '쪽';
    pg.append(no, base, ov); box.appendChild(pg);
    P._el = { pg, base, ov };
    bindPointer(P, ov);
  });
  applyZoom();
}
function fitZoom() { const P = doc.pages[0]; if (!P) return 1; return Math.max(0.15, Math.min(2, (stage.clientWidth - 40) / P.w)); }
function applyZoom() {
  const z = zoom || fitZoom();
  $('zTx').textContent = Math.round(z * 100 / (doc.pages[0] ? 1 : 1)) + '%';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  doc.pages.forEach(P => {
    const { pg, base, ov } = P._el, W = Math.round(P.w * z), H = Math.round(P.h * z);
    pg.style.width = W + 'px'; pg.style.height = H + 'px';
    base.style.width = W + 'px'; base.style.height = H + 'px';
    ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); ov.style.width = W + 'px'; ov.style.height = H + 'px';
    P._z = z; P._dpr = dpr;
  });
  drawAll();
}
$('zIn').onclick = () => { zoom = Math.min(3, (zoom || fitZoom()) * 1.25); applyZoom(); };
$('zOut').onclick = () => { zoom = Math.max(0.15, (zoom || fitZoom()) / 1.25); applyZoom(); };
$('zFit').onclick = () => { zoom = 0; applyZoom(); };
window.addEventListener('resize', () => { if (!zoom) applyZoom(); });

const handOf = H => { const P = H._P; const S = P.staves[H.staff]; return S && S.nInSys > 1 && S.pos === S.nInSys - 1 ? 1 : 0; };
let playing = null;
function drawAll() { doc.pages.forEach(drawPage); }
function drawPage(P) {
  if (!P._el) return;
  const c = P._el.ov, x = c.getContext('2d'), k = P._z * P._dpr, s = P.s;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); x.setTransform(k, 0, 0, k, 0, 0);
  // 마디
  for (const M of doc.measures) {
    if (M.page !== P) continue;
    const St = M.sys.staves.map(i => P.staves[i]);
    const y0 = E.lineY(St[0], 0, M.xa) - 1.2 * s, y1 = E.lineY(St[St.length - 1], 4, M.xa) + 1.2 * s;
    if (!M.ok) { x.fillStyle = 'rgba(255,90,90,.08)'; x.fillRect(M.xa, y0, M.xb - M.xa, y1 - y0); x.strokeStyle = 'rgba(255,90,90,.85)'; x.lineWidth = Math.max(1.5, s * 0.1); x.strokeRect(M.xa, y0, M.xb - M.xa, y1 - y0); }
    x.fillStyle = M.ok ? 'rgba(90,110,140,.85)' : '#ff5a5a'; x.font = `700 ${Math.round(s * 0.8)}px system-ui,sans-serif`;
    x.fillText(String(M.no), M.xa + 0.2 * s, y0 + 0.1 * s);
    if (playing && playing.m === M) { x.fillStyle = 'rgba(242,194,48,.10)'; x.fillRect(M.xa, y0, M.xb - M.xa, y1 - y0); }
  }
  // 쉼표
  for (const R of P.rests) {
    if (R.del) continue;
    const on = sel && sel.r === R;
    x.fillStyle = on ? 'rgba(180,140,255,.55)' : 'rgba(180,140,255,.28)'; x.strokeStyle = on ? '#fff' : '#b48cff'; x.lineWidth = on ? s * 0.16 : s * 0.09;
    roundRect(x, R.x - 0.6 * s, R.y - 0.6 * s, 1.2 * s, 1.2 * s, 0.25 * s); x.fill(); x.stroke();
  }
  // 음표
  const now = playing ? playing.now : -1;
  for (const H of P.heads) {
    if (H.del) continue;
    H._P = P;
    const hand = handOf(H), col = hand ? '95,168,255' : '242,194,48', on = sel && sel.h === H;
    const sounding = playing && H.t != null && now >= H.t && now < H.t + (H.dur * (H.dot ? 1.5 : 1));
    const r = 0.62 * s;
    x.beginPath(); x.ellipse(H.x, H.y, r * 1.1, r, 0, 0, Math.PI * 2);
    x.fillStyle = `rgba(${col},${sounding ? 0.85 : H.dur >= 2 ? 0.18 : 0.38})`; x.fill();
    x.lineWidth = on ? s * 0.2 : s * 0.1; x.strokeStyle = on ? '#ffffff' : `rgb(${col})`; x.stroke();
    if (H.acc != null) { x.fillStyle = '#ff6b6b'; x.font = `700 ${Math.round(s * 1.1)}px system-ui,sans-serif`; x.fillText(H.acc > 0 ? '♯' : H.acc < 0 ? '♭' : '♮', H.x - 1.9 * s, H.y + 0.4 * s); }
    if (H.dot) { x.fillStyle = `rgb(${col})`; x.beginPath(); x.arc(H.x + 1.15 * s, H.y - 0.15 * s, 0.2 * s, 0, Math.PI * 2); x.fill(); }
    if (on && H.name) {
      const tx = H.name + ' · ' + (DUR_NAME[H.dur] || ''); x.font = `700 ${Math.round(s * 0.85)}px system-ui,sans-serif`;
      const tw = x.measureText(tx).width + s * 0.6; x.fillStyle = '#111'; roundRect(x, H.x - tw / 2, H.y - 2.2 * s, tw, 1.2 * s, 0.3 * s); x.fill();
      x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(tx, H.x, H.y - 1.3 * s); x.textAlign = 'left';
    }
  }
  // 넣을 자리 미리보기
  if (ghost && ghost.P === P) {
    x.setLineDash([s * 0.25, s * 0.2]); x.lineWidth = s * 0.1; x.strokeStyle = tool === 'rest' ? '#b48cff' : '#ffffff';
    x.beginPath(); if (tool === 'rest') roundRect(x, ghost.x - 0.6 * s, ghost.y - 0.6 * s, 1.2 * s, 1.2 * s, 0.25 * s); else x.ellipse(ghost.x, ghost.y, 0.68 * s, 0.62 * s, 0, 0, Math.PI * 2);
    x.stroke(); x.setLineDash([]);
    if (ghost.name) { x.fillStyle = '#fff'; x.font = `700 ${Math.round(s * 0.8)}px system-ui,sans-serif`; x.fillText(ghost.name, ghost.x + 0.9 * s, ghost.y - 0.7 * s); }
  }
}
function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

// ───────── 누르기 · 끌기 ─────────
let ghost = null, drag = null;
const toImg = (P, e) => { const r = P._el.ov.getBoundingClientRect(); return { x: (e.clientX - r.left) / P._z, y: (e.clientY - r.top) / P._z }; };
function hit(P, p) {
  const s = P.s; let best = null, bd = 1e9;
  for (const H of P.heads) { if (H.del) continue; const d = Math.hypot((H.x - p.x) / 1.1, H.y - p.y); if (d < 0.85 * s && d < bd) { bd = d; best = { h: H, P }; } }
  for (const R of P.rests) { if (R.del) continue; const d = Math.hypot(R.x - p.x, R.y - p.y); if (d < 0.9 * s && d < bd) { bd = d; best = { r: R, P }; } }
  return best;
}
function bindPointer(P, ov) {
  ov.addEventListener('pointermove', e => {
    const p = toImg(P, e);
    if (drag && drag.P === P) {
      const H = drag.h, S = P.staves[H.staff], k = Math.round((E.lineY(S, 4, H.x) - p.y) / (E.spAt(S, H.x) / 2));
      if (k !== H.k && k > -14 && k < 22) { if (!drag.pushed) { pushUndo(); drag.pushed = true; } H.k = k; H.y = E.stepYOf(P, H.staff, k, H.x); relayout(); preview(H); }
      return;
    }
    if (tool === 'sel') { ov.style.cursor = hit(P, p) ? 'pointer' : 'default'; if (ghost) { ghost = null; drawPage(P); } return; }
    const L = E.locate(P, p.x, p.y);
    const old = ghost; ghost = L ? { P, x: p.x, y: L.y, staff: L.staff, k: L.k, name: tool === 'note' ? noteName(P, L.staff, L.k) : (REST_NAME[addDur] || '') } : null;
    if (old && old.P !== P) drawPage(old.P);
    drawPage(P);
  });
  ov.addEventListener('pointerleave', () => { if (ghost) { ghost = null; drawPage(P); } });
  ov.addEventListener('pointerdown', e => {
    const p = toImg(P, e);
    if (tool === 'sel') {
      const h = hit(P, p); sel = h; drawAll(); renderSel();
      if (h && h.h) { preview(h.h); drag = { h: h.h, P, pushed: false }; ov.setPointerCapture(e.pointerId); }
      return;
    }
    const L = E.locate(P, p.x, p.y); if (!L) { toast('오선 위나 가까이를 눌러 주세요'); return; }
    pushUndo();
    if (tool === 'note') {
      // 같은 오선 · 거의 같은 x 에 있는 음표가 있으면 화음으로 붙여요
      const near = P.heads.find(H => !H.del && H.staff === L.staff && Math.abs(H.x - p.x) < 0.7 * P.s);
      const H = { id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), x: near ? near.x : p.x, y: L.y, k: L.k, staff: L.staff, hollow: addDur >= 2, acc: null, g: near ? near.g : 'ug' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), dur: near ? near.dur : addDur, dot: near ? near.dot : addDot, stem: near ? near.stem : null, user: true };
      if (near) H.y = E.stepYOf(P, L.staff, L.k, H.x);
      P.heads.push(H); sel = { h: H, P }; relayout(); preview(H);
    } else {
      const S = P.staves[L.staff], R = { id: 'ur' + Date.now().toString(36), x: p.x, y: E.lineY(S, 2, p.x), staff: L.staff, dur: addDur * (addDot ? 1.5 : 1), whole: false, user: true };
      P.rests.push(R); sel = { r: R, P }; relayout();
    }
  });
  ov.addEventListener('pointerup', () => { drag = null; });
  ov.addEventListener('pointercancel', () => { drag = null; });
}
function noteName(P, staff, k) {
  const S = P.staves[staff], d = (E.CLEF_BASE[S.clef] || 30) + k, KA = {}, key = doc.keyUsed || 0;
  const SH = [3, 0, 4, 1, 5, 2, 6], FL = [6, 2, 5, 1, 4, 0, 3];
  if (key > 0) for (let i = 0; i < key; i++) KA[SH[i]] = 1; else for (let i = 0; i < -key; i++) KA[FL[i]] = -1;
  return E.nameOf(d, KA[((d % 7) + 7) % 7] || 0);
}

// ───────── 도구 · 고치기 ─────────
$('toolSeg').onclick = e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); };
function setTool(t) {
  tool = t; ghost = null;
  $('toolSeg').querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  doc.pages.forEach(P => P._el && P._el.pg.classList.toggle('add', t !== 'sel'));
  drawAll();
}
$('lenSeg').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-dot')) { addDot = !addDot; if (sel) setSelDot(!selDot()); }
  else { addDur = +b.dataset.d; if (sel) setSelDur(addDur); }
  syncLen();
};
function syncLen() {
  $('lenSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.hasAttribute('data-dot') ? addDot : +b.dataset.d === addDur));
}
const groupOf = H => H._P.heads.filter(o => !o.del && o.g === H.g);
const selDot = () => sel && sel.h ? !!sel.h.dot : false;
function setSelDur(d) {
  if (!sel) return; pushUndo();
  if (sel.h) groupOf(sel.h).forEach(o => { o.dur = d; o.hollow = d >= 2; });
  else if (sel.r) { sel.r.dur = d; sel.r.whole = false; }
  relayout();
}
function setSelDot(on) { if (!sel || !sel.h) return; pushUndo(); groupOf(sel.h).forEach(o => o.dot = on); relayout(); }
function moveSel(dk) {
  if (!sel || !sel.h) return; pushUndo();
  const H = sel.h; H.k += dk; H.y = E.stepYOf(sel.P, H.staff, H.k, H.x); relayout(); preview(H);
}
function setAcc(a) { if (!sel || !sel.h) return; pushUndo(); sel.h.acc = a; relayout(); preview(sel.h); }
function delSel() {
  if (!sel) return; pushUndo();
  if (sel.h) sel.h.del = true; else if (sel.r) sel.r.del = true;
  sel = null; relayout();
}
function renderSel() {
  const box = $('selBox');
  if (!sel) { box.innerHTML = '<p class="empty">음표나 쉼표를 누르면 여기서 고칠 수 있어요. 「음표 넣기」로 빠진 음을 넣어요.</p>'; return; }
  if (sel.r) {
    const R = sel.r;
    box.innerHTML = `<div class="sel"><div class="nm">${R.whole ? '온쉼표 (한 마디 쉼)' : REST_NAME[R.dur] || R.dur + '박 쉼'}</div><div class="sub">${R.m ? R.m + '마디' : ''}</div>
      <div class="acts" style="grid-template-columns:1fr"><button class="btn danger" data-a="del"><span data-ic="trash"></span>지우기</button></div>
      <p class="note">길이는 위쪽 「넣을 길이」를 누르면 바뀌어요.</p></div>`;
  } else {
    const H = sel.h, n = groupOf(H).length;
    box.innerHTML = `<div class="sel"><div class="nm">${H.name || ''} <span style="font-size:12px;color:var(--muted);font-weight:600">${DUR_NAME[H.dur] || ''}${H.dot ? ' (점)' : ''}</span></div>
      <div class="sub">${H.m ? H.m + '마디 · ' : ''}${handOf(H) ? '왼손' : '오른손'}${n > 1 ? ` · 화음 ${n}음 (길이는 화음 전체에 적용)` : ''}</div>
      <div class="acts">
        <button class="btn" data-a="up" title="한 칸 위 (↑)"><span data-ic="up"></span></button>
        <button class="btn" data-a="down" title="한 칸 아래 (↓)"><span data-ic="down"></span></button>
        <button class="btn danger" data-a="del" title="지우기 (Delete)" style="grid-column:span 2"><span data-ic="trash"></span>지우기</button>
        <button class="btn ${H.acc === 1 ? 'on' : ''}" data-a="acc" data-v="1" title="올림표">♯</button>
        <button class="btn ${H.acc === -1 ? 'on' : ''}" data-a="acc" data-v="-1" title="내림표">♭</button>
        <button class="btn ${H.acc === 0 ? 'on' : ''}" data-a="acc" data-v="0" title="제자리표">♮</button>
        <button class="btn ${H.acc == null ? 'on' : ''}" data-a="acc" data-v="" title="임시표 없음 (조표 따름)">없음</button>
      </div></div>`;
  }
  fillIcons(box);
  box.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'up') moveSel(1); else if (a === 'down') moveSel(-1); else if (a === 'del') delSel();
    else if (a === 'acc') setAcc(b.dataset.v === '' ? null : +b.dataset.v);
  });
  if (sel.h) { addDur = sel.h.dur; addDot = !!sel.h.dot; syncLen(); }
}
function scrollToMeasure(M) {
  const P = M.page; if (!P._el) return;
  const St = M.sys.staves.map(i => P.staves[i]), y = E.lineY(St[0], 0, M.xa) * P._z, x = M.xa * P._z;
  const pr = P._el.pg.getBoundingClientRect(), sr = stage.getBoundingClientRect();
  stage.scrollTo({ top: stage.scrollTop + pr.top - sr.top + y - 80, left: Math.max(0, stage.scrollLeft + pr.left - sr.left + x - 60), behavior: 'smooth' });
}

// 되돌리기 (음표 · 쉼표 상태 통째로)
function snap() { return doc.pages.map(P => ({ h: JSON.stringify(P.heads, (k, v) => k.startsWith('_') ? undefined : v), r: JSON.stringify(P.rests) })); }
function pushUndo() { undoStack.push(snap()); if (undoStack.length > 80) undoStack.shift(); dirty = true; }
function undo() {
  const st = undoStack.pop(); if (!st) { toast('더 되돌릴 게 없어요'); return; }
  doc.pages.forEach((P, i) => { if (!st[i]) return; P.heads = JSON.parse(st[i].h); P.rests = JSON.parse(st[i].r); });
  sel = null; relayout();
}
$('undoBtn').onclick = undo;

// 설정
$('oLayout').onchange = e => { doc.opts.layout = e.target.value; e.target.blur(); reanalyze(); };
$('oKey').onchange = e => { doc.opts.key = e.target.value === 'auto' ? 'auto' : +e.target.value; e.target.blur(); if (doc.pages.length) relayout(); };
$('oBeats').onchange = e => {
  const v = e.target.value; doc.opts.beats = v === 'auto' ? 'auto' : v === '6/8' ? 3 : v === '2/2' ? 4 : +v; doc.opts.beatsRaw = v; e.target.blur();
  if (doc.pages.length) relayout();
};
$('oBpm').onchange = e => { doc.opts.bpm = Math.max(30, Math.min(260, +e.target.value || 100)); e.target.value = doc.opts.bpm; };

// ───────── 페이지 목록 ─────────
function renderThumbs() {
  const box = $('thumbs'); box.querySelectorAll('.thumb:not(.add)').forEach(t => t.remove());
  doc.pages.forEach((P, i) => {
    const t = document.createElement('div'); t.className = 'thumb'; t.title = (i + 1) + '쪽으로 가기';
    const c = document.createElement('canvas'), f = 140 / P.w; c.width = 140; c.height = Math.round(P.h * f);
    const src = P._el && P._el.base; if (src) c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    t.innerHTML = `<span>${i + 1}</span><button title="이 페이지 빼기" aria-label="이 페이지 빼기">${svg('x')}</button>`; t.prepend(c);
    t.onclick = e => {
      if (e.target.closest('button')) { if (!confirm((i + 1) + '쪽을 뺄까요?')) return; doc.pages.splice(i, 1); doc.srcs.splice(i, 1); sel = null; undoStack.length = 0; relayout(); buildPages(); renderThumbs(); return; }
      P._el.pg.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    box.insertBefore(t, $('addPg'));
  });
}

// ───────── 미리 듣기 (간단한 피아노 소리) ─────────
let ac = null;
const AC = () => { if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); return ac; };
function pluck(p, t, d, vel = 0.5, out) {
  const c = AC(), f = 440 * Math.pow(2, (p - 69) / 12), g = c.createGain(), o1 = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter();
  o1.type = 'triangle'; o2.type = 'sine'; o1.frequency.value = f; o2.frequency.value = f * 2;
  lp.type = 'lowpass'; lp.frequency.value = Math.min(9000, f * 6);
  const g2 = c.createGain(); g2.gain.value = 0.25;
  o1.connect(g); o2.connect(g2); g2.connect(g); g.connect(lp); lp.connect(out || c.destination);
  const len = Math.max(0.15, d), end = t + len + 0.6;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel * 0.3, t + 0.008);
  g.gain.exponentialRampToValueAtTime(vel * 0.12, t + Math.min(0.5, len)); g.gain.setValueAtTime(vel * 0.12, t + len); g.gain.exponentialRampToValueAtTime(0.0001, end);
  o1.start(t); o2.start(t); o1.stop(end); o2.stop(end);
}
function preview(H) { if (H.pitch != null && !playing) pluck(H.pitch, AC().currentTime + 0.01, 0.35, 0.5); }
function play(fromBeat = 0) {
  if (playing) return stopPlay();
  if (!doc.notes.length) { toast('들을 음표가 없어요'); return; }
  const c = AC(), spb = 60 / (doc.opts.bpm || 100), t0 = c.currentTime + 0.12 - fromBeat * spb, bus = c.createGain(); bus.gain.value = 0.9; bus.connect(c.destination);
  const list = doc.notes.filter(n => n.start >= fromBeat - 1e-6);
  let i = 0;
  playing = { t0, spb, bus, now: fromBeat, m: null };
  const pump = () => {
    if (!playing) return;
    const now = c.currentTime;
    while (i < list.length && t0 + list[i].start * spb < now + 0.25) { const n = list[i++]; pluck(n.pitch, Math.max(now, t0 + n.start * spb), n.dur * spb * 0.95, n.hand ? 0.42 : 0.5, bus); }
    playing.now = (now - t0) / spb;
    const M = doc.measures.find(M => playing.now >= M.start && playing.now < M.start + M.len);
    if (M !== playing.m) { playing.m = M; }
    drawAll();
    if (playing.now > doc.totalBeats + 0.5) return stopPlay();
    playing.raf = requestAnimationFrame(pump);
  };
  pump();
  $('playIc').innerHTML = svg('stop'); $('playTx').textContent = '멈추기';
}
function stopPlay() {
  if (!playing) return;
  cancelAnimationFrame(playing.raf);
  try { playing.bus.gain.setTargetAtTime(0, AC().currentTime, 0.03); setTimeout(() => playing === null && 0, 200); } catch (e) {}
  const b = playing.bus; setTimeout(() => { try { b.disconnect(); } catch (e) {} }, 300);
  playing = null; drawAll();
  $('playIc').innerHTML = svg('play'); $('playTx').textContent = sel ? '고른 마디부터 듣기' : '처음부터 듣기';
}
$('playBtn').onclick = () => play(startBeat());
function startBeat() {
  const m = sel && (sel.h ? sel.h.m : sel.r && sel.r.m);
  const M = m && doc.measures[m - 1]; return M ? M.start : 0;
}

// ───────── 저장 ─────────
const songName = () => ($('oName').value.trim() || '악보 스캔').slice(0, 40);
function midiBytes() {
  const bytes = E.toMidi(doc, songName());
  if (doc.tsMeta) {   // 6/8 · 2/2 박자표로 바꿔 쓰기 (FF 58 04 nn dd)
    for (let i = 0; i < 200 && i < bytes.length - 6; i++) if (bytes[i] === 0xff && bytes[i + 1] === 0x58 && bytes[i + 2] === 4) { bytes[i + 3] = doc.tsMeta[0]; bytes[i + 4] = doc.tsMeta[1]; break; }
  }
  return bytes;
}
$('midiBtn').onclick = () => {
  if (!doc.notes.length) return toast('저장할 음표가 없어요');
  const url = URL.createObjectURL(new Blob([midiBytes()], { type: 'audio/midi' })), a = document.createElement('a');
  a.href = url; a.download = songName().replace(/[\\/:*?"<>|]/g, '_') + '.mid'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000); dirty = false;
  toast('MIDI 파일을 저장했어요');
};
$('studioBtn').onclick = () => {
  if (!doc.notes.length) return toast('보낼 음표가 없어요');
  const b = midiBytes(); let bin = ''; for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  try { localStorage.setItem('tsl-scan-pending', JSON.stringify({ name: songName(), b64: btoa(bin), t: Date.now() })); }
  catch (e) { toast('저장 공간이 부족해요. 「MIDI 저장」으로 파일을 받아서 마이페이지에서 불러와 주세요'); return; }
  dirty = false; stopPlay();
  location.href = './mypage.html?scan=1';
};

// ───────── 키보드 ─────────
document.addEventListener('keydown', e => {
  const tg = (e.target.tagName || '').toLowerCase(); if (tg === 'input' || tg === 'select' || tg === 'textarea') return;
  if (!doc.pages.length) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if (e.key === ' ') { e.preventDefault(); play(startBeat()); return; }
  if (e.key === 'Escape') { if (tool !== 'sel') setTool('sel'); else { sel = null; drawAll(); renderSel(); } return; }
  if (e.key === 'v' || e.key === 'V') return setTool('sel');
  if (e.key === 'n' || e.key === 'N') return setTool('note');
  if (e.key === 'r' || e.key === 'R') return setTool('rest');
  const D = { 1: 4, 2: 2, 3: 1, 4: 0.5, 5: 0.25 };
  if (D[e.key]) { addDur = D[e.key]; if (sel) setSelDur(addDur); syncLen(); return; }
  if (e.key === '.') { addDot = !addDot; if (sel && sel.h) setSelDot(!selDot()); syncLen(); return; }
  if (!sel) return;
  if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delSel(); }
});
window.addEventListener('beforeunload', e => { if (dirty && doc.pages.length) { e.preventDefault(); e.returnValue = ''; } });
})();
