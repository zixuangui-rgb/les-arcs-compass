# Gate V3-4 — Final Release Sign-Off, Independent Review A (Fable 5.2)

**Target:** ArcCompass v3, commit `ec2e3b1`, live at `https://zixuangui-rgb.github.io/les-arcs-compass/`
**Date:** 2026-12-27

## Verdict: PASS

Every P0 and P1 condition from Gate V3-2/V3-3 (synthesis, Fable, Carbon) is closed in source, and each is backed by a test or a verifier check. Nothing I found blocks the release. The residual items in the last section are honest limits, not conditions.

**How this was checked.** I read every file named in the brief, plus `demMath.ts`, `homeView.ts`, `tripModel.ts`, `App.tsx`, the relevant tests, `report.json`, `live-report.json`, and the eleven refreshed screenshots. I had no shell: **I did not run `pnpm test`, the verifiers, or open the live site myself.** The 380/380 figure and the green Actions run are taken from the brief. The 65/65 and 38/38 figures I confirmed by reading the two committed/local reports (all `ok: true`, `errors: []`).

## P0 checklist

| # | Condition | Status | Evidence |
|---|---|---|---|
| P0-1 | Unlisted lift bottom station goes through the lift step of the gate | **Closed** | `mapState.ts:205` `isLift = lift ‖ (station && id.endsWith(':bottom'))`, with `endNodeId` from the lift edge. Regression at `v3-app-wiring.test.ts:375-383` (Tétras: `over_limit` with tows avoided, `closed` when marked, `liftTopWarning` otherwise). |
| P0-2 | Piste descent checked: `departAtMinutes`, trap retry, `down.ok && !onTrap(down)` | **Closed** | `gateDestination.ts:198-199`: `offTraps(dest.nodeId, leaveFrom, topMinutes)`, then refuses `unreachable` on `!down.ok ‖ onTrap(down)`. |
| P0-3a | `#static-sos-link` solid alabaster ground and ink border | **Closed** | `index.html:51-54`. Seen in 01, 02, 06, 09, 09b: no line or label runs through SOS. |
| P0-3b | Attribution folded on phones, never reaches SOS | **Closed** | `foldCredits` (`SkiMap3D.tsx:43-49`), `index.css:456` `max-width: calc(100vw - 104px)` (stricter than the 96 px asked). `report.json`: no intersection at 375 and 390, folded and opened; same on live. |
| P0-3c | Home view frames UCPA 1600 → summit on SE, 390 and desktop | **Closed, by another mechanism** | `homeView.ts` scales zoom from screen height instead of `cameraForBounds`, with a stated reason (flat box ignores pitch and terrain). Outcome verified: `outside=[]` at 375×667, 390×844, 1440×900, locally and live. 01 and 02 show UCPA 1600, Arc 1600, Arc 1950/2000, Aiguille Rouge and Mont Pourri in full. |
| P0-4a | Green report, real 180° rotation, trap and piste card shots | **Closed** | `report.json`: `rotated-180-close-up … turned 179.7`, 65 checks, no errors. 06 shows the needle flipped and arrows consistent with the contours. 09 is a real piste card (Belvédère), 09b the Bois de Saule trap card. |
| P0-4b | Live verifier, README, CONTRIBUTING, `package.json` on v3 | **Closed** | `verify-live-pages.py` checks `map-v3`, `dem-v3`, glyphs and fonts byte for byte against the checkout; no v2 path remains. README and CONTRIBUTING describe MapLibre, the seven gate steps and the current test files. `package.json:16` updated. |

## P1 checklist

| Item | Status | Evidence |
|---|---|---|
| `这里关了` is add-only; reopening is `恢复`, in the top row, for lifts too (Fable P1-2) | **Closed** | `FeaturePopover.tsx:94-99, 133-135`; `App.tsx:137-138` wires `addClosedEdges` / `toggleClosedEdges`; test at `v3-app-wiring.test.ts:317-319`; `double-tap-stays-closed` green. |
| No `去这里` on trap / over-limit / closed runs (Fable P1-3) | **Closed for pistes** | `FeaturePopover.tsx:73-74`; 09b shows only `设为起点`, `这里关了`. See residual 5 for lifts. |
| Trap banner in ink, not piste red (Fable P2-7) | **Closed** | `FeaturePopover.tsx:89`; `trap-card-warns-in-ink: rgb(18, 28, 38)`; 09b. |
| Unchosen-level hint with `选水平` (Fable P1-4) | **Closed** | `trapsBeforeLevel` (`mapState.ts:66`), `FeaturePopover.tsx:122-127`; `unchosen-level-hint` and `hint-opens-level-picker` green. |
| Way home checked against traps (Fable P1-5) | **Closed** | `returnHome` (`gateDestination.ts:117-126`) detours or sets `trapWarning`, shown at `RouteSteps.tsx:148`. Covered by `sweepHome.ts` from every piste end and by `v3-app-wiring.test.ts:171-176`. |
| Clock tick neither moves the camera nor erases a route in progress (Carbon P1-1) | **Closed** | `tripKeyOf` / `heldTrip` (`tripModel.ts:71-82`), `App.tsx:89-96`, late line at `RouteSteps.tsx:157`; three `clock-*` checks green; nothing held from 16:20. |
| Step markers at segment midpoints, end label wins (Carbon P1-2) | **Closed** | `middleOf` (`mapState.ts:164`), `route-end-markers` after `route-step-markers` (`skiStyle.ts:287-295`). In 16: start pin clear of 1, 5 and 6 side by side, `Arc 2000` and `UCPA 1600` both named. |
| Red vs green without colour (Carbon P1-3) | **Closed** | `pistes-red` dash `[8, 2]`, arrows from `minzoom 12.4` (`skiStyle.ts:185, 232`), test at `v3-map.test.ts:20-26`. In 19/20 red and green share one olive hue and still differ: dashed with double chevrons against solid. |
| Phone drawer hides map buttons and credits; `Esc` closes the card first; top margins aligned (Carbon P1-4, Fable P2-20/21) | **Closed** | `MapControls.tsx:20, 67`, `index.css:427-431`, capture-phase `Escape` with `isComposing` guard (`FeaturePopover.tsx:52-63`); 11 is clean; `escape-closes-the-card-first` green. |
| Square paper tokens, dead v2 exports removed (Carbon P1-5, Fable P1-8) | **Closed in the named scope** | No `rounded-[` in `src`; none of the listed dead exports remain in `src/{copy,state,hooks,sidebar,map}`; test file renamed to `classify-and-signpost.test.ts`. See residual 7. |
| `#root` fallback text and `<noscript>` (Fable P1-6) | **Closed** | `index.html:65-69`; `nojs-app-is-not-blank` green. |
| Navette step reads `在 {name} 上车` (Fable P1-9) | **Closed** | `RouteSteps.tsx:59`; 14 shows `在 Arc 2000 上车 / 到 Arc 1600 下车`. |
| Merged `勿入` lines (Fable P2-18) | **Closed** | `forkSignposts`; 16 shows `勿入红道 Arolles、Cachette、Clocheret。` |
| One SOS link in the drawer (Fable P2-17) | **Closed** | `one-way-to-sos-in-the-drawer: links=1`; 15 shows the two phone numbers and a single footer link. |
| Bicubic terrain from the best local ancestor; `setFailure(null)` on context restore (Carbon P2-1/P2-3, Fable P2-1) | **Closed** | `demMath.ts` Catmull-Rom with range clamp against overshoot, `ancestorOf` (`demProtocol.ts:138-141`), `SkiMap3D.tsx:302`. |

## Residual caveats

None of these blocks the release. The first three matter most on the mountain.

1. **No real phone has touched it.** All gesture evidence is Chromium with a mouse. Two-finger rotate and pitch, glove taps on 44 px targets, the notch insets, WebGL context loss after backgrounding, and the WeChat in-app browser need one pass on a real iPhone on site.
2. **It does not know what is open today.** Geometry is OSM, not surveyed; closures exist only when the user taps `这里关了`; lifts without a verified time are assumed to stop at 16:00. The README says this plainly. Signs and pisteurs come first.
3. **The held route covers only "too late to leave".** If the clock passes a lift's closing time, the route is replaced by a refusal that names the lift. That is correct, and deliberate (`v3-sidebar.test.ts:203`), but a skier mid-route will see the line vanish.
4. **Home view is tuned for upright screens.** Zoom is clamped at 11.9, so below roughly 600 px of height (a phone held sideways) UCPA or the summit will leave the frame. Not tested.
5. **A closed lift, or a tow with "avoid tows" on, still shows `去这里` on its card.** `refused` at `FeaturePopover.tsx:73` applies to pistes only. The gate refuses with the right sentence, so nothing unsafe is drawn; it is a wording inconsistency.
6. **Colour-blind frames.** 19 and 20 look the same to my eye; I rely on the verifier's 14 % pixel difference that both filters ran. Red (long dash) and Natur' (short dash) end up in a similar olive and are told apart only by dash length and chevrons.
7. **Leftovers.** `engine/router.ts:1025` still carries the meetup planner. `window.__ARC_MAP_DEBUG__` ships in production because the live verifier reads it. Trap and over-limit runs still fade identically (Fable P2-6). In 16, step 9 hides behind the destination flag.
8. **`<noscript>` says `地图载入中`,** which never comes true without scripts. The pointer to SOS in the same sentence is right.
9. **Evidence housekeeping.** `docs/v3/live-verify/` is untracked; commit it so the 38/38 live run is archived with the gate. The live verifier compares map, terrain, glyph and font files byte for byte but not the JS bundle, so "live is `ec2e3b1`" rests on the Actions run, not on that script.
10. **Canvas readback noise** (Safari private mode, Brave) on cut terrain tiles remains untested (Fable P2-2).

**Signed off for release: PASS.** — Reviewer A (Fable 5.2)
