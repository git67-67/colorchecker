/* ===== Part 7: the large explorer window (spectra, lights, chromaticity, colour shifts, colours) ===== */
let exOpen = false, exOpener = null;
const EX_TABS = [['spectra', 'Spectra'], ['lights', 'Lights'], ['chroma', 'Chromaticity'], ['vectors', 'Colour shifts'], ['colours', 'Colours']];
const OVL_COLS = ['#11998e', '#8e5bd8', '#d6479b', '#9a8f13', '#a0642c', '#6b7a8f'];
const CRI_NAMES = ['Light greyish red', 'Dark greyish yellow', 'Strong yellow green', 'Moderate yellowish green', 'Light bluish green', 'Light blue', 'Light violet', 'Light reddish purple', 'Strong red', 'Strong yellow', 'Strong green', 'Strong blue', 'Light yellowish pink (skin)', 'Moderate olive green (leaf)'];

/* ---------- lights that can be laid over the Test and Reference ---------- */
function ovlCfg(id) {
  const i = String(id).indexOf(':'), k = id.slice(0, i), v = id.slice(i + 1);
  if (k === 'lib') return lightById(v) ? { kind: 'custom', customId: v } : null;
  if (k === 'pre') return data.illuminants[v] ? { kind: 'preset', preset: v } : null;
  if (k === 'bb' && +v > 0) return { kind: 'blackbody', cct: +v };
  if (k === 'dl' && +v > 0) return { kind: 'daylight', cct: +v };
  return null;
}
function ovlName(id) {
  const i = id.indexOf(':'), k = id.slice(0, i), v = id.slice(i + 1);
  return k === 'lib' ? (lightById(v)?.name || v) : k === 'pre' ? 'Illuminant ' + v : k === 'bb' ? `Blackbody ${v} K` : `Daylight ${v} K`;
}
function overlayList() { const L = state.ex.lights; L.overlay = (Array.isArray(L.overlay) ? L.overlay : []).filter(id => typeof id === 'string' && id.includes(':') && ovlCfg(id)).slice(0, 6); return L.overlay; }
function lightMetrics(E) {
  const cmf = (lightMetrics.cmf ||= data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r))), an = S.ILL.analyse(E, cmf, data.grid);
  let cri = null; try { cri = S.ILL.cri(E, (data.tcsArr ||= data.tcs.map(r => Float64Array.from(r))), cmf, data.grid, data.daylight, data.grid); } catch (e) { /* out of range */ }
  return { an, cri };
}

/* ---------- Lights: spectra of several lights, colour rendering indices, numbers ---------- */
function plotLights(box, o = {}) {
  const T = theme(), grid = data.grid, Ls = state.ex.lights, view = (specViews.l ||= { a: 380, b: 780 }), cmf = data.cmfs.cie1931_2.xyz;
  const ents = [
    { name: 'Test', c: T.a, E: RD.illuminantSPD(resolved('A').illum, grid, slotData('A')), w: 2.4 },
    { name: 'Reference', c: T.b, dash: [6, 4], E: RD.illuminantSPD(resolved('B').illum, grid, slotData('B')), w: 2.4 }
  ].concat(overlayList().map((id, i) => ({ name: ovlName(id), c: OVL_COLS[i % OVL_COLS.length], E: RD.illuminantSPD(ovlCfg(id), grid, slotData('A')), w: 1.8 })));
  for (const e of ents) e.m = lightMetrics(e.E);
  const yT = S.ILL.yOf(ents[0].E, cmf, grid);
  for (const e of ents) e.P = Ls.norm === 'Y' ? Float64Array.from(e.E, v => v * yT / S.ILL.yOf(e.E, cmf, grid)) : e.E;
  const ymax = Math.max(1.05, ...ents.map(e => Math.max(...e.P))) * 1.02, showCri = !!Ls.cri && ents.every(e => e.m.cri) || (!!Ls.cri && ents.some(e => e.m.cri));
  // numbers
  const sg = v => (v >= 0 ? '+' : '') + fx(v, 4), dash = '–';
  const rows = ents.map(e => {
    const a = e.m.an, c = e.m.cri, out = Math.abs(a.duv) > 0.0054;
    return h('tr', {}, h('th', {}, h('span', { class: 'sw-dot', style: `background:${e.c}` }), e.name), h('td', { class: 'm' }, Number.isFinite(a.cct) ? Math.round(a.cct) : dash), h('td', { class: 'm' }, sg(a.duv)),
      h('td', { class: 'm' }, fx(a.xy[0], 4)), h('td', { class: 'm' }, fx(a.xy[1], 4)), h('td', { class: 'm' }, fx(a.upvp[0], 4)), h('td', { class: 'm' }, fx(a.upvp[1], 4)),
      h('td', { class: 'm' }, c ? fx(c.Ra, 1) + (out ? '*' : '') : dash), h('td', { class: 'm' }, c ? fx(c.Ri[8], 0) : dash), h('td', { class: 'm' }, c ? fx(c.Ri[12], 0) : dash));
  });
  const tailEl = h('div', { class: 'tailbox' }, h('div', { class: 'scroll-x tall' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Light', 'CCT K', 'Duv', 'x', 'y', 'u′', 'v′', 'Ra', 'R9', 'R13'].map(x => h('th', {}, x)))), h('tbody', {}, rows))),
    h('div', { class: 'hint small' }, 'Scroll or pinch to zoom the wavelength axis, drag to pan. * Ra is only defined within Duv ±0.0054 of the Planckian locus. Indices follow CIE 13.3 (R9 strong red, R13 skin).')); box.append(tailEl);
  const P = plotCanvas(box, 'Spectra of the lights and their colour rendering indices', isBig(o) ? 0 : 420, tailEl), { g, og, w, H } = P;
  const L = 46, R = 12, pw = w - L - R, TOP = 22, nL = ents.length;
  const hS = showCri ? Math.max(90, Math.floor((H - TOP - 56 - 36) * 0.56)) : H - TOP - 44, top2 = TOP + hS + 58, hC = Math.max(60, H - top2 - 34);
  const X = l => L + (l - view.a) / (view.b - view.a) * pw, LOGMIN = -3;
  const YS = v => Ls.log ? TOP + hS - (clamp(Math.log10(Math.max(v, 1e-3)), LOGMIN, 0.1) - LOGMIN) / (0.1 - LOGMIN) * hS : TOP + hS - v / ymax * hS;
  const interp = (arr, l) => { const f = clamp((l - 380) / 5, 0, 80), i = Math.min(79, Math.floor(f)), t = f - i; return arr[i] + (arr[i + 1] - arr[i]) * t; };
  // colour rendering bars: Ra then R1..R14
  const cats = ['Ra'].concat(CRI_NAMES.map((_, i) => 'R' + (i + 1))), slotW = pw / (cats.length + 0.6);
  const gx = gi => L + (gi + (gi > 0 ? 0.6 : 0)) * slotW;
  let lo = 0; for (const e of ents) if (e.m.cri) lo = Math.min(lo, ...e.m.cri.Ri);
  lo = Math.floor(lo / 20) * 20;
  const YC = v => top2 + hC - (v - lo) / (100 - lo + 6) * hC;
  const val = (e, gi) => e.m.cri ? (gi === 0 ? e.m.cri.Ra : e.m.cri.Ri[gi - 1]) : null;
  const draw = () => {
    g.clearRect(0, 0, w, H);
    g.fillStyle = T.ink2; g.textAlign = 'left'; g.fillText(`Light sources, ${Ls.norm === 'Y' ? 'same luminance as the Test light' : 'peak normalised'}${Ls.log ? ', log scale' : ''}`, L, TOP - 8);
    g.strokeStyle = T.line2; g.lineWidth = 1; g.fillStyle = T.ink3; g.textAlign = 'right';
    const yt = Ls.log ? [0.001, 0.01, 0.1, 1] : niceTicks(0, ymax, 5);
    for (const v of yt) { g.beginPath(); g.moveTo(L, YS(v) + .5); g.lineTo(L + pw, YS(v) + .5); g.stroke(); g.fillText(Ls.log ? (v < 1 ? v : '1') : +v.toFixed(2), L - 6, YS(v) + 4); }
    g.textAlign = 'center';
    for (const l of niceTicks(view.a, view.b, Math.max(4, Math.round(pw / 70)))) { g.beginPath(); g.moveTo(X(l) + .5, TOP); g.lineTo(X(l) + .5, TOP + hS); g.stroke(); g.fillText(l, X(l), TOP + hS + 13); }
    g.save(); g.beginPath(); g.rect(L, TOP - 2, pw, hS + 4); g.clip();
    if (Ls.fill) for (let px = 0; px < pw; px++) { const l = view.a + (px + .5) / pw * (view.b - view.a), yy = YS(interp(ents[0].P, l)); g.fillStyle = `rgba(${specRGB(l)},${l >= 400 && l <= 700 ? 0.5 : 0.22})`; g.fillRect(L + px, yy, 1, TOP + hS - yy); }
    for (const e of ents) {
      g.strokeStyle = e.c; g.lineWidth = e.w; g.setLineDash(e.dash || []); g.beginPath(); let st = false;
      for (let i = 0; i < grid.length; i++) { if (grid[i] < view.a - 10 || grid[i] > view.b + 10) continue; const px = X(grid[i]), py = YS(e.P[i]); st ? g.lineTo(px, py) : g.moveTo(px, py); st = true; }
      g.stroke();
    }
    g.restore(); g.setLineDash([]);
    for (let px = 0; px < pw; px++) { g.fillStyle = `rgb(${specRGB(view.a + (px + .5) / pw * (view.b - view.a))})`; g.fillRect(L + px, TOP + hS + 19, 1, 6); }
    g.fillStyle = T.ink3; g.textAlign = 'right'; g.fillText('nm', L + pw, TOP + hS + 38);
    if (view.b - view.a < 399) { g.textAlign = 'left'; g.fillText(`${Math.round(view.a)}–${Math.round(view.b)} nm, double-click to reset`, L, TOP + hS + 38); }
    if (showCri) {
      g.fillStyle = T.ink2; g.textAlign = 'left'; g.fillText('Colour rendering indices against the ideal light of the same CCT (100 = no change)', L, top2 - 8);
      g.strokeStyle = T.line2; g.fillStyle = T.ink3; g.textAlign = 'right';
      for (let v = lo; v <= 100; v += 20) { g.beginPath(); g.moveTo(L, YC(v) + .5); g.lineTo(L + pw, YC(v) + .5); g.stroke(); g.fillText(v, L - 6, YC(v) + 4); }
      g.strokeStyle = T.line; g.beginPath(); g.moveTo(L, YC(0) + .5); g.lineTo(L + pw, YC(0) + .5); g.stroke();
      cats.forEach((cn, gi) => {
        const x0 = gx(gi), bw = Math.max(2, slotW * 0.82 / nL);
        ents.forEach((e, k) => { const v = val(e, gi); if (v == null) return; g.fillStyle = e.c; const y0 = YC(0), y1 = YC(v); g.fillRect(x0 + slotW * 0.09 + k * bw, Math.min(y0, y1), bw - 1, Math.abs(y1 - y0)); if (nL <= 3 && bw > 14) { g.fillStyle = T.ink2; g.textAlign = 'center'; g.fillText(Math.round(v), x0 + slotW * 0.09 + k * bw + bw / 2, (v >= 0 ? y1 - 3 : y1 + 11)); } });
        g.fillStyle = gi === 0 || gi === 9 || gi === 13 ? T.ink : T.ink3; g.textAlign = 'center'; g.fillText(cn, x0 + slotW / 2, top2 + hC + 15);
      });
    }
    P.clearOv();
  };
  const hover = (px, py) => {
    P.clearOv();
    if (showCri && py >= top2 - 6) {
      const gi = Math.floor((px - L) / slotW - (px - L > slotW ? 0.6 : 0));
      if (gi < 0 || gi >= cats.length || px > L + pw) { tip(P.wrap, 0, 0, ''); return; }
      og.fillStyle = T.ink; og.globalAlpha = 0.08; og.fillRect(gx(gi), top2 - 4, slotW, hC + 8); og.globalAlpha = 1;
      tip(P.wrap, px, py, `${cats[gi]}${gi === 0 ? '  general index, mean of R1–R8' : '  ' + CRI_NAMES[gi - 1]}\n` + ents.map(e => `${e.name}  ${val(e, gi) == null ? '–' : fx(val(e, gi), 1)}`).join('\n'));
      return;
    }
    if (px < L || px > L + pw || py > TOP + hS + 26) { tip(P.wrap, 0, 0, ''); return; }
    const lraw = view.a + (px - L) / pw * (view.b - view.a), i = clamp(Math.round((lraw - 380) / 5), 0, 80), l = grid[i], x = X(l);
    og.strokeStyle = T.ink; og.lineWidth = 1; og.beginPath(); og.moveTo(x + .5, TOP - 6); og.lineTo(x + .5, TOP + hS); og.stroke();
    for (const e of ents) { og.fillStyle = e.c; og.strokeStyle = cssVar('--panel'); og.lineWidth = 1.5; og.beginPath(); og.arc(x, YS(e.P[i]), 3.6, 0, 7); og.fill(); og.stroke(); }
    tip(P.wrap, x, py, fmtNm(l) + '\n' + ents.map(e => `${e.name}  ${fx(e.P[i], 3)}`).join('\n'));
  };
  const leave = () => { P.clearOv(); tip(P.wrap, 0, 0, ''); };
  attachXZoom(P.cv, view, { L, pw, ok: py => py < TOP + hS + 26 }, draw, hover, leave);
  draw();
}
const isBig = o => !!(o && o.big);

/* ---------- options ---------- */
const optCheck = (label, obj, key, after, hint) => h('label', { class: 'opt', title: hint || null }, h('input', { type: 'checkbox', checked: !!obj[key], onchange: e => { obj[key] = e.target.checked; saveState(); after(); } }), h('span', {}, label));
const optSelect = (label, obj, key, choices, after) => h('label', { class: 'opt col' }, h('span', {}, label), h('select', { onchange: e => { obj[key] = e.target.value; saveState(); after(); } }, choices.map(([v, t]) => h('option', { value: v, selected: String(v) === String(obj[key]) }, t))));
const optGroup = (title, ...kids) => h('fieldset', { class: 'optgrp' }, h('legend', {}, title), ...kids.flat());

function exOptions(tab) {
  const E = state.ex, plot = () => renderExplorer(true), all = () => renderExplorer(false), out = [];
  if (tab === 'spectra') {
    const sp = E.spec, cube = lastCube;
    out.push(optGroup('Panels', optCheck('Light sources', sp, 'lights', plot), optCheck(cube.transmittance ? 'Transmittance and light through it' : 'Reflectance and reflected light', sp, 'surface', plot), optCheck('Observer curves', sp, 'observer', plot)),
      optGroup('Look', optCheck('Colour under the Test curves', sp, 'fill', plot), optCheck('Log scale for light sources', sp, 'log', plot), optSelect('Light source scaling', sp, 'norm', [['peak', 'Peak = 1'], ['Y', 'Same luminance']], plot)));
    const ch = [['pix', 'Pixel under the inspector']].concat(cube.patches ? cube.patches.map((p, i) => [String(i), `${p.idx + 1} ${cube.names?.[p.idx] || ''}`.trim()]) : []);
    if (!ch.some(c => c[0] === String(sp.sample))) sp.sample = 'pix';
    out.push(optGroup(cube.transmittance ? 'Filter shown' : 'Surface shown', optSelect(cube.patches ? 'Chart patch' : 'Position', sp, 'sample', ch, plot)));
    out.push(h('button', { class: 'btn sm', onclick: () => { specViews.b.a = 380; specViews.b.b = 780; plot(); } }, 'Reset wavelength zoom'));
  } else if (tab === 'lights') {
    const Ls = E.lights, ov = overlayList();
    const sel = h('select', { 'aria-label': 'Add a light to compare', onchange: e => { const v = e.target.value, cur = overlayList(); if (v && !cur.includes(v) && cur.length < 6) { cur.push(v); saveState(); all(); } else if (v && cur.length >= 6) toast('Up to six extra lights.'); } },
      h('option', { value: '' }, 'Add a light…'));
    const byGroup = {}; for (const l of lights) (byGroup[l.group || 'Lights'] ||= []).push(l);
    for (const gname in byGroup) sel.append(h('optgroup', { label: gname }, byGroup[gname].map(l => h('option', { value: 'lib:' + l.id }, l.name))));
    sel.append(h('optgroup', { label: 'Standard illuminants' }, Object.keys(data.illuminants).map(k => h('option', { value: 'pre:' + k }, k))),
      h('optgroup', { label: 'Ideal lights' }, [2700, 3000, 4000, 5000, 6500].map(t => h('option', { value: 'bb:' + t }, `Blackbody ${t} K`)).concat([5000, 6500].map(t => h('option', { value: 'dl:' + t }, `Daylight ${t} K`)))));
    const chips = h('div', { class: 'chips' }, h('span', { class: 'chip' }, h('i', { class: 'sw-dot', style: 'background:var(--a)' }), 'Test'), h('span', { class: 'chip' }, h('i', { class: 'sw-dot', style: 'background:var(--b)' }), 'Reference'),
      ov.map((id, i) => h('span', { class: 'chip' }, h('i', { class: 'sw-dot', style: `background:${OVL_COLS[i % OVL_COLS.length]}` }), ovlName(id), h('button', { class: 'x', 'aria-label': 'Remove ' + ovlName(id), onclick: () => { overlayList().splice(i, 1); saveState(); all(); } }, '×'))));
    out.push(optGroup('Lights shown', chips, h('label', { class: 'opt col' }, h('span', {}, 'Compare with'), sel)),
      optGroup('Look', optCheck('Colour under the Test curve', Ls, 'fill', plot), optCheck('Log scale', Ls, 'log', plot, 'Shows the faint tails of a spectrum'), optSelect('Scaling', Ls, 'norm', [['peak', 'Peak = 1'], ['Y', 'Same luminance']], plot), optCheck('Colour rendering bars', Ls, 'cri', plot)));
    out.push(h('button', { class: 'btn sm', onclick: () => { specViews.l.a = 380; specViews.l.b = 780; plot(); } }, 'Reset wavelength zoom'));
  } else if (tab === 'chroma') {
    const c = chromaOpts();
    out.push(optGroup('Diagram', optSelect('Chromaticity system', c, 'sys', Object.keys(CSYS).map(k => [k, CSYS[k].name]), plot), optSelect('Observer for the spectral locus', c, 'cmf', [['auto', 'Same as the Test observer'], ['cie1931_2', 'CIE 1931, 2°'], ['cie1964_10', 'CIE 1964, 10°'], ['cie2015_2', 'CIE 2015, 2°']], plot),
      optCheck('Colour-filled diagram', c, 'fillDiagram', plot, 'Approximate colours, drawn in sRGB'), optCheck('Grid', c, 'grid', plot)),
    optGroup('Curves', optCheck('Spectral locus', c, 'locus', plot), optCheck('Wavelength labels', c, 'locusLbl', plot), optCheck('Planckian locus', c, 'planck', plot), optCheck('CCT labels', c, 'planckLbl', plot),
      optCheck('Iso-CCT lines', c, 'iso', plot, 'Lines of equal correlated colour temperature'), optCheck('Duv ±0.0054 band', c, 'band', plot, 'Limit of the colour rendering index'), optCheck('Daylight locus (D50–D75)', c, 'daylight', plot)),
    optGroup('Gamuts', ...Object.keys(GAMUT_REFS).map(k => h('label', { class: 'opt' }, h('input', { type: 'checkbox', checked: c.gamutRefs.includes(k), onchange: e => { c.gamutRefs = e.target.checked ? c.gamutRefs.concat(k) : c.gamutRefs.filter(x => x !== k); saveState(); plot(); } }), h('span', {}, GAMUT_REFS[k][0])))),
    optGroup('Colours and lights', optCheck('Colour points', c, 'samples', plot), optCheck('Lines from Test to Reference', c, 'lines', plot), optCheck('Patch numbers', c, 'names', plot), optCheck('Light and display whites', c, 'whites', plot)));
  } else if (tab === 'vectors') {
    const s = E.shift;
    out.push(optGroup('Plot', optCheck('Chroma circles', s, 'circles', plot), optCheck('Patch numbers', s, 'labels', plot)), h('div', { class: 'hint small' }, 'Arrow length is amplified with the slider above the plot.'));
  } else if (tab === 'colours') {
    const c = E.col;
    if (!lastCube.patches) out.push(h('div', { class: 'hint small' }, 'This scene is a photograph, so the view shows how the colour differences are spread over all pixels. Swatch options appear for colour charts.'));
    else out.push(optGroup('Swatches', optSelect('Order', c, 'sort', [['chart', 'Chart order'], ['de', 'Largest difference first']], plot), optSelect('Caption', c, 'label', [['de', 'ΔE00'], ['idx', 'Patch number'], ['name', 'Name']], plot)));
  }
  return out;
}

const EX_PLOT = { spectra: plotSpectra, lights: plotLights, chroma: plotChroma, vectors: plotShifts, colours: plotCompare };
function renderExplorer(plotOnly) {
  if (!exOpen || !lastRes.A) return;
  if (!EX_PLOT[state.ex.tab]) state.ex.tab = 'spectra';
  const tab = state.ex.tab, box = $('#exPlot');
  const act = document.activeElement, inWin = act && $('#exwin').contains(act) && act !== document.body, actKey = inWin ? (act.getAttribute('aria-label') || act.textContent) : null;
  if (!plotOnly) {
    const tabs = $('#exTabs'); tabs.innerHTML = '';
    for (const [k, t] of EX_TABS) tabs.append(h('button', { class: 'ptab', role: 'tab', 'aria-selected': String(k === tab), onclick: () => { state.ex.tab = k; saveState(); renderExplorer(false); } }, t));
    const ob = $('#exOptBody'); ob.innerHTML = ''; ob.append(...exOptions(tab));
    // the controls were rebuilt: put the keyboard focus back on the one that had it
    if (actKey != null && !$('#exwin').contains(document.activeElement)) { const cand = $$('#exTabs button, #exOptBody button, #exOptBody select, #exOptBody input', $('#exwin')).find(x => (x.getAttribute('aria-label') || x.textContent) === actKey) || $('#exTabs [aria-selected="true"]'); if (cand) cand.focus(); }
  }
  const keep = box.scrollTop; box.innerHTML = '';
  try { EX_PLOT[tab](box, { big: true, rerender: () => renderExplorer(false) }); }
  catch (e) { console.error(e); box.append(h('div', { class: 'note' }, 'This view could not be drawn: ' + e.message)); }
  box.scrollTop = keep;
}
const EX_INERT = 'header.top, main, #jump, #expPop, #btnExpand';
function openExplorer(tab, opener) {
  if (!lastRes.A) { toast('Wait for the first render.'); return; }
  if (EX_PLOT[tab]) state.ex.tab = tab;
  saveState();
  exOpener = opener || document.activeElement; exOpen = true;
  $('#exwin').hidden = false; document.body.classList.add('ex-open');
  $$(EX_INERT).forEach(el => el.setAttribute('inert', ''));
  $('#exOpts').open = window.innerWidth >= 780;
  renderExplorer(false);
  $('#exClose').focus();
}
function closeExplorer() {
  if (!exOpen) return;
  exOpen = false; $('#exwin').hidden = true; document.body.classList.remove('ex-open');
  $$(EX_INERT).forEach(el => el.removeAttribute('inert'));
  $('#exPlot').innerHTML = '';
  if (exOpener && exOpener.focus && document.contains(exOpener)) exOpener.focus();
  drawPlots();      // the small plots share the options (system, lights shown) and pick up changes
}
function bindExplorer() {
  $('#btnExpand').addEventListener('click', e => openExplorer(EXPLORER_OF[state.ptab], e.currentTarget));
  $('#exClose').addEventListener('click', closeExplorer);
  $('#exBack').addEventListener('click', closeExplorer);
  $('#exwin').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeExplorer(); return; }
    if (e.key !== 'Tab') return;
    const f = $$('button, select, input, summary, [tabindex="0"]', $('#exwin')).filter(x => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}
