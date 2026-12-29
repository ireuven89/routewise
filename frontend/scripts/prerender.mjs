// After `react-scripts build`: writes the public pages' real HTML, so search engines, link
// previews and AI crawlers that don't run JavaScript see each page's title and text. In the
// browser React then draws the same page over it.
//
//   index.html, find-service.html, ...  one per public page, in Hebrew (the default language)
//   app.html                            empty shell for private pages, marked noindex
//   404.html                            unknown addresses (Vercel answers them with status 404)
//   sitemap.xml
import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, process.env.BUILD_PATH || 'build');
const bundle = path.join(out, '.prerender.cjs');

// Pages read the saved language while rendering; there is none here, so they use Hebrew.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

await build({
    entryPoints: [path.join(root, 'src/prerender.jsx')],
    outfile: bundle,
    bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'error',
    loader: { '.js': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"' },
});
const { renderPage, he, PUBLIC_PAGES, SITE_URL } = (await import(pathToFileURL(bundle).href)).default;
await rm(bundle);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const template = await readFile(path.join(out, 'index.html'), 'utf8');

const fill = (html, pattern, value) => {
    if (!pattern.test(html)) throw new Error(`prerender: ${pattern} not found in index.html`);
    return html.replace(pattern, () => value);
};
const page = ({ title, head, body = '' }) => {
    let html = fill(template, /<title>.*?<\/title>/s, `<title>${esc(title)}</title>${head}`);
    html = fill(html, /<meta name="description"[^>]*>/, '');
    return fill(html, /<div id="root"><\/div>/, `<div id="root">${body}</div>`);
};

// Don't flash Hebrew at someone who chose English, or the home page at a signed-in business.
const clear = "<script>try{if(localStorage.getItem('language')==='en'||(location.pathname==='/'&&localStorage.getItem('token')))document.getElementById('root').textContent=''}catch(e){}</script>";

const organization = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
        { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: 'RouteWise', url: `${SITE_URL}/`, logo: `${SITE_URL}/logo512.png` },
        { '@type': 'WebSite', name: 'RouteWise', url: `${SITE_URL}/`, inLanguage: ['he', 'en'], publisher: { '@id': `${SITE_URL}/#organization` } },
    ],
});

for (const p of PUBLIC_PAGES) {
    const { title, description } = he.meta[p.meta];
    const url = SITE_URL + p.path;
    const head = [
        `<meta name="description" content="${esc(description)}"/>`,
        `<link rel="canonical" href="${url}"/>`,
        '<meta property="og:type" content="website"/>',
        '<meta property="og:site_name" content="RouteWise"/>',
        '<meta property="og:locale" content="he_IL"/>',
        `<meta property="og:title" content="${esc(title)}"/>`,
        `<meta property="og:description" content="${esc(description)}"/>`,
        `<meta property="og:url" content="${url}"/>`,
        `<meta property="og:image" content="${SITE_URL}/og-image.png"/>`,
        '<meta property="og:image:width" content="1200"/>',
        '<meta property="og:image:height" content="630"/>',
        '<meta name="twitter:card" content="summary_large_image"/>',
        p.path === '/' ? `<script type="application/ld+json">${organization}</script>` : '',
    ].join('');
    const content = p.body ? renderPage(p.path) : '';
    const html = page({ title, head, body: p.body === 'inert' ? `<div inert>${content}</div>` : content });
    await writeFile(path.join(out, p.file), html.replace('</body>', `${clear}</body>`));
}

const noindex = '<meta name="robots" content="noindex"/>';
await writeFile(path.join(out, 'app.html'), page({ title: 'RouteWise', head: noindex }));
await writeFile(path.join(out, '404.html'), page({
    title: `${he.meta.notFound} | RouteWise`, head: noindex, body: renderPage('/404'),
}).replace('</body>', `${clear}</body>`));

const urls = PUBLIC_PAGES.filter((p) => p.sitemap).map((p) => `  <url><loc>${SITE_URL}${p.path}</loc></url>`).join('\n');
await writeFile(path.join(out, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
console.log(`Prerendered ${PUBLIC_PAGES.map((p) => p.path).join(' ')}`);
