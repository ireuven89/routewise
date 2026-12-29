import { Link } from 'react-router-dom';
import { FiDroplet, FiWind, FiZap } from 'react-icons/fi';
import { useLanguage } from '../context/LanguageContext';
import PublicHeader from '../components/PublicHeader';
import { buttonClass } from '../components/ui';

const SERVICES = [
    { value: 'electrical', icon: FiZap },
    { value: 'plumbing', icon: FiDroplet },
    { value: 'hvac', icon: FiWind },
];
const STEPS = ['describe', 'offers', 'choose'];

// The public front door, for customers first. Signed-in businesses go straight to their
// dashboard (see App.js).
const Home = () => {
    const { t } = useLanguage();
    return (
        <div className="min-h-screen bg-gray-50 flex flex-col">
            <div className="bg-gradient-to-b from-brand to-brand-500 pb-14 sm:pb-20">
                <PublicHeader>
                    <Link to="/login" className="inline-flex items-center h-11 sm:h-10 px-2.5 rounded-lg text-sm font-medium text-white/90 hover:text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                        {t('findService.forProviders')}
                    </Link>
                </PublicHeader>
                <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 sm:pt-14 text-center">
                    <h1 className="text-3xl sm:text-5xl font-bold text-white leading-tight">{t('home.title')}</h1>
                    <p className="text-base sm:text-xl text-white/90 mt-4">{t('home.subtitle')}</p>
                    <Link to="/find-service" className={buttonClass('accent', 'lg', 'mt-8 w-full sm:w-auto sm:px-10')}>{t('home.cta')}</Link>
                    <p className="mt-3 text-sm text-white/90">{t('home.free')}</p>
                </div>
            </div>

            <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-14">
                <section>
                    <h2 className="text-2xl font-bold text-gray-900 text-center">{t('home.servicesTitle')}</h2>
                    <ul className="mt-6 grid sm:grid-cols-3 gap-4">
                        {SERVICES.map(({ value, icon: Icon }) => (
                            <li key={value}>
                                <Link to={`/find-service?service=${value}`}
                                    className="flex h-full gap-4 bg-white rounded-2xl border border-gray-100 shadow-sm p-5 hover:border-brand-200 hover:shadow-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                                    <Icon className="w-7 h-7 text-brand flex-shrink-0" aria-hidden="true" />
                                    <span>
                                        <span className="block font-semibold text-gray-900">{t(`home.services.${value}.name`)}</span>
                                        <span className="block mt-1 text-sm text-gray-600">{t(`home.services.${value}.examples`)}</span>
                                    </span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                </section>

                <section>
                    <h2 className="text-2xl font-bold text-gray-900 text-center">{t('home.howTitle')}</h2>
                    <ol className="mt-6 grid sm:grid-cols-3 gap-6">
                        {STEPS.map((step, i) => (
                            <li key={step} className="flex sm:flex-col sm:items-center sm:text-center gap-4">
                                <span aria-hidden="true" className="w-10 h-10 flex-shrink-0 rounded-full bg-brand text-white font-bold flex items-center justify-center">{i + 1}</span>
                                <span>
                                    <span className="block font-semibold text-gray-900">{t(`home.steps.${step}.title`)}</span>
                                    <span className="block mt-1 text-sm text-gray-600">{t(`home.steps.${step}.text`)}</span>
                                </span>
                            </li>
                        ))}
                    </ol>
                </section>

                <section className="bg-brand-50 rounded-2xl p-6 sm:p-8 sm:flex items-center justify-between gap-8">
                    <div>
                        <h2 className="text-xl font-bold text-gray-900">{t('home.businessTitle')}</h2>
                        <p className="mt-2 text-gray-700">{t('home.businessText')}</p>
                    </div>
                    <Link to="/register" className={buttonClass('primary', 'lg', 'mt-5 sm:mt-0 w-full sm:w-auto')}>{t('home.businessCta')}</Link>
                </section>
            </main>

            <footer className="border-t border-gray-200 py-6 px-4 text-center text-sm text-gray-600">{t('footer.copyright')}</footer>
        </div>
    );
};

export default Home;
