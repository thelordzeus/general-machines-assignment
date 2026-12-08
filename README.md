# Bangkok Envelope · Soi 62

A Next.js zoning and massing study for The Excel Ladprao–Sutthisan, deed 3128 in Yo.7-10. The site can be edited in plan or inspected in 3D. Both residential options are evaluated by the server against the same scenario.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. Select **Edit plot** to move a corner or **3D view** to orbit the envelope and surroundings. The **Design inputs** panel changes the residential use, height, footprint scale and frontage. The two concept cards show the resulting checks.

## Build and host

Use Node.js 22 or later within the range in `package.json`. Run `npm run typecheck`, `npm run build` and `npm start` to verify the production app. The frontend and `POST /api/evaluate` run in the same HTTP service. On Railway, use `npm run build` and `npm start`, and optionally set `/api/health` as the health-check path. The app uses the platform port without a database or runtime GIS credentials.

[HANDOFF.md](HANDOFF.md) contains the paste-ready brief, official source links, rule scope and open survey items.
