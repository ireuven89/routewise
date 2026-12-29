import { useEffect, useState } from 'react';
import axios from 'axios';
import { loadGoogleMapsScript } from '../utils/googleMaps';

// The Google Maps key for address autocomplete, once the script is loaded; null while
// loading, '' when maps are off or the config call fails (forms then work without them).
const useGoogleMapsKey = () => {
    const [key, setKey] = useState(null);
    useEffect(() => {
        let live = true;
        (async () => {
            try {
                const token = localStorage.getItem('token');
                const response = await axios.get(`${process.env.REACT_APP_API_URL || 'http://localhost:8080'}/api/v1/config/google-maps`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (response?.data?.enabled && response.data.api_key) {
                    await loadGoogleMapsScript(response.data.api_key);
                    if (live) setKey(response.data.api_key);
                } else if (live) {
                    setKey('');
                }
            } catch (error) {
                console.error('Failed to load Google Maps:', error);
                if (live) setKey('');
            }
        })();
        return () => { live = false; };
    }, []);
    return key;
};

export default useGoogleMapsKey;
