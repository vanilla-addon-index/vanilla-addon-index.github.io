import { expect, test } from './test.ts';
import { loginAs } from './helpers.ts';

// A Forever port that shares its name with a 1.12 addon, as most of them do.
const rows = [
 {id:99101,slug:'raidhelper',name:'RaidHelper',description:'The 1.12 raid helper.',category:'Raid & Party',entry_type:'addon',versions:[],images:[],group_id:null,is_main:false},
 {id:99102,slug:'raidhelper-forever',name:'RaidHelper',description:'The raid helper ported to the Forever client.',category:'Raid & Party',entry_type:'forever',versions:[],images:[],group_id:null,is_main:false},
 {id:99103,slug:'bartender4',name:'Bartender4',description:'Action bars for the Forever client.',category:'Action Bars',entry_type:'forever',versions:[],images:[],group_id:null,is_main:false}
];

for (const width of [1280, 390]) {
 test(`the Forever collection lists its own entries with categories at ${width}px`, async ({ page }) => {
  await page.setViewportSize({width,height:900});
  await page.route('**/rest/v1/addons?*',route => route.fulfill({json:rows}));
  await page.goto('/');
  const list=page.getByRole('region',{name:'Addon list',exact:true});
  await expect(list.getByRole('link',{name:'RaidHelper',exact:true})).toHaveAttribute('href','/addon/raidhelper');
  await expect(page.getByRole('link',{name:'Bartender4',exact:true})).toHaveCount(0);

  const toggle=page.getByRole('group',{name:'Collection'}).filter({visible:true});
  await toggle.getByRole('button',{name:'Forever',exact:true}).click();
  await expect(page).toHaveURL(/type=forever/);
  const forever=page.getByRole('region',{name:'Forever addon list',exact:true});
  await expect(forever.getByRole('note')).toContainText('OctoWoW Forever client');
  await expect(forever.getByRole('link',{name:'RaidHelper',exact:true})).toHaveAttribute('href','/forever/raidhelper-forever');
  await expect(forever.getByRole('link',{name:'Bartender4',exact:true})).toBeVisible();
  await expect(page.getByRole('searchbox',{name:'Search Forever addons',exact:true})).toBeVisible();

  // Unlike DLL mods, Forever addons are sorted into the addon categories.
  if (width >= 768) {
   await page.locator('aside').getByRole('button',{name:/^Action Bars/}).click();
   await expect(page).toHaveURL(/type=forever&cat=Action/);
   await expect(forever.getByRole('link',{name:'RaidHelper',exact:true})).toHaveCount(0);
  } else {
   await expect(page.getByLabel('Category',{exact:true})).toBeEnabled();
  }
  await page.screenshot({path:`test-results/forever-${width}.png`,fullPage:true});

  await page.goto('/?type=forever');
  await expect(toggle.getByRole('button',{name:'Forever',exact:true})).toHaveAttribute('aria-pressed','true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 });
}

test('members choose the Forever client on the submit form', async ({ page }) => {
 await loginAs(page,'member2');
 await page.goto('/submit?type=forever');
 const client=page.getByLabel('Client',{exact:true});
 await expect(client).toHaveValue('forever');
 await client.selectOption('addon');
 await expect(client).toHaveValue('addon');
 // A DLL link never gives members the staff-only type.
 await page.goto('/submit?type=dll');
 await expect(page.getByLabel('Client',{exact:true})).toHaveValue('addon');
 await expect(page.getByLabel('Type',{exact:true})).toHaveCount(0);
});
