/* Thaniya-SoundLab — 악보 스캔 엔진 (피아노 악보 이미지 → 음표)
 * 브라우저 안에서만 돌아가요 (서버 · 인터넷 필요 없음). window.TSOMR
 *
 * 흐름: 회색조 → 흑백(지역 문턱값) → 기울기 바로잡기 → 줄 간격 재기 → 오선 찾기(줄마다 따라가기)
 *       → 오선 지우기 → 음표 머리 속 구멍 메우기 → 음자리표 · 조표 · 박자표 → 음표 머리 → 기둥 · 꼬리/빔 · 점 · 임시표
 *       → 마디선 → 쉼표 → (layout) 박자 계산 → 음 높이 → 노트 목록
 * 인식 결과(heads · rests)는 사용자가 고칠 수 있고, 고친 뒤 layout() 만 다시 부르면 돼요.
 */
(function (root) {
  'use strict';

  // ───────── 이미지 기본 ─────────
  function toGray(img) {   // {width,height,data(RGBA)} → Uint8Array
    const n = img.width * img.height, d = img.data, g = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const a = d[j + 3] / 255;   // 투명한 곳은 흰색으로
      g[i] = Math.round((0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) * a + 255 * (1 - a));
    }
    return g;
  }
  function resize(g, w, h, nw, nh) {   // 줄일 때는 영역 평균, 늘릴 때는 선형 보간
    const o = new Uint8Array(nw * nh), sx = w / nw, sy = h / nh;
    if (sx >= 1 && sy >= 1) {
      for (let y = 0; y < nh; y++) {
        const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
        for (let x = 0; x < nw; x++) {
          const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
          let s = 0, c = 0;
          for (let yy = y0; yy < y1 && yy < h; yy++) for (let xx = x0; xx < x1 && xx < w; xx++) { s += g[yy * w + xx]; c++; }
          o[y * nw + x] = c ? s / c : 255;
        }
      }
      return o;
    }
    for (let y = 0; y < nh; y++) {
      const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5)), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < nw; x++) {
        const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5)), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
        const a = g[y0 * w + x0] * (1 - tx) + g[y0 * w + x1] * tx, b = g[y1 * w + x0] * (1 - tx) + g[y1 * w + x1] * tx;
        o[y * nw + x] = a * (1 - ty) + b * ty;
      }
    }
    return o;
  }
  function rotate(g, w, h, deg) {   // 가운데 기준 회전 (빈 곳은 흰색)
    const o = new Uint8Array(w * h), a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), cx = w / 2, cy = h / 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = x - cx, dy = y - cy, fx = c * dx + s * dy + cx, fy = -s * dx + c * dy + cy;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { o[y * w + x] = 255; continue; }
      const tx = fx - x0, ty = fy - y0, i = y0 * w + x0;
      o[y * w + x] = (g[i] * (1 - tx) + g[i + 1] * tx) * (1 - ty) + (g[i + w] * (1 - tx) + g[i + w + 1] * tx) * ty;
    }
    return o;
  }
  function otsu(g) {
    const hist = new Float64Array(256); for (let i = 0; i < g.length; i++) hist[g[i]]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, th = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue; const wF = g.length - wB; if (!wF) break;
      sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; th = t; }
    }
    return th;
  }
  // 흑백: 칸마다 평균 · 표준편차로 문턱값(Sauvola)을 구해 부드럽게 이어 붙임 → 사진의 그늘에도 강해요
  function binarize(g, w, h) {
    const B = Math.max(16, Math.round(Math.min(w, h) / 48)), gw = Math.ceil(w / B) + 1, gh = Math.ceil(h / B) + 1;
    const T = new Float32Array(gw * gh), ot = otsu(g);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const cx = i * B, cy = j * B, x0 = Math.max(0, cx - B), x1 = Math.min(w, cx + B), y0 = Math.max(0, cy - B), y1 = Math.min(h, cy + B);
      let s = 0, ss = 0, n = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const v = g[y * w + x]; s += v; ss += v * v; n++; }
      const m = n ? s / n : 255, sd = n ? Math.sqrt(Math.max(0, ss / n - m * m)) : 0;
      T[j * gw + i] = Math.min(m * (1 + 0.3 * (sd / 128 - 1)), ot + 40);
    }
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = y / B, j0 = Math.min(gh - 2, Math.floor(fy)), ty = fy - j0;
      for (let x = 0; x < w; x++) {
        const fx = x / B, i0 = Math.min(gw - 2, Math.floor(fx)), tx = fx - i0, k = j0 * gw + i0;
        const t = (T[k] * (1 - tx) + T[k + 1] * tx) * (1 - ty) + (T[k + gw] * (1 - tx) + T[k + gw + 1] * tx) * ty;
        o[y * w + x] = g[y * w + x] < t ? 1 : 0;
      }
    }
    return o;
  }
  function skewAngle(b, w, h) {   // 가로줄이 가장 또렷해지는 각도 (−4° ~ 4°)
    const pts = [];
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 3) if (b[y * w + x]) pts.push(x - w / 2, y);
    if (pts.length < 200) return 0;
    const score = deg => {
      const t = Math.tan(deg * Math.PI / 180), H = new Float64Array(h + w), off = w / 2 * Math.abs(t) + 2;
      for (let i = 0; i < pts.length; i += 2) { const yy = Math.round(pts[i + 1] + pts[i] * t + off); if (yy >= 0 && yy < H.length) H[yy]++; }
      let s = 0; for (let i = 0; i < H.length; i++) s += H[i] * H[i]; return s;
    };
    let best = 0, bs = -1;
    for (let d = -4; d <= 4.001; d += 0.25) { const s = score(d); if (s > bs) { bs = s; best = d; } }
    const c = best; for (let d = c - 0.25; d <= c + 0.25; d += 0.05) { const s = score(d); if (s > bs) { bs = s; best = d; } }
    return best;
  }
  function runStats(b, w, h) {   // 세로 검정 줄 길이 = 선 두께, 흰 줄 길이 = 줄 사이
    const blk = new Float64Array(200), wht = new Float64Array(200);
    for (let x = 0; x < w; x += 2) {
      let y = 0;
      while (y < h) {
        const v = b[y * w + x]; let n = 0;
        while (y < h && b[y * w + x] === v) { y++; n++; }
        if (n < 200) (v ? blk : wht)[n] += 1;
      }
    }
    let t = 1, bm = 0; for (let i = 1; i < 30; i++) if (blk[i] > bm) { bm = blk[i]; t = i; }
    let gap = 0, wm = 0; for (let i = 3; i < 120; i++) if (wht[i] > wm) { wm = wht[i]; gap = i; }
    return { t, s: gap + t };
  }

  // ───────── 연결 요소 (8방향) ─────────
  function components(b, w, h, x0, y0, x1, y1) {   // 주어진 사각형 안의 검정 덩어리
    const W = x1 - x0, H = y1 - y0, lab = new Int32Array(W * H), comps = [], q = new Int32Array(W * H);
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
      const li = yy * W + xx; if (lab[li] || !b[(yy + y0) * w + xx + x0]) continue;
      const id = comps.length + 1; let qh = 0, qt = 0; q[qt++] = li; lab[li] = id;
      let bx0 = xx, bx1 = xx, by0 = yy, by1 = yy, n = 0;
      while (qh < qt) {
        const c = q[qh++], cx = c % W, cy = (c - cx) / W; n++;
        if (cx < bx0) bx0 = cx; if (cx > bx1) bx1 = cx; if (cy < by0) by0 = cy; if (cy > by1) by1 = cy;
        for (let dy = -1; dy <= 1; dy++) { const ny = cy + dy; if (ny < 0 || ny >= H) continue;
          for (let dx = -1; dx <= 1; dx++) { const nx = cx + dx; if (nx < 0 || nx >= W) continue; const ni = ny * W + nx;
            if (!lab[ni] && b[(ny + y0) * w + nx + x0]) { lab[ni] = id; q[qt++] = ni; } } }
      }
      comps.push({ id, x0: bx0 + x0, y0: by0 + y0, x1: bx1 + x0, y1: by1 + y0, n });
    }
    return { lab, comps, X: x0, Y: y0, W, H, at(x, y) { x -= x0; y -= y0; return x < 0 || y < 0 || x >= W || y >= H ? 0 : lab[y * W + x]; } };
  }

  // ───────── 한 페이지 분석 ─────────
  // opts: { layout: 'auto'|'piano'|'single' }
  function analyzePage(img, opts = {}, progress = () => {}) {
    let w = img.width, h = img.height, g = img.gray || toGray(img);
    // 너무 크면 줄이기 (긴 쪽 2600px)
    const MAX = 2600; let scale = 1;
    if (Math.max(w, h) > MAX) { scale = MAX / Math.max(w, h); const nw = Math.round(w * scale), nh = Math.round(h * scale); g = resize(g, w, h, nw, nh); w = nw; h = nh; }
    progress(0.08, '흑백으로 바꾸는 중');
    let b = binarize(g, w, h);
    const ang = skewAngle(b, w, h);
    if (Math.abs(ang) > 0.12) { g = rotate(g, w, h, ang); b = binarize(g, w, h); }
    progress(0.2, '오선 간격 재는 중');
    let st = runStats(b, w, h);
    // 줄 간격이 14~22px 쯤 되도록 크기 맞추기 (기준값이 모두 이 크기에 맞춰져 있어요)
    if (st.s > 6 && (st.s > 26 || st.s < 14)) {
      const f = Math.max(0.25, Math.min(2.2, 18 / st.s)), nw = Math.round(w * f), nh = Math.round(h * f);
      g = resize(g, w, h, nw, nh); w = nw; h = nh; scale *= f; b = binarize(g, w, h); st = runStats(b, w, h);
    }
    const P = { w, h, gray: g, scale, angle: ang, t: st.t, s: st.s, staves: [], systems: [], heads: [], rests: [], warn: [] };
    progress(0.3, '오선 찾는 중');
    findStaves(P, b);
    if (!P.staves.length) { P.warn.push('오선을 찾지 못했어요'); return P; }
    progress(0.42, '오선 지우는 중');
    const nost = removeStaff(P, b);
    const filled = fillHoles(P, b);
    const fn = nost.slice(); for (let i = 0; i < fn.length; i++) if (filled[i] && !b[i]) fn[i] = 1;   // 오선 없는 그림 + 메운 구멍
    P._b = b; P._n = nost; P._f = filled; P._fn = fn;
    progress(0.55, '음자리표 · 조표 읽는 중');
    groupSystems(P, opts.layout || 'auto', nost);
    for (const S of P.staves) preamble(P, S, nost);
    progress(0.65, '음표 찾는 중');
    for (const S of P.staves) findHeads(P, S, filled, nost, fn);
    progress(0.8, '기둥 · 꼬리 · 임시표 읽는 중');
    for (const S of P.staves) noteDetails(P, S, nost);
    progress(0.9, '마디선 · 쉼표 찾는 중');
    for (const S of P.staves) findBarlines(P, S, nost);
    for (const S of P.staves) findRests(P, S, nost);
    systemMeasures(P);
    delete P._b; delete P._f; delete P._fn;   // 큰 배열은 버리고 (nost 는 음 추가할 때 씀)
    progress(1, '완료');
    return P;
  }

  // ───────── 오선 ─────────
  function findStaves(P, b) {
    const { w, h } = P; let s = P.s, t = P.t;
    // 얇은 가로선만 세기: 세로 두께가 얇은 잉크(빔 · 음표 머리 제외)가 길게 이어진 줄
    const thin = new Uint8Array(w * h), thr = Math.max(3, 2 * t + 1);
    for (let x = 0; x < w; x++) for (let y = 0; y < h;) {
      if (!b[y * w + x]) { y++; continue; }
      const a = y; while (y < h && b[y * w + x]) y++;
      if (y - a <= thr) for (let k = a; k < y; k++) thin[k * w + x] = 1;
    }
    const row = new Float64Array(h), minRun = Math.max(8, 2 * s);
    for (let y = 0; y < h; y++) {
      let x = 0, acc = 0; const o = y * w;
      while (x < w) { if (!thin[o + x]) { x++; continue; } let n = 0, gap = 0; while (x < w && (thin[o + x] || (gap < 2 && x + 1 < w && thin[o + x + 1]))) { if (!thin[o + x]) gap++; x++; n++; } if (n >= minRun) acc += n; }
      row[y] = acc;
    }
    let mx = 0; for (let y = 0; y < h; y++) if (row[y] > mx) mx = row[y];
    if (!mx) return;
    const th = mx * 0.3, lines = [];
    for (let y = 0; y < h;) {
      if (row[y] < th) { y++; continue; }
      let sw = 0, sy = 0; const y0 = y;
      while (y < h && row[y] >= th * 0.6) { sw += row[y]; sy += row[y] * y; y++; }
      lines.push({ y: sy / sw, th: y - y0, wgt: sw });
    }
    // 간격이 고른 5줄 묶기
    const staves = [];
    for (let i = 0; i + 4 < lines.length;) {
      const L = lines.slice(i, i + 5), gaps = []; for (let k = 0; k < 4; k++) gaps.push(L[k + 1].y - L[k].y);
      const m = gaps.reduce((a, c) => a + c, 0) / 4;
      if (m > s * 0.6 && m < s * 1.5 && gaps.every(gp => Math.abs(gp - m) < Math.max(2, m * 0.22))) {
        // 고른 간격으로 맞추기 (한 줄이 조금 어긋나 잡혔을 때)
        const ys = L.map(l => l.y), c = (ys[0] + ys[4]) / 2, sp2 = (ys[4] - ys[0]) / 4;
        staves.push(ys.map((y, k) => Math.abs(y - (c + (k - 2) * sp2)) > sp2 * 0.2 ? c + (k - 2) * sp2 : y)); i += 5;
      }
      else i++;
    }
    if (!staves.length) return;
    const sp = staves.map(L => (L[4] - L[0]) / 4).sort((a, c) => a - c)[staves.length >> 1];
    P.s = sp;
    P.t = t = Math.max(1, Math.min(t, Math.round(sp * 0.3)));
    for (const L of staves) {
      // 가로 범위: 다섯 줄 중 넷 이상에 잉크가 있는 가장 긴 구간
      const has = new Uint8Array(w), tol = Math.max(1, Math.ceil(t / 2) + 1);
      for (let x = 0; x < w; x++) {
        let c = 0;
        for (const ly of L) { const yc = Math.round(ly); for (let d = -tol; d <= tol; d++) { const yy = yc + d; if (yy >= 0 && yy < h && b[yy * w + x]) { c++; break; } } }
        has[x] = c >= 4 ? 1 : 0;
      }
      let best = null, gapMax = Math.round(sp * 1.5);
      for (let x = 0; x < w;) {
        if (!has[x]) { x++; continue; }
        const x0 = x; let last = x;
        while (x < w && x - last <= gapMax) { if (has[x]) last = x; x++; }
        if (!best || last - x0 > best[1] - best[0]) best = [x0, last];
      }
      if (!best || best[1] - best[0] < sp * 8) continue;
      const [x0, x1] = best, n = x1 - x0 + 1, ys = [];
      for (let li = 0; li < 5; li++) ys.push(trackLine(b, w, h, L[li], x0, x1, t));
      // 다섯 줄 간격이 고르게: 혼자 어긋난 줄은 이웃 줄로 다시 맞추기
      for (let i = 0; i < n; i++) {
        const v = ys.map(a => a[i]), sp2 = (v[4] - v[0]) / 4;
        for (let li = 1; li < 4; li++) { const e = v[0] + li * sp2; if (Math.abs(v[li] - e) > sp2 * 0.22) ys[li][i] = e; }
        const sp3 = (ys[3][i] - ys[1][i]) / 2;
        if (Math.abs(ys[0][i] - (ys[1][i] - sp3)) > sp3 * 0.22) ys[0][i] = ys[1][i] - sp3;
        if (Math.abs(ys[4][i] - (ys[3][i] + sp3)) > sp3 * 0.22) ys[4][i] = ys[3][i] + sp3;
      }
      P.staves.push({ i: P.staves.length, x0, x1, ys, n });
    }
    P.staves.sort((a, c) => a.ys[0][0] - c.ys[0][0]); P.staves.forEach((S, i) => S.i = i);
  }
  function trackLine(b, w, h, y0, x0, x1, t) {   // 줄을 따라가며 x마다 y (조금 휜 사진도 따라감)
    const n = x1 - x0 + 1, ys = new Float32Array(n), mid = Math.round((x0 + x1) / 2), win = Math.max(2, t + 1);
    const step = (from, to, dir) => {
      let y = y0;
      for (let x = from; dir > 0 ? x <= to : x >= to; x += dir) {
        let best = null;
        const yc = Math.round(y);
        for (let d = -win; d <= win; d++) {
          const yy = yc + d; if (yy < 1 || yy >= h - 1 || !b[yy * w + x]) continue;
          let a = yy, z = yy; while (a > 0 && b[(a - 1) * w + x] && yc - a < 4 * t + 6) a--; while (z < h - 1 && b[(z + 1) * w + x] && z - yc < 4 * t + 6) z++;
          if (z - a + 1 <= t * 2 + 2) { const c = (a + z) / 2; if (best == null || Math.abs(c - y) < Math.abs(best - y)) best = c; }
        }
        if (best != null && Math.abs(best - y) <= 1.6) y = y * 0.6 + best * 0.4;   // 가까운 것만 따라가요 (음표 테두리에 끌려가지 않게)
        ys[x - x0] = y;
      }
    };
    step(mid, x1, 1); step(mid, x0, -1);
    return ys;
  }
  const lineY = (S, li, x) => { const i = Math.max(0, Math.min(S.n - 1, Math.round(x - S.x0))); return S.ys[li][i]; };
  const spAt = (S, x) => (lineY(S, 4, x) - lineY(S, 0, x)) / 4;
  const stepY = (S, k, x) => lineY(S, 4, x) - k * spAt(S, x) / 2;
  const stepOf = (S, x, y) => (lineY(S, 4, x) - y) / (spAt(S, x) / 2);

  function removeStaff(P, b) {
    const { w, h, t } = P, o = b.slice(), lim = t + Math.max(2, Math.round(t * 0.6));
    for (const S of P.staves) for (let li = 0; li < 5; li++) for (let x = S.x0; x <= S.x1; x++) {
      const yc = Math.round(S.ys[li][x - S.x0]);
      for (let d = -t - 1; d <= t + 1; d++) {
        const y = yc + d; if (y < 0 || y >= h || !b[y * w + x]) continue;
        let a = y, z = y; while (a > 0 && b[(a - 1) * w + x]) a--; while (z < h - 1 && b[(z + 1) * w + x]) z++;
        if (z - a + 1 <= lim && a >= yc - t - 2 && z <= yc + t + 2) for (let yy = a; yy <= z; yy++) o[yy * w + x] = 0;
        break;
      }
    }
    return o;
  }
  function fillHoles(P, n) {   // 흰 머리(2분 · 온음표) 속 구멍 메우기 — 오선이 있는 그대로에서 (줄이 구멍을 둘로 나눠도 둘 다 작은 구멍)
    const { w, h, s } = P, f = n.slice(), seen = new Uint8Array(w * h), q = new Int32Array(w * h);
    const maxA = s * s * 0.7, maxW = s * 1.25, maxH = s * 0.8;
    for (const S of P.staves) {
      const y0 = Math.max(1, Math.round(lineY(S, 0, S.x0) - 7 * s)), y1 = Math.min(h - 2, Math.round(lineY(S, 4, S.x0) + 7 * s));
      for (let y = y0 + 1; y < y1; y++) for (let x = S.x0; x <= S.x1; x++) {
        const i = y * w + x; if (n[i] || seen[i]) continue;
        let qh = 0, qt = 0, bx0 = x, bx1 = x, by0 = y, by1 = y, bad = false; q[qt++] = i; seen[i] = 1;
        while (qh < qt) {
          const c = q[qh++], cx = c % w, cy = (c - cx) / w;
          if (cx < bx0) bx0 = cx; if (cx > bx1) bx1 = cx; if (cy < by0) by0 = cy; if (cy > by1) by1 = cy;
          if (qt > maxA || bx1 - bx0 > maxW || by1 - by0 > maxH || cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= h - 1) { bad = true; }
          if (cx <= S.x0 - 2 || cx >= S.x1 + 2 || cy <= y0 || cy >= y1) { bad = true; continue; }   // 구역 밖은 열린 곳
          if (!n[c - 1] && !seen[c - 1]) { seen[c - 1] = 1; q[qt++] = c - 1; }
          if (!n[c + 1] && !seen[c + 1]) { seen[c + 1] = 1; q[qt++] = c + 1; }
          if (!n[c - w] && !seen[c - w]) { seen[c - w] = 1; q[qt++] = c - w; }
          if (!n[c + w] && !seen[c + w]) { seen[c + w] = 1; q[qt++] = c + w; }
        }
        // 네모난 칸(오선 · 마디선 · 기둥 사이)은 구멍이 아니에요 — 음표 머리 속은 둥글어서 상자를 덜 채워요
        if (!bad && qt / ((bx1 - bx0 + 1) * (by1 - by0 + 1)) > 0.88 && qt > 12) bad = true;
        if (!bad) for (let k = 0; k < qt; k++) f[q[k]] = 1;
      }
    }
    return f;
  }

  // ───────── 큰보표(2단) 묶기 ─────────
  function groupSystems(P, mode, n) {
    const { w, s } = P, St = P.staves;
    const linked = i => {   // i 와 i+1 이 왼쪽 세로줄로 이어져 있나
      const A = St[i], B = St[i + 1]; if (!B) return false;
      const gapTop = Math.round(lineY(A, 4, A.x0)), gapBot = Math.round(lineY(B, 0, B.x0));
      if (gapBot - gapTop > 14 * s || gapBot <= gapTop) return false;
      const xa = Math.min(A.x0, B.x0) - Math.round(2 * s), xb = Math.max(A.x0, B.x0) + Math.round(1.2 * s);
      for (let x = Math.max(0, xa); x <= xb && x < w; x++) {
        let c = 0; for (let y = gapTop; y <= gapBot; y++) if (n[y * w + x]) c++;
        if (c >= (gapBot - gapTop + 1) * 0.9) return true;
      }
      return false;
    };
    const sys = [];
    for (let i = 0; i < St.length;) {
      if (mode === 'single') { sys.push([St[i]]); i++; continue; }
      if (mode === 'piano') { sys.push(St.slice(i, i + 2)); i += 2; continue; }
      const grp = [St[i]]; while (i + grp.length < St.length && linked(i + grp.length - 1) && grp.length < 4) grp.push(St[i + grp.length]);
      sys.push(grp); i += grp.length;
    }
    P.systems = sys.map((list, si) => { list.forEach((S, k) => { S.sys = si; S.pos = k; S.nInSys = list.length; }); return { i: si, staves: list.map(S => S.i), bars: [] }; });
  }

  // ───────── 음자리표 · 조표 · 박자표 ─────────
  function classifyAcc(P, C, cc) {   // 덩어리 하나가 ♯ ♭ ♮ 인지
    const s = P.s, wd = C.x1 - C.x0 + 1, ht = C.y1 - C.y0 + 1;
    if (ht < 1.4 * s || ht > 3.8 * s || wd < 0.35 * s || wd > 1.6 * s) return null;
    const runs = [];
    for (let x = C.x0; x <= C.x1; x++) {
      let best = null;
      for (let y = C.y0; y <= C.y1;) {
        if (!inC(C, cc.at(x, y))) { y++; continue; }
        const a = y; while (y <= C.y1 && inC(C, cc.at(x, y))) y++;
        if (!best || y - a > best[1] - best[0]) best = [a, y - 1];
      }
      runs.push(best);
    }
    const strokes = [];
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i]; if (!r || r[1] - r[0] + 1 < 0.55 * ht) continue;
      const last = strokes[strokes.length - 1];
      if (last && i - last.xe <= 1) { last.xe = i; if (r[1] - r[0] > last.r[1] - last.r[0]) last.r = r; }
      else strokes.push({ xs: i, xe: i, r });
    }
    if (strokes.length >= 2) {
      const a = strokes[0], b = strokes[strokes.length - 1];
      if (b.xs - a.xe < 0.15 * s) return null;
      const dt = b.r[0] - a.r[0], db = b.r[1] - a.r[1];
      if (dt > 0.45 * s && db > 0.45 * s) return { a: 0, y: (C.y0 + C.y1) / 2 };   // ♮: 왼쪽 기둥이 위로, 오른쪽이 아래로
      return { a: 1, y: (C.y0 + C.y1) / 2 };
    }
    if (strokes.length === 1 && strokes[0].xs < wd * 0.4) {
      const topW = rowWidth(C, cc, C.y0, C.y0 + Math.round(ht * 0.35)), botW = rowWidth(C, cc, C.y1 - Math.round(ht * 0.35), C.y1);
      if (topW <= wd * 0.5 && botW >= wd * 0.6) return { a: -1, y: C.y1 - 0.45 * s };
    }
    return null;
  }
  const inC = (C, id) => C.ids ? C.ids.has(id) : id === C.id;
  // 오선을 지우다 ♯ ♮ 의 가로 막대가 끊겨 두 기둥으로 나뉜 것을 하나로 (사진에서 자주 생겨요)
  function mergeStrokes(P, comps) {
    const s = P.s, thin = comps.filter(C => C.x1 - C.x0 < 0.45 * s && C.y1 - C.y0 > 1.3 * s && C.y1 - C.y0 < 3.6 * s), out = [];
    for (const A of thin) for (const B of thin) {
      if (B.x0 <= A.x1 || B.x0 - A.x1 > 0.7 * s) continue;
      const ov = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0); if (ov < 0.5 * Math.min(A.y1 - A.y0, B.y1 - B.y0)) continue;
      const ids = new Set([A.id, B.id]);
      for (const C of comps) if (C !== A && C !== B && C.x0 >= A.x0 - 1 && C.x1 <= B.x1 + 1 && C.y0 >= Math.min(A.y0, B.y0) - 2 && C.y1 <= Math.max(A.y1, B.y1) + 2) ids.add(C.id);
      out.push({ id: A.id, ids, x0: A.x0, y0: Math.min(A.y0, B.y0), x1: B.x1, y1: Math.max(A.y1, B.y1), n: A.n + B.n, merged: true });
    }
    return out;
  }
  function rowWidth(C, cc, ya, yb) {   // 그 높이 범위에서 잉크의 가장 넓은 폭
    let mx = 0;
    for (let y = ya; y <= yb; y++) { let a = -1, z = -1; for (let x = C.x0; x <= C.x1; x++) if (inC(C, cc.at(x, y))) { if (a < 0) a = x; z = x; } if (a >= 0) mx = Math.max(mx, z - a + 1); }
    return mx;
  }
  function staffComps(P, S, n) {
    if (S._cc) return S._cc;
    const s = P.s, y0 = Math.max(0, Math.round(lineY(S, 0, S.x0) - 7 * s)), y1 = Math.min(P.h, Math.round(lineY(S, 4, S.x0) + 7 * s));
    const x0 = Math.max(0, S.x0 - Math.round(s)), x1 = Math.min(P.w, S.x1 + Math.round(s));
    S._cc = components(n, P.w, P.h, x0, y0, x1, y1);
    return S._cc;
  }
  function preamble(P, S, n) {
    const s = P.s, cc = staffComps(P, S, n), top = lineY(S, 0, S.x0), bot = lineY(S, 4, S.x0);
    const near = cc.comps.filter(C => C.x0 < S.x0 + 3.2 * s && C.x1 > S.x0 + 0.2 * s && C.y1 > top - 2 * s && C.y0 < bot + 2 * s && C.x1 - C.x0 > 0.5 * s);
    let clef = null, cEnd = S.x0 + 0.5 * s;
    near.sort((a, b) => b.n - a.n);
    const C = near.find(C => C.y1 - C.y0 > 2.2 * s && C.y1 - C.y0 < 9 * s);
    if (C) {
      const ht = C.y1 - C.y0;
      if (C.y0 < top - 0.8 * s || C.y1 > bot + 0.8 * s || ht > 5 * s) clef = 'g';
      else if (ht < 3.7 * s && C.y0 < top + 0.6 * s && (C.y0 + C.y1) / 2 < (top + bot) / 2 + 0.2 * s) clef = 'f';
      else if (ht >= 3.4 * s) clef = 'c';
      cEnd = C.x1;
    }
    S.clefFound = clef;
    S.clef = clef || (S.nInSys >= 2 && S.pos === S.nInSys - 1 ? 'f' : 'g');
    // 조표 · 박자표: 음자리표 바로 뒤의 덩어리들
    let rest = cc.comps.filter(D => D.x0 >= cEnd - 0.2 * s && D.x0 < cEnd + 14 * s && D.y1 > top - 2.6 * s && D.y0 < bot + 2.6 * s);
    const mg = mergeStrokes(P, rest);
    if (mg.length) { const gone = new Set(); mg.forEach(M => M.ids.forEach(i => gone.add(i))); rest = rest.filter(D => !gone.has(D.id)).concat(mg.filter(M => classifyAcc(P, M, cc))); }
    rest.sort((a, b) => a.x0 - b.x0);
    let last = cEnd, key = 0, kn = 0, ts = [];
    for (const D of rest) {
      if (D.x0 > last + 1.3 * s) break;
      const wd = D.x1 - D.x0, ht = D.y1 - D.y0;
      if ((wd < 0.7 * s && ht < 0.7 * s) || ht < 0.35 * s || (wd < 0.25 * s && ht < 1.2 * s)) { continue; }   // 낮은음자리표 점 · 오선 찌꺼기 · 티끌
      const A = classifyAcc(P, D, cc);
      if (A && !ts.length && A.a !== 0) { if (!kn || Math.sign(key) === A.a) { key += A.a; kn++; last = Math.max(last, D.x1); continue; } }
      if (ht > 1.3 * s && ht < 4.6 * s && wd > 0.7 * s && wd < 2.6 * s && D.y0 > top - 0.6 * s && D.y1 < bot + 0.6 * s) { ts.push(D); last = Math.max(last, D.x1); continue; }
      break;
    }
    if (!ts.length) {   // 박자표 숫자가 사진에서 조각났을 때: 오선 위~아래를 꽉 채우고 밖으로 안 나가는 덩어리 묶음
      const nx = rest.find(D => D.x0 > last - 0.2 * s && D.x0 < last + 1.6 * s && D.y1 - D.y0 > 0.4 * s);
      if (nx) {
        const grp = cc.comps.filter(D => D.x1 >= nx.x0 && D.x0 <= nx.x0 + 2 * s && D.y1 > top - 2 * s && D.y0 < bot + 2 * s && (D.x1 - D.x0 > 0.15 * s || D.y1 - D.y0 > 0.5 * s));
        const u = grp.reduce((a, D) => ({ x0: Math.min(a.x0, D.x0), x1: Math.max(a.x1, D.x1), y0: Math.min(a.y0, D.y0), y1: Math.max(a.y1, D.y1) }), { x0: 1e9, x1: -1, y0: 1e9, y1: -1 });
        const wd = u.x1 - u.x0;
        if (grp.length && u.y0 > top - 0.5 * s && u.y0 < top + 0.6 * s && u.y1 < bot + 0.5 * s && u.y1 > bot - 0.6 * s && wd > 0.8 * s && wd < 2.6 * s) { last = u.x1; ts.push(u); }
      }
    }
    S.key = key; S.tsComps = ts.length;
    S.pre = last + 0.4 * s;
  }

  // ───────── 음표 머리 ─────────
  function findHeads(P, S, f, n, fn) {
    const { w, s } = P, hw = Math.round(0.5 * s), hh = Math.max(2, Math.round(0.3 * s));
    const top = lineY(S, 0, S.x0), bot = lineY(S, 4, S.x0);
    // 위아래 오선과 겹치는 곳은 반씩 나눠 가져요 (한 음표를 두 오선이 같이 잡지 않게)
    const prev = P.staves[S.i - 1], next = P.staves[S.i + 1];
    let zTop = top - 7 * s, zBot = bot + 7 * s;
    if (prev) zTop = Math.max(zTop, (lineY(prev, 4, S.x0) + top) / 2);
    if (next) zBot = Math.min(zBot, (bot + lineY(next, 0, S.x0)) / 2);
    const zy0 = Math.max(0, Math.round(zTop)), zy1 = Math.min(P.h - 1, Math.round(zBot));
    const zx0 = Math.max(0, Math.round(S.pre)), zx1 = Math.min(w - 1, S.x1 + Math.round(s));
    // 구역 안 적분 영상
    const ZW = zx1 - zx0 + 2, ZH = zy1 - zy0 + 2, I = new Uint32Array(ZW * ZH);
    for (let y = 1; y < ZH; y++) { let r = 0; for (let x = 1; x < ZW; x++) { r += f[(y - 1 + zy0) * w + (x - 1 + zx0)]; I[y * ZW + x] = I[(y - 1) * ZW + x] + r; } }
    const box = (xa, ya, xb, yb) => {   // 포함 범위, 구역 좌표
      xa = Math.max(0, xa - zx0); xb = Math.min(ZW - 2, xb - zx0); ya = Math.max(0, ya - zy0); yb = Math.min(ZH - 2, yb - zy0);
      if (xb < xa || yb < ya) return 0;
      return I[(yb + 1) * ZW + xb + 1] - I[ya * ZW + xb + 1] - I[(yb + 1) * ZW + xa] + I[ya * ZW + xa];
    };
    const kHi = Math.floor((bot - zy0) / (s / 2)) - 1, kLo = -Math.floor((zy1 - bot) / (s / 2)) + 1;
    const area = (2 * hw + 1) * (2 * hh + 1), segs = [];
    for (let k = kLo; k <= kHi; k++) {
      let run = null;
      for (let x = zx0 + hw; x <= zx1 - hw; x++) {
        const yc = Math.round(stepY(S, k, x)), fl = box(x - hw, yc - hh, x + hw, yc + hh) / area;
        if (fl >= 0.82) { if (run && x - run.xb <= 1) { run.xb = x; run.m = Math.max(run.m, fl); } else { run = { k, xa: x, xb: x, m: fl }; segs.push(run); } }
      }
    }
    // 길게 이어진 것(빔 · 굵은 선)은 버리고, 위아래로 이웃한 것끼리 묶기
    const ok = segs.filter(r => r.xb - r.xa <= 0.95 * s);
    ok.sort((a, b) => a.k - b.k || a.xa - b.xa);
    const used = new Set(), groups = [];
    for (const r of ok) {
      if (used.has(r)) continue;
      const G = [r]; used.add(r);
      for (let i = 0; i < G.length; i++) for (const o of ok) if (!used.has(o) && Math.abs(o.k - G[i].k) === 1 && o.xa <= G[i].xb + 2 && o.xb >= G[i].xa - 2) { used.add(o); G.push(o); }
      groups.push(G);
    }
    const heads = [];
    for (const G of groups) {
      const cx = G.reduce((a, r) => a + (r.xa + r.xb) / 2, 0) / G.length, kmin = Math.min(...G.map(r => r.k)), kmax = Math.max(...G.map(r => r.k));
      const ya = Math.round(stepY(S, kmax, cx) - 0.9 * s), yb = Math.round(stepY(S, kmin, cx) + 0.9 * s);
      // 가운데 세로선의 잉크 구간 → 쌓인 머리 수
      const cols = [Math.round(cx - 0.12 * s), Math.round(cx), Math.round(cx + 0.12 * s)], found = [];
      for (const x of cols) {
        const rr = []; for (let y = ya; y <= yb;) { if (!f[y * w + x]) { y++; continue; } const a = y; while (y <= yb + s && f[y * w + x]) y++; rr.push([a, y - 1]); }
        found.push(rr);
      }
      const rr = found[1];
      for (const [a, z] of rr) {
        const L = z - a + 1; if (L < 0.75 * s) continue;   // 빔(두께 0.5칸)은 여기서 걸러져요
        const nH = Math.max(1, Math.round(L / (s * 1.0)));
        if (nH > 8) continue;
        for (let i = 0; i < nH; i++) {
          const cy = z + 1 - (L / nH) * (i + 0.5), k = Math.round(stepOf(S, cx, cy));
          if (k < kmin - 1 || k > kmax + 1) continue;
          if (cy < zy0 || cy > zy1) continue;
          // 가운데 가로줄이 너무 길면 머리가 아니에요 (빔 · 굵은 줄)
          const ry = Math.round(cy), rx = Math.round(cx); let l = rx, r = rx;
          if (!fn[ry * w + rx]) continue;
          while (l > 0 && fn[ry * w + l - 1] && rx - l < 4 * s) l--; while (r < w - 1 && fn[ry * w + r + 1] && r - rx < 4 * s) r++;
          if (r - l + 1 > 2.7 * s || r - l + 1 < 0.75 * s) continue;   // 너무 길면 빔, 너무 좁으면 세로줄
          heads.push({ x: cx, k, staff: S.i });
        }
      }
    }
    // 같은 자리 겹친 것 합치기
    heads.sort((a, b) => a.k - b.k || a.x - b.x);
    const out = [];
    for (const H of heads) { const d = out.find(o => o.k === H.k && Math.abs(o.x - H.x) < 0.45 * s); if (!d) out.push(H); }
    for (const H of out) {
      H.y = stepY(S, H.k, H.x);
      // 속이 비었나 (오선 지운 원본에서 가운데 확인, 덧줄이 지나는 가운데 줄은 빼고)
      const ex = Math.round(0.2 * s), ey = Math.round(0.22 * s), cy = Math.round(H.y), cxr = Math.round(H.x);
      let ink = 0, tot = 0;
      for (let y = cy - ey; y <= cy + ey; y++) { if (Math.abs(y - cy) <= Math.max(1, P.t / 2)) continue; for (let x = cxr - ex; x <= cxr + ex; x++) { tot++; ink += n[y * w + x]; } }
      H.hollow = tot ? ink / tot < 0.5 : false;
    }
    S._heads = out;
  }

  function vrunGap(n, w, h, x, y, gap) {   // 짧은 끊김(gap px)은 이어서 보는 세로 구간 (사진 흑백 구멍 대비)
    let yy = y; while (yy < h && yy > 0 && !n[yy * w + x] && Math.abs(yy - y) <= gap) yy++;
    if (!n[yy * w + x]) return null;
    const ink = (x2, y2) => n[y2 * w + x2] || (x2 > 0 && n[y2 * w + x2 - 1]) || (x2 < w - 1 && n[y2 * w + x2 + 1]);
    let a = yy, z = yy, g = 0;
    for (let k = yy - 1; k >= 0; k--) { if (ink(x, k)) { a = k; g = 0; } else if (++g > gap) break; }
    g = 0; for (let k = yy + 1; k < h; k++) { if (ink(x, k)) { z = k; g = 0; } else if (++g > gap) break; }
    return [a, z];
  }
  // 세로 잉크 구간
  function vrun(n, w, h, x, y) { if (x < 0 || x >= w || y < 0 || y >= h || !n[y * w + x]) return null; let a = y, z = y; while (a > 0 && n[(a - 1) * w + x]) a--; while (z < h - 1 && n[(z + 1) * w + x]) z++; return [a, z]; }

  function noteDetails(P, S, n) {
    const { w, h, s } = P, heads = S._heads || [];
    // 기둥
    for (const H of heads) {
      let best = null;
      for (const side of [1, -1]) for (let dx = Math.round(0.3 * s); dx <= Math.round(0.85 * s); dx++) {
        const x = Math.round(H.x + side * dx);
        for (let dy = -Math.round(0.3 * s); dy <= Math.round(0.3 * s); dy += 2) {
          const r = vrun(n, w, h, x, Math.round(H.y + dy)); if (!r) continue;
          const up = H.y - r[0], dn = r[1] - H.y, L = Math.max(up, dn);
          if (!best || L > best.L) best = { L, x, up: up >= dn, tip: up >= dn ? r[0] : r[1] };
          break;
        }
      }
      H.stem = best && best.L >= 2.2 * s ? { x: best.x, up: best.up, tip: best.tip } : null;
    }
    // 임시표 덩어리 (♯ ♭ ♮ 의 작은 구멍이 음표로 잡히지 않게 먼저 찾아 둬요)
    const cc = staffComps(P, S, n);
    const accs = [];
    for (const C of cc.comps.concat(mergeStrokes(P, cc.comps.filter(C => C.x0 > S.pre - s)))) {
      if (C.x1 < S.pre - 0.5 * s) continue;
      const A = classifyAcc(P, C, cc); if (A) accs.push(Object.assign({ C }, A));
    }
    const inAcc = H => accs.some(A => { const id = cc.at(Math.round(H.x), Math.round(H.y)); return inC(A.C, id) || (H.x > A.C.x0 && H.x < A.C.x1 && H.y > A.C.y0 && H.y < A.C.y1 && !H.stem); });
    // 기둥 없는 꽉 찬 머리는 버리기 (숫자 · 글자 등), 기둥 없는 빈 머리 = 온음표
    let list = heads.filter(H => (H.stem || H.hollow) && !inAcc(H));
    // 같은 기둥을 쓰는 머리끼리 화음
    const groups = [];
    for (const H of list) {
      let G = null;
      if (H.stem) G = groups.find(g => g.stem && Math.abs(g.stem.x - H.stem.x) <= 0.3 * s && g.stem.up === H.stem.up && Math.abs(g.stem.tip - H.stem.tip) < 0.6 * s);
      else G = groups.find(g => !g.stem && Math.abs(g.x - H.x) < 0.5 * s);
      if (!G) { G = { stem: H.stem, x: H.x, heads: [] }; groups.push(G); }
      G.heads.push(H);
    }
    // 빔 · 꼬리 개수
    for (const G of groups) {
      let beams = 0;
      if (G.stem) {
        const { x: sx, up, tip } = G.stem, hy = up ? Math.min(...G.heads.map(H => H.y)) : Math.max(...G.heads.map(H => H.y));
        const yA = up ? tip - Math.round(0.3 * s) : Math.round(Math.max(hy + 0.8 * s, tip - 2.8 * s));
        const yB = up ? Math.round(Math.min(hy - 0.8 * s, tip + 2.8 * s)) : tip + Math.round(0.3 * s);
        for (const side of [1, -1]) for (const d of [0.45, 0.7, 0.95]) {
          const x = Math.round(sx + side * d * s); if (x < 0 || x >= w) continue;
          let c = 0;
          for (let y = Math.max(0, yA); y <= Math.min(h - 1, yB);) {
            if (!n[y * w + x]) { y++; continue; }
            const a = y; while (y <= yB && n[y * w + x]) y++;
            const L = y - a; if (L < 0.25 * s || L > 2.8 * s) continue;
            // 빔 · 꼬리는 기둥까지 가로로 이어져 있어야 해요 (옆 마디선 · 다른 음표 제외)
            const yc = (a + y - 1) / 2, dy = Math.round(0.3 * s); let miss = 0;
            for (let xx = Math.min(x, sx) + 1; xx < Math.max(x, sx); xx++) { let hit = false; for (let yy = Math.round(yc) - dy; yy <= Math.round(yc) + dy; yy++) if (n[yy * w + xx]) { hit = true; break; } if (!hit && ++miss > 1) break; }
            if (miss > 1) continue;
            c += Math.max(1, Math.round((L + 0.25 * s) / (0.75 * s)));
          }
          beams = Math.max(beams, c);
        }
      }
      const hollow = G.heads.filter(H => H.hollow).length * 2 > G.heads.length;
      G.dur = !G.stem ? 4 : hollow ? 2 : [1, 0.5, 0.25, 0.125][Math.min(3, beams)];
    }
    // 점
    for (const G of groups) {
      const xs = G.heads.map(H => H.x), xr = Math.max(...xs);
      G.dot = G.heads.some(H => findDot(P, n, xr, H.y, H.k));
    }
    // 임시표
    for (const G of groups) for (const H of G.heads) {
      const cand = accs.filter(A => A.C.x1 < H.x - 0.4 * s && A.C.x1 > H.x - 2.6 * s && Math.abs(A.y - H.y) < 0.42 * s);
      cand.sort((a, b) => b.C.x1 - a.C.x1);
      H.acc = cand.length ? cand[0].a : null;
      if (cand.length) cand[0].used = true;
    }
    S._accs = accs;
    // 결과 정리
    for (const G of groups) {
      const gid = 'g' + (P._gid = (P._gid || 0) + 1);
      for (const H of G.heads) P.heads.push({ id: 'h' + P.heads.length, x: H.x, y: H.y, k: H.k, staff: S.i, hollow: H.hollow, acc: H.acc, g: gid, dur: G.dur, dot: G.dot, stem: G.stem ? { x: G.stem.x, up: G.stem.up, tip: G.stem.tip } : null });
    }
    S._groups = groups;
  }
  function findDot(P, n, xr, y, k) {
    const { w, s } = P, r = Math.max(1, Math.round(0.2 * s));
    const ys = [Math.round(y), Math.round(y - 0.5 * s)];
    for (const yc of ys) for (let x = Math.round(xr + 0.75 * s); x <= Math.round(xr + 1.8 * s); x++) {
      let ink = 0, tot = 0; for (let yy = yc - r; yy <= yc + r; yy++) for (let xx = x - r; xx <= x + r; xx++) { tot++; ink += n[yy * w + xx]; }
      if (ink / tot < 0.75) continue;
      // 둘레는 비어 있어야 점
      const R = Math.round(0.5 * s); let ring = 0, rt = 0;
      for (let yy = yc - R; yy <= yc + R; yy++) for (let xx = x - R; xx <= x + R; xx++) { if (Math.abs(yy - yc) <= r + 1 && Math.abs(xx - x) <= r + 1) continue; rt++; ring += n[yy * w + xx]; }
      if (ring / rt < 0.08) return true;
    }
    return false;
  }

  // ───────── 마디선 ─────────
  function findBarlines(P, S, n) {
    const { w, h, s } = P, stems = P.heads.filter(H => H.staff === S.i && H.stem).map(H => H.stem.x);
    const cand = [];
    for (let x = Math.round(S.pre); x <= Math.min(w - 1, S.x1 + 2); x++) {
      const ya = Math.round(lineY(S, 0, x)), yb = Math.round(lineY(S, 4, x));
      let c = 0; for (let y = ya; y <= yb; y++) c += n[y * w + x] | n[y * w + x - 1] | n[y * w + x + 1] ? (n[y * w + x] ? 1 : 0.7) : 0;
      if (c >= (yb - ya + 1) * 0.88) cand.push(x);
    }
    const bars = [];
    for (let i = 0; i < cand.length;) {
      let j = i; while (j + 1 < cand.length && cand[j + 1] - cand[j] <= 1) j++;
      const xa = cand[i], xb = cand[j], xc = (xa + xb) / 2; i = j + 1;
      if (xb - xa > 0.8 * s) continue;
      const mid = Math.round((lineY(S, 0, xc) + lineY(S, 4, xc)) / 2), r = vrunGap(n, w, h, Math.round(xc), mid, 2); if (!r) continue;
      const upX = lineY(S, 0, xc) - r[0], dnX = r[1] - lineY(S, 4, xc);
      const okUp = upX <= 0.6 * s || reachesStaff(P, S, -1, r[0]), okDn = dnX <= 0.6 * s || reachesStaff(P, S, 1, r[1]);
      if (!okUp || !okDn) continue;
      if (stems.some(sx => Math.abs(sx - xc) < 0.4 * s)) continue;
      if (P.heads.some(H => H.staff === S.i && Math.abs(H.x - xc) < 0.75 * s)) continue;
      bars.push({ x: xc, thick: xb - xa > 0.3 * s });
    }
    S.bars = bars;
  }
  function reachesStaff(P, S, dir, y) {   // 세로줄이 같은 큰보표의 옆 오선까지 닿았나
    const sys = P.systems[S.sys]; if (!sys) return false;
    const other = P.staves[S.i + dir]; if (!other || other.sys !== S.sys) return false;
    const yy = dir < 0 ? lineY(other, 4, other.x0) : lineY(other, 0, other.x0);
    return Math.abs(y - yy) < 1.2 * P.s || (dir < 0 ? y < yy : y > yy);
  }

  // ───────── 쉼표 ─────────
  function findRests(P, S, n) {
    const { w, s } = P, cc = staffComps(P, S, n), top = lineY(S, 0, S.x0), bot = lineY(S, 4, S.x0);
    const hs = P.heads.filter(H => H.staff === S.i), out = [];
    const owned = new Set();
    for (const H of hs) { const id = cc.at(Math.round(H.x), Math.round(H.y)); if (id) owned.add(id); if (H.stem) { const j = cc.at(H.stem.x, Math.round((H.y + H.stem.tip) / 2)); if (j) owned.add(j); } }
    for (const A of (S._accs || [])) { owned.add(A.C.id); if (A.C.ids) A.C.ids.forEach(i => owned.add(i)); }
    for (const C of cc.comps) {
      if (owned.has(C.id) || C.x0 < S.pre || C.x1 > S.x1) continue;
      const wd = C.x1 - C.x0 + 1, ht = C.y1 - C.y0 + 1, cy = (C.y0 + C.y1) / 2, cx = (C.x0 + C.x1) / 2;
      const ltop = lineY(S, 0, cx), lmid = lineY(S, 2, cx), l1 = lineY(S, 1, cx);
      if (cy < ltop - 1.2 * s || cy > lineY(S, 4, cx) + 1.2 * s) continue;
      if (S.bars && S.bars.some(B => Math.abs(B.x - cx) < 0.5 * s)) continue;
      const fill = C.n / (wd * ht);
      let dur = 0, whole = false;
      if (wd >= 0.75 * s && wd <= 1.8 * s && ht >= 0.28 * s && ht <= 0.8 * s && fill > 0.7) {
        if (Math.abs(C.y0 - l1) < 0.4 * s) { dur = 4; whole = true; }
        else if (Math.abs(C.y1 - lmid) < 0.4 * s) dur = 2;
      } else if (ht >= 2.0 * s && ht <= 3.5 * s && wd >= 0.5 * s && wd <= 1.4 * s && fill > 0.2 && fill < 0.7 && Math.abs(cy - lmid) < 1.2 * s) {
        dur = 1;   // 4분쉼표 (16분쉼표는 드물어서 4분으로 보고, 화면에서 고쳐요)
        if (longestV(C, cc) > 0.75 * ht) dur = 0;
      } else if (ht >= 1.3 * s && ht < 2.0 * s && wd >= 0.55 * s && wd <= 1.4 * s && Math.abs(cy - lmid) < 1.3 * s && fill < 0.6) {
        if (monoRight(C, cc) && rowWidth(C, cc, C.y0, C.y0 + Math.round(ht * 0.3)) > wd * 0.45) dur = 0.5;
      }
      if (!dur) continue;
      out.push({ id: 'r' + (P.rests.length + out.length), x: cx, y: cy, staff: S.i, dur, whole });
    }
    P.rests.push(...out);
  }
  function longestV(C, cc) { let mx = 0; for (let x = C.x0; x <= C.x1; x++) { let r = 0; for (let y = C.y0; y <= C.y1; y++) { if (inC(C, cc.at(x, y))) { r++; if (r > mx) mx = r; } else r = 0; } } return mx; }
  function monoRight(C, cc) {   // 오른쪽 끝이 위에서 아래로 갈수록 왼쪽으로 (8분 · 16분 쉼표의 비스듬한 기둥)
    const pts = [];
    for (let y = C.y0; y <= C.y1; y++) { let z = -1; for (let x = C.x1; x >= C.x0; x--) if (inC(C, cc.at(x, y))) { z = x; break; } if (z >= 0) pts.push(z); }
    if (pts.length < 4) return false;
    const a = Math.floor(pts.length * 0.3), b = Math.floor(pts.length * 0.95);
    let bad = 0; for (let i = a + 1; i <= b; i++) if (pts[i] > pts[i - 1] + 1) bad++;
    return bad <= 2 && pts[a] - pts[b] > (C.x1 - C.x0) * 0.3;
  }

  // ───────── 큰보표 마디 ─────────
  function systemMeasures(P) {
    const s = P.s;
    for (const Y of P.systems) {
      const St = Y.staves.map(i => P.staves[i]);
      const all = [];
      St.forEach(S => (S.bars || []).forEach(B => all.push({ x: B.x, st: S.i })));
      all.sort((a, b) => a.x - b.x);
      const cl = [];
      for (const B of all) { const c = cl[cl.length - 1]; if (c && B.x - c.x < 0.9 * s) { c.st.add(B.st); c.x = Math.max(c.x, B.x); } else cl.push({ x: B.x, st: new Set([B.st]) }); }
      const need = St.length;
      // 모든 오선에서 보이면 마디선. 한 오선에서만 보여도 둘레에 음표가 없으면 마디선으로 (사진에서 한쪽이 흐릴 때)
      const hs = P.heads.filter(H => Y.staves.includes(H.staff));
      let bars = cl.filter(c => c.st.size >= need || !hs.some(H => Math.abs(H.x - c.x) < 1.3 * s || (H.stem && Math.abs(H.stem.x - c.x) < 0.8 * s))).map(c => c.x);
      // 겹세로줄(굵은 끝줄 등)은 하나로
      bars = bars.filter((x, i) => !(i + 1 < bars.length && bars[i + 1] - x < 1.4 * s));
      const x0 = Math.max(...St.map(S => S.pre)), x1 = Math.max(...St.map(S => S.x1));
      const edges = [x0, ...bars.filter(x => x > x0 + s && x < x1 - 1.2 * s), x1 + s];
      Y.bars = edges;
    }
  }

  // ───────── 박자 · 음 높이 계산 (고친 뒤에도 다시 부름) ─────────
  const DIA = [0, 2, 4, 5, 7, 9, 11], SH = [3, 0, 4, 1, 5, 2, 6], FL = [6, 2, 5, 1, 4, 0, 3];
  const CLEF_BASE = { g: 30, f: 18, c: 24 };   // 아래 줄의 음 (E4 · G2 · F3)
  function keyAlter(key) { const m = {}; if (key > 0) for (let i = 0; i < key; i++) m[SH[i]] = 1; else for (let i = 0; i < -key; i++) m[FL[i]] = -1; return m; }
  function midiOf(d, a) { return 12 * (Math.floor(d / 7) + 1) + DIA[((d % 7) + 7) % 7] + a; }
  const NAMES = ['도', '레', '미', '파', '솔', '라', '시'];
  function nameOf(d, a) { return NAMES[((d % 7) + 7) % 7] + (a > 0 ? '♯' : a < 0 ? '♭' : '') + (Math.floor(d / 7) - 1 + 1); }

  // doc = { pages:[P], opts:{ key:'auto'|n, beats:'auto'|n, bpm } }
  function layout(doc) {
    const s0 = 1, opts = doc.opts || {};
    // 조표: 자동이면 모든 오선의 다수결
    let key = 0;
    if (opts.key === 'auto' || opts.key == null) {
      // 조표를 못 읽은 오선(0)보다 읽은 오선을 믿어요: 0이 아닌 값이 오선의 1/3 이상이면 그중 가장 많은 것
      const votes = {}; let nAll = 0, nKey = 0;
      for (const P of doc.pages) for (const S of P.staves) { nAll++; if (S.key) { nKey++; votes[S.key] = (votes[S.key] || 0) + 1; } }
      const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
      key = top && nKey >= nAll / 3 ? +top[0] : 0;
    } else key = +opts.key;
    doc.keyUsed = key;
    const KA = keyAlter(key);
    // 마디 목록
    const measures = [];
    for (const P of doc.pages) for (const Y of P.systems) {
      const St = Y.staves.map(i => P.staves[i]), s = P.s;
      for (let m = 0; m + 1 < Y.bars.length; m++) {
        const xa = Y.bars[m], xb = Y.bars[m + 1], M = { page: P, sys: Y, xa, xb, events: [] };
        for (const S of St) {
          const hs = P.heads.filter(H => !H.del && H.staff === S.i && H.x >= xa && H.x < xb);
          const byG = {}; hs.forEach(H => (byG[H.g] || (byG[H.g] = [])).push(H));
          for (const g in byG) {
            const L = byG[g], st = L[0].stem;
            let xs = L.map(H => H.x);
            if (st && L.length > 1) { const norm = L.filter(H => st.up ? H.x < st.x : H.x > st.x); if (norm.length) xs = norm.map(H => H.x); }
            const d = L[0].dur * (L[0].dot ? 1.5 : 1);
            M.events.push({ x: xs.reduce((a, c) => a + c, 0) / xs.length, dur: d, heads: L, staff: S.i, hand: S.pos === 0 || S.nInSys === 1 ? 0 : S.pos === S.nInSys - 1 ? 1 : 0, S });
          }
          for (const R of P.rests) if (!R.del && R.staff === S.i && R.x >= xa && R.x < xb) M.events.push({ x: R.x, dur: R.dur, rest: R, whole: R.whole, staff: S.i, S });
        }
        // 세로로 맞는 것끼리 같은 시각
        const evs = M.events.filter(e => !e.whole).sort((a, b) => a.x - b.x), cols = [];
        for (const e of evs) { const c = cols[cols.length - 1]; if (c && e.x - c.x < 0.65 * s) { c.evs.push(e); c.x = (c.x * (c.evs.length - 1) + e.x) / c.evs.length; } else cols.push({ x: e.x, evs: [e] }); }
        let t = 0;
        for (const c of cols) { c.t = t; for (const e of c.evs) e.t = t; t += Math.min(...c.evs.map(e => e.dur)); }
        for (const e of M.events) if (e.whole) e.t = 0;
        M.total = t; M.cols = cols.length; M.hasWhole = M.events.some(e => e.whole);
        if (M.events.length) measures.push(M);
      }
    }
    // 한 마디 박 수: 자동이면 가장 흔한 길이
    let beats = 4;
    if (opts.beats === 'auto' || opts.beats == null) {
      const v = {}; measures.forEach((M, i) => { if (M.cols >= 2 && i > 0) { const b = Math.round(M.total * 2) / 2; if (b >= 1.5 && b <= 6) v[b] = (v[b] || 0) + 1; } });
      const top = Object.entries(v).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      beats = top ? +top[0] : 4;
      if (!top) { const v2 = {}; measures.forEach(M => { const b = Math.round(M.total * 2) / 2; if (b >= 1.5) v2[b] = (v2[b] || 0) + 1; }); const t2 = Object.entries(v2).sort((a, b) => b[1] - a[1])[0]; if (t2) beats = +t2[0]; }
    } else beats = +opts.beats;
    doc.beatsUsed = beats;
    // 시간 배치 + 음 높이
    const notes = []; let T = 0, bad = 0;
    const widths = measures.map(M => (M.xb - M.xa) / M.page.s).sort((a, b) => a - b), medW = widths[widths.length >> 1] || 1;
    measures.forEach((M, i) => {
      const tot = M.hasWhole && M.total < 1e-6 ? beats : M.total;
      // 못갖춘마디: 첫 마디가 짧고 폭도 눈에 띄게 좁을 때만 (음표를 놓쳐서 짧아진 것과 구별)
      const pickup = i === 0 && tot > 0 && tot < beats - 1e-6 && (M.xb - M.xa) / M.page.s < medW * 0.75;
      // 박이 남으면 쉼으로 채우고, 넘치면 마디 안에서 줄여 넣어요 → 다음 마디들은 어긋나지 않아요
      M.len = pickup ? tot : beats;
      M.squeeze = !pickup && tot > beats + 1e-6 ? beats / tot : 1;
      M.ok = pickup || Math.abs(tot - beats) < 1e-6;
      if (!M.ok) bad++;
      M.start = T; M.no = i + 1;
      const accState = {};
      const evs = M.events.slice().sort((a, b) => a.x - b.x);
      for (const e of evs) {
        if (!e.heads) continue;
        const S = e.S, base = CLEF_BASE[S.clef] || 30;
        const dur = e.dur * M.squeeze; e.t *= M.squeeze;
        for (const H of e.heads.slice().sort((a, b) => a.x - b.x)) {
          const d = base + H.k, key2 = S.i + ':' + d;
          if (H.acc != null) accState[key2] = H.acc;
          const a = accState[key2] != null ? accState[key2] : (KA[((d % 7) + 7) % 7] || 0);
          const p = midiOf(d, a);
          H.pitch = p; H.name = nameOf(d, a); H.t = T + e.t; H.m = M.no;
          if (p >= 21 && p <= 108) notes.push({ pitch: p, start: T + e.t, dur: Math.min(dur, M.len - e.t) > 0 ? Math.min(dur, M.len - e.t) : dur, hand: e.hand, head: H });
        }
      }
      for (const e of evs) if (e.rest) { e.t *= M.squeeze; e.rest.t = T + e.t; e.rest.m = M.no; }
      T += M.len;
    });
    notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    doc.measures = measures; doc.notes = notes; doc.badMeasures = bad; doc.totalBeats = T;
    return doc;
  }

  // ───────── 음 추가 도우미 (화면에서 누른 자리 → 오선 · 칸) ─────────
  function locate(P, x, y) {
    let best = null;
    for (const S of P.staves) {
      if (x < S.x0 - P.s || x > S.x1 + P.s) continue;
      const k = Math.round(stepOf(S, x, y)); if (k < -12 || k > 20) continue;
      const d = Math.abs(stepOf(S, x, y) - 4);
      if (!best || d < best.d) best = { S, k, d };
    }
    return best ? { staff: best.S.i, k: best.k, y: stepY(best.S, best.k, x) } : null;
  }
  function stepYOf(P, staff, k, x) { return stepY(P.staves[staff], k, x); }

  // ───────── MIDI 만들기 ─────────
  function toMidi(doc, name) {
    const PPQ = 480, bpm = Math.max(20, Math.min(300, +(doc.opts && doc.opts.bpm) || 100));
    const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
    const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const str = s => [...s].map(c => c.charCodeAt(0));
    const txt = s => { const b = [...new TextEncoder().encode(s)]; return [...vlq(b.length), ...b]; };
    const trk = evs => { evs.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const d = []; let last = 0; for (const [t, , bytes] of evs) { d.push(...vlq(Math.max(0, t - last)), ...bytes); last = Math.max(last, t); } d.push(0, 0xff, 0x2f, 0); return [...str('MTrk'), ...u32(d.length), ...d]; };
    const tempo = Math.round(60000000 / bpm), beats = doc.beatsUsed || 4, key = doc.keyUsed || 0;
    const num = beats % 1 ? beats * 2 : beats, den = beats % 1 ? 3 : 2;
    const t0 = trk([[0, 0, [0xff, 0x03, ...txt(name || '악보 스캔')]], [0, 0, [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255]], [0, 0, [0xff, 0x58, 4, num, den, 24, 8]], [0, 0, [0xff, 0x59, 2, key & 255, 0]]]);
    const hands = [...new Set(doc.notes.map(n => n.hand))].sort();
    const tracks = [t0];
    for (const hd of hands) {
      const ch = hd, ev = [[0, 0, [0xff, 0x03, ...txt(hands.length > 1 ? (hd ? '왼손' : '오른손') : '피아노')]], [0, 0, [0xc0 | ch, 0]]];
      for (const N of doc.notes) if (N.hand === hd) {
        const a = Math.round(N.start * PPQ), b = Math.max(a + 30, Math.round((N.start + N.dur) * PPQ) - 12);
        ev.push([a, 1, [0x90 | ch, N.pitch, hd ? 82 : 92]], [b, 0, [0x80 | ch, N.pitch, 0]]);
      }
      tracks.push(trk(ev));
    }
    return new Uint8Array([...str('MThd'), ...u32(6), 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255, ...tracks.flat()]);
  }

  const API = { analyzePage, layout, toMidi, locate, stepYOf, toGray, nameOf, midiOf, CLEF_BASE, lineY, spAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.TSOMR = API;
})(typeof self !== 'undefined' ? self : this);
