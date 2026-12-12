# Bangkok Envelope, Soi 62

A Next.js zoning and massing study for The Excel Ladprao–Sutthisan, deed 3128 in Yo.7-10. The site can be edited in plan or inspected in 3D. The same plot and frontage drive the Courtyard Wing, Taller Condo and Garden Bar studies.

The app reports the 5:1 FAR budget separately from the study mass and leaves the full regulatory allowance unresolved. Taller Condo targets eight storeys in one low-rise block with accessible surface parking. Fire and structural design, the unit schedule and survey evidence remain review items.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000` to see the full-screen 3D map. Each load starts above the neighborhood and moves toward the site. Interacting with the map or using the device’s reduced-motion setting skips the flight. Use **Focus on model** to hide the floating panel and concept selector, and press Escape to bring them back.

Select a building beneath the model to compare concepts. **Overview** shows the selected design’s floor area, site coverage and rule checks. **Inputs** changes the use, height, scale and frontage. On a phone, tap a section to expand the bottom panel.

Select **Draw plot** to start an outline or **Edit plot** to move corners. In 3D, drag or use the arrow keys to orbit. Scroll or pinch to zoom. **Explore** shows the existing filed buildings in the wider neighborhood. **Back to site** restores the proposal.

**Layers** controls the envelope, neighborhood, vegetation and labels. **Sunlight** changes the direction and warmth of the light. Surrounding buildings use mapped footprints and recorded heights, with the two filed heights applied in Explore. Footprints with unknown heights remain outlines. Roof shapes and equipment, façades, landscaping, vehicles and lighting are illustrative. The daylight presets do not simulate a particular date or certify solar access. The evaluation uses the original site evidence and calculated geometry.

**Export study** prints the selected design and its checks, saves a PNG of the current 3D view, or downloads the scenario and evaluation as JSON. These exports run locally in the browser.

## Build and host

Use Node.js 22 or later within the range in `package.json`. Run `npm run typecheck`, `npm run build` and `npm start` to verify the production app. The frontend and `POST /api/evaluate` run in the same HTTP service. On Railway, use `npm run build` and `npm start`, and optionally set `/api/health` as the health-check path. The app uses the platform port without a database or runtime GIS credentials.

Run `npm run test:rules` to check building-class thresholds and the filed two-block totals. With the server running, `npm run test:scenarios` checks the geometry and zoning regressions. Pass a deployment URL after `--` to run the same checks against that deployment.

Run `npx playwright install chromium` once, then `npm run test:studio` against the running app to check Studio at desktop and phone sizes. Set `STUDIO_TEST_URL` for a different local URL or `STUDIO_TEST_CHANNEL=chrome` to use installed Chrome.

Run `npm run data:refresh -- --neighborhood` to refresh the display-only BMA neighborhood asset. The evaluation API uses the separately stored site evidence extract.

[HANDOFF.md](HANDOFF.md) contains the paste-ready brief, official source links, rule scope and open survey items.
