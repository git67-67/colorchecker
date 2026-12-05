#!/usr/bin/env python3
"""Build site/charts.json: extra colour charts (all on the 380-780 nm, 5 nm grid) and the
example LED spectra.

A chart is {id, label, group, kind ('reflectance'|'transmittance'), cols, names[], r[][81],
src, order?}.  Patches are stored in reading order unless order == 'col' (SG: index =
col * rows + row).

Sources (all open or owned by the user):
  * ISETCam                      ColorChecker SG, Dupont paint chips, Munsell, skin, nature,
                                       foods, clothes
  * luxpy data files             CIE 224:2017 CES99 (TM-30 colour samples), CQS 9.0
  * colour-science             CRI R1-R14 (CIE 13.3-1995), CIE 2024 TCS 1-15
  * git67-67/gel-chromaticity-map      82 artist pigments (rights held by the project owner)
  * colour gel transmittance data      292 gels
  * the user's own LED measurements    two example lights (named generically)
"""
import json, os, sys, glob
import numpy as np
import scipy.io as sio
from scipy.interpolate import PchipInterpolator

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "docs")


def src_dir(var, hint):
    p = os.environ.get(var)
    if not p or not os.path.isdir(p):
        sys.exit(f"Set {var} to {hint} (see tools/README.md).")
    return p


ISET = os.path.join(src_dir("SPECTRAL_ISETCAM", "a clone of github.com/isetcam/isetcam"), "data", "surfaces")
GEL = os.path.join(src_dir("SPECTRAL_GEL_REPO", "a clone of the gel-chromaticity-map repository"), "data")
LUX = os.path.join(src_dir("SPECTRAL_LUXPY", "the installed luxpy package folder"), "data", "rfls")
ATT = src_dir("SPECTRAL_MEASUREMENTS", "the folder with your LED measurements and the colour gel long table") + os.sep
GRID = np.arange(380, 781, 5.0)


def to_grid(wl, v, hold=True):
    wl = np.asarray(wl, float); v = np.asarray(v, float)
    o = np.argsort(wl); wl, v = wl[o], v[o]
    if len(wl) >= 4 and wl[1] - wl[0] >= 8 and np.ptp(np.diff(wl)) < 1e-6:
        out = PchipInterpolator(wl, v, extrapolate=False)(GRID)
    else:
        out = np.interp(GRID, wl, v, left=np.nan, right=np.nan)
    if hold:
        out = np.where(GRID < wl[0], v[0], out)
        out = np.where(GRID > wl[-1], v[-1], out)
    return np.clip(np.nan_to_num(out), 0, None)


def rr(a, n=4):
    return [float(f"{x:.{n}g}") for x in a]


charts = []


def add(id_, label, group, names, vals, cols, kind="reflectance", src="", order="row", note=""):
    ch = {"id": id_, "label": label, "group": group, "kind": kind, "cols": cols, "names": names,
          "r": [rr(v) for v in vals], "src": src}
    if order != "row":
        ch["order"] = order
    if note:
        ch["note"] = note
    charts.append(ch)
    print(f"  {id_:10s} {len(names):4d} patches, {cols} cols")


def mat(path):
    m = sio.loadmat(os.path.join(ISET, path), squeeze_me=True)
    return np.asarray(m["wavelength"], float), np.asarray(m["data"], float)


# ------------------------------------------------------------------ ColorChecker SG
wl, d = mat("reflectances/gretagDigitalColorSG.mat")
names = [f"{'ABCDEFGHIJ'[i % 10]}{i // 10 + 1}" for i in range(140)]
add("sg", "ColorChecker Digital SG (140)", "X-Rite charts", names, [to_grid(wl, d[:, i]) for i in range(140)], 14,
    src="ISETCam (Imai & Lin 2010 measurement)", order="col", note="Measured 380-730 nm; held constant beyond 730 nm.")

# ------------------------------------------------------------------ CRI / CQS / TM-30
from colour.quality.datasets import SDS_TCS
cri_names = ["R1 Dark greyish red", "R2 Dark yellow", "R3 Strong yellow green", "R4 Moderate yellowish green",
             "R5 Light bluish green", "R6 Light blue", "R7 Light violet", "R8 Light reddish purple",
             "R9 Strong red", "R10 Strong yellow", "R11 Strong green", "R12 Strong blue",
             "R13 Light yellowish pink (skin)", "R14 Moderate olive green (leaf)"]
add("cri14", "CRI R1–R14 (CIE 13.3-1995)", "Colour-rendering samples", cri_names,
    [to_grid(sd.wavelengths, sd.values) for sd in SDS_TCS["CIE 1995"].values()], 7, src="CIE 13.3-1995 via colour-science")
t24 = list(SDS_TCS["CIE 2024"].values())
add("cie2024", "CIE 2024 TCS 1–15", "Colour-rendering samples", [f"TCS{i + 1:02d}" for i in range(len(t24))],
    [to_grid(sd.wavelengths, sd.values) for sd in t24], 5, src="CIE 2024 via colour-science")
a = np.loadtxt(os.path.join(LUX, "CQSv9dot0.dat"), delimiter=",")
print("   CQS file shape", a.shape)
if a.shape[0] > a.shape[1]:   # rows = wavelengths
    cqs = [to_grid(a[:, 0], a[:, i]) for i in range(1, a.shape[1])]
else:
    cqs = [to_grid(a[0], a[i]) for i in range(1, a.shape[0])]
add("cqs", "CQS 9.0 (15 samples)", "Colour-rendering samples", [f"VS{i + 1}" for i in range(len(cqs))], cqs, 5, src="NIST CQS 9.0 via luxpy")
a = np.loadtxt(os.path.join(LUX, "CIE224_2017_R99_5nm.dat"), delimiter=",")
print("   CES file shape", a.shape)
add("ces99", "TM-30 colour evaluation samples (99)", "Colour-rendering samples", [f"CES{i + 1:02d}" for i in range(99)],
    [to_grid(a[:, 0], a[:, i + 1]) for i in range(99)], 11, src="CIE 224:2017 / IES TM-30-18 via luxpy")

# ------------------------------------------------------------------ everyday sets
note400 = "Measured 400-700 nm; held constant outside that range."
wl, d = mat("reflectances/DupontPaintChip_Vhrel.mat")
add("dupont", "Dupont paint chips (120)", "Paint and everyday", [f"Chip {i + 1}" for i in range(d.shape[1])],
    [to_grid(wl, d[:, i]) for i in range(d.shape[1])], 12, src="ISETCam (Vhrel)", note=note400)
wl, d = mat("reflectances/MunsellSamples_Vhrel.mat")
add("munsell64", "Munsell samples (64)", "Paint and everyday", [f"Munsell {i + 1}" for i in range(d.shape[1])],
    [to_grid(wl, d[:, i]) for i in range(d.shape[1])], 8, src="ISETCam (Vhrel)", note=note400)
skin = []
for f, lab in [("Caucasian_Vhrel", "Caucasian"), ("AfricanAmerican_Vhrel", "African American"), ("Asian_Vhrel", "Asian"), ("EastIndian_Vhrel", "East Indian")]:
    wl, d = mat(f"reflectances/skin/{f}.mat")
    d = d.reshape(len(wl), -1)
    for i in range(d.shape[1]):
        skin.append((f"{lab} {i + 1}", to_grid(wl, d[:, i])))
wl, d = mat("reflectances/skin/MiddleEastSkinReflectances.mat")
for i in range(d.shape[1]):
    skin.append((f"Middle East {i + 1}", to_grid(wl, d[:, i])))
add("skin", f"Human skin ({len(skin)})", "Paint and everyday", [s[0] for s in skin], [s[1] for s in skin], 8, src="ISETCam",
    note="Vhrel samples are 400-700 nm; Middle East samples 415-950 nm.")
for f, id_, lab in [("Nature_Vhrel", "nature", "Nature, leaves and flowers"), ("Clothes_Vhrel", "clothes", "Clothes"),
                    ("Food_Vhrel", "food", "Foods"), ("Hair_Vhrel", "hair", "Hair")]:
    wl, d = mat(f"reflectances/{f}.mat")
    n = d.shape[1]
    add(id_, f"{lab} ({n})", "Paint and everyday", [f"{lab.split(',')[0]} {i + 1}" for i in range(n)],
        [to_grid(wl, d[:, i]) for i in range(n)], 10 if n > 30 else 7 if n == 7 else 9, src="ISETCam (Vhrel)", note=note400)

# ------------------------------------------------------------------ the user's own repo
p = json.load(open(os.path.join(GEL, "pigments.json")))
wl = p["w0"] + p["s"] * np.arange(len(p["f"][0][2]))
add("pigments", "Artist pigments (82)", "Artist colours", [x[1] for x in p["f"]],
    [to_grid(wl, np.array(x[2]) / 100.0) for x in p["f"]], 10, src="git67-67/gel-chromaticity-map (acrylic binder on cardboard)")
# ------------------------------------------------------------------ colour gels
import csv
gel_csv = glob.glob(os.path.join(ATT, "*spectra_long*"))[0]      # long table: filter_id, name, wavelength_nm, transmission
gels = {}
for row in csv.DictReader(open(gel_csv, encoding="utf-8-sig")):
    d = gels.setdefault(row["filter_id"], {"name": row["name"], "wl": [], "t": []})
    d["wl"].append(float(row["wavelength_nm"])); d["t"].append(float(row["transmission"]))
ids = sorted(gels, key=lambda k: (int(k.split("-")[0]) if k.split("-")[0].isdigit() else 9999, k))
add("gels", f"Colour gels ({len(ids)})", "Gels and filters", [gels[k]["name"] for k in ids],
    [to_grid(gels[k]["wl"], gels[k]["t"]) for k in ids], 20, kind="transmittance",
    src="Colour gel transmittance",
    note="Measured 405-700 nm at 5 nm; held constant outside that range.")


# ------------------------------------------------------------------ example LEDs (the user's own measurements)
def read_two_col(path):
    xs, ys = [], []
    for line in open(path):
        if line.startswith("#"):
            continue
        t = line.strip().split(",")
        try:
            xs.append(float(t[0])); ys.append(float(t[1]))
        except (ValueError, IndexError):
            pass
    return np.array(xs), np.array(ys)


def to_grid_trend(wl, v):
    """Linear interpolation, then a linear trend (clamped at 0) beyond the measured range."""
    out = np.interp(GRID, wl, v)
    hi = GRID > wl[-1]
    if hi.any():
        slope = np.polyfit(wl[-4:], v[-4:], 1)[0]
        out[hi] = np.maximum(0, v[-1] + slope * (GRID[hi] - wl[-1]))
    return out


# File name patterns (inside SPECTRAL_MEASUREMENTS) of the two measured example LEDs; override them with
# SPECTRAL_LED_WARM and SPECTRAL_LED_COOL if your files are named differently.
leds = []
for pat, key, name, note in [(os.environ.get("SPECTRAL_LED_WARM", "*NV1010*"), "led:nv1010", "Generic NV1010 3000 K",
                              "Spectrometer measurement, 380-780 nm, 5 nm"),
                             (os.environ.get("SPECTRAL_LED_COOL", "*519A*"), "led:e3a", "Generic Nichia 519A",
                              "Spectrometer measurement, 380-730 nm in 3.33 nm bands; extended to 780 nm with a linear trend. About 5000 K, Ra 97.")]:
    found = sorted(glob.glob(os.path.join(ATT, pat)))
    if not found:
        sys.exit(f"No file matching {pat} in {ATT} (set SPECTRAL_LED_WARM / SPECTRAL_LED_COOL, see tools/README.md).")
    w, v = read_two_col(found[0])
    v = to_grid_trend(w, v)
    leds.append({"id": key, "name": name, "group": "Example LEDs", "note": note, "spd": rr(v / v.max(), 5)})
    print("  LED", name)

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "charts.json"), "w") as f:
    json.dump({"grid": {"start": 380, "step": 5, "n": 81}, "charts": charts, "leds": leds}, f, separators=(",", ":"))
# the two example lights travel with the main data file so that the first render needs one request only
sj = os.path.join(OUT, "spectral.json")
sp = json.load(open(sj)); sp["leds"] = leds
json.dump(sp, open(sj, "w"), separators=(",", ":"))
print("charts.json", round(os.path.getsize(os.path.join(OUT, "charts.json")) / 1e3), "kB")
