const fs = require('fs'), path = require('path');
const S = require('../src/engine.js');
const sp = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'spectral.json')));
const data = S.loadData(sp), grid = data.grid;
let fails = 0;
function check(name, val, tol) { const ok = val <= tol; if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(70) + (typeof val === 'number' ? val.toPrecision(3) : val) + ' (tol ' + tol + ')'); }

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
const white = new Float64Array(grid.length).fill(1), grey = new Float64Array(grid.length).fill(0.18);
const cube = S.SI.stripCube([white, grey], grid);
const run = (cfg, c = cube, extra = {}) => S.RD.render(cfg, Object.assign({ data, cube: c, sceneKey: 'strip' + Math.random(), cache: new Map() }, extra));
const dispOf = cfg => S.DISP.resolve(cfg.display, { cmf1931: data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid });

// Test 1: neutral surface
for (const ill of ['D65', 'A', 'F11', 'LED-B3', 'D50']) {
  const cfg = baseCfg(); cfg.illum.preset = ill; cfg.observer.human.D = 0;
  const r0 = run(cfg);
  const E = S.RD.illuminantSPD(cfg.illum, grid, data);
  const an = S.ILL.analyse(E, data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid);
  const xyz = [r0.xyzOut[0], r0.xyzOut[1], r0.xyzOut[2]], xy = S.CS.XYZtoxy(...xyz);
  check(`T1 ${ill}: no adaptation keeps illuminant chromaticity (dxy)`, Math.hypot(xy[0] - an.xy[0], xy[1] - an.xy[1]), 1e-6);
  for (const cat of ['cat16', 'bradford', 'vonkries', 'xyz']) {
    const c2 = baseCfg(); c2.illum.preset = ill; c2.observer.human.cat = cat; c2.observer.human.D = 1;
    const r = run(c2); const d = dispOf(c2);
    check(`T1 ${ill}: ${cat} D=1 -> display neutral (max |R-G|,|G-B|)`, Math.max(Math.abs(r.rgbFinal[0] - r.rgbFinal[1]), Math.abs(r.rgbFinal[1] - r.rgbFinal[2])), 2e-3);
    check(`T1 ${ill}: ${cat} D=1 -> white = display white XYZ`, Math.hypot(r.xyzOut[0] - d.whiteXYZ[0], r.xyzOut[1] - d.whiteXYZ[1], r.xyzOut[2] - d.whiteXYZ[2]), 1e-6);
  }
  const cfgc = baseCfg(); cfgc.illum.preset = ill; cfgc.observer.mode = 'camera'; cfgc.observer.camera.ccm.mode = 'none';
  const rc = run(cfgc);
  check(`T1 ${ill}: camera WB(illuminant) -> R=G=B on diffuser`, Math.max(Math.abs(rc.rgbFinal[0] - rc.rgbFinal[1]), Math.abs(rc.rgbFinal[1] - rc.rgbFinal[2])), 1e-5);
}
// CAM16 mode also neutral
{ const c = baseCfg(); c.illum.preset = 'A'; c.observer.human.cam16 = true; c.observer.human.D = 1; const r = run(c);
  check('T1 A: CAM16 D=1 diffuser stays near neutral', Math.max(Math.abs(r.rgbFinal[0] - r.rgbFinal[1]), Math.abs(r.rgbFinal[1] - r.rgbFinal[2])), 0.03); }

// Luther camera must equal the human observer exactly (white balanced, CCM fitted) on ColorChecker patches
{
  const chart = S.SI.stripCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
  for (const ill of ['D65', 'A', 'LED-B3']) {
    const h = baseCfg(); h.illum.preset = ill; h.observer.human.cat = 'bradford'; const rh = run(h, chart);
    const c = baseCfg(); c.illum.preset = ill; c.observer.mode = 'camera'; c.observer.camera.id = 'luther'; c.observer.camera.ccm.mode = 'profile';
    const rc = run(c, chart);
    const d = dispOf(h), wh = d.whiteXYZ; let mx = 0;
    for (let p = 0; p < 24; p++) { const a = [0, 1, 2].map(k => rh.xyzOut[p * 3 + k]), b = [0, 1, 2].map(k => rc.xyzOut[p * 3 + k]);
      mx = Math.max(mx, S.CS.deltaE2000(S.CS.XYZtoLab(a, wh), S.CS.XYZtoLab(b, wh))); }
    // the CCM calibration uses Bradford, so compare against the Bradford human render
    check(`Luther camera + CCM vs human (Bradford) under ${ill} (max dE00, 24 patches)`, mx, 0.05);
    const h16 = baseCfg(); h16.illum.preset = ill; const r16 = run(h16, chart); let m16 = 0; for (let p = 0; p < 24; p++) { const a = [0, 1, 2].map(k => rh.xyzOut[p * 3 + k]), b = [0, 1, 2].map(k => r16.xyzOut[p * 3 + k]); m16 = Math.max(m16, S.CS.deltaE2000(S.CS.XYZtoLab(a, wh), S.CS.XYZtoLab(b, wh))); }
    console.log(`INFO  Bradford vs CAT16 on the ColorChecker under ${ill}: max dE00 ${m16.toFixed(2)}`);
  }
}
// Real camera: metameric error remains after a 3x3 CCM
{
  const chart = S.SI.stripCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
  for (const id of ['nikon5100', 'sigmasd1', 'nikond70', 'ar0132at']) {
    const h = baseCfg(); h.illum.preset = 'D65'; const rh = run(h, chart);
    const c = baseCfg(); c.illum.preset = 'D65'; c.observer.mode = 'camera'; c.observer.camera.id = id; const rc = run(c, chart);
    const wh = dispOf(h).whiteXYZ; let mx = 0, mean = 0;
    for (let p = 0; p < 24; p++) { const a = [0, 1, 2].map(k => rh.xyzOut[p * 3 + k]), b = [0, 1, 2].map(k => rc.xyzOut[p * 3 + k]); const d = S.CS.deltaE2000(S.CS.XYZtoLab(a, wh), S.CS.XYZtoLab(b, wh)); mx = Math.max(mx, d); mean += d / 24; }
    console.log(`INFO  ${id.padEnd(10)} matched CCM under D65: mean dE00 ${mean.toFixed(2)}, max ${mx.toFixed(2)}`);
    // under illuminant A with D65 profile: larger errors
    const c2 = baseCfg(); c2.illum.preset = 'A'; c2.observer.mode = 'camera'; c2.observer.camera.id = id; c2.observer.camera.ccm.calib = 'D65'; const rc2 = run(c2, chart);
    const h2 = baseCfg(); h2.illum.preset = 'A'; const rh2 = run(h2, chart); let m2 = 0;
    for (let p = 0; p < 24; p++) { const a = [0, 1, 2].map(k => rh2.xyzOut[p * 3 + k]), b = [0, 1, 2].map(k => rc2.xyzOut[p * 3 + k]); m2 += S.CS.deltaE2000(S.CS.XYZtoLab(a, wh), S.CS.XYZtoLab(b, wh)) / 24; }
    console.log(`INFO  ${id.padEnd(10)} D65 CCM under A: mean dE00 ${m2.toFixed(2)}`);
  }
}
// Test 5: display
{
  const c = baseCfg(); const r = run(c); const d = dispOf(c);
  check('T5 white point: display white xy equals D65', Math.hypot(d.whiteXY[0] - 0.3127, d.whiteXY[1] - 0.3290), 1e-9);
  const W = S.M3.vec(d.toXYZ, [1, 1, 1]);
  check('T5 RGB(1,1,1) -> display white XYZ', Math.hypot(W[0] - d.whiteXYZ[0], W[1] - d.whiteXYZ[1], W[2] - d.whiteXYZ[2]), 1e-12);
  check('T5 sRGB matrix Y row', Math.hypot(d.toXYZ[3] - 0.2126, d.toXYZ[4] - 0.7152, d.toXYZ[5] - 0.0722), 3e-4);
  check('T5 diffuser final RGB = 1', Math.abs(r.rgbFinal[0] - 1), 2e-3);
  check('T5 18% grey encodes to sRGB 0.4614', Math.abs(S.DE.oetf('srgb')(0.18) - 0.4614), 5e-4);
  let rt = 0; for (const n of ['srgb', 'bt709', 'gamma']) for (let v = 0; v <= 1; v += 0.01) rt = Math.max(rt, Math.abs(S.DE.eotf(n, 2.4)(S.DE.oetf(n, 2.4)(v)) - v));
  check('T5 OETF/EOTF round trip', rt, 1e-12);
  check('T5 8-bit RGBA of diffuser = 255', Math.abs(r.rgba[0] - 255), 1);
}
// Display P3 and custom white
{
  const c = baseCfg(); c.display.space = 'P3'; c.display.white = 'D50'; const r = run(c); const d = dispOf(c);
  check('P3/D50: diffuser under D65 adapted -> display white (R=G=B)', Math.max(Math.abs(r.rgbFinal[0] - r.rgbFinal[1]), Math.abs(r.rgbFinal[1] - r.rgbFinal[2])), 2e-3);
}
// Tone mappers keep chromaticity: hue of a saturated patch
{
  const chart = S.SI.stripCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
  for (const op of ['reinhard', 'hable', 'aces']) {
    const c = baseCfg(); c.tone.op = op; c.tone.chroma = 1; const r = run(c, chart);
    const c0 = baseCfg(); const r0 = run(c0, chart);
    // ratio r:g:b preserved for patch 14 (red) when no gamut clipping happens
    const p = 14; const a = [0, 1, 2].map(k => r0.rgbFinal[p * 3 + k]), b = [0, 1, 2].map(k => r.rgbFinal[p * 3 + k]);
    const ra = a[0] / a[1], rb = b[0] / b[1];
    console.log(`INFO  ${op}: red patch R/G ratio linear ${ra.toFixed(3)} vs mapped ${rb.toFixed(3)} (chromaticity preserved unless gamut-clipped)`);
  }
}
// Gamut: P3 content shown in sRGB
{
  const chart = S.SI.stripCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
  const c = baseCfg(); c.illum.preset = 'LED-RGB1'; c.observer.human.cat = 'cat16'; const r = run(c, chart);
  console.log(`INFO  out-of-gamut share before mapping under LED-RGB1: ${(r.info.stats.before.out * 100).toFixed(0)} % of patches`);
  for (const m of ['clip', 'desat', 'compress', 'scale']) { const c2 = baseCfg(); c2.illum.preset = 'LED-RGB1'; c2.gamut.method = m; const r2 = run(c2, chart); let mn = 1e9, mx = -1e9; for (const v of r2.rgbFinal) { mn = Math.min(mn, v); mx = Math.max(mx, v); } check(`gamut ${m}: output within [0,1]`, Math.max(0, -mn, mx - 1), 1e-9); }
}
// Camera sensor: saturation, noise reproducible, exposure
{
  const chart = S.SI.stripCube(data.colorchecker.ohta.r.map(r => Float64Array.from(r)), grid);
  const c = baseCfg(); c.observer.mode = 'camera'; c.observer.camera.exposure.ev = 2; const r = run(c, chart);
  let mx = 0; for (const v of r.info.rawCam) mx = Math.max(mx, v); check('camera +2 EV: raw clipped at full scale', Math.abs(mx - 1), 1e-9);
  const cn = baseCfg(); cn.observer.mode = 'camera'; cn.observer.camera.sensor.noise = true; const a = run(cn, chart), b = run(cn, chart);
  check('noise is reproducible for the same seed', Math.max(...Array.from(a.info.rawCam).map((v, i) => Math.abs(v - b.info.rawCam[i]))), 0);
  const man = baseCfg(); man.observer.mode = 'camera'; man.observer.camera.exposure = { mode: 'manual', level: 1, ev: 0, N: 16, t: 1 / 100, iso: 100 }; man.illum.level = 28650;
  const rm = run(man, chart); console.log('INFO  Sunny-16 manual exposure: diffuser level', rm.info.exposureLevel.toFixed(2));
}
// Photon vs energy convention changes the response by lambda/550
{
  const a = S.CM.sensitivities({ s: [[1, 1], [1, 1], [1, 1]], kind: 'photon' }, new Float64Array([400, 700]), { tabGrid: new Float64Array([380, 780]) });
  check('photon convention scales by lambda/550', Math.abs(a[0][0] - 400 / 550) + Math.abs(a[0][1] - 700 / 550), 1e-9);
}
// File parsing
{
  const t = S.SI.parseTable('# header\nwavelength,value\n400,0.1\n410,0.2\n420 0.3\n');
  check('parseTable reads rows and skips headers', Math.abs(t.cols[0][2] - 0.3) + (t.wl.length === 3 ? 0 : 1), 1e-12);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
