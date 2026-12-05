#!/usr/bin/env python3
"""Build the compact datasets used by the ColorChecker page.

Everything is resampled to a common 380-780 nm, 5 nm grid (81 samples) except the
hyperspectral scenes, which keep their native 400-700 nm, 10 nm sampling.
Sources:
  * colour-science 0.4.x: CIE CMFs, CIE illuminants, measured light sources,
    ColorChecker reflectances, NPL camera sensitivities.
  * ISETCam: hyperspectral scenes, Nikon D70 and onsemi AR0132AT
    sensor curves.
"""
import json, base64, os, sys
import numpy as np
import scipy.io as sio
import colour
from colour import SpectralShape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "docs")
if not os.environ.get("SPECTRAL_ISETCAM") or not os.path.isdir(os.environ["SPECTRAL_ISETCAM"]):
    sys.exit("Set SPECTRAL_ISETCAM to a clone of github.com/isetcam/isetcam (see tools/README.md).")
ISET = os.path.join(os.environ["SPECTRAL_ISETCAM"], "data")
PREVIEW = os.environ.get("SPECTRAL_PREVIEW_DIR")           # optional: write small preview PNGs of the scenes here
os.makedirs(OUT, exist_ok=True)
GRID = np.arange(380, 781, 5.0)


def to_grid(wl, vals, outside="zero"):
    """Linear interpolation onto GRID. outside = 'zero' or 'hold'."""
    wl = np.asarray(wl, float)
    vals = np.asarray(vals, float)
    if outside == "zero":
        return np.interp(GRID, wl, vals, left=0.0, right=0.0)
    return np.interp(GRID, wl, vals)


def sd_to_grid(sd, outside="zero"):
    return to_grid(sd.wavelengths, sd.values, outside)


def r(a, n=5):
    return [float(f"{x:.{n}g}") for x in a]


# ---------------------------------------------------------------- CMFs
cmf_names = {
    "cie1931_2": "CIE 1931 2 Degree Standard Observer",
    "cie1964_10": "CIE 1964 10 Degree Standard Observer",
    "cie2015_2": "CIE 2015 2 Degree Standard Observer",
}
cmfs = {}
for key, name in cmf_names.items():
    m = colour.MSDS_CMFS[name]
    arr = np.stack([to_grid(m.wavelengths, m.values[:, i], "zero") for i in range(3)])
    cmfs[key] = {"name": name, "xyz": [r(row, 6) for row in arr]}

# ---------------------------------------------------------------- illuminants
SD = colour.SDS_ILLUMINANTS
LS = colour.SDS_LIGHT_SOURCES

def norm_peak(v):
    v = np.asarray(v, float)
    return v / v.max()

illum = {}

def add_ill(key, name, group, desc, sd):
    v = norm_peak(sd_to_grid(sd))
    illum[key] = {"name": name, "group": group, "desc": desc, "v": r(v, 5)}

add_ill("A", "A (tungsten, 2856 K)", "CIE standard", "CIE standard illuminant A, Planckian 2856 K", SD["A"])
add_ill("D50", "D50 (5003 K)", "CIE standard", "Horizon daylight, print viewing", SD["D50"])
add_ill("D55", "D55 (5503 K)", "CIE standard", "Mid-morning daylight", SD["D55"])
add_ill("D65", "D65 (6504 K)", "CIE standard", "Noon daylight, sRGB white", SD["D65"])
add_ill("D75", "D75 (7504 K)", "CIE standard", "North sky daylight", SD["D75"])
add_ill("E", "E (equal energy)", "CIE standard", "Flat spectrum", SD["E"])
for i in range(1, 13):
    desc = {1: "Daylight fluorescent", 2: "Cool white fluorescent", 3: "White fluorescent",
            4: "Warm white fluorescent", 5: "Daylight fluorescent", 6: "Light white fluorescent",
            7: "D65 simulator fluorescent", 8: "D50 simulator fluorescent", 9: "Cool white deluxe",
            10: "Tri-band 5000 K", 11: "Tri-band 4000 K", 12: "Tri-band 3000 K"}[i]
    add_ill(f"F{i}", f"F{i}", "Fluorescent (CIE)", desc, SD[f"FL{i}"])
for k, nm, desc in [("LED-B1", "LED B1 (2733 K)", "Phosphor-converted blue LED"),
                    ("LED-B2", "LED B2 (3000 K)", "Phosphor-converted blue LED"),
                    ("LED-B3", "LED B3 (4103 K)", "Phosphor-converted blue LED"),
                    ("LED-B4", "LED B4 (5109 K)", "Phosphor-converted blue LED"),
                    ("LED-B5", "LED B5 (6598 K)", "Phosphor-converted blue LED"),
                    ("LED-BH1", "LED BH1 (2851 K)", "Blue LED + red-enhanced phosphor"),
                    ("LED-RGB1", "LED RGB1 (2840 K)", "Red + green + blue chips"),
                    ("LED-V1", "LED V1 (2724 K)", "Violet-pumped LED"),
                    ("LED-V2", "LED V2 (4070 K)", "Violet-pumped LED")]:
    add_ill(k, nm, "LED (CIE 15)", desc, SD[k])
for i in range(1, 6):
    desc = {1: "Standard high-pressure sodium", 2: "Colour-enhanced high-pressure sodium",
            3: "Standard metal halide", 4: "Metal halide, red-enhanced", 5: "Metal halide, warm"}
    add_ill(f"HP{i}", f"HP{i}", "High-pressure discharge", desc.get(i, "High-pressure lamp"), SD[f"HP{i}"])
for k, nm, desc in [("Incandescent", "Incandescent (measured)", "Measured tungsten lamp"),
                    ("Neodimium Incandescent", "Neodymium incandescent", "Daylight-filtered incandescent"),
                    ("Cool White FL", "Cool white fluorescent (measured)", "Measured office tube"),
                    ("Daylight FL", "Daylight fluorescent (measured)", "Measured 6500 K tube"),
                    ("Triphosphor FL", "Triphosphor fluorescent (measured)", "Measured tri-band tube"),
                    ("Metal Halide", "Metal halide (measured)", "Measured discharge lamp"),
                    ("HPS", "High-pressure sodium (measured)", "Street lighting"),
                    ("Mercury", "Mercury vapour (measured)", "Line-dominated"),
                    ("Phosphor LED YAG", "Phosphor LED YAG (measured)", "Typical white LED"),
                    ("3-LED-1 (457/540/605)", "3-LED mix (457/540/605)", "Narrowband RGB LED mix"),
                    ("4-LED-1 (461/526/576/624)", "4-LED mix (461/526/576/624)", "Narrowband RGBA LED mix"),
                    ("Luxeon WW 2880", "Luxeon warm white LED", "Warm-white LED, 2880 K")]:
    add_ill("m:" + k, nm, "Measured sources", desc, LS[k])

# CIE daylight basis functions (S0, S1, S2)
bf = colour.colorimetry.SDS_BASIS_FUNCTIONS_CIE_ILLUMINANT_D_SERIES
daylight = {k: r(to_grid(bf[k].wavelengths, bf[k].values, "zero"), 6) for k in ("S0", "S1", "S2")}

# ---------------------------------------------------------------- ColorChecker
cc_sets = {}
cc_names = None
for key, name, label in [("ohta", "ColorChecker N Ohta", "Ohta (N. Ohta, 380-780 nm)"),
                         ("babel", "BabelColor Average", "BabelColor average of 30 charts"),
                         ("iso", "ISO 17321-1", "ISO 17321-1 reference data")]:
    ds = colour.characterisation.SDS_COLOURCHECKERS[name]
    names = list(ds.keys())
    if cc_names is None:
        cc_names = names
    vals = [r(sd_to_grid(ds[n], "hold"), 5) for n in names]
    cc_sets[key] = {"label": label, "names": names, "r": vals}
print("ColorChecker names:", cc_names)

# Reference colorimetry (ColorChecker 2005 xyY under D50) for patch order sanity
cc2005 = colour.CCS_COLOURCHECKERS["ColorChecker 2005"]
cc2005_xyY = [list(map(float, v)) for v in cc2005.data.values()]

# ---------------------------------------------------------------- CRI test colour samples (CIE 13.3-1995)
from colour.quality.datasets import SDS_TCS
tcs = [r(sd_to_grid(sd, "hold"), 5) for sd in SDS_TCS["CIE 1995"].values()]

# ---------------------------------------------------------------- cameras
cams = {}

def add_cam(key, name, kind, source, arr, note=""):
    arr = np.asarray(arr)
    cams[key] = {"name": name, "kind": kind, "source": source, "note": note,
                 "s": [r(arr[i], 5) for i in range(3)]}

M = colour.characterisation.MSDS_CAMERA_SENSITIVITIES
for key, name, src in [("nikon5100", "Nikon D5100", "NPL measurement (Darrodi et al. 2015)"),
                       ("sigmasd1", "Sigma SD1 Merrill (Foveon X3)", "NPL measurement (Darrodi et al. 2015)")]:
    m = M[{"nikon5100": "Nikon 5100 (NPL)", "sigmasd1": "Sigma SDMerill (NPL)"}[key]]
    arr = np.stack([to_grid(m.wavelengths, m.values[:, i], "zero") for i in range(3)])
    arr /= arr.max()
    add_cam(key, name, "energy", src, arr)

def iset_cam(path, key, name, kind, src, note=""):
    mm = sio.loadmat(os.path.join(ISET, "sensor/colorfilters", path), squeeze_me=True, struct_as_record=False)
    w, d = np.atleast_1d(mm["wavelength"]).astype(float), np.asarray(mm["data"], float)
    d = np.clip(d, 0, None)
    arr = np.stack([to_grid(w, d[:, i], "zero") for i in range(3)])
    arr /= arr.max()
    add_cam(key, name, kind, src, arr, note)

iset_cam("nikon/NikonD70.mat", "nikond70", "Nikon D70", "photon", "ISETCam sensor data (Stanford)")
iset_cam("auto/ar0132atRGB.mat", "ar0132at", "onsemi AR0132AT (automotive)", "photon",
         "Digitised from the datasheet (ISETCam)", "Near-infrared response above 780 nm is not simulated.")

# ---------------------------------------------------------------- scenes
def box2(a):
    h, w = a.shape[0] // 2 * 2, a.shape[1] // 2 * 2
    a = a[:h, :w]
    return 0.25 * (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2])

def reg_matrix(E, lam):
    """Tikhonov-regularised per-pixel deconvolution r = M @ (rad / Emax)."""
    n = len(E)
    En = E / E.max()
    L = np.zeros((n - 2, n))
    for i in range(n - 2):
        L[i, i:i + 3] = [1, -2, 1]
    A = np.diag(En ** 2) + lam * (L.T @ L)
    return np.linalg.solve(A, np.diag(En))

cmf31 = colour.MSDS_CMFS["CIE 1931 2 Degree Standard Observer"].copy().align(SpectralShape(400, 700, 10)).values
d65_400 = colour.SDS_ILLUMINANTS["D65"].copy().align(SpectralShape(400, 700, 10)).values

scenes = []

def build_scene(fname, key, name, desc, mode, target_pct=None, target_val=None, lam=1e-6, mask_fn=None, credit=""):
    mm = sio.loadmat(os.path.join(ISET, "images/multispectral", fname), squeeze_me=True, struct_as_record=False)
    b = mm["basis"]
    wave = np.atleast_1d(b.wave).astype(float)
    B = np.asarray(b.basis, float)          # (31, K) radiance basis
    coef = np.asarray(mm["mcCOEF"], float)  # (H, W, K)
    il = mm["illuminant"]
    if mode == "stored":
        E = np.atleast_1d(il.data).astype(float)
    else:
        E = d65_400.copy()                   # assumed illuminant
    Mreg = reg_matrix(E, lam)
    RB = (Mreg @ B)                          # (31, K): reflectance basis (arbitrary scale) = Mreg @ (B*1/Emax) handled below
    RB = RB / E.max()                        # rad/Emax -> M ; so RB = M @ B / Emax
    # reflectance (unscaled) for every pixel, used only to find the scale factor
    H, W, K = coef.shape
    refl = coef.reshape(-1, K) @ RB.T
    refl = np.clip(refl, 0, None)
    Yw = E @ cmf31[:, 1]
    Yf = (refl * E) @ cmf31[:, 1] / Yw
    if mask_fn is not None:
        sel = mask_fn(H, W)
        ref_val = np.percentile(Yf.reshape(H, W)[sel], target_pct)
    else:
        ref_val = np.percentile(Yf, target_pct)
    scale = target_val / ref_val
    RB = RB * scale
    # downsample coefficients (linear in radiance, so exact for the spectra)
    coef2 = np.stack([box2(coef[:, :, k]) for k in range(K)], axis=-1)
    h2, w2 = coef2.shape[:2]
    # normalise coefficients to unit max for float32 storage
    cmax = np.abs(coef2).max()
    cn = (coef2 / cmax).astype(np.float32)
    RBs = RB * cmax
    # extend wavelengths for the page: the engine extends by edge-hold itself
    pay = base64.b64encode(cn.tobytes()).decode()
    refl2 = np.clip(cn.reshape(-1, K).astype(np.float64) @ RBs.T, 0, None)
    Y2 = (refl2 * E) @ cmf31[:, 1] / Yw
    print(f"{key}: {h2}x{w2}x{K}  reflectance max {refl2.max():.2f}  Yf pct50/99 {np.percentile(Y2,50):.3f}/{np.percentile(Y2,99):.3f}"
          f"  payload {len(pay)/1e6:.2f} MB")
    scene = {"key": key, "name": name, "desc": desc, "credit": credit,
             "w": int(w2), "h": int(h2), "k": int(K),
             "wl": {"start": float(wave[0]), "step": float(wave[1] - wave[0]), "n": int(len(wave))},
             "rbasis": [r(RBs[:, k], 7) for k in range(K)],   # K rows of 31 reflectance basis values
             "coef": pay}
    with open(os.path.join(OUT, f"scene_{key}.json"), "w") as f:
        json.dump(scene, f, separators=(",", ":"))
    # preview
    Yw2 = Yw
    XYZ = (refl2 * E) @ cmf31 / Yw2
    wxyz = (E @ cmf31) / Yw2
    XYZa = colour.adaptation.chromatic_adaptation_VonKries(XYZ, wxyz, colour.xy_to_XYZ(colour.RGB_COLOURSPACES["sRGB"].whitepoint), "Bradford")
    rgb = colour.XYZ_to_sRGB(XYZa).reshape(h2, w2, 3)
    L = rgb.mean(-1, keepdims=True)
    rgb = rgb / (1 + L)                     # crude Reinhard for HDR preview
    if PREVIEW:
        from PIL import Image
        os.makedirs(PREVIEW, exist_ok=True)
        Image.fromarray((colour.cctf_encoding(np.clip(rgb * 1.0, 0, 1)) * 255).astype(np.uint8)).save(os.path.join(PREVIEW, f"scene_{key}.png"))
    scenes.append({"key": key, "name": name, "file": f"scene_{key}.json", "w": int(w2), "h": int(h2), "desc": desc})


build_scene("CaucasianMale.mat", "portrait", "Portrait (skin tones)",
            "Real 31-band scene, 400-700 nm. Reflectance recovered from the capture illuminant (tungsten) by regularised deconvolution.",
            "stored", target_pct=99.5, target_val=0.80, lam=1e-6,
            credit="Stanford multispectral scene via ISETCam")
build_scene("StuffedAnimals_tungsten-hdrs.mat", "toys", "Toys with ColorChecker",
            "Real 31-band scene including a ColorChecker chart, painted panels and saturated toys.",
            "stored", target_pct=99.5, target_val=0.90, lam=1e-6,
            credit="Stanford multispectral scene via ISETCam")
# ---------------------------------------------------------------- write
spectral = {
    "grid": {"start": 380, "step": 5, "n": 81},
    "cmfs": cmfs,
    "illuminants": illum,
    "daylight": daylight,
    "colorchecker": cc_sets,
    "ccRefXyYD50": cc2005_xyY,
    "cameras": cams,
    "tcs": tcs,
    "scenes": scenes,
}
with open(os.path.join(OUT, "spectral.json"), "w") as f:
    json.dump(spectral, f, separators=(",", ":"))
for fn in sorted(os.listdir(OUT)):
    print(f"{fn:28s} {os.path.getsize(os.path.join(OUT, fn))/1e6:7.2f} MB")
