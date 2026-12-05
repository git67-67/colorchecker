"""Regenerate ref.json: reference values computed with the colour-science package (pip install colour-science).
Run from the repository root: python3 tests/make_ref.py"""
import json, os, numpy as np, colour
HERE = os.path.dirname(os.path.abspath(__file__))
from colour import SpectralShape
sp = json.load(open(os.path.join(HERE, '..', 'docs', 'spectral.json')))
grid = np.arange(380, 781, 5.0)
shape = SpectralShape(380, 780, 5)
cmf = np.array(sp['cmfs']['cie1931_2']['xyz'])   # (3,81)
def sd(v): return colour.SpectralDistribution(dict(zip(grid, v)))
ref = {}
# 1. ColorChecker XYZ (Y_white = 1) under several illuminants, CIE 1931 on 5 nm grid
cc = np.array(sp['colorchecker']['ohta']['r'])        # (24,81)
ref['xyz'] = {}
for k in ['D65','A','F11','LED-B3','D50','F2','LED-RGB1']:
    E = np.array(sp['illuminants'][k]['v'])
    Yw = (E*cmf[1]).sum()
    XYZ = (cc*E) @ cmf.T / Yw
    W = (E @ cmf.T)/Yw
    ref['xyz'][k] = {'xyz': XYZ.tolist(), 'white': W.tolist()}
# 2. CAT matrices D65->A and D50->D65 (Y=1 whites)
def W(k):
    E = np.array(sp['illuminants'][k]['v']); return (E @ cmf.T)/(E*cmf[1]).sum()
ref['cat'] = {}
for tr, name in [('Bradford','bradford'),('CAT16','cat16'),('Von Kries','vonkries'),('CAT02','cat02')]:
    M = colour.adaptation.matrix_chromatic_adaptation_VonKries(W('A'), W('D65'), transform=tr)
    ref['cat'][name] = M.flatten().tolist()
ref['catW'] = {'src': W('A').tolist(), 'dst': W('D65').tolist()}
# 3. CAM16
rng = np.random.default_rng(1)
XYZ = (rng.random((12,3))*[0.9,0.9,1.0]+0.02)*100
Wd = W('A')*100
cases = []
for surround, vc in [('average', colour.VIEWING_CONDITIONS_CAM16['Average']), ('dim', colour.VIEWING_CONDITIONS_CAM16['Dim']), ('dark', colour.VIEWING_CONDITIONS_CAM16['Dark'])]:
    for LA in [20., 64., 318.31]:
        specs = colour.XYZ_to_CAM16(XYZ, Wd, LA, 20., vc)
        cases.append({'surround': surround, 'LA': LA, 'J': specs.J.tolist(), 'C': specs.C.tolist(), 'h': specs.h.tolist(), 'M': specs.M.tolist(), 'Q': specs.Q.tolist()})
ref['cam16'] = {'XYZ': XYZ.tolist(), 'white': Wd.tolist(), 'cases': cases}
# 4. daylight / blackbody / CCT
ref['daylight'] = {}
for T in [4000, 5000, 6504, 10000]:
    xy = colour.temperature.CCT_to_xy_CIE_D(T*1.4388/1.4380)  # colour's convention
    s = colour.sd_CIE_illuminant_D_series(xy).align(shape)
    ref['daylight'][str(T)] = {'xy': xy.tolist(), 'v': (s.values/s.values.max()).tolist()}
ref['blackbody'] = {}
for T in [2000, 2856, 3000, 5000]:
    s = colour.sd_blackbody(T, shape)
    ref['blackbody'][str(T)] = (s.values/s.values.max()).tolist()
ref['cct'] = {}
for k in ['D65','A','F2','F11','LED-B3','D50','LED-RGB1']:
    E = np.array(sp['illuminants'][k]['v']); X,Y,Z = (E @ cmf.T)/(E*cmf[1]).sum()
    xy = colour.XYZ_to_xy([X,Y,Z])
    pass
    uv = colour.UCS_to_uv(colour.XYZ_to_UCS([X,Y,Z]))
    duv = colour.temperature.uv_to_CCT_Ohno2013(uv)   # (cct, duv)
    ref['cct'][k] = {'xy': xy.tolist(), 'cct': float(duv[0]), 'duv': float(duv[1])}
# 5. CRI
ref['cri'] = {}
for k in ['D65','A','F2','F11','LED-B3','LED-B1','LED-RGB1','D50']:
    E = np.array(sp['illuminants'][k]['v'])
    s = colour.SpectralDistribution(dict(zip(grid, E)))
    r = colour.colour_rendering_index(s, additional_data=True)
    ref['cri'][k] = {'Ra': float(r.Q_a), 'Ri': [float(v.Q_a) for v in r.Q_as.values()]}
# 6. dE2000
Lab1 = rng.random((10,3))*[100,120,120]-[0,60,60]; Lab2 = Lab1 + rng.normal(size=(10,3))*[3,6,6]
ref['de00'] = {'a': Lab1.tolist(), 'b': Lab2.tolist(), 'v': colour.delta_E(Lab1, Lab2, method='CIE 2000').tolist()}
# 7. 5 nm vs 10 nm integration of ColorChecker under F11 (for the report)
json.dump(ref, open(os.path.join(HERE, 'ref.json'),'w'))
print('cct ref', {k:(round(v['cct']),round(v['duv'],4)) for k,v in ref['cct'].items()})
print('cri ref', {k:round(v['Ra'],1) for k,v in ref['cri'].items()})
