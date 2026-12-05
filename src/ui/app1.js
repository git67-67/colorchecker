/* ===== Part 1: utilities, state, data ===== */
const S = Spectral, SI = S.SI, RD = S.RD, CS = S.CS, HO = S.HO;
const $ = (q, r = document) => r.querySelector(q);
const $$ = (q, r = document) => Array.from(r.querySelectorAll(q));
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const setPath = (o, p, v) => { const ks = p.split('.'), l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; };
const clone = o => JSON.parse(JSON.stringify(o));
const fx = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const clamp = S.clamp;
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
function deepMerge(base, over) {
  if (over == null) return base;
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over;
  const out = { ...base };
  for (const k in over) out[k] = k in base ? deepMerge(base[k], over[k]) : over[k];
  return out;
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/* ---------- defaults ---------- */
const DEFAULT_TEST = 'led:nv1010';
function defaultCfg() {
  return {
    illum: { kind: 'preset', preset: 'D65', cct: 6500, level: 250, peaks: [{ c: 450, w: 22, a: 1 }, { c: 555, w: 110, a: 0.8 }, { c: 625, w: 70, a: 0.5 }], customId: DEFAULT_TEST,
      family: 'auto', matchDuv: false, forceCct: false, refCct: 4000 },
    observer: {
      mode: 'human',
      human: { cmf: 'cie1931_2', cat: 'cat16', D: 1, autoD: false, adaptWhite: 'illuminant', adaptCct: 6500, cam16: false, sceneSurround: 'average', dispSurround: 'dim' },
      camera: {
        id: 'nikon5100', kind: 'auto', lens: { ircut: false, cutoff: 680, width: 12, trans: 1 },
        exposure: { mode: 'auto', level: 1, ev: 0, N: 8, t: 1 / 125, iso: 100 },
        sensor: { clip: true, black: 0, noise: false, fullWell: 20000, read: 3, bits: 14, quantise: false, seed: 1 },
        wb: { mode: 'illuminant', preset: 'D65', gains: [1, 1, 1], pick: null },
        ccm: { mode: 'profile', calib: 'D65', train: 'chart', constraint: true, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
        isp: { saturation: 1, contrast: 0 }
      }
    },
    tone: { op: 'linear', ev: 0, white: 4, auto: false, chroma: 1, scale: 'relative' },
    gamut: { method: 'clip', thr: 0.815, power: 1.2 },
    display: { space: 'sRGB', white: 'native', cct: 6504, wx: 0.3127, wy: 0.329, peak: 100, min: 0, enc: 'srgb', gamma: 2.2, bits: 8, preview: 'direct' }
  };
}
/* Slot A is the Test light, slot B the Reference. By default B is the ideal reference for A. */
function defaultState() {
  const st = {
    scene: { key: 'chart', chart: 'cc:ohta', ccSet: 'ohta', extend: 'hold' },
    A: defaultCfg(), B: defaultCfg(),
    link: { illum: false, observer: true, tone: true, gamut: true, display: true },
    common: { mode: 'reference', preset: 'D65', lightId: DEFAULT_TEST, cct: 6500 },
    advanced: false, active: 'A', view: 'psplit', splitDir: 'v', surround: 'grey', gamutWarn: false, swipe: 0.5, ptab: 'spectra', tab: 'render', sweep: 'illum',
    shift: { mode: 'amp', k: 4 },
    /* options of the large explorer window */
    ex: {
      tab: 'spectra',
      spec: { lights: true, surface: true, observer: true, fill: true, log: false, norm: 'peak', sample: 'pix' },
      lights: { overlay: [], fill: true, log: false, norm: 'peak', cri: true },
      chroma: { sys: 'upvp', cmf: 'auto', locus: true, locusLbl: true, planck: true, planckLbl: true, iso: false, band: false, daylight: false, fillDiagram: false, grid: true, samples: true, lines: true, names: false, whites: true, gamutRefs: [] },
      shift: { circles: true, labels: false },
      col: { sort: 'chart', label: 'de' }
    }
  };
  st.A.illum.kind = 'custom'; st.A.illum.customId = DEFAULT_TEST;
  st.B.illum.kind = 'reference';
  return st;
}
let state = defaultState();
const STORE_KEY = 'colorchecker-v3';
function saveState() {
  try { const s = Object.assign({}, state); localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (e) { /* storage unavailable */ }
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    state = deepMerge(defaultState(), JSON.parse(raw));
  } catch (e) { /* ignore corrupt state */ }
}

/* ---------- light library: example LEDs, the user's imports ---------- */
const lights = [];                 // { id, name, group, v: Float64Array(81), meta, user }
const lightMap = {};               // id -> { wl, v } for the engine
function addLight(e) {
  const i = lights.findIndex(l => l.id === e.id);
  if (i >= 0) lights.splice(i, 1);
  lights.push(e);
  lightMap[e.id] = { wl: data.gridArr, v: e.v };
}
function removeLight(id) {
  const i = lights.findIndex(l => l.id === id);
  if (i >= 0) lights.splice(i, 1);
  delete lightMap[id];
  saveLights();
}
const LIGHTS_KEY = 'colorchecker-lights';
function saveLights() {
  try {
    const list = lights.filter(l => l.user).map(l => ({ id: l.id, name: l.name, group: l.group, v: Array.from(l.v, x => +x.toPrecision(5)), meta: l.meta }));
    localStorage.setItem(LIGHTS_KEY, JSON.stringify(list));
  } catch (e) { /* storage unavailable or full */ }
}
function loadLights() {
  for (const l of data.leds || []) addLight({ id: l.id, name: l.name, group: l.group, v: Float64Array.from(l.spd), meta: { note: l.note }, user: false });
  try {
    const raw = localStorage.getItem(LIGHTS_KEY);
    if (raw) for (const l of JSON.parse(raw)) if (l.v && l.v.length === data.gridArr.length) addLight({ id: l.id, name: l.name, group: l.group || 'My lights', v: Float64Array.from(l.v), meta: l.meta || {}, user: true });
  } catch (e) { /* ignore */ }
}
const lightById = id => lights.find(l => l.id === id);

/* ---------- configuration of a slot ---------- */
/* engine-ready illuminant of a slot; the Reference may be derived from the Test light */
function illumCfgOf(slot) {
  const useA = slot === 'B' && state.link.illum;
  const c = clone(useA ? state.A.illum : state[slot].illum);
  if (c.kind === 'reference') {
    if (slot !== 'B' || useA) { c.kind = 'preset'; return c; }
    const t = clone(state.A.illum); if (t.kind === 'reference') t.kind = 'preset';
    c.test = t; c.cct = c.forceCct ? c.refCct : null;
  }
  return c;
}
/* the white both slots adapt to when "one common white" is chosen */
function commonSpec() {
  const m = state.common.mode;
  if (m === 'test') return illumCfgOf('A');
  if (m === 'reference') return illumCfgOf('B');
  if (m === 'mean') return { kind: 'mean', parts: [illumCfgOf('A'), illumCfgOf('B')] };
  if (m === 'preset') return { kind: 'preset', preset: state.common.preset };
  if (m === 'light') return { kind: 'custom', customId: state.common.lightId };
  return { kind: m, cct: state.common.cct };
}
function resolved(slot) {
  const c = clone(slot === 'A' ? state.A : state.B);
  if (slot === 'B') for (const sec in state.link) if (state.link[sec]) c[sec] = clone(state.A[sec]);
  c.illum = illumCfgOf(slot);
  c.scene = { ccSet: state.scene.ccSet };
  c.gamut.overlay = state.gamutWarn;
  const hs = c.observer.human;
  if (hs.adaptWhite === 'shared') hs.adaptSpec = commonSpec();
  const wb = c.observer.camera.wb;
  if (wb.mode === 'shared') c.observer.camera.wb = Object.assign({}, wb, { mode: 'white', spec: commonSpec() });
  return c;
}

/* ---------- data ---------- */
let data = null;
const userCameras = {};                       // id -> camera
function slotData(slot) {
  const d = Object.create(data);
  d.customLights = lightMap;
  d.cameras = Object.assign({}, data.cameras, userCameras);
  return d;
}
const sceneCubes = new Map();
const sceneJSON = new Map();
let userCube = null;

/* ---------- colour charts ---------- */
let extraCharts = null;                       // charts.json, loaded on demand
const userCharts = [];
let chartsPromise = null;
function ensureCharts() {
  if (extraCharts) return Promise.resolve(extraCharts);
  if (!chartsPromise) chartsPromise = fetch('charts.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(js => {
    extraCharts = js.charts.map(c => ({ id: 'ch:' + c.id, label: c.label, group: c.group, kind: c.kind, cols: c.cols, order: c.order || 'row', names: c.names, src: c.src, note: c.note, r: c.r.map(a => Float64Array.from(a)) }));
    return extraCharts;
  }).catch(e => { chartsPromise = null; throw e; });
  return chartsPromise;
}
function chartCatalog() {
  const out = [];
  for (const [k, v] of Object.entries(data.colorchecker)) out.push({ id: 'cc:' + k, label: v.label, group: 'ColorChecker Classic (24 patches)', kind: 'reflectance', cols: 6, order: 'row', names: v.names, r: v.r.map(a => Float64Array.from(a)), src: 'colour-science' });
  if (extraCharts) out.push(...extraCharts);
  out.push(...userCharts);
  return out;
}
const chartById = id => chartCatalog().find(c => c.id === id);
function sceneList() {
  const l = [], cat = chartCatalog();
  for (const c of cat) if (/^cc:/.test(c.id)) l.push({ value: 'c:' + c.id, label: c.label, group: c.group });
  for (const s of data.scenes) l.push({ value: 's:' + s.key, label: s.name, group: 'Photographs' });
  for (const c of cat) if (!/^cc:/.test(c.id)) l.push({ value: 'c:' + c.id, label: c.label, group: c.group });
  if (!extraCharts) l.push({ value: '', label: 'Loading more charts…', group: 'More charts', disabled: true });
  if (userCube) l.push({ value: 's:user', label: userCube.name, group: 'Your data' });
  return l;
}
const sceneValue = () => state.scene.key === 'chart' ? 'c:' + state.scene.chart : 's:' + state.scene.key;
function sceneValid() {
  if (state.scene.key === 'chart') return !!chartById(state.scene.chart) || (!extraCharts && /^ch:/.test(state.scene.chart));
  return state.scene.key === 'user' ? !!userCube : data.scenes.some(s => s.key === state.scene.key);
}
async function getCube(key, draft) {
  const ext = state.scene.extend === 'hold';
  if (key === 'chart' && /^ch:/.test(state.scene.chart)) await ensureCharts();
  if (key === 'chart' && !chartById(state.scene.chart)) state.scene.chart = 'cc:ohta';
  const id = key === 'chart' ? 'chart|' + state.scene.chart + '|' + (userCharts.length) : key === 'user' ? 'user|' + userCube.id + ext : key + '|' + ext;
  let cube = sceneCubes.get(id);
  if (!cube) {
    if (key === 'chart') {
      const ch = chartById(state.scene.chart);
      cube = SI.chartCube(ch.r, data.grid, { cols: ch.cols, order: ch.order, names: ch.names, name: ch.label, kind: ch.kind });
      cube.names = ch.names; cube.chart = ch;
    } else if (key === 'user') {
      cube = ext ? SI.extendCube(userCube.cube, 380, 780) : userCube.cube;
    } else {
      let js = sceneJSON.get(key);
      if (!js) {
        const info = data.scenes.find(s => s.key === key);
        const r = await fetch(info.file);
        if (!r.ok) throw new Error('Could not load ' + info.file);
        js = await r.json(); sceneJSON.set(key, js);
      }
      cube = SI.cubeFromBasisJSON(js, ext);
      cube.desc = js.desc; cube.credit = js.credit;
    }
    cube.id = id; sceneCubes.set(id, cube);
    if (sceneCubes.size > 8) sceneCubes.delete(sceneCubes.keys().next().value);
  }
  if (!draft) return cube;
  const f = Math.ceil(Math.sqrt(cube.w * cube.h / 42000));
  if (f <= 1) return cube;
  const did = id + '|d' + f;
  let dc = sceneCubes.get(did);
  if (!dc) { dc = SI.downsample(cube, f); dc.id = did; dc.names = cube.names; sceneCubes.set(did, dc); }
  return dc;
}
function thumbCube(cube, targetW = 200) {
  const f = Math.max(1, Math.ceil(cube.w / targetW));
  if (f === 1) return cube;
  const id = cube.id + '|t' + f;
  let dc = sceneCubes.get(id);
  if (!dc) { dc = SI.downsample(cube, f); dc.id = id; dc.names = cube.names; sceneCubes.set(id, dc); }
  return dc;
}
const SCENE_DEFAULTS = {
  chart: { op: 'linear', ev: 0 }, toys: { op: 'linear', ev: 0 }, portrait: { op: 'linear', ev: 0 }, user: { op: 'linear', ev: 0 }
};

/* ---------- labels ---------- */
const FAMILY_NAME = { blackbody: 'Blackbody', daylight: 'Daylight (CIE D)', blend: 'Blackbody and daylight blend' };
let refMemo = null;
/* details of the ideal reference derived from the Test light: spectrum, CCT, family ... */
function referenceInfo(cfgIllum) {
  const key = JSON.stringify(cfgIllum);
  if (refMemo && refMemo.key === key) return refMemo.val;
  const gw = data.gridArr, cmf = data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r));
  const Et = RD.illuminantSPD(cfgIllum.test, gw, slotData('A'));
  const val = S.ILL.reference(Et, cmf, gw, data, cfgIllum);
  refMemo = { key, val };
  return val;
}
function illumName(cfg, slot) {
  const il = cfg.illum;
  if (il.kind === 'blackbody') return `Blackbody ${Math.round(il.cct)} K`;
  if (il.kind === 'daylight') return `Daylight D ${Math.round(il.cct)} K`;
  if (il.kind === 'gauss') return 'Custom LED';
  if (il.kind === 'custom') return lightById(il.customId)?.name || 'Imported spectrum';
  if (il.kind === 'reference') {
    try { const r = referenceInfo(il); return `${FAMILY_NAME[r.family]} ${Math.round(r.cct)} K${r.matched ? ', same Duv' : ''}`; } catch (e) { return 'Ideal reference'; }
  }
  return data.illuminants[il.preset]?.name || il.preset;
}
const CAT_NAME = { none: 'no adaptation', xyz: 'XYZ scaling', vonkries: 'Von Kries', bradford: 'Bradford', cat02: 'CAT02', cat16: 'CAT16' };
function commonName() {
  const c = state.common;
  return ({ test: 'the Test light', reference: 'the Reference light', mean: 'the mean of both lights', preset: data.illuminants[c.preset]?.name || c.preset, light: lightById(c.lightId)?.name || 'a light', blackbody: `blackbody ${Math.round(c.cct)} K`, daylight: `daylight ${Math.round(c.cct)} K` })[c.mode];
}
function observerName(cfg) {
  const o = cfg.observer;
  if (o.mode === 'camera') {
    const cams = Object.assign({ luther: { name: 'Ideal camera' } }, data.cameras, userCameras);
    const wbm = o.camera.wb.mode;
    return (cams[o.camera.id]?.name || o.camera.id) + ' · ' + (wbm === 'illuminant' ? 'auto white balance' : wbm === 'white' ? 'white balance to ' + commonName() : wbm === 'preset' ? 'fixed white balance' : 'white balance ' + wbm);
  }
  const hs = o.human;
  if (hs.cat === 'none' && !hs.cam16) return 'eye, not adapted';
  const how = hs.adaptWhite === 'shared' ? 'adapted to ' + commonName() : hs.adaptWhite === 'illuminant' ? 'adapted to its own light' : hs.adaptWhite === 'grayworld' ? 'adapted to the scene average' : `adapted to ${Math.round(hs.adaptCct)} K`;
  return (hs.cam16 ? 'CIECAM16' : CAT_NAME[hs.cat] || hs.cat) + ', ' + how;
}
function toneName(cfg) { return { linear: 'Linear', reinhard: 'Reinhard', hable: 'Filmic', aces: 'ACES fit' }[cfg.tone.op]; }
const ROLE = { A: 'Test', B: 'Reference' };
function slotLabel(slot) {
  const c = resolved(slot);
  return `${illumName(c, slot)} · ${observerName(c)}`;
}
function slotLabelFull(slot) {
  const c = resolved(slot);
  return `${illumName(c, slot)} · ${observerName(c)} · ${toneName(c)} · ${S.SPACES[c.display.space].name}`;
}
