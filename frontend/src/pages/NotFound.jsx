import { Link } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { buttonClass } from '../components/ui';

const NotFound = () => {
    const { t } = useLanguage();
    return (
        <main className="min-h-screen bg-gray-50 flex flex-col items-center justify-center px-4 text-center">
            <h1 className="text-2xl font-bold text-gray-900">{t('notFound.title')}</h1>
            <p className="mt-2 text-gray-600">{t('notFound.text')}</p>
            <Link to="/" className={buttonClass('primary', 'md', 'mt-6')}>{t('notFound.home')}</Link>
        </main>
    );
};

export default NotFound;
