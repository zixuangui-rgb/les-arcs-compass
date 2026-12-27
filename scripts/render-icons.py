"""Renders the home-screen PNGs from public/apple-touch-icon.svg.

Run: python3 scripts/render-icons.py   (needs Playwright with Chromium)
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

PUBLIC = Path(__file__).resolve().parent.parent / "public"
PARCHMENT = "#F6F2E9"
# name, pixels, size of the drawing. The maskable emblem must stay inside a circle 76% as wide as the icon.
ICONS = [
    ("apple-touch-icon.png", 180, 1.0),
    ("icon-192.png", 192, 1.0),
    ("icon-512.png", 512, 1.0),
    ("icon-maskable-512.png", 512, 0.9),
]

svg = (PUBLIC / "apple-touch-icon.svg").read_text(encoding="utf-8")
with sync_playwright() as p:
    browser = p.chromium.launch()
    for name, size, scale in ICONS:
        page = browser.new_page(viewport={"width": size, "height": size})
        page.set_content(
            f"<style>body{{margin:0;height:100vh;display:grid;place-items:center;background:{PARCHMENT}}}"
            f"svg{{width:{size * scale}px;height:{size * scale}px}}</style>{svg}"
        )
        page.screenshot(path=str(PUBLIC / name))
        page.close()
        print(name, size)
    browser.close()
