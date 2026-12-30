import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { loadSongs } from '../lib/musicSongs';

const SITE = 'https://donttalk.pages.dev';

/**
 * Canonical, indexable routes only.
 *
 * Cloudflare Pages serves directory routes at a trailing slash, so every
 * non-root URL below is the final 200 URL rather than a 308 or legacy .html
 * address. Legacy duplicates, internal pages (/ingest/, /report/), offline
 * and demo variants are deliberately omitted. Blog posts and song pages are
 * read from their build-time sources so this sitemap does not go stale when
 * content is added.
 */
const STATIC_ROUTES: Array<[string, number]> = [
    ['/', 1.0],
    ['/about/', 0.9],
    ['/works/', 0.9],
    ['/thesis/', 0.8],
    ['/firmware/', 0.7],
    ['/cnc-plotter/', 0.7],
    ['/nano130-lab/', 0.6],
    ['/blog/', 0.7],
    ['/bio-lab/', 0.8],
    ['/bio-lab/academic/', 0.6],
    ['/markets/', 0.7],
    ['/markets/backtest/', 0.5],
    ['/boards/', 0.5],
    ['/life/', 0.6],
    ['/firmware/gearbox/', 0.6],
    ['/fpga-cheatsheet/', 0.5],
    ['/dub-night/', 0.6],
    ['/games/balloon-51/', 0.5],
    ['/games/classroom-sim/', 0.5],
    ['/games/drink-shop/', 0.5],
    ['/games/finger-run/', 0.5],
    ['/games/handheld-51/', 0.6],
    ['/games/last-elevator/', 0.5],
    ['/games/papercraft-town/', 0.5],
    ['/games/song-guess/', 0.6],
    ['/games/taipei-rush/', 0.6],
    ['/games/taiwan-civ/', 0.5],
    ['/music/', 0.8],
    ['/music/songs/', 0.7],
    ['/games/', 0.8],
    ['/3d-mascot/', 0.7],
    ['/3d-gallery/', 0.7],
    ['/stock-app/', 0.7],
    ['/diving/', 0.7],
    ['/facility-survival/', 0.7],
    ['/facility-world/', 0.5],
    ['/facility-review/', 0.5],
    ['/games/farm/', 0.6],
    ['/games/inkwild/', 0.6],
    ['/games/little-town/', 0.6],
    ['/games/kitchen/', 0.6],
    ['/games/confinement-escape/', 0.6],
    ['/games/lockdown-survival/', 0.6],
    ['/games/avalon/', 0.5],
    ['/games/werewolf/', 0.5],
    ['/games/tea-house/', 0.5],
    ['/games/torii-walk/', 0.5],
    ['/privacy/', 0.3],
    ['/terms/', 0.3],
];

const escapeXml = (value: string) => value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

export const GET: APIRoute = async () => {
    const posts = await getCollection('blog', (post) => !post.data.draft);
    const routes: Array<[string, number]> = [
        ...STATIC_ROUTES,
        ...posts.map((post): [string, number] => [`/blog/${post.id}/`, 0.6]),
        ...loadSongs().map((song): [string, number] => [`/music/songs/${song.slug}/`, 0.5]),
    ];

    // Keep the first (highest-priority, curated) occurrence if a generated
    // route ever overlaps a static one.
    const unique = new Map<string, number>();
    for (const [path, priority] of routes) {
        if (!unique.has(path)) unique.set(path, priority);
    }

    const urls = [...unique.entries()].map(([path, priority]) => {
        const loc = escapeXml(new URL(path, SITE).toString());
        return `  <url><loc>${loc}</loc><priority>${priority.toFixed(1)}</priority></url>`;
    });

    const body = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urls,
        '</urlset>',
        '',
    ].join('\n');

    return new Response(body, {
        headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    });
};
