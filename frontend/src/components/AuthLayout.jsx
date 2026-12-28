import { FaCalendarAlt } from 'react-icons/fa';
import { useLanguage } from '../context/LanguageContext';
import LanguageToggle from './LanguageToggle';

// The signed-out shell shared by Login and Register: brand, title, form card, language.
const AuthLayout = ({ title, subtitle, children }) => {
    const { t } = useLanguage();
    return (
        <div className="min-h-screen bg-gradient-to-br from-brand to-brand-700 flex flex-col items-center sm:justify-center px-4 py-6 sm:py-10">
            <div className="w-full max-w-md">
                <div className="flex items-center justify-between mb-5">
                    <span className="flex items-center gap-2.5 text-white text-2xl font-bold" dir="ltr">
                        <span className="bg-white w-10 h-10 rounded-xl flex items-center justify-center">
                            <FaCalendarAlt className="w-5 h-5 text-brand" aria-hidden="true" />
                        </span>
                        RouteWise
                    </span>
                    <LanguageToggle inverted />
                </div>
                <main className="bg-white rounded-2xl shadow-xl p-6 sm:p-8">
                    <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
                    <p className="text-gray-600 mt-1 mb-6">{subtitle}</p>
                    {children}
                </main>
                <p className="text-center text-sm text-white/80 mt-6">{t('footer.copyright')}</p>
            </div>
        </div>
    );
};

export default AuthLayout;
