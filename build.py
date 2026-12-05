#!/usr/bin/env python3
"""Assemble docs/index.html from src/: one self-contained page (css + body + engine + the ui parts).

    python3 build.py           write docs/index.html
    python3 build.py --check   exit 1 if docs/index.html is not what the sources produce (used by CI)

Python 3 standard library only. The data files (spectral.json, charts.json, scene_*.json) and the fonts in
docs/ are fetched by the page at run time; tools/ rebuilds the data files from their sources.
"""
import os, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC, OUT = os.path.join(ROOT, "src"), os.path.join(ROOT, "docs", "index.html")
UI_ORDER = (1, 2, 3, 4, 6, 7, 5)      # app5.js holds init() and runs last

TITLE = "ColorChecker: how a light source renders colour"
DESC = ("Compare how an LED or any measured light renders colour against an ideal light of the same colour temperature, "
        "using spectra of colour charts, gels and photographs, a human observer or a camera, and a CIE chromaticity explorer. "
        "Runs entirely in your browser.")
ICON = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='g'%3E"
        "%3Cstop offset='0' stop-color='%236a2cff'/%3E%3Cstop offset='.25' stop-color='%2300a2ff'/%3E%3Cstop offset='.5' stop-color='%2300c853'/%3E"
        "%3Cstop offset='.75' stop-color='%23ffc400'/%3E%3Cstop offset='1' stop-color='%23ff3d00'/%3E%3C/linearGradient%3E%3C/defs%3E"
        "%3Crect width='32' height='32' rx='6' fill='%23161616'/%3E%3Crect x='5' y='9' width='22' height='14' rx='2' fill='url(%23g)'/%3E%3C/svg%3E")


def read(*p):
    with open(os.path.join(SRC, *p), encoding="utf-8") as f:
        return f.read()


def build():
    parts = "".join(read("ui", f"app{i}.js") + "\n" for i in UI_ORDER)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{TITLE}</title>
<meta name="description" content="{DESC}">
<meta property="og:type" content="website">
<meta property="og:title" content="{TITLE}">
<meta property="og:description" content="{DESC}">
<link rel="icon" href="{ICON}">
<style>
{read("fonts.css")}
{read("ui", "app.css")}
</style>
</head>
<body>
{read("ui", "body.html")}
<noscript><p style="padding:24px;font-family:sans-serif">ColorChecker needs JavaScript. It runs entirely in your browser and sends nothing anywhere.</p></noscript>
<script>
{read("engine.js")}
</script>
<script>
(function () {{
'use strict';
{parts}
}})();
</script>
</body>
</html>
"""


if __name__ == "__main__":
    html = build()
    if "--check" in sys.argv:
        cur = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
        if cur != html:
            sys.exit("docs/index.html is out of date: run python3 build.py and commit the result.")
        print("docs/index.html is up to date")
    else:
        with open(OUT, "w", encoding="utf-8") as f:
            f.write(html)
        print(f"wrote docs/index.html ({len(html) // 1024} kB)")
