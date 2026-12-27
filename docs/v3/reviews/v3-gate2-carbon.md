# Independent Review Report — Gate V3-2 / V3-3 (Reviewer B: Antigravity Carbon High)

**Target**: `/Users/hell/ICML/les-arcs-compass` (ArcCompass v3: MapLibre GL v6.23.1 Free 3D Ski Map + Minimal Manual Destination Sidebar)
**Date**: 2026-12-27
**Scope Audited**: Full `src/{map,routing,sidebar,engine,hooks,state,copy,sos}/*`, `index.html`, `sos.html`, `vite.config.ts`, `scripts/{build-map-v3,verify-v3-map,verify-live-pages}.py`, `README.md`, `CONTRIBUTING.md`, `dist/sw.js`, 348 Vitest tests, constructive graph probes across 15,952 piste-origin pairs & 51 unlisted stations, and visual inspection of all 20 rendered screenshots in `docs/v3/screenshots/01..20.png` + `report.json`.

## Verdict: **`PASS WITH CONDITIONS`**

The core v3 rewrite (MapLibre GL v6.23.1 offline 3D terrain & vector cartography, default-closed single-feature sidebar, signpost copy, and zero-JS `sos.html`) is a massive leap forward in clarity and architecture. However, 4 P0 blockers must be fixed before live deployment:

## P0 — Must Fix Before Merge / Live Deploy
1. **P0-1. Safety Gate Bypass on Unlisted Lift Bottom Stations (`Tétras 下站`, `Éterlou 下站`, `Lac des Combes 下站`)**: `src/routing/mapState.ts:147` classifies `f.kind === 'station'` (`id: 'l263347888:bottom'`) as `kind: 'hub'` instead of `'lift'`, skipping Step 5 of `gateDestination.ts` (`avoidDragLifts`, `closedEdgeIds`, `liftTopWarning`). Fix: `const isLift = f.kind === 'lift' || (f.kind === 'station' && f.id.endsWith(':bottom'));` + regression test.
2. **P0-2. Unchecked `down.ok` and `onTrap(down)` on Piste Descent (`src/routing/gateDestination.ts:160-163`)**: Must check `down.ok`, apply trap-avoiding retry, pass `departAtMinutes: nowMinutes + route.minutesRange[1]`, and refuse `'unreachable'` if descent fails or touches a trap.
3. **P0-3. Mobile Bottom-Edge Overlap (`AttributionControl` collides with `#static-sos-link` at 375/390px) & 375×667 SE Camera Clips `UCPA 1600` + `Arc 1600` Off-Screen**: Collapse initial `AttributionControl` on `< 640px`, set `max-width: calc(100vw - 96px)`, and frame `HOME_VIEW` responsively via `cameraForBounds` from UCPA 1600 to Aiguille Rouge.
4. **P0-4. Unmigrated v2 Live Verifier & Docs + Red `report.json` (`27/28`)**: Migrate `scripts/verify-live-pages.py`, `README.md`, `CONTRIBUTING.md`, `package.json`, and fix `scripts/verify-v3-map.py` to rotate genuinely `> 170°` and produce a green `report.json`.

## P1 — Should Fix
- **P1-1**: Background 1-minute `clock.minutes` tick must NOT hijack camera (`fitBounds`) or erase an active route mid-descent before `HOME_BY`.
- **P1-2**: Place route `stepMarkers` at segment midpoints (`stepFocus`) so `1` doesn't hide `pin-start` and `5`/`6` don't stack; move `route-end-markers` after `route-step-markers` so `Arc 2000` label always wins placement.
- **P1-3**: Add distinct stroke redundancy for red pistes (or lower arrow `minzoom` + long-dash red) so red vs green is unmistakable under deuteranopia & protanopia at default zoom `12.8`.
- **P1-4**: Hide `MapControls` & attribution on mobile (`< 960px`) when `sidebarOpen` is true; make `FeaturePopover` `Escape` IME-safe & stop propagation so desktop `Escape` closes popover first.
- **P1-5**: Unify square-paper tokens (`0px` radius — remove `rounded-[4px]` in `src/map/*`) and purge dead v2 meetup/dock exports from `src/{copy,state,hooks}`.

## P2 — Nice to Have
- **P2-1**: Upgrade `demProtocol.ts` `cutTile` to 4×4 Catmull-Rom bicubic interpolation for C¹-smooth outer hillshade.
- **P2-2**: Wire or prune unused `viewOnly` peaks array in `les-arcs-destinations.json`.
- **P2-3**: Call `setFailure(null)` inside `webglcontextrestored` in `SkiMap3D.tsx`.
