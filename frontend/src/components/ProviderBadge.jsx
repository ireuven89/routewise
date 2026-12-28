import { FiCheckCircle } from 'react-icons/fi';
import { useLanguage } from '../context/LanguageContext';
import { Badge } from './ui';

const LABELS = { licensed: 'credentials.badge.licensed', certified: 'credentials.badge.certified' };

// Shown to customers next to a provider whose documents RouteWise approved.
const ProviderBadge = ({ badge, className }) => {
    const { t } = useLanguage();
    if (!LABELS[badge]) return null;
    return (
        <Badge tone="success" className={className}>
            <FiCheckCircle className="w-3 h-3" aria-hidden="true" />
            {t(LABELS[badge])}
        </Badge>
    );
};

export default ProviderBadge;
