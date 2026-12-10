# Bangkok Envelope, Soi 62

A Next.js zoning and massing study for The Excel Ladprao–Sutthisan, deed 3128 in Yo.7-10. The site can be edited in plan or inspected in 3D. The same plot and frontage drive the Courtyard Wing, Taller Condo and Garden Bar studies.

The options appear in the order Courtyard Wing, Taller Condo, Garden Bar. Courtyard Wing remains the default three-storey apartment study, and the two compact concepts retain their existing layouts and default results. Taller Condo targets eight storeys at 22.95 m in one low-rise block with surface parking, with five-to-seven-storey alternatives when the target does not fit. It stays below 23 m and 10,000 m² per block, and its card remains selectable when no layout is found.

The app reports the 5:1 FAR budget separately from each alternative's study mass and leaves the full regulatory allowance unresolved. Building classification uses each block's gross area and height; scheme FAR uses the combined FAR-counted area. Taller Condo models one bay per 120 m² of gross floor area, rounded up, and checks continuous vehicle access. The final unit schedule, vehicle turning, accessible bays and pedestrian routes, surveyed driveway and road geometry, fire and structural design, and project approvals remain review items. The filed two-block area fixture verifies arithmetic and classification, rather than reproducing those buildings as a generated concept.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000` to see the full-screen 3D map. Select **Draw plot** to start an outline or **Edit plot** to move corners. In 3D, drag or use the arrow keys to orbit. Scroll or pinch to zoom. **Explore** opens the wider read-only neighborhood, and **Back to site** returns to the current study. On a phone, the project panel expands from the bottom of the screen.

Use **Inputs** to edit the use, frontage and road width for the shared study site. Storeys, floor-to-floor height and footprint scale control the compact concepts. Taller Condo uses its own height and storey search for apartment scenarios.

## Evaluation API

Send a JSON object to `POST /api/evaluate` with `parcel` (ordered `[x, y]` corners in local metres), `frontage` (zero-based edge index), `roadWidth` (public right-of-way in metres), `use` (`"apartments"` or `"house"`), `storeys`, `floorHeight` (metres per storey) and `scale` (footprint multiplier). All seven fields are required. Malformed JSON returns HTTP 400. A body that fails scenario validation returns HTTP 422 with an `error` message.

The response carries the compact study at the top level and the condo study under `tallerCondo`. Each study has its own `status`, `concepts`, site review, `maxFloorArea` (the base FAR budget where Yo.7-10 applies) and `profileFloorArea` (the model's cap when applicable). In-zone house requests return `outside-profile` for `tallerCondo`. Compact concepts return a numeric `units` count, and a fitted Taller Condo returns `units: null` while its unit schedule is pending. `fullAllowance` retains `status: "unresolved"` and null `floorArea` and `height`.

## Build and host

Use Node.js 22 or later within the range in `package.json`. Run `npm run typecheck`, `npm run build` and `npm start` to verify the production app. The frontend and `POST /api/evaluate` run in the same HTTP service. On Railway, use `npm run build` and `npm start`, and optionally set `/api/health` as the health-check path. The app uses the platform port without a database or runtime GIS credentials.

Run `npm run test:rules` to check building-class thresholds and the filed two-block totals, and `npm run test:map` for map display regressions. With the server running, `npm run test:scenarios` checks the geometry and zoning regressions. Pass a deployment URL after `--` to run the same checks against that deployment.

Run `npx playwright install chromium` once, then `npm run test:studio` against the running app to check Studio at desktop and phone sizes. Set `STUDIO_TEST_URL` for a different local URL or `STUDIO_TEST_CHANNEL=chrome` to use installed Chrome.

Run `npm run data:refresh -- --neighborhood` to refresh the display-only BMA neighborhood asset. The evaluation API uses the separately stored site evidence extract.

[HANDOFF.md](HANDOFF.md) contains the paste-ready brief, official source links, rule scope and open survey items.

## Usage logs

Set `SOI62_USAGE_LOGGING=on` on the service to enable logging. In Railway Observability, filter the `soi-62` service logs by `@category:app-usage`. A page view or named control click logs its action and randomly generated browser and session IDs. The ID stays with a browser profile, and a session renews after 30 minutes of inactivity.

Open `/analytics/opt-out` on the deployed site to turn off usage logging for that browser profile. Open the same link when using a new profile or a private window. The ingestion route also checks the opt-out cookie.
