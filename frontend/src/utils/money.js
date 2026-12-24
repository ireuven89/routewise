// Money helpers. The API sends amounts in agorot (1 ₪ = 100 agorot) so fees never round
// through floats; these convert at the edges only.

export const PAYMENT_METHODS = ['bit', 'card', 'cash', 'bank_transfer', 'other'];

// formatAgorot(45050) -> "₪450.50"; whole shekels drop the decimals ("₪450").
export const formatAgorot = (agorot, language = 'he') => {
    const shekels = (agorot || 0) / 100;
    return new Intl.NumberFormat(language === 'he' ? 'he-IL' : 'en-IL', {
        style: 'currency',
        currency: 'ILS',
        minimumFractionDigits: Number.isInteger(shekels) ? 0 : 2,
        maximumFractionDigits: 2,
    }).format(shekels);
};

// Parses what a user typed in shekels ("450.5", "1,200") to agorot; null when it isn't a
// positive amount.
export const shekelsToAgorot = (input) => {
    const n = parseFloat(String(input ?? '').replace(/,/g, '').trim());
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n * 100);
};

// A fresh key for one refund attempt; resending the same request with it can't refund twice.
export const newIdempotencyKey = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
};

// The payment that describes a job right now: the newest one (the API lists newest first).
export const latestPaymentByJob = (payments) => {
    const byJob = {};
    for (const p of payments || []) {
        if (!byJob[p.job_id]) byJob[p.job_id] = p;
    }
    return byJob;
};
