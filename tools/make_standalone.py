#!/usr/bin/env python3
"""Write one self-contained HTML file (data and fonts inlined) that works from file:// or any host.

    python3 tools/make_standalone.py [output.html]     default: colorchecker-standalone.html
"""
import base64, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, "docs")
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "colorchecker-standalone.html")
html = open(os.path.join(DOCS, "index.html"), encoding="utf-8").read()

def font(m):
    p = os.path.join(DOCS, "fonts", os.path.basename(m.group(1)))
    return "url(data:font/woff2;base64," + base64.b64encode(open(p, "rb").read()).decode() + ")"
html = re.sub(r"url\(\s*['\"]?(?:\./)?(fonts/[^)'\"]+\.woff2)['\"]?\s*\)", font, html)

files = ["spectral.json", "charts.json", "scene_portrait.json", "scene_toys.json"]
blobs = []
for f in files:
    txt = open(os.path.join(DOCS, f), encoding="utf-8").read().replace("<", "\\u003c")
    blobs.append(f'<script type="application/json" data-file="{f}">{txt}</script>')
shim = """<script>(function(){var of=window.fetch.bind(window);window.fetch=function(u,o){
var n=String(u).split('?')[0].split('/').pop(),e=document.querySelector('script[data-file="'+n+'"]');
if(e)return Promise.resolve(new Response(e.textContent,{status:200,headers:{'Content-Type':'application/json'}}));
return of(u,o);};})();</script>"""
i = html.index("<script")            # before the first script of the app
html = html[:i] + shim + "\n" + "\n".join(blobs) + "\n" + html[i:]
open(out, "w", encoding="utf-8").write(html)
print(out, round(os.path.getsize(out) / 1e6, 2), "MB")
