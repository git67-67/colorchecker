/* ===== Part 4: plots ===== */
let SPEC = null;
function buildSpecColors() {
  const cmf = data.cmfs.cie1931_2.xyz, Mi = S.M3.inv(S.DISP.matrix(S.SPACES.sRGB.xy, S.WHITES.D65)), enc = S.DE.oetf('srgb');
  SPEC = Array.from(data.grid, (l, i) => {
    const lin = S.M3.vec(Mi, [cmf[0][i], cmf[1][i], cmf[2][i]]).map(v => Math.max(v, 0)), m = Math.max(...lin, 1e-9);
    return lin.map(v => Math.round(255 * enc(v / m)));
  });
}
const specRGB = l => { const f = clamp((l - 380) / 5, 0, 80), i = Math.min(79, Math.floor(f)), t = f - i; return SPEC[i].map((c, k) => Math.round(c + (SPEC[i + 1][k] - c) * t)); };
function drawStrip() {
  const cv = $('#strip'), w = Math.max(200, cv.clientWidth || 200), dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = w * dpr; cv.height = 5 * dpr;
  const g = cv.getContext('2d');
  for (let x = 0; x < cv.width; x++) { const l = 400 + 300 * x / cv.width, c = specRGB(l); g.fillStyle = `rgb(${c})`; g.fillRect(x, 0, 1, cv.height); }
}
function theme() {
  return { ink: cssVar('--ink'), ink2: cssVar('--ink-2'), ink3: cssVar('--ink-3'), line: cssVar('--line'), line2: cssVar('--line-2'), bg: cssVar('--panel'), a: cssVar('--a'), b: cssVar('--b'),
    ch: [cssVar('--ch-r') || '#d64545', cssVar('--ch-g') || '#2e9d57', cssVar('--ch-b') || '#3d6fd9'] };
}
function niceTicks(lo, hi, n) {
  const span = hi - lo, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / mag;
  const step = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * mag, out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function legendEl(items) {
  return h('div', { class: 'legend' }, items.map(([label, color, kind]) => h('span', {}, h('i', { class: kind || '', style: kind === 'dot' ? `color:${color}` : `border-color:${color}` }), label)));
}

/* ---------- illuminant mini plot in the control panel ---------- */
function illumMetrics(slot) {
  const cfg = resolved(slot), d = slotData(slot), E = RD.illuminantSPD(cfg.illum, data.grid, d);
  const cmf = data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), an = S.ILL.analyse(E, cmf, data.grid);
  let cri = null; try { cri = S.ILL.cri(E, (data.tcsArr ||= data.tcs.map(r => Float64Array.from(r))), cmf, data.grid, data.daylight, data.grid); } catch (e) { /* out of range */ }
  return { E, an, cri };
}
function drawIllumMini(cv, kv) {
  const slot = state.active, { E, an, cri } = illumMetrics(slot), T = theme();
  const w = Math.max(200, cv.parentElement.clientWidth || 300), hh = 64, dpr = Math.min(3, window.devicePixelRatio || 1);
  cv.width = w * dpr; cv.height = hh * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hh);
  const x0 = 4, x1 = w - 4, base = hh - 6, top = 6;
  for (let x = x0; x < x1; x++) {
    const l = 380 + 400 * (x - x0) / (x1 - x0), i = (l - 380) / 5, k = Math.min(79, Math.floor(i)), v = E[k] + (E[k + 1] - E[k]) * (i - k), c = specRGB(l);
    g.fillStyle = `rgba(${c},0.85)`; g.fillRect(x, base - v * (base - top), 1, v * (base - top));
  }
  g.strokeStyle = T.ink; g.lineWidth = 1.2; g.beginPath();
  for (let k = 0; k < E.length; k++) { const x = x0 + (x1 - x0) * k / 80, y = base - E[k] * (base - top); k ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
  kv.innerHTML = '';
  const items = [['x', fx(an.xy[0], 4)], ['y', fx(an.xy[1], 4)], ['CCT', Number.isFinite(an.cct) ? Math.round(an.cct) + ' K' : '–'], ['Duv', fx(an.duv, 4)], ['CRI Ra', cri ? fx(cri.Ra, 1) : '–'], ['R9', cri ? fx(cri.Ri[8], 0) : '–']];
  for (const [k, v] of items) { kv.append(h('span', {}, k), h('span', { style: 'color:var(--ink)' }, v)); }
}


/* ---------- plot tabs ---------- */
const EXPLORER_OF = { spectra: 'spectra', chroma: 'chroma', vectors: 'vectors', patches: 'colours' };
function drawPlots() {
  if (typeof exOpen !== 'undefined' && exOpen) renderExplorer(true);      // keep the large window current after a render, a resize or a theme change
  if (state.tab !== 'render' || !lastRes.A) return;
  const box = $('#plotbox'); $$('#ptabs .ptab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.p === state.ptab)));
  $('#btnExpand').hidden = !EXPLORER_OF[state.ptab];
  box.innerHTML = ''; box.style.minHeight = '';
  if (state.ptab === 'spectra') plotSpectra(box);
  else if (state.ptab === 'chroma') plotChroma(box);
  else if (state.ptab === 'vectors') plotShifts(box);
  else if (state.ptab === 'patches') plotCompare(box);
  else plotPipeline(box);
}

/* A canvas with a transparent overlay on top (crosshair, highlights) and a tooltip, sized to its wrapper.
 * cssH = a height in px, or 0 to fill the space the layout gives the wrapper (large window). */
function plotCanvas(box, label, cssH, before) {
  const wrap = h('div', { class: 'cvwrap' + (cssH ? '' : ' fill') }), cv = h('canvas', { role: 'img', 'aria-label': label }), ov = h('canvas', { class: 'ov', 'aria-hidden': 'true' });
  wrap.append(cv, ov); if (cssH) wrap.style.height = cssH + 'px';
  box.insertBefore(wrap, before || null);       // elements that follow the canvas are added first so the fill height already accounts for them
  const dpr = Math.min(cssH ? 3 : 2, window.devicePixelRatio || 1), w = Math.max(240, Math.floor(wrap.clientWidth)), H = cssH || Math.max(260, Math.floor(wrap.clientHeight));
  for (const c of [cv, ov]) { c.style.width = w + 'px'; c.style.height = H + 'px'; c.width = Math.round(w * dpr); c.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'), og = ov.getContext('2d');
  for (const c of [g, og]) { c.setTransform(dpr, 0, 0, dpr, 0, 0); c.font = '11px ' + cssVar('--font-mono'); }
  return { wrap, cv, ov, g, og, w, H, clearOv: () => og.clearRect(0, 0, w, H) };
}
/* tooltip inside a position:relative wrapper; flips to stay inside it */
function tip(wrap, x, y, text) {
  let t = $('.plot-tip', wrap); if (!t) { t = h('div', { class: 'plot-tip', role: 'status' }); wrap.append(t); }
  if (!text) { t.hidden = true; return; }
  t.hidden = false; t.textContent = text;
  const tw = t.offsetWidth, th = t.offsetHeight, W = wrap.clientWidth, Hh = wrap.clientHeight;
  let lx = x + 14, ly = y + 16;
  if (lx + tw > W - 2) lx = x - tw - 14;
  if (ly + th > Hh - 2) ly = y - th - 12;
  t.style.left = Math.max(2, lx) + 'px'; t.style.top = Math.max(2, ly) + 'px';
}
function observerCurves(slot) {
  const cfg = resolved(slot), o = cfg.observer;
  const obs = RD.observerCurves({ mode: o.mode, camera: o.camera, human: o.human }, data.grid, slotData(slot));
  const names = o.mode === 'camera' ? ['R', 'G', 'B'] : ['x̄', 'ȳ', 'z̄'];
  let mx = 0; for (const s of obs.s) for (const v of s) mx = Math.max(mx, v);
  return { s: obs.s, names, key: o.mode === 'camera' ? o.camera.id + o.camera.kind + JSON.stringify(o.camera.lens) : o.human.cmf, max: mx };
}
const fmtNm = l => (Math.round(l * 10) / 10) + ' nm';

/* wavelength-only zoom and pan; hover(px, py) is called while no button is down and after a tap */
function attachXZoom(cv, view, geo, redraw, hover, leave) {
  const pts = new Map(), MIN = 12; let moved = 0;
  const lam = px => view.a + (px - geo.L) / geo.pw * (view.b - view.a);
  const setRange = (a, s) => { s = clamp(s, MIN, 400); a = clamp(a, 380, 780 - s); view.a = a; view.b = a + s; };
  const zoomAt = (px, f) => { const l = lam(px), s = (view.b - view.a) / f, t = (l - view.a) / (view.b - view.a); setRange(l - t * s, s); redraw(); };
  cv.style.touchAction = 'none'; cv.style.cursor = 'crosshair';
  const okAt = e => !geo.ok || geo.ok(e.clientY - cv.getBoundingClientRect().top);       // some plots only zoom in part of their area
  cv.addEventListener('wheel', e => { if (!okAt(e)) return; e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, Math.exp(-e.deltaY * 0.0016)); }, { passive: false });
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); if (okAt(e)) pts.set(e.pointerId, [e.clientX, e.clientY]); else pts.set(e.pointerId, null); moved = 0; });
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (!pts.has(e.pointerId)) { hover(px, py); return; }
    const old = pts.get(e.pointerId), now = [e.clientX, e.clientY];
    if (!old) return;
    moved += Math.hypot(now[0] - old[0], now[1] - old[1]);
    if (pts.size === 1) {
      if (moved > 4) { setRange(view.a - (now[0] - old[0]) / geo.pw * (view.b - view.a), view.b - view.a); pts.set(e.pointerId, now); redraw(); cv.style.cursor = 'grabbing'; }
    } else if (pts.size === 2) {
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId)[1]; if (!other) return;
      const d0 = Math.hypot(old[0] - other[0], old[1] - other[1]), d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
      pts.set(e.pointerId, now);
      if (d0 > 8) zoomAt((now[0] + other[0]) / 2 - r.left, d1 / d0);
    }
  });
  const up = e => { const r = cv.getBoundingClientRect(); if (pts.size === 1 && moved <= 4) hover(e.clientX - r.left, e.clientY - r.top); pts.delete(e.pointerId); cv.style.cursor = 'crosshair'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); });
  cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && leave) leave(); });
  cv.addEventListener('dblclick', () => { view.a = 380; view.b = 780; redraw(); });
  return { zoomAt, reset: () => { view.a = 380; view.b = 780; redraw(); } };
}

/* ---------- spectra ---------- */
const SPEC_INLINE = { lights: true, surface: true, observer: true, fill: false, log: false, norm: 'peak', sample: 'pix' };
const specViews = { b: { a: 380, b: 780 } };
const XYZ_Y = () => data.cmfs.cie1931_2.xyz[1];
/* which surface the middle panel shows: the pixel under the inspector, or a chart patch picked in the large window */
function sampleSpec(sp) {
  const cube = lastCube;
  if (sp.sample !== 'pix' && cube.patches && cube.patches[+sp.sample]) {
    const p = cube.patches[+sp.sample];
    return { x: Math.floor((p.x0 + p.x1) / 2), y: Math.floor((p.y0 + p.y1) / 2), label: `patch ${p.idx + 1}${cube.names && cube.names[p.idx] ? ' ' + cube.names[p.idx] : ''}` };
  }
  const { x, y } = pixelIndex(lastRes.A);
  return { x, y, label: `x ${x}, y ${y}` };
}
function plotSpectra(box, o = {}) {
  const big = !!o.big, sp = big ? state.ex.spec : SPEC_INLINE, T = theme(), grid = data.grid, view = big ? specViews.b : { a: 380, b: 780 };
  const oA = observerCurves('A'), oB = observerCurves('B'), differ = oA.key !== oB.key, trans = !!lastCube.transmittance;
  const sm = sampleSpec(sp), refl = SI.spectrumAt(lastCube, sm.x, sm.y), Rg = SI.resample(lastCube.wl, refl, grid, 'hold');
  let EA = RD.illuminantSPD(resolved('A').illum, grid, slotData('A')), EB = RD.illuminantSPD(resolved('B').illum, grid, slotData('B'));
  let normNote = 'peak normalised';
  const EAr = EA, EBr = EB;                          // surface panel always uses peak-normalised lights, like the render
  if (sp.norm === 'Y') {
    const yA = S.ILL.yOf(EA, data.cmfs.cie1931_2.xyz, grid), yB = S.ILL.yOf(EB, data.cmfs.cie1931_2.xyz, grid);
    EB = Float64Array.from(EB, v => v * yA / yB); normNote = 'same luminance, Test peak = 1';
  }
  const LA = Float64Array.from(grid, (_, i) => Rg[i] * EAr[i]), LB = Float64Array.from(grid, (_, i) => Rg[i] * EBr[i]);
  const panels = [];
  if (sp.lights) panels.push({ key: 'lights', title: `Light source, ${normNote}`, names: ['Test', 'Reference'], series: [{ y: EA, c: T.a, w: 2, fill: sp.fill }, { y: EB, c: T.b, w: 2, dash: [6, 4] }], ymax: Math.max(1.05, ...EB) * 1.02, log: sp.log });
  if (sp.surface) panels.push({ key: 'surface', title: `${trans ? 'Transmittance' : 'Reflectance'} and reflected light, ${sm.label}`, names: [trans ? 'T' : 'R', 'Test', 'Reference'], series: [{ y: Rg, c: T.ink3, w: 2 }, { y: LA, c: T.a, w: 2, fill: sp.fill }, { y: LB, c: T.b, w: 2, dash: [6, 4] }], ymax: Math.max(1.05, ...Rg, ...LA, ...LB) * 1.05 });
  if (sp.observer) panels.push({ key: 'observer', title: `Observer (${differ ? 'solid Test, dashed Reference' : oA.names.join(', ')})`, names: oA.names.concat(differ ? oB.names.map(n => n + ' (Ref)') : []),
    series: oA.s.map((s, i) => ({ y: s, c: T.ch[i], w: 2 })).concat(differ ? oB.s.map((s, i) => ({ y: s, c: T.ch[i], w: 1.5, dash: [5, 4] })) : []), ymax: Math.max(oA.max, differ ? oB.max : 0, 0.2) * 1.05 });
  box.append(legendEl([['Test light', T.a], ['Reference light', T.b, 'dash'], [trans ? 'Gel transmittance' : 'Surface reflectance', T.ink3]].concat(oA.names.map((n, i) => ['Observer ' + n, T.ch[i]]), differ ? [['dashed: Reference observer', T.ink3, 'dash']] : [])));
  if (!panels.length) { box.append(h('div', { class: 'hint', style: 'color:var(--ink-3);padding:20px 0' }, 'Switch on at least one panel in the options.')); return; }
  const nP = panels.length, PH0 = 118, GAP = 32, TOP = 20;
  const tail = big ? h('div', { class: 'hint small' }, 'Move over the plot to read values at a wavelength. Scroll or pinch to zoom the wavelength axis, drag to pan, double-click to reset.') : null; if (tail) box.append(tail);
  const P = plotCanvas(box, 'Spectral plots: light sources, surface under the lights, observer curves', big ? 0 : nP * PH0 + (nP - 1) * GAP + TOP + 46, tail), { g, og, w, H } = P;
  const PH = big ? Math.max(70, Math.floor((H - TOP - 40 - (nP - 1) * GAP) / nP)) : PH0;
  const L = 46, R = 12, pw = w - L - R, stripY = TOP + nP * PH + (nP - 1) * GAP + 22;
  const X = l => L + (l - view.a) / (view.b - view.a) * pw, panTop = k => TOP + k * (PH + GAP);
  const LOGMIN = -3, yMap = (p, top) => p.log ? (v => top + PH - (clamp(Math.log10(Math.max(v, 1e-3)), LOGMIN, 0.1) - LOGMIN) / (0.1 - LOGMIN) * PH) : (v => top + PH - v / p.ymax * PH);
  const interp = (arr, l) => { const f = clamp((l - 380) / 5, 0, 80), i = Math.min(79, Math.floor(f)), t = f - i; return arr[i] + (arr[i + 1] - arr[i]) * t; };
  const draw = () => {
    g.clearRect(0, 0, w, H);
    const wt = niceTicks(view.a, view.b, Math.max(4, Math.round(pw / 70)));
    panels.forEach((p, k) => {
      const top = panTop(k), Y = yMap(p, top);
      g.fillStyle = T.ink2; g.textAlign = 'left'; g.fillText(p.title, L, top - 7);
      g.strokeStyle = T.line2; g.lineWidth = 1; g.fillStyle = T.ink3; g.textAlign = 'right';
      const yt = p.log ? [0.001, 0.01, 0.1, 1] : niceTicks(0, p.ymax, big ? 5 : 4);
      for (const v of yt) { g.beginPath(); g.moveTo(L, Y(v) + .5); g.lineTo(L + pw, Y(v) + .5); g.stroke(); g.fillText(p.log ? (v < 1 ? v : '1') : +v.toFixed(2), L - 6, Y(v) + 4); }
      g.textAlign = 'center';
      for (const l of wt) { g.beginPath(); g.moveTo(X(l) + .5, top); g.lineTo(X(l) + .5, top + PH); g.stroke(); g.fillText(l, X(l), top + PH + 13); }
      g.save(); g.beginPath(); g.rect(L, top - 2, pw, PH + 4); g.clip();
      for (const s of p.series) if (s.fill) {
        for (let px = 0; px < pw; px++) {
          const l = view.a + (px + .5) / pw * (view.b - view.a), v = interp(s.y, l), yy = Y(v);
          g.fillStyle = `rgba(${specRGB(l)},${l >= 400 && l <= 700 ? 0.5 : 0.22})`; g.fillRect(L + px, yy, 1, top + PH - yy);
        }
      }
      for (const s of p.series) {
        g.strokeStyle = s.c; g.lineWidth = s.w; g.setLineDash(s.dash || []); g.beginPath();
        let started = false;
        for (let i = 0; i < grid.length; i++) { if (grid[i] < view.a - 10 || grid[i] > view.b + 10) { continue; } const px = X(grid[i]), py = Y(s.y[i]); started ? g.lineTo(px, py) : g.moveTo(px, py); started = true; }
        g.stroke();
      }
      g.restore(); g.setLineDash([]);
    });
    const sy = stripY;
    for (let px = 0; px < pw; px++) { g.fillStyle = `rgb(${specRGB(view.a + (px + .5) / pw * (view.b - view.a))})`; g.fillRect(L + px, sy, 1, 6); }
    g.fillStyle = T.ink3; g.textAlign = 'right'; g.fillText('nm', L + pw, sy + 19);
    if (big && (view.b - view.a) < 399) { g.textAlign = 'left'; g.fillText(`${Math.round(view.a)}–${Math.round(view.b)} nm, double-click to reset`, L, sy + 19); }
    P.clearOv();
  };
  const hover = (px, py) => {
    P.clearOv();
    if (px < L || px > L + pw) { tip(P.wrap, 0, 0, ''); return; }
    const lraw = view.a + (px - L) / pw * (view.b - view.a), i = clamp(Math.round((lraw - 380) / 5), 0, 80), l = grid[i], x = X(l);
    og.strokeStyle = T.ink; og.lineWidth = 1; og.beginPath(); og.moveTo(x + .5, TOP - 6); og.lineTo(x + .5, panTop(nP - 1) + PH); og.stroke();
    const lines = [fmtNm(l)];
    panels.forEach((p, k) => {
      const top = panTop(k), Y = yMap(p, top);
      p.series.forEach(s => { og.fillStyle = s.c; og.strokeStyle = cssVar('--panel'); og.lineWidth = 1.5; og.beginPath(); og.arc(x, Y(s.y[i]), 3.6, 0, 7); og.fill(); og.stroke(); });
      lines.push(p.names.map((n, j) => `${n} ${fx(p.series[j].y[i], 3)}`).join('  '));
    });
    tip(P.wrap, x, py, lines.join('\n'));
  };
  const leave = () => { P.clearOv(); tip(P.wrap, 0, 0, ''); };
  if (big) attachXZoom(P.cv, view, { L, pw }, draw, hover, leave);
  else { P.cv.addEventListener('pointermove', e => { const r = P.cv.getBoundingClientRect(); hover(e.clientX - r.left, e.clientY - r.top); }); P.cv.addEventListener('pointerleave', leave); }
  draw();
}

/* ---------- chromaticity ---------- */
function samplePoints() {
  const cube = lastCube, pts = [];
  if (cube.patches) cube.patches.forEach(p => { const x = Math.floor((p.x0 + p.x1) / 2), y = Math.floor((p.y0 + p.y1) / 2); pts.push({ p: y * cube.w + x, name: `${p.idx + 1} ${cube.names?.[p.idx] || ''}`.trim() }); });
  else { const nx = 22, ny = 14; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = Math.floor((i + .5) / nx * cube.w), y = Math.floor((j + .5) / ny * cube.h); pts.push({ p: y * cube.w + x, name: `x ${x}, y ${y}` }); } }
  return pts;
}
const uvp = (X, Y, Z) => CS.XYZtoUV(X, Y, Z);
/* pan and zoom shared by the chromaticity and colour-shift plots.
 * view = { cx, cy, z }: data coordinates at the plot centre and a zoom factor; geom() gives the pixel frame.
 * hoverFn(px, py) runs while no button is down and after a tap (so touch screens can read values too); leaveFn when a mouse leaves. */
function attachPanZoom(cv, view, geom, redraw, hoverFn, leaveFn) {
  const pts = new Map(); let moved = 0;
  const toData = (px, py) => { const q = geom(); return [view.cx + (px - q.ml - q.pw / 2) / q.sc, view.cy - (py - q.mt - q.ph / 2) / q.sc]; };
  const zoomAt = (px, py, f) => {
    const q = geom(), [dx, dy] = toData(px, py), z2 = clamp(view.z * f, 1, 120), sc2 = q.sc / view.z * z2;
    view.z = z2; view.cx = dx - (px - q.ml - q.pw / 2) / sc2; view.cy = dy + (py - q.mt - q.ph / 2) / sc2; view.auto = false;
    redraw();
  };
  cv.style.touchAction = 'none'; cv.style.cursor = 'crosshair';
  cv.addEventListener('wheel', e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016)); }, { passive: false });
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; });
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect();
    if (!pts.has(e.pointerId)) { if (hoverFn) hoverFn(e.clientX - r.left, e.clientY - r.top); return; }
    const old = pts.get(e.pointerId), now = [e.clientX, e.clientY], q = geom();
    moved += Math.hypot(now[0] - old[0], now[1] - old[1]);
    if (pts.size === 1) { if (moved > 4) { view.cx -= (now[0] - old[0]) / q.sc; view.cy += (now[1] - old[1]) / q.sc; view.auto = false; pts.set(e.pointerId, now); cv.style.cursor = 'grabbing'; redraw(); } }
    else if (pts.size === 2) {
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId)[1], d0 = Math.hypot(old[0] - other[0], old[1] - other[1]), d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
      pts.set(e.pointerId, now);
      if (d0 > 8) zoomAt((now[0] + other[0]) / 2 - r.left, (now[1] + other[1]) / 2 - r.top, d1 / d0);
    }
  });
  const up = e => { const r = cv.getBoundingClientRect(); if (pts.size === 1 && moved <= 4 && hoverFn) hoverFn(e.clientX - r.left, e.clientY - r.top); pts.delete(e.pointerId); cv.style.cursor = 'crosshair'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); });
  cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && leaveFn) leaveFn(); });
  cv.addEventListener('dblclick', () => { view.cx = view.cx0; view.cy = view.cy0; view.z = 1; view.auto = false; redraw(); });
  return { zoomAt };
}
const tickFmt = step => v => v.toFixed(Math.max(0, Math.min(4, Math.ceil(-Math.log10(step) - 1e-9))));

/* The three chromaticity systems. Every conversion goes through CIE 1931 xy. */
const CSYS = {
  xy: { name: 'CIE 1931 xy', ax: ['x', 'y'], d: 4, unit: 'Δxy', box: [-0.02, 0.82, -0.02, 0.88], fromXY: (x, y) => [x, y], toXY: (a, b) => [a, b] },
  upvp: { name: 'CIE 1976 u′v′', ax: ['u′', 'v′'], d: 4, unit: 'Δu′v′', box: [-0.02, 0.66, -0.02, 0.62],
    fromXY: (x, y) => { const d = -2 * x + 12 * y + 3; return [4 * x / d, 9 * y / d]; }, toXY: (u, v) => { const d = 6 * u - 16 * v + 12; return [9 * u / d, 4 * v / d]; } },
  uv: { name: 'CIE 1960 uv', ax: ['u', 'v'], d: 4, unit: 'Δuv', box: [-0.02, 0.66, -0.02, 0.40],
    fromXY: (x, y) => { const d = -2 * x + 12 * y + 3; return [4 * x / d, 6 * y / d]; }, toXY: (u, v) => { const d = 2 * u - 8 * v + 4; return [3 * u / d, 2 * v / d]; } }
};
const xyOfXYZ = (X, Y, Z) => { const s = X + Y + Z; return s > 0 ? [X / s, Y / s] : [1 / 3, 1 / 3]; };
const GAMUT_REFS = { sRGB: ['sRGB', '#8a8a8a'], P3: ['Display P3', '#1a9e8f'], Rec2020: ['Rec. 2020', '#8e5bd8'], AdobeRGB: ['Adobe RGB', '#a0642c'] };
const dayXY = t => { const x = t <= 7000 ? -4.6070e9 / t ** 3 + 2.9678e6 / t ** 2 + 0.09911e3 / t + 0.244063 : -2.0064e9 / t ** 3 + 1.9018e6 / t ** 2 + 0.24748e3 / t + 0.237040; return [x, -3 * x * x + 2.87 * x - 0.275]; };
const chromaViews = {};
function chromaOpts() { const c = state.ex.chroma; if (!CSYS[c.sys]) c.sys = 'upvp'; if (!['auto', 'cie1931_2', 'cie1964_10', 'cie2015_2'].includes(c.cmf)) c.cmf = 'auto'; c.gamutRefs = (c.gamutRefs || []).filter(k => GAMUT_REFS[k]); return c; }
function plotChroma(box, o = {}) {
  const T = theme(), c = chromaOpts(), SY = CSYS[c.sys], big = !!o.big, again = () => (o.rerender ? o.rerender() : drawPlots());
  const [bu0, bu1, bv0, bv1] = SY.box, view = (chromaViews[(big ? 'b' : 'i') + c.sys] ||= { cx: 0, cy: 0, z: 1, cx0: 0, cy0: 0, auto: true });
  view.cx0 = (bu0 + bu1) / 2; view.cy0 = (bv0 + bv1) / 2;
  const rA = lastRes.A, rB = lastRes.B, pts = samplePoints(), many = pts.length > 60;
  const lg = [];
  if (c.samples) lg.push(['Test', T.a, 'dot'], ['Reference', T.b, 'dot']);
  if (c.whites) lg.push(['Light white ×', T.ink2, 'dot'], ['Display white □', T.ink, 'dot']);
  lg.push(['Display gamut', T.ink3]);
  for (const k of c.gamutRefs) lg.push([GAMUT_REFS[k][0], GAMUT_REFS[k][1]]);
  if (c.planck) lg.push(['Planckian locus', T.ink3, 'dash']);
  if (c.daylight) lg.push(['Daylight locus', '#c28a00']);
  if (c.band) lg.push(['Duv ±0.0054', T.ink3, 'dash']);
  box.append(legendEl(lg));
  const tools = h('div', { class: 'ptools' }); box.append(tools);
  let pz = null;
  const zb = (label, title, fn) => h('button', { class: 'btn sm', title, 'aria-label': title, onclick: fn }, label);
  const seg = h('div', { class: 'seg sm', role: 'group', 'aria-label': 'Chromaticity system' }, Object.keys(CSYS).map(k => h('button', { 'aria-pressed': String(k === c.sys), title: CSYS[k].name, onclick: () => { state.ex.chroma.sys = k; saveState(); again(); } }, k === 'xy' ? 'xy' : k === 'upvp' ? 'u′v′' : 'uv (1960)')));
  tools.append(seg, zb('+', 'Zoom in', () => pz.zoomAt(ml + pw / 2, mt + ph / 2, 1.6)), zb('−', 'Zoom out', () => pz.zoomAt(ml + pw / 2, mt + ph / 2, 1 / 1.6)),
    zb('Zoom to colours', 'Fit the colours and lights', () => { fit(); view.auto = true; draw(); }), zb('Full diagram', 'Show the whole diagram', () => { view.cx = view.cx0; view.cy = view.cy0; view.z = 1; view.auto = false; draw(); }),
    h('span', { class: 'hint small' }, 'Scroll or pinch to zoom, drag to pan, double-click to reset.'));
  const w0 = Math.max(240, box.clientWidth - 24), ml = 46, mb = 28, mt = 8, mr = 10;
  const H0 = clamp(Math.round((w0 - ml - mr) * (bv1 - bv0) / (bu1 - bu0)) + mt + mb, 250, 560);
  const readout = h('div', { class: 'xread', 'aria-live': 'off' }, 'Move over the diagram to read coordinates.'), foot = h('div', { class: 'hint small' }, 'Chromaticity after adaptation or camera correction, before tone mapping. Each line joins a colour under the Test light to the same colour under the Reference light.');
  box.append(readout, foot);
  const P = plotCanvas(box, `${SY.name} chromaticity diagram, zoomable`, big ? 0 : H0, readout), { g, og, w, H } = P;
  const pw = w - ml - mr, ph = H - mt - mb, sc0 = Math.min(pw / (bu1 - bu0), ph / (bv1 - bv0));
  const geom = () => ({ ml, mt, pw, ph, sc: sc0 * view.z });
  // data in the chosen system
  const proj = (res, p) => SY.fromXY(...xyOfXYZ(res.xyzOut[p * 3], res.xyzOut[p * 3 + 1], res.xyzOut[p * 3 + 2]));
  const sample = pts.map(q => ({ q, a: proj(rA, q.p), b: proj(rB, q.p) }));
  const lightW = [rA, rB].map(r => SY.fromXY(...r.info.illum.xy)), dispW = SY.fromXY(...xyOfXYZ(...rA.info.disp.whiteXYZ));
  const ob = resolved('A').observer, cmfKey = c.cmf === 'auto' ? (ob.mode === 'human' ? ob.human.cmf : 'cie1931_2') : c.cmf, cmfT = (data.cmfs[cmfKey] || data.cmfs.cie1931_2).xyz;
  const locus = []; data.grid.forEach((l, i) => { if (l >= 400 && l <= 700) { const xy = xyOfXYZ(cmfT[0][i], cmfT[1][i], cmfT[2][i]); locus.push({ l, xy, p: SY.fromXY(...xy) }); } });
  const PL = CS._locus, tIdx = t => clamp(Math.round(Math.log(t / 1000) / Math.log(1.004)), 1, PL.T.length - 2);
  const planckAt = (i, off = 0) => {                 // point on the Planckian locus, moved by `off` along its normal in CIE 1960 uv (+ = above the locus)
    const j0 = Math.max(0, i - 1), j1 = Math.min(PL.T.length - 1, i + 1), tu = PL.uv[j1][0] - PL.uv[j0][0], tv = PL.uv[j1][1] - PL.uv[j0][1], n = Math.hypot(tu, tv) || 1;
    return SY.fromXY(...CSYS.uv.toXY(PL.uv[i][0] + off * tv / n, PL.uv[i][1] - off * tu / n));
  };
  let scr = [];
  const fit = () => {
    const all = (c.samples ? sample.flatMap(s => [s.a, s.b]) : []).concat(lightW, [dispW]);
    const u = all.map(p => p[0]), v = all.map(p => p[1]), du = Math.max(Math.max(...u) - Math.min(...u), 0.004), dv = Math.max(Math.max(...v) - Math.min(...v), 0.004);
    view.cx = (Math.max(...u) + Math.min(...u)) / 2; view.cy = (Math.max(...v) + Math.min(...v)) / 2;
    view.z = clamp(Math.min(pw / (du * 1.35), ph / (dv * 1.35)) / sc0, 1, 120);
  };
  const Mi = S.M3.inv(S.DISP.matrix(S.SPACES.sRGB.xy, S.WHITES.D65)), enc = S.DE.oetf('srgb'), fillCv = document.createElement('canvas');
  const draw = () => {
    const sc = geom().sc, X = u => ml + pw / 2 + (u - view.cx) * sc, Y = v => mt + ph / 2 - (v - view.cy) * sc;
    const u0 = view.cx - pw / 2 / sc, u1 = view.cx + pw / 2 / sc, v0 = view.cy - ph / 2 / sc, v1 = view.cy + ph / 2 / sc;
    g.clearRect(0, 0, w, H);
    g.save(); g.beginPath(); g.rect(ml, mt, pw, ph); g.clip();
    const vt = niceTicks(v0, v1, clamp(Math.round(ph / 48), 3, 12)), ut = niceTicks(u0, u1, clamp(Math.round(pw / 64), 3, 14)), line = (pa, dash, col, lw) => { g.strokeStyle = col; g.lineWidth = lw; g.setLineDash(dash); g.beginPath(); pa.forEach((p, i) => i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))); g.stroke(); g.setLineDash([]); };
    // colour-filled diagram, clipped to the spectral locus
    if (c.fillDiagram) {
      const st = 3, bw = Math.ceil(pw / st), bh = Math.ceil(ph / st); fillCv.width = bw; fillCv.height = bh;
      const fg = fillCv.getContext('2d'), im = fg.createImageData(bw, bh);
      for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
        const a = view.cx + (ml + (i + .5) * st - ml - pw / 2) / sc, b = view.cy - (mt + (j + .5) * st - mt - ph / 2) / sc, [x, y] = SY.toXY(a, b), k = (j * bw + i) * 4;
        if (!(y > 1e-4)) continue;
        const lin = S.M3.vec(Mi, [x / y, 1, (1 - x - y) / y]), mn = Math.min(0, lin[0], lin[1], lin[2]), m = Math.max(lin[0] - mn, lin[1] - mn, lin[2] - mn, 1e-9);
        im.data[k] = 255 * enc((lin[0] - mn) / m); im.data[k + 1] = 255 * enc((lin[1] - mn) / m); im.data[k + 2] = 255 * enc((lin[2] - mn) / m); im.data[k + 3] = 255;
      }
      fg.putImageData(im, 0, 0);
      g.save(); g.beginPath(); locus.forEach((q, i) => i ? g.lineTo(X(q.p[0]), Y(q.p[1])) : g.moveTo(X(q.p[0]), Y(q.p[1]))); g.closePath(); g.clip();
      g.globalAlpha = 0.82; g.imageSmoothingEnabled = true; g.drawImage(fillCv, ml, mt, bw * st, bh * st); g.restore();
    }
    if (c.grid) {
      g.strokeStyle = T.line2; g.lineWidth = 1;
      for (const v of vt) { g.beginPath(); g.moveTo(ml, Y(v) + .5); g.lineTo(ml + pw, Y(v) + .5); g.stroke(); }
      for (const u of ut) { g.beginPath(); g.moveTo(X(u) + .5, mt); g.lineTo(X(u) + .5, mt + ph); g.stroke(); }
    }
    // Planckian locus with isotherms and the Duv band, daylight locus
    if (c.planck || c.iso || c.band) {
      const idx = []; for (let i = 0; i < PL.T.length; i++) if (PL.T[i] >= 1500 && PL.T[i] <= 25000) idx.push(i);
      if (c.band) for (const s of [1, -1]) line(idx.map(i => planckAt(i, s * 0.0054)), [2, 3], T.ink3, 1);
      if (c.planck) line(idx.map(i => planckAt(i)), [4, 3], T.ink3, 1.2);
      if (c.iso) for (const t of [1700, 2000, 2200, 2500, 2700, 3000, 3500, 4000, 5000, 6500, 10000]) { const i = tIdx(t); line([planckAt(i, 0.02), planckAt(i, -0.02)], [], T.line, 1); }
      const labelAt = (t, txt) => { const i = tIdx(t), p = planckAt(i), below = planckAt(i, -0.012);
        const px = X(p[0]), py = Y(p[1]), bx = X(below[0]), by = Y(below[1]), dx = bx - px, dy = by - py, dl = Math.hypot(dx, dy) || 1;
        g.fillStyle = T.ink3; g.fillRect(px - 1.5, py - 1.5, 3, 3);
        if (px > ml - 10 && px < ml + pw + 10 && py > mt - 10 && py < mt + ph + 10) { const lx = px + dx / dl * 11, ly = py + dy / dl * 11; g.textAlign = dx / dl > .35 ? 'left' : dx / dl < -.35 ? 'right' : 'center'; g.fillText(txt, lx, ly + 4); } };
      if (c.planck && c.planckLbl) for (const t of [1800, 2000, 2500, 3000, 3500, 4000, 5000, 6500, 10000]) labelAt(t, t + ' K');
    }
    if (c.daylight) {
      const dl = []; for (let t = 4000; t <= 25000; t *= 1.01) dl.push(SY.fromXY(...dayXY(t)));
      line(dl, [], '#c28a00', 1.4);
      g.fillStyle = '#c28a00'; g.textAlign = 'left';
      for (const [n, t] of [['D50', 5003], ['D55', 5503], ['D65', 6504], ['D75', 7504]]) { const p = SY.fromXY(...dayXY(t)); g.fillRect(X(p[0]) - 2, Y(p[1]) - 2, 4, 4); g.fillText(n, X(p[0]) + 5, Y(p[1]) - 5); }
    }
    // spectral locus
    if (c.locus) {
      g.lineWidth = 2.4;
      for (let i = 1; i < locus.length; i++) { g.strokeStyle = `rgb(${specRGB(locus[i].l)})`; g.beginPath(); g.moveTo(X(locus[i - 1].p[0]), Y(locus[i - 1].p[1])); g.lineTo(X(locus[i].p[0]), Y(locus[i].p[1])); g.stroke(); }
      line([locus[locus.length - 1].p, locus[0].p], [2, 3], T.ink3, 1);
      if (c.locusLbl) {
        const cen = SY.fromXY(1 / 3, 1 / 3), want = view.z > 7 ? (l => l % 5 === 0) : view.z > 2.6 ? (l => l % 10 === 0) : (l => [450, 480, 500, 520, 540, 560, 580, 600, 620, 700].includes(l));
        for (const q of locus) if (want(q.l)) {
          const px = X(q.p[0]), py = Y(q.p[1]); if (px < ml - 6 || px > ml + pw + 6 || py < mt - 6 || py > mt + ph + 6) continue;
          const dx = px - X(cen[0]), dy = py - Y(cen[1]), dl = Math.hypot(dx, dy) || 1;
          g.fillStyle = T.ink3; g.fillRect(px - 1.5, py - 1.5, 3, 3); g.fillStyle = T.ink2; g.textAlign = dx / dl > .35 ? 'left' : dx / dl < -.35 ? 'right' : 'center';
          g.fillText(q.l + ' nm', px + dx / dl * 9, py + dy / dl * 9 + 4);
        }
      }
    }
    // display gamuts
    const tri = (P3, dash, col, lw) => line(P3.concat([P3[0]]), dash, col, lw);
    const dispTri = res => { const M = res.info.disp.toXYZ; return [0, 1, 2].map(k => SY.fromXY(...xyOfXYZ(M[k], M[3 + k], M[6 + k]))); };
    for (const k of c.gamutRefs) tri(S.SPACES[k].xy.map(p => SY.fromXY(p[0], p[1])), [6, 3], GAMUT_REFS[k][1], 1.3);
    tri(dispTri(rA), [], T.ink3, 1.4); if (JSON.stringify(rA.info.disp.toXYZ) !== JSON.stringify(rB.info.disp.toXYZ)) tri(dispTri(rB), [3, 3], T.ink3, 1.2);
    // colours: a line from the Test position to the Reference position
    scr = [];
    if (c.samples) for (const { q: qq, a, b } of sample) {
      const ax = X(a[0]), ay = Y(a[1]), bx = X(b[0]), by = Y(b[1]);
      if (c.lines) { g.strokeStyle = T.ink2; g.globalAlpha = many ? 0.35 : 0.8; g.lineWidth = 1; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); g.globalAlpha = 1; }
      const r = many ? 2.6 : 5;
      g.fillStyle = `rgb(${rA.rgba[qq.p * 4]},${rA.rgba[qq.p * 4 + 1]},${rA.rgba[qq.p * 4 + 2]})`; g.strokeStyle = T.a; g.lineWidth = many ? 1 : 2; g.beginPath(); g.arc(ax, ay, r, 0, 7); g.fill(); g.stroke();
      g.fillStyle = `rgb(${rB.rgba[qq.p * 4]},${rB.rgba[qq.p * 4 + 1]},${rB.rgba[qq.p * 4 + 2]})`; g.strokeStyle = T.b; g.beginPath(); g.arc(bx, by, r, 0, 7); g.fill(); g.stroke();
      if (c.names && !many) { g.fillStyle = T.ink; g.textAlign = 'left'; g.fillText(qq.name.split(' ')[0], bx + 8, by - 6); }
      scr.push({ ax, ay, bx, by, a, b, name: qq.name, d: Math.hypot(a[0] - b[0], a[1] - b[1]) });
    }
    const mark = (uv, col, shape) => { const x = X(uv[0]), y = Y(uv[1]); g.strokeStyle = col; g.lineWidth = 2; if (shape === 'x') { g.beginPath(); g.moveTo(x - 6, y - 6); g.lineTo(x + 6, y + 6); g.moveTo(x + 6, y - 6); g.lineTo(x - 6, y + 6); g.stroke(); } else { g.strokeRect(x - 5, y - 5, 10, 10); } };
    const wh = [];
    if (c.whites) { mark(lightW[0], T.a, 'x'); mark(lightW[1], T.b, 'x'); mark(dispW, T.ink, 'sq'); wh.push({ x: X(lightW[0][0]), y: Y(lightW[0][1]), t: 'Test light white', p: lightW[0], res: rA }, { x: X(lightW[1][0]), y: Y(lightW[1][1]), t: 'Reference light white', p: lightW[1], res: rB }, { x: X(dispW[0]), y: Y(dispW[1]), t: 'Display white', p: dispW, res: rA }); }
    scr.whites = wh;
    g.restore();
    // axes
    g.fillStyle = T.ink3; g.textAlign = 'right';
    const fv = tickFmt(vt.length > 1 ? vt[1] - vt[0] : 0.1), fu = tickFmt(ut.length > 1 ? ut[1] - ut[0] : 0.1);
    for (const v of vt) g.fillText(fv(v), ml - 5, Y(v) + 4);
    g.textAlign = 'center';
    for (const u of ut) g.fillText(fu(u), X(u), mt + ph + 14);
    g.textAlign = 'right'; g.fillText(SY.ax[0], ml + pw - 4, mt + ph - 6); g.textAlign = 'left'; g.fillText(SY.ax[1], 4, mt + 10);
    g.fillStyle = T.ink2; g.fillText(`${SY.name}   zoom ×${view.z < 10 ? view.z.toFixed(1) : Math.round(view.z)}`, ml + 6, mt + ph - 6);
    P.clearOv();
  };
  const hover = (px, py) => {
    P.clearOv();
    const sc = geom().sc, inside = px >= ml && px <= ml + pw && py >= mt && py <= mt + ph;
    let best = null, bd = 14;
    for (const s of scr) for (const [x, y] of [[s.ax, s.ay], [s.bx, s.by]]) { const d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = { s }; } }
    let bw = null; for (const q of scr.whites || []) { const d = Math.hypot(px - q.x, py - q.y); if (d < Math.min(bd, 14)) { bw = q; bd = d; best = null; } }
    if (inside) {
      og.strokeStyle = T.ink3; og.lineWidth = 1; og.setLineDash([3, 3]); og.beginPath(); og.moveTo(px + .5, mt); og.lineTo(px + .5, mt + ph); og.moveTo(ml, py + .5); og.lineTo(ml + pw, py + .5); og.stroke(); og.setLineDash([]);
      const a = view.cx + (px - ml - pw / 2) / sc, b = view.cy - (py - mt - ph / 2) / sc, [x, y] = SY.toXY(a, b), up = CSYS.upvp.fromXY(x, y), u6 = CSYS.uv.fromXY(x, y), cd = CS.cctDuv(x, y);
      readout.textContent = `x ${fx(x, 4)}  y ${fx(y, 4)}   u′ ${fx(up[0], 4)}  v′ ${fx(up[1], 4)}   u ${fx(u6[0], 4)}  v ${fx(u6[1], 4)}` + (Math.abs(cd.duv) < 0.06 && cd.cct > 1000 && cd.cct < 40000 ? `   CCT ${Math.round(cd.cct)} K  Duv ${cd.duv >= 0 ? '+' : ''}${fx(cd.duv, 4)}` : '');
    }
    if (best) {
      const s = best.s; og.lineWidth = 2; og.strokeStyle = T.ink; for (const [x, y] of [[s.ax, s.ay], [s.bx, s.by]]) { og.beginPath(); og.arc(x, y, 9, 0, 7); og.stroke(); }
      const f = p => `${SY.ax[0]} ${fx(p[0], SY.d)}  ${SY.ax[1]} ${fx(p[1], SY.d)}`;
      tip(P.wrap, px, py, `${s.name}\nTest       ${f(s.a)}\nReference  ${f(s.b)}\n${SY.unit} ${fx(s.d, 4)}`);
    } else if (bw) {
      og.lineWidth = 2; og.strokeStyle = T.ink; og.beginPath(); og.arc(bw.x, bw.y, 10, 0, 7); og.stroke();
      const xy = bw.t === 'Display white' ? xyOfXYZ(...bw.res.info.disp.whiteXYZ) : bw.t.startsWith('Test') ? rA.info.illum.xy : rB.info.illum.xy, cd = CS.cctDuv(xy[0], xy[1]);
      tip(P.wrap, px, py, `${bw.t}\n${SY.ax[0]} ${fx(bw.p[0], SY.d)}  ${SY.ax[1]} ${fx(bw.p[1], SY.d)}\nCCT ${Math.round(cd.cct)} K  Duv ${cd.duv >= 0 ? '+' : ''}${fx(cd.duv, 4)}`);
    } else tip(P.wrap, 0, 0, '');
  };
  const leave = () => { P.clearOv(); tip(P.wrap, 0, 0, ''); readout.textContent = 'Move over the diagram to read coordinates.'; };
  pz = attachPanZoom(P.cv, view, geom, draw, hover, leave);
  if (view.auto) fit();
  draw();
}

/* ---------- colour shifts in the a*b* plane ---------- */
const shiftViews = {};
function plotShifts(box, o = {}) {
  const big = !!o.big, sh = big ? state.ex.shift : { labels: false, circles: true, dots: true };
  const T = theme(), view = (shiftViews[big ? 'b' : 'i'] ||= { cx: 0, cy: 0, z: 1, cx0: 0, cy0: 0 }), k = state.shift.k;
  const kIn = h('input', { type: 'range', min: 1, max: 12, step: 1, value: k, 'aria-label': 'Amplification of the shift arrows', style: 'width:120px' });
  const kOut = h('span', { class: 'mono', style: 'min-width:2.5em' }, '×' + k);
  kIn.addEventListener('input', () => { state.shift.k = +kIn.value; kOut.textContent = '×' + kIn.value; saveState(); syncToolbar(); if (stageEls.D) paintStage(); o.rerender ? o.rerender() : drawPlots(); });
  const tools = h('div', { class: 'ptools' }, h('span', { class: 'hint', style: 'color:var(--ink-3)' }, 'Amplify arrows'), kIn, kOut,
    h('button', { class: 'btn sm', onclick: () => { view.cx = 0; view.cy = 0; view.z = 1; draw(); } }, 'Reset zoom'), h('span', { class: 'hint small' }, 'Scroll or pinch to zoom, drag to pan.'));
  box.append(legendEl([['Dot: colour under the Reference', T.ink3, 'dot'], ['Arrow: where it moves under the Test light', T.a]]), tools);
  const rA = lastRes.A, rB = lastRes.B, pts = samplePoints(), many = pts.length > 60;
  const items = pts.map(q => { const A = labOf(rA, q.p).lab, B = labOf(rB, q.p).lab; return { q, A, B, s: CS.shift(B, A), de: CS.deltaE2000(B, A) }; });
  const sg = v => (v >= 0 ? '+' : '') + v;
  const top = [...items].sort((a, b) => b.de - a.de).slice(0, big ? 10 : 6);
  const HN = [[30, 'red'], [75, 'orange'], [105, 'yellow'], [140, 'yellow-green'], [185, 'green'], [225, 'cyan'], [275, 'blue'], [310, 'violet'], [345, 'magenta'], [361, 'red']];
  const hueName = ang => { const a2 = ((ang % 360) + 360) % 360; return HN.find(x => a2 < x[0])[1]; };
  const dir = it => {
    const out = [], C = Math.hypot(it.B[1], it.B[2]), hr = Math.atan2(it.B[2], it.B[1]) * 180 / Math.PI;
    if (Math.abs(it.s.dL) >= 0.7) out.push(it.s.dL > 0 ? 'lighter' : 'darker');
    if (Math.abs(it.s.dC) >= 0.7) out.push(it.s.dC > 0 ? 'more saturated' : 'less saturated');
    if (C > 8 && Math.abs(it.s.dh) >= 1) out.push('hue toward ' + hueName(hr + Math.sign(it.s.dh) * 35));
    return out.join(', ') || 'barely changes';
  };
  const tbl = h('table', { class: 't', style: 'margin-top:10px' }, h('thead', {}, h('tr', {}, ['Largest shifts', 'ΔE00', 'ΔL*', 'ΔC*', 'Δh', 'moves'].map(x => h('th', {}, x)))),
    h('tbody', {}, top.map(it => h('tr', {}, h('th', {}, it.q.name), h('td', { class: 'm' }, fx(it.de, 2)), h('td', { class: 'm' }, sg(fx(it.s.dL, 1))), h('td', { class: 'm' }, sg(fx(it.s.dC, 1))), h('td', { class: 'm' }, sg(fx(it.s.dh, 0)) + '°'), h('td', {}, dir(it))))));
  const tailEl = h('div', { class: 'tailbox' }, h('div', { class: 'scroll-x' + (big ? ' tall' : '') }, tbl), h('div', { class: 'hint small' }, 'ΔL* lighter (+) or darker (−), ΔC* more (+) or less (−) saturated, Δh hue angle turned counter-clockwise (+: red → yellow → green → blue). Positions are CIELAB of the displayed colours.')); box.append(tailEl);
  const w0 = Math.max(240, box.clientWidth - 24), P = plotCanvas(box, 'Colour shifts in the CIELAB a star b star plane, zoomable', big ? 0 : Math.min(520, Math.round(w0 * 0.86)), tailEl), { g, og, w, H } = P;
  let mx = 20; for (const it of items) mx = Math.max(mx, Math.abs(it.B[1]), Math.abs(it.B[2]), Math.abs(it.B[1] + k * (it.A[1] - it.B[1])) * 0.9, Math.abs(it.B[2] + k * (it.A[2] - it.B[2])) * 0.9);
  const m = 8, ml = m + 22, mt = m, pw = w - 2 * m - 22, ph = H - 2 * m - 18, sc0 = Math.min(pw, ph) / (2 * mx * 1.1);
  const geom = () => ({ ml, mt, pw, ph, sc: sc0 * view.z });
  let scr = [];
  const draw = () => {
    const sc = geom().sc, X = a => ml + pw / 2 + (a - view.cx) * sc, Y = b => mt + ph / 2 - (b - view.cy) * sc;
    g.clearRect(0, 0, w, H);
    g.save(); g.beginPath(); g.rect(ml, mt, pw, ph); g.clip();
    g.strokeStyle = T.line2; g.lineWidth = 1; g.fillStyle = T.ink3; g.textAlign = 'left';
    const step = mx > 90 ? 40 : mx > 50 ? 20 : 10;
    if (sh.circles) for (let cc = step; cc < 400; cc += step) { g.beginPath(); g.arc(X(0), Y(0), cc * sc, 0, 6.3); g.stroke(); if (cc * sc > 8 && X(0) + cc * sc < ml + pw) g.fillText('C* ' + cc, X(0) + cc * sc + 3, Y(0) - 3); }
    g.strokeStyle = T.line; g.beginPath(); g.moveTo(ml, Y(0) + .5); g.lineTo(ml + pw, Y(0) + .5); g.moveTo(X(0) + .5, mt); g.lineTo(X(0) + .5, mt + ph); g.stroke();
    g.fillStyle = T.ink2; g.textAlign = 'center';
    g.fillText('redder →', ml + pw - 34, Y(0) + 14); g.fillText('← greener', ml + 36, Y(0) + 14); g.fillText('more yellow ↑', X(0) + 44, mt + 12); g.fillText('more blue ↓', X(0) + 38, mt + ph - 5);
    scr = [];
    for (const it of items) {
      const x = X(it.B[1]), y = Y(it.B[2]), dx = (it.A[1] - it.B[1]) * k * sc, dy = -(it.A[2] - it.B[2]) * k * sc;
      const rgb = `rgb(${rB.rgba[it.q.p * 4]},${rB.rgba[it.q.p * 4 + 1]},${rB.rgba[it.q.p * 4 + 2]})`, len = Math.hypot(dx, dy);
      if (len > 1.5) {
        const ang = Math.atan2(dy, dx), hl = Math.min(8, len * 0.4);
        g.strokeStyle = T.a; g.lineWidth = many ? 1.2 : 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx, y + dy);
        g.moveTo(x + dx, y + dy); g.lineTo(x + dx - hl * Math.cos(ang - 0.45), y + dy - hl * Math.sin(ang - 0.45)); g.moveTo(x + dx, y + dy); g.lineTo(x + dx - hl * Math.cos(ang + 0.45), y + dy - hl * Math.sin(ang + 0.45)); g.stroke();
      }
      g.fillStyle = rgb; g.strokeStyle = T.ink; g.lineWidth = 1; g.beginPath(); g.arc(x, y, many ? 2.6 : 5, 0, 6.3); g.fill(); g.stroke();
      if (sh.labels && !many) { g.fillStyle = T.ink; g.textAlign = 'left'; g.fillText(it.q.name.split(' ')[0], x + 8, y - 6); }
      scr.push({ x, y, ex: x + dx, ey: y + dy, it });
    }
    g.restore();
    g.strokeStyle = T.line; g.strokeRect(ml + .5, mt + .5, pw, ph);
    g.fillStyle = T.ink3; g.textAlign = 'left'; g.fillText(`a* and b*, arrows ×${state.shift.k}, zoom ×${view.z < 10 ? view.z.toFixed(1) : Math.round(view.z)}`, ml + 4, mt + ph + 14);
    P.clearOv();
  };
  const lab = it => `${it.q.name}\nΔE00 ${fx(it.de, 2)}   ΔL* ${sg(fx(it.s.dL, 1))}   ΔC* ${sg(fx(it.s.dC, 1))}   Δh ${sg(fx(it.s.dh, 0))}°\nTest L*a*b*       ${it.A.map(v => fx(v, 1)).join('  ')}\nReference L*a*b*  ${it.B.map(v => fx(v, 1)).join('  ')}`;
  const hover = (px, py) => {
    P.clearOv();
    let best = null, bd = 14; for (const s of scr) { const d = Math.hypot(px - s.x, py - s.y); if (d < bd) { bd = d; best = s; } }
    if (best) { og.strokeStyle = T.ink; og.lineWidth = 2; og.beginPath(); og.arc(best.x, best.y, 9, 0, 7); og.stroke(); og.beginPath(); og.arc(best.ex, best.ey, 5, 0, 7); og.stroke(); }
    tip(P.wrap, px, py, best ? lab(best.it) : '');
  };
  attachPanZoom(P.cv, view, geom, draw, hover, () => { P.clearOv(); tip(P.wrap, 0, 0, ''); });
  draw();
}

/* ---------- Test vs Reference: colour swatches and the spread of differences ---------- */
function plotCompare(box, o = {}) {
  const big = !!o.big, col = big ? state.ex.col : { sort: 'chart', label: 'de' };
  const mA = illumMetrics('A'), mB = illumMetrics('B');
  const row = (k, a, b) => h('tr', {}, h('th', {}, k), h('td', { class: 'm' }, a), h('td', { class: 'm' }, b));
  const tbl = h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Illuminant'), h('th', { style: 'color:var(--a)' }, 'Test'), h('th', { style: 'color:var(--b)' }, 'Reference'))),
    h('tbody', {}, row('Name', illumName(resolved('A')), illumName(resolved('B'))), row('x, y', `${fx(mA.an.xy[0], 4)}, ${fx(mA.an.xy[1], 4)}`, `${fx(mB.an.xy[0], 4)}, ${fx(mB.an.xy[1], 4)}`),
      row('CCT, Duv', `${Math.round(mA.an.cct)} K, ${fx(mA.an.duv, 4)}`, `${Math.round(mB.an.cct)} K, ${fx(mB.an.duv, 4)}`),
      row('CRI Ra, R9', mA.cri ? `${fx(mA.cri.Ra, 1)}, ${fx(mA.cri.Ri[8], 0)}` : '–', mB.cri ? `${fx(mB.cri.Ra, 1)}, ${fx(mB.cri.Ri[8], 0)}` : '–')));
  box.append(h('div', { class: 'scroll-x' }, tbl));
  const rA = lastRes.A, rB = lastRes.B, hex = (r, i) => '#' + [0, 1, 2].map(c => r.rgba[i * 4 + c].toString(16).padStart(2, '0')).join('');
  if (lastCube.patches) {
    const items = lastCube.patches.map(p => {
      const px = Math.floor((p.x0 + p.x1) / 2), py = Math.floor((p.y0 + p.y1) / 2), i = py * rA.w + px, A = labOf(rA, i).lab, B = labOf(rB, i).lab;
      return { p, i, A, B, dE: CS.deltaE2000(B, A), s: CS.shift(B, A), name: lastCube.names?.[p.idx] || '' };
    });
    let sum = 0, mx = 0, mxn = ''; for (const it of items) { sum += it.dE; if (it.dE > mx) { mx = it.dE; mxn = it.name || ('patch ' + (it.p.idx + 1)); } }
    const shown = col.sort === 'de' ? [...items].sort((a, b) => b.dE - a.dE) : items;
    const cols = Math.max(3, Math.min(lastCube.cols || 6, 12));
    const wrap = h('div', { class: 'gridwrap' });
    const grid = h('div', { class: 'patchgrid' + (big ? ' big' : ''), style: big ? `margin-top:12px;--cols:${cols}` : 'margin-top:12px' });
    for (const it of shown) {
      const cap = col.label === 'name' ? (it.name || it.p.idx + 1) : col.label === 'idx' ? it.p.idx + 1 : fx(it.dE, 1);
      const g2 = h('div', { class: 'pg', 'data-k': it.p.idx, tabindex: big ? 0 : -1 }, h('div', { class: 'sw' }, h('div', { style: `background:${hex(rA, it.i)}` }), h('div', { style: `background:${hex(rB, it.i)}` })),
        h('div', { class: 't' }, h('span', {}, col.label === 'de' ? it.p.idx + 1 : fx(it.dE, 1)), h('b', {}, col.label === 'de' ? fx(it.dE, 1) : cap)));
      if (!big) g2.title = `${it.p.idx + 1} ${it.name}`;
      grid.append(g2);
    }
    wrap.append(grid);
    const byIdx = new Map(items.map(it => [String(it.p.idx), it]));
    const show = (e, el) => {
      const it = byIdx.get(el.dataset.k); if (!it) return; const r = wrap.getBoundingClientRect(), b = el.getBoundingClientRect(), sg = v => (v >= 0 ? '+' : '') + v;
      tip(wrap, b.left - r.left + b.width / 2 - 14, b.top - r.top + b.height / 2, `${it.p.idx + 1} ${it.name}\nΔE00 ${fx(it.dE, 2)}   ΔL* ${sg(fx(it.s.dL, 1))}  ΔC* ${sg(fx(it.s.dC, 1))}  Δh ${sg(fx(it.s.dh, 0))}°\nTest       ${hex(rA, it.i)}  L*a*b* ${it.A.map(v => fx(v, 1)).join(' ')}\nReference  ${hex(rB, it.i)}  L*a*b* ${it.B.map(v => fx(v, 1)).join(' ')}`);
    };
    if (big) {
      grid.addEventListener('pointerover', e => { const el = e.target.closest('.pg'); if (el) show(e, el); });
      grid.addEventListener('focusin', e => { const el = e.target.closest('.pg'); if (el) show(e, el); });
      grid.addEventListener('pointerleave', () => tip(wrap, 0, 0, '')); grid.addEventListener('focusout', () => tip(wrap, 0, 0, ''));
    }
    box.append(h('div', { class: 'hint', style: 'color:var(--ink-3);margin-top:12px' }, 'Chart patches, Test on the left and Reference on the right of each swatch, with ΔE00 below.' + (big ? ' Hover or focus a swatch for the numbers.' : '')), wrap,
      h('div', { class: 'row', style: 'margin-top:8px;font-family:var(--font-mono);font-size:12px;color:var(--ink-2);gap:18px;flex-wrap:wrap' }, h('span', {}, `mean ΔE00 ${fx(sum / items.length, 2)}`), h('span', {}, `max ${fx(mx, 2)} (${mxn})`)));
  } else {
    const d = getDiff(); box.append(h('div', { class: 'hint', style: 'color:var(--ink-3);margin-top:12px' }, 'Distribution of ΔE00 between Test and Reference over all pixels.' + (big ? ' Hover a bar for its share of pixels.' : '')));
    const stats = h('div', { class: 'row', style: 'font-family:var(--font-mono);font-size:12px;color:var(--ink-2);gap:18px;flex-wrap:wrap;margin-top:6px' }, h('span', {}, `mean ${fx(d.mean, 2)}`), h('span', {}, `median ${fx(d.median, 2)}`), h('span', {}, `95 % below ${fx(d.p95, 2)}`), h('span', {}, `max ${fx(d.max, 1)}`));
    box.append(stats);
    const P = plotCanvas(box, 'Histogram of the colour difference between Test and Reference', big ? 0 : 150, stats), { g, w, H } = P, T = theme(), nb = 20, bins = new Array(nb).fill(0);
    for (const v of d.de) bins[Math.min(nb - 1, Math.floor(v / 10 * nb))]++;
    const mxb = Math.max(...bins), L = 8, pw = w - 16, bw = pw / nb, top = 8, base = H - 30, tot = d.de.length;
    bins.forEach((c, i) => { const hh = c / mxb * (base - top); g.fillStyle = `rgb(${infernoAt((i + .5) / nb)})`; g.fillRect(L + i * bw + 1, base - hh, bw - 2, hh); });
    g.fillStyle = T.ink3; g.textAlign = 'center'; for (const v of [0, 2, 4, 6, 8, 10]) g.fillText(v + (v === 10 ? '+' : ''), L + v / 10 * pw, base + 16);
    P.cv.addEventListener('pointermove', e => {
      const r = P.cv.getBoundingClientRect(), px = e.clientX - r.left, i = Math.floor((px - L) / bw); P.clearOv();
      if (i < 0 || i >= nb) { tip(P.wrap, 0, 0, ''); return; }
      P.og.strokeStyle = T.ink; P.og.lineWidth = 2; P.og.strokeRect(L + i * bw + 1, base - bins[i] / mxb * (base - top), bw - 2, bins[i] / mxb * (base - top));
      tip(P.wrap, px, e.clientY - r.top, `ΔE00 ${i / nb * 10} to ${(i + 1) / nb * 10}${i === nb - 1 ? ' and above' : ''}\n${fx(bins[i] / tot * 100, 1)} % of pixels`);
    });
    P.cv.addEventListener('pointerleave', () => { P.clearOv(); tip(P.wrap, 0, 0, ''); });
  }
}

/* ---------- pipeline ---------- */
function plotPipeline(box) {
  const mk = slot => {
    const r = lastRes[slot], i = r.info, c = resolved(slot), dl = h('dl', { class: 'pipe' }); const add = (k, v) => { dl.append(h('dt', {}, k), h('dd', {}, v)); };
    const mat = m => m ? m.map((v, k) => fx(v, 4) + ((k % 3 === 2 && k < 8) ? '\n' : '  ')).join('').trim() : '–';
    if (c.illum.kind === 'reference') { try { const rf = referenceInfo(c.illum); add('reference light', `${FAMILY_NAME[rf.family]}${rf.family === 'blend' ? ' (' + Math.round((1 - rf.w) * 100) + ' % blackbody)' : ''} at ${Math.round(rf.cct)} K` + (rf.testDuv != null ? ` · Test light ${Math.round(rf.testCct)} K, Duv ${fx(rf.testDuv, 4)}` : '') + (rf.tilt ? ` · tilted to the Test chromaticity (a ${fx(rf.tilt.a, 3)}, b ${fx(rf.tilt.b, 3)})` : '')); } catch (e) { /* ignore */ } }
    add('illuminant', `${illumName(c)} · xy ${fx(i.illum.xy[0], 4)}, ${fx(i.illum.xy[1], 4)} · ${Math.round(i.illum.cct)} K`);
    if (c.observer.mode === 'human') {
      add('integration', 'XYZ = Σ R·E·CMF·Δλ, normalised so the diffuser has Y = 1');
      add('illuminant XYZ', i.white.map(v => fx(v, 4)).join('  '));
      add('adapted to', `${i.adaptWhite.map(v => fx(v, 4)).join('  ')} → display white ${i.disp.whiteXYZ.map(v => fx(v, 4)).join('  ')}`);
      add('degree D', fx(i.D, 3));
      if (i.cam16) add('CIECAM16', `F_L scene ${fx(i.cam16.FLs, 3)}, display ${fx(i.cam16.FLd, 3)} · L_A ${fx(i.cam16.LAs, 1)} → ${fx(i.cam16.LAd, 1)} cd/m² · D ${fx(i.cam16.Ds, 3)} → ${fx(i.cam16.Dd, 3)}`);
      else if (i.catMatrix) add('XYZ → XYZ matrix', mat(i.catMatrix));
    } else {
      add('camera response', `diffuser raw ${i.white.map(v => fx(v, 3)).join('  ')} (relative units)`);
      add('exposure', `diffuser at ${fx(i.exposureLevel, 3)} of full scale`);
      add('white balance gains', i.gains.map(v => fx(v, 3)).join('  '));
      add('camera RGB → XYZ', i.ccm ? mat(i.ccm) : 'none, camera RGB used as display RGB');
    }
    add('display', `${i.disp.space.name} · white xy ${fx(i.disp.whiteXY[0], 4)}, ${fx(i.disp.whiteXY[1], 4)}`);
    add('outside gamut', `${fx(i.stats.before.out * 100, 1)} % after adaptation · ${fx(i.stats.afterTone.out * 100, 1)} % after tone mapping`);
    add('render time', fx(i.ms, 0) + ' ms' + (lastDraft ? ' (draft)' : ''));
    return dl;
  };
  box.append(h('div', { class: 'cards', style: 'gap:16px' }, h('div', {}, h('div', { class: 'sub', style: 'border:0;margin:0 0 6px;padding:0;color:var(--a)' }, 'Test'), mk('A')), h('div', {}, h('div', { class: 'sub', style: 'border:0;margin:0 0 6px;padding:0;color:var(--b)' }, 'Reference'), mk('B'))));
  $$('.pipe dd', box).forEach(d => { d.style.whiteSpace = 'pre-line'; });
}
