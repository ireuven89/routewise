import { COUNTRY_CODES } from '../../utils/phone';
import cx from './cx';

const base = 'h-11 rounded-xl border bg-white text-base sm:text-sm placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500';

// Country code + local number, laid out left-to-right in both languages the way a phone
// number is written. Used for customers, technicians and sign-up.
const PhoneInput = ({
    id, countryCode, number, onCountryChange, onNumberChange, invalid, countryLabel,
    placeholder, name = 'phoneNumber', required, 'aria-describedby': describedBy,
}) => (
    <div className="flex gap-2" dir="ltr">
        <select
            aria-label={countryLabel}
            value={countryCode}
            onChange={(e) => onCountryChange(e.target.value)}
            className={cx(base, 'px-2 bg-gray-50 w-[6.5rem] flex-shrink-0', invalid ? 'border-danger' : 'border-gray-300')}
        >
            {COUNTRY_CODES.map((c) => (
                <option key={c.code} value={c.code}>{c.flag} {c.code}</option>
            ))}
        </select>
        <input
            id={id}
            type="tel"
            name={name}
            inputMode="tel"
            autoComplete="tel-national"
            value={number}
            onChange={(e) => onNumberChange(e.target.value)}
            placeholder={placeholder}
            required={required}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className={cx(base, 'flex-1 min-w-0 px-3 text-start tabular-nums', invalid ? 'border-danger' : 'border-gray-300')}
        />
    </div>
);

export default PhoneInput;
