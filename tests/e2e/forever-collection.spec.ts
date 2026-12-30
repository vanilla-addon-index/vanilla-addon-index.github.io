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

test('the merge search says which collection each match is in', async ({ page }) => {
 const dll={...rows[0],id:99104,slug:'raidhelper-dll',name:'RaidHelperDLL',category:'DLL',entry_type:'dll'};
 await page.route('**/rest/v1/addons?*',route => route.fulfill({json:[...rows,dll]}));
 await page.route(/\/rest\/v1\/(?:import_queue|pending_imports)\?/,route => {
  if (route.request().method()!=='GET' || !route.request().url().includes('status=eq.pending')) return route.continue();
  return route.fulfill({json:[{
   id:990002,key:'github.com/fixture/typed',url:'https://github.com/fixture/typed',name:'TypedPort',
   description:'',category:'',images:[],alts:[],source:'Discord',status:'pending',parent:null,group_key:null,problem:null
  }]});
 });
 await loginAs(page,'admin');
 await page.goto('/admin/import');
 const entry=page.locator('[data-entry]').filter({has:page.getByLabel('Name',{exact:true})});
 await entry.getByRole('button',{name:'Merge',exact:true}).click();
 await entry.getByRole('combobox',{name:'Merge into existing addon…'}).fill('raidhelper');
 const options=entry.getByRole('listbox',{name:'Matching addons'}).getByRole('option');
 await expect(options).toHaveCount(3);
 for (const badge of ['Addon','Forever','DLL']) await expect(options.getByText(badge,{exact:true})).toHaveCount(1);
 await page.screenshot({path:'test-results/merge-types.png'});
});

test('merging from a Forever page offers only Forever addons, all of them reachable', async ({ page }) => {
 const ports=Array.from({length:6},(_,i) => ({...rows[1],id:99110+i,slug:`raidhelper-port-${i}`,name:`RaidHelperPort${i}`}));
 const all=[...rows,...ports];
 await page.route('**/rest/v1/addons?*',route => {
  // A page asks for its one entry by address; the picker reads the whole list.
  const slug=new URL(route.request().url()).searchParams.get('or')?.match(/slug\.eq\.([^,]+)/)?.[1];
  return route.fulfill({json:slug ? all.filter(row => row.slug===slug) : all});
 });
 await page.setViewportSize({width:1280,height:700});
 await loginAs(page,'admin');
 await page.goto('/forever/bartender4');
 await page.locator('[data-merge-settings] summary').click();
 const picker=page.getByPlaceholder('Merge another addon’s links here…');
 const options=page.getByRole('listbox',{name:'Matching addons'}).getByRole('option');
 await picker.fill('raidhelper');
 // The port of the same name, not the 1.12 addon as well.
 await expect(options).toHaveCount(6);
 await expect(options.getByText('RaidHelper',{exact:true})).toHaveCount(1);
 // Scrolled to the end, the sticky footer does not cover the last match.
 await page.evaluate(() => scrollTo(0,document.documentElement.scrollHeight));
 const last=(await options.last().boundingBox())!, footer=(await page.locator('footer').last().boundingBox())!;
 expect(last.y+last.height).toBeLessThanOrEqual(footer.y);
 await page.screenshot({path:'test-results/merge-forever.png'});
});

test('the log and account pages tag addons, DLL mods and Forever addons alike', async ({ page }) => {
 const dll={...rows[0],id:99104,slug:'raidhelper-dll',name:'RaidHelperDLL',category:'DLL',entry_type:'dll'};
 const all=[rows[0],rows[2],dll];
 await loginAs(page,'admin');
 const me=await page.evaluate(() => {
  const key=Object.keys(localStorage).find(name => /^sb-.*-auth-token$/.test(name))!;
  return JSON.parse(localStorage.getItem(key)!).user.id as string;
 });
 await page.route('**/rest/v1/addons?*',route => route.fulfill({json:all.map(row => ({...row,owner:me}))}));
 // The local site first asks where its demo lines start (only their ids); there are none here.
 await page.route('**/rest/v1/activity_log?*',route => route.fulfill({json:new URL(route.request().url()).searchParams.get('select')==='id' ? [] : [...all,{id:99199,name:'GoneAddon'}].map((row,i) => ({
  id:990100-i,at:'2026-12-28T10:00:00Z',actor:me,actor_name:'admin',action:'addon.create',subject:row.name,addon_id:row.id,details:null
 }))}));
 const tagged=[['RaidHelper','Addon'],['Bartender4','Forever'],['RaidHelperDLL','DLL']];
 await page.goto('/admin/log');
 // The start of the line, apart from the kind of activity shown at its end.
 const line=(name:string) => page.getByRole('button',{name:new RegExp(`posted ${name}\\b`)}).locator('> span').first();
 for (const [name,badge] of tagged) await expect(line(name)).toHaveText(`admin posted ${name} ${badge}`);
 // An addon that is gone has no known type.
 await expect(line('GoneAddon')).toHaveText('admin posted GoneAddon');
 await page.screenshot({path:'test-results/log-types.png'});
 await page.goto('/account');
 for (const [name,badge] of tagged) {
  const row=page.locator('.addon-list > div').filter({has:page.getByRole('link',{name,exact:true})});
  await expect(row.getByText(badge,{exact:true})).toBeVisible();
 }
 await page.screenshot({path:'test-results/account-types.png'});
});
