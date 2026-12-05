# Rebuilding the data files

You only need this to change or extend the data in `docs/`. Editing the interface needs none of it.

The published JSON files were produced by two scripts. They write into `docs/` by default, or into a folder you pass as the first argument.

## Requirements

```sh
pip install numpy scipy colour-science luxpy
```

`colour-science` 0.4.7 produced the shipped files. Other versions may change the last digit of a few values.

## Sources you provide

The scripts find the raw sources through environment variables. None of the raw data is stored in this repository.

| Variable | What it points to |
| --- | --- |
| `SPECTRAL_ISETCAM` | A clone of <https://github.com/ISET/isetcam> |
| `SPECTRAL_GEL_REPO` | A clone of the `gel-chromaticity-map` repository (for the artist pigments) |
| `SPECTRAL_LUXPY` | The folder of the installed `luxpy` package (for the CQS and CES99 tables) |
| `SPECTRAL_MEASUREMENTS` | A folder with your LED measurement files and the colour gel long table (`*spectra_long*`) |
| `SPECTRAL_LED_WARM`, `SPECTRAL_LED_COOL` | Optional. File name patterns of the two LED measurements inside that folder. Defaults: `*NV1010*` and `*519A*`. |
| `SPECTRAL_PREVIEW_DIR` | Optional. Writes small preview PNGs of the hyperspectral scenes here. |

## Run

```sh
export SPECTRAL_ISETCAM=~/src/isetcam
export SPECTRAL_GEL_REPO=~/src/gel-chromaticity-map
export SPECTRAL_LUXPY=$(python3 -c "import luxpy,os;print(os.path.dirname(luxpy.__file__))")
export SPECTRAL_MEASUREMENTS=~/measurements

python3 tools/build_data.py     # spectral.json, scene_portrait.json, scene_toys.json
python3 tools/build_charts.py   # charts.json, and the example LEDs inside spectral.json
```

Run `build_data.py` first: `build_charts.py` adds the `leds` entry to the `spectral.json` that `build_data.py` writes.

After rebuilding the data, run `npm test`. The reference tests read `docs/spectral.json`, so they catch a broken file. If you change the engine, regenerate the reference values with `python3 tests/make_ref.py` (needs colour-science) and look at the diff of `tests/ref.json` before you commit it.

## Adding your own data

You do not need these scripts to use your own spectra. The page imports light spectra, colour charts, gels, camera curves and hyperspectral cubes in the browser (see the **Data** tab). Imported data stays in the browser and is not saved to the site.

Check the terms of any data you add to the published files, and update [DATA_SOURCES.md](../DATA_SOURCES.md).
