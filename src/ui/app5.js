/* ===== Part 5: start-up, tabs, sweep, checks, data, experiments ===== */

/* The engine takes white balance picks as pixel positions; the UI stores them as fractions of the image so
   draft and full-size renders agree. */
function pixelCfg(cfg, cube) {
  const wb = cfg.observer.camera.wb;
  if (wb.pick) wb.pick = [Math.min(cube.w - 1, Math.floor(wb.pick[0] * cube.w)), Math.min(cube.h - 1, Math.floor(wb.pick[1] * cube.h))];
  return cfg;
}
function armPick() {
  state.pickArm = !state.pickArm;
  refreshControls();
  if (state.pickArm) toast('Click a neutral area (grey or white) in the image.');
}
function doPick(u, v) {
  state.pickArm = false;
  const tgt = state.active === 'B' && state.link.observer ? 'A' : state.active;
  const wb = state[tgt].observer.camera.wb;
  wb.pick = [u, v]; wb.mode = 'pick';
  state[tgt].observer.mode = 'camera';
  afterChange(false);
}

/* ---------- state hygiene ---------- */
const ILLUM_KINDS = ['custom', 'preset', 'blackbody', 'daylight', 'gauss', 'reference'];
const COMMON_MODES = ['test', 'reference', 'mean', 'preset', 'light', 'blackbody', 'daylight'];
const SHIFT_MODES = ['de', 'amp', 'dL', 'dC', 'dh', 'dir', 'vec'];
/* keep exactly the keys and types of the defaults; arrays must hold strings */
function coerceOpts(def, cur) {
  const out = {};
  for (const k in def) {
    const d = def[k], v = cur && typeof cur === 'object' ? cur[k] : undefined;
    if (Array.isArray(d)) out[k] = Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 12) : d.slice();
    else if (d && typeof d === 'object') out[k] = coerceOpts(d, v);
    else out[k] = typeof v === typeof d ? v : d;
  }
  return out;
}
function sanitizeState() {
  const cams = id => id === 'luther' || data.cameras[id] || userCameras[id], st = state;
  if (!st.scene || typeof st.scene !== 'object') st.scene = defaultState().scene;
  if (!['hold', 'none'].includes(st.scene.extend)) st.scene.extend = 'hold';
  if (!data.colorchecker[st.scene.ccSet]) st.scene.ccSet = 'ohta';
  if (st.scene.key === 'chart' && !/^(cc|ch|uc):/.test(String(st.scene.chart))) st.scene.chart = 'cc:ohta';
  if (!sceneValid()) { st.scene.key = 'chart'; st.scene.chart = 'cc:ohta'; }
  for (const sl of ['A', 'B']) {
    const c = st[sl];
    if (!ILLUM_KINDS.includes(c.illum.kind)) c.illum.kind = 'preset';
    if (c.illum.kind === 'custom' && !lightById(c.illum.customId)) { if (lightById(DEFAULT_TEST)) c.illum.customId = DEFAULT_TEST; else c.illum.kind = 'preset'; }
    if (sl === 'A' && c.illum.kind === 'reference') c.illum.kind = 'preset';
    if (!['auto', 'blackbody', 'daylight'].includes(c.illum.family)) c.illum.family = 'auto';
    if (!data.illuminants[c.illum.preset]) c.illum.preset = 'D65';
    if (!cams(c.observer.camera.id)) c.observer.camera.id = 'nikon5100';
    if (!S.SPACES[c.display.space]) c.display.space = 'sRGB';
  }
  const cm = st.common;
  if (!COMMON_MODES.includes(cm.mode)) cm.mode = 'reference';
  if (cm.mode === 'light' && !lightById(cm.lightId)) cm.mode = 'reference';
  if (cm.mode === 'preset' && !data.illuminants[cm.preset]) cm.preset = 'D65';
  if (!st.shift || !SHIFT_MODES.includes(st.shift.mode)) st.shift = { mode: 'amp', k: 4 };
  st.shift.k = clamp(Math.round(+st.shift.k || 4), 1, 12);
  if (!['v', 'd'].includes(st.splitDir)) st.splitDir = 'v';
  st.pickArm = false;
  st.advanced = !!st.advanced;
  if (!st.advanced) { st.active = 'A'; if (['sweep', 'checks'].includes(st.tab)) st.tab = 'render'; }
  if (!['render', 'sweep', 'checks', 'data'].includes(st.tab)) st.tab = 'render';
  if (!['spectra', 'chroma', 'vectors', 'patches', 'pipe'].includes(st.ptab)) st.ptab = 'spectra';
  if (!['psplit', 'split', 'swipe', 'A', 'B', 'diff'].includes(st.view)) st.view = 'psplit';
  st.ex = coerceOpts(defaultState().ex, st.ex);
  if (!EX_TABS.some(t => t[0] === st.ex.tab)) st.ex.tab = 'spectra';
  if (!['peak', 'Y'].includes(st.ex.spec.norm)) st.ex.spec.norm = 'peak';
  if (!['peak', 'Y'].includes(st.ex.lights.norm)) st.ex.lights.norm = 'peak';
  if (!['chart', 'de'].includes(st.ex.col.sort)) st.ex.col.sort = 'chart';
  if (!['de', 'idx', 'name'].includes(st.ex.col.label)) st.ex.col.label = 'de';
  if (!SWEEPS[st.sweep]) st.sweep = 'illum';
  if (!['A', 'B'].includes(st.active)) st.active = 'A';
  if (!SURROUNDS[st.surround]) st.surround = 'grey';
}

/* ---------- tabs ---------- */
const TABS = ['render', 'sweep', 'checks', 'data'];
function setTab(t) {
  if (!TABS.includes(t)) t = 'render';
  state.tab = t; saveState();
  $$('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
  for (const k of TABS) $('#tab-' + k).hidden = k !== t || (k === 'render' && !lastRes.A);
  if (t === 'render') { if (lastRes.A) drawPlots(); else scheduleRender(false); }
  else if (t === 'sweep') renderSweep();
  else if (t === 'checks') renderChecks(true);
  $('#expPop').hidden = true; $('#btnExp').setAttribute('aria-expanded', 'false');
}
function tabRefresh() {
  if (state.tab === 'sweep') scheduleSweep();
  else if (state.tab === 'checks') scheduleChecks();
}

/* ---------- screen colour of a rendered pixel (as the viewer's sRGB screen shows it) ---------- */
const SCR = (() => {
  const dec = S.DE.eotf('srgb'), lut = new Float64Array(256);
  for (let i = 0; i < 256; i++) lut[i] = dec(i / 255);
  const M = S.DISP.matrix(S.SPACES.sRGB.xy, S.WHITES.D65), W = S.CS.xyToXYZ(S.WHITES.D65[0], S.WHITES.D65[1]);
  return { lab(rgba, p) { const r = lut[rgba[p * 4]], g = lut[rgba[p * 4 + 1]], b = lut[rgba[p * 4 + 2]]; return S.CS.XYZtoLab([M[0] * r + M[1] * g + M[2] * b, M[3] * r + M[4] * g + M[5] * b, M[6] * r + M[7] * g + M[8] * b], W); } };
})();
function meanScreenDE(a, b) {
  const n = a.w * a.h, stride = Math.max(1, Math.floor(n / 6000)); let s = 0, c = 0;
  for (let p = 0; p < n; p += stride) { s += CS.deltaE2000(SCR.lab(a.rgba, p), SCR.lab(b.rgba, p)); c++; }
  return s / c;
}

/* ================================================================= Sweep */
const ILL_TILES = ['D65', 'D50', 'D55', 'D75', 'A', 'F2', 'F11', 'LED-B1', 'LED-B3', 'LED-B5', 'LED-RGB1', 'LED-V1', 'HP1', 'm:Phosphor LED YAG'];
const toHuman = c => { c.observer.mode = 'human'; };
const toCam = c => { c.observer.mode = 'camera'; };
const needAdapt = hs => { if (!hs.cam16 && hs.cat === 'none') hs.cat = 'cat16'; };
const SWEEPS = {
  illum: { group: 'Light', label: 'Illuminant', sec: 'illum', help: 'The same scene under different light sources. The observer adapts to each one the way the Observer section says, so what remains is the metameric shift of the colours.',
    tiles: () => ILL_TILES.filter(k => data.illuminants[k]).map(k => ({ label: data.illuminants[k].name, set: c => { c.illum.kind = 'preset'; c.illum.preset = k; }, is: c => c.illum.kind === 'preset' && c.illum.preset === k, sub: r => Math.round(r.illInfo.cct) + ' K' })) },
  cct: { group: 'Light', label: 'Blackbody temperature', sec: 'illum', help: 'A Planckian radiator from candle-like to overcast-sky temperatures. With adaptation set to None you see the colour of the light itself.',
    tiles: () => [2000, 2700, 3200, 4000, 5000, 6500, 8000, 12000].map(v => ({ label: v + ' K', set: c => { c.illum.kind = 'blackbody'; c.illum.cct = v; }, is: c => c.illum.kind === 'blackbody' && Math.round(c.illum.cct) === v })) },
  cat: { group: 'Human observer', label: 'Adaptation method', sec: 'observer', help: 'Chromatic adaptation transforms compared on the same scene. Differences show where the methods disagree, mostly in saturated blues and strongly tinted light.',
    tiles: () => [['none', 'None'], ['xyz', 'XYZ scaling'], ['vonkries', 'Von Kries'], ['bradford', 'Bradford'], ['cat02', 'CAT02'], ['cat16', 'CAT16'], ['cam16', 'CIECAM16']].map(([v, t]) => ({ label: t,
      set: c => { toHuman(c); const hs = c.observer.human; hs.cam16 = v === 'cam16'; if (v === 'cam16') needAdapt(hs); else hs.cat = v; },
      is: c => c.observer.mode === 'human' && (v === 'cam16' ? c.observer.human.cam16 : !c.observer.human.cam16 && c.observer.human.cat === v) })) },
  D: { group: 'Human observer', label: 'Degree of adaptation D', sec: 'observer', help: 'D = 1 is a fully adapted observer, D = 0 an observer who still sees the raw colour of the light. Real viewers sit in between, depending on how long they have been in the light and how bright it is.',
    tiles: () => [0, 0.25, 0.5, 0.75, 1].map(v => ({ label: 'D = ' + v, set: c => { toHuman(c); const hs = c.observer.human; needAdapt(hs); hs.D = v; hs.autoD = false; }, is: c => c.observer.mode === 'human' && !c.observer.human.autoD && Math.abs(c.observer.human.D - v) < 1e-6 })) },
  adaptWhite: { group: 'Human observer', label: 'What the observer is adapted to', sec: 'observer', help: 'An observer who judges the white wrongly, for example after walking in from a differently lit room. Compare with the actual illuminant.',
    tiles: () => [['illuminant', 0, 'The actual illuminant'], ['grayworld', 0, 'Average colour of the scene'], ['custom', 2700, 'Assumed 2700 K'], ['custom', 4000, 'Assumed 4000 K'], ['custom', 6500, 'Assumed 6500 K'], ['custom', 9000, 'Assumed 9000 K']].map(([m, k, t]) => ({ label: t,
      set: c => { toHuman(c); const hs = c.observer.human; needAdapt(hs); hs.adaptWhite = m; if (k) hs.adaptCct = k; },
      is: c => c.observer.mode === 'human' && c.observer.human.adaptWhite === m && (!k || c.observer.human.adaptCct === k) })) },
  camera: { group: 'Camera', label: 'Observer: eye or camera', sec: 'observer', help: 'The human observer next to cameras with measured spectral sensitivities, each white balanced and colour corrected with its calibrated matrix. Remaining differences are metamerism: the camera cannot separate colours the eye separates, or the reverse.',
    tiles: () => [{ id: 'human', label: 'Human observer' }, { id: 'luther', label: 'Ideal camera (Luther)' }].concat(Object.entries(data.cameras).map(([k, v]) => ({ id: k, label: v.name })), Object.entries(userCameras).map(([k, v]) => ({ id: k, label: v.name }))).map(t => ({ label: t.label,
      set: c => { if (t.id === 'human') toHuman(c); else { toCam(c); c.observer.camera.id = t.id; } },
      is: c => t.id === 'human' ? c.observer.mode === 'human' : c.observer.mode === 'camera' && c.observer.camera.id === t.id })) },
  wb: { group: 'Camera', label: 'Camera white balance', sec: 'observer', help: 'How the camera decides what is white. A wrong preset leaves a cast that a human observer would not have, because a camera has no adaptation of its own.',
    tiles: () => [['illuminant', '', 'Measured from the illuminant'], ['preset', 'D65', 'Daylight preset'], ['preset', 'A', 'Tungsten preset'], ['preset', 'F11', 'Fluorescent preset'], ['gray', '', 'Grey world (auto)'], ['manual', '', 'None (raw channels)']].map(([m, p, t]) => ({ label: t,
      set: c => { toCam(c); const wb = c.observer.camera.wb; wb.mode = m; if (p) wb.preset = p; if (m === 'manual') wb.gains = [1, 1, 1]; },
      is: c => c.observer.mode === 'camera' && c.observer.camera.wb.mode === m && (!p || c.observer.camera.wb.preset === p) })) },
  ccm: { group: 'Camera', label: 'Camera colour matrix profile', sec: 'observer', help: 'The 3 × 3 matrix is fitted to the ColorChecker under one light. Used under another light it carries the error of a fixed profile, which is what a single camera profile does in practice.',
    tiles: () => [['matched', 'Fitted under this light'], ['D65', 'Fitted under D65'], ['D50', 'Fitted under D50'], ['A', 'Fitted under A (tungsten)'], ['F11', 'Fitted under F11'], ['none', 'No matrix']].map(([v, t]) => ({ label: t,
      set: c => { toCam(c); const cc = c.observer.camera.ccm; if (v === 'none') cc.mode = 'none'; else { cc.mode = 'profile'; cc.calib = v; } },
      is: c => c.observer.mode === 'camera' && (v === 'none' ? c.observer.camera.ccm.mode === 'none' : c.observer.camera.ccm.mode === 'profile' && c.observer.camera.ccm.calib === v) })) },
  camev: { group: 'Camera', label: 'Camera exposure', sec: 'observer', help: 'Exposure compensation at the sensor. Overexposed channels clip before white balance, so highlights lose colour and shift in hue, which a tone curve afterwards cannot repair.',
    tiles: () => [-3, -2, -1, 0, 1, 2, 3].map(v => ({ label: (v > 0 ? '+' : '') + v + ' EV', set: c => { toCam(c); c.observer.camera.exposure.ev = v; }, is: c => c.observer.mode === 'camera' && Math.abs(c.observer.camera.exposure.ev - v) < 1e-6 })) },
  tone: { group: 'Rendering', label: 'Tone mapping operator', sec: 'tone', help: 'Operators applied to luminance with the exposure set in Tone mapping. Most visible on the portrait and on bright patches.',
    tiles: () => [['linear', 'Linear (clip)'], ['reinhard', 'Reinhard, extended'], ['hable', 'Filmic (Hable)'], ['aces', 'ACES fit']].map(([v, t]) => ({ label: t, set: c => { c.tone.op = v; }, is: c => c.tone.op === v })) },
  ev: { group: 'Rendering', label: 'Tone exposure', sec: 'tone', help: 'Exposure steps in front of the tone operator.',
    tiles: () => [-3, -2, -1, 0, 1, 2, 3].map(v => ({ label: (v > 0 ? '+' : '') + v + ' EV', set: c => { c.tone.ev = v; }, is: c => Math.abs(c.tone.ev - v) < 1e-6 })) },
  chroma: { group: 'Rendering', label: 'Chromaticity preservation', sec: 'tone', help: '1 keeps hue and saturation through the tone curve. 0 curves each channel separately, as many camera pipelines do, which desaturates highlights and shifts hue. A non-linear operator is switched on for these tiles.',
    tiles: () => [1, 0.75, 0.5, 0.25, 0].map(v => ({ label: v === 1 ? 'Preserve (1)' : v === 0 ? 'Per channel (0)' : String(v), set: c => { if (c.tone.op === 'linear') c.tone.op = 'hable'; c.tone.chroma = v; }, is: c => c.tone.chroma === v })) },
  gamut: { group: 'Rendering', label: 'Gamut mapping method', sec: 'gamut', help: 'What happens to colours the display cannot show. Try a narrow-band LED light, which pushes many colours outside sRGB.',
    tiles: () => [['clip', 'Clip each channel'], ['desat', 'Desaturate'], ['scale', 'Scale down'], ['compress', 'Compress']].map(([v, t]) => ({ label: t, set: c => { c.gamut.method = v; }, is: c => c.gamut.method === v })) },
  display: { group: 'Display', label: 'Display primaries', sec: 'display', help: 'Encoded values for a wider display, sent to an sRGB screen as they are or emulated, depending on the Preview setting. In Direct mode you see the colour-management mistake of showing wide-gamut values on an sRGB screen.',
    tiles: () => Object.entries(S.SPACES).map(([k, v]) => ({ label: v.name, set: c => { c.display.space = k; }, is: c => c.display.space === k })) },
  dwhite: { group: 'Display', label: 'Display white point', sec: 'display', help: 'The scene is adapted to each display white. These tiles use Emulate, so your screen shows the display white as a cast. A display with a different white looks tinted when it is not the white you are adapted to.',
    tiles: () => [['native', 'Native (D65)'], ['D50', 'D50'], ['D55', 'D55'], ['D75', 'D75'], ['A', 'A (2856 K)']].map(([v, t]) => ({ label: t, set: c => { c.display.white = v; c.display.preview = 'emulate'; }, is: c => c.display.white === v })) },
  enc: { group: 'Display', label: 'Transfer function', sec: 'display', help: 'Linear light encoded with different curves and shown on an sRGB screen. A mismatch between encoding and display curve changes contrast and mid-tone brightness.',
    tiles: () => [['srgb', 0, 'sRGB piecewise curve'], ['gamma', 1.8, 'Gamma 1.8'], ['gamma', 2.2, 'Gamma 2.2'], ['gamma', 2.6, 'Gamma 2.6'], ['bt709', 0, 'BT.709'], ['linear', 0, 'Linear, no curve']].map(([v, g, t]) => ({ label: t, set: c => { c.display.enc = v; if (g) c.display.gamma = g; }, is: c => c.display.enc === v && (!g || Math.abs(c.display.gamma - g) < 1e-6) })) },
  bits: { group: 'Display', label: 'Output bit depth', sec: 'display', help: 'Quantisation of the encoded output. Low bit depth shows banding on the smooth gradients of the portrait.',
    tiles: () => [8, 6, 5, 4].map(v => ({ label: v + ' bit', set: c => { c.display.bits = v; }, is: c => c.display.bits === v })) }
};
let sweepToken = 0, sweepTimer = null;
const swCache = new Map();
function fillSweepSel() {
  const sel = $('#sweepSel'); if (sel.options.length) { sel.value = state.sweep; return; }
  const groups = {};
  for (const k in SWEEPS) (groups[SWEEPS[k].group] ||= []).push(k);
  for (const g in groups) { const og = h('optgroup', { label: g }); groups[g].forEach(k => og.append(h('option', { value: k }, SWEEPS[k].label))); sel.append(og); }
  sel.value = state.sweep;
}
function scheduleSweep() { clearTimeout(sweepTimer); sweepTimer = setTimeout(renderSweep, 140); }
function applyTile(ax, t) {
  const slot = state.active === 'B' && state.link[ax.sec] ? 'A' : state.active;
  t.set(state[slot]);
  afterChange(false);
  toast(`Applied to the ${ROLE[slot]}: ${t.label}` + (slot !== state.active ? ' (this section of the Reference follows the Test light)' : ''));
}
async function renderSweep() {
  const tok = ++sweepToken, ax = SWEEPS[state.sweep] || SWEEPS.illum, slot = state.active;
  fillSweepSel();
  $('#sweepHelp').textContent = ax.help;
  $('#sweepBase').textContent = `${ROLE[slot]} · ${slotLabel(slot)}`;
  let cube;
  try { cube = thumbCube(await getCube(state.scene.key, false), 200); } catch (e) { toast(e.message); return; }
  if (tok !== sweepToken) return;
  const base = resolved(slot), grid = $('#sweepGrid'), d = slotData(slot);
  grid.innerHTML = '';
  const go = c => { c.gamut.overlay = false; const r = RD.render(pixelCfg(c, cube), { data: d, cube, sceneKey: cube.id + '|sw', cache: swCache }); while (swCache.size > 60) swCache.delete(swCache.keys().next().value); return r; };
  const ref = go(clone(base));
  for (const t of ax.tiles()) {
    await new Promise(r => setTimeout(r, 0));
    if (tok !== sweepToken) return;
    const c = clone(base); t.set(c);
    let r; try { r = go(c); } catch (e) { console.error(e); continue; }
    const cur = t.is(base), cv = h('canvas', { 'aria-hidden': 'true' });
    paintCanvas(cv, r.rgba, r.w, r.h);
    if (lastCube && lastCube.kind === 'chart') cv.style.imageRendering = 'pixelated';
    const sub = (t.sub ? t.sub(r) + ' · ' : '') + (cur ? 'current' : 'ΔE00 ' + fx(meanScreenDE(ref, r), 1));
    grid.append(h('button', { class: 'tile' + (cur ? ' cur' : ''), title: `Apply to the ${ROLE[slot]}`, onclick: () => applyTile(ax, t) }, cv, h('div', { class: 'tl' }, t.label), h('div', { class: 'ts' }, sub)));
  }
}

/* ================================================================= Checks */
let chkTimer = null, chkToken = 0, chkStaticDone = false, chkCounter = 0;
function scheduleChecks() { clearTimeout(chkTimer); chkTimer = setTimeout(() => renderChecks(false), 200); }
function chkBase() { const c = defaultCfg(); c.scene = { ccSet: state.scene.ccSet }; c.gamut.overlay = false; return c; }
const chkRun = (cfg, cube) => RD.render(cfg, { data, cube, sceneKey: 'chk' + (++chkCounter), cache: new Map() });
const chkDisp = cfg => S.DISP.resolve(cfg.display, { cmf1931: data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid: data.grid });
const sci = v => v === 0 ? '0' : v.toExponential(1).replace('e-', ' e−').replace('e+', ' e+');
const resCell = (ok, text) => h('td', { class: 'm' }, h('span', { class: ok ? 'pass' : 'fail' }, text));

function neutralDev(r) {
  let mx = 0;
  for (let p = 0; p < r.w * r.h; p++) {
    const R = r.rgbFinal[p * 3], G = r.rgbFinal[p * 3 + 1], B = r.rgbFinal[p * 3 + 2], m = Math.max(R, G, B, 1e-9);
    mx = Math.max(mx, Math.abs(R - G) / m, Math.abs(G - B) / m);
  }
  return mx;
}
function runTest1() {
  const grid = data.grid, white = new Float64Array(grid.length).fill(1), grey = new Float64Array(grid.length).fill(0.18), cube = SI.stripCube([white, grey], grid);
  const ills = ['D65', 'D50', 'A', 'F11', 'LED-B3', 'LED-RGB1'].filter(k => data.illuminants[k]);
  const rows = [['none', 'No adaptation: the neutral keeps the chromaticity of the light', 1e-6], ['xyz', 'XYZ scaling', 2e-3], ['vonkries', 'Von Kries', 2e-3], ['bradford', 'Bradford', 2e-3], ['cat02', 'CAT02', 2e-3], ['cat16', 'CAT16', 2e-3], ['cam16', 'CIECAM16 (neutral within 0.03)', 0.03], ['cam', 'Camera, white balance from the illuminant, no matrix', 1e-5], ['camccm', 'Camera with calibrated matrix', 2e-3]];
  const out = rows.map(([id, label, tol]) => ({ label, cells: ills.map(ill => {
    const c = chkBase(); c.illum.preset = ill; let v;
    if (id === 'none') {
      c.observer.human.D = 0; const r = chkRun(c, cube), xy = CS.XYZtoxy(r.xyzOut[0], r.xyzOut[1], r.xyzOut[2]);
      v = Math.hypot(xy[0] - r.illInfo.xy[0], xy[1] - r.illInfo.xy[1]);
    } else if (id === 'cam' || id === 'camccm') {
      c.observer.mode = 'camera'; c.observer.camera.ccm.mode = id === 'cam' ? 'none' : 'profile'; v = neutralDev(chkRun(c, cube));
    } else {
      c.observer.human.D = 1; if (id === 'cam16') c.observer.human.cam16 = true; else c.observer.human.cat = id;
      v = neutralDev(chkRun(c, cube));
    }
    return { v, ok: v <= tol };
  }) }));
  return { ills, rows: out };
}
function renderTest1() {
  const t = runTest1(), box = $('#chk1'); box.innerHTML = '';
  box.append(h('p', { class: 'hint', style: 'margin:0 0 10px;color:var(--ink-3);max-width:80ch' }, 'A spectrally flat grey surface under each light, rendered to the sRGB display. After adaptation it must come out neutral (R = G = B); the number is the largest relative channel difference. For no adaptation the number is the distance in xy between the displayed neutral and the light itself.'));
  box.append(h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Method'), t.ills.map(k => h('th', {}, k)))), h('tbody', {}, t.rows.map(r => h('tr', {}, h('th', { style: 'text-transform:none;letter-spacing:0;font-size:12px;color:var(--ink-2);font-weight:500' }, r.label), r.cells.map(c => resCell(c.ok, sci(c.v))))))));
}

async function renderTest4() {
  const slot = state.active, base = resolved(slot);
  const cube = await getCube('chart', false), cam = RD.camera(base.observer.camera.id, slotData(slot)) || userCameras[base.observer.camera.id];
  const grid = $('#chk4'); grid.innerHTML = '';
  $('#chk4help').textContent = `Camera: ${cam ? cam.name : base.observer.camera.id}, under ${illumName(base)}, using the camera settings of the ${ROLE[slot]}. Each tile adds one stage to the one before it; the last two include tone mapping and display encoding. ΔE00 compares with the human observer at the same stage of rendering.`;
  const mk = f => { const c = clone(base); c.observer.mode = 'camera'; c.tone = { op: 'linear', ev: 0, white: 4, auto: false, chroma: 1, scale: 'relative' }; c.gamut = { method: 'clip', thr: 0.815, power: 1.2, overlay: false }; f(c); return pixelCfg(c, cube); };
  const neutralIsp = c => { c.observer.camera.isp = { saturation: 1, contrast: 0 }; };
  const stages = [
    ['Human observer', 'reference', mk(c => { c.observer.mode = 'human'; })],
    ['1 · Raw sensor RGB', 'no white balance, no matrix', mk(c => { const cc = c.observer.camera; cc.wb.mode = 'manual'; cc.wb.gains = [1, 1, 1]; cc.ccm.mode = 'none'; neutralIsp(c); })],
    ['2 · White balance', 'gains applied, no matrix', mk(c => { c.observer.camera.ccm.mode = 'none'; neutralIsp(c); })],
    ['3 · Colour matrix', 'camera RGB to display RGB', mk(c => { neutralIsp(c); })],
    ['4 · Camera rendering', 'saturation and contrast', mk(c => { })],
    ['5 · Tone map and display', 'what the ' + ROLE[slot] + ' shows', (() => { const c = clone(base); c.observer.mode = 'camera'; c.gamut.overlay = false; return pixelCfg(c, cube); })()]
  ];
  const ref = chkRun(stages[0][2], cube);
  const refFull = (() => { const c = clone(base); c.observer.mode = 'human'; c.gamut.overlay = false; return chkRun(c, cube); })();
  stages.forEach(([title, sub, cfg], i) => {
    const r = i === 0 ? ref : chkRun(cfg, cube), cv = h('canvas', { 'aria-hidden': 'true', style: 'image-rendering:pixelated' });
    paintCanvas(cv, r.rgba, r.w, r.h);
    const dE = i === 0 ? null : meanScreenDE(i === 5 ? refFull : ref, r);
    grid.append(h('div', { class: 'tile', style: 'cursor:default' }, cv, h('div', { class: 'tl' }, title), h('div', { class: 'ts' }, sub + (dE != null ? ' · ΔE00 ' + fx(dE, 1) : ''))));
  });
}

function metamerismTable() {
  const grid = data.grid, chart = SI.stripCube(data.colorchecker[state.scene.ccSet].r.map(r => Float64Array.from(r)), grid);
  const conds = [['D65, matched', 'D65', 'matched'], ['A, matched', 'A', 'matched'], ['F11, matched', 'F11', 'matched'], ['LED-B3, matched', 'LED-B3', 'matched'], ['LED-RGB1, matched', 'LED-RGB1', 'matched'], ['A, D65 profile', 'A', 'D65']];
  const refs = {};
  const human = ill => refs[ill] ||= (() => { const c = chkBase(); c.illum.preset = ill; c.observer.human.cat = 'bradford'; return chkRun(c, chart); })();
  const wh = chkDisp(chkBase()).whiteXYZ;
  const cams = [['luther', 'Ideal camera (Luther)']].concat(Object.entries(data.cameras).map(([k, v]) => [k, v.name]));
  return { conds, rows: cams.map(([id, name]) => ({ name, cells: conds.map(([, ill, calib]) => {
    const hr = human(ill), c = chkBase(); c.illum.preset = ill; c.observer.mode = 'camera'; c.observer.camera.id = id; c.observer.camera.ccm.calib = calib;
    const r = chkRun(c, chart); let sum = 0, mx = 0;
    for (let p = 0; p < 24; p++) {
      const a = [0, 1, 2].map(k => hr.xyzOut[p * 3 + k]), b = [0, 1, 2].map(k => r.xyzOut[p * 3 + k]), d = CS.deltaE2000(CS.XYZtoLab(a, wh), CS.XYZtoLab(b, wh)); sum += d / 24; mx = Math.max(mx, d);
    }
    return { mean: sum, max: mx };
  }) })) };
}
function renderMetamerism() {
  const t = metamerismTable(), box = $('#chkCam'); box.innerHTML = '';
  box.append(h('p', { class: 'hint', style: 'margin:0 0 10px;color:var(--ink-3);max-width:80ch' }, 'Each camera is white balanced to the light and corrected with a 3 × 3 matrix fitted to the same chart, then compared with a human observer adapted with Bradford. Cells show mean and maximum ΔE00. The ideal camera, whose sensitivities are a linear mix of the colour matching functions, is the control: it should be near zero. The last column uses a matrix fitted under D65 but used under tungsten.'));
  box.append(h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Camera'), t.conds.map(c => h('th', {}, c[0])))),
    h('tbody', {}, t.rows.map(r => h('tr', {}, h('th', { style: 'text-transform:none;letter-spacing:0;font-size:12px;color:var(--ink-2);font-weight:500' }, r.name), r.cells.map(c => h('td', { class: 'm' }, `${fx(c.mean, 2)} / ${fx(c.max, 1)}`)))))));
}

function renderTest5() {
  const box = $('#chk5'); box.innerHTML = '';
  const white = new Float64Array(data.grid.length).fill(1), cube = SI.stripCube([white], data.grid), rows = [];
  const add = (name, v, tol, note) => rows.push([name, v, tol, note]);
  { const c = chkBase(), r = chkRun(c, cube), d = chkDisp(c), W = S.M3.vec(d.toXYZ, [1, 1, 1]);
    add('Display white xy equals D65', Math.hypot(d.whiteXY[0] - 0.3127, d.whiteXY[1] - 0.3290), 1e-9, 'sRGB primaries, native white');
    add('RGB (1, 1, 1) maps to the display white XYZ', Math.hypot(W[0] - d.whiteXYZ[0], W[1] - d.whiteXYZ[1], W[2] - d.whiteXYZ[2]), 1e-12, 'primaries matrix');
    add('sRGB matrix, luminance row', Math.hypot(d.toXYZ[3] - 0.2126, d.toXYZ[4] - 0.7152, d.toXYZ[5] - 0.0722), 3e-4, 'against the standard 0.2126, 0.7152, 0.0722');
    add('Perfect diffuser reaches RGB 1 at 0 EV', Math.abs(r.rgbFinal[0] - 1), 2e-3, 'relative scaling, linear tone mapping');
    add('Diffuser encodes to 8-bit 255', Math.abs(r.rgba[0] - 255), 1, 'full-scale code value'); }
  add('18 % grey encodes to 0.4614 with the sRGB curve', Math.abs(S.DE.oetf('srgb')(0.18) - 0.4614), 5e-4, 'code value 118 of 255');
  { let rt = 0; for (const n of ['srgb', 'bt709', 'gamma']) for (let v = 0; v <= 1; v += 0.01) rt = Math.max(rt, Math.abs(S.DE.eotf(n, 2.4)(S.DE.oetf(n, 2.4)(v)) - v)); add('Encoding followed by decoding returns the input', rt, 1e-12, 'sRGB, BT.709, power law'); }
  { const c = chkBase(); c.display.space = 'P3'; c.display.white = 'D50'; const r = chkRun(c, cube); add('Display P3 with D50 white: adapted diffuser is neutral', neutralDev(r), 2e-3, 'custom white point and wide primaries'); }
  box.append(h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Check', 'Result', 'Limit', 'Note'].map(t => h('th', {}, t)))), h('tbody', {}, rows.map(([n, v, tol, note]) => h('tr', {}, h('td', {}, n), resCell(v <= tol, sci(v)), h('td', { class: 'm' }, sci(tol)), h('td', { style: 'color:var(--ink-3)' }, note))))), h('div', { id: 'chk5ramp' }));
}
function renderRamp() {
  const slot = state.active, c = resolved(slot), grid = data.grid, steps = [0.02, 0.05, 0.1, 0.18, 0.3, 0.5, 0.7, 0.9, 1];
  const cube = SI.stripCube(steps.map(v => new Float64Array(grid.length).fill(v)), grid), r = RD.render(c, { data: slotData(slot), cube, sceneKey: 'ramp' + (++chkCounter), cache: new Map() });
  const box = $('#chk5ramp'); box.innerHTML = '';
  box.append(h('div', { class: 'hint', style: 'color:var(--ink-3);margin:12px 0 6px' }, `Grey ramp through the ${ROLE[slot]}: reflectance and 8-bit code values after tone mapping and encoding (${illumName(c)}, ${toneName(c)}, ${c.display.enc === 'gamma' ? 'gamma ' + c.display.gamma : c.display.enc}).`));
  box.append(h('div', { class: 'patchgrid', style: 'grid-template-columns:repeat(auto-fill,minmax(70px,1fr))' }, steps.map((v, i) => h('div', { class: 'pg' }, h('div', { style: `height:38px;background:rgb(${r.rgba[i * 4]},${r.rgba[i * 4 + 1]},${r.rgba[i * 4 + 2]})` }), h('div', { class: 't', style: 'flex-direction:column;gap:0' }, h('span', {}, Math.round(v * 100) + ' %'), h('b', {}, r.rgba[i * 4] === r.rgba[i * 4 + 1] && r.rgba[i * 4] === r.rgba[i * 4 + 2] ? String(r.rgba[i * 4]) : r.rgba[i * 4] + ' ' + r.rgba[i * 4 + 1] + ' ' + r.rgba[i * 4 + 2]))))));
}
async function renderChecks(full) {
  const tok = ++chkToken;
  try {
    if (full || !chkStaticDone) {
      renderTest1(); renderMetamerism(); renderTest5(); chkStaticDone = true;
    }
    await renderTest4(); if (tok !== chkToken) return;
    renderRamp();
  } catch (e) { console.error(e); toast('Check failed: ' + e.message); }
}

/* ================================================================= Data */
function setStatus(sel, msg, err) { const e = $(sel); e.textContent = msg; e.classList.toggle('err', !!err); }
async function readCube(files) {
  const hdrF = files.find(f => /\.hdr$/i.test(f.name)), npyF = files.find(f => /\.npy$/i.test(f.name));
  const wl0 = Number($('#cubeWl0').value), step = Number($('#cubeStep').value), userScale = Number($('#cubeScale').value) || 1;
  let w, hh, B, arr, wl, scale = userScale, name;
  if (npyF) {
    name = npyF.name;
    const { shape, data: d } = SI.parseNPY(await npyF.arrayBuffer());
    if (shape.length !== 3) throw new Error(`Expected a 3-D array, found shape (${shape.join(', ')}).`);
    if ($('#cubeLayout').value === 'bhw') {
      [B, hh, w] = shape; arr = new Float32Array(d.length);
      for (let b = 0; b < B; b++) for (let p = 0; p < w * hh; p++) arr[p * B + b] = d[b * w * hh + p];
    } else { [hh, w, B] = shape; arr = d; }
    if (!Number.isFinite(wl0) || !(step > 0)) throw new Error('Set the first wavelength and the step in nm.');
    wl = Array.from({ length: B }, (_, i) => wl0 + step * i);
  } else if (hdrF) {
    const dataF = files.find(f => f !== hdrF);
    if (!dataF) throw new Error('Select the .hdr file together with its data file.');
    name = dataF.name;
    const e = SI.parseENVI(await hdrF.text(), await dataF.arrayBuffer());
    ({ w, h: hh, bands: B, data: arr } = e);
    scale = userScale / (e.scale || 1);
    wl = e.wl && e.wl.length === B ? e.wl.slice() : Array.from({ length: B }, (_, i) => wl0 + step * i);
    if (wl[B - 1] < 10) wl = wl.map(v => v * 1000);
  } else throw new Error('Choose a .npy file, or a .hdr together with its data file.');
  if (B < 3 || !(w > 0) || !(hh > 0)) throw new Error('The array has too few bands or pixels.');
  if (wl.length !== B) throw new Error('Wavelength count does not match the bands.');
  // evenly spaced wavelengths are required for the integration; resample otherwise
  const st = (wl[B - 1] - wl[0]) / (B - 1);
  if (!(st > 0)) throw new Error('Wavelengths must increase.');
  let resampled = false;
  if (wl.some((v, i) => i && Math.abs(v - wl[i - 1] - st) > 0.02 * st)) {
    const nw = Math.round((wl[B - 1] - wl[0]) / st) + 1, uw = Float64Array.from({ length: nw }, (_, i) => wl[0] + st * i), src = Float64Array.from(wl), out = new Float32Array(w * hh * nw);
    for (let p = 0; p < w * hh; p++) out.set(SI.resample(src, arr.subarray(p * B, (p + 1) * B), uw, 'hold'), p * nw);
    arr = out; wl = Array.from(uw); B = nw; resampled = true;
  }
  let cube = SI.cubeFromArray(arr, w, hh, wl, scale, false), mx = 0;
  const a = cube.data; for (let i = 0; i < a.length; i++) { if (a[i] < 0) a[i] = 0; if (i % 7 === 0 && a[i] > mx) mx = a[i]; }
  let note = '';
  if (w * hh > 500000) { const f = Math.ceil(Math.sqrt(w * hh / 500000)); cube = SI.downsample(cube, f); note += ` Reduced by ${f} × ${f} for speed.`; }
  if (resampled) note += ' Resampled to even wavelength spacing.';
  const lo = wl[0], hi = wl[B - 1];
  if (lo > 430 || hi < 670) note += ` The cube covers only ${Math.round(lo)}–${Math.round(hi)} nm; the rest is held at the edge values, so colours are approximate.`;
  if (mx > 1.5) note += ` Largest value is ${mx.toFixed(2)}; reflectance should be 0 to 1, so set Scale and load again.`;
  return { cube, name, msg: `${cube.w} × ${cube.h} px, ${B} bands, ${Math.round(lo)}–${Math.round(hi)} nm.${note}`, warn: mx > 1.5 };
}
let userCubeCounter = 0;
async function onCubeFiles(ev) {
  const files = Array.from(ev.target.files); if (!files.length) return;
  setStatus('#cubeStatus', 'Reading…');
  try {
    const r = await readCube(files);
    userCube = { id: ++userCubeCounter, name: 'Your cube: ' + r.name, cube: r.cube };
    state.scene.key = 'user'; fillSceneSel(); sceneChanged(true);
    setStatus('#cubeStatus', r.msg, r.warn);
    if (!r.warn) setTab('render');
  } catch (e) { console.error(e); setStatus('#cubeStatus', e.message, true); }
}
let cameraCounter = 0;
async function onCameraFile(ev) {
  const f = ev.target.files[0]; if (!f) return;
  try {
    const t = SI.parseTable(await f.text());
    if (t.cols.length < 3) throw new Error('Need four columns: wavelength, R, G, B.');
    const s = [0, 1, 2].map(c => SI.resample(t.wl, Float64Array.from(t.cols[c], x => Math.max(0, x)), data.grid, 'zero'));
    let mx = 0; for (const a of s) for (const x of a) mx = Math.max(mx, x);
    if (!(mx > 0)) throw new Error('All sensitivities are zero between 380 and 780 nm. Check that the first column is in nm.');
    const id = 'user' + (++cameraCounter);
    userCameras[id] = { name: 'Your camera (' + f.name + ')', kind: $('#camKind').value, s: s.map(a => Array.from(a, x => x / mx)), source: 'Loaded from ' + f.name };
    const tgt = state.active === 'B' && state.link.observer ? 'A' : state.active;
    state[tgt].observer.mode = 'camera'; state[tgt].observer.camera.id = id; state[tgt].observer.camera.kind = 'auto';
    afterChange(false);
    setStatus('#camStatus', `Loaded ${t.wl.length} rows, ${Math.round(t.wl[0])}–${Math.round(t.wl[t.wl.length - 1])} nm. Set as the ${tgt === 'A' ? 'camera' : 'Reference camera'}.`);
    setTab('render');
  } catch (e) { setStatus('#camStatus', e.message, true); }
}
async function onCfgFile(ev) {
  const f = ev.target.files[0]; if (!f) return;
  try {
    const js = JSON.parse(await f.text());
    if (js.app !== 'colorchecker' || !js.state) throw new Error('This is not a ColorChecker settings file.');
    const keep = { tab: state.tab, ptab: state.ptab, sweep: state.sweep };
    state = Object.assign(deepMerge(defaultState(), js.state), keep, { active: 'A' });
    sanitizeState(); fillSceneSel(); syncToolbar(); sceneChanged(false);
    setStatus('#cfgStatus', 'Settings restored.');
    if (JSON.stringify(js.state).includes('user:')) setStatus('#cfgStatus', 'Settings restored. Imported light spectra are not stored in the file; the example LED is used where one is missing.', true);
    if (js.state.scene && js.state.scene.key === 'user') setStatus('#cfgStatus', 'Settings restored. The scene was your own cube, which is not stored in the file, so the ColorChecker is shown.', true);
  } catch (e) { setStatus('#cfgStatus', e.message, true); }
}

function buildAbout() {
  const sceneRows = data.scenes.map(s => `<li><b>${esc(s.name)}</b>. ${esc(s.desc)}${s.credit ? ' ' + esc(s.credit) + '.' : ''}</li>`).join('');
  const camRows = Object.values(data.cameras).map(c => `<li><b>${esc(c.name)}</b>, ${c.kind === 'photon' ? 'per photon' : 'per unit energy'}. ${esc(c.source)}.${c.note ? ' ' + esc(c.note) : ''}</li>`).join('');
  const ccRows = Object.values(data.colorchecker).map(c => `<li>${esc(c.label)}</li>`).join('');
  $('#about').innerHTML = `
    <h2>What this does</h2>
    <p>It shows how a light source changes the colours of things, compared with an ideal light of the same colour temperature. A colour chart or a photograph is stored as a reflectance spectrum for every pixel. The light has a spectrum too. An observer, a human or a camera with measured spectral sensitivities, turns the product of the two into three numbers per pixel. Everything after that is a separate, adjustable step.</p>
    <h2>Using it</h2>
    <ol>
      <li><b>Pick a Test light.</b> The two example LEDs are built in. Import your own spectrum with the button under Compare, or in this tab: hcri.io and Spectrum Lab CSV files, Argyll-style CSV with irregular wavelengths, or any <span class="mono">wavelength, value</span> table.</li>
      <li><b>The Reference is the ideal light of the same colour temperature</b>, found the way colour-rendering metrics do it (CIE 13.3, IES TM-30): a blackbody below 4500 K, CIE daylight above 5500 K, a blend between. Switch on "Also match Duv" to tilt it to the exact chromaticity of the Test light, or choose any standard illuminant, blackbody, daylight or imported spectrum instead.</li>
      <li><b>Adaptation.</b> By default the eye is fully adapted to each light separately, the way it is after a few minutes in a room. "One common white" shows both images as if seen together while adapted to a single white of your choice, which lets a light's own cast show. The camera presets follow the same choice.</li>
      <li><b>Look at the shifts.</b> Patch split cuts every chart patch in two: Test on one side, Reference on the other. The Shift view exaggerates the difference, shows only lightness, saturation or hue change, the direction in which each colour moved, or arrows. The colour-shifts plot below shows the same in the a*b* plane, and the chromaticity plot zooms.</li>
      <li><b>Explore in a large window.</b> Press Enlarge above the plots (or Explore lights under Compare) for a big window with hover read-outs. Spectra: values at any wavelength, zoom and pan. Lights: the Test and Reference next to any library light, standard illuminant or ideal radiator, with colour rendering indices R1 to R14. Chromaticity: CIE 1931 xy, CIE 1976 u′v′ or CIE 1960 uv, with the Planckian and daylight loci, iso-CCT lines, a Duv band, display and reference gamuts and a colour-filled diagram. Colour shifts and Colours add labels, sorting and the numbers behind every swatch.</li>
    </ol>
    <p>Show advanced settings to edit the Test and the Reference independently, with every parameter of the light, observer, tone mapping, gamut mapping and display; Sweep and Checks then appear too.</p>
    <p>ΔE00 of about 1 is a just noticeable difference for patches side by side. Values from 2 to 5 are visible at a glance, and above 10 the colours are different colours.</p>
    <h2>The pipeline</h2>
    <ol>
      <li><b>Image formation, physical.</b> XYZ or camera RGB = Σ reflectance (or transmittance) × illuminant × sensitivity × Δλ, on a 380 to 780 nm grid at 5 nm. A perfect diffuser has Y = 1 for the eye.</li>
      <li><b>Adaptation.</b> A human observer adapts to the light: a chromatic adaptation transform, or CIECAM16 with luminance and surround, moves colours from the adaptation white to the display white. A camera has no adaptation of its own; white balance gains and a colour matrix do that job.</li>
      <li><b>Rendering.</b> Tone mapping on luminance, gamut mapping, then display primaries, white point, transfer function and bit depth.</li>
    </ol>
    <h2>Importing data</h2>
    <ul>
      <li><b>Lights.</b> Files can have comment lines (<span class="mono"># key,value</span>), a header row, tab, comma or semicolon separators, and uneven wavelength spacing. A hcri.io report CSV (Quantity, Value, Unit) holds metrics but no spectrum; it is listed under Reports. The Data tab sets how missing wavelengths are filled: linear or PCHIP interpolation inside the measured range, and a held edge value, a linear trend or zero outside it.</li>
      <li><b>Colour charts and gels.</b> A table with one spectrum per column (first column wavelength), a long table such as <span class="mono">filter_id, name, wavelength_nm, transmission</span>, or a CGATS file. Reflectance charts appear next to the ColorChecker; transmittance charts (gels, filters) are shown as light passing through them. Imported charts stay in your browser.</li>
    </ul>
    <h2>Limits</h2>
    <ul>
      <li>Colour-rendering numbers shown are CCT, Duv, CRI Ra and R9. TM-30 Rf and Rg are not computed.</li>
      <li>The hyperspectral photographs cover 400 to 700 nm. By default the edge values are held to reach 380 to 780 nm, which keeps the white point of the light exact but is an approximation for strongly coloured reflectances.</li>
      <li>Reflectance in the portrait and toys scenes was recovered from their tungsten capture illuminant by regularised deconvolution, which smooths the spectra slightly. Their brightness is scaled so the brightest 0.5 % of pixels sit at 0.8 (portrait) and 0.9 (toys) reflectance.</li>
      <li>Camera sensitivities are sampled at 5 nm, the photographs at 10 nm. The coarser sampling costs about 0.2 ΔE00 on the ColorChecker.</li>
      <li>CAT16, Bradford and CAT02 differ by a few ΔE00 on saturated colours under strongly tinted light. That difference is real, not an error.</li>
      <li>Near-infrared response above 780 nm is not simulated, so a camera without an IR-cut filter is shown as if one were fitted at 780 nm.</li>
      <li>Display emulation assumes your screen behaves as sRGB. Absolute luminance is only simulated through the CIECAM16 adapting luminance and the absolute tone scale.</li>
      <li>BabelColor, Datacolor and X-Rite Passport spectra beyond the ColorChecker Classic sets are not bundled; import them from your own files. The gel spectra stop at 405 and 700 nm, beyond which the edge value is held.</li>
    </ul>
    <h2>Data and credits</h2>
    <p>Colour matching functions, standard illuminants, fluorescent, LED and discharge lamp spectra and ColorChecker data come from the colour-science package, which also supplies the CIE 13.3-1995 and CIE 2024 test colour samples. Charts, skin, foods, hair, paint and Munsell spectra, the ColorChecker SG, the two camera curves and the photographs come from ISETCam (Stanford). The TM-30 colour evaluation samples (CIE 224:2017) and CQS 9.0 come from the luxpy data files. The artist pigments are from the gel-chromaticity-map project. The 292 colour gel transmittance spectra are measured 405–700 nm at 5 nm. The two example LEDs, a generic NV1010 and a generic Nichia 519A, are spectrometer measurements.</p>
    <p><b>ColorChecker Classic spectra</b></p><ul>${ccRows}</ul>
    <p><b>Hyperspectral photographs</b></p><ul>${sceneRows}</ul>
    <p><b>Cameras</b></p><ul>${camRows}</ul>`;
}

/* ================================================================= Experiments */
const pre = (c, k) => { c.illum.kind = 'preset'; c.illum.preset = k; };
const useLed = (c, id) => { c.illum.kind = 'custom'; c.illum.customId = id; };
const SC = { chart: { key: 'chart', chart: 'cc:ohta' }, portrait: { key: 'portrait' }, toys: { key: 'toys' } };
/* d is a fresh default state: Test = example LED, Reference = its ideal same-CCT radiator, both eyes adapted to their own light */
const EXPERIMENTS = [
  { name: 'LED against its ideal reference', desc: 'The starting point. The warm example LED against a blackbody of the same colour temperature, each fully adapted: what remains is the colour rendering.', scene: SC.chart, set: d => { } },
  { name: 'Cool white LED against daylight', desc: 'The 5000 K example LED against the daylight of the same colour temperature.', scene: SC.chart, set: d => { useLed(d.A, 'led:e3a'); } },
  { name: 'Same chromaticity as the LED', desc: 'The reference is tilted to the exact chromaticity of the Test light, so only the metameric shift is left.', scene: SC.chart, set: d => { d.B.illum.matchDuv = true; } },
  { name: 'Portrait under the LED', desc: 'Skin and clothes under the warm LED, against the ideal reference.', scene: SC.portrait, set: d => { } },
  { name: 'Eye adapted to one common white', desc: 'Both images are seen together and adapted to D65, so the warm LED keeps its colour cast.', scene: SC.chart, set: d => { d.A.observer.human.adaptWhite = 'shared'; d.common.mode = 'preset'; d.common.preset = 'D65'; } },
  { name: 'Eye not adapted at all', desc: 'The raw colour of each light, as if the visual system never adapted.', scene: SC.portrait, set: d => { d.A.observer.human.cat = 'none'; } },
  { name: 'Camera against eye under the LED', desc: 'Test is the human observer, Reference is a Nikon D5100 with automatic white balance and a colour matrix made for this light. Same light for both; the difference is camera metamerism.', scene: SC.chart, adv: true, set: d => { d.link.illum = true; d.link.observer = false; d.B.observer.mode = 'camera'; d.B.observer.camera.id = 'nikon5100'; d.B.observer.camera.ccm.calib = 'matched'; } },
  { name: 'Daylight camera profile under the LED', desc: 'A camera whose colour matrix was made under D65 against one made under this light.', scene: SC.chart, adv: true, set: d => { d.link.illum = true; d.link.observer = false; for (const s of ['A', 'B']) { d[s].observer.mode = 'camera'; d[s].observer.camera.ccm.calib = 'matched'; } d.B.observer.camera.ccm.calib = 'D65'; } },
  { name: 'Grey-world white balance on a coloured scene', desc: 'A camera that measures the light against one that guesses it from the average colour of the scene.', scene: SC.toys, adv: true, set: d => { d.link.illum = true; d.link.observer = false; for (const s of ['A', 'B']) d[s].observer.mode = 'camera'; d.B.observer.camera.wb.mode = 'gray'; } },
  { name: 'Tungsten against daylight, eye adapted', desc: 'Colour constancy: the same chart under D65 and a 2856 K lamp, both adapted with CAT16.', scene: SC.chart, adv: true, set: d => { pre(d.A, 'D65'); pre(d.B, 'A'); } },
  { name: 'Partial adaptation, D = 0.6', desc: 'A viewer who is only partly adapted to the LED room, against a fully adapted one.', scene: SC.portrait, adv: true, set: d => { d.link.illum = true; d.link.observer = false; d.B.observer.human.D = 0.6; } },
  { name: 'Adapted to the wrong white', desc: 'The observer assumes 6500 K while standing in the LED light, as after walking in from daylight.', scene: SC.toys, adv: true, set: d => { d.link.illum = true; d.link.observer = false; d.B.observer.human.adaptWhite = 'custom'; d.B.observer.human.adaptCct = 6500; } },
  { name: 'Narrow-band RGB LED and gamut warning', desc: 'A three-peak LED pushes many colours outside sRGB. Magenta marks negative values, cyan marks values above 1.', scene: SC.chart, adv: true, set: d => { pre(d.A, 'LED-RGB1'); d.gamutWarn = true; } },
  { name: 'Gamut mapping under the RGB LED', desc: 'Clipping each channel against ACES-style compression for the same out-of-gamut colours.', scene: SC.chart, adv: true, set: d => { pre(d.A, 'LED-RGB1'); d.link.illum = true; d.link.gamut = false; d.B.gamut.method = 'compress'; } },
  { name: 'Wrong encoding', desc: 'The same image written with the sRGB curve and with no curve at all, both sent to an sRGB screen.', scene: SC.portrait, adv: true, set: d => { d.link.illum = true; d.link.display = false; d.B.display.enc = 'linear'; } },
  { name: 'Display white D50 against D65', desc: 'The picture is adapted to each display white and previewed on your screen, so the D50 display shows as a warm cast.', scene: SC.toys, adv: true, set: d => { d.link.illum = true; d.link.display = false; d.A.display.preview = 'emulate'; d.B.display.preview = 'emulate'; d.B.display.white = 'D50'; } }
];
function applyExperiment(ex) {
  const d = defaultState();
  d.view = state.view; d.splitDir = state.splitDir; d.shift = state.shift; d.surround = state.surround; d.ptab = state.ptab; d.sweep = state.sweep; d.tab = 'render';
  d.advanced = state.advanced || !!ex.adv;
  d.scene = Object.assign({}, state.scene, ex.scene || {});
  ex.set(d);
  state = d; sanitizeState();
  fillSceneSel(); syncToolbar(); refreshControls(); setTab('render'); sceneChanged(false);
  toast(ex.name);
}
function buildExperiments() {
  const list = $('#expList'); list.innerHTML = '';
  for (const ex of EXPERIMENTS) list.append(h('button', { class: 'exp', onclick: () => { applyExperiment(ex); toggleExp(false); } }, h('b', {}, ex.name), h('span', {}, ex.desc)));
}
function toggleExp(open) {
  const pop = $('#expPop'); const o = open ?? pop.hidden;
  pop.hidden = !o; $('#btnExp').setAttribute('aria-expanded', String(o));
}

/* ================================================================= bindings and start-up */
function fillSceneSel() {
  const sel = $('#sceneSel'); sel.innerHTML = '';
  const groups = new Map();
  for (const s of sceneList()) { if (!groups.has(s.group)) groups.set(s.group, h('optgroup', { label: s.group })); groups.get(s.group).append(h('option', { value: s.value, disabled: !!s.disabled }, s.label)); }
  for (const g of groups.values()) sel.append(g);
  sel.value = sceneValue();
}
function onSceneSel(v) {
  if (!v) return;
  if (v.startsWith('c:')) { state.scene.key = 'chart'; state.scene.chart = v.slice(2); }
  else state.scene.key = v.slice(2);
  sceneChanged(true);
}
function repaintStage() { if (lastRes.A) { buildStage(); paintStage(); updateInspector(); if (state.tab === 'render' && ['vectors'].includes(state.ptab)) drawPlots(); } }
function redrawAll() {
  try { drawStrip(); if (state.tab === 'render' && lastRes.A) drawPlots(); refreshControls(); } catch (e) { console.error(e); }
}
function bindUI() {
  $$('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('.slot').forEach(b => b.addEventListener('click', () => { state.active = b.dataset.slot; saveState(); refreshControls(); tabRefresh(); }));
  $$('.tab').forEach(b => b.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const v = $$('.tab').filter(x => x.offsetParent); const i = v.indexOf(b), n = v[(i + (e.key === 'ArrowRight' ? 1 : v.length - 1)) % v.length]; n.focus(); setTab(n.dataset.tab); } }));
  $('#btnCopy').addEventListener('click', () => { state.B = clone(state.A); state.link.illum = false; afterChange(false); toast('Copied every setting of the Test into the Reference.'); });
  $('#btnSwap').addEventListener('click', () => {
    const a = clone(state.A), rb = resolved('B'), b = {};
    for (const sec of ['illum', 'observer', 'tone', 'gamut', 'display']) b[sec] = clone(rb[sec]);
    if (b.illum.kind === 'reference') {      // the Test light must be a real spectrum: keep the derived reference as a light
      try {
        const spd = RD.illuminantSPD(b.illum, data.gridArr, slotData('B')), mx = Math.max(...spd), id = 'ref:' + Date.now().toString(36);
        addLight({ id, name: 'Reference: ' + illumName({ illum: b.illum }), group: 'Derived', v: Float64Array.from(spd, x => x / mx), meta: { note: 'Derived reference light' }, user: false });
        b.illum = Object.assign(clone(a.illum), { kind: 'custom', customId: id });
      } catch (e) { console.error(e); b.illum = clone(a.illum); }
    }
    state.A = b; state.B = a; state.link.illum = false;
    afterChange(false); toast('Swapped Test and Reference.');
  });
  $('#sceneSel').addEventListener('change', e => onSceneSel(e.target.value));
  $$('#viewSeg button').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.v; saveState(); syncToolbar(); repaintStage(); }));
  $$('#splitSeg button').forEach(b => b.addEventListener('click', () => { state.splitDir = b.dataset.d; saveState(); syncToolbar(); if (lastRes.A) paintStage(); }));
  $$('#shiftSeg button').forEach(b => b.addEventListener('click', () => { state.shift.mode = b.dataset.m; saveState(); syncToolbar(); if (lastRes.A) paintStage(); }));
  $('#shiftK').addEventListener('input', e => { state.shift.k = +e.target.value; $('#shiftKv').textContent = '×' + state.shift.k; saveState(); if (lastRes.A) { paintStage(); if (state.ptab === 'vectors') drawPlots(); } });
  $$('#surSeg button').forEach(b => b.addEventListener('click', () => { state.surround = b.dataset.s; saveState(); applySurround(); }));
  $('#chkGamut').addEventListener('change', e => { state.gamutWarn = e.target.checked; afterChange(false); });
  $('#btnSavePng').addEventListener('click', savePng);
  $('#btnSaveCfg').addEventListener('click', saveSettings);
  $('#btnReset').addEventListener('click', () => {
    const d = defaultState(); d.scene = state.scene; d.view = state.view; d.splitDir = state.splitDir; d.surround = state.surround; d.tab = state.tab; d.ptab = state.ptab; d.sweep = state.sweep; d.advanced = state.advanced; d.ex = state.ex;
    state = d; sanitizeState(); syncToolbar(); refreshControls(); sceneChanged(true); toast('Settings reset.');
  });
  $$('#ptabs .ptab').forEach(b => b.addEventListener('click', () => { state.ptab = b.dataset.p; saveState(); drawPlots(); }));
  bindExplorer();
  $('#btnExp').addEventListener('click', e => { e.stopPropagation(); toggleExp(); });
  document.addEventListener('click', e => { const pop = $('#expPop'); if (!pop.hidden && !pop.contains(e.target) && e.target !== $('#btnExp')) toggleExp(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && exOpen) { closeExplorer(); return; } if (e.key === 'Escape') { toggleExp(false); if (state.pickArm) { state.pickArm = false; refreshControls(); } } });
  $('#sweepSel').addEventListener('change', e => { state.sweep = e.target.value; saveState(); renderSweep(); });
  $('#btnRunChecks').addEventListener('click', () => renderChecks(true));
  $$('[data-sweep]').forEach(b => b.addEventListener('click', () => { state.sweep = b.dataset.sweep; setTab('sweep'); }));
  $('#fileCube').addEventListener('change', onCubeFiles);
  $('#fileCam').addEventListener('change', onCameraFile);
  $('#fileCfg').addEventListener('change', onCfgFile);
  const jump = $('#jump'), atPanel = () => scrollY > $('#panel').offsetTop - 300;
  const jumpLabel = () => { jump.textContent = atPanel() ? 'Image ↑' : 'Settings ↓'; };
  jump.addEventListener('click', () => { if (atPanel()) scrollTo({ top: 0, behavior: 'smooth' }); else scrollTo({ top: $('#panel').offsetTop - 8, behavior: 'smooth' }); });
  let jt = null; addEventListener('scroll', () => { if (jt) return; jt = requestAnimationFrame(() => { jt = null; jumpLabel(); }); }, { passive: true });
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(redrawAll, 150); });
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTimeout(redrawAll, 30)); } catch (e) { /* old browser */ }
  new MutationObserver(() => setTimeout(redrawAll, 30)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

async function init() {
  try {
    const r = await fetch('spectral.json');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    data = S.loadData(await r.json());
  } catch (e) {
    console.error(e);
    $('#loading').textContent = location.protocol === 'file:'
      ? 'Browsers do not let a page opened straight from disk read its data files. Serve the docs folder instead, for example with "python3 -m http.server" inside it, and open http://localhost:8000.'
      : 'Could not load the spectral data (' + e.message + '). Reload the page to try again.';
    return;
  }
  buildSpecColors(); drawStrip();
  loadLights(); loadUserCharts();
  loadState(); sanitizeState();
  buildControls(); buildExperiments(); buildAbout(); fillSceneSel(); fillSweepSel();
  bindUI(); bindImporters(); renderLightList(); renderChartList(); renderReports();
  syncToolbar(); refreshControls();
  setTab(state.tab);
  scheduleRender(false);
  ensureCharts().then(() => {
    const before = sceneValue(); sanitizeState(); fillSceneSel(); renderChartList(); refreshControls();
    if (sceneValue() !== before) sceneChanged(false);
  }).catch(e => { console.error(e); toast('The extra colour charts could not be loaded (' + e.message + ').'); });
  try { if (window.claude && typeof claude.use === 'function') dlCap = await claude.use('downloads'); } catch (e) { dlCap = null; }
}
init();
