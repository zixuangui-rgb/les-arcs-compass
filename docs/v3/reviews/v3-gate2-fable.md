# Gate V3-2 / V3-3 — Independent Review A (Fable 5.2)

**Scope:** ArcCompass v3 — MapLibre GL 3D ski map, manual destination sidebar, safety gate, offline PWA, zero-JS SOS.
**Date:** 2026-12-27

## Verdict: PASS WITH CONDITIONS

The safety core (gate, classifier, SOS isolation, offline terrain) is sound and I found no way to get a drawn route across a trap on the outbound leg. Deploy is conditional on the two P0 items below. Both are small.

**How this review was done.** I read every file named in the brief plus `classify.ts`, `tripModel.ts`, `routeCopy.ts`, `useResortState.ts`, parts of `router.ts`, the test files that cover the gate, `scripts/verify-v3-map.py`, and all 20 screenshots with `report.json`. I had no shell in this session: **I did not run `pnpm test`, `pnpm build` or the verifier myself.** Everything below is from reading source and the committed evidence. Where a claim depends on runtime behaviour I could not observe, it is marked *unverified*.

---

## P0 — Must fix before deploy

### P0-1. The committed verification run is red, and screenshot 06 does not show what its name says

- `docs/v3/screenshots/report.json:64-67` records `rotated-zoomed-close-up: ok=false, bearing 143.0 -> 56.3`, and `errors` is non-empty (`report.json:144-146`). `scripts/verify-v3-map.py:468-472` exits 1 in that case. The evidence bundle for this gate is a failed run.
- `06-rotated-180-arrows-downhill.png` was taken at bearing 56.3°, a rotation of about 87°, not 180°. The compass needle in the image confirms it. So there is **no screenshot evidence** for "arrows stay correct when the map is turned upside down".
- Cause: `verify-v3-map.py:217-225` does two right-drags of 190 px and expects more than 90° in total. It got 86.7°.

The arrow logic itself looks right from source: `icon-rotation-alignment: 'map'` with `icon-keep-upright: false` (`skiStyle.ts:85`, `:229`, `:239`), sprites drawn pointing +X (`skiSprites.ts:62-68`), and the build asserts 100% downhill pistes and uphill lifts (`scripts/build-map-v3.py:967-971`). Screenshots 05 and 06 are consistent with that at 143° and 56°. But the gate claim is about 180°, and that is unproven.

**Fix:**
1. In `verify-v3-map.py:216-230`, stop depending on drag distance. Rotate until the measured bearing differs by at least 170° (loop the drag, or do three drags), then assert `rot180_diff > 170`.
2. Re-run, commit a green `report.json`, and regenerate 06.
3. While there: 09 is named `tap-piste-inspect` but shows a lift card (`verify-v3-map.py:318-326` clicks blind). Tap a known piste coordinate, and add a shot of the Bois de Saule card with the trap banner. The trap popover and `设为起点` currently have zero screenshot evidence.

### P0-2. `#static-sos-link` collides with the expanded attribution at 375 px, and has no ground of its own

Answer to the brief's question: **yes, it starts expanded and yes, it collides.**

- `SkiMap3D.tsx:267` adds `AttributionControl({ compact: true })`. It opens expanded and only collapses after the first drag (compare 01 with 04).
- At 375 px (`02-mobile-se-375.png`) the attribution box begins at about x = 36 px. The SOS box is x 14–58 (`index.html:40-48`: left 14, min-width 44). The "©" sits directly under the "S" and the underline of SOS runs into the attribution box.
- At 390 px (`01-mobile-default-390.png`) the two boxes touch: about 2 px between the SOS glyphs and the attribution, and the 44 px hit box overlaps it by about 7 px.
- SOS stays tappable because it is z-index 10 above the map. The defect is that the one safety link on screen is visually fused with a legal notice on first load, on the smallest supported phone.
- Related, same element: the link has no background. In `04-after-drag-pan.png` a lift line and the label "…s. Expre…" run straight through the letters "SOS". In `07-flat-2d-compass-toggle.png` it sits on a busy piste knot.

**Fix:**
1. `index.html:40-53`: give the link solid ground, in the same paper style as the trigger: `background: #f7f5f0; border: 1px solid #121c26; padding: 10px 12px;`. `tests/v2-classify-and-signpost.test.ts:589` reads this rule; update it in the same commit.
2. Keep the attribution clear of it. In `index.css` after line 444: `.map-root .maplibregl-ctrl-bottom-right { max-width: calc(100vw - 96px); }`, and on narrow screens start it collapsed. Check the collapse mechanism against the MapLibre 6.23 DOM rather than from memory; I did not verify which class or attribute it uses in this version.
3. Add a verifier check: bounding boxes of `#static-sos-link` and `.maplibregl-ctrl-attrib` must not intersect at 375 and 390, before any gesture.

---

## P1 — Should fix in the polish pass

### P1-1. `HOME_VIEW` does not frame home on the SE, and clips the summit on 390

Answer to the brief's question: **no, not cleanly on either phone.**

- `02-mobile-se-375.png`: neither `UCPA 1600` nor `Arc 1600` is on screen. The view ends above the village. `Mont Pourri` is gone and `Grand Rocher` is cut by the trigger. A UCPA guest opens the app and their own door is not on the map.
- `01-mobile-default-390.png`: `Mont Pourri` is clipped by the top edge (only "3 779 m" is fully visible), `Aiguille du Saint-Esprit` runs under the 3D button, and `Arc 1600` sits on the attribution box.
- Cause: `SkiMap3D.tsx:19` is a fixed centre and zoom 12.8 for every viewport.

**Fix:** frame by bounds, not zoom. On first load call `cameraForBounds` on a box from UCPA 1600 to Aiguille Rouge with `SCENIC` bearing and padding `{ top: 76, right: 64, bottom: 72, left: 14 }`, and use the result as the initial camera. `resetView` (`SkiMap3D.tsx:361`) should use the same. Add a verifier check that the `places-ucpa` feature is inside the viewport at 375×667.

### P1-2. Lift card: `这里关了` toggles in place, so a double tap reopens

- `FeaturePopover.tsx:109-111`: for lifts the same button, in the same position, flips between `这里关了` and `取消关闭`, and both call `toggleClosed` (`:55`), wired to `toggleClosedEdges` (`App.tsx:135`).
- `useResortState.ts:139-142` states the rule this breaks: "Only ever closes: gloves tap twice, and a second tap must not reopen a run that is shut." The sidebar follows it (`DestinationSidebar.tsx:162` passes `addClosedEdges`). Pistes in the popover follow it by accident, because the button disappears (`:109`). Lifts do not.
- Consequence: a gloved double tap on a closed lift leaves it open, and the route goes through it.

**Fix:** pass `addClosedEdges` to the map as a separate `onMarkClosed` prop and use it for `这里关了`. Show reopening for lifts where pistes have it, in the top row (`FeaturePopover.tsx:77-82`, drop the `isPiste &&` on line 80), and remove the `取消关闭` branch. Three words are in use for one action (`重新打开`, `取消关闭`, sidebar `恢复` at `RouteSteps.tsx:100`); pick one.

### P1-3. Trap card still leads with a primary `去这里`

- `FeaturePopover.tsx:71-73` shows `按当前水平，滑下去回不来`, and `:107` then offers a filled ink `去这里` under it, because `canGoTo` (`:29`) only looks at `destinationId`. The gate refuses afterwards, so nothing unsafe is drawn. But the card says "you will not get back" and "go here" in the same breath.

**Fix:** when `pisteClass` is `trap`, `over_limit` or `closed`, do not render `去这里`. Keep `设为起点` (someone may already be standing there) and `这里关了`.

### P1-4. Nobody who stays on the map is ever told about a trap

- The sidebar is closed by default and the level is only asked inside it. Until then `visualStates` draws everything `normal` (`mapState.ts:49`) and `classesForCards` strips every class but `closed` (`mapState.ts:57-58`).
- So a first-day user who only pans and taps sees Bois de Saule as an ordinary blue run, and its card has no warning. That is the exact case the classifier exists for.

This is a consequence of two correct decisions (no default level, sidebar never opens itself). It still needs an answer.

**Fix (smallest):** when `!levelChosen` and the run is a trap under the cautious default profile, show a neutral line in the card, for example `选了水平才标出回不来的雪道`, with a button that opens the level picker. Do not show the red banner without a chosen level.

### P1-5. The way home is not checked against the map's own trap classes

- `gateDestination.ts:106-108` returns `computeReturnToUCPA` directly. The trap check and the new retry (`:141-150`) apply to the outbound route only.
- The router's no-return set and the classifier's trap set are not the same set. `classify.ts:53-58` (rule A) ignores `derived-snap` walks, and `classify.ts:70-79` (rule B) marks a whole named run once more than half of it is trap, including pieces from which home is reachable.
- So a home route can legally be drawn along a line whose card says `滑下去回不来`. `useTrip.ts:2-3` promises this cannot happen.
- No test would catch it: `tests/v3-app-wiring.test.ts:170` skips everything that is not `kind: 'route'`, and `sweepGate.ts` checks `home.primary` only for downloads (`:58`).

I did not find a concrete origin where this occurs. It is an untested invariant, not a demonstrated bug.

**Fix:** extend the wiring test at `v3-app-wiring.test.ts:170-175` to `kind: 'return'` with a non-null `primary`. If it finds cases, apply the same "retry with traps closed" in the return path, and when no trap-free way exists keep the route but add a line that says so.

### P1-6. A browser that cannot parse the bundle gets silent snow

- `vite.config.ts:98` sets `target: 'es2022'`. `index.html:58` is an empty `#root`, there is no `<noscript>`, and no non-module script.
- If the module fails to parse or load (older iOS WebView inside WeChat, a blocked chunk, JS off), React never starts, so neither `ErrorBoundary` nor the WebGL notice (`SkiMap3D.tsx:380-402`) can render. The user sees a pale blue page with the word "SOS" and nothing else, forever.
- SOS itself is fine in all three cases, which is the important part. I could not check whether the built output actually contains syntax that older Safari rejects; *unverified*.

**Fix:** put static text inside `#root` (React replaces it on first render): `地图载入中。打不开就更新系统或换浏览器；求助在左下角。` and add a `<noscript>` with the same sentence. `tests/v2-classify-and-signpost.test.ts:585` asserts `<div id="root"></div>` literally and needs updating.

### P1-7. Docs and the live verifier still describe v2

- `scripts/verify-live-pages.py:2,10,23-32` checks `terrain-v2/*` and `stills-v2/*`, all deleted in this working tree. Run against a v3 deploy it fails on every asset. If it is part of the release routine, this blocks the release; treat as P0 in that case.
- `README.md:48-49,55,81,90-101,118-122` describes Three.js, meetup tickets, `bake-terrain-v2.py`, stills. `CONTRIBUTING.md:48,55,72-73,88` tells contributors to run deleted scripts and names deleted tests (`v2-world.test.ts`, `v2-ui-safety.test.ts`).
- `package.json:16` still says "mixed-group meetup planner".

**Fix:** rewrite these for v3, or delete `verify-live-pages.py` and point to `verify-v3-map.py` with a `--base-url` option.

### P1-8. Dead v2 code ships in the app's source

Single-feature discipline holds on screen: no meetup, ticket or mist strip is reachable. It does not hold in the source:

- `src/copy/screen.ts`: only `candidateLabel` and `GPS_LINE` are imported (`PlaceSearch.tsx:2`, `tripModel.ts:2`). Dead: `signName`, `placeCaveat`, `UNVERIFIED_DOWN`, `TOO_LATE_TO_GO`, `NO_WAY_THERE`, `lineNote` and its helpers (`:57-127`), `lineName`, `leaveAgainBy`, `NOT_BACK_TODAY`, `LOOK_AT_THE_SIGNS`, and the whole meetup block `squadNames`, `moverLine`, `dayLabel`, `LINK_PROBLEM`, `IN_WECHAT` (`:141-167`). The file header still says "the v2 screen".
- `src/state/stepState.ts:26-109`: squads, `followPhone`, `departureFor`, `heldDeparture`, dock hints. Only `closureIdsFor` is used.
- `src/hooks/useResortState.ts:310-336` `returnAdvice` ("Dock wording") is used only by `tests/resort-state.test.ts`. `toggleClosedEdge` (`:195`) and `dismissError` (`:296`) have no caller in `src`.
- `src/sidebar/tripModel.ts:61` `destinationOfEdge`: no caller.
- `src/map/types.ts:49` / `SkiMap3D.tsx:361` `resetView`: no caller.
- `tests/v2-classify-and-signpost.test.ts` is a v2-named file carrying live v3 assertions.

**Fix:** delete the dead exports and their tests, move `candidateLabel` and `GPS_LINE` into `src/copy/signpost.ts` or a small `gps.ts`, rename the test file.

### P1-9. Navette step reads as "ride to Arc 2000"

- `14-return-ucpa-1515.png`: step 1 is headed `坐 Navette`, named `Arc 2000`, then `到 Arc 1600 下车`. The name is where you board, but next to "ride the Navette" it reads as the destination, which is the opposite direction.

**Fix:** in `RouteSteps.tsx:57-60`, for `step.kind === 'navette'` render the name as `在 {name} 上车`.

---

## P2 — Nice to have

**Terrain (`demProtocol.ts`)**
1. Mixed-resolution seams. `LOCAL` (`:11-15`) has z11 `1062-1063 × 731-732` but z12 only `2124-2126 × 1463-1465`. z12 column 2127 (lon 6.94–7.03) and row 1462 (lat 45.64–45.71) are cut from z10 (`:173`), although their z11 parents are real files. Zooming in there loses detail and puts a step along lon 6.943 and lat 45.644. Cut from the best local ancestor instead of always `BASE_Z`, or ship the missing seven z12 tiles.
2. Canvas round trip. `decodeMetres` and `encodeMetres` (`:64-88`) go through `getImageData` and `convertToBlob`. Browsers that add noise to canvas readback (Safari private browsing, Brave, Firefox with fingerprinting resistance) could turn a low-bit change in R into a 256 m spike on cut tiles. MapLibre's own DEM decoding has the same exposure, so this only adds a second pass. Test once in Safari private mode; if it spikes, pre-bake the cut tiles.
3. Beyond the z10 grid everything is a flat 1 100 m (`:17`, `:178`), so the grid edge is a wall of up to 2 000 m. It is about 45 km out and fogged; `08-high-pitch-70-horizon.png` shows a clean horizon. Leave it, but do not widen `MAX_BOUNDS` without widening the grid.

**Gate (`gateDestination.ts`)**
4. `:165` computes `down` but never checks `down.ok`. A failed route has `minutesRange: [0, 0]` (`router.ts:596`), so arrival time would silently ignore the descent. `tests/sweepGate.ts:48-50` proves it holds for today's data without closures. Make it a runtime rule: `if (down && !down.ok) return refuse('unreachable', …)`.
5. Wording: `已拦截` (`:148`, `:158`) and `暂不提供路线` (`:160`) are system-speak. The after-dark sentence (`:112`) is three clauses of `如需…请选…或直接…`. Suggest `天黑了，不再排上山和滑行的路线。回 UCPA 点「回 UCPA 1600」。` — the numbers already stand below it.

**Map**
6. Trap and over-limit look identical (`skiStyle.ts:25-27`, both 0.26). At that opacity natur dashes almost vanish on snow (`17-offline-3d-map.png`). Give `trap` its own mark, for example a dark cross-hatch dash.
7. Trap banner uses `bg-piste-red` (`FeaturePopover.tsx:72`), which `index.css:25` reserves for difficulty. Use ink.
8. A piste that is drawn but not in the graph opens a card with no buttons and no reason. `unreachable` runs also get no line. Add `不在路线里` / `从出发地到不了`.
9. `设为起点` on a piste uses the lower end of the tapped piece (`mapState.ts:175`, `gateDestination.ts:181-183`). Correct and safe: never the top, and no fork lies between tap and node. But the label is the bare run name (`tripModel.ts:42`) while a directory run says `… 底部` (`:29`). Say `{name} 途中`.
10. Compass. From any free bearing the first tap goes to scenic, never north (`MapControls.tsx:62,69`). While rotated, the label reads `当前 3D，回到 3D 视角`. Say `回到默认视角`.
11. `window.__ARC_MAP_DEBUG__` ships in production (`SkiMap3D.tsx:285-289`). Read-only, harmless; gate it behind `?debug` or build mode if you want a clean global scope.
12. Step markers overlap: 5 hides 6 in `16-desktop-sidebar-route.png`. The start pin is always under step 1 (`13-route-arc2000-on-map.png`).
13. Label collisions in the default view: `Aiguille Rouge 3 226 m` sits on its own lift arrow, `3 033 m` on a black run (`01`). In `07` the collapsed attribution button covers `Col de la Chal 2 530 m`.
14. A route that changes by itself at a time boundary re-fits the camera (`App.tsx:87-95`) while the user may be panning. Only re-fit on a destination or origin change.
15. Colour-blind evidence is thin. `19` and `20` look identical to me; diff them to confirm the second filter applied. Neither frame has a red and a green run with arrows side by side. From source the design is right (double chevron for red, solid head for black, `skiSprites.ts:63-68`), but the pictures do not prove it. No touch-gesture evidence either: all camera checks use the mouse.

**Sidebar**
16. `chooseOrigin` and `chooseDestination` open the drawer (`useTrip.ts:52,57`) after `去这里`, `设为起点` or a map pick. That follows a user action and I think it is right, but it is not "manual toggle only" in the strict sense. Decide and write it down.
17. Two SOS links on one screen after dark (`15-after-dark-2000.png`: `parts.tsx:64-66` plus the footer). Drop the one in `Rescue` inside the drawer.
18. Five `勿入…` lines under one step (`12-route-arc2000-sidebar.png`), including `勿入无名等级未核实的雪道`. Merge same-kind forks into one line: `勿入红道 Arolles、Cachette、Clocheret`.
19. Number format differs: sidebar `1620 → 1220 m` (`10`), map `1 620 m`, card `1 620 m → 2 260 m` with wide gaps (`09`).
20. Half of the map buttons show beside the open drawer on phones (`10`, `11`). They are correctly blocked, they just look cut off. Hide `MapControls` while `sidebarOpen` below 960 px.
21. `MapControls.tsx:19` uses top `safe + 14`, the trigger uses `safe + 12` (`index.css:129`). They sit 2 px apart on a notched phone.

---

## Answers to the checklist

| Question | Answer | Evidence |
|---|---|---|
| Attribution starts expanded and collides with SOS at 375/390? | **Yes** at 375, touching at 390 | P0-2 |
| `HOME_VIEW` frames UCPA/Arc 1600 and Aiguille Rouge/Mont Pourri on SE and 390? | **No** | P1-1 |
| Pan, zoom, rotate, 0–72° pitch, compass toggle free, no snap-back? | **Yes** from source (`bearingSnap: 0`, `maxPitch: 72`, `cooperativeGestures: false`, `SkiMap3D.tsx:249-250`) and `report.json` (pan delta 0.00000°, pitch 72.0). Mouse only. | P2-15 |
| Arrows correct under rotation? | Correct by construction and at 143° / 56°. **180° unproven.** | P0-1 |
| Readable under deuteranopia / protanopia? | By design yes; evidence weak | P2-15 |
| Buildings below all symbols? Z-fighting, accents, spikes? | Order correct (`skiStyle.ts:209-216` before every symbol layer). No z-fighting or spikes in 05, 08, 09, 13. Accents present (Belvédère, Mélèzes, Têtes, Comborcière). No name in `public/map-v3` falls outside the shipped glyph ranges except CJK, which the phone draws. | — |
| `demProtocol.ts` offline-safe, leak-free, spike-free? | Offline-safe: yes, never asks for a file that is not there. Leak-free: yes, 9 float tiles and 48 cut tiles at most. Spike-free: the interpolation is in metres with correct half-pixel centres and two-tile edges. Caveats in P2-1, P2-2. | — |
| Sidebar closed by default, also after reload? | **Yes** (`useTrip.ts:31`, nothing stored; `report.json` both checks) | P2-16 |
| Meetup / ticket / mist clutter on screen? | **None on screen.** Dead code remains. | P1-8 |
| `.sidebar-aside` blocks map controls on mobile? | **Yes.** z 19 in the root context, map controls are inside the fixed `.map-root`; test at `design-tokens.test.ts:111-116`. | — |
| Level picker avoids defaulting to black, dims after choice? | **Yes.** No button pressed until chosen (`LevelPicker.tsx:21`), black is last. Dimming visible in 17. | P1-4, P2-6 |
| `junctions`, `hazards`, `notes`, `liftTopWarning`, `closingLabel`, whole-run `这里关了` surfaced? | **All six, yes** (`RouteSteps.tsx:27,42,64,75-77,155-156`; `tripModel.ts:90-92`). | P2-18 |
| Trap card and `设为起点` on `edge.to`? | Banner correct, `edge.to` correct | P1-3, P2-9 |
| Dead leftovers? | **Yes, many** | P1-7, P1-8 |
| Gate refinements: loophole or regression? | **None found.** Spur tolerance still refuses `closed`, `over_limit`, `trap`, any unknown piece and any run with no safe piece (`:122-127`), and the route must still reach the top. The retry refuses if the detour fails or still touches a trap (`:148`) and does not blame closures (tested at `v3-safety-and-data.test.ts:252-268`). | P1-5, P2-4 |
| `vite.config.ts` | Precache covers js, mjs, geojson, pbf, png, woff2 (`:86`). `sos.html` is its own entry (`:103`) and excluded from the fallback (`:88`). Query bypass works (`:91`, `offline-sos-wechat-query` green). | P1-6 |
| SOS under crash / no WebGL2 / no JS? | **Reachable in all three.** Outside `#root`, plain HTML link, own page with build-time `tel:` links (18). | P0-2, P1-6 |

---

## What works and must not be broken

- **One gate.** Search, chips, map tap and popover all go through `gateDestination`. Refusals carry no route. The sidebar and the map read the same `Trip` object.
- **Zero-JS `sos.html`**: own Rollup entry, numbers injected at build with a hard failure on a bad format (`vite.config.ts:15-48`), cards via `:target`.
- **`#static-sos-link` outside `#root`**, with a duplicate inside the drawer exactly where the drawer covers it.
- **Offline terrain**: the `alpine-dem://` protocol that can never 404, metre-space interpolation, bounded caches, per-caller buffer copies.
- **No sprite sheet, no external request.** `zero-external-requests` and `zero-failed-requests` are green; offline cold start renders the full map (17).
- **Arrow grammar**: single chevron, double for red, solid head for black, shafted arrow for lifts; hidden rather than wrong when a lift is ridden down (`skiStyle.ts:80,88`).
- **Closed wins over everything** in `statesOf` and `visualStates`. Closures expire at Paris midnight.
- **No default level**, buttons instead of radios, natur only under black.
- **WebGL context loss** handling: rebuild at the same camera, timed fallback with a retry button and a pointer to SOS.
- **`这里关了` in the sidebar is add-only** and covers the whole signed run via `closureIdsFor`.
- **GPS only on tap**, an uncertain fix is a question and not an origin, stale after five minutes.
- **Token discipline** in `index.css`: stock Tailwind scales switched off, no blur, no shadow.
