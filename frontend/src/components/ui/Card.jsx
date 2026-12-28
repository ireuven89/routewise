import cx from './cx';

const Card = ({ as: Tag = 'div', padded = true, className, children, ...rest }) => (
    <Tag className={cx('bg-white rounded-2xl border border-gray-200/70 shadow-sm', padded && 'p-5 sm:p-6', className)} {...rest}>
        {children}
    </Tag>
);

// Card title row: heading on the start side, an optional action on the end side.
export const CardHeader = ({ title, subtitle, icon: Icon, action, className }) => (
    <div className={cx('flex items-start justify-between gap-3', className)}>
        <div className="flex items-center gap-3 min-w-0">
            {Icon && (
                <span className="w-8 h-8 rounded-full bg-brand-50 text-brand flex items-center justify-center flex-shrink-0">
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
            )}
            <div className="min-w-0">
                <h2 className="text-base font-semibold text-gray-900">{title}</h2>
                {subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}
            </div>
        </div>
        {action}
    </div>
);

export default Card;
