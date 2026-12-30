import { expect, test } from './test.ts';
import { confirm, loginAs, logLine, postAddon, prompt } from './helpers.ts';

// The Possible duplicates tab: pages that look like versions of one addon, merged or kept apart by hand.

test('an admin merges a duplicate, and keeps an extension separate', async ({ page }) => {
	// Letters only: a number at the end of a name is read as part of it.
	const tag = Date.now().toString(36).replace(/\d/g, (digit) => 'qwrtypsdfg'[Number(digit)]).slice(-5);
	const base = `Skyroute${tag}`;
	// The daily limit on posts is higher for an admin, and this leaves the members' allowance to other tests.
	await loginAs(page, 'admin');
	const basePath = await postAddon(page, base, { description: 'Shows flight paths.' });
	const versionPath = await postAddon(page, `${base} Enhanced`, { description: `${base} updated with more paths.` });
	await postAddon(page, `${base} Icons`, { description: `An extension for ${base} with more icons.` });

	await page.goto('/admin/duplicates');
	await page.getByRole('searchbox', { name: 'Search possible duplicates' }).fill(base);
	const badge = page.getByRole('navigation', { name: 'Admin', exact: true }).getByRole('link', { name: /^Possible duplicates/ }).locator('.admin-badge');
	const waiting = Number(await badge.innerText());
	const row = page.locator('article[id^="pair-"]');
	await expect(row).toHaveCount(1);
	await expect(row).toContainText(`${base} Enhanced`);
	await expect(row).toContainText(`Its description calls it a version of ${base}`);

	// Declining the prompt changes nothing.
	await row.getByRole('button', { name: `Merge into ${base}`, exact: true }).click();
	await expect(prompt(page)).toContainText('are not carried over');
	await confirm(page, 'Cancel');
	await expect(row).toHaveCount(1);

	await row.getByRole('button', { name: `Merge into ${base}`, exact: true }).click();
	await confirm(page, 'Merge');
	await expect(page.getByText(`Merged ${base} Enhanced into ${base}.`)).toBeVisible();
	if (waiting > 1) await expect(badge).toHaveText(String(waiting - 1));
	else await expect(badge).toHaveCount(0);
	await expect(row).toHaveCount(0);

	const show = page.getByRole('group', { name: 'Show' });
	await show.getByRole('button', { name: /^Probably extensions/ }).click();
	await expect(row).toContainText(`${base} Icons`);
	await row.getByRole('button', { name: 'Keep separate', exact: true }).click();
	await expect(row).toHaveCount(0);

	// The decision lasts, and can still be changed.
	await page.reload();
	await page.getByRole('searchbox', { name: 'Search possible duplicates' }).fill(base);
	await show.getByRole('button', { name: /^Probably extensions/ }).click();
	await expect(show.getByRole('button', { name: /^Kept separate [1-9]/ })).toBeVisible();
	await expect(row).toHaveCount(0);
	await show.getByRole('button', { name: /^Kept separate/ }).click();
	await expect(row).toContainText(`${base} Icons`);
	await expect(row.getByRole('button', { name: `Merge into ${base}`, exact: true })).toBeVisible();

	await page.goto(versionPath);
	await expect(page).toHaveURL(new RegExp(`${basePath}$`));
	await page.goto('/admin/log');
	await expect(logLine(page, `${base} Enhanced`)).toBeVisible();
});

test('only the owner can put back or merge a pair the owner kept separate', async ({ page }) => {
	const switchTo = async (who: 'admin' | 'owner') => {
		await page.goto('/account');
		await page.getByRole('button', { name: 'Log out' }).click();
		await expect(page.getByRole('navigation').getByRole('link', { name: 'Log in' })).toBeVisible();
		await loginAs(page, who);
	};
	const tag = Date.now().toString(36).replace(/\d/g, (digit) => 'qwrtypsdfg'[Number(digit)]).slice(-5);
	const base = `Moonpath${tag}`;
	const row = page.locator('article[id^="pair-"]');
	const show = page.getByRole('group', { name: 'Show' });
	const open = async (view: RegExp) => {
		await page.goto('/admin/duplicates');
		await page.getByRole('searchbox', { name: 'Search possible duplicates' }).fill(base);
		await show.getByRole('button', { name: view }).click();
	};
	await loginAs(page, 'owner');
	await postAddon(page, base, { description: 'Shows paths by moonlight.' });
	await postAddon(page, `${base} Enhanced`, { description: 'Draws routes at night.' });
	// One word is left of the name, so it is not a likely match.
	await open(/^Unsure/);
	await row.getByRole('button', { name: 'Keep separate', exact: true }).click();
	await expect(row).toHaveCount(0);

	await switchTo('admin');
	await open(/^Kept separate/);
	await expect(row).toContainText('Kept separate by owner');
	await expect(row.getByRole('button', { name: 'Put back for review', exact: true })).toBeDisabled();
	await expect(row.getByRole('button', { name: `Merge into ${base}`, exact: true })).toBeDisabled();

	await switchTo('owner');
	await open(/^Kept separate/);
	await row.getByRole('button', { name: 'Put back for review', exact: true }).click();
	await expect(page.getByText('are up for review again.')).toBeVisible();
	await expect(row).toHaveCount(0);
	await show.getByRole('button', { name: /^Unsure/ }).click();
	await expect(row).toContainText(`${base} Enhanced`);
});

test('members cannot open the Possible duplicates tab', async ({ page }) => {
	await loginAs(page, 'member');
	await page.goto('/admin/duplicates');
	await expect(page.getByText('This part of the site is for admins.')).toBeVisible();
});
