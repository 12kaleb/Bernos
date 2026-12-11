export interface ShopCoordinates {
  lng: number;
  lat: number;
}

export interface ShopLandmark {
  id: string;
  label: string;
  area: string;
  postalCode: string;
  coordinates: ShopCoordinates;
}

export interface ShopLocation {
  id: string;
  name: string;
  shortLabel: string;
  address: string;
  city: string;
  country: string;
  postalCode: string;
  phoneHint: string;
  coordinates: ShopCoordinates;
  landmarks: ShopLandmark[];
  isCustom?: boolean;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export const DEFAULT_SHOP_ID = 'addis-bole';

export const DEFAULT_SHOP_LOCATIONS: ShopLocation[] = [
  {
    id: 'addis-bole',
    name: 'BERNOS ADDIS STUDIO',
    shortLabel: 'ADDIS STUDIO',
    address: 'Cape Verde St, Bole',
    city: 'Addis Ababa',
    country: 'Ethiopia',
    postalCode: '1000',
    phoneHint: '+251 91 100 0000',
    coordinates: { lng: 38.7892, lat: 8.9974 },
    landmarks: [
      {
        id: 'bole-medhanialem',
        label: 'BOLE MEDHANIALEM',
        area: 'Bole Medhanialem',
        postalCode: '1000',
        coordinates: { lng: 38.7878, lat: 9.0008 },
      },
      {
        id: 'kazanchis',
        label: 'KAZANCHIS',
        area: 'Kazanchis / Menelik II Ave',
        postalCode: '1000',
        coordinates: { lng: 38.7652, lat: 9.0159 },
      },
      {
        id: 'piassa',
        label: 'PIASSA',
        area: 'Piassa / Arada',
        postalCode: '1000',
        coordinates: { lng: 38.7524, lat: 9.0332 },
      },
      {
        id: 'sarbet',
        label: 'SARBET',
        area: 'Sarbet / Old Airport',
        postalCode: '1000',
        coordinates: { lng: 38.7429, lat: 8.9964 },
      },
      {
        id: 'cmc',
        label: 'CMC / SUMMIT',
        area: 'CMC / Summit',
        postalCode: '1000',
        coordinates: { lng: 38.8442, lat: 9.0209 },
      },
      {
        id: 'gerji',
        label: 'GERJI',
        area: 'Bole / Gerji',
        postalCode: '1000',
        coordinates: { lng: 38.8135, lat: 8.9935 },
      },
      {
        id: 'lebu',
        label: 'LEBU',
        area: 'Nifas Silk / Lebu',
        postalCode: '1000',
        coordinates: { lng: 38.7385, lat: 8.9585 },
      },
    ],
  },
  {
    id: 'london-shoreditch',
    name: 'BERNOS LONDON STUDIO',
    shortLabel: 'LONDON STUDIO',
    address: '240 Redchurch St, Shoreditch',
    city: 'London',
    country: 'United Kingdom',
    postalCode: 'E2 8AA',
    phoneHint: '+44 7700 900077',
    coordinates: { lng: -0.0754, lat: 51.5245 },
    landmarks: [
      {
        id: 'dalston',
        label: 'DALSTON',
        area: 'Hackney / Dalston',
        postalCode: 'E8 3RH',
        coordinates: { lng: -0.0751, lat: 51.5462 },
      },
      {
        id: 'soho',
        label: 'SOHO',
        area: 'Soho / West End',
        postalCode: 'W1F 0TH',
        coordinates: { lng: -0.1338, lat: 51.5136 },
      },
      {
        id: 'camden',
        label: 'CAMDEN',
        area: 'Camden Town',
        postalCode: 'NW1 8NH',
        coordinates: { lng: -0.1426, lat: 51.5392 },
      },
      {
        id: 'stratford',
        label: 'STRATFORD',
        area: 'Stratford',
        postalCode: 'E15 1AZ',
        coordinates: { lng: -0.0022, lat: 51.5416 },
      },
      {
        id: 'canary-wharf',
        label: 'CANARY WHARF',
        area: 'Canary Wharf',
        postalCode: 'E14 5AB',
        coordinates: { lng: -0.0235, lat: 51.5054 },
      },
      {
        id: 'brixton',
        label: 'BRIXTON',
        area: 'Brixton',
        postalCode: 'SW9 8JX',
        coordinates: { lng: -0.1145, lat: 51.4613 },
      },
      {
        id: 'greenwich',
        label: 'GREENWICH',
        area: 'Greenwich',
        postalCode: 'SE10 9HT',
        coordinates: { lng: -0.0005, lat: 51.4826 },
      },
    ],
  },
  {
    id: 'nyc-soho',
    name: 'BERNOS NEW YORK STUDIO',
    shortLabel: 'NYC STUDIO',
    address: '142 Mercer St, SoHo',
    city: 'New York',
    country: 'United States',
    postalCode: '10012',
    phoneHint: '+1 212 555 0142',
    coordinates: { lng: -73.9985, lat: 40.7248 },
    landmarks: [
      {
        id: 'tribeca',
        label: 'TRIBECA',
        area: 'Tribeca / Hudson',
        postalCode: '10013',
        coordinates: { lng: -74.0086, lat: 40.7163 },
      },
      {
        id: 'chelsea',
        label: 'CHELSEA',
        area: 'Chelsea / 10th Ave',
        postalCode: '10011',
        coordinates: { lng: -74.0014, lat: 40.7465 },
      },
      {
        id: 'midtown',
        label: 'MIDTOWN',
        area: 'Midtown / 5th Ave',
        postalCode: '10018',
        coordinates: { lng: -73.984, lat: 40.7549 },
      },
      {
        id: 'williamsburg',
        label: 'WILLIAMSBURG',
        area: 'Williamsburg / Bedford',
        postalCode: '11249',
        coordinates: { lng: -73.9571, lat: 40.7145 },
      },
      {
        id: 'dumbo',
        label: 'DUMBO',
        area: 'DUMBO / Brooklyn',
        postalCode: '11201',
        coordinates: { lng: -73.9881, lat: 40.7033 },
      },
      {
        id: 'lower-east',
        label: 'LES',
        area: 'Lower East Side',
        postalCode: '10002',
        coordinates: { lng: -73.9866, lat: 40.715 },
      },
    ],
  },
  {
    id: 'paris-marais',
    name: 'BERNOS PARIS STUDIO',
    shortLabel: 'PARIS STUDIO',
    address: '44 Rue des Archives, Le Marais',
    city: 'Paris',
    country: 'France',
    postalCode: '75004',
    phoneHint: '+33 1 42 78 00 44',
    coordinates: { lng: 2.3578, lat: 48.8588 },
    landmarks: [
      {
        id: 'republique',
        label: 'RÉPUBLIQUE',
        area: 'République / 11e',
        postalCode: '75011',
        coordinates: { lng: 2.3638, lat: 48.8675 },
      },
      {
        id: 'bastille',
        label: 'BASTILLE',
        area: 'Bastille / Roquette',
        postalCode: '75011',
        coordinates: { lng: 2.3692, lat: 48.8532 },
      },
      {
        id: 'louvre',
        label: 'PALais ROYAL',
        area: 'Louvre / Palais Royal',
        postalCode: '75001',
        coordinates: { lng: 2.3376, lat: 48.8635 },
      },
      {
        id: 'saint-germain',
        label: 'ST GERMAIN',
        area: 'Saint-Germain-des-Prés',
        postalCode: '75006',
        coordinates: { lng: 2.3338, lat: 48.854 },
      },
      {
        id: 'montmartre',
        label: 'MONTMARTRE',
        area: 'Montmartre / Pigalle',
        postalCode: '75018',
        coordinates: { lng: 2.3371, lat: 48.8842 },
      },
      {
        id: 'canal-saint-martin',
        label: 'CANAL ST MARTIN',
        area: 'Canal Saint-Martin',
        postalCode: '75010',
        coordinates: { lng: 2.3652, lat: 48.8722 },
      },
    ],
  },
  {
    id: 'tokyo-shibuya',
    name: 'BERNOS TOKYO STUDIO',
    shortLabel: 'TOKYO STUDIO',
    address: '1-22-8 Jinnan, Shibuya-ku',
    city: 'Tokyo',
    country: 'Japan',
    postalCode: '150-0041',
    phoneHint: '+81 3 5555 0122',
    coordinates: { lng: 139.6993, lat: 35.6619 },
    landmarks: [
      {
        id: 'harajuku',
        label: 'HARAJUKU',
        area: 'Harajuku / Meiji-jingumae',
        postalCode: '150-0001',
        coordinates: { lng: 139.7027, lat: 35.6702 },
      },
      {
        id: 'daikanyama',
        label: 'DAIKANYAMA',
        area: 'Daikanyama / Nakameguro',
        postalCode: '150-0034',
        coordinates: { lng: 139.7034, lat: 35.6481 },
      },
      {
        id: 'aoyama',
        label: 'OMOTESANDO',
        area: 'Minami-Aoyama',
        postalCode: '107-0062',
        coordinates: { lng: 139.7126, lat: 35.6652 },
      },
      {
        id: 'shinjuku',
        label: 'SHINJUKU',
        area: 'Shinjuku South',
        postalCode: '160-0022',
        coordinates: { lng: 139.7016, lat: 35.6895 },
      },
      {
        id: 'roppongi',
        label: 'ROPPONGI',
        area: 'Roppongi Hills',
        postalCode: '106-6108',
        coordinates: { lng: 139.7292, lat: 35.6604 },
      },
      {
        id: 'ginza',
        label: 'GINZA',
        area: 'Ginza / Chuo',
        postalCode: '104-0061',
        coordinates: { lng: 139.7671, lat: 35.6717 },
      },
    ],
  },
  {
    id: 'dubai-alserkal',
    name: 'BERNOS DUBAI STUDIO',
    shortLabel: 'DUBAI STUDIO',
    address: 'Warehouse 42, Alserkal Avenue',
    city: 'Dubai',
    country: 'United Arab Emirates',
    postalCode: '00000',
    phoneHint: '+971 4 555 0142',
    coordinates: { lng: 55.2266, lat: 25.1419 },
    landmarks: [
      {
        id: 'jumeirah',
        label: 'JUMEIRAH',
        area: 'Jumeirah 1 / Al Wasl',
        postalCode: '00000',
        coordinates: { lng: 55.2426, lat: 25.1972 },
      },
      {
        id: 'downtown-dubai',
        label: 'DOWNTOWN',
        area: 'Downtown Dubai',
        postalCode: '00000',
        coordinates: { lng: 55.2744, lat: 25.1972 },
      },
      {
        id: 'difc',
        label: 'DIFC',
        area: 'DIFC Gate District',
        postalCode: '00000',
        coordinates: { lng: 55.2806, lat: 25.2111 },
      },
      {
        id: 'dubai-marina',
        label: 'MARINA',
        area: 'Dubai Marina',
        postalCode: '00000',
        coordinates: { lng: 55.1412, lat: 25.0805 },
      },
      {
        id: 'd3',
        label: 'D3 DISTRICT',
        area: 'Dubai Design District',
        postalCode: '00000',
        coordinates: { lng: 55.2994, lat: 25.1869 },
      },
    ],
  },
];

export const DEFAULT_SHOP_LOCATION: ShopLocation = DEFAULT_SHOP_LOCATIONS[0]!;

export function mergeShopLocations(
  builtIn: ShopLocation[] = DEFAULT_SHOP_LOCATIONS,
  customShops: ShopLocation[] = [],
  deletedDefaultIds: string[] = []
): ShopLocation[] {
  const deletedSet = new Set(deletedDefaultIds);
  const byId = new Map<string, ShopLocation>();
  for (const shop of builtIn) {
    if (deletedSet.has(shop.id)) continue;
    byId.set(shop.id, shop);
  }
  for (const custom of customShops) {
    if (!custom || typeof custom.id !== 'string' || !custom.id.trim()) continue;
    byId.set(custom.id, {
      ...custom,
      isCustom: !builtIn.some((b) => b.id === custom.id),
    });
  }
  return Array.from(byId.values());
}

export function resolveActiveShop(
  shops: ShopLocation[],
  activeShopId?: string | null
): ShopLocation {
  if (activeShopId) {
    const exact = shops.find((s) => s.id === activeShopId);
    if (exact) return exact;
  }
  return shops[0] ?? DEFAULT_SHOP_LOCATION;
}

export function removeShopFromState(
  params: {
    customShops: ShopLocation[];
    deletedDefaultIds: string[];
    activeShopId: string;
    shopIdToRemove: string;
  },
  builtIn: ShopLocation[] = DEFAULT_SHOP_LOCATIONS
):
  | {
      ok: true;
      customShops: ShopLocation[];
      deletedDefaultIds: string[];
      activeShopId: string;
      removedShop: ShopLocation;
      shops: ShopLocation[];
    }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'CANNOT_REMOVE_LAST_SHOP';
    } {
  const currentShops = mergeShopLocations(
    builtIn,
    params.customShops,
    params.deletedDefaultIds
  );
  const target = currentShops.find((s) => s.id === params.shopIdToRemove);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND' };
  }
  if (currentShops.length <= 1) {
    return { ok: false, code: 'CANNOT_REMOVE_LAST_SHOP' };
  }

  const nextCustomShops = params.customShops.filter(
    (s) => s.id !== params.shopIdToRemove
  );
  const isBuiltIn = builtIn.some((b) => b.id === params.shopIdToRemove);
  const nextDeletedDefaultIds =
    isBuiltIn && !params.deletedDefaultIds.includes(params.shopIdToRemove)
      ? [...params.deletedDefaultIds, params.shopIdToRemove]
      : [...params.deletedDefaultIds];

  const nextShops = mergeShopLocations(
    builtIn,
    nextCustomShops,
    nextDeletedDefaultIds
  );
  const nextActive = resolveActiveShop(
    nextShops,
    params.activeShopId === params.shopIdToRemove
      ? nextShops[0]?.id
      : params.activeShopId
  );

  return {
    ok: true,
    customShops: nextCustomShops,
    deletedDefaultIds: nextDeletedDefaultIds,
    activeShopId: nextActive.id,
    removedShop: target,
    shops: nextShops,
  };
}
