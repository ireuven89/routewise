import Navbar from './Navbar';
import { useLanguage } from '../context/LanguageContext';

const Layout = ({ children }) => {
    const { t } = useLanguage();
    return (
        <div className="min-h-screen bg-gray-50">
            <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:top-2 focus:start-2 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-brand focus:shadow-lg">
                {t('common.skipToContent')}
            </a>
            <Navbar />
            {/* Bottom padding clears the phone tab bar. */}
            <main id="main" tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-12 focus:outline-none">
                {children}
            </main>
        </div>
    );
};

export default Layout;
