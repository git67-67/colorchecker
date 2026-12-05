/* ColorChecker engine.
 * Modules follow the specification: spectral_input, spectral_formation, human_observer,
 * camera_model, white_balance, colour_correction, tone_mapping, gamut_mapping,
 * display_encoding, render. Pure functions on typed arrays, no DOM access.
 */
const Spectral = (function () {
'use strict';

/* ============================================================ math helpers */
const M3 = {
  I: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  mul(a, b) {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
  },
  vec(a, v) {
    return [a[0] * v[0] + a[1] * v[1] + a[2] * v[2], a[3] * v[0] + a[4] * v[1] + a[5] * v[2], a[6] * v[0] + a[7] * v[1] + a[8] * v[2]];
  },
  det(m) { return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]); },
  inv(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-18) return M3.I.slice();
    const s = 1 / det;
    return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s,
            B * s, (a * i - c * g) * s, -(a * f - c * d) * s,
            C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
  },
  diag(d) { return [d[0], 0, 0, 0, d[1], 0, 0, 0, d[2]]; },
  T(m) { return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]; }
};
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;

/* ============================================================ spectral_input */
const SI = {
  grid(start, step, n) { const g = new Float64Array(n); for (let i = 0; i < n; i++) g[i] = start + i * step; return g; },
  step(wl) {
    if (wl.length < 2) return 1;
    return (wl[wl.length - 1] - wl[0]) / (wl.length - 1);
  },
  /* Linear interpolation with explicit out-of-range behaviour. */
  interp(sw, sv, x, outside) {
    const n = sw.length;
    if (x <= sw[0]) return (x < sw[0] - 1e-9 && outside === 'zero') ? 0 : sv[0];
    if (x >= sw[n - 1]) return (x > sw[n - 1] + 1e-9 && outside === 'zero') ? 0 : sv[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (sw[mid] <= x) lo = mid; else hi = mid; }
    const t = (x - sw[lo]) / (sw[hi] - sw[lo]);
    return sv[lo] + (sv[hi] - sv[lo]) * t;
  },
  /* Resample onto dst grid. Coarser targets use a triangular kernel one step wide so that
   * line spectra keep their energy; finer targets use linear interpolation. */
  resample(sw, sv, dw, outside = 'zero') {
    const out = new Float64Array(dw.length);
    const sStep = SI.step(sw), dStep = SI.step(dw);
    if (dw.length > 1 && dStep > sStep * 1.5) {
      const h = Math.round(dStep);
      for (let i = 0; i < dw.length; i++) {
        let s = 0, ws = 0;
        for (let t = -h; t <= h; t++) {
          const w = 1 - Math.abs(t) / h;
          s += w * SI.interp(sw, sv, dw[i] + t, outside); ws += w;
        }
        out[i] = s / ws;
      }
    } else {
      for (let i = 0; i < dw.length; i++) out[i] = SI.interp(sw, sv, dw[i], outside);
    }
    return out;
  },
  /* ---- general resampling for imported data (any spacing, any range) ----
   * opts.interp : 'linear' | 'pchip' (shape-preserving cubic, no overshoot; good for smooth reflectances)
   * opts.lo/hi  : what to do below / above the measured range:
   *               'zero'  = nothing there,  'hold' = repeat the end value,
   *               'trend' = continue the slope of the last few samples, never below 0 and never above the data maximum. */
  pchipSlopes(x, y) {
    const n = x.length, m = new Float64Array(n);
    if (n < 2) return m;
    const hh = [], d = [];
    for (let i = 0; i < n - 1; i++) { hh[i] = x[i + 1] - x[i]; d[i] = (y[i + 1] - y[i]) / hh[i]; }
    if (n === 2) { m[0] = m[1] = d[0]; return m; }
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else { const w1 = 2 * hh[i] + hh[i - 1], w2 = hh[i] + 2 * hh[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
    }
    const end = (h0, h1, d0, d1) => {
      let s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
      if (s * d0 <= 0) s = 0; else if (d0 * d1 <= 0 && Math.abs(s) > 3 * Math.abs(d0)) s = 3 * d0;
      return s;
    };
    m[0] = end(hh[0], hh[1], d[0], d[1]);
    m[n - 1] = end(hh[n - 2], hh[n - 3], d[n - 2], d[n - 3]);
    return m;
  },
  /* Sort ascending and merge duplicate wavelengths (mean). */
  cleanTable(wl, v) {
    const idx = Array.from(wl, (_, i) => i).filter(i => Number.isFinite(wl[i]) && Number.isFinite(v[i])).sort((a, b) => wl[a] - wl[b]);
    const ow = [], ov = [];
    for (const i of idx) {
      if (ow.length && Math.abs(ow[ow.length - 1] - wl[i]) < 1e-9) { ov[ov.length - 1] = (ov[ov.length - 1] + v[i]) / 2; continue; }
      ow.push(wl[i]); ov.push(v[i]);
    }
    return { wl: Float64Array.from(ow), v: Float64Array.from(ov) };
  },
  makeInterp(sw, sv, opts = {}) {
    const { wl, v } = SI.cleanTable(sw, sv), n = wl.length;
    const interp = opts.interp || 'linear', lo = opts.lo || 'hold', hi = opts.hi || 'hold';
    if (n === 0) return () => 0;
    if (n === 1) return () => v[0];
    const m = interp === 'pchip' ? SI.pchipSlopes(wl, v) : null;
    let vmax = 0; for (const a of v) if (a > vmax) vmax = a;
    const tail = (atEnd) => {                                   // slope over the last ~4 samples (at least 15 nm)
      const k = Math.min(n, 4);
      const a = atEnd ? n - k : 0, b = atEnd ? n - 1 : k - 1;
      return (v[b] - v[a]) / (wl[b] - wl[a] || 1);
    };
    const slopeLo = tail(false), slopeHi = tail(true);
    return x => {
      if (x < wl[0]) {
        if (lo === 'zero') return 0;
        if (lo === 'trend') return clamp(v[0] + slopeLo * (x - wl[0]), 0, vmax);
        return v[0];
      }
      if (x > wl[n - 1]) {
        if (hi === 'zero') return 0;
        if (hi === 'trend') return clamp(v[n - 1] + slopeHi * (x - wl[n - 1]), 0, vmax);
        return v[n - 1];
      }
      let a = 0, b = n - 1;
      while (b - a > 1) { const mid = (a + b) >> 1; if (wl[mid] <= x) a = mid; else b = mid; }
      const h0 = wl[b] - wl[a], t = (x - wl[a]) / h0;
      if (!m) return v[a] + (v[b] - v[a]) * t;
      const t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * v[a] + (t3 - 2 * t2 + t) * h0 * m[a] + (-2 * t3 + 3 * t2) * v[b] + (t3 - t2) * h0 * m[b];
    };
  },
  /* Resample any table onto dw. Where the destination is coarser than the source the values are averaged
   * (triangular kernel one destination step wide), so narrow peaks keep their energy. */
  resample2(sw, sv, dw, opts = {}) {
    const f = SI.makeInterp(sw, sv, opts), out = new Float64Array(dw.length);
    const { wl } = SI.cleanTable(sw, sv);
    const sStep = wl.length > 1 ? (wl[wl.length - 1] - wl[0]) / (wl.length - 1) : 1, dStep = SI.step(dw);
    if (dw.length > 1 && dStep > sStep * 1.5) {
      const hk = Math.round(dStep);
      for (let i = 0; i < dw.length; i++) {
        let s = 0, ws = 0;
        for (let t = -hk; t <= hk; t++) { const w = 1 - Math.abs(t) / hk; s += w * f(dw[i] + t); ws += w; }
        out[i] = s / ws;
      }
    } else for (let i = 0; i < dw.length; i++) out[i] = f(dw[i]);
    return out;
  },
  /* Trapezoid integration weights (nm) for a uniform or non-uniform grid. */
  dl(wl) {
    const n = wl.length, d = new Float64Array(n);
    if (n === 1) { d[0] = 1; return d; }
    for (let i = 0; i < n; i++) {
      const a = i > 0 ? wl[i] - wl[i - 1] : 0, b = i < n - 1 ? wl[i + 1] - wl[i] : 0;
      d[i] = 0.5 * (a + b);
    }
    return d;
  },
  /* Parse "wavelength, v1, v2, ..." text (comma, semicolon, tab or space separated). */
  parseTable(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t[0] === '#') continue;
      const parts = t.split(/[,;\t ]+/).filter(s => s.length);
      const nums = parts.map(Number);
      if (nums.length >= 2 && nums.every(Number.isFinite)) rows.push(nums);
    }
    if (rows.length < 2) throw new Error('No numeric rows found. Expected "wavelength, value" pairs.');
    const ncol = rows[0].length - 1;
    const wl = new Float64Array(rows.length), cols = [];
    for (let c = 0; c < ncol; c++) cols.push(new Float64Array(rows.length));
    rows.forEach((r, i) => { wl[i] = r[0]; for (let c = 0; c < ncol; c++) cols[c][i] = r[c + 1] ?? 0; });
    const order = Array.from(wl.keys()).sort((a, b) => wl[a] - wl[b]);
    const wl2 = new Float64Array(order.map(i => wl[i]));
    return { wl: wl2, cols: cols.map(c => new Float64Array(order.map(i => c[i]))) };
  },
  /* NumPy .npy reader (little endian, C order). */
  parseNPY(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] !== 0x93 || String.fromCharCode(...u8.slice(1, 6)) !== 'NUMPY') throw new Error('Not a .npy file.');
    const major = u8[6];
    const dv = new DataView(buf);
    const hl = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true);
    const off = (major === 1 ? 10 : 12);
    const header = new TextDecoder().decode(u8.slice(off, off + hl));
    const descr = /'descr':\s*'([^']+)'/.exec(header)[1];
    const fortran = /'fortran_order':\s*(True|False)/.exec(header)[1] === 'True';
    const shape = /'shape':\s*\(([^)]*)\)/.exec(header)[1].split(',').map(s => s.trim()).filter(Boolean).map(Number);
    if (fortran) throw new Error('Fortran-ordered arrays are not supported. Save with np.ascontiguousarray.');
    const start = off + hl, n = shape.reduce((a, b) => a * b, 1);
    const code = descr.replace(/[<>|=]/, '');
    const be = descr[0] === '>';
    const sizes = { f4: 4, f8: 8, u1: 1, u2: 2, i2: 2, i4: 4, u4: 4 };
    if (!(code in sizes)) throw new Error('Unsupported dtype ' + descr);
    const out = new Float32Array(n);
    const sz = sizes[code];
    const get = { f4: 'getFloat32', f8: 'getFloat64', u1: 'getUint8', u2: 'getUint16', i2: 'getInt16', i4: 'getInt32', u4: 'getUint32' }[code];
    for (let i = 0; i < n; i++) out[i] = dv[get](start + i * sz, !be);
    return { shape, data: out };
  },
  /* ENVI header + raw data. Returns cube (h, w, bands) as Float32Array, BIP order. */
  parseENVI(hdrText, buf) {
    const hdr = {};
    const re = /^\s*([A-Za-z0-9_ ]+?)\s*=\s*(\{[^}]*\}|[^\n\r]*)/gm;
    let m;
    while ((m = re.exec(hdrText))) hdr[m[1].toLowerCase().trim()] = m[2].trim();
    const num = k => Number(hdr[k]);
    const w = num('samples'), h = num('lines'), B = num('bands');
    const dt = num('data type'), il = (hdr['interleave'] || 'bsq').toLowerCase();
    const be = num('byte order') === 1, off = num('header offset') || 0;
    const T = { 1: ['getUint8', 1], 2: ['getInt16', 2], 3: ['getInt32', 4], 4: ['getFloat32', 4], 5: ['getFloat64', 8], 12: ['getUint16', 2], 13: ['getUint32', 4] }[dt];
    if (!T) throw new Error('Unsupported ENVI data type ' + dt);
    const dv = new DataView(buf);
    const raw = new Float32Array(w * h * B);
    for (let i = 0; i < raw.length; i++) raw[i] = dv[T[0]](off + i * T[1], !be);
    const out = new Float32Array(w * h * B);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let b = 0; b < B; b++) {
      let idx;
      if (il === 'bip') idx = (y * w + x) * B + b;
      else if (il === 'bil') idx = (y * B + b) * w + x;
      else idx = (b * h + y) * w + x;
      out[(y * w + x) * B + b] = raw[idx];
    }
    let wl = null;
    if (hdr['wavelength']) wl = hdr['wavelength'].replace(/[{}]/g, '').split(',').map(Number).filter(Number.isFinite);
    let scale = Number(hdr['reflectance scale factor']) || 1;
    const units = (hdr['wavelength units'] || '').toLowerCase();
    if (wl && /micro|um/.test(units)) wl = wl.map(v => v * 1000);
    return { w, h, bands: B, data: out, wl, scale };
  },

  /* ---- illuminant generators (all return Float64Array on grid wl) ---- */
  planck(wl, T) {
    const out = new Float64Array(wl.length), c2 = 1.4388e7;
    for (let i = 0; i < wl.length; i++) {
      const l = wl[i]; out[i] = Math.pow(l, -5) / (Math.exp(c2 / (l * T)) - 1);
    }
    return out;
  },
  daylightXY(T) {
    const x = T <= 7000 ? 0.244063 + 0.09911e3 / T + 2.9678e6 / (T * T) - 4.6070e9 / (T * T * T)
                        : 0.237040 + 0.24748e3 / T + 1.9018e6 / (T * T) - 2.0064e9 / (T * T * T);
    return [x, -3.000 * x * x + 2.870 * x - 0.275];
  },
  /* CIE D-series from the tabulated S0, S1, S2 basis functions (5 nm tables). */
  daylight(wl, T, daylightData, tabGrid) {
    const [x, y] = SI.daylightXY(T);
    const d = 0.0241 + 0.2562 * x - 0.7341 * y;
    const M1 = (-1.3515 - 1.7703 * x + 5.9114 * y) / d, M2 = (0.0300 - 31.4424 * x + 30.0717 * y) / d;
    const s0 = SI.resample(tabGrid, daylightData.S0, wl), s1 = SI.resample(tabGrid, daylightData.S1, wl), s2 = SI.resample(tabGrid, daylightData.S2, wl);
    const out = new Float64Array(wl.length);
    for (let i = 0; i < wl.length; i++) out[i] = Math.max(0, s0[i] + M1 * s1[i] + M2 * s2[i]);
    return out;
  },
  gaussians(wl, peaks) {
    const out = new Float64Array(wl.length);
    for (const p of peaks) {
      if (!(p.a > 0) || !(p.w > 0)) continue;
      const s = p.w / 2.3548;
      for (let i = 0; i < wl.length; i++) out[i] += p.a * Math.exp(-0.5 * ((wl[i] - p.c) / s) ** 2);
    }
    return out;
  },
  peakNorm(a) { let m = 0; for (const v of a) if (v > m) m = v; const o = new Float64Array(a.length); if (m > 0) for (let i = 0; i < a.length; i++) o[i] = a[i] / m; return o; },

  /* ---- scenes ---- */
  /* Reconstruct a reflectance cube from stored basis coefficients, optionally extended to 380-780 nm by edge hold. */
  cubeFromBasisJSON(js, extend) {
    const B0 = js.wl.n, K = js.k, step = js.wl.step;
    const wl0 = SI.grid(js.wl.start, step, B0);
    let lo = 0, hi = 0;
    if (extend) { lo = Math.round((js.wl.start - 380) / step); hi = Math.round((780 - (js.wl.start + step * (B0 - 1))) / step); lo = Math.max(lo, 0); hi = Math.max(hi, 0); }
    const B = B0 + lo + hi;
    const wl = SI.grid(js.wl.start - lo * step, step, B);
    const RB = new Float32Array(K * B);
    for (let k = 0; k < K; k++) for (let b = 0; b < B; b++) RB[k * B + b] = js.rbasis[k][clamp(b - lo, 0, B0 - 1)];
    const bin = atob(js.coef), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const coef = new Float32Array(bytes.buffer);
    const n = js.w * js.h, data = new Float32Array(n * B);
    for (let p = 0; p < n; p++) {
      const cp = p * K, o = p * B;
      for (let b = 0; b < B; b++) {
        let s = 0;
        for (let k = 0; k < K; k++) s += coef[cp + k] * RB[k * B + b];
        data[o + b] = s > 0 ? s : 0;
      }
    }
    return { w: js.w, h: js.h, B, wl, data, name: js.name, kind: 'scene' };
  },
  /* Colour chart: any number of patches in a grid on a dark frame.
   * opts: cols (default 6), order 'row' (reading order) or 'col' (index = col * rows + row, like the ColorChecker SG),
   *       patch / gap / border in pixels (default from the patch count), frame (reflectance of the frame), names, name, kind. */
  chartCube(spectra, wl, opts = {}) {
    const n = spectra.length, cols = Math.max(1, Math.min(opts.cols || 6, n)), rows = Math.ceil(n / cols);
    const P = opts.patch || (n <= 30 ? 36 : n <= 60 ? 28 : n <= 110 ? 22 : 18);
    const G = opts.gap ?? Math.max(2, Math.round(P / 7)), Bd = opts.border ?? Math.max(6, Math.round(P / 4));
    const w = Bd * 2 + cols * P + (cols - 1) * G, h = Bd * 2 + rows * P + (rows - 1) * G, B = wl.length;
    const data = new Float32Array(w * h * B), frame = opts.frame ?? 0.04;
    data.fill(frame);
    const patches = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const idx = opts.order === 'col' ? c * rows + r : r * cols + c;
      if (idx >= n) continue;
      const x0 = Bd + c * (P + G), y0 = Bd + r * (P + G);
      patches.push({ idx, x0, y0, x1: x0 + P, y1: y0 + P, row: r, col: c });
      const sp = spectra[idx];
      for (let y = y0; y < y0 + P; y++) for (let x = x0; x < x0 + P; x++) {
        const o = (y * w + x) * B;
        for (let b = 0; b < B; b++) data[o + b] = sp[b];
      }
    }
    return { w, h, B, wl, data, name: opts.name || 'Colour chart', kind: 'chart', patches, cols, rows, names: opts.names || null, transmittance: opts.kind === 'transmittance' };
  },
  /* One-pixel-per-spectrum cube, used by tests and by the validation panel. */
  stripCube(spectra, wl) {
    const n = spectra.length, B = wl.length, data = new Float32Array(n * B);
    spectra.forEach((s, i) => { for (let b = 0; b < B; b++) data[i * B + b] = s[b]; });
    return { w: n, h: 1, B, wl, data, name: 'strip', kind: 'strip' };
  },
  /* Cube from user data. */
  cubeFromArray(data, w, h, wl, scale = 1, extend = true) {
    const B = wl.length;
    if (scale !== 1) for (let i = 0; i < data.length; i++) data[i] *= scale;
    let cube = { w, h, B, wl: Float64Array.from(wl), data, name: 'Custom cube', kind: 'user' };
    if (extend) cube = SI.extendCube(cube, 380, 780);
    return cube;
  },
  extendCube(cube, lo, hi) {
    const step = SI.step(cube.wl);
    const nlo = Math.max(0, Math.round((cube.wl[0] - lo) / step)), nhi = Math.max(0, Math.round((hi - cube.wl[cube.B - 1]) / step));
    if (nlo === 0 && nhi === 0) return cube;
    const B2 = cube.B + nlo + nhi, wl = SI.grid(cube.wl[0] - nlo * step, step, B2), n = cube.w * cube.h;
    const data = new Float32Array(n * B2);
    for (let p = 0; p < n; p++) {
      const o = p * B2, s = p * cube.B;
      for (let b = 0; b < B2; b++) data[o + b] = cube.data[s + clamp(b - nlo, 0, cube.B - 1)];
    }
    return Object.assign({}, cube, { B: B2, wl, data });
  },
  /* Box downsample, used for fast previews and sweep tiles. */
  downsample(cube, f) {
    if (f <= 1) return cube;
    const w2 = Math.floor(cube.w / f), h2 = Math.floor(cube.h / f), B = cube.B, data = new Float32Array(w2 * h2 * B), inv = 1 / (f * f);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
      const o = (y * w2 + x) * B;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) {
        const s = ((y * f + dy) * cube.w + (x * f + dx)) * B;
        for (let b = 0; b < B; b++) data[o + b] += cube.data[s + b];
      }
      for (let b = 0; b < B; b++) data[o + b] *= inv;
    }
    return Object.assign({}, cube, { w: w2, h: h2, data, patches: cube.patches ? cube.patches.map(p => ({ idx: p.idx, x0: Math.floor(p.x0 / f), y0: Math.floor(p.y0 / f), x1: Math.ceil(p.x1 / f), y1: Math.ceil(p.y1 / f) })) : undefined });
  },
  spectrumAt(cube, x, y) {
    const o = (y * cube.w + x) * cube.B;
    return cube.data.subarray(o, o + cube.B);
  }
};

/* ============================================================ spectral_formation */
const SF = {
  /* Integration weights k * E * S * dl for one sensor/observer curve. */
  weights(E, S, dl, k = 1) {
    const w = new Float64Array(E.length);
    for (let i = 0; i < w.length; i++) w[i] = k * E[i] * S[i] * dl[i];
    return w;
  },
  /* sum_lambda R(lambda) * W(lambda) for every pixel and each of the 3 weight vectors. */
  project(cube, W3) {
    const n = cube.w * cube.h, B = cube.B, out = new Float32Array(n * 3);
    const W0 = W3[0], W1 = W3[1], W2 = W3[2], d = cube.data;
    for (let p = 0, o = 0; p < n; p++, o += B) {
      let a = 0, b = 0, c = 0;
      for (let i = 0; i < B; i++) { const r = d[o + i]; a += r * W0[i]; b += r * W1[i]; c += r * W2[i]; }
      out[p * 3] = a; out[p * 3 + 1] = b; out[p * 3 + 2] = c;
    }
    return out;
  },
  integrate(spec, W) { let s = 0; for (let i = 0; i < W.length; i++) s += spec[i] * W[i]; return s; },
  /* L(lambda) = R(lambda) * E(lambda), for display and inspection only. */
  stimulus(R, E) { const L = new Float64Array(R.length); for (let i = 0; i < L.length; i++) L[i] = R[i] * E[i]; return L; }
};

/* ============================================================ colour science helpers */
const CS = {
  xyToXYZ(x, y) { return [x / y, 1, (1 - x - y) / y]; },
  XYZtoxy(X, Y, Z) { const s = X + Y + Z; return s > 0 ? [X / s, Y / s] : [1 / 3, 1 / 3]; },
  XYZtoUV(X, Y, Z) { const d = X + 15 * Y + 3 * Z; return d > 0 ? [4 * X / d, 9 * Y / d] : [0.2105, 0.4737]; },
  XYZtoLab(xyz, w) {
    const f = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    const fx = f(xyz[0] / w[0]), fy = f(xyz[1] / w[1]), fz = f(xyz[2] / w[2]);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  },
  LabtoXYZ(lab, w) {
    const fy = (lab[0] + 16) / 116, fx = fy + lab[1] / 500, fz = fy - lab[2] / 200;
    const finv = t => { const t3 = t * t * t; return t3 > 216 / 24389 ? t3 : (116 * t - 16) / (24389 / 27); };
    return [w[0] * finv(fx), w[1] * (lab[0] > 8 ? fy * fy * fy : lab[0] / (24389 / 27)), w[2] * finv(fz)];
  },
  deltaE2000(l1, l2) {
    const rad = Math.PI / 180, deg = 180 / Math.PI;
    const [L1, a1, b1] = l1, [L2, a2, b2] = l2;
    const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cb = (C1 + C2) / 2;
    const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
    const ap1 = (1 + G) * a1, ap2 = (1 + G) * a2;
    const Cp1 = Math.hypot(ap1, b1), Cp2 = Math.hypot(ap2, b2);
    let hp1 = Math.atan2(b1, ap1) * deg; if (hp1 < 0) hp1 += 360;
    let hp2 = Math.atan2(b2, ap2) * deg; if (hp2 < 0) hp2 += 360;
    const dLp = L2 - L1, dCp = Cp2 - Cp1;
    let dhp = 0;
    if (Cp1 * Cp2 !== 0) { dhp = hp2 - hp1; if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360; }
    const dHp = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin(dhp * rad / 2);
    const Lbp = (L1 + L2) / 2, Cbp = (Cp1 + Cp2) / 2;
    let hbp = hp1 + hp2;
    if (Cp1 * Cp2 !== 0) { if (Math.abs(hp1 - hp2) > 180) hbp += hp1 + hp2 < 360 ? 360 : -360; hbp /= 2; }
    const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.20 * Math.cos((4 * hbp - 63) * rad);
    const dTh = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
    const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
    const Sl = 1 + 0.015 * (Lbp - 50) ** 2 / Math.sqrt(20 + (Lbp - 50) ** 2), Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * T;
    const Rt = -Math.sin(2 * dTh * rad) * Rc;
    return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
  },
  xyToUV60(x, y) { const d = -2 * x + 12 * y + 3; return [4 * x / d, 6 * y / d]; },
  uv60ToXY(u, v) { const d = 2 * u - 8 * v + 4; return [3 * u / d, 2 * v / d]; },
  /* How a colour moved from a reference rendering to a test rendering, in CIELAB:
   * lightness change, chroma change, hue-angle change (degrees, signed, short way round) and the a*b* vector. */
  shift(labR, labT) {
    const Cr = Math.hypot(labR[1], labR[2]), Ct = Math.hypot(labT[1], labT[2]);
    let hr = Math.atan2(labR[2], labR[1]) * 180 / Math.PI, ht = Math.atan2(labT[2], labT[1]) * 180 / Math.PI;
    let dh = ht - hr; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
    if (Cr < 1 || Ct < 1) dh = 0;                       // hue is meaningless for near-neutral colours
    return { dL: labT[0] - labR[0], dC: Ct - Cr, dh, da: labT[1] - labR[1], db: labT[2] - labR[2], Cr, Ct, hr, ht };
  },
  /* Planckian locus in CIE 1960 (u, v), tabulated once from the 1931 CMFs. */
  _locus: null,
  buildLocus(cmf, wl) {
    const dl = SI.dl(wl), T = [], uv = [];
    for (let t = 1000; t <= 40000; t *= 1.004) {
      const E = SI.planck(wl, t);
      let X = 0, Y = 0, Z = 0;
      for (let i = 0; i < wl.length; i++) { X += E[i] * cmf[0][i] * dl[i]; Y += E[i] * cmf[1][i] * dl[i]; Z += E[i] * cmf[2][i] * dl[i]; }
      const d = X + 15 * Y + 3 * Z;
      T.push(t); uv.push([4 * X / d, 6 * Y / d]);
    }
    CS._locus = { T, uv };
  },
  /* CCT and Duv by dense table search with parabolic refinement (1960 UCS). */
  cctDuv(x, y) {
    if (!CS._locus) return { cct: NaN, duv: NaN };
    const d = -2 * x + 12 * y + 3, u = 4 * x / d, v = 6 * y / d;
    const { T, uv } = CS._locus;
    let best = 0, bd = Infinity;
    for (let i = 0; i < T.length; i++) { const dd = (uv[i][0] - u) ** 2 + (uv[i][1] - v) ** 2; if (dd < bd) { bd = dd; best = i; } }
    const i = clamp(best, 1, T.length - 2);
    const dist = j => Math.hypot(uv[j][0] - u, uv[j][1] - v);
    const d0 = dist(i - 1), d1 = dist(i), d2 = dist(i + 1);
    const den = d0 - 2 * d1 + d2;
    const off = den !== 0 ? 0.5 * (d0 - d2) / den : 0;
    const lt = Math.log(T[i]) + off * (Math.log(T[i + 1]) - Math.log(T[i - 1])) / 2;
    const cct = Math.exp(lt);
    // signed distance: positive above the locus
    const j = best > 0 ? best - 1 : best, k2 = j + 1;
    const du = uv[k2][0] - uv[j][0], dv = uv[k2][1] - uv[j][1];
    const cross = du * (v - uv[j][1]) - dv * (u - uv[j][0]);
    const sign = cross * (du > 0 ? 1 : -1) >= 0 ? 1 : -1;
    return { cct, duv: sign * Math.sqrt(bd) };
  }
};

/* ============================================================ display / colour spaces */
const SPACES = {
  'sRGB': { name: 'sRGB', xy: [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]], white: 'D65' },
  'P3': { name: 'Display P3', xy: [[0.680, 0.320], [0.265, 0.690], [0.150, 0.060]], white: 'D65' },
  'Rec2020': { name: 'Rec. 2020', xy: [[0.708, 0.292], [0.170, 0.797], [0.131, 0.046]], white: 'D65' },
  'AdobeRGB': { name: 'Adobe RGB (1998)', xy: [[0.64, 0.33], [0.21, 0.71], [0.15, 0.06]], white: 'D65' }
};
const WHITES = {
  D65: [0.3127, 0.3290], D50: [0.3457, 0.3585], D55: [0.33242, 0.34743], D75: [0.29902, 0.31485],
  A: [0.44757, 0.40745], E: [1 / 3, 1 / 3], DCI: [0.314, 0.351]
};
const DISP = {
  /* RGB -> XYZ for primaries and white; white has Y = 1. */
  matrix(xyPrim, whiteXY) {
    const P = [];
    for (const [x, y] of xyPrim) P.push(CS.xyToXYZ(x, y));
    const Pm = [P[0][0], P[1][0], P[2][0], P[0][1], P[1][1], P[2][1], P[0][2], P[1][2], P[2][2]];
    const W = CS.xyToXYZ(whiteXY[0], whiteXY[1]);
    const S = M3.vec(M3.inv(Pm), W);
    return M3.mul(Pm, M3.diag(S));
  },
  /* White point for a CCT: CIE daylight locus above 4000 K, Planckian below. */
  whiteFromCCT(cct, cmf, wl) {
    if (cct >= 4000) return SI.daylightXY(cct);
    const dl = SI.dl(wl), E = SI.planck(wl, cct);
    let X = 0, Y = 0, Z = 0;
    for (let i = 0; i < wl.length; i++) { X += E[i] * cmf[0][i] * dl[i]; Y += E[i] * cmf[1][i] * dl[i]; Z += E[i] * cmf[2][i] * dl[i]; }
    return CS.XYZtoxy(X, Y, Z);
  },
  resolve(cfg, ctx) {
    const sp = SPACES[cfg.space] || SPACES.sRGB;
    let wxy;
    if (cfg.white === 'xy') wxy = [cfg.wx, cfg.wy];
    else if (cfg.white === 'cct') wxy = DISP.whiteFromCCT(cfg.cct, ctx.cmf1931, ctx.grid);
    else if (cfg.white === 'native' || !WHITES[cfg.white]) wxy = WHITES[sp.white];
    else wxy = WHITES[cfg.white];
    const toXYZ = DISP.matrix(sp.xy, wxy), fromXYZ = M3.inv(toXYZ);
    return { space: sp, whiteXY: wxy, whiteXYZ: CS.xyToXYZ(wxy[0], wxy[1]), toXYZ, fromXYZ, luma: [toXYZ[3], toXYZ[4], toXYZ[5]] };
  }
};

/* ============================================================ human_observer */
const HO = {
  CAT: {
    xyz: M3.I,
    vonkries: [0.40024, 0.7076, -0.08081, -0.2263, 1.16532, 0.0457, 0, 0, 0.91822],
    bradford: [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296],
    cat02: [0.7328, 0.4296, -0.1624, -0.7036, 1.6975, 0.0061, 0.0030, 0.0136, 0.9834],
    cat16: [0.401288, 0.650173, -0.051461, -0.250268, 1.204414, 0.045854, -0.002079, 0.048952, 0.953127]
  },
  /* XYZ -> XYZ adaptation matrix from white Ws to white Wd with degree of adaptation D. */
  adaptationMatrix(method, Ws, Wd, D = 1) {
    if (method === 'none' || D <= 0) return M3.I.slice();
    const M = HO.CAT[method] || HO.CAT.cat16, ls = M3.vec(M, Ws), ld = M3.vec(M, Wd);
    const g = [0, 1, 2].map(i => D * (ld[i] / ls[i]) + (1 - D));
    return M3.mul(M3.inv(M), M3.mul(M3.diag(g), M));
  },
  SURROUND: { average: { F: 1.0, c: 0.69, Nc: 1.0 }, dim: { F: 0.9, c: 0.59, Nc: 0.9 }, dark: { F: 0.8, c: 0.525, Nc: 0.8 } },
  autoD(LA, surround) {
    const F = HO.SURROUND[surround].F;
    return clamp(F * (1 - (1 / 3.6) * Math.exp((-LA - 42) / 92)), 0, 1);
  },
  /* CIECAM16 viewing conditions. XYZw on a 0..100 scale (Yw = 100). */
  cam16Viewing(XYZw, LA, Yb, surround, Dopt) {
    const S = HO.SURROUND[surround] || HO.SURROUND.average, M = HO.CAT.cat16;
    const Yw = XYZw[1], n = Yb / Yw, z = 1.48 + Math.sqrt(n), Nbb = 0.725 * Math.pow(1 / n, 0.2);
    const D = (Dopt === null || Dopt === undefined) ? HO.autoD(LA, surround) : Dopt;
    const k = 1 / (5 * LA + 1), k4 = k ** 4;
    const FL = 0.2 * k4 * 5 * LA + 0.1 * (1 - k4) ** 2 * Math.cbrt(5 * LA);
    const RGBw = M3.vec(M, XYZw), Drgb = RGBw.map(v => D * Yw / v + 1 - D);
    const comp = v => { const a = Math.pow(FL * Math.abs(v) / 100, 0.42); return Math.sign(v) * 400 * a / (27.13 + a) + 0.1; };
    const Ra = RGBw.map((v, i) => comp(Drgb[i] * v));
    const Aw = (2 * Ra[0] + Ra[1] + Ra[2] / 20 - 0.305) * Nbb;
    return { c: S.c, Nc: S.Nc, F: S.F, n, z, Nbb, Ncb: Nbb, D, FL, Drgb, Aw, LA, Yb, XYZw, FL25: Math.pow(FL, 0.25) };
  },
  /* Forward CAM16 for one colour; returns {J, C, h(deg)}. */
  cam16Forward(vc, X, Y, Z) {
    const M = HO.CAT.cat16;
    const R = M[0] * X + M[1] * Y + M[2] * Z, G = M[3] * X + M[4] * Y + M[5] * Z, Bv = M[6] * X + M[7] * Y + M[8] * Z;
    const FL = vc.FL;
    const comp = v => { const a = Math.pow(FL * Math.abs(v) / 100, 0.42); return (v < 0 ? -1 : 1) * 400 * a / (27.13 + a) + 0.1; };
    const Ra = comp(vc.Drgb[0] * R), Ga = comp(vc.Drgb[1] * G), Ba = comp(vc.Drgb[2] * Bv);
    const a = Ra - 12 * Ga / 11 + Ba / 11, b = (Ra + Ga - 2 * Ba) / 9;
    let h = Math.atan2(b, a); if (h < 0) h += 2 * Math.PI;
    const et = 0.25 * (Math.cos(h + 2) + 3.8);
    const A = (2 * Ra + Ga + Ba / 20 - 0.305) * vc.Nbb;
    const J = 100 * Math.pow(Math.max(A, 0) / vc.Aw, vc.c * vc.z);
    const t = (50000 / 13 * vc.Nc * vc.Ncb * et * Math.hypot(a, b)) / (Ra + Ga + 1.05 * Ba);
    const C = Math.pow(Math.max(t, 0), 0.9) * Math.sqrt(J / 100) * Math.pow(1.64 - Math.pow(0.29, vc.n), 0.73);
    return { J, C, h: h * 180 / Math.PI, M: C * vc.FL25, Q: (4 / vc.c) * Math.sqrt(J / 100) * (vc.Aw + 4) * vc.FL25 };
  },
  cam16Inverse(vc, J, C, hdeg) {
    const Mi = HO.cam16InvM || (HO.cam16InvM = M3.inv(HO.CAT.cat16));
    const h = hdeg * Math.PI / 180;
    const t = Math.pow(C / (Math.max(Math.sqrt(J / 100), 1e-9) * Math.pow(1.64 - Math.pow(0.29, vc.n), 0.73)), 1 / 0.9);
    const et = 0.25 * (Math.cos(h + 2) + 3.8);
    const A = vc.Aw * Math.pow(Math.max(J, 0) / 100, 1 / (vc.c * vc.z));
    const p1 = (50000 / 13) * vc.Nc * vc.Ncb * et / (t || 1e-12), p2 = A / vc.Nbb + 0.305, p3 = 21 / 20;
    const sh = Math.sin(h), ch = Math.cos(h);
    let a, b;
    if (!(t > 0)) { a = 0; b = 0; }
    else if (Math.abs(sh) >= Math.abs(ch)) {
      const p4 = p1 / sh;
      b = p2 * (2 + p3) * (460 / 1403) / (p4 + (2 + p3) * (220 / 1403) * (ch / sh) - 27 / 1403 + p3 * (6300 / 1403));
      a = b * ch / sh;
    } else {
      const p5 = p1 / ch;
      a = p2 * (2 + p3) * (460 / 1403) / (p5 + (2 + p3) * (220 / 1403) - (27 / 1403 - p3 * (6300 / 1403)) * (sh / ch));
      b = a * sh / ch;
    }
    const Ra = (460 * p2 + 451 * a + 288 * b) / 1403, Ga = (460 * p2 - 891 * a - 261 * b) / 1403, Ba = (460 * p2 - 220 * a - 6300 * b) / 1403;
    const FL = vc.FL;
    const inv = v => { const x = clamp(Math.abs(v - 0.1), 0, 399.5); return Math.sign(v - 0.1) * (100 / FL) * Math.pow(27.13 * x / (400 - x), 1 / 0.42); };
    const Rc = inv(Ra) / vc.Drgb[0], Gc = inv(Ga) / vc.Drgb[1], Bc = inv(Ba) / vc.Drgb[2];
    return M3.vec(Mi, [Rc, Gc, Bc]);
  },
  /* Map an XYZ image (Y_white = 1) from scene viewing conditions to display viewing conditions. */
  cam16Map(xyz, vcS, vcD) {
    const n = xyz.length / 3, out = new Float32Array(xyz.length);
    for (let i = 0; i < n; i++) {
      const o = i * 3, f = HO.cam16Forward(vcS, xyz[o] * 100, xyz[o + 1] * 100, xyz[o + 2] * 100);
      const r = HO.cam16Inverse(vcD, f.J, f.C, f.h);
      out[o] = r[0] / 100; out[o + 1] = r[1] / 100; out[o + 2] = r[2] / 100;
    }
    return out;
  }
};

/* ============================================================ camera_model */
const CM = {
  /* Camera sensitivities on a scene grid. 'photon' curves are quantum-efficiency like (response per photon):
   * convert to response per unit energy with lambda / lambda_ref so photon conversion is counted once. */
  sensitivities(cam, wl, opts = {}) {
    const grid = opts.tabGrid, kind = opts.kind && opts.kind !== 'auto' ? opts.kind : cam.kind;
    const out = [];
    for (let c = 0; c < 3; c++) {
      const s = SI.resample(grid, cam.s[c], wl, 'zero');
      for (let i = 0; i < s.length; i++) {
        if (kind === 'photon') s[i] *= wl[i] / 550;
        if (opts.lens) s[i] *= CM.lensT(wl[i], opts.lens);
      }
      out.push(s);
    }
    return out;
  },
  /* Optional optics: neutral transmission with an IR-cut (hot mirror) edge. */
  lensT(l, lens) {
    let t = lens.trans ?? 1;
    if (lens.ircut) t *= 1 / (1 + Math.exp((l - lens.cutoff) / Math.max(lens.width, 1) * 1.0));
    return t;
  },
  /* Exposure: fraction of sensor full scale reached by the perfect diffuser (green channel). */
  exposureLevel(exp, sceneLw) {
    let level;
    if (exp.mode === 'manual') level = sceneLw * exp.t * exp.iso / (120 * exp.N * exp.N);
    else level = exp.level;
    return level * Math.pow(2, exp.ev || 0);
  },
  /* Sensor stage: saturation, black-level pedestal, shot and read noise, quantisation.
   * Input is relative to full scale (1 = saturation). Output is pedestal-subtracted and renormalised. */
  sensor(raw, o) {
    const n = raw.length, out = new Float32Array(n), ped = clamp(o.black || 0, 0, 0.5);
    let seed = (o.seed || 1) >>> 0;
    const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = () => { const u = Math.max(rnd(), 1e-12), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const FW = o.fullWell || 20000, rn = o.read || 0, levels = Math.pow(2, o.bits || 14) - 1;
    for (let i = 0; i < n; i++) {
      let s = Math.max(raw[i], 0);
      if (o.clip) s = Math.min(s, 1);
      let e = ped + s * (1 - ped);
      if (o.noise) { const el = e * FW; e = (el + Math.sqrt(Math.max(el, 0)) * gauss() + rn * gauss()) / FW; }
      if (o.clip) e = Math.min(e, 1);
      e = Math.max(e, 0);
      if (o.quantise) e = Math.round(e * levels) / levels;
      out[i] = Math.max((e - ped) / (1 - ped), 0);
    }
    return out;
  }
};

/* ============================================================ white_balance */
const WB = {
  /* Gains from the camera response to a perfect diffuser: g_k = target / white_k, with the
   * target equal to the brightest channel so that no channel is amplified below 1 (raw-converter convention). */
  gainsFromWhite(white) { const m = Math.max(white[0], white[1], white[2]); return [m / white[0], m / white[1], m / white[2]]; },
  grayWorld(img) {
    let r = 0, g = 0, b = 0; const n = img.length / 3;
    for (let i = 0; i < n; i++) { r += img[i * 3]; g += img[i * 3 + 1]; b += img[i * 3 + 2]; }
    return WB.gainsFromWhite([r, g, b]);
  },
  fromPixel(img, w, h, x, y, rad = 1) {
    let r = 0, g = 0, b = 0, c = 0;
    for (let yy = Math.max(0, y - rad); yy <= Math.min(h - 1, y + rad); yy++) for (let xx = Math.max(0, x - rad); xx <= Math.min(w - 1, x + rad); xx++) {
      const o = (yy * w + xx) * 3; r += img[o]; g += img[o + 1]; b += img[o + 2]; c++;
    }
    return WB.gainsFromWhite([r, g, b]);
  },
  apply(img, gains) {
    const out = new Float32Array(img.length);
    for (let i = 0; i < img.length; i += 3) { out[i] = img[i] * gains[0]; out[i + 1] = img[i + 1] * gains[1]; out[i + 2] = img[i + 2] * gains[2]; }
    return out;
  }
};

/* ============================================================ colour_correction */
const CC = {
  /* Least-squares 3x3 matrix M with M * rgb_i ~ xyz_i, optionally preserving the white (M * w = W). */
  fit(rgb, xyz, white) {
    const n = rgb.length / 3;
    // A = C C^T (3x3), T C^T (3x3)
    const A = new Array(9).fill(0), TC = new Array(9).fill(0);
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      A[a * 3 + b] += rgb[i * 3 + a] * rgb[i * 3 + b];
      TC[a * 3 + b] += xyz[i * 3 + a] * rgb[i * 3 + b];   // TC[row=xyz channel a][col=rgb channel b]
    }
    const Ai = M3.inv(A);
    let M = M3.mul(TC, Ai);
    if (white) {
      const w = white.rgb, W = white.xyz, Aw = M3.vec(Ai, w);
      const den = w[0] * Aw[0] + w[1] * Aw[1] + w[2] * Aw[2];
      const cur = M3.vec(M, w);
      for (let r = 0; r < 3; r++) { const k = (W[r] - cur[r]) / den; for (let c = 0; c < 3; c++) M[r * 3 + c] += k * Aw[c]; }
    }
    return M;
  },
  applyImg(M, img) {
    const out = new Float32Array(img.length);
    for (let i = 0; i < img.length; i += 3) {
      const r = img[i], g = img[i + 1], b = img[i + 2];
      out[i] = M[0] * r + M[1] * g + M[2] * b; out[i + 1] = M[3] * r + M[4] * g + M[5] * b; out[i + 2] = M[6] * r + M[7] * g + M[8] * b;
    }
    return out;
  }
};

/* ============================================================ tone_mapping */
const TM = {
  hable(x) { const A = 0.15, B = 0.50, C = 0.10, D = 0.20, E = 0.02, F = 0.30; return ((x * (A * x + C * B) + D * E) / (x * (A * x + B) + D * F)) - E / F; },
  /* Scalar curves f(x) on non-negative input. */
  curve(op, p) {
    switch (op) {
      case 'reinhard': { const Lw2 = Math.max(p.white, 1) ** 2; return x => x * (1 + x / Lw2) / (1 + x); }
      case 'hable': { const wp = TM.hable(11.2), bias = 2; return x => TM.hable(bias * x) / wp; }
      case 'aces': return x => clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1);
      default: return x => x;   // linear
    }
  },
  /* Tone map linear display RGB in place. Luminance-based with adjustable chromaticity preservation. */
  apply(rgb, p, luma) {
    const n = rgb.length / 3, f = TM.curve(p.op, p), pre = Math.pow(2, p.ev || 0) * (p.scale || 1);
    let gain = pre;
    if (p.auto) {   // Reinhard-style auto exposure: log-average luminance to the key value
      let s = 0, c = 0;
      for (let i = 0; i < n; i++) { const Y = luma[0] * rgb[i * 3] + luma[1] * rgb[i * 3 + 1] + luma[2] * rgb[i * 3 + 2]; if (Y > 1e-6) { s += Math.log(Y); c++; } }
      gain *= c ? 0.18 / Math.exp(s / c) : 1;
    }
    const chroma = p.chroma ?? 1;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const r = rgb[o] * gain, g = rgb[o + 1] * gain, b = rgb[o + 2] * gain;
      if (p.op === 'linear') { rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b; continue; }
      const Y = luma[0] * r + luma[1] * g + luma[2] * b;
      const k = Y > 1e-9 ? f(Y) / Y : 1;
      const lr = r * k, lg = g * k, lb = b * k;
      if (chroma >= 1) { rgb[o] = lr; rgb[o + 1] = lg; rgb[o + 2] = lb; }
      else {
        const cr = r > 0 ? f(r) : r, cg = g > 0 ? f(g) : g, cb = b > 0 ? f(b) : b;
        rgb[o] = lerp(cr, lr, chroma); rgb[o + 1] = lerp(cg, lg, chroma); rgb[o + 2] = lerp(cb, lb, chroma);
      }
    }
  }
};

/* ============================================================ gamut_mapping */
const GM = {
  stats(rgb) {
    const n = rgb.length / 3; let neg = 0, over = 0, out = 0;
    for (let i = 0; i < n; i++) {
      const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
      const lo = r < -1e-4 || g < -1e-4 || b < -1e-4, hi = r > 1 + 1e-4 || g > 1 + 1e-4 || b > 1 + 1e-4;
      if (lo) neg++; if (hi) over++; if (lo || hi) out++;
    }
    return { n, neg: neg / n, over: over / n, out: out / n };
  },
  /* ACES reference gamut compression distance function. */
  compress(x, thr, lim, pwr) {
    if (x < thr) return x;
    const s = (lim - thr) / Math.pow(Math.pow((1 - thr) / (lim - thr), -pwr) - 1, 1 / pwr);
    const d = (x - thr) / s;
    return thr + s * d / Math.pow(1 + Math.pow(d, pwr), 1 / pwr);
  },
  apply(rgb, p, luma) {
    const n = rgb.length / 3;
    const method = p.method || 'clip';
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      let r = rgb[o], g = rgb[o + 1], b = rgb[o + 2];
      if (method === 'desat') {
        const Y = clamp(luma[0] * r + luma[1] * g + luma[2] * b, 0, 1);
        let t = 1;
        for (const c of [r, g, b]) {
          if (c > 1) t = Math.min(t, (1 - Y) / (c - Y));
          else if (c < 0) t = Math.min(t, Y / (Y - c));
        }
        t = Math.max(t, 0);
        r = Y + t * (r - Y); g = Y + t * (g - Y); b = Y + t * (b - Y);
      } else if (method === 'compress') {
        const m = Math.max(r, g, b);
        if (m > 1) { r /= m; g /= m; b /= m; }
        const ach = Math.max(r, g, b);
        if (ach > 0) {
          const lim = p.limit || [1.147, 1.264, 1.312], thr = p.thr ?? 0.815, pw = p.power ?? 1.2;
          const ch = [r, g, b];
          for (let c = 0; c < 3; c++) {
            const d = (ach - ch[c]) / ach;
            ch[c] = ach - GM.compress(d, thr, lim[c], pw) * ach;
          }
          r = ch[0]; g = ch[1]; b = ch[2];
        }
      } else if (method === 'scale') {
        const m = Math.max(r, g, b);
        if (m > 1) { r /= m; g /= m; b /= m; }
      }
      rgb[o] = clamp(r, 0, 1); rgb[o + 1] = clamp(g, 0, 1); rgb[o + 2] = clamp(b, 0, 1);
    }
  }
};

/* ============================================================ display_encoding */
const DE = {
  oetf(name, g) {
    switch (name) {
      case 'srgb': return v => v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      case 'bt709': return v => v < 0.018 ? 4.5 * v : 1.099 * Math.pow(v, 0.45) - 0.099;
      case 'linear': return v => v;
      default: { const e = 1 / (g || 2.2); return v => Math.pow(v, e); }
    }
  },
  eotf(name, g) {
    switch (name) {
      case 'srgb': return v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      case 'bt709': return v => v < 0.081 ? v / 4.5 : Math.pow((v + 0.099) / 1.099, 1 / 0.45);
      case 'linear': return v => v;
      default: { const e = g || 2.2; return v => Math.pow(v, e); }
    }
  },
  /* Black level lift (display min/peak luminance), encode, quantise; fills RGBA bytes. */
  toRGBA(rgb, w, h, disp, enc, previewOpts) {
    const n = w * h, out = new Uint8ClampedArray(n * 4);
    const oet = DE.oetf(enc.name, enc.gamma), eot = DE.eotf(enc.name, enc.gamma), sOet = DE.oetf('srgb');
    const bits = enc.bits || 8, levels = Math.pow(2, bits) - 1, lift = clamp(enc.minLum / enc.peakLum, 0, 0.5) || 0;
    const emulate = previewOpts && previewOpts.mode === 'emulate';
    const Mrel = emulate ? M3.mul(SRGB_FROM_XYZ, disp.toXYZ) : null;
    for (let i = 0; i < n; i++) {
      let r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
      r = lift + (1 - lift) * clamp(r, 0, 1); g = lift + (1 - lift) * clamp(g, 0, 1); b = lift + (1 - lift) * clamp(b, 0, 1);
      let cr = Math.round(oet(r) * levels) / levels, cg = Math.round(oet(g) * levels) / levels, cb = Math.round(oet(b) * levels) / levels;
      if (emulate) {
        const lr = eot(cr), lg = eot(cg), lb = eot(cb);
        const R = Mrel[0] * lr + Mrel[1] * lg + Mrel[2] * lb, G = Mrel[3] * lr + Mrel[4] * lg + Mrel[5] * lb, B = Mrel[6] * lr + Mrel[7] * lg + Mrel[8] * lb;
        cr = sOet(clamp(R, 0, 1)); cg = sOet(clamp(G, 0, 1)); cb = sOet(clamp(B, 0, 1));
      }
      const o = i * 4;
      out[o] = cr * 255 + 0.5; out[o + 1] = cg * 255 + 0.5; out[o + 2] = cb * 255 + 0.5; out[o + 3] = 255;
    }
    return out;
  }
};
const SRGB_TO_XYZ = DISP.matrix(SPACES.sRGB.xy, WHITES.D65), SRGB_FROM_XYZ = M3.inv(SRGB_TO_XYZ);

/* ============================================================ illuminant analysis */
const ILL = {
  /* Spectrum -> {xyz (Y=1), xy, uv, cct, duv}. */
  analyse(E, cmf, wl) {
    const dl = SI.dl(wl); let X = 0, Y = 0, Z = 0;
    for (let i = 0; i < wl.length; i++) { X += E[i] * cmf[0][i] * dl[i]; Y += E[i] * cmf[1][i] * dl[i]; Z += E[i] * cmf[2][i] * dl[i]; }
    const xyz = [X / Y, 1, Z / Y], xy = CS.XYZtoxy(X, Y, Z), up = CS.XYZtoUV(X, Y, Z), cd = CS.cctDuv(xy[0], xy[1]);
    return { xyz, xy, upvp: up, cct: cd.cct, duv: cd.duv };
  },
  xyOf(E, cmf, wl) {
    const dl = SI.dl(wl); let X = 0, Y = 0, Z = 0;
    for (let i = 0; i < wl.length; i++) { X += E[i] * cmf[0][i] * dl[i]; Y += E[i] * cmf[1][i] * dl[i]; Z += E[i] * cmf[2][i] * dl[i]; }
    return CS.XYZtoxy(X, Y, Z);
  },
  yOf(E, cmf, wl) { const dl = SI.dl(wl); let Y = 0; for (let i = 0; i < wl.length; i++) Y += E[i] * cmf[1][i] * dl[i]; return Y; },
  /* Smoothly reshape a spectrum so that its chromaticity lands on `target` (x, y): multiply by exp(a t + b t^2)
   * with t = (wavelength - 580) / 200. Two smooth parameters keep the spectrum looking like the original. */
  tiltTo(E, target, cmf, wl) {
    const t1 = Array.from(wl, l => (l - 580) / 200), n = wl.length;
    const make = (a, b) => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = E[i] * Math.exp(a * t1[i] + b * t1[i] * t1[i]); return o; };
    const f = (a, b) => { const xy = ILL.xyOf(make(a, b), cmf, wl); return [xy[0] - target[0], xy[1] - target[1]]; };
    let a = 0, b = 0, r = f(a, b), ok = false;
    for (let it = 0; it < 40; it++) {
      if (Math.hypot(r[0], r[1]) < 1e-8) { ok = true; break; }
      const e = 1e-4, ra = f(a + e, b), rb = f(a, b + e);
      const J = [(ra[0] - r[0]) / e, (rb[0] - r[0]) / e, (ra[1] - r[1]) / e, (rb[1] - r[1]) / e];
      const det = J[0] * J[3] - J[1] * J[2];
      if (Math.abs(det) < 1e-14) break;
      let da = (J[3] * r[0] - J[1] * r[1]) / det, db = (-J[2] * r[0] + J[0] * r[1]) / det;
      const st = Math.max(1, Math.hypot(da, db) / 1.5); da /= st; db /= st;      // damped step
      a = clamp(a - da, -8, 8); b = clamp(b - db, -8, 8);
      r = f(a, b);
    }
    ok = ok || Math.hypot(r[0], r[1]) < 1e-6;
    return { spd: ok ? make(a, b) : E, ok, a, b };
  },
  /* The ideal reference illuminant for a test spectrum Et (on grid wl), as used by colour-rendering metrics:
   * o.family  'auto' (Planckian below 4500 K, CIE daylight above 5500 K, linear blend between, as in IES TM-30),
   *           'blackbody' or 'daylight';
   * o.cct     null = same CCT as the test light, or a number to force;
   * o.matchDuv  true = also move the reference off the locus so it has exactly the test light's chromaticity (same Duv). */
  reference(Et, cmf, wl, data, o = {}) {
    const an = ILL.analyse(Et, cmf, wl), manual = o.cct > 0;
    const Tt = manual ? o.cct : an.cct;
    const T = clamp(Number.isFinite(Tt) ? Tt : 6500, 1000, 40000);
    const fam = o.family || 'auto';
    const w = fam === 'daylight' ? 1 : fam === 'blackbody' ? 0 : clamp((T - 4500) / 1000, 0, 1);
    const norm = E => { const y = ILL.yOf(E, cmf, wl); return E.map(v => v / y); };
    const P = norm(SI.planck(wl, T));
    const D = norm(SI.daylight(wl, clamp(T, 4000, 25000), data.daylight, data.gridArr || data.grid));
    let spd = new Float64Array(wl.length);
    for (let i = 0; i < wl.length; i++) spd[i] = (1 - w) * P[i] + w * D[i];
    const xyBase = ILL.xyOf(spd, cmf, wl);
    let target = null;
    if (o.matchDuv && Number.isFinite(an.duv)) {
      if (!manual) target = an.xy;
      else {                                         // keep the test light's Duv at the forced CCT
        const uv0 = CS.xyToUV60(xyBase[0], xyBase[1]);
        const pa = ILL.xyOf(SI.planck(wl, T * 1.01), cmf, wl), pb = ILL.xyOf(SI.planck(wl, T / 1.01), cmf, wl);
        const ua = CS.xyToUV60(pa[0], pa[1]), ub = CS.xyToUV60(pb[0], pb[1]);
        let tx = ua[0] - ub[0], ty = ua[1] - ub[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        let nx = -ty, ny = tx; if (ny < 0) { nx = -nx; ny = -ny; }
        target = CS.uv60ToXY(uv0[0] + an.duv * nx, uv0[1] + an.duv * ny);
      }
    }
    let tilt = null;
    if (target) { const r = ILL.tiltTo(spd, target, cmf, wl); if (r.ok) { spd = r.spd; tilt = { a: r.a, b: r.b }; } }
    const fin = ILL.analyse(spd, cmf, wl);
    return { spd: SI.peakNorm(spd), cct: T, w, family: w <= 0 ? 'blackbody' : w >= 1 ? 'daylight' : 'blend', tilt, testCct: an.cct, testDuv: an.duv, xy: fin.xy, cctOut: fin.cct, duvOut: fin.duv, matched: !!tilt };
  },
  /* CIE 13.3-1995 general colour rendering index on the supplied grid (5 nm tables). */
  cri(E, tcs, cmf, wl, daylightData, tab) {
    const an = ILL.analyse(E, cmf, wl);
    if (!(an.cct > 1000 && an.cct < 40000)) return null;
    const ref = an.cct < 5000 ? SI.planck(wl, an.cct) : SI.daylight(wl, Math.max(an.cct, 4000), daylightData, tab);
    const dl = SI.dl(wl);
    const xyzOf = (src, R) => {
      let X = 0, Y = 0, Z = 0, Yw = 0;
      for (let i = 0; i < wl.length; i++) { const e = src[i] * dl[i], r = R ? R[i] : 1; X += e * r * cmf[0][i]; Y += e * r * cmf[1][i]; Z += e * r * cmf[2][i]; Yw += e * cmf[1][i]; }
      return [X / Yw, Y / Yw, Z / Yw];
    };
    const uv60 = xyz => { const d = xyz[0] + 15 * xyz[1] + 3 * xyz[2]; return [4 * xyz[0] / d, 6 * xyz[1] / d]; };
    const cd = (u, v) => [(4 - u - 10 * v) / v, (1.708 * v + 0.404 - 1.481 * u) / v];
    const wk = xyzOf(E), wr = xyzOf(ref);
    const [uk, vk] = uv60(wk), [ur, vr] = uv60(wr), [ck, dk] = cd(uk, vk), [cr, dr] = cd(ur, vr);
    const Ri = [];
    for (let s = 0; s < tcs.length; s++) {
      const tk = xyzOf(E, tcs[s]), tr = xyzOf(ref, tcs[s]);
      let [u, v] = uv60(tk);
      const [c, d] = cd(u, v);
      const den = 16.518 + 1.481 * (cr / ck) * c - (dr / dk) * d;
      const ua = (10.872 + 0.404 * (cr / ck) * c - 4 * (dr / dk) * d) / den, va = 5.520 / den;
      const [u0, v0] = uv60(tr);
      const W = (Y, uu, vv, uw, vw) => { const W_ = 25 * Math.cbrt(Y * 100) - 17; return [W_, 13 * W_ * (uu - uw), 13 * W_ * (vv - vw)]; };
      const a = W(tr[1], u0, v0, ur, vr), b = W(tk[1], ua, va, ur, vr);
      const dE = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      Ri.push(100 - 4.6 * dE);
    }
    const Ra = Ri.slice(0, 8).reduce((a, b) => a + b, 0) / 8;
    return { Ra, Ri };
  }
};

/* ============================================================ render */
const RD = {
  /* Resolve the spectral power distribution for the illuminant config on grid wl. */
  illuminantSPD(cfg, wl, data) {
    let E;
    if (cfg.kind === 'blackbody') E = SI.planck(wl, cfg.cct);
    else if (cfg.kind === 'daylight') E = SI.daylight(wl, cfg.cct, data.daylight, data.grid);
    else if (cfg.kind === 'gauss') E = SI.gaussians(wl, cfg.peaks);
    else if (cfg.kind === 'reference' && cfg.test) {
      // ideal reference for another illuminant (cfg.test): same CCT, optionally same Duv
      const gw = data.gridArr, cmfTab = data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r));
      const Et = RD.illuminantSPD(cfg.test, gw, data);
      const ref = ILL.reference(Et, cmfTab, gw, data, cfg);
      E = SI.resample(gw, ref.spd, wl, 'zero');
    }
    else if (cfg.kind === 'custom') {
      const c = (data.customLights && data.customLights[cfg.customId]) || data.customIlluminant;
      E = c ? SI.resample(c.wl, c.v, wl, 'zero') : new Float64Array(wl.length).fill(1);
    }
    else {
      const p = data.illuminants[cfg.preset] || data.illuminants.D65;
      E = SI.resample(data.grid, p.v, wl, 'zero');
    }
    return SI.peakNorm(E);
  },
  illuminantKey(cfg) {
    if (cfg.kind === 'blackbody' || cfg.kind === 'daylight') return cfg.kind + cfg.cct;
    if (cfg.kind === 'gauss') return 'g' + JSON.stringify(cfg.peaks);
    if (cfg.kind === 'custom') return 'c' + (cfg.customId || 0);
    if (cfg.kind === 'reference') return 'r' + [cfg.family, cfg.cct, cfg.matchDuv].join(',') + '(' + (cfg.test ? RD.illuminantKey(cfg.test) : '') + ')';
    return 'p' + cfg.preset;
  },
  /* White point (X, 1, Z) of an illuminant spec as seen by an observer with colour-matching functions cmfTab on data.gridArr.
   * spec.kind 'mean' averages the whites of spec.parts (two lights seen together). */
  whiteOf(spec, data, cmfTab) {
    if (spec.kind === 'mean') {
      const ws = spec.parts.map(p => RD.whiteOf(p, data, cmfTab));
      return [ws.reduce((a, w) => a + w[0], 0) / ws.length, 1, ws.reduce((a, w) => a + w[2], 0) / ws.length];
    }
    const E = RD.illuminantSPD(spec, data.gridArr, data);
    return ILL.analyse(E, cmfTab, data.gridArr).xyz;
  },
  /* Spectral integration for one observer: returns raw per-pixel values and the diffuser white. */
  integrate(cube, E, cmfOrSens) {
    const dl = SI.dl(cube.wl);
    let k = 1;
    if (cmfOrSens.isCMF) { let Yw = 0; for (let i = 0; i < E.length; i++) Yw += E[i] * cmfOrSens.s[1][i] * dl[i]; k = 1 / Yw; }
    const W3 = cmfOrSens.s.map(S => SF.weights(E, S, dl, k));
    const white = W3.map(w => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i]; return s; });
    return { raw: SF.project(cube, W3), white };
  },
  /* Observer curves on a grid. */
  observerCurves(cfg, wl, data) {
    if (cfg.mode === 'camera') {
      const cam = RD.camera(cfg.camera.id, data);
      return { isCMF: false, s: CM.sensitivities(cam, wl, { tabGrid: data.grid, kind: cfg.camera.kind, lens: cfg.camera.lens }) };
    }
    const c = data.cmfs[cfg.human.cmf] || data.cmfs.cie1931_2;
    return { isCMF: true, s: c.xyz.map(row => SI.resample(data.grid, row, wl, 'zero')) };
  },
  camera(id, data) {
    if (id === 'luther') {
      // Ideal camera: sensitivities are a linear combination of the CIE CMFs (Luther condition), built from the
      // positive Hunt-Pointer-Estevez cone fundamentals so no channel needs negative sensitivity.
      const c = data.cmfs.cie1931_2.xyz, M = HO.CAT.vonkries;
      const s = [0, 1, 2].map(k => c[0].map((_, i) => Math.max(0, M[k * 3] * c[0][i] + M[k * 3 + 1] * c[1][i] + M[k * 3 + 2] * c[2][i])));
      return { name: 'Ideal camera (Luther condition)', kind: 'energy', s };
    }
    return data.cameras[id];
  },

  /* Colour correction matrix profile from the ColorChecker (or scene pixels) under a calibration illuminant. */
  ccmProfile(cfg, cube, E_scene, data, disp) {
    const cam0 = cfg.observer.camera, cc = cam0.ccm, wl = data.grid;      // calibration on the 5 nm table grid
    let Ecal;
    if (cc.calib === 'matched') Ecal = RD.illuminantSPD(cfg.illum, wl, data);
    else Ecal = RD.illuminantSPD({ kind: 'preset', preset: cc.calib }, wl, data);
    let samples;
    if (cc.train === 'scene' && cube) {
      // strided scene pixels, resampled to the table grid by linear interpolation
      const N = Math.min(1500, cube.w * cube.h), stride = Math.max(1, Math.floor(cube.w * cube.h / N)), arr = [];
      for (let p = 0, c = 0; p < cube.w * cube.h && c < N; p += stride, c++) arr.push(SI.resample(cube.wl, cube.data.subarray(p * cube.B, (p + 1) * cube.B), wl, 'hold'));
      samples = arr;
    } else {
      samples = data.colorchecker[cfg.scene.ccSet || 'ohta'].r.map(r => Float64Array.from(r));
    }
    const dl = SI.dl(wl);
    const cmf = data.cmfs[cfg.observer.human.cmf] || data.cmfs.cie1931_2;
    const cmfG = cmf.xyz.map(row => Float64Array.from(row));
    let Yw = 0; for (let i = 0; i < wl.length; i++) Yw += Ecal[i] * cmfG[1][i] * dl[i];
    const Wxyz = [0, 1, 2].map(k => { let s = 0; for (let i = 0; i < wl.length; i++) s += Ecal[i] * cmfG[k][i] * dl[i]; return s / Yw; });
    const cat = HO.adaptationMatrix('bradford', Wxyz, disp.whiteXYZ, 1);
    const cam = RD.camera(cam0.id, data);
    const S = CM.sensitivities(cam, wl, { tabGrid: data.grid, kind: cam0.kind, lens: cam0.lens });
    const Wc = S.map(s => SF.weights(Ecal, s, dl, 1));
    const whiteRGB = Wc.map(w => w.reduce((a, b) => a + b, 0));
    // white balanced so that the diffuser maps to (1, 1, 1)
    const n = samples.length, rgb = new Float32Array(n * 3), xyz = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      for (let c = 0; c < 3; c++) { let a = 0; for (let b = 0; b < wl.length; b++) a += s[b] * Wc[c][b]; rgb[i * 3 + c] = a / whiteRGB[c]; }
      const X = [0, 1, 2].map(k => { let a = 0; for (let b = 0; b < wl.length; b++) a += s[b] * Ecal[b] * cmfG[k][b] * dl[b]; return a / Yw; });
      const A = M3.vec(cat, X);
      xyz[i * 3] = A[0]; xyz[i * 3 + 1] = A[1]; xyz[i * 3 + 2] = A[2];
    }
    const M = CC.fit(rgb, xyz, cc.constraint ? { rgb: [1, 1, 1], xyz: disp.whiteXYZ } : null);
    // fit quality on the 24 chart patches (always the ColorChecker)
    return { M, n };
  },

  /* Full pipeline. ctx = { data, cube, cache (Map), size } */
  render(cfg, ctx) {
    const { data, cube } = ctx, cache = ctx.cache || new Map();
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const wl = cube.wl, mode = cfg.observer.mode;
    const disp = DISP.resolve(cfg.display, { cmf1931: data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid: data.gridArr });
    const E = RD.illuminantSPD(cfg.illum, wl, data);
    const Esw = RD.illuminantSPD(cfg.illum, data.gridArr, data);
    const cmfTab = data.cmfs.cie1931_2.xyz.map(r => Float64Array.from(r));
    const illInfo = ILL.analyse(Esw, cmfTab, data.gridArr);
    const lens = cfg.observer.camera.lens;
    const obsKey = mode === 'camera' ? 'cam:' + cfg.observer.camera.id + cfg.observer.camera.kind + JSON.stringify(lens) : 'h:' + cfg.observer.human.cmf;
    const key1 = [ctx.sceneKey, cube.B, cube.w, RD.illuminantKey(cfg.illum), obsKey].join('|');
    let s1 = cache.get('s1|' + key1);
    if (!s1) {
      const obs = RD.observerCurves({ mode, camera: cfg.observer.camera, human: cfg.observer.human }, wl, data);
      s1 = RD.integrate(cube, E, obs); s1.obs = obs;
      cache.set('s1|' + key1, s1);
    }
    const Lw = cfg.illum.level ?? 250;
    const dispPeak = cfg.display.peak ?? 100;
    let rgbLin, xyzOut, info = { illum: illInfo, white: s1.white.slice(), disp };
    const n = cube.w * cube.h;
    const hs = cfg.observer.human, cs = cfg.observer.camera;

    if (mode === 'human') {
      const key2 = ['s2', key1, JSON.stringify(hs), JSON.stringify(cfg.display), Lw].join('|');
      let s2 = cache.get(key2);
      if (!s2) {
        const xyz = s1.raw;                          // Y of the perfect diffuser = 1
        const Wscene = s1.white.slice();             // illuminant white (X, 1, Z)
        // adaptation white: physical illuminant, scene average (grey world) or custom CCT
        let Wa = Wscene;
        if (hs.adaptWhite === 'grayworld') {
          let X = 0, Y = 0, Z = 0; for (let i = 0; i < n; i++) { X += xyz[i * 3]; Y += xyz[i * 3 + 1]; Z += xyz[i * 3 + 2]; }
          Wa = [X / Y, 1, Z / Y];
        } else if (hs.adaptWhite === 'custom') {
          const xy = DISP.whiteFromCCT(hs.adaptCct, cmfTab, data.gridArr); Wa = CS.xyToXYZ(xy[0], xy[1]);
        } else if (hs.adaptWhite === 'shared' && hs.adaptSpec) {
          const cm = (data.cmfs[hs.cmf] || data.cmfs.cie1931_2).xyz.map(r => Float64Array.from(r));
          Wa = RD.whiteOf(hs.adaptSpec, data, cm);        // one common white for every image being compared
        }
        let xyzA, D = hs.D;
        if (hs.cam16) {
          const LAs = Lw * 0.2, LAd = dispPeak * 0.2;
          const vcS = HO.cam16Viewing(Wa.map(v => v * 100), LAs, 20, hs.sceneSurround, hs.autoD ? null : hs.D);
          const vcD = HO.cam16Viewing(disp.whiteXYZ.map(v => v * 100), LAd, 20, hs.dispSurround, hs.autoD ? null : hs.D);
          xyzA = HO.cam16Map(xyz, vcS, vcD); D = vcS.D;
          info.cam16 = { Ds: vcS.D, Dd: vcD.D, FLs: vcS.FL, FLd: vcD.FL, LAs, LAd };
        } else {
          if (hs.autoD) D = HO.autoD(Lw * 0.2, hs.sceneSurround);
          const M = HO.adaptationMatrix(hs.cat, Wa, disp.whiteXYZ, D);
          xyzA = CC.applyImg(M, xyz);
          info.catMatrix = M;
        }
        s2 = { xyzA, rgb: CC.applyImg(disp.fromXYZ, xyzA), Wa, D };
        cache.set(key2, s2);
      }
      xyzOut = s2.xyzA; rgbLin = new Float32Array(s2.rgb); info.adaptWhite = s2.Wa; info.D = s2.D;
    } else {
      const cm = cs, ex = cm.exposure, sn = cm.sensor, wb = cm.wb, cc = cm.ccm, isp = cm.isp;
      const level = CM.exposureLevel(ex, Lw);
      info.exposureLevel = level;
      const key2 = ['s2c', key1, JSON.stringify(cm), JSON.stringify(cfg.display), Lw, cfg.scene.ccSet, JSON.stringify(cfg.illum), cfg.observer.human.cmf].join('|');
      let s2 = cache.get(key2);
      if (!s2) {
        const g = level / (ex.mode === 'manual' ? s1.white[1] : Math.max(s1.white[0], s1.white[1], s1.white[2]));   // auto: brightest channel of the diffuser; manual: green
        const raw = new Float32Array(s1.raw.length); for (let i = 0; i < raw.length; i++) raw[i] = s1.raw[i] * g;
        const sensed = CM.sensor(raw, { clip: sn.clip, black: sn.black, noise: sn.noise, fullWell: sn.fullWell, read: sn.read, bits: sn.bits, quantise: sn.quantise, seed: sn.seed });
        let gains = [1, 1, 1], wbInfo = '';
        if (wb.mode === 'illuminant') gains = WB.gainsFromWhite(s1.white);
        else if (wb.mode === 'preset' || (wb.mode === 'white' && wb.spec)) {
          const Ep = wb.mode === 'white' ? (wb.spec.kind === 'mean' ? SI.peakNorm(wb.spec.parts.map(p => RD.illuminantSPD(p, wl, data)).reduce((a, e) => a.map((v, i) => v + e[i]))) : RD.illuminantSPD(wb.spec, wl, data))
            : RD.illuminantSPD({ kind: 'preset', preset: wb.preset }, wl, data), dl = SI.dl(wl);
          const wp = s1.obs.s.map(S => { let a = 0; for (let i = 0; i < wl.length; i++) a += Ep[i] * S[i] * dl[i]; return a; });
          gains = WB.gainsFromWhite(wp);
        } else if (wb.mode === 'gray') gains = WB.grayWorld(sensed);
        else if (wb.mode === 'pick' && wb.pick) gains = WB.fromPixel(sensed, cube.w, cube.h, wb.pick[0], wb.pick[1]);
        else if (wb.mode === 'manual') gains = wb.gains.slice();
        let rgbWB = WB.apply(sensed, gains);
        if (sn.clip) for (let i = 0; i < rgbWB.length; i++) rgbWB[i] = Math.min(rgbWB[i], 1);
        let xyzC, rgbD, M = null;
        if (cc.mode === 'none') { rgbD = rgbWB; xyzC = CC.applyImg(disp.toXYZ, rgbD); }
        else {
          if (cc.mode === 'manual') M = cc.matrix.slice();
          else M = RD.ccmProfile(cfg, cube, E, data, disp).M;
          xyzC = CC.applyImg(M, rgbWB); rgbD = CC.applyImg(disp.fromXYZ, xyzC);
        }
        // camera rendering: saturation and contrast about 18 % grey, in linear display RGB
        const L = disp.luma;
        for (let i = 0; i < n; i++) {
          const o = i * 3; let r = rgbD[o], g = rgbD[o + 1], b = rgbD[o + 2];
          if (isp.saturation !== 1) { const Y = L[0] * r + L[1] * g + L[2] * b; r = Y + isp.saturation * (r - Y); g = Y + isp.saturation * (g - Y); b = Y + isp.saturation * (b - Y); }
          if (isp.contrast) { const pw = 1 + isp.contrast, f = v => v > 0 ? 0.18 * Math.pow(v / 0.18, pw) : v; const Y = L[0] * r + L[1] * g + L[2] * b; if (Y > 1e-9) { const k = f(Y) / Y; r *= k; g *= k; b *= k; } }
          rgbD[o] = r; rgbD[o + 1] = g; rgbD[o + 2] = b;
        }
        s2 = { rgb: rgbD, xyz: CC.applyImg(disp.toXYZ, rgbD), gains, M, raw: sensed };
        cache.set(key2, s2);
      }
      rgbLin = new Float32Array(s2.rgb); xyzOut = s2.xyz; info.gains = s2.gains; info.ccm = s2.M; info.rawCam = s2.raw;
    }

    const preStats = GM.stats(rgbLin);
    const scale = (mode === 'human' && cfg.tone.scale === 'absolute') ? Lw / dispPeak : 1;
    TM.apply(rgbLin, { op: cfg.tone.op, ev: cfg.tone.ev, white: cfg.tone.white, auto: cfg.tone.auto, chroma: cfg.tone.chroma, scale }, disp.luma);
    const postTone = GM.stats(rgbLin);
    const rgbPre = cfg.gamut.overlay ? new Float32Array(rgbLin) : null;
    GM.apply(rgbLin, cfg.gamut, disp.luma);
    const rgba = DE.toRGBA(rgbLin, cube.w, cube.h, disp, { name: cfg.display.enc, gamma: cfg.display.gamma, bits: cfg.display.bits, minLum: cfg.display.min, peakLum: dispPeak }, { mode: cfg.display.preview });
    if (rgbPre) {
      for (let i = 0; i < n; i++) {
        const r = rgbPre[i * 3], g = rgbPre[i * 3 + 1], b = rgbPre[i * 3 + 2];
        if (r < -1e-4 || g < -1e-4 || b < -1e-4) { rgba[i * 4] = 255; rgba[i * 4 + 1] = 0; rgba[i * 4 + 2] = 220; }
        else if (r > 1 + 1e-4 || g > 1 + 1e-4 || b > 1 + 1e-4) { rgba[i * 4] = 0; rgba[i * 4 + 1] = 230; rgba[i * 4 + 2] = 255; }
      }
    }
    info.stats = { before: preStats, afterTone: postTone };
    info.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return { w: cube.w, h: cube.h, rgba, rgbFinal: rgbLin, xyzOut, info, E, illInfo };
  },

  /* Colour of the displayed pixel: XYZ (absolute relative to display white = Y 1) from final linear RGB. */
  displayedXYZ(res, p, disp) {
    const r = res.rgbFinal[p * 3], g = res.rgbFinal[p * 3 + 1], b = res.rgbFinal[p * 3 + 2], M = disp.toXYZ;
    return [M[0] * r + M[1] * g + M[2] * b, M[3] * r + M[4] * g + M[5] * b, M[6] * r + M[7] * g + M[8] * b];
  }
};

/* Build the runtime dataset from spectral.json. */
function loadData(js) {
  const grid = SI.grid(js.grid.start, js.grid.step, js.grid.n);
  const cmfs = {};
  for (const k in js.cmfs) cmfs[k] = { name: js.cmfs[k].name, xyz: js.cmfs[k].xyz };
  const daylight = { S0: js.daylight.S0, S1: js.daylight.S1, S2: js.daylight.S2 };
  const data = { grid, gridArr: grid, cmfs, illuminants: js.illuminants, daylight, colorchecker: js.colorchecker, cameras: js.cameras, ccRef: js.ccRefXyYD50, tcs: js.tcs, scenes: js.scenes, leds: js.leds || [] };
  CS.buildLocus(cmfs.cie1931_2.xyz.map(r => Float64Array.from(r)), grid);
  return data;
}

return { M3, SI, SF, CS, SPACES, WHITES, DISP, HO, CM, WB, CC, TM, GM, DE, ILL, RD, loadData, clamp };
})();
if (typeof module !== 'undefined') module.exports = Spectral;
