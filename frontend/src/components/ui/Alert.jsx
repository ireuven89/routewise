import { FiAlertCircle, FiCheckCircle, FiInfo } from 'react-icons/fi';
import cx from './cx';

const TONES = {
    danger: { box: 'bg-danger-50 border-danger-100 text-danger-700', icon: FiAlertCircle },
    success: { box: 'bg-success-50 border-success-100 text-success-700', icon: FiCheckCircle },
    info: { box: 'bg-brand-50 border-brand-100 text-brand-700', icon: FiInfo },
};

// An inline message inside a page or form: what happened, and optionally what to do about it.
const Alert = ({ tone = 'danger', action, className, children, ...rest }) => {
    const { box, icon: Icon } = TONES[tone] || TONES.danger;
    return (
        <div role={tone === 'danger' ? 'alert' : 'status'}
            className={cx('flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium', box, className)} {...rest}>
            <Icon className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">{children}</div>
            {action}
        </div>
    );
};

export default Alert;
