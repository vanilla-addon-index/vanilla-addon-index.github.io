import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { detectVersions, describedAs } from '../../src/lib/duplicates.ts';

let id = 0;
const page = (name, description = '', { repo = `https://github.com/someone${id}/${name.replaceAll(' ', '-')}`, ...rest } = {}) => ({
	id: ++id, name, description, author: '', entry_type: 'addon', versions: [{ url: repo, note: '' }], ...rest
});
const detect = (addons, { forks = [], decided = [] } = {}) => detectVersions(addons, new Map(forks), new Set(decided));
const summary = (found) => found.map(({ source, target, verdict }) => `${source.name} > ${target.name}: ${verdict}`);

describe('possible duplicates', () => {
	test('an enhanced port is offered to the addon it improves', () => {
		const found = detect([
			page('FlightMapEnhanced-Vanilla', 'FlightMap updated with complete multi-hop flight data.'),
			page('FlightMap', 'Shows flight master locations.'),
			page('FlightTimer', 'Times flights.')
		]);
		assert.deepEqual(summary(found), ['FlightMapEnhanced-Vanilla > FlightMap: likely']);
	});

	test('extensions of an addon are set apart from versions of it', () => {
		const found = detect([
			page('pfQuest', 'A lightweight quest helper and ingame database', { author: 'shagu' }),
			page('pfQuest-icons', 'An extension for pfQuest to use Gatherer icons', { author: 'shagu' }),
			page('pfQuest_xpGuide', 'Leveling guide for WoW 1.12 pfQuest players'),
			page('pfQuest-HDB', 'pfQuest-HDB is the HearthDB edition of pfQuest.'),
			page('pfQuest-turtle', 'A lightweight quest helper and ingame database', { author: 'shagu' })
		]);
		assert.deepEqual(summary(found).sort(), [
			'pfQuest-HDB > pfQuest: unsure',
			'pfQuest-icons > pfQuest: extension',
			'pfQuest-turtle > pfQuest: unsure',
			'pfQuest_xpGuide > pfQuest: extension'
		]);
	});

	test('a fork is offered to the page of its parent, whatever the names', () => {
		const fork = page('Bigger Bars', '', { repo: 'https://github.com/b/BiggerBars' });
		const parent = page('Bars Reworked Entirely', '', { repo: 'https://github.com/a/Bars' });
		const found = detect([parent, fork], { forks: [['github.com/b/biggerbars', 'github.com/a/bars']] });
		assert.deepEqual(summary(found), ['Bigger Bars > Bars Reworked Entirely: likely']);
	});

	test('a fork of a much forked repository still finds its parent', () => {
		const parent = page('Original Bars', '', { repo: 'https://github.com/a/bars' });
		const copies = Array.from({ length: 9 }, (_, i) => page(`Copy${'abcdefghi'[i]} Quite Unlike`, '', { repo: `https://github.com/copy${i}/x` }));
		const found = detect([parent, ...copies], { forks: copies.map((_, i) => [`github.com/copy${i}/x`, 'github.com/a/bars']) });
		assert.equal(found.length, 9);
		assert.ok(found.every(({ target }) => target === parent));
	});

	test('a loop of forks does not hang', () => {
		const a = page('Alpha One', '', { repo: 'https://github.com/a/x' });
		const b = page('Beta Two', '', { repo: 'https://github.com/b/x' });
		assert.equal(detect([a, b], { forks: [['github.com/a/x', 'github.com/b/x'], ['github.com/b/x', 'github.com/a/x']] }).length, 1);
	});

	test('a pair kept separate is not offered again, in either direction', () => {
		const a = page('FlightMap');
		const b = page('FlightMapEnhanced');
		assert.equal(detect([a, b]).length, 1);
		assert.deepEqual(detect([a, b], { decided: [`${a.id}:${b.id}`] }), []);
		assert.deepEqual(detect([b, a], { decided: [`${a.id}:${b.id}`] }), []);
	});

	test('the next best match follows once the best is decided', () => {
		const target = page('FlightMap');
		const other = page('FlightMap Plus');
		const source = page('FlightMap Enhanced Vanilla', 'FlightMap updated with new data.');
		const first = detect([target, other, source]).find((found) => found.source === source);
		assert.equal(first.target, target);
		const second = detect([target, other, source], { decided: [first.pair] }).find((found) => found.source === source);
		assert.equal(second.target, other);
	});

	test('collections are never mixed', () => {
		assert.deepEqual(detect([page('FlightMap'), page('FlightMap', '', { entry_type: 'forever' })]), []);
	});

	test('a shared first word alone is not a match', () => {
		assert.deepEqual(detect([page('Combat', 'A meter.'), page('CombatLedger', 'Reads combat events.'), page('CombatAlert', 'Watches combat.')]), []);
	});

	test('numbered, prefixed and rewritten versions are found', () => {
		const found = detect([
			page('AutoDB'), page('AutoDB2'),
			page('MissingCrafts'), page('gromissingcrafts'),
			page('oCB'), page('oCB(SuperWoW)'),
			page('CleverMacro'), page('Roid Tools', 'More modern macros. Lovechild of CleverMacro and others.')
		]);
		assert.deepEqual(found.map(({ source, target }) => `${source.name} > ${target.name}`).sort(), [
			'AutoDB2 > AutoDB', 'Roid Tools > CleverMacro', 'gromissingcrafts > MissingCrafts', 'oCB(SuperWoW) > oCB'
		]);
	});

	test('a part of one addon is not a version of another with the same ending', () => {
		const found = detect([page('pfUI'), page('TotemBar'), page('pfUI-TotemBar', 'Shaman totem bar for pfUI.')]);
		assert.ok(!found.some(({ target, verdict }) => target.name === 'TotemBar' && verdict !== 'extension'));
	});

	test('names that each carry a different port word are only a guess', () => {
		assert.deepEqual(summary(detect([page('ColorPickerPlus'), page('TurtleColorPicker')])), ['TurtleColorPicker > ColorPickerPlus: unsure']);
	});

	test('an entry with missing fields does not stop the rest', () => {
		const bare = { id: 9001, name: 'FlightMap Plus', entry_type: 'addon' };
		const found = detect([page('FlightMap'), bare]);
		assert.equal(found.length, 1);
		assert.equal(found[0].source, bare);
	});

	test('descriptions tell versions from extensions', () => {
		assert.equal(describedAs('Extended and improved version of ShaguPlates.', 'ShaguPlates'), 'version');
		assert.equal(describedAs('ShaguPlates, but restyled', 'ShaguPlates'), 'version');
		assert.equal(describedAs('FuBar plugin for Possessions', 'FuBar'), 'extension');
		assert.equal(describedAs('Needs C++ (x86) [now]', 'C++ (x86) [now]'), 'extension');
		assert.equal(describedAs('Looks like TWThreat but reads threat itself', 'TWThreat'), undefined);
		assert.equal(describedAs('Shows a map.', 'FlightMap'), undefined);
	});
});
