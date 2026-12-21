# Builds 1080x1080 Threads cards (hook + offer pairs) as HTML and renders them with headless Chrome.
# Usage: python -I make.py <out_dir>
import html, json, os, subprocess, sys

OUT = sys.argv[1]
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
LOGO = "logo-icon.png"
WA = "WhatsApp +234 803 630 5562"

ICONS = {
    "layout": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
    "search": '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    "mail": '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    "globe": '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
    "rocket": '<path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 15l-3-3c2-6 7-9 13-9 0 6-3 11-9 13z"/><circle cx="15" cy="9" r="1.6"/>',
    "calc": '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/>',
}

def icon(name, color, size):
    return f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{ICONS[name]}</svg>'

BASE = """<!doctype html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}html,body{width:1080px;height:1080px;overflow:hidden}
body{font-family:"Segoe UI",system-ui,sans-serif;position:relative}
.brand{position:absolute;left:72px;top:60px;display:flex;align-items:center;gap:18px;font-weight:700;font-size:34px}
.brand img{width:62px;height:62px;border-radius:14px}
.foot{position:absolute;left:0;right:0;bottom:0;height:150px;padding:30px 72px}
.foot b{display:block;font-size:40px;font-weight:900;letter-spacing:-.01em}.foot span{font-size:26px;font-weight:500}
</style></head><body>%s</body></html>"""

def hook(c):
    big = icon(c["icon"], "#3a3220", 760)
    head = c["head"].replace("*", "<em>", 1).replace("*", "</em>", 1)
    return BASE % f"""<div style="position:absolute;inset:0;background:#0b0d12"></div>
<div style="position:absolute;right:-160px;top:-40px;opacity:.9">{big}</div>
<div class="brand" style="color:#fff"><img src="{LOGO}">Royalman Cloud</div>
<div style="position:absolute;left:72px;top:170px;width:140px;height:140px;border-radius:30px;background:#fec53d;display:grid;place-items:center">{icon(c["icon"], "#15171c", 76)}</div>
<div style="position:absolute;left:72px;right:90px;top:430px;color:#fff">
<h1 style="font-size:{c.get('size', 104)}px;line-height:1.02;font-weight:900;letter-spacing:-.02em">{head}</h1>
<p style="font-size:38px;margin-top:26px;color:#e8e9ec;font-weight:500">{html.escape(c["sub"])}</p></div>
<style>em{{font-style:normal;color:#fec53d}}</style>
<div class="foot" style="background:#fec53d;color:#15171c"><b>{c["url"]}</b><span>{WA} · Pay in naira</span></div>"""

def offer(c):
    bg, acc, ink = c["colors"]
    ticks = "".join(f'<div style="display:flex;align-items:center;gap:22px;margin-top:22px"><span style="width:46px;height:46px;border-radius:50%;background:{acc};color:{ink};display:grid;place-items:center;font-size:28px;font-weight:900">✓</span><span style="font-size:38px;font-weight:500">{html.escape(t)}</span></div>' for t in c["ticks"])
    return BASE % f"""<div style="position:absolute;inset:0;background:{bg}"></div>
<div class="brand" style="color:#fff"><img src="{LOGO}">Royalman Cloud</div>
<div style="position:absolute;right:72px;top:62px">{icon(c["icon"], acc, 74)}</div>
<div style="position:absolute;left:72px;right:72px;top:178px;color:#fff">
<div style="font-size:42px;font-weight:900;letter-spacing:.06em;color:{acc}">{html.escape(c["label"])}</div>
<div style="font-size:{c.get('psize', 170)}px;font-weight:900;line-height:1.05;letter-spacing:-.03em;margin-top:6px">{html.escape(c["price"])}</div>
<div style="font-size:36px;font-weight:700;color:#e9eef0;margin-top:4px">{html.escape(c["unit"])}</div>
<div style="margin-top:34px">{ticks}</div></div>
<div class="foot" style="background:{acc};color:{ink}"><b>{c["url"]}</b><span>{WA} · Pay in naira</span></div>"""

CARDS = json.load(open(os.path.join(os.path.dirname(__file__), "cards.json"), encoding="utf8"))
for i, c in enumerate(CARDS, 1):
    name = f"{i:02d}-{c['slug']}"
    page = os.path.join(OUT, name + ".html")
    open(page, "w", encoding="utf8").write(hook(c) if c["kind"] == "hook" else offer(c))
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1080,1080",
                    "--virtual-time-budget=2000", f"--screenshot={os.path.join(OUT, name + '.png')}", "file:///" + page.replace("\\", "/")],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    print(name)
