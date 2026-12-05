# Data sources

The data files in `docs/` (`spectral.json`, `charts.json`, `scene_portrait.json`, `scene_toys.json`) are compiled from the sources below. Every value is resampled to a 380–780 nm, 5 nm grid (the photographs keep 400–700 nm at 10 nm), and some values are rounded or reordered; nothing else is altered except where noted.

## Light sources and observers (`spectral.json`)

| Content | Source |
| --- | --- |
| CIE 1931 2°, CIE 1964 10° and CIE 2015 2° colour-matching functions | [colour-science](https://www.colour-science.org/) 0.4.7, from the CIE tables |
| CIE standard illuminants A, D50, D55, D65, D75, E, F1–F12, LED series; daylight basis functions S0–S2; measured lamp spectra | colour-science |
| ColorChecker Classic reflectance (Ohta, BabelColor average, ISO 17321-1) and the xyY reference values | colour-science |
| CRI test colour samples TCS01–TCS14 (CIE 13.3-1995) | colour-science |
| Camera sensitivities: Nikon D5100, Sigma SD1 Merrill | NPL measurements, Darrodi, Finlayson, Goodman and Mackiewicz, "Reference data set for camera spectral sensitivity estimation", *J. Opt. Soc. Am. A* 32(3), 2015, via colour-science |
| Camera sensitivities: Nikon D70, onsemi AR0132AT | [ISETCam](https://github.com/ISET/isetcam) |
| Hyperspectral scenes "Portrait (skin tones)" and "Toys with ColorChecker" (`scene_*.json`) | Stanford multispectral scenes from ISETCam; reflectance recovered by regularised deconvolution of the capture light |
| Two example LEDs, "Generic NV1010 3000 K" and "Generic Nichia 519A" | Spectrometer measurements |

## Colour sets and gels (`charts.json`)

| Set | Samples | Source |
| --- | --- | --- |
| ColorChecker Digital SG | 140 | ISETCam, measurement by Imai and Lin (2010) |
| CRI R1–R14 | 14 | CIE 13.3-1995, via colour-science |
| CIE 2024 TCS 1–15 | 15 | CIE 2024, via colour-science |
| CQS 9.0 | 15 | NIST CQS 9.0, via luxpy data files |
| TM-30 colour evaluation samples (CES99) | 99 | CIE 224:2017 / IES TM-30-18, via luxpy data files |
| Dupont paint chips, Munsell, skin, nature (leaves and flowers), clothes, foods, hair | 120, 64, 33, 79, 41, 27, 7 | ISETCam reflectance measurements |
| Artist pigments | 82 | Measurements of pigments in an acrylic binder on cardboard, from [gel-chromaticity-map](https://github.com/git67-67/gel-chromaticity-map) |
| Colour gels | 292 | Transmittance measured 405–700 nm at 5 nm |

## Fonts

IBM Plex Sans and IBM Plex Mono, self-hosted as WOFF2 from [@fontsource](https://fontsource.org/) 5.3.0. The page makes no requests to Google Fonts or any other host.

## Rebuilding the data

The scripts in `tools/` rebuild the JSON files from the original sources. The raw sources are not part of this repository; see [tools/README.md](tools/README.md).
