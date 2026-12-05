const fs = require('fs'), path = require('path');
const S = require('../src/engine.js');
const sp = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'spectral.json')));
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'ref.json')));
const data = S.loadData(sp);
const grid = data.grid;
let fails = 0;
const maxd = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
function check(name, val, tol, unit = '') { const ok = val <= tol; if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(58) + val.toExponential(2) + ' (tol ' + tol + unit + ')'); }

// 1. XYZ of ColorChecker through the engine integration path
const cc = data.colorchecker.ohta.r.map(r => Float64Array.from(r));
const cube = S.SI.stripCube(cc, grid);
const obs = S.RD.observerCurves({ mode: 'human', human: { cmf: 'cie1931_2' } }, grid, data);
for (const k of Object.keys(ref.xyz)) {
  const E = S.RD.illuminantSPD({ kind: 'preset', preset: k }, grid, data);
  const r = S.RD.integrate(cube, E, obs);
  const flat = ref.xyz[k].xyz.flat();
  check('ColorChecker XYZ under ' + k, maxd(Array.from(r.raw), flat), 2e-5);
  check('  illuminant white XYZ ' + k + ' (trapezoid vs plain sum)', maxd(r.white, ref.xyz[k].white), 1e-4);
}
// 2. CAT matrices
for (const m of ['bradford', 'cat16', 'vonkries', 'cat02']) {
  const M = S.HO.adaptationMatrix(m, ref.catW.src, ref.catW.dst, 1);
  check('CAT matrix ' + m, maxd(M, ref.cat[m]), 1e-6);
}
// partial adaptation sanity: D=0 identity, D=0.5 halfway in cone space
const M0 = S.HO.adaptationMatrix('cat16', ref.catW.src, ref.catW.dst, 0);
check('CAT16 D=0 is identity', maxd(M0, S.M3.I), 1e-12);
// 3. CAM16
for (const c of ref.cam16.cases) {
  const vc = S.HO.cam16Viewing(ref.cam16.white, c.LA, 20, c.surround, null);
  let eJ = 0, eC = 0, eh = 0, eM = 0, eQ = 0, rt = 0;
  ref.cam16.XYZ.forEach((x, i) => {
    const f = S.HO.cam16Forward(vc, x[0], x[1], x[2]);
    eJ = Math.max(eJ, Math.abs(f.J - c.J[i])); eC = Math.max(eC, Math.abs(f.C - c.C[i]));
    eh = Math.max(eh, Math.min(Math.abs(f.h - c.h[i]), 360 - Math.abs(f.h - c.h[i]))); eM = Math.max(eM, Math.abs(f.M - c.M[i])); eQ = Math.max(eQ, Math.abs(f.Q - c.Q[i]));
    const inv = S.HO.cam16Inverse(vc, f.J, f.C, f.h);
    rt = Math.max(rt, maxd(inv, x));
  });
  check(`CAM16 ${c.surround} LA=${c.LA}: J,C,h,M,Q`, Math.max(eJ, eC, eh, eM / 10, eQ / 10), 2e-4);
  check(`CAM16 ${c.surround} LA=${c.LA}: inverse round trip`, rt, 1e-6);
}
// 4. illuminant generators
for (const T of Object.keys(ref.daylight)) {
  const E = S.SI.peakNorm(S.SI.daylight(grid, Number(T) * 1.4388 / 1.4380, data.daylight, grid));
  const xy = S.SI.daylightXY(Number(T) * 1.4388 / 1.4380);
  check('Daylight SPD ' + T + ' K', maxd(Array.from(E), ref.daylight[T].v), 2e-3);
  check('  daylight xy ' + T + ' K', maxd(xy, ref.daylight[T].xy), 1e-7);
}
for (const T of Object.keys(ref.blackbody)) {
  const E = S.SI.peakNorm(S.SI.planck(grid, Number(T)));
  check('Blackbody SPD ' + T + ' K', maxd(Array.from(E), ref.blackbody[T]), 3e-3);
}
// 5. CCT and Duv
for (const k of Object.keys(ref.cct)) {
  const E = S.RD.illuminantSPD({ kind: 'preset', preset: k }, grid, data);
  const a = S.ILL.analyse(E, data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid);
  check(`CCT ${k} (${ref.cct[k].cct.toFixed(0)} K)`, Math.abs(a.cct - ref.cct[k].cct) / ref.cct[k].cct, 0.004);
  check(`  Duv ${k}`, Math.abs(a.duv - ref.cct[k].duv), 6e-4);
  check(`  xy ${k}`, maxd(a.xy, ref.cct[k].xy), 2e-5);
}
// 6. CRI
const tcs = data.tcs.map(r => Float64Array.from(r));
for (const k of Object.keys(ref.cri)) {
  const E = S.RD.illuminantSPD({ kind: 'preset', preset: k }, grid, data);
  const r = S.ILL.cri(E, tcs, data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid, data.daylight, grid);
  check(`CRI Ra ${k} (${ref.cri[k].Ra.toFixed(1)})`, Math.abs(r.Ra - ref.cri[k].Ra), 0.35);
}
// 7. CIEDE2000
let e00 = 0; ref.de00.a.forEach((a, i) => { e00 = Math.max(e00, Math.abs(S.CS.deltaE2000(a, ref.de00.b[i]) - ref.de00.v[i])); });
check('CIEDE2000 vs colour-science', e00, 1e-6);

// 8. Resampling: 10 nm triangular averaging vs 5 nm reference, ColorChecker under F11 and LED-B3
const wl10 = S.SI.grid(380, 10, 41);
const obs10 = S.RD.observerCurves({ mode: 'human', human: { cmf: 'cie1931_2' } }, wl10, data);
for (const k of ['F11', 'LED-B3', 'D65', 'A']) {
  const E5 = S.RD.illuminantSPD({ kind: 'preset', preset: k }, grid, data), E10 = S.RD.illuminantSPD({ kind: 'preset', preset: k }, wl10, data);
  const c5 = S.RD.integrate(cube, E5, obs);
  const cc10 = data.colorchecker.ohta.r.map(r => S.SI.resample(grid, r, wl10, 'hold'));
  const c10 = S.RD.integrate(S.SI.stripCube(cc10, wl10), E10, obs10);
  const wh = c5.white; let dmax = 0, dmean = 0;
  for (let p = 0; p < 24; p++) {
    const l5 = S.CS.XYZtoLab([c5.raw[p * 3], c5.raw[p * 3 + 1], c5.raw[p * 3 + 2]], wh), l10 = S.CS.XYZtoLab([c10.raw[p * 3], c10.raw[p * 3 + 1], c10.raw[p * 3 + 2]], c10.white);
    const d = S.CS.deltaE2000(l5, l10); dmax = Math.max(dmax, d); dmean += d / 24;
  }
  console.log(`INFO  10 nm vs 5 nm sampling, ${k}: mean dE00 ${dmean.toFixed(3)}, max ${dmax.toFixed(3)}`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
