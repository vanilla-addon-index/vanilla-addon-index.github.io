import { forgePlace } from './forges.ts';
import { githubPlace } from './links.ts';

const HOST_LABELS: Record<string, string> = {
	'github.com': 'GitHub',
	'gitlab.com': 'GitLab',
	'codeberg.org': 'Codeberg',
	'gitea.com': 'Gitea',
	'octowow.st': 'OctoWoW'
};

/**
 * A download link as it is read at a glance: "owner/repository" and the site it is on.
 * The folder a link points to, or else its branch, stays in the name, since one
 * repository can hold several addons. A link of any other shape keeps its address.
 */
export function linkLabel(url: string): { name: string; host: string } {
	const address = url.trim().replace(/^https?:\/\/(?:www\.)?/i, '');
	const site = address.split(/[/?#]/)[0].toLowerCase();
	const host = HOST_LABELS[site] ?? site;
	const github = githubPlace(url);
	const place = github ? { ...github, project: `${github.owner}/${github.name}` } : forgePlace(url);
	if (!place) return { name: address.replace(/\/+$/, ''), host };
	const name = place.path ? `${place.project}/${place.path}` : place.ref ? `${place.project} (${place.ref})` : place.project;
	return { name, host };
}
