import en from './en';
import he from './he';

// Every key must exist in both languages, and be a non-empty string.
const keys = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) =>
    (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

describe('translations', () => {
    it('he and en have the same keys', () => {
        const enKeys = keys(en).sort();
        const heKeys = keys(he).sort();
        expect(heKeys.filter((k) => !enKeys.includes(k))).toEqual([]);
        expect(enKeys.filter((k) => !heKeys.includes(k))).toEqual([]);
    });

    it('has no empty strings', () => {
        const empty = [...keys(en).filter((k) => get(en, k) === ''), ...keys(he).filter((k) => get(he, k) === '')];
        expect(empty).toEqual([]);
    });
});
