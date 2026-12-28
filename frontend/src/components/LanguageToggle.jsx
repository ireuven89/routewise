import { FaGlobe } from 'react-icons/fa';
import { useLanguage } from '../context/LanguageContext';
import cx from './ui/cx';

// Switches between Hebrew and English; labelled in the language it switches to.
const LanguageToggle = ({ inverted = false, className }) => {
    const { language, toggleLanguage } = useLanguage();
    const next = language === 'he' ? { code: 'en', name: 'English' } : { code: 'he', name: 'עברית' };
    return (
        <button
            type="button"
            onClick={toggleLanguage}
            lang={next.code}
            className={cx(
                'inline-flex items-center gap-1.5 h-11 sm:h-10 px-2.5 rounded-lg text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2',
                inverted
                    ? 'text-white/90 hover:text-white hover:bg-white/10 focus-visible:ring-white'
                    : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100 focus-visible:ring-brand-500',
                className,
            )}
        >
            <FaGlobe className="w-3.5 h-3.5" aria-hidden="true" />
            {next.name}
        </button>
    );
};

export default LanguageToggle;
