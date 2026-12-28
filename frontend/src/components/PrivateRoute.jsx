import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

const PrivateRoute = ({ children }) => {
    const { user, loading } = useAuth();
    const { t } = useLanguage();

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-screen bg-gray-50" role="status">
                <span className="w-8 h-8 rounded-full border-4 border-brand-200 border-e-brand animate-spin" aria-hidden="true" />
                <span className="sr-only">{t('common.loading')}</span>
            </div>
        );
    }

    return user ? children : <Navigate to="/login" />;
};

export default PrivateRoute;
