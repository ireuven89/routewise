// What search engines and link previews are told about each address. scripts/prerender.mjs
// writes it into the served HTML; PageTitle keeps the browser tab in step while navigating.
export const SITE_URL = 'https://www.routewisehq.com';

// Pages meant to be found. meta: translation key. body: what the served HTML shows before the
// app has loaded:
//   'live'   the page; it only has links, which work without the app
//   'inert'  the page, but nothing can be clicked or typed until the app takes over
//   none     only the title and description. Never show a login form early: submitted before the
//            app is ready, the browser itself would send it and put the password in the address.
export const PUBLIC_PAGES = [
    { path: '/', file: 'index.html', meta: 'home', body: 'live', sitemap: true },
    { path: '/find-service', file: 'find-service.html', meta: 'findService', body: 'inert', sitemap: true },
    { path: '/register', file: 'register.html', meta: 'register', sitemap: true },
    { path: '/login', file: 'login.html', meta: 'login', sitemap: false },
];

// Private pages and their titles. Each needs a rewrite and a noindex header in vercel.json.
export const PRIVATE_PAGES = {
    '/dashboard': 'nav.dashboard',
    '/jobs': 'nav.jobs',
    '/customers': 'nav.customers',
    '/technicians': 'nav.technicians',
    '/settings': 'nav.settings',
    '/leads': 'nav.leads',
    '/payments': 'nav.payments',
    '/admin': 'nav.admin',
    '/find-service/requests/:token': 'meta.request',
};

export const pageTitle = (pathname, t) => {
    const path = pathname.replace(/\/+$/, '') || '/';
    const page = PUBLIC_PAGES.find((p) => p.path === path);
    if (page) return t(`meta.${page.meta}.title`);
    const key = path.startsWith('/find-service/requests/') ? 'meta.request' : PRIVATE_PAGES[path];
    return `${t(key || 'meta.notFound')} | RouteWise`;
};
