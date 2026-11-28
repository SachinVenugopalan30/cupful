// SPDX-License-Identifier: AGPL-3.0-or-later
// Calories burned from Google Health: the Today pills and Sync, the Activity card and the Trends
// chart. Own server with a demo user, whose days with steps carry a synced burn. Google itself is
// mocked at the routes: status, sync, and the day read's burn where a test needs a fixed value.
import { expect, test, type Page } from '@playwright/test';
import { login, randomPort, seedDemoUser, startCupful, type CupfulServer } from './helpers/server';

const port = randomPort();
let server: CupfulServer;
let demo: { username: string; password: string };

test.use({ baseURL: `http://127.0.0.1:${port}` });

test.beforeAll(async () => {
	server = await startCupful(port);
	demo = seedDemoUser(server, 14);
});
test.afterAll(() => server.stop());
test.beforeEach(async ({ page }) => login(page, demo));
// The burn route fetches the real day read; a read still in flight when the page closes must not
// fail the test.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

const DAY_READ = /\/api\/days\/\d{4}-\d{2}-\d{2}$/;

async function connected(page: Page) {
	await page.route(/\/api\/google$/, (route) =>
		route.fulfill({
			json: {
				configured: true,
				connected: true,
				needs_reconnect: false,
				last_sync_at: null,
				last_error: null,
				gym_types: [],
				exercise_types: []
			}
		})
	);
}

/** Serves the real day read with its burn replaced. */
async function burn(page: Page, kcal: number | null) {
	await page.route(DAY_READ, async (route) => {
		const res = await route.fetch();
		const json = { ...(await res.json()), burned_kcal: kcal, burned_synced_at: kcal === null ? null : new Date().toISOString() };
		await route.fulfill({ response: res, json });
	});
}

test('Today shows steps and burn pills, and Sync pulls from Google Health', async ({ page }) => {
	await connected(page);
	await burn(page, 2261);
	let syncs = 0;
	await page.route('**/api/google/sync', (route) => {
		syncs++;
		return route.fulfill({ json: { days: 1, changed: 1, workouts: 0, burned: 1 } });
	});
	await page.goto('/');
	await expect(page.getByTestId('steps-pill')).toContainText('steps');
	await expect(page.getByTestId('burned-pill')).toContainText('2,261 kcal burned');
	await expect(page.getByTestId('burned-pill')).toContainText('as of');
	await page.getByRole('button', { name: 'Sync' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Synced from Google Health.' })).toBeVisible();
	expect(syncs).toBe(1);
});

test('a sync that finds access revoked swaps Sync for Reconnect', async ({ page }) => {
	let revoked = false;
	await page.route(/\/api\/google$/, (route) =>
		route.fulfill({
			json: {
				configured: true,
				connected: true,
				needs_reconnect: revoked,
				last_sync_at: null,
				last_error: null,
				gym_types: [],
				exercise_types: []
			}
		})
	);
	await page.route('**/api/google/sync', (route) => {
		revoked = true; // the server stores the reconnect need before it answers
		return route.fulfill({ status: 409, json: { error: 'Google access ended; reconnect Google Health', code: 'reconnect' } });
	});
	await page.goto('/');
	await page.getByRole('button', { name: 'Sync' }).click();
	await expect(page.getByRole('link', { name: 'Reconnect Google Health' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Sync' })).toHaveCount(0);
});

test('without Google Health a day with no burn shows neither burn nor Sync', async ({ page }) => {
	await burn(page, null);
	await page.goto('/');
	await expect(page.getByTestId('steps-pill')).toBeVisible(); // the row has rendered
	await expect(page.getByTestId('burned-pill')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Sync' })).toHaveCount(0);
	await page.goto('/activity');
	await expect(page.getByRole('heading', { name: 'Steps' })).toBeVisible();
	await expect(page.getByTestId('burned-card')).toHaveCount(0);
});

test('Activity shows the Burned card once Google Health is connected', async ({ page }) => {
	await connected(page);
	await burn(page, 2300);
	await page.goto('/activity');
	const card = page.getByTestId('burned-card');
	await expect(card).toContainText('2,300');
	await expect(card).toContainText('Resting + active, from Google Health');
});

test('Trends charts the synced burn against what was eaten', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto('/trends');
	const card = page.getByRole('region', { name: 'Calories burned' });
	await expect(card).toContainText('kcal a day');
	await expect(card).toContainText(/than you ate|about what you ate/);
	await expect(card.locator('rect.bar').first()).toBeVisible();
});
