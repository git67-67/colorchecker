/* ===== Part 3: render orchestration, stage, inspector ===== */
let lastCube = null, lastRes = { A: null, B: null }, lastDraft = false, sceneDirty = false;
const caches = { A: new Map(), B: new Map(), Ad: new Map(), Bd: new Map() };
const inspect = { u: 0.5, v: 0.5, pinned: false, active: false };
let renderToken = 0, rafPending = false, wantDraft = true, fullTimer = null;
let dlCap = null;

function afterChange(draft) { saveState(); refreshControls(); scheduleRender(draft); }
function scheduleRender(draft = true) {
  clearTimeout(fullTimer);
  wantDraft = draft;
  if (!rafPending) { rafPending = true; requestAnimationFrame(() => { rafPending = false; renderNow(wantDraft); }); }
  if (draft) fullTimer = setTimeout(() => scheduleRender(false), 240);
}
function trimCache(m) { while (m.size > 10) m.delete(m.keys().next().value); }
async function renderNow(draft) {
  const tok = ++renderToken;
  let cube;
  try { cube = await getCube(state.scene.key, draft); } catch (e) { toast(e.message); return; }
  if (tok !== renderToken) return;
  const sizeChanged = sceneDirty || !lastCube || lastCube.w !== cube.w || lastCube.h !== cube.h || lastCube.id.split('|d')[0] !== cube.id.split('|d')[0];
  lastCube = cube; lastDraft = draft; sceneDirty = false;
  for (const slot of ['A', 'B']) {
    const cache = caches[slot + (draft ? 'd' : '')];
    try { lastRes[slot] = RD.render(pixelCfg(resolved(slot), cube), { data: slotData(slot), cube, sceneKey: cube.id, cache }); }
    catch (e) { console.error(e); toast('Render error: ' + e.message); return; }
    trimCache(cache);
  }
  $('#loading').hidden = true;
  if (state.tab === 'render') $('#tab-render').hidden = false;      // visible before drawing, canvases measure their parent
  if (sizeChanged && cube.patches && !inspect.pinned) { const pt = cube.patches[Math.min(14, cube.patches.length - 1)]; inspect.u = (pt.x0 + pt.x1) / 2 / cube.w; inspect.v = (pt.y0 + pt.y1) / 2 / cube.h; }
  if (sizeChanged || !$('#views').children.length) buildStage();
  paintStage(); updateInspector(); drawPlots(); refreshLive();
  if (!draft) tabRefresh();
}
function refreshLive() { for (const r of ctlRefs) if (['readout', 'illumInfo', 'html'].includes(r.d.type) && !r.node.hidden) r.refresh(resolved(state.active)); $$('.sec').forEach(() => {}); for (const sec of SECTIONS) sec.metaEl.textContent = sec.meta(resolved(state.active)); }
function sceneChanged(applyDefaults) {
  if (applyDefaults) { const d = SCENE_DEFAULTS[state.scene.key] || SCENE_DEFAULTS.chart; for (const sl of ['A', 'B']) { state[sl].tone.op = d.op; state[sl].tone.ev = d.ev; } }
  inspect.u = 0.5; inspect.v = 0.5; inspect.pinned = false;
  sceneDirty = true;     // the old render stays consistent with the old cube until the new one is ready
  afterChange(false);
}

/* ---------- stage ---------- */
const stageEls = {};
const SURROUNDS = { grey: '#777777', black: '#000000', white: '#ffffff' };
function applySurround() { const st = $('#stage'); st.style.setProperty('--stage', SURROUNDS[state.surround]); st.dataset.s = state.surround; $$('#surSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === state.surround))); }
function makeView(id, tagText, withTag = true) {
  const canvas = h('canvas', { class: 'img', role: 'img', 'aria-label': 'Rendered image ' + id });
  const reticle = h('div', { class: 'reticle', hidden: true });
  const frame = h('div', { class: 'frame' }, canvas, reticle);
  const cap = h('div', { class: 'cap' }, withTag ? h('span', { class: 'tag ' + id }, tagText || id) : null, h('span', { class: 'ct' }));
  const view = h('div', { class: 'view' }, frame, cap);
  stageEls[id] = { view, canvas, reticle, frame, cap: $('.ct', cap) };
  canvas.addEventListener('pointermove', e => pointerOn(canvas, e, false));
  canvas.addEventListener('pointerdown', e => pointerOn(canvas, e, true));
  canvas.addEventListener('pointerleave', () => { if (!inspect.pinned) { inspect.active = false; syncReticles(); } });
  return view;
}
/* the view actually shown: the per-patch split needs a chart */
function effView() { return state.view === 'psplit' && !(lastCube && lastCube.kind === 'chart') ? 'split' : state.view; }
function buildStage() {
  const views = $('#views'); views.innerHTML = '';
  for (const k in stageEls) delete stageEls[k];
  const m = effView();
  views.className = 'stage-views' + (m === 'split' ? '' : m === 'swipe' ? ' swipe' : ' one');
  if (m === 'split') { views.append(makeView('A', 'Test'), makeView('B', 'Reference')); }
  else if (m === 'psplit') views.append(makeView('P', '', false));
  else if (m === 'A' || m === 'B') views.append(makeView(m, m === 'A' ? 'Test' : 'Reference'));
  else if (m === 'diff') views.append(makeView('D', 'Shift'));
  else if (m === 'swipe') {
    const a = makeView('A', 'Test'), b = makeView('B', 'Reference');
    const wrap = h('div', { class: 'swipe-wrap' });
    const frameA = $('.frame', a), frameB = $('.frame', b);
    const top = h('div', { class: 'top-layer' }, frameB);
    const handle = h('div', { class: 'handle', role: 'slider', 'aria-label': 'Swipe divider', 'aria-valuemin': 0, 'aria-valuemax': 100, tabindex: 0 });
    wrap.append(frameA, top, handle);
    const setSwipe = f => { state.swipe = clamp(f, 0, 1); top.style.clipPath = `inset(0 0 0 ${state.swipe * 100}%)`; handle.style.left = state.swipe * 100 + '%'; handle.setAttribute('aria-valuenow', Math.round(state.swipe * 100)); };
    handle.addEventListener('pointerdown', e => { handle.setPointerCapture(e.pointerId); handle._d = true; });
    handle.addEventListener('pointermove', e => { if (handle._d) { const r = wrap.getBoundingClientRect(); setSwipe((e.clientX - r.left) / r.width); } });
    handle.addEventListener('pointerup', () => { handle._d = false; saveState(); });
    handle.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') setSwipe(state.swipe - 0.03); if (e.key === 'ArrowRight') setSwipe(state.swipe + 0.03); });
    setSwipe(state.swipe);
    // two captions in one row
    const caps = h('div', { class: 'cap', style: 'justify-content:space-between' }, $('.cap', a), $('.cap', b));
    views.append(h('div', { class: 'view' }, wrap, caps));
  }
  $('#diffLegend').hidden = m !== 'diff';
  syncToolbar();
  const pix = lastCube && lastCube.kind === 'chart';
  for (const k in stageEls) stageEls[k].canvas.classList.toggle('pix', !!pix);
}
/* the toolbar groups that only make sense for some views */
function syncToolbar() {
  const m = effView();
  $$('#viewSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === state.view)));
  const psB = $('#viewSeg [data-v="psplit"]'); if (psB) psB.hidden = !(lastCube && lastCube.kind === 'chart');
  $('#splitGrp').hidden = m !== 'psplit';
  $$('#splitSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.d === state.splitDir)));
  $('#shiftGrp').hidden = m !== 'diff';
  $$('#shiftSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === state.shift.mode)));
  const kk = $('#shiftK'); if (kk) { kk.value = state.shift.k; $('#shiftKv').textContent = '×' + state.shift.k; $('#kGrp').hidden = m !== 'diff' || state.shift.mode === 'de'; }
}
function paintCanvas(canvas, rgba, w, hh) {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== hh) canvas.height = hh;
  canvas.getContext('2d').putImageData(new ImageData(rgba, w, hh), 0, 0);
}
function paintStage() {
  applySurround(); syncToolbar();
  const rA = lastRes.A, rB = lastRes.B;
  if (stageEls.A) { paintCanvas(stageEls.A.canvas, rA.rgba, rA.w, rA.h); stageEls.A.cap.textContent = slotLabel('A'); }
  if (stageEls.B) { paintCanvas(stageEls.B.canvas, rB.rgba, rB.w, rB.h); stageEls.B.cap.textContent = slotLabel('B'); }
  if (stageEls.P) {
    paintCanvas(stageEls.P.canvas, patchSplitImage(), rA.w, rA.h);
    const dir = state.splitDir === 'd' ? 'upper left Test, lower right Reference' : 'left half Test, right half Reference';
    stageEls.P.cap.textContent = `Each patch: ${dir}. Test: ${slotLabel('A')}. Reference: ${slotLabel('B')}.`;
  }
  if (stageEls.D) {
    const d = getShift(), img = shiftImage(state.shift.mode, state.shift.k);
    paintCanvas(stageEls.D.canvas, img, rA.w, rA.h);
    if (state.shift.mode === 'vec') drawShiftArrows(stageEls.D.canvas);
    stageEls.D.cap.textContent = `Test against Reference · mean ΔE00 ${fx(d.mean, 2)} · 95 % below ${fx(d.p95, 2)} · max ${fx(d.max, 1)}`;
    renderShiftLegend();
  }
  const pix = lastCube && lastCube.kind === 'chart';
  for (const k in stageEls) stageEls[k].canvas.classList.toggle('pix', !!pix);
  syncReticles();
}
/* every chart patch split in two: Test on one side, Reference on the other */
function patchSplitImage() {
  const rA = lastRes.A, rB = lastRes.B, w = rA.w, out = new Uint8ClampedArray(rA.rgba);
  for (const p of lastCube.patches) {
    const P = p.x1 - p.x0;
    for (let y = p.y0; y < p.y1; y++) for (let x = p.x0; x < p.x1; x++) {
      const useRef = state.splitDir === 'd' ? ((x - p.x0 + 0.5) + (y - p.y0 + 0.5) >= P) : (x - p.x0) >= P / 2;
      if (useRef) { const i = (y * w + x) * 4; out[i] = rB.rgba[i]; out[i + 1] = rB.rgba[i + 1]; out[i + 2] = rB.rgba[i + 2]; }
    }
  }
  return out;
}
function syncReticles() {
  for (const k in stageEls) { const r = stageEls[k].reticle; r.hidden = !(inspect.pinned || inspect.active); r.style.left = inspect.u * 100 + '%'; r.style.top = inspect.v * 100 + '%'; }
}
function pointerOn(canvas, e, down) {
  const r = canvas.getBoundingClientRect();
  const u = clamp((e.clientX - r.left) / r.width, 0, 0.9999), v = clamp((e.clientY - r.top) / r.height, 0, 0.9999);
  if (down) {
    if (state.pickArm) { doPick(u, v); return; }
    if (inspect.pinned && Math.hypot(u - inspect.u, v - inspect.v) < 0.02) inspect.pinned = false; else { inspect.pinned = true; inspect.u = u; inspect.v = v; }
    inspect.active = true;
  } else if (!inspect.pinned) { inspect.u = u; inspect.v = v; inspect.active = true; }
  else return;
  syncReticles(); updateInspector(); if (state.ptab === 'spectra' || state.ptab === 'chroma') drawPlots();
}
function pixelIndex(res) { return { x: Math.floor(inspect.u * res.w), y: Math.floor(inspect.v * res.h) }; }

/* ---------- how the Test rendering differs from the Reference ---------- */
let diffMemo = null;
function labOf(res, p) {
  const disp = res.info.disp, xyz = RD.displayedXYZ(res, p, disp);
  return { lab: CS.XYZtoLab(xyz, disp.whiteXYZ), xyz };
}
const INFERNO = [[0, 0, 4], [59, 15, 112], [140, 41, 129], [222, 73, 104], [254, 159, 109], [252, 253, 191]];
function infernoAt(t) { const x = clamp(t, 0, 1) * 5, i = Math.min(4, Math.floor(x)), f = x - i; return INFERNO[i].map((c, k) => c + (INFERNO[i + 1][k] - c) * f); }
/* per-pixel CIELAB of both renderings and the shift decomposition (Reference -> Test) */
function getShift() {
  const rA = lastRes.A, rB = lastRes.B;
  if (diffMemo && diffMemo.a === rA.rgbFinal && diffMemo.b === rB.rgbFinal) return diffMemo;
  const n = rA.w * rA.h, dA = rA.info.disp, dB = rB.info.disp;
  const labA = new Float32Array(n * 3), labB = new Float32Array(n * 3), de = new Float32Array(n), dL = new Float32Array(n), dC = new Float32Array(n), dh = new Float32Array(n);
  let sum = 0;
  for (let p = 0; p < n; p++) {
    const a = CS.XYZtoLab(RD.displayedXYZ(rA, p, dA), dA.whiteXYZ), b = CS.XYZtoLab(RD.displayedXYZ(rB, p, dB), dB.whiteXYZ);
    labA.set(a, p * 3); labB.set(b, p * 3);
    de[p] = CS.deltaE2000(b, a); sum += de[p];
    const s = CS.shift(b, a); dL[p] = s.dL; dC[p] = s.dC; dh[p] = s.dh;
  }
  const sorted = Float32Array.from(de).sort();
  diffMemo = { a: rA.rgbFinal, b: rB.rgbFinal, n, labA, labB, de, dL, dC, dh, mean: sum / n, p95: sorted[Math.floor(n * 0.95)], max: sorted[n - 1], median: sorted[n >> 1], img: new Map() };
  return diffMemo;
}
const getDiff = getShift;
const GREY = [205, 205, 205];
function diverge(t) {                       // -1 .. 1: blue, grey, orange-red
  t = clamp(t, -1, 1); const e = t < 0 ? [45, 105, 225] : [235, 85, 40], f = Math.abs(t);
  return [GREY[0] + (e[0] - GREY[0]) * f, GREY[1] + (e[1] - GREY[1]) * f, GREY[2] + (e[2] - GREY[2]) * f];
}
const D65W = [0.95047, 1, 1.08883];
function labToSRGB8(L, a, b) {
  const xyz = CS.LabtoXYZ([L, a, b], D65W), m = [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.2040, 1.0570];
  const enc = v => { v = clamp(v, 0, 1); return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); };
  return [enc(m[0] * xyz[0] + m[1] * xyz[1] + m[2] * xyz[2]), enc(m[3] * xyz[0] + m[4] * xyz[1] + m[5] * xyz[2]), enc(m[6] * xyz[0] + m[7] * xyz[1] + m[8] * xyz[2])];
}
/* RGBA for the Shift view. mode: de | amp | dL | dC | dh | dir | vec */
function shiftImage(mode, k) {
  const d = getShift(), key = mode + '|' + k; if (d.img.has(key)) return d.img.get(key);
  const rA = lastRes.A, rB = lastRes.B, n = d.n, out = new Uint8ClampedArray(n * 4);
  const put = (p, c) => { out[p * 4] = c[0]; out[p * 4 + 1] = c[1]; out[p * 4 + 2] = c[2]; out[p * 4 + 3] = 255; };
  if (mode === 'de') for (let p = 0; p < n; p++) put(p, infernoAt(d.de[p] / 10));
  else if (mode === 'dL') for (let p = 0; p < n; p++) put(p, diverge(d.dL[p] * k / 25));
  else if (mode === 'dC') for (let p = 0; p < n; p++) put(p, diverge(d.dC[p] * k / 25));
  else if (mode === 'dh') for (let p = 0; p < n; p++) put(p, Math.min(d.labA[p * 3 + 1] ** 2 + d.labA[p * 3 + 2] ** 2, d.labB[p * 3 + 1] ** 2 + d.labB[p * 3 + 2] ** 2) < 9 ? GREY : diverge(d.dh[p] * k / 40));
  else if (mode === 'dir') {
    for (let p = 0; p < n; p++) {
      const da = d.labA[p * 3 + 1] - d.labB[p * 3 + 1], db = d.labA[p * 3 + 2] - d.labB[p * 3 + 2], mag = Math.hypot(da, db), t = clamp(mag * k / 24, 0, 1);
      const c = mag > 1e-6 ? labToSRGB8(68, 52 * da / mag, 52 * db / mag) : GREY;
      put(p, [GREY[0] + (c[0] - GREY[0]) * t, GREY[1] + (c[1] - GREY[1]) * t, GREY[2] + (c[2] - GREY[2]) * t]);
    }
  } else if (mode === 'vec') {               // the Reference, dimmed, under the arrows
    for (let p = 0; p < n; p++) put(p, [rB.rgba[p * 4] * 0.6 + 50, rB.rgba[p * 4 + 1] * 0.6 + 50, rB.rgba[p * 4 + 2] * 0.6 + 50]);
  } else {                                   // amp: Reference + k x (Test - Reference) in CIELAB
    const cfg = resolved('A'), disp = rA.info.disp, lin = new Float32Array(n * 3), M = disp.fromXYZ, W = disp.whiteXYZ;
    for (let p = 0; p < n; p++) {
      const L = d.labB[p * 3] + k * (d.labA[p * 3] - d.labB[p * 3]), a = d.labB[p * 3 + 1] + k * (d.labA[p * 3 + 1] - d.labB[p * 3 + 1]), b = d.labB[p * 3 + 2] + k * (d.labA[p * 3 + 2] - d.labB[p * 3 + 2]);
      const xyz = CS.LabtoXYZ([clamp(L, 0, 100), a, b], W);
      lin[p * 3] = M[0] * xyz[0] + M[1] * xyz[1] + M[2] * xyz[2]; lin[p * 3 + 1] = M[3] * xyz[0] + M[4] * xyz[1] + M[5] * xyz[2]; lin[p * 3 + 2] = M[6] * xyz[0] + M[7] * xyz[1] + M[8] * xyz[2];
    }
    const o2 = S.DE.toRGBA(lin, rA.w, rA.h, disp, { name: cfg.display.enc, gamma: cfg.display.gamma, bits: cfg.display.bits, minLum: cfg.display.min, peakLum: cfg.display.peak ?? 100 }, { mode: cfg.display.preview });
    out.set(o2);
  }
  if (d.img.size > 12) d.img.delete(d.img.keys().next().value);
  d.img.set(key, out);
  return out;
}
/* arrows: where each colour moved, a* to the right (redder), b* up (more yellow), length x k */
function drawShiftArrows(canvas) {
  const d = getShift(), g = canvas.getContext('2d'), w = canvas.width, k = state.shift.k;
  const pts = [];
  if (lastCube.patches) for (const p of lastCube.patches) pts.push([Math.floor((p.x0 + p.x1) / 2), Math.floor((p.y0 + p.y1) / 2), (p.x1 - p.x0)]);
  else { const st = Math.max(14, Math.round(w / 26)); for (let y = st >> 1; y < canvas.height; y += st) for (let x = st >> 1; x < w; x += st) pts.push([x, y, st]); }
  const lw = Math.max(1.4, w / 420);
  for (const [x, y, sz] of pts) {
    const p = y * w + x, da = d.labA[p * 3 + 1] - d.labB[p * 3 + 1], db = d.labA[p * 3 + 2] - d.labB[p * 3 + 2], mag = Math.hypot(da, db);
    const unit = sz * 0.2, len = Math.min(mag * k * unit / 4, sz * 0.95);
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (len < 1.2) { g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = lw * 0.6; g.beginPath(); g.arc(x, y, Math.max(1.4, sz * 0.06), 0, 6.3); g.fill(); g.stroke(); continue; }
    const ux = da / mag, uy = -db / mag, x1 = x + ux * len, y1 = y + uy * len, hl = Math.min(len * 0.45, sz * 0.22), ang = Math.atan2(uy, ux);
    for (const [col, wd] of [['#000', lw * 2.6], ['#fff', lw]]) {
      g.strokeStyle = col; g.lineWidth = wd; g.beginPath(); g.moveTo(x, y); g.lineTo(x1, y1);
      g.moveTo(x1, y1); g.lineTo(x1 - hl * Math.cos(ang - 0.45), y1 - hl * Math.sin(ang - 0.45));
      g.moveTo(x1, y1); g.lineTo(x1 - hl * Math.cos(ang + 0.45), y1 - hl * Math.sin(ang + 0.45)); g.stroke();
    }
  }
}
const SHIFT_HELP = {
  de: 'Colour difference ΔE00 between Test and Reference. 1 is barely visible.',
  amp: 'The Reference with the colour shift multiplied. Compare with the Reference: anything that moves has been pushed further.',
  dL: 'Lightness change of the Test. Orange = lighter, blue = darker.',
  dC: 'Saturation (chroma) change of the Test. Orange = more saturated, blue = less saturated.',
  dh: 'Hue rotation of the Test, grey where the colour is nearly neutral. Orange = hue angle increases (red → yellow → green → blue), blue = decreases.',
  dir: 'Direction in which each colour moved. The colour shown is the direction: reddish = toward red, yellowish = toward yellow, greenish = toward green, bluish = toward blue. Grey = no shift.',
  vec: 'Arrows from the Reference colour to the Test colour in the a*b* plane: right = redder, up = more yellow, left = greener, down = bluer. Length is multiplied.'
};
function renderShiftLegend() {
  const m = state.shift.mode, box = $('#diffLegend'); box.innerHTML = '';
  if (m === 'de') box.append(h('div', { class: 'legend-bar' }), h('div', { class: 'cap dim', style: 'justify-content:space-between' }, h('span', {}, 'ΔE00 = 0'), h('span', {}, '1 (just noticeable)'), h('span', {}, '5'), h('span', {}, '≥ 10')));
  else if (['dL', 'dC', 'dh'].includes(m)) {
    const full = { dL: 25, dC: 25, dh: 40 }[m] / state.shift.k, unit = m === 'dh' ? '°' : '', lab = { dL: ['darker', 'lighter'], dC: ['less saturated', 'more saturated'], dh: ['hue angle decreases', 'hue angle increases'] }[m];
    box.append(h('div', { class: 'legend-bar div' }), h('div', { class: 'cap dim', style: 'justify-content:space-between' }, h('span', {}, `−${fx(full, full < 10 ? 1 : 0)}${unit} ${lab[0]}`), h('span', {}, 'no change'), h('span', {}, `+${fx(full, full < 10 ? 1 : 0)}${unit} ${lab[1]}`)));
  } else if (m === 'dir') box.append(h('div', { class: 'legend-bar dir' }), h('div', { class: 'cap dim', style: 'justify-content:space-between' }, h('span', {}, 'toward green'), h('span', {}, 'toward blue'), h('span', {}, 'toward red'), h('span', {}, 'toward yellow')));
  box.append(h('div', { class: 'hint', style: 'color:var(--ink-3);margin-top:6px;max-width:90ch' }, SHIFT_HELP[m]));
  box.hidden = effView() !== 'diff';
}

/* ---------- inspector ---------- */
function patchAt(cube, x, y) { if (!cube || !cube.patches) return null; for (const p of cube.patches) if (x >= p.x0 && x < p.x1 && y >= p.y0 && y < p.y1) return p; return null; }
function pixelStats(res, p) {
  const disp = res.info.disp, { lab, xyz } = labOf(res, p), xy = CS.XYZtoxy(...xyz);
  const lin = [res.rgbFinal[p * 3], res.rgbFinal[p * 3 + 1], res.rgbFinal[p * 3 + 2]], enc = [res.rgba[p * 4], res.rgba[p * 4 + 1], res.rgba[p * 4 + 2]];
  return { lab, xyz, xy, lin, enc, disp };
}
function updateInspector() {
  const rA = lastRes.A, rB = lastRes.B; if (!rA || !rB) return;
  const { x, y } = pixelIndex(rA), p = y * rA.w + x;
  const a = pixelStats(rA, p), b = pixelStats(rB, p), dE = CS.deltaE2000(a.lab, b.lab);
  const pt = patchAt(lastCube, x, y);
  $('#inspPos').textContent = (pt ? `${pt.idx + 1} ${lastCube.names?.[pt.idx] || ''} · ` : '') + `x ${x}, y ${y}` + (inspect.pinned ? ' · pinned' : '');
  const v3 = (arr, d = 3) => arr.map(v => fx(v, d)).join(' ');
  const rows = [
    ['', h('div', { class: 'h', style: 'color:var(--a);font-weight:600' }, 'Test'), h('div', { class: 'h', style: 'color:var(--b);font-weight:600' }, 'Reference')],
    ['colour', h('div', { class: 'sw', style: `background:rgb(${a.enc})` }), h('div', { class: 'sw', style: `background:rgb(${b.enc})` })],
    ['XYZ', v3(a.xyz), v3(b.xyz)],
    ['xy', v3(a.xy, 4), v3(b.xy, 4)],
    ['L* a* b*', v3(a.lab, 1), v3(b.lab, 1)],
    ['RGB linear', v3(a.lin), v3(b.lin)],
    ['RGB 8 bit', a.enc.join(' '), b.enc.join(' ')]
  ];
  const root = $('#insp'); root.innerHTML = '';
  for (const [k, va, vb] of rows) {
    root.append(h('div', { class: 'h' }, k));
    for (const v of [va, vb]) root.append(v.nodeType ? v : h('div', { class: 'v' }, v));
  }
  const sh = CS.shift(b.lab, a.lab);
  root.append(h('div', { class: 'delta' }, h('span', {}, 'ΔE00, Test against Reference'), h('b', {}, fx(dE, 2))));
  root.append(h('div', { class: 'delta sub' }, h('span', {}, 'Shift ΔL* · ΔC* · Δh'), h('b', {}, `${sh.dL >= 0 ? '+' : ''}${fx(sh.dL, 1)} · ${sh.dC >= 0 ? '+' : ''}${fx(sh.dC, 1)} · ${sh.dh >= 0 ? '+' : ''}${fx(sh.dh, 1)}°`)));
}

/* ---------- export ---------- */
async function saveFile(name, data) {
  if (!dlCap) {   // plain browser download when the page runs outside the viewer
    try { const blob = data instanceof Blob ? data : new Blob([data], { type: 'application/json' }), url = URL.createObjectURL(blob), a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); toast('Saved ' + name); }
    catch (e) { toast('Saving is not available in this view.'); }
    return;
  }
  try { await dlCap.save({ filename: name, data }); toast('Saved ' + name); }
  catch (e) { if (e && e.code !== 'declined') toast('Could not save: ' + (e.message || e.code)); }
}
async function savePng() {
  const rA = lastRes.A, rB = lastRes.B, m = effView(), w = rA.w, hh = rA.h, bar = 26;
  const one = stageEls.P || stageEls.D;
  const list = one ? [[m === 'psplit' ? 'Split' : 'Shift', null, one.canvas]] : m === 'A' ? [['Test', rA]] : m === 'B' ? [['Reference', rB]] : [['Test', rA], ['Reference', rB]];
  const cv = document.createElement('canvas'); cv.width = w * list.length; cv.height = hh + bar;
  const g = cv.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, cv.width, cv.height);
  list.forEach(([id, r, src], i) => {
    let t = src;
    if (!t) { t = document.createElement('canvas'); t.width = w; t.height = hh; t.getContext('2d').putImageData(new ImageData(r.rgba, w, hh), 0, 0); }
    g.drawImage(t, i * w, bar);
    g.fillStyle = '#fff'; g.font = '12px sans-serif'; g.textBaseline = 'middle';
    const text = r ? id + '  ' + slotLabel(id === 'Test' ? 'A' : 'B') : id === 'Split' ? 'Test | Reference  ' + slotLabel('A') + '  |  ' + slotLabel('B') : 'Shift ' + state.shift.mode + ' ×' + state.shift.k;
    g.fillText(text, i * w + 8, bar / 2, w - 16);
  });
  const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
  await saveFile('colorchecker.png', blob);
}
async function saveSettings() {
  const out = JSON.stringify({ app: 'colorchecker', version: 3, state: { scene: state.scene, A: state.A, B: state.B, link: state.link, common: state.common, shift: state.shift, view: state.view, splitDir: state.splitDir, surround: state.surround, advanced: state.advanced } }, null, 2);
  await saveFile('colorchecker-settings.json', out);
}
