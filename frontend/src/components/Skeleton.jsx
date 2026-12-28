import { useLanguage } from '../context/LanguageContext';
import { Card } from './ui';

export const Skeleton = ({ className = '', variant = 'rectangular' }) => {
    const variantClasses = {
        rectangular: 'rounded',
        circular: 'rounded-full',
        text: 'rounded h-4',
    };
    return <div className={`animate-pulse bg-gray-200 ${variantClasses[variant]} ${className}`} />;
};

export const StatCardSkeleton = () => (
    <Card>
        <Skeleton className="h-8 w-16 mb-2" />
        <Skeleton className="h-4 w-24" />
    </Card>
);

export const CardSkeleton = () => (
    <Card>
        <Skeleton className="h-6 w-48 max-w-full mb-4" />
        <div className="space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-4/6" />
        </div>
    </Card>
);

// Placeholder rows for a list that is loading; screen readers hear `label`.
export const ListSkeleton = ({ rows = 4, label }) => {
    const { t } = useLanguage();
    return (
        <Card padded={false} role="status">
            <span className="sr-only">{label || t('common.loading')}</span>
            {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex items-center gap-4 px-4 sm:px-6 py-4 border-b border-gray-100 last:border-0" aria-hidden="true">
                    <Skeleton variant="circular" className="w-10 h-10 flex-shrink-0" />
                    <div className="flex-1 space-y-2">
                        <Skeleton className="h-4 w-40 max-w-full" />
                        <Skeleton className="h-3 w-56 max-w-full" />
                    </div>
                </div>
            ))}
        </Card>
    );
};
