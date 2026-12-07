function distanceKm(originLat, originLng, destinationLat, destinationLng) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const dLat = radians(destinationLat - originLat);
  const dLng = radians(destinationLng - originLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(originLat)) *
      Math.cos(radians(destinationLat)) *
      Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestStation(stations, lat, lng) {
  return stations
    .filter((station) => Number.isFinite(Number(station.lat)) && Number.isFinite(Number(station.lng)))
    .map((station) => ({
      ...station,
      distanceKm: distanceKm(lat, lng, Number(station.lat), Number(station.lng)),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)[0] || null;
}

module.exports = { distanceKm, findNearestStation };
