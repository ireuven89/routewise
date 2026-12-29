// Runs at build time only (scripts/prerender.mjs), never in the browser.
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { LanguageProvider } from './context/LanguageContext';
import FindService from './pages/FindService';
import Home from './pages/Home';
import NotFound from './pages/NotFound';
import { FeedbackProvider } from './components/ui';
import he from './translations/he';

export { PRIVATE_PAGES, PUBLIC_PAGES, SITE_URL } from './seo';
export { he };

const PAGES = { '/': Home, '/find-service': FindService };

export const renderPage = (path) => {
    const Page = PAGES[path] || NotFound;
    return renderToString(
        <StaticRouter location={path}>
            <LanguageProvider><FeedbackProvider><Page /></FeedbackProvider></LanguageProvider>
        </StaticRouter>,
    );
};
