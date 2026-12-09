# Bangkok Envelope, Soi 62

A Next.js zoning and massing study for The Excel Ladprao–Sutthisan, deed 3128 in Yo.7-10. The site can be edited in plan or inspected in 3D. Both residential options are evaluated by the server against the same scenario.

The app evaluates a deliberately limited residential concept study. It reports the 5:1 FAR budget separately from the illustrative study mass and leaves the full regulatory floor-area and height allowance unresolved. Each concept includes source-linked modeled checks and outstanding reviews for survey evidence, nearby water and assumed public-road access as applicable.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000` to see the full-screen 3D map. Select **Draw plot** to start an outline or **Edit plot** to move corners. In 3D, drag or use the arrow keys to orbit. Scroll or pinch to zoom. **Explore** opens the wider read-only neighborhood, and **Back to site** returns to the current study. Use **Inputs** in the floating project panel to change the use, height, scale or frontage. On a phone, the project panel expands from the bottom of the screen.

## Build and host

Use Node.js 22 or later within the range in `package.json`. Run `npm run typecheck`, `npm run build` and `npm start` to verify the production app. The frontend and `POST /api/evaluate` run in the same HTTP service. On Railway, use `npm run build` and `npm start`, and optionally set `/api/health` as the health-check path. The app uses the platform port without a database or runtime GIS credentials.

With the server running, `npm run test:scenarios` checks the geometry and zoning regressions. Pass a deployment URL after `--` to run the same checks against that deployment.

Run `npx playwright install chromium` once, then `npm run test:studio` against the running app to check Studio interactions at 1440 × 900. Set `STUDIO_TEST_URL` for a different local URL or `STUDIO_TEST_CHANNEL=chrome` to use installed Chrome.

Run `npm run data:refresh -- --neighborhood` to refresh the display-only BMA neighborhood asset. The evaluation API uses the separately stored site evidence extract.

[HANDOFF.md](HANDOFF.md) contains the paste-ready brief, official source links, rule scope and open survey items.
