import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { pageTitle } from '../seo';

// Keeps the browser tab's title in step with the page and the language.
const PageTitle = () => {
    const { pathname } = useLocation();
    const { t } = useLanguage();
    useEffect(() => { document.title = pageTitle(pathname, t); }, [pathname, t]);
    return null;
};

export default PageTitle;
