// Links that open the phone's map app at a customer, or null when we know no location.
export const navigationTarget = ({ latitude, longitude, address, formatted_address: formatted }) => {
  const point = latitude && longitude ? `${latitude},${longitude}` : null;
  if (!point && !address) return null;

  // formatted_address means the point was looked up from this very address. Otherwise it may be
  // a town centre, or wherever the customer was when they posted: search for the address near it.
  if (point && (formatted || !address)) {
    return {
      ios: `maps:0,0?q=${point}`,
      android: `geo:0,0?q=${point}`,
      web: `https://www.google.com/maps/search/?api=1&query=${point}`,
    };
  }
  const query = encodeURIComponent(address);
  return {
    ios: `maps:0,0?q=${query}${point ? `&sll=${point}` : ''}`,
    android: `geo:${point || '0,0'}?q=${query}`,
    web: `https://www.google.com/maps/search/?api=1&query=${query}`,
  };
};
