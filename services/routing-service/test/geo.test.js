const test = require('node:test');
const assert = require('node:assert/strict');
const { distanceKm, findNearestStation } = require('../src/geo');

test('calculates zero distance for identical coordinates', () => {
  assert.equal(distanceKm(13.3467, 74.7869, 13.3467, 74.7869), 0);
});

test('selects the geographically nearest station with valid coordinates', () => {
  const result = findNearestStation([
    { id: 1, lat: 13.4, lng: 74.8 },
    { id: 2, lat: 13.35, lng: 74.79 },
    { id: 3, lat: null, lng: null },
  ], 13.3467, 74.7869);
  assert.equal(result.id, 2);
  assert.ok(result.distanceKm < 1);
});
