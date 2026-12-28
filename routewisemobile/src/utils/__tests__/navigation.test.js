import { navigationTarget } from '../navigation';

const point = { latitude: 32.08, longitude: 34.78 };

it('searches for the typed address near a point that may only be the town centre', () => {
  const target = navigationTarget({ ...point, address: 'Herzl 5, Tel Aviv' });
  expect(target.ios).toBe('maps:0,0?q=Herzl%205%2C%20Tel%20Aviv&sll=32.08,34.78');
  expect(target.android).toBe('geo:32.08,34.78?q=Herzl%205%2C%20Tel%20Aviv');
  expect(target.web).toContain('query=Herzl%205%2C%20Tel%20Aviv');
});

it('uses the point when it was looked up from the address, or there is no address', () => {
  expect(navigationTarget({ ...point, address: 'Herzl 5', formatted_address: 'Herzl St 5, Tel Aviv' }).android).toBe('geo:0,0?q=32.08,34.78');
  expect(navigationTarget(point).ios).toBe('maps:0,0?q=32.08,34.78');
});

it('uses the address alone, or nothing when neither is known', () => {
  expect(navigationTarget({ address: 'Herzl 5' }).android).toBe('geo:0,0?q=Herzl%205');
  expect(navigationTarget({ name: 'Dana' })).toBeNull();
});
