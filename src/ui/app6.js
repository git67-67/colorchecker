/* ===== Part 6: importers, light and chart libraries, the simple "Compare" panel ===== */

/* ---------------------------------------------------------------- reading spectrum files */
class FormatError extends Error {}
function splitCells(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
function toNum(s) {
  if (s == null) return NaN;
  s = String(s).trim();
  if (s === '') return NaN;
  if (/^-?\d+,\d+([eE][+-]?\d+)?$/.test(s)) s = s.replace(',', '.');
  return Number(s);
}
/* Delimited text with optional "# key,value" comment lines (hcri.io and LED Spectrum Lab exports). */
function parseDelimited(text) {
  const meta = {}, rows = []; let sep = null;
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line[0] === '#') {
      const m = line.slice(1).trim(), i = m.search(/[,;\t]/);
      if (i > 0) meta[m.slice(0, i).trim()] = m.slice(i + 1).trim(); else if (m) meta[m] = '';
      continue;
    }
    if (!sep) sep = line.includes('\t') ? '\t' : (line.includes(';') ? ';' : (line.includes(',') ? ',' : /\s/.test(line) ? ' ' : ','));
    rows.push(sep === ' ' ? line.split(/\s+/) : splitCells(line, sep));
  }
  return { meta, rows, sep };
}
const isNumRow = r => r.length > 0 && r.every(c => Number.isFinite(toNum(c)));
const baseName = fname => (fname || 'Imported').replace(/\.[^.]+$/, '').replace(/_+/g, ' ').replace(/\s+raw$/i, '').replace(/\s+/g, ' ').trim();
function fixWavelengths(wl) {
  const max = Math.max(...wl);
  if (max < 10) return wl.map(x => x * 1000);            // micrometres
  if (max > 8000) return wl.map(x => x / 10);            // Ångström
  return wl;
}
const asItem = (name, wl, v, note) => ({ name, wl: Float64Array.from(fixWavelengths(wl)), v: Float64Array.from(v), note });

function parseJsonSpectra(j, fname) {
  const base = baseName(fname), items = [];
  const num = a => Array.isArray(a) && a.length > 2 && a.every(x => Number.isFinite(+x));
  const pick = (o, keys) => { for (const k of keys) if (num(o[k])) return o[k].map(Number); return null; };
  if (j && j.format === 'led-spectrum-lab' && Array.isArray(j.leds)) {            // LED Spectrum Lab library
    let skipped = 0;
    for (const l of j.leds) {
      const sp = l.spectrum;
      if (sp && sp.type === 'measured' && num(sp.values)) items.push(asItem(l.name || base, sp.values.map((_, i) => (sp.start ?? 300) + i * (sp.step || 1)), sp.values.map(Number), 'LED Spectrum Lab, measured spectrum'));
      else skipped++;
    }
    if (!items.length) throw new FormatError('This LED Spectrum Lab file holds only modelled LEDs. Export their spectra from Spectrum Lab as CSV, then import that.');
    return { kind: 'spectra', items, meta: {}, notes: skipped ? [`${skipped} modelled LED(s) skipped (no measured spectrum)`] : [] };
  }
  if (j && Array.isArray(j.points) && j.points.length > 2) return { kind: 'spectra', items: [asItem(j.name || base, j.points.map(p => +p.x), j.points.map(p => +p.y), 'points JSON')], meta: {}, notes: [] };
  const list = Array.isArray(j) ? j : [j];
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    if (Array.isArray(o) === false && Array.isArray(o.data) && o.data.length && o.data[0] && typeof o.data[0] === 'object' && 'wavelength' in o.data[0]) { items.push(asItem(o.name || base, o.data.map(p => +p.wavelength), o.data.map(p => +(p.intensity ?? p.value ?? p.power ?? 0)), 'JSON')); continue; }
    const wl = pick(o, ['wavelengths', 'wavelength', 'wl', 'lambda', 'x', 'nm']), v = pick(o, ['intensities', 'intensity', 'spd', 'values', 'power', 'y', 'spectrum', 'radiance']);
    if (wl && v && wl.length === v.length) items.push(asItem(o.name || base, wl, v, 'JSON'));
  }
  if (!items.length) throw new FormatError('Could not find wavelengths and values in this JSON file.');
  return { kind: 'spectra', items, meta: {}, notes: [] };
}
/* Argyll CGATS (.sp, .ti3 style): SPECTRAL_START_NM, SPECTRAL_END_NM, SPECTRAL_BANDS and a SPEC_xxx data table. */
function parseCgats(text, fname) {
  const kw = k => { const m = text.match(new RegExp('^\\s*' + k + '\\s+"?([^"\\r\\n]+)', 'm')); return m ? m[1].trim() : null; };
  const fm = text.match(/BEGIN_DATA_FORMAT\s+([\s\S]*?)END_DATA_FORMAT/), dm = text.match(/BEGIN_DATA\s+([\s\S]*?)END_DATA(?!_)/);
  if (!fm || !dm) throw new FormatError('Not a readable CGATS spectral file.');
  const fields = fm[1].trim().split(/\s+/), specIdx = fields.map((f, i) => /^SPEC_/i.test(f) ? i : -1).filter(i => i >= 0);
  if (specIdx.length < 3) throw new FormatError('No SPEC_ columns found.');
  const nm = specIdx.map(i => toNum(fields[i].replace(/^SPEC_/i, '')));
  let wl = nm;
  const s = toNum(kw('SPECTRAL_START_NM')), e = toNum(kw('SPECTRAL_END_NM'));
  if (Number.isFinite(s) && Number.isFinite(e) && (nm.some(x => !Number.isFinite(x)) || Math.abs(nm[0] - s) > 1e-6)) wl = specIdx.map((_, i) => s + (e - s) * i / (specIdx.length - 1));
  const idI = fields.findIndex(f => /^(SAMPLE_ID|SAMPLE_NAME|SAMPLE_LOC|ID)$/i.test(f));
  const items = [];
  dm[1].trim().split(/\r?\n/).forEach((line, r) => {
    const c = line.trim().split(/\s+/); if (c.length < fields.length) return;
    items.push(asItem(idI >= 0 ? c[idI].replace(/"/g, '') : baseName(fname) + (r ? ' ' + (r + 1) : ''), wl, specIdx.map(i => +c[i]), 'Argyll CGATS'));
  });
  if (!items.length) throw new FormatError('No data rows in the CGATS file.');
  return { kind: 'spectra', items, meta: {}, notes: [] };
}
/* Any delimited text. Returns { kind: 'spectra', items:[{name, wl, v}], meta, notes, valueName } or { kind: 'report', metrics } */
function parseSpectraText(text, fname) {
  const t = text.trim();
  if (!t) throw new FormatError('The file is empty.');
  if (t[0] === '{' || t[0] === '[') { try { return parseJsonSpectra(JSON.parse(t), fname); } catch (e) { if (e instanceof FormatError) throw e; } }
  if (/BEGIN_DATA_FORMAT/.test(t)) return parseCgats(t, fname);
  const P = parseDelimited(t), base = baseName(fname);
  let rows = P.rows;
  if (!rows.length) throw new FormatError('No data rows found.');
  let header = null;
  if (!isNumRow(rows[0]) && !(rows[0].slice(1).length > 7 && isNumRow(rows[0].slice(1)))) { header = rows[0]; rows = rows.slice(1); }
  // hcri.io report: Quantity, Value, Unit
  if (header && /^quantity$/i.test(header[0]) && /^value$/i.test(header[1] || '')) {
    return { kind: 'report', metrics: rows.map(r => [r[0].replace(/^"|"$/g, ''), r[1], r[2] || '']), name: (rows.find(r => /^source$/i.test(r[0])) || [])[1] || base };
  }
  if (!rows.length) throw new FormatError('No data rows found.');
  const notes = [];
  // long table: one row per (id, wavelength)
  if (header && header.length >= 3) {
    const wi = header.findIndex(c => /wave|lambda|^nm$|\(nm\)/i.test(c));
    if (wi >= 0) {
      const textCols = header.map((_, i) => i).filter(i => i !== wi && rows.slice(0, 50).every(r => r[i] !== '' && !Number.isFinite(toNum(r[i]))));
      if (textCols.length) {
        const gi = textCols[0], ni = textCols.find(i => i !== gi && /name|label|title/i.test(header[i])) ?? gi;
        const numCols = header.map((_, i) => i).filter(i => i !== wi && !textCols.includes(i));
        let vi = numCols.find(i => /^(transmission|transmittance|reflectance|reflectivity|value|intensity|power|spd|radiance|irradiance)$/i.test(header[i].trim()));
        let div = 1;
        if (vi == null) { vi = numCols.find(i => /percent|%/i.test(header[i])); if (vi != null) div = 100; }
        if (vi == null) vi = numCols[numCols.length - 1];
        if (vi == null) throw new FormatError('Found wavelengths and ids but no value column.');
        const groups = new Map();
        for (const r of rows) {
          const x = toNum(r[wi]), y = toNum(r[vi]) / div; if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          let g = groups.get(r[gi]); if (!g) { g = { name: r[ni], wl: [], v: [] }; groups.set(r[gi], g); }
          g.wl.push(x); g.v.push(y);
        }
        const items = [...groups.values()].filter(g => g.wl.length > 2).map(g => asItem(g.name, g.wl, g.v, header[vi]));
        if (!items.length) throw new FormatError('No spectra found in the table.');
        return { kind: 'spectra', items, meta: P.meta, notes: [`long table: ${items.length} spectra, values from column "${header[vi]}"`], valueName: header[vi] };
      }
    }
  }
  // wavelengths across the top, one spectrum per row
  const topNum = header ? header.slice(1) : rows[0].slice(1);
  if (header && topNum.length > 7 && isNumRow(topNum) && toNum(topNum[topNum.length - 1]) > toNum(topNum[0])) {
    const wl = topNum.map(toNum), items = [];
    rows.forEach((r, i) => { const v = r.slice(1).map(toNum); if (v.length === wl.length && v.every(Number.isFinite)) items.push(asItem(r[0] || base + ' ' + (i + 1), wl, v, 'rows')); });
    if (items.length) return { kind: 'spectra', items, meta: P.meta, notes: ['one spectrum per row'] };
  }
  // wavelengths down the first column, one spectrum per further column
  const num = rows.filter(r => r.length >= 2 && Number.isFinite(toNum(r[0])));
  if (num.length < 3) throw new FormatError('Could not find numeric wavelength and value columns. Expected two columns (wavelength, value), a table with one column per spectrum, or a long table with wavelength, id and value columns.');
  const nc = Math.max(...num.map(r => r.length)), items = [];
  const wl = num.map(r => toNum(r[0]));
  for (let c = 1; c < nc; c++) {
    const v = num.map(r => toNum(r[c])), ok = v.filter(Number.isFinite).length;
    if (ok < num.length * 0.9) continue;
    const idx = v.map((x, i) => i).filter(i => Number.isFinite(v[i]));
    items.push(asItem(nc === 2 ? (P.meta.name || P.meta.Name || P.meta.Model && base || base) : (header && header[c]) || base + ' ' + c, idx.map(i => wl[i]), idx.map(i => v[i]), header ? header[c] : 'column ' + (c + 1)));
  }
  if (!items.length) throw new FormatError('No usable value columns.');
  return { kind: 'spectra', items, meta: P.meta, notes: nc === 2 ? [] : [`${items.length} spectra, one per column`] };
}

/* ---------------------------------------------------------------- importing lights */
const reports = [];                  // hcri.io style measurement reports (metrics only)
let lightCounter = 0;
function lightOpts() { return { interp: $('#lgInterp').value, lo: $('#lgOut').value, hi: $('#lgOut').value }; }
function coverNote(item, o) {
  const lo = item.wl[0], hi = item.wl[item.wl.length - 1], bits = [];
  if (lo > 385) bits.push(`below ${Math.round(lo)} nm`);
  if (hi < 775) bits.push(`above ${Math.round(hi)} nm`);
  const step = (hi - lo) / (item.wl.length - 1), irregular = item.wl.some((x, i) => i && Math.abs(x - item.wl[i - 1] - step) > 0.2 * step);
  const how = { zero: 'set to zero', hold: 'held at the end value', trend: 'continued along the end slope' }[o.lo];
  return `${Math.round(lo)}–${Math.round(hi)} nm, ${irregular ? 'irregular spacing' : fx(step, step % 1 ? 2 : 0) + ' nm'}` + (bits.length ? `; ${bits.join(' and ')} ${how}` : '');
}
function makeLight(item, o) {
  const v = SI.resample2(item.wl, item.v, data.gridArr, o);
  let mx = 0; for (let i = 0; i < v.length; i++) { if (!(v[i] > 0)) v[i] = 0; if (v[i] > mx) mx = v[i]; }
  if (!(mx > 0)) throw new FormatError(`"${item.name}": no light between 380 and 780 nm. Is the first column in nm?`);
  for (let i = 0; i < v.length; i++) v[i] /= mx;
  return { id: 'user:' + Date.now().toString(36) + (++lightCounter), name: item.name, group: 'Your lights', v, meta: { cover: coverNote(item, o), note: item.note }, user: true };
}
async function importLights(files, targetSlot = 'A') {
  const msgs = []; let first = null;
  for (const f of files) {
    try { await importLightText(await f.text(), f.name, msgs, e => { first = first || e; }, targetSlot); }
    catch (e) { msgs.push({ err: true, text: `${f.name}: ${e.message}` }); }
  }
  showLightMessages(msgs);
  if (first) {
    const il = state[targetSlot].illum; il.kind = 'custom'; il.customId = first.id;
    if (targetSlot === 'B') state.link.illum = false;
    state.active = state.advanced ? targetSlot : 'A';
    saveLights(); afterChange(false); renderLightList();
    if (state.tab !== 'render') setTab('render');
  } else { renderLightList(); renderReports(); }
}
async function importLightText(text, fname, msgs, onFirst) {
  const r = parseSpectraText(text, fname);
  if (r.kind === 'report') {
    reports.unshift(r); renderReports();
    msgs.push({ text: `${fname}: measurement report with ${r.metrics.length} values and no spectrum. It cannot light a scene. Import the raw spectrum from the same measurement; the report values are listed below for comparison.` });
    return;
  }
  const o = lightOpts();
  for (const it of r.items) {
    const e = makeLight(it, o);
    addLight(e); onFirst(e);
    const m = lightMetrics(e.v);
    msgs.push({ text: `${e.name}: ${e.meta.cover}. xy ${fx(m.an.xy[0], 4)}, ${fx(m.an.xy[1], 4)} · ${Math.round(m.an.cct)} K · Duv ${fx(m.an.duv, 4)}` + (m.cri ? ` · CRI Ra ${fx(m.cri.Ra, 1)}` : '') });
    if (r.items.length > 60) { /* long libraries: keep the message list short */ }
  }
}
function lightMetrics(v) {
  const cmf = data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), an = S.ILL.analyse(v, cmf, data.gridArr);
  let cri = null; try { cri = S.ILL.cri(v, (data.tcsArr ||= data.tcs.map(r => Float64Array.from(r))), cmf, data.gridArr, data.daylight, data.gridArr); } catch (e) { /* outside the CRI range */ }
  return { an, cri };
}
function showLightMessages(msgs) {
  const box = $('#lightStatus'); box.innerHTML = '';
  const shown = msgs.slice(0, 6);
  for (const m of shown) box.append(h('div', { class: m.err ? 'err' : '' }, m.text));
  if (msgs.length > shown.length) box.append(h('div', {}, `… and ${msgs.length - shown.length} more.`));
  box.classList.toggle('err', msgs.some(m => m.err) && !msgs.some(m => !m.err));
}
function renderLightList() {
  const box = $('#lightList'); if (!box) return;
  box.innerHTML = '';
  const mine = lights.filter(l => l.user);
  if (!mine.length) { box.append(h('div', { class: 'hint', style: 'color:var(--ink-3)' }, 'No imported lights yet. Imported lights are kept in this browser.')); return; }
  const shown = mine.slice(0, 40);
  for (const l of shown) {
    const m = lightMetrics(l.v);
    box.append(h('div', { class: 'lrow' },
      h('span', { class: 'ln', title: l.meta?.cover || '' }, l.name), h('span', { class: 'lm' }, `${Math.round(m.an.cct)} K · Duv ${fx(m.an.duv, 4)}`),
      h('button', { class: 'btn sm', onclick: () => { state.A.illum.kind = 'custom'; state.A.illum.customId = l.id; afterChange(false); toast('Test light: ' + l.name); } }, 'Test'),
      h('button', { class: 'btn sm', onclick: () => { state.B.illum.kind = 'custom'; state.B.illum.customId = l.id; state.link.illum = false; afterChange(false); toast('Reference light: ' + l.name); } }, 'Reference'),
      h('button', { class: 'btn sm', 'aria-label': 'Remove ' + l.name, onclick: () => { removeLight(l.id); if (state.A.illum.customId === l.id) state.A.illum.customId = DEFAULT_TEST; if (state.B.illum.customId === l.id) state.B.illum.customId = DEFAULT_TEST; afterChange(false); renderLightList(); } }, '✕')));
  }
  if (mine.length > shown.length) box.append(h('div', { class: 'hint', style: 'color:var(--ink-3)' }, `… and ${mine.length - shown.length} more. They are all in the light lists.`));
}
function renderReports() {
  const box = $('#reportBox'); if (!box) return;
  box.innerHTML = '';
  if (!reports.length) return;
  const keys = ['x (2 deg)', 'y (2 deg)', 'CCT', 'Duv', 'CRI Ra', 'CRI R9', 'TM-30 Rf', 'TM-30 Rg', 'TM-30 Rf,skin', 'LER'];
  for (const r of reports.slice(0, 3)) {
    const get = k => r.metrics.find(m => m[0] === k);
    const tbl = h('table', { class: 't' }, h('tbody', {}, keys.map(get).filter(Boolean).map(m => { const v = toNum(m[1]); return h('tr', {}, h('th', {}, m[0]), h('td', { class: 'm' }, Number.isFinite(v) ? (Math.abs(v) < 1 ? v.toFixed(4) : v.toFixed(1)) + (m[2] ? ' ' + m[2] : '') : m[1])); })));
    box.append(h('div', { class: 'sub', style: 'margin-top:10px' }, 'Report: ' + r.name), h('div', { class: 'scroll-x' }, tbl));
  }
}

/* ---------------------------------------------------------------- importing colour charts and gel libraries */
let chartCounter = 0;
const CHARTS_KEY = 'colorchecker-charts';
function saveUserCharts() {
  try { localStorage.setItem(CHARTS_KEY, JSON.stringify(userCharts.map(c => ({ id: c.id, label: c.label, group: c.group, kind: c.kind, cols: c.cols, names: c.names, src: c.src, note: c.note, r: c.r.map(a => Array.from(a, x => +x.toPrecision(4))) })))); }
  catch (e) { toast('This chart is too large to keep in the browser. It stays until you reload.'); }
}
function loadUserCharts() {
  try {
    const raw = localStorage.getItem(CHARTS_KEY); if (!raw) return;
    for (const c of JSON.parse(raw)) if (c.r && c.r[0] && c.r[0].length === data.gridArr.length) { userCharts.push(Object.assign(c, { order: 'row', r: c.r.map(a => Float64Array.from(a)) })); chartCounter = Math.max(chartCounter, +String(c.id).replace(/\D/g, '') || 0); }
  } catch (e) { /* ignore */ }
}
function autoCols(n) { return n <= 24 ? (n === 24 ? 6 : n === 14 ? 7 : Math.min(n, 6)) : clamp(Math.round(Math.sqrt(n * 1.5)), 4, 24); }
async function importChart(files) {
  const box = $('#chartStatus'); box.innerHTML = ''; box.classList.remove('err');
  const f = files[0]; if (!f) return;
  try {
    const r = parseSpectraText(await f.text(), f.name);
    if (r.kind !== 'spectra') throw new FormatError('This looks like a measurement report, not a table of spectra.');
    const o = { interp: $('#chInterp').value, lo: $('#chOut').value, hi: $('#chOut').value };
    let mx = 0; for (const it of r.items) for (const x of it.v) if (x > mx) mx = x;
    const pct = mx > 1.5, scale = pct ? 100 : 1;
    let kind = $('#chKind').value;
    if (kind === 'auto') kind = /transmi/i.test((r.valueName || '') + ' ' + f.name) || /filter|gel|rosco|apollo/i.test(f.name) ? 'transmittance' : 'reflectance';
    const spectra = r.items.map(it => { const v = SI.resample2(it.wl, it.v.map(x => x / scale), data.gridArr, o); for (let i = 0; i < v.length; i++) v[i] = clamp(v[i], 0, 1.5); return v; });
    const cols = Number($('#chCols').value) > 0 ? Number($('#chCols').value) : autoCols(spectra.length);
    const first = r.items[0], cov = coverNote(first, o);
    const chart = { id: 'uc:' + (++chartCounter), label: baseName(f.name) + ` (${spectra.length})`, group: 'Your charts', kind, cols, order: 'row', names: r.items.map(i => i.name), r: spectra, src: 'imported from ' + f.name, note: `Imported; first spectrum ${cov}.` };
    userCharts.push(chart); saveUserCharts();
    state.scene.key = 'chart'; state.scene.chart = chart.id;
    fillSceneSel(); renderChartList(); sceneChanged(true);
    box.append(h('div', {}, `${spectra.length} ${kind === 'transmittance' ? 'transmittance' : 'reflectance'} spectra in ${cols} columns` + (pct ? ', percent values divided by 100' : '') + `. First: ${cov}.`));
    for (const n of r.notes) box.append(h('div', {}, n));
    setTab('render');
  } catch (e) { box.classList.add('err'); box.append(h('div', {}, `${f.name}: ${e.message}`)); }
}
function renderChartList() {
  const box = $('#chartList'); if (!box) return; box.innerHTML = '';
  if (!userCharts.length) { box.append(h('div', { class: 'hint', style: 'color:var(--ink-3)' }, 'No imported charts yet.')); return; }
  for (const c of userCharts) box.append(h('div', { class: 'lrow' }, h('span', { class: 'ln' }, c.label), h('span', { class: 'lm' }, c.kind),
    h('button', { class: 'btn sm', onclick: () => { state.scene.key = 'chart'; state.scene.chart = c.id; fillSceneSel(); sceneChanged(true); setTab('render'); } }, 'Show'),
    h('button', { class: 'btn sm', 'aria-label': 'Remove ' + c.label, onclick: () => { userCharts.splice(userCharts.indexOf(c), 1); saveUserCharts(); if (state.scene.chart === c.id) state.scene.chart = 'cc:ohta'; fillSceneSel(); renderChartList(); sceneChanged(true); } }, '✕')));
}

/* ---------------------------------------------------------------- the simple Compare panel */
const presetGroups = () => { const g = {}; for (const k in data.illuminants) (g[data.illuminants[k].group] ||= []).push([k, data.illuminants[k].name]); return g; };
function lightGroups(withRadiators = true) {
  const out = [], by = {};
  for (const l of lights) (by[l.group] ||= []).push(['lib:' + l.id, l.name]);
  for (const grp of ['Your lights', 'Example LEDs']) if (by[grp]) out.push({ label: grp, options: by[grp] });
  for (const [label, opts] of Object.entries(presetGroups())) out.push({ label, options: opts.map(([k, n]) => ['preset:' + k, n]) });
  if (withRadiators) out.push({ label: 'Ideal radiators', options: [['blackbody', 'Blackbody (choose a temperature)'], ['daylight', 'Daylight, CIE D series (choose a temperature)'], ['gauss', 'Custom LED (sum of Gaussians, in Advanced)']] });
  return out;
}
function choiceOf(il) { return il.kind === 'custom' ? 'lib:' + il.customId : il.kind === 'preset' ? 'preset:' + il.preset : il.kind; }
function applyChoice(il, v) {
  if (v.startsWith('lib:')) { il.kind = 'custom'; il.customId = v.slice(4); }
  else if (v.startsWith('preset:')) { il.kind = 'preset'; il.preset = v.slice(7); }
  else { il.kind = v; if (v === 'daylight') il.cct = Math.max(4000, il.cct); }
}
const testChoice = () => choiceOf(state.A.illum);
const refChoice = () => state.B.illum.kind === 'reference' ? 'ref-' + state.B.illum.family : choiceOf(state.B.illum);
function setRefChoice(v) {
  state.link.illum = false;
  const il = state.B.illum;
  if (v.startsWith('ref-')) { il.kind = 'reference'; il.family = v.slice(4); } else applyChoice(il, v);
}
const refGroups = () => [{ label: 'Ideal reference for the Test light', options: [['ref-auto', 'Ideal, same CCT (blackbody or daylight)'], ['ref-blackbody', 'Ideal, same CCT: always blackbody'], ['ref-daylight', 'Ideal, same CCT: always daylight']] }].concat(lightGroups());
/* common white */
const commonChoice = () => { const c = state.common; return c.mode === 'preset' ? 'preset:' + c.preset : c.mode === 'light' ? 'lib:' + c.lightId : c.mode; };
function setCommon(v) {
  const c = state.common;
  if (v.startsWith('preset:')) { c.mode = 'preset'; c.preset = v.slice(7); }
  else if (v.startsWith('lib:')) { c.mode = 'light'; c.lightId = v.slice(4); }
  else c.mode = v;
}
function commonGroups() {
  const out = [{ label: 'The lights being compared', options: [['reference', 'Reference light'], ['test', 'Test light'], ['mean', 'Mean of both lights']] }];
  const mine = lights.filter(l => l.group === 'Your lights').map(l => ['lib:' + l.id, l.name]); if (mine.length) out.push({ label: 'Your lights', options: mine });
  for (const [label, opts] of Object.entries(presetGroups())) out.push({ label: 'Standard: ' + label, options: opts.map(([k, n]) => ['preset:' + k, n]) });
  out.push({ label: 'Ideal radiators', options: [['blackbody', 'Blackbody (choose a temperature)'], ['daylight', 'Daylight, CIE D series (choose a temperature)']] });
  return out;
}
/* how the eye (or camera white balance) treats the light of each image */
function adaptChoice() {
  const o = state.A.observer;
  if (o.mode === 'camera') { const m = o.camera.wb.mode; return m === 'shared' ? 'common' : m === 'preset' ? 'none' : 'own'; }
  if (o.human.cat === 'none' && !o.human.cam16) return 'none';
  return o.human.adaptWhite === 'shared' ? 'common' : 'own';
}
function setAdapt(v) {
  state.link.observer = true;
  const hs = state.A.observer.human, wb = state.A.observer.camera.wb;
  if (v === 'none') { hs.cam16 = false; hs.cat = 'none'; hs.adaptWhite = 'illuminant'; wb.mode = 'preset'; wb.preset = 'D65'; }
  else {
    if (hs.cat === 'none') hs.cat = 'cat16';
    hs.adaptWhite = v === 'common' ? 'shared' : 'illuminant';
    wb.mode = v === 'common' ? 'shared' : 'illuminant';
  }
}
const camPreset = () => { const m = state.A.observer.camera.ccm; return m.mode === 'none' ? 'raw' : (m.mode === 'profile' && m.calib === 'matched') ? 'auto' : 'typical'; };
function setCamPreset(v) {
  const m = state.A.observer.camera.ccm; state.link.observer = true;
  if (v === 'raw') m.mode = 'none'; else { m.mode = 'profile'; m.calib = v === 'auto' ? 'matched' : 'D65'; m.constraint = true; m.train = 'chart'; }
}
const simpleIsCam = () => state.A.observer.mode === 'camera';
const commonShown = () => adaptChoice() === 'common';
function chips(m, extra) {
  const row = h('div', { class: 'chips' });
  const add = (k, v) => row.append(h('span', { class: 'chip' }, h('i', {}, k), v));
  add('CCT', Number.isFinite(m.an.cct) ? Math.round(m.an.cct) + ' K' : '–'); add('Duv', fx(m.an.duv, 4));
  if (m.cri) { add('CRI Ra', fx(m.cri.Ra, 0)); add('R9', fx(m.cri.Ri[8], 0)); }
  return row;
}
D({ sec: 'simple', type: 'select', label: 'Test light', get: testChoice, set: (c, v) => { applyChoice(state.A.illum, v); }, groups: () => lightGroups() });
D({ sec: 'simple', type: 'range', label: 'Test colour temperature', get: () => state.A.illum.cct, set: (c, v) => { state.A.illum.cct = v; }, unit: 'K', min: () => state.A.illum.kind === 'daylight' ? 4000 : 1500, max: () => state.A.illum.kind === 'daylight' ? 25000 : 12000, step: 10, log: true, show: () => ['blackbody', 'daylight'].includes(state.A.illum.kind) });
D({ sec: 'simple', type: 'html', render: (c, node) => {
  node.innerHTML = '';
  node.append(chips(illumMetrics('A')), h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn sm', onclick: () => $('#fileLightQuick').click() }, 'Import LED spectrum…'),
    h('button', { class: 'btn sm', title: 'Spectra, colour rendering bars and numbers of the lights in a large window', onclick: e => openExplorer('lights', e.currentTarget) }, 'Explore lights ⤢'),
    h('span', { class: 'hint', style: 'color:var(--ink-3)' }, 'Import: CSV from hcri.io, Argyll, Spectrum Lab …')));
} });
D({ sec: 'simple', type: 'select', label: 'Reference light', get: refChoice, set: (c, v) => setRefChoice(v), groups: refGroups,
  hint: 'The default is the ideal radiator a colour-rendering metric would use: a blackbody below about 5000 K, daylight above, at the Test light’s colour temperature.' });
D({ sec: 'simple', type: 'range', label: 'Reference colour temperature', get: () => state.B.illum.cct, set: (c, v) => { state.B.illum.cct = v; }, unit: 'K', min: () => state.B.illum.kind === 'daylight' ? 4000 : 1500, max: () => state.B.illum.kind === 'daylight' ? 25000 : 12000, step: 10, log: true, show: () => ['blackbody', 'daylight'].includes(state.B.illum.kind) });
D({ sec: 'simple', type: 'check', label: 'Also match Duv (same chromaticity as the Test light)', get: () => state.B.illum.matchDuv, set: (c, v) => { state.B.illum.matchDuv = v; }, show: () => state.B.illum.kind === 'reference',
  hint: 'Off: the reference sits on the blackbody or daylight locus. On: it is nudged to the exact chromaticity of the Test light.' });
D({ sec: 'simple', type: 'html', render: (c, node) => {
  node.innerHTML = '';
  const m = illumMetrics('B'), cfgB = resolved('B');
  node.append(h('div', { class: 'hint', style: 'color:var(--ink-3);margin-bottom:4px' }, illumName(cfgB)), chips(m));
} });
D({ sec: 'simple', type: 'seg', label: 'The eye is adapted to', get: adaptChoice, set: (c, v) => setAdapt(v), options: [['own', 'Each light'], ['common', 'One common white'], ['none', 'Nothing']] });
D({ sec: 'simple', type: 'html', show: () => !commonShown(), render: (c, node) => { node.innerHTML = ''; node.append(h('div', { class: 'hint', style: 'color:var(--ink-3)' }, adaptChoice() === 'own' ? 'Each image is fully adapted to its own light, as the eye does when you look at one lit scene at a time.' : 'No adaptation at all: shows the raw colour of each light.')); } });
D({ sec: 'simple', type: 'select', label: 'Common white', get: commonChoice, set: (c, v) => setCommon(v), groups: commonGroups, show: commonShown,
  hint: 'Both images are seen together, adapted to this one white. A light that differs from it keeps its colour cast.' });
D({ sec: 'simple', type: 'range', label: 'Common white temperature', global: 'common.cct', unit: 'K', min: 1500, max: 25000, step: 10, log: true, show: () => commonShown() && ['blackbody', 'daylight'].includes(state.common.mode) });
D({ sec: 'simple', type: 'seg', label: 'Observer', get: () => state.A.observer.mode, set: (c, v) => { state.link.observer = true; state.A.observer.mode = v; }, options: [['human', 'Human eye'], ['camera', 'Camera']] });
D({ sec: 'simple', type: 'select', label: 'Camera', get: () => state.A.observer.camera.id, set: (c, v) => { state.link.observer = true; state.A.observer.camera.id = v; state.A.observer.camera.kind = 'auto'; },
  options: () => [['luther', 'Ideal camera (Luther condition)']].concat(Object.entries(data.cameras).map(([k, v]) => [k, v.name]), Object.entries(userCameras).map(([k, v]) => [k, v.name])), show: simpleIsCam });
D({ sec: 'simple', type: 'select', label: 'Camera settings', get: camPreset, set: (c, v) => setCamPreset(v), show: simpleIsCam,
  options: [['typical', 'Typical: auto white balance, daylight colour profile'], ['auto', 'Auto: profile made for each light'], ['raw', 'No colour profile (raw camera colours)']],
  hint: 'Exposure is automatic. The white balance follows "The eye is adapted to" above.' });
D({ sec: 'simple', type: 'html', render: (c, node) => {
  node.innerHTML = '';
  node.append(h('button', { class: 'btn', style: 'width:100%', onclick: () => { state.advanced = !state.advanced; if (!state.advanced) { state.active = 'A'; if (['sweep', 'checks'].includes(state.tab)) state.tab = 'render'; } saveState(); refreshControls(); setTab(state.tab); } }, state.advanced ? 'Hide advanced settings' : 'Show advanced settings'));
} });

/* quick import button */
function bindImporters() {
  $('#fileLightQuick').addEventListener('change', async e => { const f = Array.from(e.target.files); e.target.value = ''; if (f.length) { await importLights(f, 'A'); const m = $('#lightStatus').textContent; toast(m ? m.slice(0, 120) : 'Imported'); } });
  $('#fileLights').addEventListener('change', async e => { const f = Array.from(e.target.files); e.target.value = ''; if (f.length) await importLights(f, 'A'); });
  $('#btnPasteLight').addEventListener('click', async () => {
    const t = $('#pasteLight').value; if (!t.trim()) { showLightMessages([{ err: true, text: 'Paste wavelength, intensity rows first.' }]); return; }
    await importLights([new File([t], 'Pasted spectrum.csv')], 'A');
  });
  $('#fileChart').addEventListener('change', e => { const f = Array.from(e.target.files); e.target.value = ''; importChart(f); });
}
