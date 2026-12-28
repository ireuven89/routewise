import { formatIsraeliPhone, telHref } from '../../utils/phone';
import cx from './cx';

// A phone number that reads left-to-right inside Hebrew text, formatted the Israeli way
// (050-111-2233). With `link` it is a tap-to-call link.
const Phone = ({ value, link = false, className }) => {
    if (!value) return null;
    const text = <bdi dir="ltr" className="tabular-nums">{formatIsraeliPhone(value)}</bdi>;
    if (!link) return <span className={className}>{text}</span>;
    return (
        <a href={telHref(value)} className={cx('hover:underline', className)}>
            {text}
        </a>
    );
};

export default Phone;
