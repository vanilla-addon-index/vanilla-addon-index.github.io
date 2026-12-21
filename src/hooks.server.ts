import type { Handle } from '@sveltejs/kit/hooks';
import { PUBLIC_ADDON_COLUMNS, SITE_NAME, SITE_URL } from '#lib/config.ts';
import { ABOUT_DESCRIPTION, ABOUT_TITLE, HOME_DESCRIPTION, HOME_TITLE, HOME_PREVIEW_TITLE, addonDescription, addonKind, addonTitle } from '#lib/seo.ts';
import { readSnapshot } from '#lib/snapshot.server.ts';
import { entryPath } from '#lib/entry-path.ts';
import type { Addon } from '#lib/types.ts';
import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import narrowRegular from '@fontsource/pt-sans-narrow/files/pt-sans-narrow-latin-400-normal.woff2?url';
import narrowBold from '@fontsource/pt-sans-narrow/files/pt-sans-narrow-latin-700-normal.woff2?url';

// Runs at build time only, while the pages are written out. The site draws itself in the
// browser, so without this every page would reach search engines and link previews empty.

const addons = readSnapshot();
// By its address, and by the addresses of addons merged into it. The page written for an
// old address describes the addon as it is now and names its current address as the
// canonical one, so a search engine moves over instead of dropping the link.
const bySlug = new Map(addons.flatMap((addon) => [...(addon.aliases ?? []), addon.slug].map((slug) => [slug, addon])));

// Pages that are of no use in search results.
const PRIVATE = /^\/(admin|login|account|submit)(\/|$)/;

const esc = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Meta = { title: string; description: string; path: string; previewTitle?: string };

// The title and description for search results, and the og: tags that chat apps read to
// show a preview of a pasted link.
function head({ title, description, path, previewTitle = title }: Meta) {
	const url = SITE_URL + path;
	// A wide sharing image keeps the site mark inside both landscape and square crops.
	const image = `${SITE_URL}/share-logo-v2.png`;
	return [
		`<title>${esc(title)}</title>`,
		`<meta name="description" content="${esc(description)}">`,
		`<link rel="canonical" href="${esc(url)}">`,
		`<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
		`<meta property="og:type" content="website">`,
		`<meta property="og:title" content="${esc(previewTitle)}">`,
		`<meta property="og:description" content="${esc(description)}">`,
		`<meta property="og:url" content="${esc(url)}">`,
		`<meta property="og:image" content="${esc(image)}">`,
		`<meta property="og:image:type" content="image/png">`,
		`<meta property="og:image:width" content="1730">`,
		`<meta property="og:image:height" content="909">`,
		`<meta property="og:image:alt" content="${esc(SITE_NAME)} logo">`,
		`<meta name="twitter:title" content="${esc(previewTitle)}">`,
		`<meta name="twitter:description" content="${esc(description)}">`,
		`<meta name="twitter:image" content="${esc(image)}">`,
		`<meta name="twitter:image:alt" content="${esc(SITE_NAME)} logo">`,
		`<meta name="twitter:card" content="summary">`
	].join('');
}

// The content itself, for readers that do not run scripts. Everyone else gets the real page.
const noscript = (html: string) => `<noscript><main class="mx-auto max-w-6xl px-4 py-5">${html}</main></noscript>`;
const publicColumns = new Set([...PUBLIC_ADDON_COLUMNS.split(','), 'published_mirrors']);

function addonPage(addon: Addon) {
	const links = (addon.versions ?? (addon.repo_url ? [{ url: addon.repo_url }] : []))
		.map((v) => `<li><a href="${esc(v.url)}" rel="nofollow">${esc(v.url)}</a>${v.note ? ` ${esc(v.note)}` : ''}</li>`)
		.join('');
	const mirrors = (addon.published_mirrors ?? [])
		.map((mirror) => `<li><a href="${esc(mirror.url)}" rel="nofollow">${esc(mirror.url)}</a> (mirror)</li>`)
		.join('');
	return {
		head: head({
			title: addonTitle(addon),
			description: addonDescription(addon),
			path: entryPath(addon),
			previewTitle: `${addon.name} – ${addonKind(addon)}`
		}),
		body: `<template id="published-addon">${esc(JSON.stringify(
			Object.fromEntries(Object.entries(addon).filter(([key]) => publicColumns.has(key)))
		))}</template>` + noscript(
			`<h1>${esc(addon.name)}</h1>` +
				`<p>${esc(addon.category)} ${addon.entry_type === 'forever' ? 'addon for the OctoWoW Forever client' : 'addon for World of Warcraft 1.12.1'}${addon.author ? ` by ${esc(addon.author)}` : ''}</p>` +
				(addon.description ? `<p style="white-space: pre-line">${esc(addon.description)}</p>` : '') +
				`<ul>${links}${mirrors}</ul>` +
				`<p><a href="/">All addons</a></p>`
		)
	};
}

function homePage() {
	const list = addons
		.map((a) => `<li><a href="${esc(entryPath(a))}">${esc(a.name)}</a></li>`)
		.join('');
	return {
		head: head({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: '/', previewTitle: HOME_PREVIEW_TITLE }),
		body: noscript(`<h1>${esc(SITE_NAME)}</h1><p>${esc(HOME_DESCRIPTION)}</p><ul>${list}</ul>`)
	};
}

function describe(path: string, slug: string | undefined) {
	const addon = slug === undefined ? undefined : bySlug.get(slug);
	if (addon) return addonPage(addon);
	if (path === '/') return homePage();
	if (path === '/about') return { head: head({ title: ABOUT_TITLE, description: ABOUT_DESCRIPTION, path }), body: '' };
	// Everything else, the fallback page for unknown addresses included.
	return {
		head: `<title>${esc(SITE_NAME)}</title>${PRIVATE.test(path) ? '<meta name="robots" content="noindex">' : ''}`,
		body: ''
	};
}

// Fetch the fonts used by the controls and catalogue text early. The @font-face
// unicode ranges let the browser request the other Inter subsets when it needs them.
const fontPreloads = [narrowRegular, narrowBold, interLatin]
	.map((href) => `<link rel="preload" href="${esc(href)}" as="font" type="font/woff2" crossorigin="anonymous">`)
	.join('');

export const handle: Handle = ({ event, resolve }) => {
	const page = describe(event.url.pathname, event.params.slug);
	return resolve(event, {
		preload: ({ type }) => type === 'js' || type === 'css',
		transformPageChunk: ({ html }) =>
			html.replace('</head>', () => `${page.head}${fontPreloads}</head>`)
				.replace(/<body[^>]*>/, (body) => body + page.body)
	});
};
