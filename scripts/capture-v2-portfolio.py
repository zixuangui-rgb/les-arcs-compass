#!/usr/bin/env python3
"""Capture the complete production-build WebGL screenshot portfolio + dist SOS E2E proofs."""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs/v2/screenshots"
OUT.mkdir(parents=True, exist_ok=True)

PORT = 4199
BASE = f"http://127.0.0.1:{PORT}/les-arcs-compass/"


def wait_server(url: str, timeout: float = 15.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Preview server did not start at {url}")


def wait_webgl_ready(page, ms=1400):
    page.wait_for_selector("canvas", timeout=15000)
    page.wait_for_timeout(ms)


def main():
    proc = subprocess.Popen(
        ["pnpm", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    console_errors = []
    report = {"captures": [], "sosChecks": {}, "consoleErrors": []}
    try:
        wait_server(BASE)
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )

            # ---- A. Mobile 390x844 @ 2x DPR (iPhone 15 Pro) ----
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page = ctx.new_page()
            page.on("console", lambda m: console_errors.append(f"[390] {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: console_errors.append(f"[390 pageerror] {e}"))

            # 1. Second-0 Idle Front-Core Hero (10:30 morning ski time so pistes are lit!)
            page.goto(f"{BASE}?now=10:30", wait_until="networkidle")
            wait_webgl_ready(page, 1800)
            page.screenshot(path=str(OUT / "01-idle-front-390.png"))
            report["captures"].append("01-idle-front-390.png")

            # 2. Switch to Back-Bowl (click viewpoint button on top-right)
            page.locator(".sky-row button").nth(1).click()
            page.wait_for_timeout(1500)
            page.screenshot(path=str(OUT / "02-idle-backbowl-390.png"))
            report["captures"].append("02-idle-backbowl-390.png")

            # 3. Switch to Arc 1800
            page.locator(".sky-row button").nth(1).click()
            page.wait_for_timeout(1500)
            page.screenshot(path=str(OUT / "03-idle-1800-390.png"))
            report["captures"].append("03-idle-1800-390.png")

            # 4. Switch to Peisey
            page.locator(".sky-row button").nth(1).click()
            page.wait_for_timeout(1500)
            page.screenshot(path=str(OUT / "04-idle-peisey-390.png"))
            report["captures"].append("04-idle-peisey-390.png")

            # 5. Back to Front-Core + Open Skill Selector (in-place on sky)
            page.locator(".sky-row button").nth(1).click()
            page.wait_for_timeout(1500)
            page.locator(".sky-row button").first.click()
            page.wait_for_timeout(400)
            page.screenshot(path=str(OUT / "05-skill-picker-390.png"))
            report["captures"].append("05-skill-picker-390.png")

            # Switch to 黑道全山 to verify red/black dashed runs in real WebGL!
            page.get_by_role("button", name="黑道全山").click()
            page.wait_for_timeout(1200)
            page.screenshot(path=str(OUT / "06-black-runs-390.png"))
            report["captures"].append("06-black-runs-390.png")

            # Switch back to 蓝道以内
            page.locator(".sky-row button").first.click()
            page.wait_for_timeout(200)
            page.get_by_role("button", name="蓝道以内").click()
            page.wait_for_timeout(900)

            # 6. Tap Landmark (Arc 2000) -> Single Solid Alabaster PlaceSurface
            page.get_by_role("button", name="Arc 2000").click()
            page.wait_for_timeout(1400)
            page.screenshot(path=str(OUT / "07-place-surface-390.png"))
            report["captures"].append("07-place-surface-390.png")

            # 7. Tap 去这里 -> Pick UCPA 1600 start -> Real Active 3D Route + Dynamic Bottom Mist!
            page.get_by_role("button", name="去这里").click()
            page.wait_for_timeout(500)
            ucpa_start = page.get_by_role("button", name="UCPA 1600")
            if ucpa_start.count() > 0:
                ucpa_start.first.click()
                page.wait_for_timeout(1600)
            page.screenshot(path=str(OUT / "08-active-route-390.png"))
            report["captures"].append("08-active-route-390.png")

            # 8. Separated A/B Meetup on front-1800: Squad A (black) from UCPA 1600 + Squad B (blue) from Plan Peisey meeting at Arc 1800!
            page.goto(f"{BASE}?now=10:30", wait_until="networkidle")
            wait_webgl_ready(page, 1400)
            page.locator(".sky-row button").nth(1).click()  # back-bowl
            page.wait_for_timeout(1200)
            page.locator(".sky-row button").nth(1).click()  # front-1800
            page.wait_for_timeout(1400)
            page.get_by_role("button", name="Arc 1800").click()
            page.wait_for_timeout(600)
            page.get_by_role("button", name="在这里碰头").click()
            page.wait_for_timeout(1200)
            page.get_by_role("button", name="改").click()
            page.wait_for_timeout(300)
            page.locator('select[aria-label="A 组出发地"]').select_option("ucpa-1600")
            page.locator('select[aria-label="B 组出发地"]').select_option("plan-peisey")
            page.wait_for_timeout(400)
            page.get_by_role("button", name="好了").click()
            page.wait_for_timeout(1600)
            page.screenshot(path=str(OUT / "09-meetup-dual-390.png"))
            report["captures"].append("09-meetup-dual-390.png")

            # 9. Tap 出票 -> Swiss Printed Meetup Ticket (Demo Mode!)
            page.get_by_role("button", name="出票").click()
            page.wait_for_timeout(500)
            page.screenshot(path=str(OUT / "10-meetup-ticket-390.png"))
            report["captures"].append("10-meetup-ticket-390.png")

            # 10. Afternoon Return-to-UCPA at 15:15 from Arc 1800 (real ski return!)
            page.goto(f"{BASE}?now=15:15", wait_until="networkidle")
            wait_webgl_ready(page, 1400)
            page.get_by_role("button", name="回 UCPA").click()
            page.wait_for_timeout(500)
            a1800_start = page.get_by_role("button", name="Arc 1800")
            if a1800_start.count() > 0:
                a1800_start.last.click()
                page.wait_for_timeout(1500)
            page.screenshot(path=str(OUT / "11-return-1515-390.png"))
            report["captures"].append("11-return-1515-390.png")

            # 11. After dark (20:00) on mountain (Col de la Chal) -> 0 lit pistes, direct rescue phone!
            page.goto(f"{BASE}?now=20:00", wait_until="networkidle")
            wait_webgl_ready(page, 1400)
            page.get_by_role("button", name="回 UCPA").click()
            page.wait_for_timeout(500)
            col_btn = page.get_by_role("button", name="Col de la Chal")
            if col_btn.count() > 0:
                col_btn.last.click()
                page.wait_for_timeout(800)
            page.screenshot(path=str(OUT / "12-after-dark-390.png"))
            report["captures"].append("12-after-dark-390.png")
            ctx.close()

            # ---- B. iPhone SE 375x667 @ 2x ----
            ctx_se = browser.new_context(viewport={"width": 375, "height": 667}, device_scale_factor=2)
            page_se = ctx_se.new_page()
            page_se.on("console", lambda m: console_errors.append(f"[375] {m.text}") if m.type == "error" else None)
            page_se.goto(f"{BASE}?now=10:30", wait_until="networkidle")
            wait_webgl_ready(page_se, 1400)
            page_se.screenshot(path=str(OUT / "13-idle-se-375.png"))
            report["captures"].append("13-idle-se-375.png")
            ctx_se.close()

            # ---- C. Desktop 1440x900 ----
            ctx_d = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page_d = ctx_d.new_page()
            page_d.on("console", lambda m: console_errors.append(f"[1440] {m.text}") if m.type == "error" else None)
            page_d.goto(f"{BASE}?now=10:30", wait_until="networkidle")
            wait_webgl_ready(page_d, 1600)
            page_d.screenshot(path=str(OUT / "14-desktop-1440.png"))
            report["captures"].append("14-desktop-1440.png")
            ctx_d.close()

            # ---- D. Real Dist SOS E2E Proofs (Gate V2-3 P0-5!) ----
            # D1. JS OFF on sos.html: numbers clickable, 4 :target French cards work!
            ctx_nojs = browser.new_context(
                viewport={"width": 390, "height": 844}, device_scale_factor=2, java_script_enabled=False
            )
            p_nojs = ctx_nojs.new_page()
            p_nojs.goto(f"{BASE}sos.html", wait_until="domcontentloaded")
            p_nojs.wait_for_timeout(300)
            tel_hrefs = p_nojs.locator("a[href^='tel:']").evaluate_all("els => els.map(e => e.getAttribute('href'))")
            p_nojs.screenshot(path=str(OUT / "15-sos-nojs-390.png"))
            report["captures"].append("15-sos-nojs-390.png")
            # Open one French :target card with JS OFF!
            p_nojs.locator("a[href='#fr-injured']").click()
            p_nojs.wait_for_timeout(200)
            card_visible = p_nojs.locator("#fr-injured").is_visible()
            p_nojs.screenshot(path=str(OUT / "16-sos-card-nojs-390.png"))
            report["captures"].append("16-sos-card-nojs-390.png")
            report["sosChecks"]["noJs"] = {"telHrefs": tel_hrefs, "injuredCardVisible": card_visible}
            ctx_nojs.close()

            # D2. Main bundle blocked -> static SOS link visible & clickable on index.html!
            ctx_blk = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            p_blk = ctx_blk.new_page()
            p_blk.route("**/assets/*.js", lambda route: route.abort())
            p_blk.goto(BASE, wait_until="domcontentloaded")
            p_blk.wait_for_timeout(500)
            static_sos_vis = p_blk.locator("#static-sos-link").is_visible()
            static_sos_href = p_blk.locator("#static-sos-link").get_attribute("href")
            report["sosChecks"]["mainBundleBlocked"] = {
                "staticSosVisible": static_sos_vis,
                "href": static_sos_href,
            }
            ctx_blk.close()

            # D3. Service Worker Offline + sos.html?from=singlemessage
            ctx_sw = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            p_sw = ctx_sw.new_page()
            p_sw.goto(BASE, wait_until="networkidle")
            p_sw.wait_for_function(
                "() => navigator.serviceWorker && navigator.serviceWorker.ready.then(r => !!r.active)",
                timeout=15000,
            )
            p_sw.wait_for_timeout(1200)
            ctx_sw.set_offline(True)
            p_sw.goto(f"{BASE}sos.html?from=singlemessage", wait_until="domcontentloaded")
            p_sw.wait_for_timeout(400)
            offline_tels = p_sw.locator("a[href^='tel:']").evaluate_all("els => els.map(e => e.getAttribute('href'))")
            report["sosChecks"]["offlineWeChatQuery"] = {
                "url": p_sw.url,
                "telHrefs": offline_tels,
                "isSosPage": "tel:+33479078566" in offline_tels and "tel:112" in offline_tels,
            }
            ctx_sw.close()

            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    report["consoleErrors"] = console_errors
    (OUT / "portfolio-report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if console_errors:
        print("FAIL: console errors", file=sys.stderr)
        sys.exit(1)
    if not report["sosChecks"]["noJs"]["injuredCardVisible"]:
        print("FAIL: no-JS SOS card failed", file=sys.stderr)
        sys.exit(1)
    if not report["sosChecks"]["mainBundleBlocked"]["staticSosVisible"]:
        print("FAIL: static SOS hidden when main bundle blocked", file=sys.stderr)
        sys.exit(1)
    if not report["sosChecks"]["offlineWeChatQuery"]["isSosPage"]:
        print("FAIL: offline sos.html?from=singlemessage failed", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
