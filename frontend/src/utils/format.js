// Locale helpers: one way to show money, dates and times everywhere.
// Dates are dd/MM/yyyy and times are 24-hour in both languages (that's how Israelis read them).
import { addDays, format, isSameDay, isValid } from 'date-fns';
import { formatAgorot } from './money';

const toDate = (value) => {
    if (value == null || value === '') return null;
    const d = value instanceof Date ? value : new Date(value);
    return isValid(d) ? d : null;
};

export const localeFor = (language) => (language === 'en' ? 'en-IL' : 'he-IL');

// formatMoney(450.5) -> "₪450.50" (en) / "450.50 ₪" (he). Same style as formatAgorot, but for
// amounts the API sends in shekels (job prices, bids, visit fees). '—' when there's no amount.
export const formatMoney = (shekels, language = 'he') => {
    if (shekels == null || shekels === '' || !Number.isFinite(Number(shekels))) return '—';
    return formatAgorot(Math.round(Number(shekels) * 100), language);
};

// "450 – 800 ₪" style range for estimates; either end may be missing.
export const formatMoneyRange = (min, max, language = 'he') => {
    if (min == null && max == null) return '—';
    if (min == null) return formatMoney(max, language);
    if (max == null) return formatMoney(min, language);
    return `${formatMoney(min, language)} – ${formatMoney(max, language)}`;
};

export const formatDate = (value) => {
    const d = toDate(value);
    return d ? format(d, 'dd/MM/yyyy') : '';
};

export const formatTime = (value) => {
    const d = toDate(value);
    return d ? format(d, 'HH:mm') : '';
};

export const formatDateTime = (value) => {
    const d = toDate(value);
    return d ? format(d, 'dd/MM/yyyy HH:mm') : '';
};

// "יום שבת, 26 בדצמבר 2026" / "Saturday, 26 December 2026" for page greetings.
export const formatLongDate = (value, language = 'he') => {
    const d = toDate(value);
    if (!d) return '';
    return new Intl.DateTimeFormat(localeFor(language), {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).format(d);
};

// Translated label for a service type / industry code ("plumbing" -> "אינסטלציה").
// Unknown codes fall back to the code itself so nothing disappears.
export const serviceTypeLabel = (t, type) => {
    if (!type) return '';
    const key = `serviceTypes.${type}`;
    const label = t(key);
    return label === key ? type : label;
};

// "Today, 14:30" / "Tomorrow, 09:00" for the days people plan around, else "31/12/2026 09:00".
export const formatRelativeDateTime = (value, t) => {
    const d = toDate(value);
    if (!d) return '';
    const day = [[0, 'today'], [1, 'tomorrow'], [-1, 'yesterday']]
        .find(([offset]) => isSameDay(d, addDays(new Date(), offset)));
    return day ? `${t(`common.${day[1]}`)}, ${format(d, 'HH:mm')}` : formatDateTime(d);
};

// Jobs won through bidding are titled "plumbing request" by the API; show that in the user's
// language. Any other title is shown as typed.
export const jobTitle = (job, t) => {
    const match = job?.metadata?.source === 'service_request' && /^(\w+) request$/.exec(job.title || '');
    if (!match) return job?.title || '';
    const service = serviceTypeLabel(t, match[1]);
    return service === match[1] ? job.title : t('jobs.bidJobTitle', { service });
};
