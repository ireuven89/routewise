import { formatAgorot, shekelsToAgorot, latestPaymentByJob, PAYMENT_METHODS } from './money';

// Intl inserts bidi marks / non-breaking spaces in Hebrew output; strip them for comparisons.
const plain = (s) => s.replace(/[\u200e\u200f\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();

describe('formatAgorot', () => {
    it.each([
        [45050, '₪450.50'],
        [45000, '₪450'],
        [5, '₪0.05'],
        [123456789, '₪1,234,567.89'],
        [0, '₪0'],
    ])('formats %d agorot in English as %s', (agorot, expected) => {
        expect(formatAgorot(agorot, 'en')).toBe(expected);
    });

    it.each([null, undefined, NaN])('treats %s as zero', (v) => {
        expect(formatAgorot(v, 'en')).toBe('₪0');
    });

    it('defaults to Hebrew formatting', () => {
        const out = plain(formatAgorot(45050));
        expect(out).toContain('450.50');
        expect(out).toContain('₪');
        expect(formatAgorot(45050)).toBe(formatAgorot(45050, 'he'));
        expect(formatAgorot(45050, 'he')).not.toBe(formatAgorot(45050, 'en'));
    });
});

describe('shekelsToAgorot', () => {
    it.each([
        ['450', 45000],
        ['450.5', 45050],
        ['450.50', 45050],
        ['1,200', 120000],
        ['  12.34  ', 1234],
        [12.345, 1235], // rounds to the nearest agora
        [0.1 + 0.2, 30], // float noise doesn't leak into agorot
        ['0.01', 1],
        [99, 9900],
    ])('%p -> %p', (input, expected) => {
        expect(shekelsToAgorot(input)).toBe(expected);
    });

    it.each([null, undefined, '', '   ', 'abc', '0', '-5', 0, -1, 'NaN', 'Infinity'])(
        'returns null for %p',
        (input) => {
            expect(shekelsToAgorot(input)).toBeNull();
        }
    );
});

describe('latestPaymentByJob', () => {
    it('keeps the first (newest) payment per job', () => {
        const payments = [
            { id: 3, job_id: 1, status: 'pending' },
            { id: 2, job_id: 2, status: 'paid' },
            { id: 1, job_id: 1, status: 'cancelled' },
        ];
        expect(latestPaymentByJob(payments)).toEqual({
            1: payments[0],
            2: payments[1],
        });
    });

    it.each([[undefined], [null], [[]]])('returns {} for %p', (input) => {
        expect(latestPaymentByJob(input)).toEqual({});
    });
});

describe('PAYMENT_METHODS', () => {
    it('matches the methods the API accepts', () => {
        expect(PAYMENT_METHODS).toEqual(['bit', 'card', 'cash', 'bank_transfer', 'other']);
    });
});
