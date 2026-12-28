// Israel first: almost every number the app sees is Israeli.
export const COUNTRY_CODES = [
    { code: '+972', country: 'Israel', flag: '🇮🇱' },
    { code: '+1', country: 'US/Canada', flag: '🇺🇸' },
    { code: '+44', country: 'UK', flag: '🇬🇧' },
    { code: '+61', country: 'Australia', flag: '🇦🇺' },
    { code: '+91', country: 'India', flag: '🇮🇳' },
    { code: '+49', country: 'Germany', flag: '🇩🇪' },
    { code: '+33', country: 'France', flag: '🇫🇷' },
    { code: '+52', country: 'Mexico', flag: '🇲🇽' },
];

export const DEFAULT_COUNTRY_CODE = '+972';

// "+972" + "050-123-4567" -> "+972501234567" (drops spaces, dashes and the local leading 0).
export const formatPhone = (countryCode, phoneNumber) => {
    const cleaned = String(phoneNumber || '').replace(/[^\d]/g, '').replace(/^0/, '');
    return countryCode + cleaned;
};

// "+972501234567" -> { countryCode: '+972', phoneNumber: '0501234567' }; a number with no
// known country code is treated as Israeli.
export const splitPhone = (fullPhone) => {
    if (!fullPhone) return { countryCode: DEFAULT_COUNTRY_CODE, phoneNumber: '' };
    const match = COUNTRY_CODES.find((c) => fullPhone.startsWith(c.code));
    if (match) {
        const rest = fullPhone.slice(match.code.length);
        return { countryCode: match.code, phoneNumber: match.code === '+972' && rest && !rest.startsWith('0') ? `0${rest}` : rest };
    }
    return { countryCode: DEFAULT_COUNTRY_CODE, phoneNumber: fullPhone };
};

// Israeli numbers the way people write them: +972501112233 / 0501112233 -> 050-111-2233,
// landlines 031234567 -> 03-123-4567. Anything else (foreign, partial) comes back as given.
export const formatIsraeliPhone = (raw) => {
    if (!raw) return '';
    const value = String(raw).trim();
    const digits = value.replace(/[^\d]/g, '');
    let local = null;
    if (/^\+?972/.test(value.replace(/[\s-]/g, '')) && digits.startsWith('972')) {
        local = `0${digits.slice(3).replace(/^0/, '')}`;
    } else if (digits.startsWith('0') && !value.startsWith('+')) {
        local = digits;
    }
    if (!local) return value;
    if (local.length === 10 && /^0[57]/.test(local)) {
        return `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`;
    }
    if (local.length === 9 && /^0[2-489]/.test(local)) {
        return `${local.slice(0, 2)}-${local.slice(2, 5)}-${local.slice(5)}`;
    }
    return value;
};

// tel: link target: digits and a leading + only.
export const telHref = (raw) => `tel:${String(raw || '').replace(/[^\d+]/g, '')}`;
