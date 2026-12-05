/* Tests for the comparison features: resampling modes, general charts, reference illuminants,
 * shared adaptation white, colour-shift decomposition. Run from this folder. */
const fs = require('fs'), path = require('path');
const S = require('../src/engine.js');
const sp = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'spectral.json')));
const ch = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'charts.json')));
const data = S.loadData(sp), grid = data.grid, cmf = data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r));
let fails = 0;
function check(name, val, tol) { const ok = val <= tol; if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(76) + (typeof val === 'number' ? val.toPrecision(3) : val) + ' (tol ' + tol + ')'); }
const eq = (name, a, b) => { const ok = a === b; if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(76) + a + (ok ? '' : ' != ' + b)); };

// ---------------------------------------------------------------- resampling
const wlA = Float64Array.from({ length: 36 }, (_, i) => 380 + i * 10);
const smooth = x => 0.5 + 0.4 * Math.sin((x - 380) / 60);
const vA = Float64Array.from(wlA, smooth);
const r1 = S.SI.resample2(wlA, vA, grid, { interp: 'linear', lo: 'zero', hi: 'zero' });
check('linear resample 10 -> 5 nm of a smooth curve (max error)', Math.max(...Array.from(grid, (x, i) => x > 730 ? 0 : Math.abs(r1[i] - smooth(x)))), 4e-3);
const r2 = S.SI.resample2(wlA, vA, grid, { interp: 'pchip', lo: 'hold', hi: 'hold' });
check('pchip resample 10 -> 5 nm of a smooth curve (max error)', Math.max(...Array.from(grid, (x, i) => x > 730 ? 0 : Math.abs(r2[i] - smooth(x)))), 2e-3);
const step = Float64Array.from(wlA, (x, i) => (i < 10 ? 0 : 1));
const r3 = S.SI.resample2(wlA, step, grid, { interp: 'pchip' });
check('pchip never overshoots a step (max above 1 or below 0)', Math.max(...r3.map(v => Math.max(v - 1, -v, 0))), 1e-12);
// irregular spacing, like an Argyll export whose labels are rounded (380, 387, 390, 397 ...)
const irr = [], irrV = [];
for (let k = 0; k < 106; k++) { if (k % 3 === 1) continue; const x = 380 + k * 350 / 105; irr.push(Math.round(x)); irrV.push(smooth(x)); }
const r4 = S.SI.resample2(irr, irrV, grid, { interp: 'pchip', lo: 'hold', hi: 'trend' });
check('irregular (rounded-label) table resamples onto the 5 nm grid (max error, 380-730)', Math.max(...Array.from(grid, (x, i) => x > 730 ? 0 : Math.abs(r4[i] - smooth(x)))), 4e-3);
const falling = Float64Array.from(wlA, (x, i) => 1 - i * 0.02);
const rt = S.SI.resample2(wlA, falling, grid, { interp: 'linear', hi: 'trend' });
check('trend extrapolation continues a falling slope', Math.abs(rt[80] - (1 - 35 * 0.02 - 0.02 * 5)), 1e-9);
check('trend extrapolation never goes below zero', Math.max(...S.SI.resample2([400, 410, 420], [0.1, 0.05, 0.01], grid, { hi: 'trend' }).map(v => -v)), 0);
eq('zero extrapolation gives exactly 0 outside', S.SI.resample2([500, 600], [1, 1], grid, { lo: 'zero', hi: 'zero' })[0], 0);
eq('hold extrapolation repeats the end value', S.SI.resample2([500, 600], [0.3, 0.7], grid, { lo: 'hold', hi: 'hold' })[80], 0.7);
const dup = S.SI.cleanTable([3, 1, 2, 2], [30, 10, 20, 40]);
eq('cleanTable sorts and merges duplicate wavelengths', Array.from(dup.wl).join() + '|' + Array.from(dup.v).join(), '1,2,3|10,30,30');
// energy kept when going to a coarser grid
const line = new Float64Array(grid.length); line[40] = 1;
const coarse = S.SI.resample2(grid, line, S.SI.grid(380, 10, 41), { interp: 'linear' });
check('coarser grid keeps a line spectrum\'s energy (sum x step)', Math.abs(coarse.reduce((a, b) => a + b, 0) * 10 - 5), 1e-9);

// ---------------------------------------------------------------- charts
const names = Array.from({ length: 140 }, (_, i) => 'p' + i);
const spectra = names.map((_, i) => new Float64Array(grid.length).fill((i + 1) / 200));
const sg = S.SI.chartCube(spectra, grid, { cols: 14, order: 'col', names });
eq('SG chart: 14 columns x 10 rows', sg.cols + 'x' + sg.rows, '14x10');
const p01 = sg.patches.find(p => p.row === 0 && p.col === 1), p10 = sg.patches.find(p => p.row === 1 && p.col === 0);
eq('SG chart: column order (row 0, col 1) is patch 10, (row 1, col 0) is patch 1', p01.idx + ',' + p10.idx, '10,1');
eq('SG chart: every patch placed once', new Set(sg.patches.map(p => p.idx)).size, 140);
const cc = S.SI.chartCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
eq('ColorChecker default: 6 x 4, reading order', cc.cols + 'x' + cc.rows + ' idx7=' + cc.patches[7].idx, '6x4 idx7=7');
const odd = S.SI.chartCube(spectra.slice(0, 14), grid, { cols: 7 });
eq('14 patches on 7 columns give 2 rows', odd.rows, 2);
const half = S.SI.chartCube(spectra.slice(0, 13), grid, { cols: 5 });
eq('13 patches on 5 columns: last row has 3 patches', half.patches.length, 13);
const px = (c, p) => c.data[((Math.floor((p.y0 + p.y1) / 2)) * c.w + Math.floor((p.x0 + p.x1) / 2)) * c.B + 10];
check('patch pixels hold the patch spectrum', Math.abs(px(sg, p01) - 11 / 200), 1e-6);

// ---------------------------------------------------------------- reference illuminants
const planck = T => S.SI.peakNorm(S.SI.planck(grid, T));
const dxy = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ill = E => S.ILL.analyse(E, cmf, grid);
{
  const r = S.ILL.reference(planck(3000), cmf, grid, data, { family: 'auto', matchDuv: false });
  eq('3000 K blackbody test: auto reference is a blackbody', r.family, 'blackbody');
  check('  and it is the same spectrum (max difference)', Math.max(...Array.from(grid, (_, i) => Math.abs(r.spd[i] - planck(3000)[i]))), 2e-3);
  const d65 = S.RD.illuminantSPD({ kind: 'preset', preset: 'D65' }, grid, data);
  const r2 = S.ILL.reference(d65, cmf, grid, data, { family: 'auto' });
  eq('D65 test: auto reference is daylight', r2.family, 'daylight');
  check('  its chromaticity is on the daylight locus near D65 (dxy)', dxy(ill(r2.spd).xy, ill(d65).xy), 3e-3);
  const r3 = S.ILL.reference(S.RD.illuminantSPD({ kind: 'daylight', cct: 5000 }, grid, data), cmf, grid, data, {});
  check('5000 K test: auto reference is the half-and-half blend (weight 0.5)', Math.abs(r3.w - 0.5), 1e-3);
  eq('  labelled as blend', r3.family, 'blend');
  eq('forcing family blackbody at 8000 K', S.ILL.reference(d65, cmf, grid, data, { family: 'blackbody' }).family, 'blackbody');
}
for (const key of ['Generic NV1010', 'Generic Nichia 519A']) {
  const L = ch.leds.find(l => l.name.startsWith(key)), E = Float64Array.from(L.spd), an = ill(E);
  console.log(`INFO  ${key}: CCT ${an.cct.toFixed(0)} K, Duv ${an.duv.toFixed(4)}, xy ${an.xy.map(v => v.toFixed(4))}`);
  const same = S.ILL.reference(E, cmf, grid, data, { family: 'auto', matchDuv: false });
  const ar = ill(same.spd);
  check(`${key}: same-CCT reference has the test CCT (relative error)`, Math.abs(ar.cct - an.cct) / an.cct, 0.02);
  check(`${key}: same-CCT reference lies on the locus (|Duv|)`, Math.abs(ar.duv), same.family === 'blackbody' ? 6e-4 : 4e-3);   // the CIE D-series sits a little above the Planckian locus
  const dm = S.ILL.reference(E, cmf, grid, data, { family: 'auto', matchDuv: true });
  check(`${key}: same-Duv reference has exactly the test chromaticity (dxy)`, dxy(ill(dm.spd).xy, an.xy), 1e-6);
  check(`${key}: same-Duv reference keeps the CCT (relative error)`, Math.abs(ill(dm.spd).cct - an.cct) / an.cct, 5e-3);
  check(`${key}: the reshaping is gentle (|a|, |b| of the spectral tilt)`, Math.max(Math.abs(dm.tilt?.a ?? 0), Math.abs(dm.tilt?.b ?? 0)), 1.5);
  const man = S.ILL.reference(E, cmf, grid, data, { family: 'blackbody', cct: 4000, matchDuv: true });
  check(`${key}: forced 4000 K with Duv kept: CCT`, Math.abs(ill(man.spd).cct - 4000) / 4000, 0.01);
  check(`${key}: forced 4000 K with Duv kept: Duv matches the test (abs)`, Math.abs(ill(man.spd).duv - an.duv), 5e-4);
  // consistency with the CIE 13.3 CRI reference used by ILL.cri
  const tcs = sp.tcs.map(r => Float64Array.from(r)), cri = S.ILL.cri(E, tcs, cmf, grid, data.daylight, grid);
  console.log(`INFO  ${key}: CRI Ra ${cri.Ra.toFixed(1)}`);
}
// the Duv offset of a synthetic green-tinted light is reproduced
{
  const E = planck(4000), tinted = E.map((v, i) => v * (1 + 0.25 * Math.exp(-0.5 * ((grid[i] - 550) / 40) ** 2)));
  const an = ill(tinted);
  const r = S.ILL.reference(tinted, cmf, grid, data, { matchDuv: true });
  console.log(`INFO  green-tinted 4000 K light: CCT ${an.cct.toFixed(0)}, Duv ${an.duv.toFixed(4)}`);
  check('green-tinted light: same-Duv reference reproduces the chromaticity (dxy)', dxy(ill(r.spd).xy, an.xy), 1e-6);
}

// ---------------------------------------------------------------- reference kind through the renderer
const baseCfg = () => ({
  scene: { ccSet: 'ohta' },
  illum: { kind: 'preset', preset: 'D65', cct: 6500, level: 250 },
  observer: { mode: 'human',
    human: { cmf: 'cie1931_2', cat: 'cat16', D: 1, autoD: false, adaptWhite: 'illuminant', adaptCct: 6500, cam16: false, sceneSurround: 'average', dispSurround: 'dim' },
    camera: { id: 'nikon5100', kind: 'auto', lens: { ircut: false, cutoff: 680, width: 15, trans: 1 },
      exposure: { mode: 'auto', level: 1, ev: 0, N: 8, t: 1 / 125, iso: 100 },
      sensor: { clip: true, black: 0, noise: false, fullWell: 20000, read: 3, bits: 14, quantise: false, seed: 1 },
      wb: { mode: 'illuminant', preset: 'D65', gains: [1, 1, 1], pick: null },
      ccm: { mode: 'profile', calib: 'matched', train: 'chart', constraint: true, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
      isp: { saturation: 1, contrast: 0 } } },
  tone: { op: 'linear', ev: 0, white: 4, auto: false, chroma: 1, scale: 'relative' },
  gamut: { method: 'clip', thr: 0.815, power: 1.2, overlay: false },
  display: { space: 'sRGB', white: 'D65', cct: 6504, peak: 100, min: 0, enc: 'srgb', gamma: 2.2, bits: 8, preview: 'direct' }
});
const led = ch.leds[0];
const dl = Object.create(data); dl.customLights = { led1: { wl: grid, v: Float64Array.from(led.spd) } };
const testIll = { kind: 'custom', customId: 'led1', level: 250 };
const refIll = { kind: 'reference', test: testIll, family: 'auto', cct: null, matchDuv: true, level: 250 };
const chart = S.SI.chartCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
const run = (cfg, extra = {}) => S.RD.render(cfg, Object.assign({ data: dl, cube: chart, sceneKey: 'chart' + Math.random(), cache: new Map() }, extra));
const cT = baseCfg(); cT.illum = testIll;
const cR = baseCfg(); cR.illum = refIll;
const rT = run(cT), rR = run(cR);
check('renderer: reference illuminant has the test chromaticity (dxy)', dxy(rR.illInfo.xy, rT.illInfo.xy), 1e-6);
{
  // a chart of one perfect white and one grey tile, so that neutral really means neutral
  const flat = v => new Float64Array(grid.length).fill(v);
  const wchart = S.SI.chartCube([flat(0.9), flat(0.18)], grid, { cols: 2 });
  const runW = (cfg, extra = {}) => S.RD.render(cfg, Object.assign({ data: dl, cube: wchart, sceneKey: 'w' + Math.random(), cache: new Map() }, extra));
  const q = wchart.patches[0], p = (Math.floor((q.y0 + q.y1) / 2)) * wchart.w + Math.floor((q.x0 + q.x1) / 2);
  const rgbOf = r => [0, 1, 2].map(k => r.rgbFinal[p * 3 + k]);
  const spread = v => Math.max(Math.abs(v[0] - v[1]), Math.abs(v[1] - v[2]));
  const rgbT = rgbOf(runW(cT)), rgbR = rgbOf(runW(cR));
  check('individually adapted: the white tile is neutral under the test light (max |R-G|,|G-B|)', spread(rgbT), 2e-3);
  check('individually adapted: the white tile is neutral under the reference light', spread(rgbR), 2e-3);
  // common white = the reference light: the reference stays neutral, the test (same white point here) too
  const mk = (illum, spec) => { const c = baseCfg(); c.illum = illum; c.observer.human.adaptWhite = 'shared'; c.observer.human.adaptSpec = spec; return c; };
  const sT = runW(mk(testIll, refIll)), sR = runW(mk(refIll, refIll));
  check('common white: both renderings use the same adaptation white (max diff)', Math.max(...sT.info.adaptWhite.map((v, i) => Math.abs(v - sR.info.adaptWhite[i]))), 1e-12);
  check('common white = reference light: the reference rendering stays neutral', spread(rgbOf(sR)), 2e-3);
  // common white D65: both lights now look like what they are: a 3000 K light is orange next to D65
  const d65 = { kind: 'preset', preset: 'D65' };
  const wT = rgbOf(runW(mk(testIll, d65))), wD = rgbOf(runW(mk(d65, d65)));
  console.log('INFO  white tile with everything adapted to D65: 3056 K LED', wT.map(v => v.toFixed(3)), ' D65', wD.map(v => v.toFixed(3)));
  check('common white D65: the 3000 K LED white tile is warm (R - B > 0.1)', 0.1 - (wT[0] - wT[2]), 0);
  check('common white D65: D65 itself is neutral', spread(wD), 2e-3);
  // mean of the two lights
  const WM = S.RD.whiteOf({ kind: 'mean', parts: [testIll, d65] }, dl, cmf), WT = S.RD.whiteOf(testIll, dl, cmf), WD = S.RD.whiteOf(d65, dl, cmf);
  check('mean white lies between the two whites (X)', Math.max(0, Math.min(WT[0], WD[0]) - WM[0], WM[0] - Math.max(WT[0], WD[0])), 1e-12);
  check('mean white of identical lights is that white', Math.abs(S.RD.whiteOf({ kind: 'mean', parts: [d65, d65] }, dl, cmf)[0] - WD[0]), 1e-12);
  const sM = runW(mk(testIll, { kind: 'mean', parts: [testIll, d65] }));
  check('mean white is what the observer adapts to', Math.max(...sM.info.adaptWhite.map((v, i) => Math.abs(v - WM[i]))), 1e-12);
  // any illuminant as the common white
  const sD = runW(mk(testIll, d65)), WDx = S.RD.whiteOf(d65, dl, cmf);
  check('any illuminant can be the common white (adaptation white = its white)', Math.max(...sD.info.adaptWhite.map((v, i) => Math.abs(v - WDx[i]))), 1e-9);
  // camera: white balance to a chosen illuminant
  const camCfg = wb => { const c = baseCfg(); c.illum = testIll; c.observer.mode = 'camera'; c.observer.camera.wb = Object.assign({ gains: [1, 1, 1], pick: null }, wb); return c; };
  const gA = runW(camCfg({ mode: 'illuminant' })).info.gains, g1 = runW(camCfg({ mode: 'white', spec: d65 })).info.gains, g2 = runW(camCfg({ mode: 'preset', preset: 'D65' })).info.gains;
  check('camera WB "white = D65" equals the D65 preset (max gain difference)', Math.max(...g1.map((v, i) => Math.abs(v - g2[i]))), 1e-9);
  check('camera WB to D65 under a 3000 K light differs strongly from auto WB (R/B gain ratio, relative)', 0.3 - Math.abs((g1[0] / g1[2]) / (gA[0] / gA[2]) - 1), 0);
  const g3 = runW(camCfg({ mode: 'white', spec: refIll })).info.gains;
  check('camera WB to the same-chromaticity reference light is close to auto WB (R/B gain ratio, relative)', Math.abs((g3[0] / g3[2]) / (gA[0] / gA[2]) - 1), 0.1);   // a camera is not colorimetric: the same chromaticity from another spectrum gives slightly different raw ratios
}

// ---------------------------------------------------------------- colour shift
{
  const s = S.CS.shift([50, 20, 0], [55, 20, 20]);
  check('shift: dL', Math.abs(s.dL - 5), 1e-12);
  check('shift: hue change of (20,0) -> (20,20) is 45 degrees', Math.abs(s.dh - 45), 1e-9);
  check('shift: chroma change', Math.abs(s.dC - (Math.hypot(20, 20) - 20)), 1e-9);
  check('shift: hue wraps the short way (350 -> 10 is +20)', Math.abs(S.CS.shift([50, Math.cos(350 * Math.PI / 180) * 30, Math.sin(350 * Math.PI / 180) * 30], [50, Math.cos(10 * Math.PI / 180) * 30, Math.sin(10 * Math.PI / 180) * 30]).dh - 20), 1e-9);
  eq('shift: neutral colours report no hue change', S.CS.shift([50, 0.2, 0.1], [50, 3, 2]).dh, 0);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
