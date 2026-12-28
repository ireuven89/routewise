import en from './en';
import he from './he';

// Flattens nested translation objects into dotted keys ("payments.fees.payNow").
const keysOf = (obj, prefix = '') =>
    Object.entries(obj).flatMap(([k, v]) =>
        v && typeof v === 'object' && !Array.isArray(v) ? keysOf(v, `${prefix}${k}.`) : [`${prefix}${k}`]);

const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

describe('translations', () => {
    it('he and en define the same keys', () => {
        const enKeys = new Set(keysOf(en));
        const heKeys = new Set(keysOf(he));
        expect([...enKeys].filter((k) => !heKeys.has(k))).toEqual([]);
        expect([...heKeys].filter((k) => !enKeys.has(k))).toEqual([]);
    });

    it('has no empty strings', () => {
        const emptyIn = (lang) => keysOf(lang).filter((k) => get(lang, k) === '');
        expect([...emptyIn(en), ...emptyIn(he)]).toEqual([]);
    });

    describe('fee statement "Pay now" keys', () => {
        const keys = ['payNow', 'payNowHint', 'opening', 'payFailed', 'payUnavailable', 'alreadyPaid', 'returned', 'refresh'];

        it.each(keys)('payments.fees.%s is a non-empty string in both languages', (key) => {
            for (const lang of [en, he]) {
                const value = get(lang, `payments.fees.${key}`);
                expect(typeof value).toBe('string');
                expect(value.trim()).not.toBe('');
            }
        });

        it.each(keys)('payments.fees.%s is actually translated to Hebrew', (key) => {
            expect(get(he, `payments.fees.${key}`)).toMatch(/[\u0590-\u05FF]/);
        });
    });
});
