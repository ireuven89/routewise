import { useEffect, useState } from 'react';
import { loadCities } from '../utils/cities';

// The list of towns for CityPicker, downloaded when a form needs it.
const useCities = () => {
    const [state, setState] = useState({ cities: [], failed: false });
    useEffect(() => {
        let live = true;
        loadCities().then(
            (cities) => { if (live) setState({ cities, failed: false }); },
            (error) => {
                console.error('Failed to load towns:', error);
                if (live) setState({ cities: [], failed: true });
            },
        );
        return () => { live = false; };
    }, []);
    return state;
};

export default useCities;
