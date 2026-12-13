/* NEXUS places: turns coordinates into a city-level label with no network call, so a location never leaves the server to be named (UMD).
   About 270 cities, enough to say "Near Bengaluru, India". The owner can always type a label of their own. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { var NX = (root.NX = root.NX || {}); NX.places = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var P = {};
  var IN = 'India';
  /* [name, country, latitude, longitude] */
  P.CITIES = [
    ['Delhi', IN, 28.61, 77.21], ['Mumbai', IN, 19.08, 72.88], ['Bengaluru', IN, 12.97, 77.59], ['Hyderabad', IN, 17.39, 78.49], ['Chennai', IN, 13.08, 80.27], ['Kolkata', IN, 22.57, 88.36],
    ['Pune', IN, 18.52, 73.86], ['Ahmedabad', IN, 23.02, 72.57], ['Jaipur', IN, 26.91, 75.79], ['Lucknow', IN, 26.85, 80.95], ['Kanpur', IN, 26.45, 80.35], ['Nagpur', IN, 21.15, 79.09],
    ['Indore', IN, 22.72, 75.86], ['Bhopal', IN, 23.26, 77.41], ['Patna', IN, 25.59, 85.14], ['Vadodara', IN, 22.31, 73.18], ['Surat', IN, 21.17, 72.83], ['Visakhapatnam', IN, 17.69, 83.22],
    ['Vijayawada', IN, 16.51, 80.65], ['Coimbatore', IN, 11.02, 76.96], ['Kochi', IN, 9.93, 76.27], ['Thiruvananthapuram', IN, 8.52, 76.94], ['Kozhikode', IN, 11.26, 75.78], ['Thrissur', IN, 10.53, 76.21],
    ['Madurai', IN, 9.93, 78.12], ['Tiruchirappalli', IN, 10.8, 78.69], ['Salem', IN, 11.66, 78.15], ['Mysuru', IN, 12.3, 76.64], ['Mangaluru', IN, 12.91, 74.86], ['Hubballi', IN, 15.36, 75.12],
    ['Belagavi', IN, 15.85, 74.5], ['Panaji', IN, 15.5, 73.83], ['Nashik', IN, 20.0, 73.79], ['Aurangabad', IN, 19.88, 75.34], ['Solapur', IN, 17.66, 75.91], ['Kolhapur', IN, 16.7, 74.24],
    ['Rajkot', IN, 22.3, 70.8], ['Jodhpur', IN, 26.24, 73.02], ['Udaipur', IN, 24.59, 73.71], ['Kota', IN, 25.18, 75.84], ['Ajmer', IN, 26.45, 74.64], ['Bikaner', IN, 28.02, 73.31],
    ['Agra', IN, 27.18, 78.01], ['Varanasi', IN, 25.32, 83.01], ['Prayagraj', IN, 25.44, 81.85], ['Meerut', IN, 28.98, 77.71], ['Ghaziabad', IN, 28.67, 77.45], ['Noida', IN, 28.54, 77.39],
    ['Gurugram', IN, 28.46, 77.03], ['Faridabad', IN, 28.41, 77.31], ['Chandigarh', IN, 30.73, 76.78], ['Ludhiana', IN, 30.9, 75.86], ['Amritsar', IN, 31.63, 74.87], ['Jalandhar', IN, 31.33, 75.58],
    ['Dehradun', IN, 30.32, 78.03], ['Haridwar', IN, 29.95, 78.16], ['Rishikesh', IN, 30.09, 78.27], ['Shimla', IN, 31.1, 77.17], ['Manali', IN, 32.24, 77.19], ['Srinagar', IN, 34.08, 74.8],
    ['Jammu', IN, 32.73, 74.87], ['Leh', IN, 34.15, 77.58], ['Ranchi', IN, 23.34, 85.31], ['Jamshedpur', IN, 22.8, 86.2], ['Dhanbad', IN, 23.8, 86.43], ['Raipur', IN, 21.25, 81.63],
    ['Bilaspur', IN, 22.08, 82.14], ['Bhubaneswar', IN, 20.3, 85.82], ['Cuttack', IN, 20.46, 85.88], ['Guwahati', IN, 26.14, 91.74], ['Imphal', IN, 24.82, 93.94], ['Shillong', IN, 25.57, 91.88],
    ['Agartala', IN, 23.83, 91.28], ['Aizawl', IN, 23.73, 92.72], ['Kohima', IN, 25.67, 94.11], ['Itanagar', IN, 27.08, 93.61], ['Gangtok', IN, 27.34, 88.61], ['Darjeeling', IN, 27.04, 88.26],
    ['Siliguri', IN, 26.73, 88.4], ['Durgapur', IN, 23.55, 87.32], ['Asansol', IN, 23.68, 86.98], ['Gwalior', IN, 26.22, 78.18], ['Jabalpur', IN, 23.18, 79.99], ['Ujjain', IN, 23.18, 75.78],
    ['Warangal', IN, 17.97, 79.6], ['Guntur', IN, 16.31, 80.44], ['Nellore', IN, 14.44, 79.99], ['Tirupati', IN, 13.63, 79.42], ['Rajahmundry', IN, 17.0, 81.78], ['Puducherry', IN, 11.94, 79.81],
    ['Vellore', IN, 12.92, 79.13], ['Thanjavur', IN, 10.79, 79.14], ['Tirunelveli', IN, 8.73, 77.7], ['Kanyakumari', IN, 8.09, 77.54], ['Ooty', IN, 11.41, 76.7], ['Munnar', IN, 10.09, 77.06],
    ['Kannur', IN, 11.87, 75.37], ['Kollam', IN, 8.89, 76.61], ['Alappuzha', IN, 9.5, 76.34], ['Erode', IN, 11.34, 77.72], ['Tiruppur', IN, 11.11, 77.34], ['Hosur', IN, 12.74, 77.83],
    ['Tumakuru', IN, 13.34, 77.1], ['Ballari', IN, 15.14, 76.92], ['Davangere', IN, 14.47, 75.92], ['Shivamogga', IN, 13.93, 75.57], ['Udupi', IN, 13.34, 74.75], ['Kalaburagi', IN, 17.33, 76.83],
    ['Jhansi', IN, 25.45, 78.57], ['Gorakhpur', IN, 26.76, 83.37], ['Bareilly', IN, 28.37, 79.43], ['Moradabad', IN, 28.84, 78.78], ['Aligarh', IN, 27.88, 78.08], ['Mathura', IN, 27.49, 77.67],
    ['Nainital', IN, 29.39, 79.46], ['Rohtak', IN, 28.89, 76.58], ['Hisar', IN, 29.15, 75.72], ['Panipat', IN, 29.39, 76.97], ['Karnal', IN, 29.69, 76.99], ['Ambala', IN, 30.38, 76.78],
    ['Pathankot', IN, 32.27, 75.65], ['Bhilai', IN, 21.21, 81.38], ['Gaya', IN, 24.8, 85.0], ['Muzaffarpur', IN, 26.12, 85.39], ['Bhagalpur', IN, 25.24, 86.97], ['Port Blair', IN, 11.62, 92.73],
    ['Kavaratti', IN, 10.57, 72.64],
    ['Kathmandu', 'Nepal', 27.72, 85.32], ['Dhaka', 'Bangladesh', 23.81, 90.41], ['Colombo', 'Sri Lanka', 6.93, 79.86], ['Karachi', 'Pakistan', 24.86, 67.01], ['Lahore', 'Pakistan', 31.55, 74.34],
    ['Islamabad', 'Pakistan', 33.68, 73.05], ['Kabul', 'Afghanistan', 34.53, 69.17], ['Male', 'Maldives', 4.18, 73.51], ['Thimphu', 'Bhutan', 27.47, 89.64], ['Yangon', 'Myanmar', 16.84, 96.17],
    ['Bangkok', 'Thailand', 13.76, 100.5], ['Singapore', 'Singapore', 1.35, 103.82], ['Kuala Lumpur', 'Malaysia', 3.14, 101.69], ['Jakarta', 'Indonesia', -6.21, 106.85], ['Manila', 'Philippines', 14.6, 120.98],
    ['Hanoi', 'Vietnam', 21.03, 105.85], ['Ho Chi Minh City', 'Vietnam', 10.82, 106.63], ['Hong Kong', 'Hong Kong', 22.32, 114.17], ['Shenzhen', 'China', 22.54, 114.06], ['Guangzhou', 'China', 23.13, 113.26],
    ['Shanghai', 'China', 31.23, 121.47], ['Beijing', 'China', 39.9, 116.41], ['Chengdu', 'China', 30.57, 104.07], ['Tokyo', 'Japan', 35.68, 139.69], ['Osaka', 'Japan', 34.69, 135.5],
    ['Seoul', 'South Korea', 37.57, 126.98], ['Taipei', 'Taiwan', 25.03, 121.57],
    ['Dubai', 'UAE', 25.2, 55.27], ['Abu Dhabi', 'UAE', 24.45, 54.38], ['Doha', 'Qatar', 25.29, 51.53], ['Riyadh', 'Saudi Arabia', 24.71, 46.68], ['Jeddah', 'Saudi Arabia', 21.49, 39.19],
    ['Muscat', 'Oman', 23.59, 58.41], ['Kuwait City', 'Kuwait', 29.38, 47.99], ['Manama', 'Bahrain', 26.23, 50.59], ['Tehran', 'Iran', 35.69, 51.39], ['Baghdad', 'Iraq', 33.31, 44.36],
    ['Tel Aviv', 'Israel', 32.09, 34.78], ['Jerusalem', 'Israel', 31.77, 35.21], ['Amman', 'Jordan', 31.95, 35.93], ['Beirut', 'Lebanon', 33.89, 35.5], ['Istanbul', 'Turkey', 41.01, 28.98],
    ['Ankara', 'Turkey', 39.93, 32.86],
    ['Cairo', 'Egypt', 30.04, 31.24], ['Nairobi', 'Kenya', -1.29, 36.82], ['Addis Ababa', 'Ethiopia', 9.03, 38.75], ['Lagos', 'Nigeria', 6.52, 3.38], ['Accra', 'Ghana', 5.6, -0.19],
    ['Johannesburg', 'South Africa', -26.2, 28.05], ['Cape Town', 'South Africa', -33.92, 18.42], ['Casablanca', 'Morocco', 33.57, -7.59], ['Algiers', 'Algeria', 36.75, 3.06], ['Tunis', 'Tunisia', 36.81, 10.18],
    ['Dar es Salaam', 'Tanzania', -6.79, 39.21], ['Kampala', 'Uganda', 0.35, 32.58], ['Kinshasa', 'DR Congo', -4.44, 15.27], ['Luanda', 'Angola', -8.84, 13.23], ['Dakar', 'Senegal', 14.72, -17.47],
    ['Khartoum', 'Sudan', 15.5, 32.56],
    ['London', 'UK', 51.51, -0.13], ['Manchester', 'UK', 53.48, -2.24], ['Edinburgh', 'UK', 55.95, -3.19], ['Dublin', 'Ireland', 53.35, -6.26], ['Paris', 'France', 48.86, 2.35],
    ['Lyon', 'France', 45.76, 4.84], ['Marseille', 'France', 43.3, 5.37], ['Berlin', 'Germany', 52.52, 13.4], ['Munich', 'Germany', 48.14, 11.58], ['Frankfurt', 'Germany', 50.11, 8.68],
    ['Hamburg', 'Germany', 53.55, 9.99], ['Amsterdam', 'Netherlands', 52.37, 4.9], ['Brussels', 'Belgium', 50.85, 4.35], ['Zurich', 'Switzerland', 47.37, 8.54], ['Geneva', 'Switzerland', 46.2, 6.14],
    ['Vienna', 'Austria', 48.21, 16.37], ['Prague', 'Czechia', 50.08, 14.44], ['Warsaw', 'Poland', 52.23, 21.01], ['Budapest', 'Hungary', 47.5, 19.04], ['Rome', 'Italy', 41.9, 12.5],
    ['Milan', 'Italy', 45.46, 9.19], ['Madrid', 'Spain', 40.42, -3.7], ['Barcelona', 'Spain', 41.39, 2.17], ['Lisbon', 'Portugal', 38.72, -9.14], ['Athens', 'Greece', 37.98, 23.73],
    ['Stockholm', 'Sweden', 59.33, 18.07], ['Oslo', 'Norway', 59.91, 10.75], ['Copenhagen', 'Denmark', 55.68, 12.57], ['Helsinki', 'Finland', 60.17, 24.94], ['Reykjavik', 'Iceland', 64.15, -21.94],
    ['Moscow', 'Russia', 55.76, 37.62], ['Saint Petersburg', 'Russia', 59.93, 30.34], ['Kyiv', 'Ukraine', 50.45, 30.52], ['Bucharest', 'Romania', 44.43, 26.1], ['Sofia', 'Bulgaria', 42.7, 23.32],
    ['Belgrade', 'Serbia', 44.79, 20.45], ['Zagreb', 'Croatia', 45.81, 15.98], ['Tashkent', 'Uzbekistan', 41.3, 69.24], ['Almaty', 'Kazakhstan', 43.24, 76.89], ['Baku', 'Azerbaijan', 40.41, 49.87],
    ['Tbilisi', 'Georgia', 41.72, 44.79], ['Yerevan', 'Armenia', 40.18, 44.51],
    ['New York', 'USA', 40.71, -74.01], ['Washington', 'USA', 38.91, -77.04], ['Boston', 'USA', 42.36, -71.06], ['Philadelphia', 'USA', 39.95, -75.17], ['Atlanta', 'USA', 33.75, -84.39],
    ['Miami', 'USA', 25.76, -80.19], ['Chicago', 'USA', 41.88, -87.63], ['Detroit', 'USA', 42.33, -83.05], ['Houston', 'USA', 29.76, -95.37], ['Dallas', 'USA', 32.78, -96.8],
    ['Austin', 'USA', 30.27, -97.74], ['Denver', 'USA', 39.74, -104.99], ['Phoenix', 'USA', 33.45, -112.07], ['Las Vegas', 'USA', 36.17, -115.14], ['Los Angeles', 'USA', 34.05, -118.24],
    ['San Diego', 'USA', 32.72, -117.16], ['San Francisco', 'USA', 37.77, -122.42], ['San Jose', 'USA', 37.34, -121.89], ['Seattle', 'USA', 47.61, -122.33], ['Portland', 'USA', 45.52, -122.68],
    ['Minneapolis', 'USA', 44.98, -93.27], ['Honolulu', 'USA', 21.31, -157.86], ['Anchorage', 'USA', 61.22, -149.9],
    ['Toronto', 'Canada', 43.65, -79.38], ['Montreal', 'Canada', 45.5, -73.57], ['Vancouver', 'Canada', 49.28, -123.12], ['Ottawa', 'Canada', 45.42, -75.7], ['Calgary', 'Canada', 51.05, -114.07],
    ['Mexico City', 'Mexico', 19.43, -99.13], ['Havana', 'Cuba', 23.11, -82.37], ['Panama City', 'Panama', 8.98, -79.52], ['Bogota', 'Colombia', 4.71, -74.07], ['Lima', 'Peru', -12.05, -77.04],
    ['Santiago', 'Chile', -33.45, -70.67], ['Buenos Aires', 'Argentina', -34.6, -58.38], ['Sao Paulo', 'Brazil', -23.55, -46.63], ['Rio de Janeiro', 'Brazil', -22.91, -43.17], ['Brasilia', 'Brazil', -15.79, -47.88],
    ['Sydney', 'Australia', -33.87, 151.21], ['Melbourne', 'Australia', -37.81, 144.96], ['Brisbane', 'Australia', -27.47, 153.03], ['Perth', 'Australia', -31.95, 115.86], ['Adelaide', 'Australia', -34.93, 138.6],
    ['Auckland', 'New Zealand', -36.85, 174.76], ['Wellington', 'New Zealand', -41.29, 174.78]
  ];

  P.valid = function (lat, lng) { return typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180; };
  /* great-circle distance in kilometres */
  P.km = function (a, b, c, d) {
    var r = Math.PI / 180, dLat = (c - a) * r, dLng = (d - b) * r, x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  };
  P.nearest = function (lat, lng) {
    var best = null, bd = Infinity;
    P.CITIES.forEach(function (c) { var d = P.km(lat, lng, c[2], c[3]); if (d < bd) { bd = d; best = c; } });
    return best ? { name: best[0], country: best[1], km: Math.round(bd), lat: best[2], lng: best[3] } : null;
  };
  /* "Bengaluru, India" inside 30 km, "Near Bengaluru, India" further out, and plain coordinates in the middle of nowhere */
  P.label = function (lat, lng) {
    if (!P.valid(lat, lng)) return '';
    var n = P.nearest(lat, lng);
    if (!n || n.km > 700) return Math.abs(lat).toFixed(1) + '°' + (lat < 0 ? 'S' : 'N') + ', ' + Math.abs(lng).toFixed(1) + '°' + (lng < 0 ? 'W' : 'E');
    return (n.km <= 30 ? '' : 'Near ') + n.name + ', ' + n.country;
  };
  /* approximate = two decimals (about 1 km); exact = four (about 11 m) */
  P.round = function (lat, lng, precise) {
    var k = precise ? 1e4 : 1e2;
    return { lat: Math.round(lat * k) / k, lng: Math.round(lng * k) / k };
  };
  P.find = function (q, limit) {
    q = String(q || '').trim().toLowerCase(); if (!q) return [];
    var starts = [], has = [];
    P.CITIES.forEach(function (c) { var n = c[0].toLowerCase(); if (n.indexOf(q) === 0) starts.push(c); else if (n.indexOf(q) > -1 || c[1].toLowerCase().indexOf(q) === 0) has.push(c); });
    return starts.concat(has).slice(0, limit || 8).map(function (c) { return { name: c[0], country: c[1], lat: c[2], lng: c[3] }; });
  };
  return P;
});
