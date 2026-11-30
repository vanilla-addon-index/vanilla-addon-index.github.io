import type { Route } from '@playwright/test';
import { expect, test } from './test.ts';

// Someone who is not logged in: can read everything public, and nothing else.

test('the list loads, and search and categories narrow it', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('link', { name: /^Member Map/ })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();

	// Sorted by name, the list has a bar of letters, and each jumps to its heading.
	const letters = page.getByRole('navigation', { name: 'Jump to a letter' });
	await expect(letters.getByRole('button', { name: '#', exact: true })).toBeDisabled();
	await letters.getByRole('button', { name: 'R', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'R', exact: true })).toBeInViewport();
	const list = page.getByRole('region', { name: 'Addon list', exact: true });
	await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	await expect(letters.getByRole('button', { name: 'R', exact: true })).toHaveAttribute('aria-current', 'true');

	await page.getByLabel('Search addons').fill('member bags');
	await expect(page.getByRole('link', { name: /^Member Bags/ })).toBeVisible();
	await expect.poll(() => list.evaluate(element => element.scrollTop)).toBe(0);
	await expect(page.getByRole('link', { name: /^Member Map/ })).toHaveCount(0);
	// The search is in the address, so it can be shared.
	await expect(page).toHaveURL(/q=member\+bags/);

	await page.getByLabel('Search addons').fill('');
	await page.getByRole('button', { name: /^Tooltip/ }).click();
	await expect(page.getByRole('link', { name: /^Banned Tooltip/ })).toBeVisible();
	await expect(page).toHaveURL(/cat=Tooltip/);
});

test('date sorting follows last code update and accepts old sort links', async ({ page }) => {
	await page.goto('/');
	const sort = page.getByRole('combobox', { name: 'Sort by' });
	await expect(sort.locator('option')).toHaveText(['Name', 'Last update']);
	await sort.selectOption('code');
	await expect(page).toHaveURL(/sort=code/);
	// QuestHelper has the newest mock code update, even though newer catalogue entries exist.
	await expect(page.locator('a[href^="/addon/"]').first()).toHaveText('QuestHelper');
	for (const old of ['new', 'updated']) {
		await page.goto(`/?sort=${old}`);
		await expect(sort).toHaveValue('code');
		await expect(page.locator('a[href^="/addon/"]').first()).toHaveText('QuestHelper');
	}
});

const largeCatalogue = Array.from({ length: 900 }, (_, index) => ({
	id: 10000 + index,
	slug: `sample-${index}`,
	name: `${index < 300 ? 'A' : index < 600 ? 'M' : 'Z'}Sample${String(index).padStart(4, '0')}`,
	description: index === 800 ? 'Distinctive grouped fork' : 'A catalogue performance sample',
	category: 'Combat', author: '',
	repo_url: `https://github.com/example/Sample${index}`,
	versions: [{ url: `https://github.com/example/Sample${index}`, note: '' }],
	images: [], group_id: [400, 800].includes(index) ? 99 : null, is_main: index === 400,
	code_update: { date: new Date(Date.UTC(2023, 0, index + 1)).toISOString(), url: '' }
}));

function replyWithAddons(route: Route, addons: { slug: string }[]) {
	const params = new URL(route.request().url()).searchParams;
	const slug = params.get('or')?.match(/^\(?(?:slug\.eq\.)([^,)]+)/)?.[1];
	const rows = slug ? addons.filter(addon => addon.slug === slug) : addons;
	return route.fulfill({ json: rows });
}

test('search combines filters on one version and picks up live text and group changes', async ({ page }) => {
	const main = { ...largeCatalogue[400], name: 'Main Edition', versions: [] };
	const fork = { ...largeCatalogue[800], name: 'Independent Fork', category: 'Unit Frames', versions: [] };
	await page.addInitScript(rows => localStorage.setItem('addons-v3', JSON.stringify(rows)), [main, fork]);
	let release!: () => void;
	const live = new Promise<void>(resolve => { release = resolve; });
	await page.route('**/rest/v1/addons?*', async route => {
		await live;
		await route.fulfill({ json: [main, { ...fork, group_id: null, description: 'New searchable description' }] });
	});
	const rows = page.getByRole('region', { name: 'Addon list', exact: true }).locator('a[href^="/addon/"]');
	const search = page.getByRole('searchbox', { name: 'Search addons' });
	try {
		await page.goto('/?q=distinctive+grouped+fork');
		await expect(rows).toHaveText([/^Main Edition/, /^Independent Fork/]);
		await page.getByRole('button', { name: /^Combat/ }).click();
		await expect(rows).toHaveCount(0);
		await page.getByRole('button', { name: /^Unit Frames/ }).click();
		await expect(rows).toHaveText([/^Main Edition/, /^Independent Fork/]);
	} finally {
		release();
	}
	await expect(rows).toHaveCount(0);
	await search.fill('new searchable');
	await expect(rows).toHaveText(['Independent Fork']);
});

test('a large catalogue keeps letter jumps, keyboard navigation and Back working across sections', async ({ page }) => {
	await page.addInitScript(() => {
		document.addEventListener('contentvisibilityautostatechange', event => {
			if (event.target instanceof HTMLElement) {
				event.target.toggleAttribute('data-rendering-skipped', (event as ContentVisibilityAutoStateChangeEvent).skipped);
			}
		}, true);
	});
	await page.route('**/rest/v1/addons?*', route => replyWithAddons(route, largeCatalogue));
	await page.goto('/?sort=name');
	const list = page.getByRole('region', { name: 'Addon list', exact: true });
	const rows = list.locator('a[href^="/addon/"]');
	await expect(rows).toHaveCount(900);
	const first = list.locator('a[href="/addon/sample-0"]');
	const row = first.locator('xpath=ancestor::*[@data-catalogue-id]');
	const far = list.locator('a[href="/addon/sample-899"]');
	const farSection = far.locator('xpath=ancestor::*[contains(@class, "catalogue-section")]');
	await expect(farSection).toHaveAttribute('data-rendering-skipped', '');
	const fullHeight = await list.evaluate(element => element.scrollHeight);
	// Dragging the scrollbar far past the buffer must still show rows on the next frame.
	expect(await list.evaluate(async element => {
		element.scrollTop = element.scrollHeight;
		await new Promise(resolve => requestAnimationFrame(resolve));
		const rect = element.getBoundingClientRect();
		const row = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 10);
		return Boolean(row?.closest('[data-catalogue-id]'));
	})).toBe(true);
	await list.evaluate(element => { element.scrollTop = 0; });
	// Geometry reads from extensions must remain cheap even when they inspect every link.
	const inspection = await list.evaluate(element => {
		const start = performance.now();
		const labels = Array.from(element.querySelectorAll('a')).map(link => {
			link.getClientRects();
			return link.textContent?.trim();
		});
		return { labels, duration: performance.now() - start };
	});
	expect(inspection.labels).toContain('ZSample0899');
	expect(inspection.duration).toBeLessThan(1500);
	const nameBox = await first.boundingBox();
	const categoryBox = await row.getByText('Combat', { exact: true }).boundingBox();
	expect(Math.abs(nameBox!.y - categoryBox!.y)).toBeLessThan(5);
	// Tab crosses from the end of one section to the first addon of the next.
	await list.locator('.catalogue-section').first().getByRole('link').last().focus();
	await page.keyboard.press('Tab');
	await expect(list.locator('a[href="/addon/sample-32"]')).toBeFocused();
	await expect(list.locator('a[href="/addon/sample-32"]')).toBeInViewport();
	// Native find can reach a row outside the rendered sections.
	expect(await page.evaluate(() => (window as Window & { find(text: string): boolean }).find('ZSample0899'))).toBe(true);
	await list.focus();
	await page.keyboard.press('End');
	await expect(far).toBeInViewport();
	expect(await list.evaluate(element => element.scrollHeight)).toBe(fullHeight);
	await far.focus();
	const scroll = await list.evaluate(element => element.scrollTop);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL('/addon/sample-899');
	await expect(page.getByRole('heading', { level: 1, name: 'ZSample0899' })).toBeVisible();
	await page.goBack();
	await expect(far).toBeFocused();
	await expect(far).toBeInViewport();
	await expect.poll(() => list.evaluate(element => element.scrollTop)).toBe(scroll);

	const sort = page.getByRole('combobox', { name: 'Sort by' });
	await sort.selectOption('code');
	await expect(rows.first()).toHaveText('ZSample0899');
	await sort.selectOption('name');
	await expect(rows.first()).toHaveText('ASample0000');
	await page.getByRole('navigation', { name: 'Jump to a letter' }).getByRole('button', { name: 'M', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'M', exact: true })).toBeInViewport();
	await page.getByLabel('Search addons').fill('Distinctive grouped fork');
	await expect(rows).toHaveText([/^MSample0400/, /^ZSample0800/]);
	await page.getByLabel('Search addons').fill('');
	await expect(rows).toHaveCount(900);
	await expect(first).toBeInViewport();
	await expect(farSection).toHaveAttribute('data-rendering-skipped', '');
});

test('a phone can jump across catalogue sections and return to the same scroll position', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.route('**/rest/v1/addons?*', route => replyWithAddons(route, largeCatalogue));
	await page.goto('/');
	const letters = page.getByRole('navigation', { name: 'Jump to a letter' });
	await expect(letters).toBeVisible();
	expect(await page.evaluate(async () => {
		window.scrollTo(0, document.documentElement.scrollHeight * 0.8);
		await new Promise(resolve => requestAnimationFrame(resolve));
		return Boolean(document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('[data-catalogue-id]'));
	})).toBe(true);
	await letters.getByRole('button', { name: 'Z', exact: true }).click();
	const entry = page.getByRole('link', { name: 'ZSample0600', exact: true });
	await expect(entry).toBeInViewport();
	const scroll = await page.evaluate(() => scrollY);
	expect(scroll).toBeGreaterThan(20_000);
	await entry.click();
	await expect(page).toHaveURL('/addon/sample-600');
	await expect(page.getByRole('heading', { level: 1, name: 'ZSample0600' })).toBeVisible();
	await page.goBack();
	await expect(entry).toBeInViewport();
	await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll);
});

test('Back restores search and sorting, while refresh and the logo reset them', async ({ page }) => {
	// This navigation check needs no database or account state.
	const addons = ['RaidHelper', 'Member Map'].map((name, index) => ({
		id: index + 1, name, slug: name.toLowerCase().replaceAll(' ', '-'),
		description: 'Navigation sample', category: 'Combat', author: '',
		repo_url: 'https://example.com/addon', versions: [{ url: 'https://example.com/addon', note: '' }],
		images: [], group_id: null, is_main: false, code_update: null
	}));
	await page.route('**/rest/v1/addons?*', route => replyWithAddons(route, addons));
	await page.goto('/');
	const search = page.getByLabel('Search addons');
	const sort = page.getByRole('combobox', { name: 'Sort by' });
	await search.fill('raidhelper');
	await sort.selectOption('code');
	await expect(page).toHaveURL('/?q=raidhelper&sort=code');
	await page.getByRole('link', { name: /^RaidHelper/ }).first().click();
	await expect(page).toHaveURL('/addon/raidhelper');
	await expect(page.getByRole('heading', { level: 1, name: 'RaidHelper' })).toBeVisible();
	await page.goBack();
	await expect(search).toHaveValue('raidhelper');
	await expect(sort).toHaveValue('code');
	await expect(page.getByRole('link', { name: /^Member Map/ })).toHaveCount(0);
	await page.reload();
	await expect(search).toHaveValue('');
	await expect(sort).toHaveValue('name');
	await expect(page).toHaveURL('/');
	await expect(page.getByRole('link', { name: /^Member Map/ })).toBeVisible();

	// Direct shared links still work, but the logo always starts a fresh list.
	await page.goto('/?q=raidhelper&sort=code');
	await expect(search).toHaveValue('raidhelper');
	await expect(sort).toHaveValue('code');
	await page.locator('header a').filter({ has: page.locator('img') }).click();
	await expect(search).toHaveValue('');
	await expect(sort).toHaveValue('name');
	await expect(page).toHaveURL('/');
	await search.fill('raidhelper');
	await sort.selectOption('code');
	await page.getByRole('link', { name: /^RaidHelper/ }).first().click();
	await expect(page).toHaveURL('/addon/raidhelper');
	await page.locator('header a').filter({ has: page.locator('img') }).click();
	await expect(search).toHaveValue('');
	await expect(sort).toHaveValue('name');
});

test('an addon page shows its shared links and no admin controls', async ({ page }) => {
	await page.goto('/addon/raidhelper');
	await expect(page.getByRole('heading', { level: 1, name: 'RaidHelper' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Links', exact: true })).toHaveCount(0);
	await expect(page.getByRole('link', { name: /github.com\/.*\/RaidTracker$/ })).toBeVisible();

	await expect(page.getByRole('link', { name: 'Log in to report this addon' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Remove from group' })).toHaveCount(0);
	// Who posted an entry is for admins.
	await expect(page.getByText('Posted by')).toHaveCount(0);
	const facts = page.locator('dl').filter({ hasText: 'Author' });
	await expect(facts).toHaveCount(3);
	await expect(page.locator('aside').getByText('Last update', { exact: true })).toHaveCount(3);
	await expect(facts.locator('time')).toHaveText(['2024-06-14', '2021-03-18', '2019-09-07']);
	for (const link of await page.locator('aside ol > li').all()) {
		await expect(link.getByText('Author', { exact: true })).toBeVisible();
		await expect(link.getByText('Last update', { exact: true })).toBeVisible();
	}
	await expect(facts.getByRole('link', { name: '2024-06-14' })).toHaveAttribute('href', /\/RaidHelper\/commits\/HEAD$/);
	await expect(facts.locator('time').first()).toHaveAttribute('datetime', '2024-06-14T14:00:48+00:00');
	await expect(facts.getByText('Added', { exact: true })).toHaveCount(0);
	await expect(facts.getByText('Updated', { exact: true })).toHaveCount(0);
	await page.goto('/addon/member-map');
	await expect(page.locator('dl').getByText('Unknown', { exact: true })).toBeVisible();
});

test('the footer leads to what the site is and what it stores', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('link', { name: 'About and privacy' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible();
	await page.getByRole('navigation', { name: 'About sections' }).getByRole('link', { name: 'Privacy', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: 'open an issue on GitHub' }).first()).toHaveAttribute('href', /\/issues$/);
});

test('an address that does not exist says so', async ({ page }) => {
	await page.goto('/addon/no-such-addon');
	await expect(page.getByRole('heading', { name: 'Addon not found' })).toBeVisible();
});

test('posting needs a login, and the admin pages are closed', async ({ page }) => {
	await page.goto('/submit');
	await expect(page.getByText('You need to log in to post or edit addons.')).toBeVisible();

	for (const tab of ['import', 'reports', 'groups', 'log', 'trash', 'users']) {
		await page.goto(`/admin/${tab}`);
		await expect(page.getByText('This part of the site is for admins.')).toBeVisible();
	}
	await page.goto('/account');
	await expect(page.getByText('You are not logged in.')).toBeVisible();
});
