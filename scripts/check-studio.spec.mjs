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

test('valid numeric typing applies live while invalid drafts retain the applied value', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/evaluate') requests.push(request.postDataJSON());
  });

  const roof = page.locator('.rule-lead');
  const heights = page.locator('.concept-metrics div').filter({ hasText: 'Building height' }).locator('dd');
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
  await expect(viewer).toContainText(/2 fitting concepts|Site review required/);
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
  await expect(viewer).toContainText(/2 fitting concepts|Site review required/);
  await expect(page.locator('.concept-card')).toHaveCount(2);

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
    await expect(page.locator('#concepts')).toContainText('Updating both concepts…');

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
  await expect(page.locator('.concept-card, .allowance-summary, .setback-outline')).toHaveCount(0);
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
  await expect(page.getByText('Reference deed 3128', { exact: true })).toBeVisible();
  await expect.soft(width.locator('dt')).toHaveText('Assumed road width');
  await expect(width.locator('dd')).toHaveText('6.00 m');
  await expect(page.locator('.source-note')).toContainText('The district confirms 6.00 m at the filed north frontage of deed 3128.');
  await resetInputs(page).click();
  await expect(width.locator('dt')).toHaveText('Confirmed public ROW');
  await expect(page.locator('.viewer-status-copy')).toContainText(/2 fitting concepts|Site review required/);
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
  await expect(reading).toContainText('Bangkok ordinance §55 requires 1 m of clearance all around');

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
  await expect(reading).toContainText('Bangkok ordinance §55 requires 1 m of clearance all around at or below 15 m.');
  await expect(reading).toContainText('The modeled roof is 15.00 m.');

  await floor.fill('3.76');
  await expect(minimum).toHaveText('2 m');
  await expect(volumeHeight).toContainText('15.04 m high');
  await expect(reading).toContainText('Bangkok ordinance §55 requires 2 m of clearance all around above 15 m.');
  await expect(reading).toContainText('The modeled roof is 15.04 m.');
  await expect(reading).toContainText('The street tier gives 1 m inside the modeled frontage.');
});
