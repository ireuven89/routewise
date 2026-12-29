import { toCsv } from './csv';

describe('toCsv', () => {
    it('starts with a BOM and quotes commas, quotes and new lines', () => {
        expect(toCsv([['שם', 'a,b'], ['say "hi"', 'x\ny']])).toBe('\uFEFFשם,"a,b"\r\n"say ""hi""","x\ny"');
    });

    it('keeps typed text from running as a formula, but leaves numbers alone', () => {
        expect(toCsv([['=1+1', '@x', -5, 12.5, null]])).toBe("\uFEFF'=1+1,'@x,-5,12.5,");
    });
});
