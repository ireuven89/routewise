// Israeli towns with the coordinates of their centre: enough to find providers nearby when
// neither Google Maps nor the browser's location is available. Most populous first.
//
// data/localities.json holds [Hebrew name, English name, latitude, longitude]. Names and
// population order come from data.gov.il (official localities list, 2022 census); coordinates and
// most English names from Wikidata, matched by the official locality code (December 2026).
let loading;
export const loadCities = () => {
    // Its own file, downloaded only by those who need it.
    loading = loading || import('../data/localities.json').then(
        (file) => file.default.map(([he, en, latitude, longitude]) => ({ he, en, latitude, longitude })),
        (error) => {
            loading = undefined; // try again next time
            throw error;
        },
    );
    return loading;
};

// The same town is spelled in several ways: קריית/קרית, תל אביב/תל-אביב, Be'er Sheva/Beer Sheva.
const normalize = (text) => text.toLowerCase()
    .replace(/['"`׳״’]/g, '')
    .replace(/[-–־,()\s]+/g, ' ')
    .replace(/יי/g, 'י')
    .replace(/וו/g, 'ו')
    .trim();

// How well a name fits: starts with the text, has a word that does, or doesn't match.
const fit = (name, text) => {
    const n = normalize(name);
    if (n.startsWith(text)) return 0;
    return n.includes(` ${text}`) ? 1 : 2;
};

export const searchCities = (cities, query, limit = 8) => {
    const text = normalize(query);
    if (!text) return [];
    const scored = cities.map((city) => ({ city, score: Math.min(fit(city.he, text), fit(city.en, text)) }));
    // Within a score, the bigger towns stay first.
    return [0, 1].flatMap((score) => scored.filter((s) => s.score === score)).slice(0, limit).map((s) => s.city);
};

export const findCity = (cities, name) => {
    const text = normalize(name);
    return text ? cities.find((c) => normalize(c.he) === text || normalize(c.en) === text) : undefined;
};

// "Herzl 5" in Tel Aviv → "Herzl 5, Tel Aviv-Yafo", unless the address ends with it already.
export const withCity = (address, city, language) => {
    const text = address.trim();
    if (!city) return text;
    const end = ` ${normalize(text)}`;
    const named = [city.he, city.en, city.he.split('-')[0], city.en.split('-')[0]].some((n) => end.endsWith(` ${normalize(n)}`));
    return named ? text : `${text}, ${city[language]}`;
};

// "Herzl 5, Haifa" with Tel Aviv chosen → Haifa. Only looks after the last comma, so a street
// named after a town ("Haifa St 3") is fine.
export const otherCityInAddress = (cities, address, city) => {
    if (!city || !address.includes(',')) return undefined;
    const last = address.split(',').pop();
    if (withCity(last, city, 'he') === last.trim()) return undefined;
    return findCity(cities, last);
};
