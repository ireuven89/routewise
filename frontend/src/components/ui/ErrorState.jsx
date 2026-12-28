import { FiAlertCircle } from 'react-icons/fi';
import { useLanguage } from '../../context/LanguageContext';
import Button from './Button';
import EmptyState from './EmptyState';

// Shown instead of a list that failed to load, so a failure never looks like "no data".
const ErrorState = ({ title, onRetry }) => {
    const { t } = useLanguage();
    return (
        <div role="alert">
            <EmptyState icon={FiAlertCircle} title={title || t('common.loadFailed')} hint={t('common.loadFailedHint')}
                action={onRetry && <Button variant="secondary" onClick={onRetry}>{t('common.retry')}</Button>} />
        </div>
    );
};

export default ErrorState;
