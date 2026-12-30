import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkLabel } from '../../src/lib/link-label.ts';

test('download links read as owner/repository and site', () => {
	for (const [url, name, host] of [
		['https://github.com/TrangOul/FlightMap', 'TrangOul/FlightMap', 'GitHub'],
		['https://www.github.com/a/Bags.git', 'a/Bags', 'GitHub'],
		['https://github.com/a/Pack/tree/main/My%20Addon', 'a/Pack/My Addon', 'GitHub'],
		['https://github.com/a/Bags/tree/vanilla', 'a/Bags (vanilla)', 'GitHub'],
		['https://gitlab.com/group/sub/Bags', 'group/sub/Bags', 'GitLab'],
		['https://gitlab.com/a/Pack/-/tree/main/Bags', 'a/Pack/Bags', 'GitLab'],
		['https://codeberg.org/a/Bags/src/branch/vanilla', 'a/Bags (vanilla)', 'Codeberg'],
		['https://gitea.com/a/Bags', 'a/Bags', 'Gitea'],
		['https://octowow.st/git/a/Bags', 'a/Bags', 'OctoWoW'],
		// Nothing to shorten: the address itself is the name.
		['https://octowow.st/addon', 'octowow.st/addon', 'OctoWoW'],
		['https://example.org/files/Bags.zip', 'example.org/files/Bags.zip', 'example.org']
	]) assert.deepEqual(linkLabel(url), { name, host }, url);
});
