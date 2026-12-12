import { expect, test } from '@playwright/test';

test.use({
  baseURL: process.env.STUDIO_TEST_URL ?? 'http://127.0.0.1:3000',
  channel: process.env.STUDIO_TEST_CHANNEL,
  viewport: { width: 1440, height: 900 },
});

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

const evaluateRoute = '**/api/evaluate';
const isEvaluation = (response) => new URL(response.url()).pathname === '/api/evaluate';
const zoneBadge = (page) => page.locator('.project-tags .pill');
const resetInputs = (page) => page.getByRole('button', { name: 'Reset all design inputs' });

test('usage groups page views and clicks, and opting out silences a browser', async ({ page, context }) => {
  test.skip(process.env.STUDIO_USAGE_TEST !== '1', 'Start the app with SOI62_USAGE_LOGGING=on and set STUDIO_USAGE_TEST=1.');
  const recorded = [];
  await page.route('**/api/usage', async (route) => {
    recorded.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  await page.reload();

  await expect.poll(() => recorded.map(({ action }) => action)).toEqual(['page-view']);
  const visit = recorded[0];
  expect(visit.visitorId).toMatch(/^[0-9a-f-]{36}$/);
  expect(visit.sessionId).toMatch(/^[0-9a-f-]{36}$/);

  await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
  await expect.poll(() => recorded.at(-1)).toEqual({ ...visit, action: 'edit-plot' });
  await page.reload();
  await expect.poll(() => recorded).toHaveLength(3);
  expect(recorded[2]).toEqual(visit);

  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('soi62.usage'));
    session.lastActivity = Date.now() - 31 * 60 * 1000;
    localStorage.setItem('soi62.usage', JSON.stringify(session));
  });
  await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
  await expect.poll(() => recorded).toHaveLength(4);
  expect(recorded[3].visitorId).toBe(visit.visitorId);
  expect(recorded[3].sessionId).not.toBe(visit.sessionId);
  expect(recorded[3].action).toBe('edit-plot');

  const malformed = await context.request.post('/api/usage', { data: { action: 'unknown' } });
  expect(malformed.status()).toBe(422);
  const storageBeforeOptOut = await page.evaluate(() => localStorage.getItem('soi62.usage'));
  await page.goto('/analytics/opt-out');
  await expect(page.getByText('Usage analytics are off for this browser.', { exact: true })).toBeVisible();
  const cookies = await context.cookies();
  expect(cookies.some(({ name, value }) => name === 'soi62_usage_opt_out' && value === '1')).toBe(true);

  await page.getByRole('link', { name: 'Return to Soi 62', exact: true }).click();
  await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Draw plot', exact: true })).toBeVisible();
  expect(recorded).toHaveLength(4);
  expect(await page.evaluate(() => localStorage.getItem('soi62.usage'))).toBe(storageBeforeOptOut);
  const ignored = await context.request.post('/api/usage', { data: { action: 'unknown' } });
  expect(ignored.status()).toBe(204);
});

test('the allowance banner is gone while the filed apartment still shows permit checks', async ({ page }) => {
  const banner = page.getByRole('heading', { name: 'Full regulatory allowance unresolved', exact: true });
  const roof = page.locator('.rule-lead');
  const floor = page.getByRole('spinbutton', { name: 'Floor-to-floor' });
  const reviews = page.locator('[data-concept="courtyard"] .check-item.review');
  const egress = reviews.filter({ hasText: 'Fire escape and discharge' });
  await expect(banner).toHaveCount(0);
  await expect(egress).toHaveCount(0);

  await page.getByRole('link', { name: 'Inputs', exact: true }).click();
  await page.getByLabel('Storeys', { exact: true }).selectOption('4');
  for (const [floorHeight, roofHeight] of [['3.7', '14.8'], ['3.75', '15']]) {
    await floor.fill(floorHeight);
    await expect(roof).toContainText(`${roofHeight} m roof`);
  }

  const evaluated = page.waitForResponse(isEvaluation);
  await floor.fill('3.8');
  const result = await (await evaluated).json();
  expect(result.profileFloorArea).toBe(1_000);
  expect(result.concepts[0].allowance.floorArea).toBeLessThanOrEqual(1_000);
  await expect(roof).toContainText('15.2 m roof');
  await expect(banner).toHaveCount(0);

  await page.getByRole('link', { name: 'Concepts', exact: true }).click();
  const allowanceReview = reviews.filter({ hasText: 'Full regulatory allowance' });
  await expect(allowanceReview).toContainText('filed two-block condo could proceed with up to 10,000 m² per block');
  await expect(allowanceReview.getByRole('link', { name: '2018 BMA planning letter for deed 3128', exact: true }))
    .toHaveAttribute('href', '/sources/onep-8980-planning.pdf');
  const permitReview = reviews.filter({ hasText: 'Special building review' });
  await expect(permitReview).toBeVisible();
  await expect(permitReview).toContainText('more than 15 m from road level to the highest point');
  await expect(permitReview).toContainText('requires calculations');
  await expect(permitReview.getByRole('link', { name: 'Bangkok ordinance §5(7), road datum and highest point', exact: true }))
    .toHaveAttribute('href', '/sources/bangkok-building-ordinance-2001.pdf#page=1');
  await expect(permitReview.getByRole('link', { name: 'Bangkok ordinance §5(107)(c), special-building classification', exact: true }))
    .toHaveAttribute('href', '/sources/bangkok-building-ordinance-2001.pdf#page=6');
  await expect(permitReview.getByRole('link', { name: 'Bangkok ordinance §7, permit calculations', exact: true }))
    .toHaveAttribute('href', '/sources/bangkok-building-ordinance-2001.pdf#page=7');
  await expect(egress).toBeVisible();
  await expect(egress.getByRole('link', { name: 'Ministerial Regulation 55 §27' }))
    .toHaveAttribute('href', /1792382006_7336\.pdf#page=6$/);
});

test('valid numeric typing applies live while invalid drafts retain the applied value', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/evaluate') requests.push(request.postDataJSON());
  });

  const roof = page.locator('.rule-lead');
  const heights = page.locator('.concept-card:not([data-concept="taller-condo"]) .concept-metrics div')
    .filter({ hasText: 'Modeled roof deck' }).locator('dd');
  const floor = page.getByRole('spinbutton', { name: 'Floor-to-floor' });
  const road = page.getByRole('spinbutton', { name: 'Road width' });
  const frontSetback = page.locator('.setback-summary div').filter({ hasText: 'Front setback' }).locator('strong');
  await page.getByRole('link', { name: 'Inputs', exact: true }).click();
  await page.getByLabel('Storeys', { exact: true }).selectOption('4');
  await expect(roof).toContainText(/4 storeys.*14\.4 m roof/);
  await expect(heights).toHaveText(['14.4 m', '14.4 m']);

  await floor.fill('4.0');
  await expect(roof).toContainText('16 m roof');
  await expect(heights).toHaveText(['16 m', '16 m']);
  await expect(floor).toBeFocused();
  expect(requests.map(({ floorHeight }) => floorHeight)).toEqual([3.6, 4]);
  await floor.press('Tab');

  await expect(frontSetback).toHaveText('3 m');
  await road.fill('8');
  expect(requests.map(({ roadWidth }) => roadWidth)).toEqual([6, 6]);
  await expect(frontSetback).toHaveText('2 m');
  await expect(road).toBeFocused();
  expect(requests.map(({ roadWidth }) => roadWidth)).toEqual([6, 6, 8]);
  await road.press('Enter');
  await expect(page.getByText('Scenario width · 8.00 m', { exact: true })).toBeVisible();
  await expect(page.locator('.site-metrics').getByText('8.00 m', { exact: true })).toBeVisible();

  await road.fill('1');
  await road.press('Enter');
  await expect(road).toHaveAttribute('aria-invalid', 'true');
  await expect(road).toHaveAccessibleDescription(/Still using 8 m/);
  await road.press('Escape');
  await expect(road).toHaveValue('8');
  await expect(frontSetback).toHaveText('2 m');

  await floor.fill('3.8');
  await resetInputs(page).click();
  await expect(floor).toHaveValue('3.6');
  await expect(road).toHaveValue('6');
  await expect(roof).toContainText(/3 storeys.*10\.8 m roof/);
  await expect(heights).toHaveText(['10.8 m', '10.8 m']);
});

test('invalid closed plots and blocked requests explain why no results are available', async ({ page }) => {
  const viewer = page.locator('.viewer-status-copy');
  const envelope = page.locator('#envelope');
  const concepts = page.locator('#concepts');
  const problemSurfaces = [viewer, envelope, concepts];
  await page.getByRole('button', { name: 'Edit plot' }).click();
  await expect(page.getByRole('button', { name: 'Plot corner 2' })).toBeVisible();

  const rejectOutline = page.waitForResponse((response) => isEvaluation(response) && response.status() === 422);
  await page.mouse.move(712.003, 305.122);
  await page.mouse.down();
  await page.mouse.move(306.972, 305.122, { steps: 12 });
  await page.mouse.up();
  const rejected = await rejectOutline;
  const [first, second] = rejected.request().postDataJSON().parcel;
  expect(Math.hypot(first[0] - second[0], first[1] - second[1])).toBeLessThan(0.2);
  expect((await rejected.json()).error).toContain('distinct corners');
  for (const surface of problemSurfaces) {
    await expect.soft(surface).toContainText('Outline needs attention');
    await expect.soft(surface).toContainText('Draw a plot with distinct corners');
  }
  await expect(page.locator('.setback-outline')).toHaveCount(0);
  await expect(page.locator('.concept-card')).toHaveCount(0);

  await resetInputs(page).click();
  await expect(viewer).toContainText(/3 fitting concepts|Site review required/);
  await expect(page.locator('.setback-outline')).toHaveCount(1);
  await page.route(evaluateRoute, (route) => route.abort('blockedbyclient'), { times: 1 });
  const blocked = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/api/evaluate'));
  const road = page.getByRole('spinbutton', { name: 'Road width' });
  await road.fill('7');
  await road.press('Enter');
  expect((await blocked).failure()?.errorText).toContain('ERR_BLOCKED_BY_CLIENT');
  for (const surface of problemSurfaces) {
    await expect.soft(surface).toContainText('Evaluation unavailable');
    await expect.soft(surface).toContainText('The rule server could not be reached');
  }
  await expect(page.locator('.concept-card')).toHaveCount(0);
  await road.fill('8');
  await road.press('Enter');
  await expect(viewer).toContainText(/3 fitting concepts|Site review required/);
  await expect(page.locator('.concept-card')).toHaveCount(3);

  await page.getByRole('button', { name: 'Draw plot' }).click();
  await expect(envelope).toContainText('Finish the plot outline');
  await expect(concepts).toContainText('Finish the outline to evaluate concepts');
  for (const [x, y] of [[491, 310], [518, 310], [518, 337], [491, 337]]) await page.mouse.click(x, y);
  const noFit = page.waitForResponse(isEvaluation);
  await page.getByRole('button', { name: 'Finish outline' }).click();
  const noFitResponse = await noFit;
  expect(noFitResponse.status()).toBe(200);
  expect((await noFitResponse.json()).status).toBe('no-fit');
  await expect(viewer).toContainText('No fitting model');
  await expect(envelope).toContainText('Setback and height outline');
  await expect(concepts).toContainText('No fitting concepts to show.');
  const unavailableCondo = concepts.locator('[data-concept="taller-condo"]');
  await expect(unavailableCondo).toContainText('No study fit from 5 to 8 storeys');
  await unavailableCondo.getByRole('button', { name: 'View limits' }).click();
  await expect(envelope).toContainText('22.95 m roof height');
  await expect(page.locator('.scene-label')).toHaveText('Taller Condo');
});

test('an outside-zone plot keeps a truthful badge during overlapping evaluations', async ({ page }) => {
  await page.getByRole('button', { name: 'Draw plot' }).click();
  const plan = page.getByRole('group', { name: 'Draw a plot on the map' });
  for (let zoom = 0; zoom < 5; zoom++) await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.mouse.move(300, 415);
  await page.mouse.down();
  await page.mouse.move(860, 415, { steps: 12 });
  await page.mouse.up();

  const localRing = [[-342, -5], [-307, -5], [-307, -45], [-342, -45]];
  const screenRing = await plan.evaluate((svg, ring) => ring.map(([x, y]) => {
    const point = new DOMPoint(x, -y).matrixTransform(svg.getScreenCTM());
    return [point.x, point.y];
  }), localRing);
  for (const [x, y] of screenRing) await page.mouse.click(x, y);
  const plotted = page.waitForResponse(isEvaluation);
  await page.getByRole('button', { name: 'Finish outline' }).click();
  const plottedResponse = await plotted;
  const parcel = plottedResponse.request().postDataJSON().parcel;
  expect(parcel).toHaveLength(4);
  for (const [i, [x, y]] of parcel.entries()) {
    expect(x).toBeCloseTo(localRing[i][0], 0);
    expect(y).toBeCloseTo(localRing[i][1], 0);
  }
  expect((await plottedResponse.json()).status).toBe('outside-zone');
  const zone = zoneBadge(page);
  await expect(zone).toHaveText('Outside Yo.7-10');

  const earlierReady = Promise.withResolvers();
  const releaseEarlier = Promise.withResolvers();
  const earlierFinished = Promise.withResolvers();
  await page.route(evaluateRoute, async (route) => {
    const input = route.request().postDataJSON();
    if (input.roadWidth !== 9) return route.continue();
    const response = await route.fetch();
    earlierReady.resolve(input);
    await releaseEarlier.promise;
    try {
      await route.fulfill({ response });
    } finally {
      earlierFinished.resolve();
    }
  });

  const viewer = page.locator('.viewer-status-copy');
  const road = page.getByRole('spinbutton', { name: 'Road width' });
  try {
    await page.getByRole('link', { name: 'Inputs', exact: true }).click();
    await road.fill('9');
    await road.press('Enter');
    expect((await earlierReady.promise).parcel).toEqual(parcel);
    await expect(viewer).toContainText('Updating the model…');
    expect.soft(await zone.textContent()).toMatch(/^(Checking zone…|Outside Yo\.7-10)$/);
    await expect(page.locator('#envelope')).toContainText('Updating rules…');
    await expect(page.locator('#concepts')).toContainText('Updating concepts…');

    const later = page.waitForResponse((response) => isEvaluation(response) && response.request().postDataJSON().roadWidth === 10);
    await road.fill('10');
    await road.press('Enter');
    const laterResponse = await later;
    expect(laterResponse.request().postDataJSON().parcel).toEqual(parcel);
    expect((await laterResponse.json()).status).toBe('outside-zone');
    await expect(viewer).toContainText('Outside the supported zone');
    await expect(zone).toHaveText('Outside Yo.7-10');
  } finally {
    releaseEarlier.resolve();
  }
  await earlierFinished.promise;
  await expect(viewer).toContainText('Outside the supported zone');
  await expect(zone).toHaveText('Outside Yo.7-10');
  await expect(road).toHaveValue('10');
  await expect(page.locator('.concept-metrics, .allowance-summary, .setback-outline')).toHaveCount(0);
  await expect(page.locator('[data-concept="taller-condo"]')).toContainText('outside mapped Yo.7-10');
});

test('restoring the filed corners restores the confirmed road width', async ({ page }) => {
  const width = page.locator('.site-metrics > div').filter({ hasText: /road width|public ROW/i });
  await expect(width.locator('dt')).toHaveText('Confirmed public ROW');
  await page.getByRole('button', { name: 'Edit plot' }).click();
  await page.getByLabel('Corner', { exact: true }).selectOption({ label: '1' });

  const inserted = page.waitForResponse(isEvaluation);
  await page.getByRole('button', { name: 'Insert a plot corner' }).click();
  const insertedResponse = await inserted;
  expect((await insertedResponse.json()).mode).toBe('scenario');
  await expect(width.locator('dt')).toHaveText('Assumed road width');

  const restored = page.waitForResponse(isEvaluation);
  await page.getByRole('button', { name: 'Remove selected plot corner' }).click();
  const restoredResponse = await restored;
  expect(restoredResponse.request().postDataJSON()).toMatchObject({ frontage: 0, roadWidth: 6 });
  expect((await restoredResponse.json()).mode).toBe('filed');
  await expect(width.locator('dt')).toHaveText('Confirmed public ROW');
  await expect(width.locator('dd')).toHaveText('6.00 m');
  await expect(page.getByText('Deed 3128', { exact: true })).toBeVisible();
  await expect(page.getByText('Confirmed frontage', { exact: true })).toBeVisible();
});

test('the road metric uses assumptions for a changed frontage and a new pond plot', async ({ page }) => {
  const width = page.locator('.site-metrics > div').filter({ hasText: /road width|public ROW/i });
  await expect(width.locator('dt')).toHaveText('Confirmed public ROW');
  await expect(width.locator('dd')).toHaveText('6.00 m');

  await page.getByRole('link', { name: 'Inputs', exact: true }).click();
  const changed = page.waitForResponse(isEvaluation);
  await page.getByLabel('Frontage edge').selectOption('1');
  const changedResponse = await changed;
  expect(changedResponse.request().postDataJSON().frontage).toBe(1);
  expect((await changedResponse.json()).mode).toBe('scenario');
  await expect.soft(width.locator('dt')).toHaveText('Assumed road width');
  await expect(width.locator('dd')).toHaveText('6.00 m');

  await resetInputs(page).click();
  await expect(width.locator('dt')).toHaveText('Confirmed public ROW');
  await page.getByRole('button', { name: 'Draw plot' }).click();
  await expect(page.getByRole('group', { name: 'Draw a plot on the map' })).toBeVisible();
  for (const [x, y] of [[326, 682], [452, 682], [452, 803], [326, 803]]) await page.mouse.click(x, y);
  const pond = page.waitForResponse(isEvaluation);
  await page.getByRole('button', { name: 'Finish outline' }).click();
  const response = await pond;
  expect(response.request().postDataJSON().parcel).toEqual([[-37.99, -78.04], [-11.9, -78.04], [-11.9, -103.1], [-37.99, -103.1]]);
  expect((await response.json()).mode).toBe('scenario');
  await expect(page.locator('.viewer-status-copy')).toContainText('BMA water covers 653.8 m² of this plot');
  await expect(page.locator('.viewer-status')).toHaveClass(/viewer-warning/);
  await expect(page.getByText('Reference deed 3128', { exact: true })).toBeVisible();
  await expect.soft(width.locator('dt')).toHaveText('Assumed road width');
  await expect(width.locator('dd')).toHaveText('6.00 m');
  await expect(page.locator('.source-note')).toContainText('The district confirms 6.00 m at the filed north frontage of deed 3128.');
  await resetInputs(page).click();
  await expect(width.locator('dt')).toHaveText('Confirmed public ROW');
  await expect(page.locator('.viewer-status-copy')).toContainText(/3 fitting concepts|Site review required/);
});

test.describe('expanded portrait plan gestures', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  const pending = (page) => page.locator('.viewer-status-copy').getByText('Updating the model…', { exact: true });
  const warning = (page) => page.locator('.viewer-status-copy').getByText('This height or storey count is outside the supported residential profile.');

  test.beforeEach(async ({ page }) => {
    await page.getByRole('button', { name: 'Edit plot' }).tap();
    await page.getByRole('link', { name: 'Inputs', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Collapse project details' })).toBeVisible();
  });

  async function setHouseHeight(page, storeys) {
    await page.getByLabel('Residential use').selectOption('house');
    await page.getByLabel('Storeys').selectOption(String(storeys));
    const updated = page.waitForResponse((response) => {
      if (!isEvaluation(response)) return false;
      const input = response.request().postDataJSON();
      return input.use === 'house' && input.storeys === storeys && input.floorHeight === 4.5;
    });
    await page.getByLabel('Floor-to-floor').fill('4.5');
    const { status } = await (await updated).json();
    await expect(pending(page)).toBeHidden();
    return status;
  }

  async function holdEvaluation(page, options) {
    const evaluation = Promise.withResolvers();
    await page.route(evaluateRoute, async (route) => {
      await evaluation.promise;
      await route.continue();
    }, options);
    return evaluation.resolve;
  }

  function readPlan(plan) {
    return plan.evaluate(async (node) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { x, y, width, height } = node.getBoundingClientRect();
      const view = node.viewBox.baseVal;
      return { bounds: { x, y, width, height }, centerX: view.x + view.width / 2 };
    });
  }

  test('a horizontal corner drag keeps its northing while the warning changes', async ({ page, context }) => {
    expect(await setHouseHeight(page, 2)).toBe('outside-profile');
    await expect(warning(page)).toBeVisible();
    const plan = page.getByRole('group', { name: 'Editable site plan in metres' });
    await readPlan(plan);
    const corner = page.getByRole('button', { name: 'Plot corner 1', exact: true });
    const { x, y } = await corner.evaluate((node) => {
      const center = new DOMPoint(node.cx.baseVal.value, node.cy.baseVal.value).matrixTransform(node.getScreenCTM());
      return { x: center.x, y: center.y };
    });
    const initialY = await corner.getAttribute('cy');
    const releaseEvaluation = await holdEvaluation(page);
    try {
      const touch = await context.newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      const { bounds: lockedBounds } = await readPlan(plan);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 5, y }] });
      await expect(pending(page)).toBeVisible();
      await readPlan(plan);
      const firstX = await corner.getAttribute('cx');
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 10, y }] });
      const moved = await readPlan(plan);
      expect(await corner.getAttribute('cx')).not.toBe(firstX);
      expect(await corner.getAttribute('cy')).toBe(initialY);
      expect(moved.bounds).toEqual(lockedBounds);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(async () => (await readPlan(plan)).bounds.height).toBeGreaterThan(lockedBounds.height);
    } finally {
      releaseEvaluation();
      await page.unrouteAll({ behavior: 'wait' });
    }
  });

  for (const { width, height, x, y } of [
    { width: 360, height: 640, x: 48, y: 147 },
    { width: 390, height: 844, x: 53, y: 196 },
  ]) {
    test(`resizing the ${width} × ${height} viewport releases a held corner without moving it north or south`, async ({ page, context }) => {
      await page.setViewportSize({ width, height });
      const plan = page.getByRole('group', { name: 'Editable site plan in metres' });
      const corner = page.getByRole('button', { name: 'Plot corner 1', exact: true });
      await readPlan(plan);
      await plan.evaluate((node) => node.addEventListener('gotpointercapture', (event) => {
        node.dataset.resizePointerId = String(event.pointerId);
      }, { once: true }));
      const touch = await context.newCDPSession(page);
      const firstResponse = page.waitForResponse(isEvaluation);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 6, y }] });
      const { bounds: held } = await readPlan(plan);
      const firstX = await corner.getAttribute('cx');
      expect(Number(firstX)).toBeGreaterThan(-41.935);
      await expect(corner).toHaveAttribute('cy', '0');
      const pointer = Number(await plan.getAttribute('data-resize-pointer-id'));
      const hasCapture = () => plan.evaluate((node, id) => node.hasPointerCapture(id), pointer);
      expect(await hasCapture()).toBe(true);

      await page.setViewportSize({ width, height: height - 50 });
      await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height - 50);
      await readPlan(plan);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 12, y }] });
      const resized = await readPlan(plan);
      await expect(corner).toHaveAttribute('cy', '0');
      await expect(corner).toHaveAttribute('cx', firstX);
      expect(resized.bounds.height).toBeLessThan(held.height);
      expect(await hasCapture()).toBe(false);
      expect(await plan.evaluate((node) => node.parentElement.style.inset)).toBe('');
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const response = await firstResponse;
      expect(response.status()).toBe(200);
      expect(response.request().postDataJSON().parcel[0]).toEqual([Number(firstX), 0]);

      const next = await corner.evaluate((node) => {
        const point = new DOMPoint(node.cx.baseVal.value, node.cy.baseVal.value).matrixTransform(node.getScreenCTM());
        return { x: point.x, y: point.y };
      });
      const nextResponse = page.waitForResponse(isEvaluation);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [next] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: next.x + 6, y: next.y }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const recovered = await nextResponse;
      expect(recovered.status()).toBe(200);
      const [easting, northing] = recovered.request().postDataJSON().parcel[0];
      expect(easting).toBeGreaterThan(Number(firstX));
      expect(northing).toBe(0);
    });
  }

  for (const end of ['touchEnd', 'touchCancel', 'lostpointercapture']) {
    test(`a pan keeps its scale as a warning arrives and releases the layout on ${end}`, async ({ page, context }) => {
      expect(await setHouseHeight(page, 1)).not.toBe('outside-profile');
      const releaseEvaluation = await holdEvaluation(page, { times: 1 });
      try {
        await page.getByLabel('Storeys').selectOption('2');
        await expect(pending(page)).toBeVisible();
        const plan = page.getByRole('group', { name: 'Editable site plan in metres' });
        const before = await readPlan(plan);
        const x = before.bounds.x + 24;
        const y = before.bounds.y + before.bounds.height / 2;
        if (end === 'lostpointercapture') {
          await plan.evaluate((node) => {
            node.addEventListener('gotpointercapture', (event) => {
              node.dataset.panPointerId = String(event.pointerId);
            }, { once: true });
          });
        }
        const touch = await context.newCDPSession(page);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 12, y }] });
        const first = await readPlan(plan);
        const firstStep = before.centerX - first.centerX;
        expect(firstStep).toBeGreaterThan(0);

        releaseEvaluation();
        await expect(warning(page)).toBeVisible();
        await readPlan(plan);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 24, y }] });
        const second = await readPlan(plan);
        expect(first.centerX - second.centerX).toBeCloseTo(firstStep, 2);
        expect(second.bounds).toEqual(first.bounds);

        if (end === 'lostpointercapture') {
          await plan.evaluate((node) => {
            const id = Number(node.dataset.panPointerId);
            if (!node.hasPointerCapture(id)) throw new Error('The pan did not capture the pointer');
            node.releasePointerCapture(id);
          });
          await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 30, y }] });
          expect((await readPlan(plan)).centerX).toBeCloseTo(second.centerX, 2);
        } else {
          await touch.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] });
        }
        await expect.poll(async () => (await readPlan(plan)).bounds.height).toBeLessThan(first.bounds.height);
        if (end === 'lostpointercapture') await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally {
        releaseEvaluation();
        await page.unrouteAll({ behavior: 'wait' });
      }
    });
  }
});

test.describe('portrait draft taps', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  test('a crosshair tap uses the held plan when neighborhood loading fails', async ({ page, context }) => {
    await page.goto('about:blank');
    const neighborhood = Promise.withResolvers();
    await page.route('**/maps/soi-62-neighborhood.json', async (route) => {
      await neighborhood.promise;
      await route.abort('failed');
    }, { times: 1 });
    try {
      await page.goto('/');
      await page.getByRole('button', { name: 'Draw plot' }).tap();
      const plan = page.getByRole('group', { name: 'Draw a plot on the map' });
      const tap = await plan.evaluate(async (node) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const { x, y, width, height } = node.viewBox.baseVal;
        const matrix = node.getScreenCTM();
        const center = new DOMPoint(x + width / 2, y + height / 2).matrixTransform(matrix);
        const screen = { x: Math.round(center.x), y: Math.round(center.y) };
        const expected = new DOMPoint(screen.x, screen.y).matrixTransform(matrix.inverse());
        return { screen, expected: [expected.x, expected.y], top: node.getBoundingClientRect().top };
      });
      const touch = await context.newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tap.screen] });
      neighborhood.resolve();
      await expect(page.getByText('Wider neighborhood unavailable. Plan and 3D show the smaller site extract.')).toBeVisible();
      await expect.poll(() => plan.evaluate((node) => Number.parseFloat(getComputedStyle(node).getPropertyValue('--plan-top')))).toBeGreaterThan(tap.top);
      expect(await plan.evaluate((node) => node.getBoundingClientRect().top)).toBe(tap.top);

      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(page.getByText('Drawing · 1 corners', { exact: true })).toBeVisible();
      const [x, y] = (await plan.locator(':scope > g:last-of-type > polyline').getAttribute('points')).split(',').map(Number);
      expect(x).toBeCloseTo(tap.expected[0], 1);
      expect(y).toBeCloseTo(tap.expected[1], 1);
      await expect.poll(() => plan.evaluate((node) => node.getBoundingClientRect().top)).toBeGreaterThan(tap.top);
    } finally {
      neighborhood.resolve();
      await page.unrouteAll({ behavior: 'wait' });
    }
  });
});

test('the narrow-road setback explains the national tier and the local residential exception', async ({ page }) => {
  const reading = page.locator('#rule-reading');
  await page.getByRole('link', { name: 'Inputs', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Floor-to-floor' }).fill('2.60');
  await page.getByRole('slider', { name: 'Footprint scale' }).press('Home');
  await expect(page.locator('.current-concept .concept-metrics')).toContainText('720.1');
  await expect(page.locator('.rule-lead')).toContainText('7.8 m roof');
  await page.getByRole('link', { name: 'Envelope', exact: true }).click();
  await page.getByRole('button', { name: 'Selected concept', exact: true }).click();
  await page.getByRole('button', { name: /^Street setback / }).click();

  await expect(reading.locator('dl > div').filter({ hasText: 'Minimum setback' }).locator('dd')).toHaveText('3 m');
  await expect(reading).toContainText('Ministerial Regulation 55 §41 applies to buildings over two storeys or over 8 m.');
  await expect(reading).toContainText('Roads under 10 m require 6 m from the centreline. This sets the modeled frontage minimum at 3 m.');
  await expect(reading).toContainText(/Bangkok ordinance §50 exempts residential buildings.*1,000 m² GFA.*taller-building tier/);
  await expect(reading).toContainText('The modeled §55 tier uses 1 m of clearance all around');

  await page.getByRole('button', { name: 'Study example', exact: true }).click();
  await expect(reading).not.toContainText('exempts residential buildings');
});

test('the street setback and volume show the precise 15 m clearance transition', async ({ page }) => {
  const reading = page.locator('#rule-reading');
  const minimum = reading.locator('dl > div').filter({ hasText: 'Minimum setback' }).locator('dd');
  const volumeHeight = page.locator('.allowance-heading p');
  const floor = page.getByRole('spinbutton', { name: 'Floor-to-floor' });
  await page.getByRole('link', { name: 'Inputs', exact: true }).click();
  await page.getByLabel('Storeys', { exact: true }).selectOption('4');
  await page.getByRole('spinbutton', { name: 'Road width' }).fill('10');
  await floor.fill('3.75');
  await expect(page.locator('.rule-lead')).toContainText('15 m roof');
  await page.getByRole('link', { name: 'Envelope', exact: true }).click();
  await page.getByRole('button', { name: /^Street setback / }).click();

  await expect(minimum).toHaveText('1 m');
  await expect(volumeHeight).toContainText('15.00 m high');
  await expect(reading).toContainText('The modeled §55 tier uses 1 m of clearance all around at or below 15 m with a 15.00 m roof deck.');
  await expect(reading).toContainText('from road level to the highest point');

  await floor.fill('3.76');
  await expect(minimum).toHaveText('2 m');
  await expect(volumeHeight).toContainText('15.04 m high');
  await expect(reading).toContainText('The modeled §55 tier uses 2 m of clearance all around above 15 m with a 15.04 m roof deck.');
  await expect(reading).toContainText('The street tier gives 1 m inside the modeled frontage.');
});

for (const mobile of [false, true]) {
  test.describe(mobile ? 'Taller Condo on a phone' : 'Taller Condo on a laptop', () => {
    test.use({ reducedMotion: 'reduce', ...(mobile ? {
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    } : {}) });

    test('all three alternatives change the model and the taller option refits after edits', async ({ page }) => {
      const nav = (name) => page.getByRole('link', { name, exact: true }).click();
      const picker = page.getByRole('group', { name: 'Choose a concept', exact: true });
      const selected = page.locator('.scene-label');
      const model = page.locator('canvas[role="img"]');
      const timeOrigin = await page.evaluate(() => performance.timeOrigin);
      const names = ['Courtyard Wing', 'Taller Condo', 'Garden Bar'];
      const options = [
        { id: 'courtyard', name: names[0], height: '10.8 m', storeys: '3', floorArea: '1,860' },
        { id: 'taller-condo', name: names[1], height: '22.95 m', storeys: '8', floorArea: '5,999.76' },
        { id: 'garden', name: names[2], height: '10.8 m', storeys: '3', floorArea: '1,665' },
      ];
      await expect(model).toBeVisible();
      await expect(selected).toHaveText(names[0]);
      await expect(page.getByText('The concepts assume a cleared site.')).toHaveCount(0);
      const mapStatus = page.locator('.viewer-status');
      await expect(mapStatus.getByText('3 fitting concepts', { exact: true })).toBeVisible();
      await expect(mapStatus).not.toHaveClass(/viewer-warning/);
      await expect(mapStatus).not.toContainText('Nearby mapped water');
      await nav('Concepts');
      const waterReview = page.locator('[data-concept="courtyard"] .check-item.review').filter({ hasText: 'Water boundary and setback' });
      await expect(waterReview).toBeVisible();
      await expect(waterReview).toContainText('The condo filing identifies a fishing pond south of the site.');
      await expect(waterReview.getByRole('link', { name: 'ONEP monitoring report, neighboring land uses' }))
        .toHaveAttribute('href', '/sources/onep-46447-chapter-1-pp5-8.pdf');
      await expect(picker.getByRole('button')).toHaveText(names);
      await expect(page.locator('.concept-card h3')).toHaveText(names);
      const view = page.viewportSize();
      const clip = { x: Math.round(view.width * 0.16), y: Math.round(view.height * 0.32),
        width: Math.round(view.width * (mobile ? 0.68 : 0.36)), height: Math.round(view.height * 0.29) };
      const views = [];
      for (const option of options) {
        await picker.getByRole('button', { name: option.name, exact: true }).click();
        await expect(selected).toHaveText(option.name);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        views.push(await page.screenshot({ clip }));
        await nav('Concepts');
        const card = page.locator(`[data-concept="${option.id}"]`);
        await expect(card).toHaveClass(/current-concept/);
        await expect(page.locator('.concept-card .concept-metrics:visible')).toHaveCount(1);
        await expect(card.locator('.concept-metrics')).toBeVisible();
        await expect(card.locator('.concept-metrics > div').filter({ hasText: 'Modeled roof deck' }).locator('dd')).toHaveText(option.height);
        await expect(card.locator('.concept-metrics > div').filter({ hasText: 'Storeys' }).locator('dd')).toHaveText(option.storeys);
        await expect(card.locator('.concept-metrics > div').filter({ hasText: 'Gross floor area' }).locator('dd')).toContainText(option.floorArea);
        await expect(card.locator('.checklist')).toContainText('Floor area ratio');
        await expect(card.locator('.checklist')).toBeVisible();
        const modeledHeight = card.locator('.check-item.pass').filter({ hasText: 'Modeled street height plane' });
        await expect(modeledHeight).toBeVisible();
        if (option.id === 'taller-condo') await expect(modeledHeight).toContainText('0 m modeled margin');
        const siteSurvey = card.locator('.check-item.review').filter({ hasText: 'Survey and road alignment' });
        await expect(siteSurvey).toContainText('actual road level and the highest building points');
      }
      expect(views[0].equals(views[1])).toBe(false);
      expect(views[1].equals(views[2])).toBe(false);
      expect(views[0].equals(views[2])).toBe(false);

      await picker.getByRole('button', { name: 'Taller Condo', exact: true }).click();
      await expect(page.locator('#envelope .rule-lead')).toContainText('Surface parking');
      await expect(page.getByRole('heading', { name: 'Full regulatory allowance unresolved', exact: true })).toHaveCount(0);
      await nav('Inputs');
      await expect(page.locator('.setback-summary')).toContainText('3 m');
      const roadEvaluation = page.waitForResponse((response) => isEvaluation(response) && response.request().postDataJSON().roadWidth === 8);
      await page.getByRole('spinbutton', { name: 'Road width' }).fill('8');
      const widthChange = await (await roadEvaluation).json();
      expect(widthChange.tallerCondo.frontSetback).toBe(2);
      expect(widthChange.tallerCondo.concepts[0].height).toBe(22.95);
      expect(widthChange.tallerCondo.concepts[0].units).toBeNull();
      expect(widthChange.tallerCondo.concepts[0].checks.find((check) => check.id === 'road-continuation').status).toBe('review');
      await expect(page.locator('.setback-summary div').first()).toContainText('2 m');

      await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
      const parcelEvaluation = page.waitForResponse(isEvaluation);
      await page.getByRole('button', { name: 'Plot corner 3', exact: true }).press('ArrowRight');
      const plotChange = await (await parcelEvaluation).json();
      expect(plotChange.tallerCondo.area).not.toBe(widthChange.tallerCondo.area);
      expect(plotChange.tallerCondo.concepts[0].height).toBe(22.95);
      expect(plotChange.concepts.map((concept) => concept.id)).toEqual(['courtyard', 'garden']);
      await page.getByRole('button', { name: '3D view', exact: true }).click();
      await expect(selected).toHaveText('Taller Condo');
      await nav('Concepts');
      const tallerCard = page.locator('[data-concept="taller-condo"]');
      await expect(tallerCard.locator('.check-item.review').filter({ hasText: 'Fire escape and discharge' })).toHaveCount(1);
      await expect(tallerCard.locator('.check-item.review').filter({ hasText: 'Fire alarms on every floor' })).toHaveCount(1);
      await nav('Sources');
      const excerpt = page.getByRole('link', { name: 'Filed condo · Buildings A and B', exact: true });
      await expect(excerpt).toHaveAttribute('href', '/sources/onep-46447-chapter-1-pp5-8.pdf');
      const pdf = await page.request.get(await excerpt.getAttribute('href'));
      expect(pdf.status()).toBe(200);
      expect(pdf.headers()['content-type']).toContain('application/pdf');
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    });
  });
}

test('BMA source links open hosted extracts without the BMA server', async ({ page, context }) => {
  await context.route('https://cpudgiapp.bangkok.go.th/**', (route) => route.abort());
  await page.getByRole('link', { name: 'Sources', exact: true }).click();

  const [mapSource] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'Bangkok map layers', exact: true }).click(),
  ]);
  await expect(mapSource).toHaveURL(new URL('/sources/bma-map', page.url()).href);
  await expect(mapSource.getByRole('heading', { name: 'Bangkok map layers', exact: true })).toBeVisible();
  const neighborhoodLink = mapSource.getByRole('link', { name: 'Download neighborhood map data (JSON)' });
  await expect(neighborhoodLink).toBeVisible();
  const neighborhood = await mapSource.request.get(new URL(await neighborhoodLink.getAttribute('href'), mapSource.url()).href);
  expect(neighborhood.ok()).toBe(true);
  const { buildings, roadLines, water } = await neighborhood.json();
  expect(buildings.length).toBeGreaterThan(0);
  expect(roadLines.length).toBeGreaterThan(0);
  expect(water.length).toBeGreaterThan(0);

  const [zoneSource] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'Yo.7-10 polygon', exact: true }).click(),
  ]);
  await expect(zoneSource).toHaveURL(new URL('/sources/bma-map#zoning', page.url()).href);
  const zoneLink = zoneSource.getByRole('link', { name: 'Download site data and zoning polygon (JSON)' });
  await expect(zoneLink).toBeVisible();
  const site = await zoneSource.request.get(new URL(await zoneLink.getAttribute('href'), zoneSource.url()).href);
  expect(site.ok()).toBe(true);
  expect((await site.json()).zone.length).toBeGreaterThan(0);
});

async function drawReviewPlot(page, parcel, zoomOut = 0) {
  await page.getByRole('button', { name: 'Draw plot', exact: true }).click();
  for (let step = 0; step < zoomOut; step++) {
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  }
  const screenRing = await page.locator('.plan-svg').evaluate((map, outline) => outline.map(([x, y]) => {
    const point = new DOMPoint(x, -y).matrixTransform(map.getScreenCTM());
    return [point.x, point.y];
  }), parcel);
  for (const [x, y] of screenRing) {
    expect(await page.evaluate(([px, py]) => Boolean(document.elementFromPoint(px, py)?.closest('.plan-svg')), [x, y])).toBe(true);
    await page.mouse.click(x, y);
  }
  const [response] = await Promise.all([
    page.waitForResponse(isEvaluation),
    page.getByRole('button', { name: 'Finish outline', exact: true }).click(),
  ]);
  expect(response.status()).toBe(200);
  return response.json();
}

test('partial map coverage still shows its own banner', async ({ page }) => {
  const parcel = [[110, -20], [180, -20], [180, -55], [110, -55]];
  const result = await drawReviewPlot(page, parcel, 5);
  expect(result.siteReview.mapCoverage).toBe('partial');
  expect(result.status).toBe('ready');
  const mapStatus = page.locator('.viewer-status');
  await expect(mapStatus.getByText('Site review required', { exact: true })).toBeVisible();
  await expect(mapStatus).toContainText('Partial BMA map coverage');
  await expect(mapStatus).toHaveClass(/viewer-warning/);
});

const noFitWarningParcel = [[-7, 20], [7, 20], [7, 18], [5, 18], [5, -40], [-7, -40]];

test('the no-fit warning passes the reported corner drag through to Plan', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const parcel = noFitWarningParcel;
  const drawn = page.waitForRequest((request) => request.url().endsWith('/api/evaluate'));
  const result = await drawReviewPlot(page, parcel);
  expect((await drawn).postDataJSON()).toEqual({ parcel, frontage: 0, roadWidth: 6, use: 'apartments', storeys: 3, floorHeight: 3.6, scale: 1 });
  expect(result.tallerCondo.status).toBe('no-fit');
  expect(result.tallerCondo.siteReview.waterNearby).toBe(false);
  await page.getByRole('link', { name: 'Concepts', exact: true }).click();
  const condo = page.locator('[data-concept="taller-condo"]');
  await condo.getByRole('button', { name: 'View limits' }).click();
  const warning = page.locator('.viewer-status-copy');
  await expect(warning).toContainText('No fitting model');
  await expect(warning).toContainText(result.tallerCondo.message);

  const corner = page.getByRole('button', { name: 'Plot corner 1', exact: true });
  const location = await corner.evaluate((node) => {
    const { x, y } = new DOMPoint(node.cx.baseVal.value, node.cy.baseVal.value).matrixTransform(node.getScreenCTM());
    return { x, y, hitsPlan: !!document.elementFromPoint(x, y)?.closest('.plan-svg') };
  });
  expect(location.x).toBeCloseTo(397.12, 1);
  expect(location.y).toBeCloseTo(184.8, 1);
  const warningBounds = await page.locator('.viewer-status.viewer-warning').boundingBox();
  expect(warningBounds).not.toBeNull();
  expect(location.x).toBeGreaterThan(warningBounds.x);
  expect(location.x).toBeLessThan(warningBounds.x + warningBounds.width);
  expect(location.y).toBeGreaterThan(warningBounds.y);
  expect(location.y).toBeLessThan(warningBounds.y + warningBounds.height);
  expect(location.hitsPlan).toBe(true);

  const edited = page.waitForResponse(isEvaluation);
  await page.mouse.move(location.x, location.y);
  await page.mouse.down();
  await page.mouse.move(location.x + 28, location.y, { steps: 6 });
  await page.mouse.up();
  const response = await edited;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().parcel).toEqual([[-2.21, 20], ...parcel.slice(1)]);
  await expect(corner).toHaveAttribute('cx', '-2.21');
  await expect(warning).toContainText('No fitting model');
  await expect(condo.getByRole('button', { name: 'In view' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
});

test('View limits reveals the selected no-fit Condo limits and reason', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { tallerCondo } = await drawReviewPlot(page, noFitWarningParcel);
  expect(tallerCondo.status).toBe('no-fit');
  expect(tallerCondo.explanation.selectedHeight).toBe(22.95);
  expect(tallerCondo.heightLimit).toBe(22.99);

  const concepts = page.getByRole('link', { name: 'Concepts', exact: true });
  const condo = page.locator('[data-concept="taller-condo"]');
  const limits = page.getByRole('region', { name: 'Setback and height limits', exact: true });
  const heading = limits.getByRole('heading', { name: 'Setback and height limits', exact: true });
  await concepts.click();
  await condo.getByRole('button', { name: 'View limits', exact: true }).click();
  await expect(heading).toBeInViewport();
  await expect(limits.getByText('Modeled height ceiling', { exact: true })).toBeInViewport();
  await expect(limits.locator('dl > div').filter({ hasText: 'Modeled height ceiling' }).locator('dd')).toHaveText('22.99 m');
  await expect(limits.locator('.allowance-heading p')).toHaveText('At the selected height of 22.95 m');
  await expect(limits.getByText(tallerCondo.message, { exact: false })).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Sources and survey status' })).not.toBeInViewport();
  await expect(page.getByRole('region', { name: 'Site model', exact: true })).toBeFocused();
  await expect(page.locator('.setback-outline')).toBeVisible();
  const selected = condo.getByRole('button', { name: 'In view', exact: true });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(selected).toBeEnabled();

  await concepts.click();
  await expect(page.locator('#concepts')).toBeFocused();
  await selected.focus();
  await page.keyboard.press('Enter');
  await expect(heading).toBeInViewport();
  await expect(limits).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Reset all design inputs' })).toBeFocused();
});

test('switching to Detached house shows a fitting compact study and remembers the apartment Condo', async ({ page }) => {
  await page.getByRole('link', { name: 'Concepts', exact: true }).click();
  const picker = page.getByRole('group', { name: 'Choose a concept', exact: true });
  const condo = picker.getByRole('button', { name: /Taller Condo/ });
  const active = page.locator('.scene-label');
  await condo.click();
  await expect(active).toHaveText('Taller Condo');
  await page.getByRole('link', { name: 'Inputs', exact: true }).click();
  const use = page.getByLabel('Residential use', { exact: true });
  const house = page.waitForResponse(isEvaluation);
  await use.selectOption('house');
  const response = await house;
  expect(response.request().postDataJSON()).toMatchObject({ use: 'house', storeys: 2, floorHeight: 3.3, roadWidth: 6, scale: 1 });
  const result = await response.json();
  expect(result.tallerCondo.status).toBe('outside-profile');
  expect(result.concepts.map(({ id }) => id)).toEqual(['courtyard', 'garden']);
  await expect(active).toHaveText('Courtyard Wing');
  await expect(condo).toBeDisabled();
  await expect(condo).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-concept="taller-condo"]')).toContainText('available for apartment scenarios');
  await expect(page.locator('[data-concept="courtyard"] .concept-metrics')).toContainText('6.6 m');

  await picker.getByRole('button', { name: 'Garden Bar', exact: true }).click();
  await expect(active).toHaveText('Garden Bar');
  await use.selectOption('apartments');
  await expect(active).toHaveText('Taller Condo');
  await expect(condo).toBeEnabled();
  await expect(condo).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-concept="taller-condo"] .concept-metrics')).toContainText('22.95 m');
});

test('Condo Layout area distinguishes connected ground from the parking footprint cap', async ({ page }) => {
  await page.getByRole('link', { name: 'Concepts', exact: true }).click();
  const picker = page.getByRole('group', { name: 'Choose a concept', exact: true });
  await picker.getByRole('button', { name: 'Taller Condo', exact: true }).click();
  await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
  await page.getByRole('link', { name: 'Envelope', exact: true }).click();
  await page.getByRole('button', { name: /Layout area/ }).click();
  const reading = page.locator('#rule-reading');
  for (const basis of ['Selected concept', 'Study example']) {
    await page.getByRole('button', { name: basis, exact: true }).click();
    await expect(reading.locator('dt')).toHaveText([
      'Connected ground after paving', 'Floor plate used', 'Connected ground remaining', 'Modeled parking footprint cap', 'Margin under parking cap',
    ]);
    await expect(reading.locator('dd')).toHaveText(['2,721.82 m²', '749.97 m²', '1,971.85 m²', '750 m²', '0.03 m²']);
    await expect(page.locator('.plan-svg [data-rule-overlay="ground"]')).toHaveCount(1);
  }
});

test('keyboard picker activation keeps focus with the choices and cards still focus the viewer', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
  await page.getByRole('link', { name: 'Concepts', exact: true }).click();
  await expect(page.locator('#concepts')).toBeFocused();
  const picker = page.getByRole('group', { name: 'Choose a concept', exact: true });
  const condo = picker.getByRole('button', { name: 'Taller Condo', exact: true });
  const garden = picker.getByRole('button', { name: 'Garden Bar', exact: true });
  await condo.focus();
  await page.keyboard.press('Space');
  await expect(condo).toHaveAttribute('aria-pressed', 'true');
  await expect(condo).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(garden).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(garden).toHaveAttribute('aria-pressed', 'true');
  await expect(garden).toBeFocused();

  const viewer = page.getByRole('region', { name: 'Site model', exact: true });
  const cardAction = page.locator('[data-concept="courtyard"]').getByRole('button', { name: 'Show in view', exact: true });
  await cardAction.press('Enter');
  await expect(viewer).toBeFocused();
  await expect(page.locator('.scene-label')).toHaveText('Courtyard Wing');
  await page.keyboard.press('Tab');
  await expect(page.locator('.plan-svg')).toBeFocused();
});

test.describe('mobile response compatibility', () => {
  test.use({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await page.getByRole('link', { name: 'Concepts', exact: true }).click();
    await page.getByRole('group', { name: 'Choose a concept', exact: true }).getByRole('button', { name: 'Taller Condo', exact: true }).click();
    await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
    await page.getByRole('link', { name: 'Inputs', exact: true }).click();
    const road = page.getByRole('spinbutton', { name: 'Road width' });
    await road.fill('8');
    await road.press('Enter');
    await expect(page.locator('.setback-summary > div').first()).toContainText('2 m');
    await expect(page.locator('.plan-handle')).toHaveCount(11);
  });

  test('an incomplete Condo response keeps the typed input and editable filed outline', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const road = page.getByRole('spinbutton', { name: 'Road width' });
    const warning = page.locator('.viewer-status-copy');
    for (const [width, incomplete] of [
      ['7.25', () => ({ concepts: [] })],
      ['7.5', (study) => ({ ...study, concepts: study.concepts.map(({ checks, ...concept }) => concept) })],
    ]) {
      await page.route(evaluateRoute, async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        await route.fulfill({ response, json: { ...json, tallerCondo: incomplete(json.tallerCondo) } });
      }, { times: 1 });
      const edited = page.waitForResponse(isEvaluation);
      await road.fill(width);
      expect((await edited).status()).toBe(200);
      await expect(warning).toContainText('The rule server returned an incomplete result.');
      await expect(road).toHaveValue(width);
      await expect(road).toBeFocused();
      await expect(page.locator('.plan-handle')).toHaveCount(11);
    }
    await road.fill('8.25');
    await expect(page.locator('.setback-summary > div').first()).toContainText('2 m');
    await expect(page.locator('[data-concept="taller-condo"]')).toHaveClass(/current-concept/);
    expect(errors).toEqual([]);
  });

  test('an older response selects a compact model and explains Condo availability', async ({ page }) => {
    await page.route(evaluateRoute, async (route) => {
      const legacy = process.env.STUDIO_LEGACY_TEST_URL;
      const response = await route.fetch(legacy ? { url: new URL('/api/evaluate', legacy).href } : {});
      const json = await response.json();
      delete json.tallerCondo;
      for (const concept of json.concepts) delete concept.storeys;
      await route.fulfill({ response, json });
    }, { times: 1 });
    const road = page.getByRole('spinbutton', { name: 'Road width' });
    const edited = page.waitForResponse(isEvaluation);
    await road.fill('7.25');
    expect((await edited).status()).toBe(200);
    await expect(road).toHaveValue('7.25');
    await expect(page.locator('.plan-handle')).toHaveCount(11);
    await expect(zoneBadge(page)).toHaveText('Yo.7-10');
    await expect(page.locator('.setback-summary > div').first()).toContainText('2.4 m');
    await page.getByRole('link', { name: 'Concepts', exact: true }).click();
    const condo = page.locator('[data-concept="taller-condo"]');
    await expect(condo).toContainText('This evaluation includes compact studies only.');
    await expect(condo.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
    const compact = page.locator('[data-concept="courtyard"]');
    await expect(compact.getByRole('button', { name: 'In view' })).toHaveAttribute('aria-pressed', 'true');
    await expect(compact.getByText('3', { exact: true })).toBeVisible();
  });
});

test('Taller Condo fits the reported drawn lot in either orientation', async ({ page }) => {
  const parcel = [[-5, 0], [5, 0], [5, -12], [17, -12], [17, -57], [-36, -57], [-36, -12], [-5, -12]];
  const outcomes = [];
  for (const orientation of [parcel, parcel.map(([x, y]) => [-x, y])]) {
    await page.goto('/');
    const result = await drawReviewPlot(page, orientation);
    expect(result.tallerCondo.status).toBe('ready');
    const [condo] = result.tallerCondo.concepts;
    expect(condo.storeys).toBeGreaterThanOrEqual(7);
    expect(condo.floorArea).toBeGreaterThanOrEqual(1_319.78);
    expect(condo.parking.length).toBeGreaterThanOrEqual(Math.ceil(condo.floorArea / 120));
    outcomes.push(condo);
    await page.getByRole('link', { name: 'Concepts', exact: true }).click();
    const card = page.locator('[data-concept="taller-condo"]');
    await card.getByRole('button', { name: 'Show in view', exact: true }).click();
    await expect(page.locator('.scene-label')).toHaveText('Taller Condo');
    const grossArea = condo.floorArea.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    await expect(card.locator('.concept-metrics')).toContainText(`${grossArea} m²`);
  }
  const [first, reflected] = outcomes;
  expect(reflected.storeys).toBe(first.storeys);
  expect(reflected.floorArea).toBeCloseTo(first.floorArea, 2);
  expect(reflected.parking).toHaveLength(first.parking.length);
});

test('the shifted Taller Condo driveway shows a separate junction review', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit plot', exact: true }).click();
  const corners = page.locator('.plan-handle');
  await expect(corners).toHaveCount(11);
  const parcel = await corners.evaluateAll((nodes) => nodes.map((node) =>
    [Number(node.getAttribute('cx')) + 40, -Number(node.getAttribute('cy'))]));
  const result = await drawReviewPlot(page, parcel, 2);
  expect(result.tallerCondo.status).toBe('ready');
  await page.getByRole('link', { name: 'Concepts', exact: true }).click();
  const card = page.locator('[data-concept="taller-condo"]');
  await card.getByRole('button', { name: 'Show in view', exact: true }).click();
  const junction = card.locator('.check-item.review').filter({ hasText: 'Driveway junction clearance' });
  await expect(junction).toBeVisible();
  await expect(junction).toContainText(/About (?:4\.\d|5(?:\.\d)?) m to the nearest mapped junction/);
  await expect(junction.getByRole('link', { name: 'Bangkok ordinance §89' })).toHaveAttribute('href', /#page=29$/);
  await expect(card.locator('.check-item.pass').filter({ hasText: 'Driveway and aisle width' })).toBeVisible();
});
