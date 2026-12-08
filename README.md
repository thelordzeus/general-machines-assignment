# Bangkok Envelope · Soi 62

A Next.js zoning and massing study for The Excel Ladprao–Sutthisan, deed 3128 in Yo.7-10. The site can be edited in plan or inspected in 3D. Both residential options are evaluated by the server against the same scenario.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. Select **Draw plot** to start a new outline or **Edit plot** to move corners on the map. In **3D view**, drag or focus the canvas and use the arrow keys to orbit. The **Design inputs** panel changes the residential use, height, footprint scale and frontage. The viewer shows fitting concepts and explains when the modeled inputs give no result.

## Build and host

Use Node.js 22 or later within the range in `package.json`. Run `npm run typecheck`, `npm run build` and `npm start` to verify the production app. The frontend and `POST /api/evaluate` run in the same HTTP service. On Railway, use `npm run build` and `npm start`, and optionally set `/api/health` as the health-check path. The app uses the platform port without a database or runtime GIS credentials.

With the server running, `npm run test:scenarios` checks the geometry and zoning regressions. Pass a deployment URL after `--` to run the same checks against that deployment.

[HANDOFF.md](HANDOFF.md) contains the paste-ready brief, official source links, rule scope and open survey items.
