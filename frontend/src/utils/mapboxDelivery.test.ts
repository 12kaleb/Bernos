import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDeliveryFee } from './catalog';
import {
  DEFAULT_SHOP_ID,
  DEFAULT_SHOP_LOCATION,
  DEFAULT_SHOP_LOCATIONS,
  mergeShopLocations,
  removeShopFromState,
  resolveActiveShop,
} from '../data/shops';
import {
  BERNOS_STUDIO_ORIGIN,
  buildFallbackCompassLandmarks,
  buildMapboxDirectionsUrl,
  buildMapboxForwardGeocodeUrl,
  calculateHaversineKm,
  classifyMapboxToken,
  computeMapBoundsForShop,
  estimateRoadDistanceKm,
  findNearestLandmarkForShop,
  findNearestStudioLandmark,
  getShopMapLandmarks,
  parseMapboxDirectionsResult,
  parseMapboxGeocodeFeatures,
  projectPointToMapPercent,
  STUDIO_MAP_LANDMARKS,
  unprojectMapPercentToPoint,
} from './mapboxDelivery';

test('classifyMapboxToken accepts valid pk.* tokens and rejects placeholders or sk.* secret tokens', () => {
  assert.equal(classifyMapboxToken('').reason, 'MISSING');
  assert.equal(
    classifyMapboxToken('MY_MAPBOX_PUBLIC_TOKEN').reason,
    'PLACEHOLDER'
  );
  assert.equal(
    classifyMapboxToken('sk.eyJ1Ijoic2VjcmV0IiwiYSI6ImFiY2RlZmdoaWprIn0').reason,
    'SECRET_TOKEN_NOT_ALLOWED'
  );
  assert.equal(classifyMapboxToken('pk.short').reason, 'INVALID_FORMAT');

  const valid = classifyMapboxToken(
    'pk.eyJ1IjoiYmVybm9zIiwiYSI6ImNtMHhleGFtcGxlMTIzNCJ9.demo'
  );
  assert.equal(valid.valid, true);
  assert.ok(valid.token?.startsWith('pk.'));
});

test('multi-shop registry defaults to Addis Ababa instead of London and resolves active studios cleanly', () => {
  assert.equal(DEFAULT_SHOP_ID, 'addis-bole');
  assert.equal(DEFAULT_SHOP_LOCATION.id, 'addis-bole');
  assert.equal(DEFAULT_SHOP_LOCATION.city, 'Addis Ababa');
  assert.equal(BERNOS_STUDIO_ORIGIN.city, 'Addis Ababa');
  assert.ok(DEFAULT_SHOP_LOCATIONS.length >= 5);

  const nyc = resolveActiveShop(DEFAULT_SHOP_LOCATIONS, 'nyc-soho');
  assert.equal(nyc.city, 'New York');
  const fallback = resolveActiveShop(DEFAULT_SHOP_LOCATIONS, 'unknown-shop');
  assert.equal(fallback.id, 'addis-bole');

  const merged = mergeShopLocations(DEFAULT_SHOP_LOCATIONS, [
    {
      id: 'nairobi-westlands',
      name: 'BERNOS NAIROBI STUDIO',
      shortLabel: 'NAIROBI STUDIO',
      address: 'Riverside Dr 14',
      city: 'Nairobi',
      country: 'Kenya',
      postalCode: '00100',
      phoneHint: '+254 700 000000',
      coordinates: { lng: 36.8035, lat: -1.2674 },
      landmarks: [],
    },
  ]);
  const nairobi = resolveActiveShop(merged, 'nairobi-westlands');
  assert.equal(nairobi.city, 'Nairobi');
  assert.equal(nairobi.isCustom, true);

  // Removing a preset studio (e.g. London Shoreditch) excludes it cleanly
  const londonRemoved = removeShopFromState({
    customShops: [],
    deletedDefaultIds: [],
    activeShopId: 'london-shoreditch',
    shopIdToRemove: 'london-shoreditch',
  });
  assert.equal(londonRemoved.ok, true);
  if (londonRemoved.ok) {
    assert.equal(
      londonRemoved.shops.some((s) => s.id === 'london-shoreditch'),
      false
    );
    assert.deepEqual(londonRemoved.deletedDefaultIds, ['london-shoreditch']);
    // Removing active shop automatically advances activeShopId to next remaining shop
    assert.equal(londonRemoved.activeShopId, 'addis-bole');
  }

  // Preventing removal of the last remaining shop
  const onlyAddis = removeShopFromState({
    customShops: [],
    deletedDefaultIds: DEFAULT_SHOP_LOCATIONS.filter((s) => s.id !== 'addis-bole').map(
      (s) => s.id
    ),
    activeShopId: 'addis-bole',
    shopIdToRemove: 'addis-bole',
  });
  assert.equal(onlyAddis.ok, false);
  if (!onlyAddis.ok) {
    assert.equal(onlyAddis.code, 'CANNOT_REMOVE_LAST_SHOP');
  }
});

test('calculateHaversineKm and estimateRoadDistanceKm compute delivery distance and driver fee across active studios', () => {
  // Addis Ababa Bole Studio to Kazanchis (~3.3 km straight line, ~4.2 km road)
  const kazanchis = { lng: 38.7652, lat: 9.0159 };
  const straight = calculateHaversineKm(
    DEFAULT_SHOP_LOCATION.coordinates,
    kazanchis
  );
  assert.ok(straight > 2.5 && straight < 4.5);

  const roadKm = estimateRoadDistanceKm(
    DEFAULT_SHOP_LOCATION.coordinates,
    kazanchis
  );
  assert.ok(roadKm >= 3.5 && roadKm <= 6);

  // Driver fee uses $5 start + $0.50 per km
  assert.equal(
    calculateDeliveryFee(roadKm),
    Math.round((5 + roadKm * 0.5) * 100) / 100
  );
});

test('interactive studio map projection centers every shop at (50%, 50%) and handles custom compass landmarks', () => {
  const originPos = projectPointToMapPercent(DEFAULT_SHOP_LOCATION.coordinates);
  assert.equal(originPos.xPct, 50);
  assert.equal(originPos.yPct, 50);

  const picked = unprojectMapPercentToPoint(25, 30);
  const reprojected = projectPointToMapPercent(picked);
  assert.ok(Math.abs(reprojected.xPct - 25) <= 0.2);
  assert.ok(Math.abs(reprojected.yPct - 30) <= 0.2);

  const dist = estimateRoadDistanceKm(DEFAULT_SHOP_LOCATION.coordinates, picked);
  assert.ok(dist > 3 && dist < 14);

  const nearestDefault = findNearestStudioLandmark({
    lng: 38.766,
    lat: 9.015,
  });
  assert.equal(nearestDefault.id, 'kazanchis');
  assert.ok(STUDIO_MAP_LANDMARKS.length >= 5);

  // Tokyo studio bounds and landmarks center at Tokyo
  const tokyo = resolveActiveShop(DEFAULT_SHOP_LOCATIONS, 'tokyo-shibuya');
  const tokyoBounds = computeMapBoundsForShop(
    tokyo.coordinates,
    tokyo.landmarks
  );
  assert.deepEqual(projectPointToMapPercent(tokyo.coordinates, tokyoBounds), {
    xPct: 50,
    yPct: 50,
  });
  assert.equal(
    findNearestLandmarkForShop({ lng: 139.766, lat: 35.672 }, tokyo).id,
    'ginza'
  );

  // Custom shop without explicit landmarks generates 4 compass points
  const customLandmarks = getShopMapLandmarks({
    id: 'custom-nairobi',
    name: 'BERNOS NAIROBI STUDIO',
    shortLabel: 'NAIROBI STUDIO',
    address: 'Riverside Dr 14',
    city: 'Nairobi',
    country: 'Kenya',
    postalCode: '00100',
    phoneHint: '+254 700 000000',
    coordinates: { lng: 36.8035, lat: -1.2674 },
    landmarks: [],
  });
  assert.equal(customLandmarks.length, 4);
  assert.equal(
    buildFallbackCompassLandmarks({ lng: 36.8035, lat: -1.2674 }, 'Nairobi')[0]
      ?.area,
    'North Nairobi'
  );
});

test('parseMapboxGeocodeFeatures extracts street address, city, postal code, and coordinates', () => {
  const parsed = parseMapboxGeocodeFeatures({
    features: [
      {
        id: 'address.123',
        place_name: '240 Mercer St, New York, New York 10012, United States',
        address: '240',
        text: 'Mercer St',
        center: [-73.9968, 40.7282],
        context: [
          { id: 'postcode.456', text: '10012' },
          { id: 'place.789', text: 'New York' },
        ],
      },
    ],
  });

  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.streetAddress, '240 Mercer St');
  assert.equal(parsed[0]?.city, 'New York');
  assert.equal(parsed[0]?.postalCode, '10012');
  assert.deepEqual(parsed[0]?.coordinates, { lng: -73.9968, lat: 40.7282 });
});

test('parseMapboxDirectionsResult extracts driving distance in km, duration, and route geometry', () => {
  const result = parseMapboxDirectionsResult({
    routes: [
      {
        distance: 6420,
        duration: 1080,
        geometry: {
          coordinates: [
            [38.7892, 8.9974],
            [38.775, 9.008],
            [38.7652, 9.0159],
          ],
        },
      },
    ],
  });

  assert.ok(result);
  assert.equal(result.distanceKm, 6.4);
  assert.equal(result.durationMin, 18);
  assert.equal(result.routeCoordinates.length, 3);
  assert.equal(calculateDeliveryFee(result.distanceKm), 8.2);
});

test('URL builders encode query parameters cleanly around active shop coordinates', () => {
  const geocodeUrl = buildMapboxForwardGeocodeUrl(
    'Cape Verde St',
    'pk.demo_token_1234567890'
  );
  assert.match(geocodeUrl, /Cape%20Verde%20St\.json/);
  assert.match(geocodeUrl, /access_token=pk\.demo_token_1234567890/);
  assert.match(geocodeUrl, /proximity=38\.7892%2C8\.9974/);

  const directionsUrl = buildMapboxDirectionsUrl(
    DEFAULT_SHOP_LOCATION.coordinates,
    { lng: 38.7652, lat: 9.0159 },
    'pk.demo_token_1234567890'
  );
  assert.match(
    directionsUrl,
    /mapbox\/driving\/38\.7892,8\.9974;38\.7652,9\.0159/
  );
});
