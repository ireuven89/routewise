import { createSubmitKey } from '../submitKey';

it('keeps the key for a retry and changes it with the content', () => {
  const submitKey = createSubmitKey();
  const first = submitKey({ name: 'Dana' });
  expect(first.length).toBeGreaterThanOrEqual(16); // the server refuses shorter keys
  expect(submitKey({ name: 'Dana' })).toBe(first);
  expect(submitKey({ name: 'Dan' })).not.toBe(first);
  expect(createSubmitKey()({ name: 'Dana' })).not.toBe(first);
});
