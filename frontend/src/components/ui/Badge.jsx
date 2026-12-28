import cx from './cx';

const TONES = {
    gray: 'bg-gray-100 text-gray-700',
    brand: 'bg-brand-50 text-brand-700',
    info: 'bg-blue-50 text-blue-700',
    success: 'bg-success-50 text-success-700',
    warning: 'bg-amber-50 text-amber-800',
    danger: 'bg-danger-50 text-danger-700',
    accent: 'bg-accent-50 text-accent-700',
    indigo: 'bg-indigo-50 text-indigo-700',
};

const Badge = ({ tone = 'gray', className, children, ...rest }) => (
    <span
        className={cx('inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap', TONES[tone] || TONES.gray, className)}
        {...rest}
    >
        {children}
    </span>
);

const JOB_STATUS = {
    scheduled: { tone: 'info', key: 'status.scheduled' },
    in_progress: { tone: 'warning', key: 'status.inProgress' },
    completed: { tone: 'success', key: 'status.completed' },
    cancelled: { tone: 'danger', key: 'status.cancelled' },
};

// A job's status as a colored chip with its translated name.
export const StatusChip = ({ status, t, className }) => {
    const cfg = JOB_STATUS[status];
    return (
        <Badge tone={cfg?.tone || 'gray'} className={className}>
            {cfg ? t(cfg.key) : status}
        </Badge>
    );
};

export default Badge;
