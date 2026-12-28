import { findCity, loadCities, otherCityInAddress, searchCities, withCity } from './cities';

let cities;
beforeAll(async () => { cities = await loadCities(); });
const names = (query) => searchCities(cities, query).map((c) => c.he);

it('covers the whole country with complete entries and unique names', () => {
    expect(new Set(cities.map((c) => c.en)).size).toBe(cities.length);
    expect(cities.length).toBeGreaterThan(1200);
    expect(new Set(cities.map((c) => c.he)).size).toBe(cities.length);
    expect(cities.filter((c) => !c.he || !c.en || !(c.latitude > 29.4 && c.latitude < 33.4 && c.longitude > 34.2 && c.longitude < 35.95))).toEqual([]);
});

// Well-known places, checked separately from the data source.
it.each([
    ['ירושלים', 31.78, 35.22], ['תל אביב-יפו', 32.08, 34.78], ['חיפה', 32.80, 34.99], ['באר שבע', 31.25, 34.79],
    ['אילת', 29.56, 34.95], ['טבריה', 32.79, 35.53], ['קריית שמונה', 33.21, 35.57], ['אשדוד', 31.80, 34.65],
])('puts %s in the right place', (name, latitude, longitude) => {
    const city = findCity(cities, name);
    expect(Math.abs(city.latitude - latitude)).toBeLessThan(0.04);
    expect(Math.abs(city.longitude - longitude)).toBeLessThan(0.04);
});

it('suggests the big towns first, in either language and any common spelling', () => {
    expect(names('תל')[0]).toBe('תל אביב-יפו');
    expect(names('haif')[0]).toBe('חיפה');
    expect(names('קריית שמ')).toEqual(names('קרית שמ'));
    expect(names('קריית שמ')).toContain('קרית שמונה');
    expect(names('יפו')).toContain('תל אביב-יפו'); // a later word
    expect(names('פחם')).toContain('אום אל-פחם');
    expect(names('ק')).toHaveLength(8);
    expect(names(' ')).toEqual([]);
    expect(names('zzz')).toEqual([]);
});

it('adds the town to the address unless it already ends with it', () => {
    const telAviv = findCity(cities, 'תל אביב-יפו');
    expect(withCity('הרצל 5', telAviv, 'he')).toBe('הרצל 5, תל אביב-יפו');
    expect(withCity('הרצל 5, תל אביב', telAviv, 'he')).toBe('הרצל 5, תל אביב');
    expect(withCity(' Herzl 5, tel aviv ', telAviv, 'en')).toBe('Herzl 5, tel aviv');
    expect(withCity('Herzl 5 ', undefined, 'en')).toBe('Herzl 5');
});

it('notices another town in the address, but not in a street name', () => {
    const telAviv = findCity(cities, 'תל אביב-יפו');
    expect(otherCityInAddress(cities, 'הרצל 5, חיפה', telAviv).en).toBe('Haifa');
    expect(otherCityInAddress(cities, 'חיפה 5', telAviv)).toBeUndefined();
    expect(otherCityInAddress(cities, 'הרצל 5, תל אביב', telAviv)).toBeUndefined();
    expect(otherCityInAddress(cities, 'הרצל 5, קומה 2', telAviv)).toBeUndefined();
    expect(otherCityInAddress(cities, 'הרצל 5, חיפה', undefined)).toBeUndefined();
});
