import cx from './cx';

// What to show when a list is empty: an icon, what happened, and what to do next.
const EmptyState = ({ icon: Icon, title, hint, action, className }) => (
    <div className={cx('px-6 py-12 text-center', className)}>
        {Icon && (
            <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <Icon className="w-6 h-6 text-gray-500" aria-hidden="true" />
            </div>
        )}
        <p className="text-sm font-semibold text-gray-700">{title}</p>
        {hint && <p className="text-sm text-gray-500 mt-1 max-w-sm mx-auto">{hint}</p>}
        {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
);

export default EmptyState;
