/* ===== Part 2: controls ===== */
const CTL = [];
const SECTIONS = [
  { id: 'simple', title: 'Compare', linkable: false, open: true, always: true, meta: () => '' },
  { id: 'scene', title: 'Scene', linkable: false, open: false, meta: () => state.scene.key === 'chart' ? (chartById(state.scene.chart)?.label || 'chart') : (sceneList().find(s => s.value === 's:' + state.scene.key)?.label || '') },
  { id: 'illum', title: 'Light source', linkable: true, open: true, meta: c => illumName(c) },
  { id: 'observer', title: 'Observer', linkable: true, open: true, meta: c => c.observer.mode === 'camera' ? 'camera' : 'human' },
  { id: 'tone', title: 'Tone mapping', linkable: true, open: false, meta: c => toneName(c) },
  { id: 'gamut', title: 'Gamut mapping', linkable: true, open: false, meta: c => ({ clip: 'clip', desat: 'desaturate', compress: 'compress', scale: 'scale' })[c.gamut.method] },
  { id: 'display', title: 'Display and encoding', linkable: true, open: false, meta: c => S.SPACES[c.display.space].name + ' · ' + ({ srgb: 'sRGB curve', gamma: 'γ ' + c.display.gamma, bt709: 'BT.709', linear: 'linear' })[c.display.enc] }
];
const D = d => { CTL.push(d); return d; };
const isHuman = c => c.observer.mode === 'human', isCam = c => c.observer.mode === 'camera';

const CMF_OPTS = [['cie1931_2', 'CIE 1931 2° standard observer'], ['cie1964_10', 'CIE 1964 10° standard observer'], ['cie2015_2', 'CIE 2015 2° (cone-fundamental based)']];
const ADAPT_OPTS = [['none', 'None'], ['xyz', 'XYZ scaling'], ['vonkries', 'Von Kries (HPE cone space)'], ['bradford', 'Bradford'], ['cat02', 'CAT02'], ['cat16', 'CAT16'], ['cam16', 'CIECAM16 appearance model']];
const SURR = [['average', 'Average'], ['dim', 'Dim'], ['dark', 'Dark']];
const WB_PRESETS = [['D65', 'Daylight (D65)'], ['D75', 'Shade (D75)'], ['D55', 'Sunlight / flash (D55)'], ['A', 'Tungsten (A)'], ['F2', 'Cool white fluorescent (F2)'], ['F11', 'Fluorescent 4000 K (F11)']];
const FSTOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22].map(v => [v, 'f/' + v]);
const SHUTTERS = [4000, 2000, 1000, 500, 250, 125, 60, 30, 15, 8, 4, 2].map(v => [1 / v, '1/' + v + ' s']).concat([[1, '1 s']]);
const ISOS = [50, 100, 200, 400, 800, 1600, 3200, 6400].map(v => [v, 'ISO ' + v]);

/* ---- scene ---- */
D({ sec: 'scene', type: 'select', label: 'Reflectance outside 400–700 nm', global: 'scene.extend', options: [['hold', 'Hold edge values, integrate 380–780 nm'], ['none', 'Measured range only']],
  hint: 'Hyperspectral photographs stop at 400 and 700 nm. Holding the edge keeps the illuminant white point exact. Colour charts already cover 380–780 nm.', after: () => { sceneChanged(); } });
D({ sec: 'scene', type: 'html', render: (c, node) => { const cube = lastCube; node.innerHTML = ''; if (cube) node.append(h('div', { class: 'hint', style: 'color:var(--ink-3);font-size:11.5px' }, `${cube.w} × ${cube.h} px · ${cube.B} bands ${cube.wl[0]}–${cube.wl[cube.B - 1]} nm @ ${SI.step(cube.wl)} nm` + (cube.desc ? ' · ' + cube.desc : '') + (cube.chart?.note ? ' · ' + cube.chart.note : ''))); } });

/* ---- illuminant ---- */
const refMode = c => c.illum.kind === 'reference';
D({ sec: 'illum', type: 'select', label: 'Source', path: 'illum.kind', options: () => [['custom', 'Imported or example spectrum'], ['preset', 'Standard or measured illuminant'], ['blackbody', 'Blackbody (Planckian radiator)'], ['daylight', 'Daylight (CIE D series)'], ['gauss', 'Custom LED (sum of Gaussians)']].concat(state.active === 'B' ? [['reference', 'Ideal reference for the Test light']] : []) });
D({ sec: 'illum', type: 'select', label: 'Spectrum', path: 'illum.customId', show: c => c.illum.kind === 'custom',
  groups: () => { const g = {}; for (const l of lights) (g[l.group] ||= []).push([l.id, l.name]); return Object.entries(g).map(([label, options]) => ({ label, options })); },
  hint: 'Import more spectra in the Data tab or with the Import button under Compare.' });
D({ sec: 'illum', type: 'select', label: 'Illuminant', path: 'illum.preset', show: c => c.illum.kind === 'preset',
  groups: () => { const g = {}; for (const k in data.illuminants) (g[data.illuminants[k].group] ||= []).push([k, data.illuminants[k].name]); return Object.entries(g).map(([label, options]) => ({ label, options })); } });
D({ sec: 'illum', type: 'range', label: 'Colour temperature', path: 'illum.cct', unit: 'K', min: c => c.illum.kind === 'daylight' ? 4000 : 1500, max: c => c.illum.kind === 'daylight' ? 25000 : 12000, step: 10, log: true, show: c => c.illum.kind === 'blackbody' || c.illum.kind === 'daylight' });
D({ sec: 'illum', type: 'gauss', path: 'illum.peaks', show: c => c.illum.kind === 'gauss' });
D({ sec: 'illum', type: 'select', label: 'Reference family', path: 'illum.family', show: refMode, options: [['auto', 'Automatic: blackbody below 4500 K, daylight above 5500 K, blend between'], ['blackbody', 'Blackbody (Planckian) at the same CCT'], ['daylight', 'Daylight (CIE D series) at the same CCT']],
  hint: 'The rule used by CIE 13.3 and IES TM-30 for colour-rendering metrics. Daylight is defined from 4000 K upwards.' });
D({ sec: 'illum', type: 'check', label: 'Also match Duv (same chromaticity as the Test light)', path: 'illum.matchDuv', show: refMode,
  hint: 'Off: the reference sits on its locus. On: it is tilted smoothly to the exact chromaticity of the Test light, so only the colour rendering differs.' });
D({ sec: 'illum', type: 'check', label: 'Set the reference colour temperature by hand', path: 'illum.forceCct', show: refMode });
D({ sec: 'illum', type: 'range', label: 'Reference colour temperature', path: 'illum.refCct', unit: 'K', min: 1500, max: 25000, step: 10, log: true, show: c => refMode(c) && c.illum.forceCct });
D({ sec: 'illum', type: 'range', label: 'Scene white luminance', path: 'illum.level', unit: 'cd/m²', min: 1, max: 100000, step: 1, log: true,
  hint: 'Luminance of a perfect diffuser. Sets CIECAM16 adapting luminance, absolute tone scaling and manual camera exposure.' });
D({ sec: 'illum', type: 'illumInfo' });

/* ---- observer ---- */
D({ sec: 'observer', type: 'seg', label: 'Observer', path: 'observer.mode', options: [['human', 'Human'], ['camera', 'Camera']] });
// human
D({ sec: 'observer', type: 'select', label: 'Colour matching functions', path: 'observer.human.cmf', options: CMF_OPTS, show: isHuman });
D({ sec: 'observer', type: 'select', label: 'Chromatic adaptation', show: isHuman, options: ADAPT_OPTS,
  get: c => c.observer.human.cam16 ? 'cam16' : c.observer.human.cat, set: (c, v) => { if (v === 'cam16') { c.observer.human.cam16 = true; if (c.observer.human.cat === 'none') c.observer.human.cat = 'cat16'; } else { c.observer.human.cam16 = false; c.observer.human.cat = v; } },
  hint: 'Maps colours seen under the scene illuminant to the display white. CIECAM16 also models luminance and surround.' });
D({ sec: 'observer', type: 'range', label: 'Degree of adaptation D', path: 'observer.human.D', min: 0, max: 1, step: 0.01, show: c => isHuman(c) && !c.observer.human.autoD && (c.observer.human.cam16 || c.observer.human.cat !== 'none') });
D({ sec: 'observer', type: 'check', label: 'D from adapting luminance (CIECAM16 formula)', path: 'observer.human.autoD', show: c => isHuman(c) && (c.observer.human.cam16 || c.observer.human.cat !== 'none') });
D({ sec: 'observer', type: 'select', label: 'Observer is adapted to', path: 'observer.human.adaptWhite', show: c => isHuman(c) && (c.observer.human.cam16 || c.observer.human.cat !== 'none'),
  options: [['illuminant', 'The light of this image (fully adapted to each image)'], ['shared', 'One common white for every image'], ['grayworld', 'Average colour of the scene'], ['custom', 'A chosen colour temperature']],
  hint: 'A common white models a viewer who sees both images at once but is adapted to just one light.' });
D({ sec: 'observer', type: 'select', label: 'Common white', show: c => (isHuman(c) && c.observer.human.adaptWhite === 'shared') || (isCam(c) && c.observer.camera.wb.mode === 'shared'), get: () => commonChoice(), set: (c, v) => setCommon(v), groups: commonGroups });
D({ sec: 'observer', type: 'range', label: 'Common white temperature', global: 'common.cct', unit: 'K', min: 1500, max: 25000, step: 10, log: true, show: c => ((isHuman(c) && c.observer.human.adaptWhite === 'shared') || (isCam(c) && c.observer.camera.wb.mode === 'shared')) && ['blackbody', 'daylight'].includes(state.common.mode) });
D({ sec: 'observer', type: 'range', label: 'Assumed white', path: 'observer.human.adaptCct', unit: 'K', min: 2000, max: 12000, step: 50, log: true, show: c => isHuman(c) && c.observer.human.adaptWhite === 'custom' });
D({ sec: 'observer', type: 'select', label: 'Scene surround', path: 'observer.human.sceneSurround', options: SURR, show: c => isHuman(c) && c.observer.human.cam16 });
D({ sec: 'observer', type: 'select', label: 'Display surround', path: 'observer.human.dispSurround', options: SURR, show: c => isHuman(c) && c.observer.human.cam16,
  hint: 'Adapting luminance is 20 % of the scene white luminance and of the display peak luminance.' });
// camera
D({ sec: 'observer', type: 'select', label: 'Camera', path: 'observer.camera.id', show: isCam,
  options: () => [['luther', 'Ideal camera (Luther condition)']].concat(Object.entries(data.cameras).map(([k, v]) => [k, v.name]), Object.entries(userCameras).map(([k, v]) => [k, v.name])) });
D({ sec: 'observer', type: 'html', show: isCam, render: (c, node) => { const cam = RD.camera(c.observer.camera.id, slotData(state.active)) || userCameras[c.observer.camera.id]; node.innerHTML = ''; if (cam) node.append(h('div', { class: 'hint', style: 'color:var(--ink-3);font-size:11.5px' }, (cam.source || 'Theoretical: linear combination of the CIE colour matching functions') + (cam.note ? '. ' + cam.note : ''))); } });
D({ sec: 'observer', type: 'select', label: 'Response convention', path: 'observer.camera.kind', show: isCam, options: [['auto', 'As published for this camera'], ['energy', 'Per unit energy'], ['photon', 'Per photon (quantum efficiency)']],
  hint: 'Photon-referred curves are multiplied by wavelength so the photon conversion is counted once.' });
D({ sec: 'observer', type: 'sub', label: 'Optics', show: isCam });
D({ sec: 'observer', type: 'check', label: 'Infrared-cut filter', path: 'observer.camera.lens.ircut', show: isCam });
D({ sec: 'observer', type: 'range', label: 'Cut-off wavelength', path: 'observer.camera.lens.cutoff', unit: 'nm', min: 600, max: 760, step: 1, show: c => isCam(c) && c.observer.camera.lens.ircut });
D({ sec: 'observer', type: 'sub', label: 'Exposure', show: isCam });
D({ sec: 'observer', type: 'seg', path: 'observer.camera.exposure.mode', options: [['auto', 'Auto'], ['manual', 'Manual']], show: isCam });
D({ sec: 'observer', type: 'range', label: 'Diffuser level', path: 'observer.camera.exposure.level', min: 0.02, max: 2, step: 0.01, log: true, show: c => isCam(c) && c.observer.camera.exposure.mode === 'auto',
  hint: 'Brightest channel of a perfect diffuser, as a fraction of sensor saturation.' });
D({ sec: 'observer', type: 'select', label: 'Aperture', path: 'observer.camera.exposure.N', numeric: true, options: FSTOPS, show: c => isCam(c) && c.observer.camera.exposure.mode === 'manual' });
D({ sec: 'observer', type: 'select', label: 'Shutter', path: 'observer.camera.exposure.t', numeric: true, options: SHUTTERS, show: c => isCam(c) && c.observer.camera.exposure.mode === 'manual' });
D({ sec: 'observer', type: 'select', label: 'Speed', path: 'observer.camera.exposure.iso', numeric: true, options: ISOS, show: c => isCam(c) && c.observer.camera.exposure.mode === 'manual',
  hint: 'Uses the scene white luminance above. Sunny 16 (f/16, 1/100 s, ISO 100, about 28 000 cd/m²) puts the diffuser near saturation.' });
D({ sec: 'observer', type: 'range', label: 'Exposure compensation', path: 'observer.camera.exposure.ev', unit: 'EV', min: -4, max: 4, step: 0.1, show: isCam });
D({ sec: 'observer', type: 'sub', label: 'Sensor', show: isCam });
D({ sec: 'observer', type: 'check', label: 'Clip at saturation', path: 'observer.camera.sensor.clip', show: isCam });
D({ sec: 'observer', type: 'range', label: 'Black level pedestal', path: 'observer.camera.sensor.black', min: 0, max: 0.2, step: 0.005, show: isCam });
D({ sec: 'observer', type: 'check', label: 'Shot and read noise', path: 'observer.camera.sensor.noise', show: isCam });
D({ sec: 'observer', type: 'row', show: c => isCam(c) && c.observer.camera.sensor.noise, items: [
  { label: 'Full well (e⁻)', path: 'observer.camera.sensor.fullWell', min: 500, max: 200000, step: 100 },
  { label: 'Read noise (e⁻)', path: 'observer.camera.sensor.read', min: 0, max: 50, step: 0.5 },
  { label: 'Seed', path: 'observer.camera.sensor.seed', min: 1, max: 9999, step: 1 }] });
D({ sec: 'observer', type: 'check', label: 'Quantise to ADC bits', path: 'observer.camera.sensor.quantise', show: isCam });
D({ sec: 'observer', type: 'select', label: 'ADC depth', path: 'observer.camera.sensor.bits', numeric: true, options: [[8, '8 bit'], [10, '10 bit'], [12, '12 bit'], [14, '14 bit']], show: c => isCam(c) && c.observer.camera.sensor.quantise });
D({ sec: 'observer', type: 'sub', label: 'White balance', show: isCam });
D({ sec: 'observer', type: 'select', label: 'Method', path: 'observer.camera.wb.mode', show: isCam, options: [['illuminant', 'Measured from the light of each image (exact)'], ['shared', 'One common white for every image'], ['preset', 'Preset'], ['gray', 'Grey world (auto)'], ['pick', 'Neutral picked on the image'], ['manual', 'Manual gains']] });
D({ sec: 'observer', type: 'select', label: 'Preset', path: 'observer.camera.wb.preset', options: WB_PRESETS, show: c => isCam(c) && c.observer.camera.wb.mode === 'preset' });
D({ sec: 'observer', type: 'html', show: c => isCam(c) && c.observer.camera.wb.mode === 'pick', render: (c, node) => { node.innerHTML = ''; node.append(h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: armPick }, state.pickArm ? 'Click the image…' : 'Pick neutral'), h('span', { class: 'hint', style: 'color:var(--ink-3)' }, c.observer.camera.wb.pick ? `at ${Math.round(c.observer.camera.wb.pick[0] * 100)} %, ${Math.round(c.observer.camera.wb.pick[1] * 100)} % of the image` : 'no pick yet'))); } });
D({ sec: 'observer', type: 'row', show: c => isCam(c) && c.observer.camera.wb.mode === 'manual', items: [
  { label: 'R gain', path: 'observer.camera.wb.gains.0', min: 0.1, max: 8, step: 0.01 }, { label: 'G gain', path: 'observer.camera.wb.gains.1', min: 0.1, max: 8, step: 0.01 }, { label: 'B gain', path: 'observer.camera.wb.gains.2', min: 0.1, max: 8, step: 0.01 }] });
D({ sec: 'observer', type: 'readout', show: isCam, render: () => { const r = lastRes[state.active === 'B' ? 'B' : 'A']; const g = r?.info.gains; return g ? [['gains', `R ${fx(g[0], 2)}  G ${fx(g[1], 2)}  B ${fx(g[2], 2)}`], ['exposure', 'diffuser at ' + fx(r.info.exposureLevel, 2) + ' of full scale']] : []; } });
D({ sec: 'observer', type: 'sub', label: 'Colour correction (3 × 3 matrix)', show: isCam });
D({ sec: 'observer', type: 'select', label: 'Matrix', path: 'observer.camera.ccm.mode', show: isCam, options: [['none', 'None (camera RGB used as display RGB)'], ['profile', 'Calibrated profile (least squares)'], ['manual', 'Manual matrix']] });
D({ sec: 'observer', type: 'select', label: 'Calibrated under', path: 'observer.camera.ccm.calib', show: c => isCam(c) && c.observer.camera.ccm.mode === 'profile', options: [['matched', 'The scene illuminant (illuminant-specific)'], ['D65', 'D65'], ['D50', 'D50'], ['A', 'A (tungsten)'], ['F11', 'F11 (fluorescent)']],
  hint: 'A matrix fitted under one light and used under another shows the error of a fixed camera profile.' });
D({ sec: 'observer', type: 'select', label: 'Training colours', path: 'observer.camera.ccm.train', show: c => isCam(c) && c.observer.camera.ccm.mode === 'profile', options: [['chart', 'ColorChecker, 24 patches'], ['scene', 'Pixels of the current scene']] });
D({ sec: 'observer', type: 'check', label: 'Preserve white (diffuser stays neutral)', path: 'observer.camera.ccm.constraint', show: c => isCam(c) && c.observer.camera.ccm.mode === 'profile' });
D({ sec: 'observer', type: 'matrix', path: 'observer.camera.ccm.matrix', show: c => isCam(c) && c.observer.camera.ccm.mode === 'manual' });
D({ sec: 'observer', type: 'readout', show: c => isCam(c) && c.observer.camera.ccm.mode === 'profile', render: () => { const r = lastRes[state.active === 'B' ? 'B' : 'A']; const M = r?.info.ccm; if (!M) return []; return [['X', M.slice(0, 3).map(v => fx(v, 3)).join('  ')], ['Y', M.slice(3, 6).map(v => fx(v, 3)).join('  ')], ['Z', M.slice(6, 9).map(v => fx(v, 3)).join('  ')]]; } });
D({ sec: 'observer', type: 'sub', label: 'Camera rendering', show: isCam });
D({ sec: 'observer', type: 'range', label: 'Saturation', path: 'observer.camera.isp.saturation', min: 0, max: 2, step: 0.01, show: isCam });
D({ sec: 'observer', type: 'range', label: 'Contrast about 18 % grey', path: 'observer.camera.isp.contrast', min: -0.5, max: 0.8, step: 0.01, show: isCam });

/* ---- tone mapping ---- */
D({ sec: 'tone', type: 'select', label: 'Operator', path: 'tone.op', options: [['linear', 'Linear (clip)'], ['reinhard', 'Reinhard, extended'], ['hable', 'Filmic (Hable)'], ['aces', 'ACES fit (Narkowicz)']],
  hint: 'Applied to luminance. The diffuser has luminance 1 at 0 EV.' });
D({ sec: 'tone', type: 'range', label: 'Exposure compensation', path: 'tone.ev', unit: 'EV', min: -6, max: 6, step: 0.1 });
D({ sec: 'tone', type: 'check', label: 'Auto exposure (log-average to 18 %)', path: 'tone.auto' });
D({ sec: 'tone', type: 'range', label: 'White point (burn-out)', path: 'tone.white', min: 1, max: 20, step: 0.1, log: true, show: c => c.tone.op === 'reinhard' });
D({ sec: 'tone', type: 'range', label: 'Chromaticity preservation', path: 'tone.chroma', min: 0, max: 1, step: 0.01, show: c => c.tone.op !== 'linear',
  hint: '1 scales RGB by the luminance ratio. 0 curves each channel on its own, as many camera pipelines do, and shifts hue and saturation.' });
D({ sec: 'tone', type: 'select', label: 'Scene to display scale', path: 'tone.scale', options: [['relative', 'Relative: diffuser = display white'], ['absolute', 'Absolute: scene cd/m² against display peak (human)']] });

/* ---- gamut ---- */
D({ sec: 'gamut', type: 'select', label: 'Method', path: 'gamut.method', options: [['clip', 'Clip each channel'], ['desat', 'Desaturate towards grey (keeps luminance)'], ['scale', 'Scale down by the largest channel'], ['compress', 'Compress distance from grey (ACES style)']] });
D({ sec: 'gamut', type: 'range', label: 'Threshold', path: 'gamut.thr', min: 0.4, max: 0.95, step: 0.005, show: c => c.gamut.method === 'compress' });
D({ sec: 'gamut', type: 'range', label: 'Power', path: 'gamut.power', min: 1, max: 4, step: 0.05, show: c => c.gamut.method === 'compress' });
D({ sec: 'gamut', type: 'readout', render: () => { const r = lastRes[state.active === 'B' ? 'B' : 'A']; if (!r) return []; const b = r.info.stats.before, t = r.info.stats.afterTone; return [['outside gamut after adaptation', fx(b.out * 100, 1) + ' % of pixels'], ['after tone mapping', fx(t.out * 100, 1) + ' % (negative ' + fx(t.neg * 100, 1) + ', above 1 ' + fx(t.over * 100, 1) + ')']]; } });

/* ---- display ---- */
D({ sec: 'display', type: 'select', label: 'Primaries', path: 'display.space', options: Object.entries(S.SPACES).map(([k, v]) => [k, v.name]) });
D({ sec: 'display', type: 'select', label: 'White point', path: 'display.white', options: [['native', 'Native to the primaries (D65)'], ['D50', 'D50 (5003 K)'], ['D55', 'D55 (5503 K)'], ['D75', 'D75 (7504 K)'], ['A', 'A (2856 K)'], ['cct', 'Custom colour temperature'], ['xy', 'Custom chromaticity xy']],
  hint: 'Everything is adapted to this white and RGB (1, 1, 1) is this white.' });
D({ sec: 'display', type: 'range', label: 'White colour temperature', path: 'display.cct', unit: 'K', min: 2500, max: 12000, step: 10, log: true, show: c => c.display.white === 'cct' });
D({ sec: 'display', type: 'row', show: c => c.display.white === 'xy', items: [{ label: 'White x', path: 'display.wx', min: 0.2, max: 0.5, step: 0.001 }, { label: 'White y', path: 'display.wy', min: 0.2, max: 0.5, step: 0.001 }] });
D({ sec: 'display', type: 'row', items: [{ label: 'Peak (cd/m²)', path: 'display.peak', min: 10, max: 10000, step: 1 }, { label: 'Black (cd/m²)', path: 'display.min', min: 0, max: 20, step: 0.01 }] });
D({ sec: 'display', type: 'select', label: 'Transfer function', path: 'display.enc', options: [['srgb', 'sRGB piecewise curve'], ['gamma', 'Power law (gamma)'], ['bt709', 'BT.709'], ['linear', 'Linear, no encoding']] });
D({ sec: 'display', type: 'range', label: 'Gamma', path: 'display.gamma', min: 1, max: 3.2, step: 0.01, show: c => c.display.enc === 'gamma' });
D({ sec: 'display', type: 'select', label: 'Output bit depth', path: 'display.bits', numeric: true, options: [[8, '8 bit'], [6, '6 bit'], [5, '5 bit'], [4, '4 bit']] });
D({ sec: 'display', type: 'select', label: 'Preview on this screen', path: 'display.preview', options: [['direct', 'Direct: encoded values go to the screen as they are'], ['emulate', 'Emulate: show the chosen display on an sRGB screen']],
  hint: 'Emulate decodes the values with the chosen transfer function and converts the primaries and white point to sRGB, so a different display white shows as a cast.' });

/* ---------- builder ---------- */
const ctlRefs = [];
function numberInput(attrs, onInput) {
  const i = h('input', Object.assign({ type: 'number' }, attrs));
  i.addEventListener('input', () => { const v = parseFloat(i.value); if (Number.isFinite(v)) onInput(v); });
  return i;
}
function decimals(step) { const s = String(step); return s.includes('.') ? s.split('.')[1].length : 0; }
function commit(d, v) {
  if (!d.global && state.active === 'B' && state.link[d.sec]) return;
  if (d.global) setPath(state, d.global, v);
  else if (d.set) d.set(state[state.active], v);
  else setPath(state[state.active], d.path, v);
  if (d.after) d.after(v);
  afterChange(true);
}
function readVal(d, c) { return d.global ? getPath(state, d.global) : d.get ? d.get(c) : getPath(c, d.path); }
function makeControl(d) {
  const node = h('div', { class: 'ctl' });
  let refresh = () => {};
  const lab = (text, id) => text ? h('label', { for: id }, text) : null;
  const uid = 'c' + ctlRefs.length;
  if (d.type === 'sub') { node.className = 'sub'; node.textContent = d.label; }
  else if (d.type === 'select') {
    const sel = h('select', { id: uid });
    let key = '';
    sel.addEventListener('change', () => commit(d, d.numeric ? Number(sel.value) : sel.value));
    node.append(lab(d.label, uid), sel);
    if (d.hint) node.append(h('div', { class: 'hint' }, d.hint));
    refresh = c => {
      const groups = d.groups ? d.groups() : null, opts = !groups ? (typeof d.options === 'function' ? d.options() : d.options) : null;
      const k = JSON.stringify(groups || opts);
      if (k !== key) {
        key = k; sel.innerHTML = '';
        if (groups) for (const g of groups) { const og = h('optgroup', { label: g.label }); g.options.forEach(([v, t]) => og.append(h('option', { value: v }, t))); sel.append(og); }
        else opts.forEach(([v, t]) => sel.append(h('option', { value: v }, t)));
      }
      let v = readVal(d, c);
      if (d.numeric) { let best = null, bd = Infinity; for (const o of sel.options) { const dd = Math.abs(Number(o.value) - v); if (dd < bd) { bd = dd; best = o.value; } } v = best; }
      sel.value = v;
    };
  } else if (d.type === 'range') {
    const rng = h('input', { type: 'range', id: uid, min: 0, max: 1000, step: 1 });
    let lo = 0, hi = 1;
    const num = numberInput({ step: d.step }, v => commit(d, clamp(v, lo, hi)));
    const toS = v => d.log ? 1000 * Math.log(v / lo) / Math.log(hi / lo) : 1000 * (v - lo) / (hi - lo);
    const fromS = s => d.log ? lo * Math.pow(hi / lo, s / 1000) : lo + (hi - lo) * s / 1000;
    const dec = decimals(d.step);
    rng.addEventListener('input', () => { let v = fromS(Number(rng.value)); v = Math.round(v / d.step) * d.step; commit(d, clamp(Number(v.toFixed(dec)), lo, hi)); });
    node.append(h('label', { for: uid }, d.label, d.unit ? h('span', { style: 'color:var(--ink-3)' }, d.unit) : null), h('div', { class: 'row' }, rng, num));
    if (d.hint) node.append(h('div', { class: 'hint' }, d.hint));
    refresh = c => {
      lo = typeof d.min === 'function' ? d.min(c) : d.min; hi = typeof d.max === 'function' ? d.max(c) : d.max;
      const v = readVal(d, c);
      rng.value = clamp(toS(clamp(v, lo, hi)), 0, 1000);
      if (document.activeElement !== num) num.value = Number(v).toFixed(dec);
    };
  } else if (d.type === 'check') {
    const cb = h('input', { type: 'checkbox', id: uid });
    cb.addEventListener('change', () => commit(d, cb.checked));
    node.append(h('label', { class: 'check', for: uid }, cb, d.label));
    if (d.hint) node.append(h('div', { class: 'hint' }, d.hint));
    refresh = c => { cb.checked = !!readVal(d, c); };
  } else if (d.type === 'seg') {
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': d.label || d.path });
    d.options.forEach(([v, t]) => seg.append(h('button', { 'data-v': v, 'aria-pressed': 'false', onclick: () => commit(d, v) }, t)));
    if (d.label) node.append(h('div', { class: 'lab' }, d.label));
    node.append(seg);
    refresh = c => { const v = readVal(d, c); $$('button', seg).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === String(v)))); };
  } else if (d.type === 'row') {
    const row = h('div', { class: 'row' }), ins = [];
    d.items.forEach(it => {
      const id = uid + '_' + ins.length;
      const dd = { sec: d.sec, path: it.path };
      const num = numberInput({ id, step: it.step, min: it.min, max: it.max, style: 'width:100%' }, v => commit(dd, clamp(v, it.min, it.max)));
      ins.push([num, it]);
      row.append(h('div', { class: 'ctl', style: 'flex:1' }, h('label', { for: id }, it.label), num));
    });
    node.append(row);
    refresh = c => ins.forEach(([num, it]) => { if (document.activeElement !== num) num.value = Number(getPath(c, it.path)).toFixed(decimals(it.step)); });
  } else if (d.type === 'matrix') {
    const grid = h('div', { class: 'mat' }), ins = [];
    for (let i = 0; i < 9; i++) { const dd = { sec: d.sec, set: (cfg, v) => { cfg.observer.camera.ccm.matrix[i] = v; } }; ins.push(numberInput({ step: 0.001, style: 'width:100%' }, v => commit(dd, v))); grid.append(ins[i]); }
    node.append(h('div', { class: 'lab' }, 'Camera RGB (white balanced) to XYZ'), grid);
    refresh = c => ins.forEach((n, i) => { if (document.activeElement !== n) n.value = c.observer.camera.ccm.matrix[i].toFixed(4); });
  } else if (d.type === 'gauss') {
    const rows = [];
    node.append(h('div', { class: 'lab' }, 'Emitters: centre, FWHM (nm), weight'));
    for (let i = 0; i < 3; i++) {
      const mk = (key, min, max, step) => numberInput({ step, 'aria-label': `Emitter ${i + 1} ${key}`, style: 'width:100%' }, v => commit({ sec: 'illum', set: (cfg, val) => { cfg.illum.peaks[i][key] = clamp(val, min, max); } }, v));
      const c = mk('c', 380, 780, 1), w = mk('w', 5, 300, 1), a = mk('a', 0, 10, 0.05);
      rows.push({ c, w, a });
      node.append(h('div', { class: 'row' }, c, w, a));
    }
    refresh = cfg => rows.forEach((r, i) => ['c', 'w', 'a'].forEach(k => { if (document.activeElement !== r[k]) r[k].value = cfg.illum.peaks[i][k]; }));
  } else if (d.type === 'html') {
    refresh = c => d.render(c, node);
  } else if (d.type === 'readout') {
    refresh = c => { node.innerHTML = ''; const kv = d.render(c); if (kv.length) { const g = h('div', { class: 'kv', style: 'grid-template-columns:auto 1fr' }); kv.forEach(([k, v]) => g.append(h('span', {}, k), h('span', { style: 'color:var(--ink)' }, v))); node.append(g); } };
  } else if (d.type === 'illumInfo') {
    const cv = h('canvas', { class: 'mini', role: 'button', tabindex: 0, 'aria-label': 'Illuminant spectrum. Open it in a large window with colour rendering details', title: 'Click to explore this light in a large window', style: 'cursor:zoom-in' }), kv = h('div', { class: 'kv' });
    cv.addEventListener('click', () => openExplorer('lights', cv));
    cv.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openExplorer('lights', cv); } });
    node.append(cv, kv);
    refresh = c => { drawIllumMini(cv, kv); };
  }
  return { d, node, refresh };
}
function buildControls() {
  const root = $('#controls'); root.innerHTML = '';
  for (const sec of SECTIONS) {
    const body = h('div', { class: 'sec-body', 'data-sec': sec.id });
    const meta = h('span', { class: 'meta' });
    const linkBtn = sec.linkable ? h('button', { class: 'link', 'data-sec': sec.id, title: 'The Reference follows the Test light for this section', onclick: ev => { ev.preventDefault(); ev.stopPropagation(); toggleLink(sec.id); } }, 'Linked to Test') : null;
    const det = h('details', { class: 'sec', 'data-sec': sec.id }, h('summary', {}, sec.title, meta, linkBtn), body);
    if (sec.open) det.open = true;
    root.append(det);
    for (const d of CTL.filter(x => x.sec === sec.id)) { const c = makeControl(d); ctlRefs.push(c); body.append(c.node); }
    sec.metaEl = meta; sec.linkEl = linkBtn; sec.bodyEl = body;
  }
}
function toggleLink(id) {
  if (state.active !== 'B') return;
  state.link[id] = !state.link[id];
  if (!state.link[id]) state.B[id] = clone(state.A[id]);   // become independent starting from what B showed
  afterChange(false);
}
function refreshControls() {
  const slot = state.active, cfg = resolved(slot);
  $('#panel').classList.toggle('adv', !!state.advanced); document.body.classList.toggle('adv', !!state.advanced);
  for (const r of ctlRefs) {
    const show = !r.d.show || r.d.show(cfg);
    r.node.hidden = !show;
    if (show) r.refresh(cfg);
  }
  for (const sec of SECTIONS) {
    sec.metaEl.textContent = sec.meta(cfg);
    const linked = slot === 'B' && sec.linkable && state.link[sec.id];
    sec.bodyEl.classList.toggle('linked', !!linked);
    if (sec.linkEl) {
      sec.linkEl.hidden = slot !== 'B';
      sec.linkEl.setAttribute('aria-pressed', String(!!state.link[sec.id]));
      sec.linkEl.textContent = state.link[sec.id] ? 'Linked to Test' : 'Independent';
    }
  }
  $('#summary').innerHTML = `<b style="color:var(--a)">Test</b> ${esc(slotLabel('A'))}<br><b style="color:var(--b)">Reference</b> ${esc(slotLabel('B'))}`;
  $$('.slot').forEach(b => b.setAttribute('aria-selected', String(b.dataset.slot === slot)));
}
