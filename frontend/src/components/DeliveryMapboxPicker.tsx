import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import {
  AlertTriangle,
  Crosshair,
  Loader2,
  MapPin,
  Navigation,
  Search,
} from 'lucide-react';
import { DEFAULT_SHOP_LOCATION, type ShopLocation } from '../data/shops';
import {
  calculateDeliveryFee,
  formatCurrency,
  isWithinDeliveryZone,
  MAX_COURIER_DELIVERY_RADIUS_KM,
} from '../utils/catalog';
import {
  buildMapboxDirectionsUrl,
  buildMapboxForwardGeocodeUrl,
  buildMapboxReverseGeocodeUrl,
  computeMapBoundsForShop,
  estimateRoadDistanceKm,
  findNearestLandmarkForShop,
  getConfiguredMapboxToken,
  getShopMapLandmarks,
  parseMapboxDirectionsResult,
  parseMapboxGeocodeFeatures,
  projectPointToMapPercent,
  unprojectMapPercentToPoint,
  type LngLatPoint,
  type MapboxAddressSuggestion,
  type StudioMapLandmark,
} from '../utils/mapboxDelivery';

export interface SelectedDeliveryLocation {
  coordinates: LngLatPoint;
  streetAddress?: string;
  city?: string;
  postalCode?: string;
  distanceKm: number;
  durationMin?: number;
  placeName?: string;
  source: 'MAPBOX_ROUTE' | 'MAPBOX_PIN' | 'STUDIO_MAP_PIN' | 'GPS_ESTIMATE';
}

interface DeliveryMapboxPickerProps {
  activeShop?: ShopLocation;
  onSelectLocation: (location: SelectedDeliveryLocation) => void;
  selectedCoordinates: LngLatPoint | null;
  currentDistanceKm: number | null;
  compact?: boolean;
  onSwitchToPickup?: () => void;
}

type LocationPermissionPromptState =
  | 'checking'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'dismissed';

const ROUTE_SOURCE_ID = 'bernos-delivery-route';
const ROUTE_LAYER_ID = 'bernos-delivery-route-line';

// River Thames path waypoints shown only when London Shoreditch Studio is active
const LONDON_THAMES_WAYPOINTS: LngLatPoint[] = [
  { lng: -0.2204, lat: 51.4865 },
  { lng: -0.175, lat: 51.482 },
  { lng: -0.125, lat: 51.498 },
  { lng: -0.114, lat: 51.5085 },
  { lng: -0.075, lat: 51.5065 },
  { lng: -0.032, lat: 51.507 },
  { lng: -0.015, lat: 51.492 },
  { lng: 0.008, lat: 51.495 },
  { lng: 0.035, lat: 51.505 },
  { lng: 0.0696, lat: 51.502 },
];

function createStudioOriginMarkerElement(label: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className =
    'bg-[#101010] text-[#C1FF00] border border-[#C1FF00] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em] shadow-md whitespace-nowrap';
  el.textContent = label;
  return el;
}

function createDestinationMarkerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.className =
    'w-5 h-5 rounded-full bg-[#C1FF00] border-[3px] border-[#101010] shadow-lg cursor-grab active:cursor-grabbing';
  el.title = 'Drag to adjust delivery drop-off pin';
  return el;
}

export function DeliveryMapboxPicker({
  activeShop = DEFAULT_SHOP_LOCATION,
  onSelectLocation,
  selectedCoordinates,
  currentDistanceKm,
  compact = false,
  onSwitchToPickup,
}: DeliveryMapboxPickerProps) {
  const tokenStatus = getConfiguredMapboxToken();
  const mapboxToken = tokenStatus.valid ? tokenStatus.token : null;

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const studioSurfaceRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const originMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const originMarkerElRef = useRef<HTMLDivElement | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const isDraggingPinRef = useRef(false);
  const autoLocatedRef = useRef(false);
  const activeShopRef = useRef(activeShop);
  activeShopRef.current = activeShop;
  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;

  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<MapboxAddressSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapRuntimeError, setMapRuntimeError] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [permissionPromptState, setPermissionPromptState] =
    useState<LocationPermissionPromptState>(() =>
      selectedCoordinates ? 'dismissed' : 'prompt'
    );
  const [routeInfo, setRouteInfo] = useState<{
    placeName: string;
    distanceKm: number;
    durationMin?: number;
  } | null>(null);

  const landmarks = useMemo(() => getShopMapLandmarks(activeShop), [activeShop]);
  const mapBounds = useMemo(
    () => computeMapBoundsForShop(activeShop.coordinates, landmarks),
    [activeShop.coordinates, landmarks]
  );

  const thamesSvgPath = useMemo(() => {
    if (activeShop.id !== 'london-shoreditch') return '';
    return LONDON_THAMES_WAYPOINTS.map((pt, idx) => {
      const { xPct, yPct } = projectPointToMapPercent(pt, mapBounds);
      return `${idx === 0 ? 'M' : 'L'} ${xPct} ${yPct}`;
    }).join(' ');
  }, [activeShop.id, mapBounds]);

  const originMapPos = projectPointToMapPercent(
    activeShop.coordinates,
    mapBounds
  );
  const activeDestMapPos = selectedCoordinates
    ? projectPointToMapPercent(selectedCoordinates, mapBounds)
    : null;

  const drawRouteOnMap = (coords: [number, number][]) => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const existing = map.getSource(ROUTE_SOURCE_ID) as
      | mapboxgl.GeoJSONSource
      | undefined;

    const featureCollection = {
      type: 'FeatureCollection' as const,
      features:
        coords.length >= 2
          ? [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: {
                  type: 'LineString' as const,
                  coordinates: coords,
                },
              },
            ]
          : [],
    };

    if (existing) {
      existing.setData(featureCollection);
      return;
    }

    if (coords.length >= 2) {
      map.addSource(ROUTE_SOURCE_ID, {
        type: 'geojson',
        data: featureCollection,
      });
      map.addLayer({
        id: ROUTE_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#101010',
          'line-width': 3.5,
          'line-opacity': 0.85,
        },
      });
    }
  };

  useEffect(() => {
    if (!selectedCoordinates) {
      setRouteInfo(null);
      if (destMarkerRef.current) {
        destMarkerRef.current.remove();
        destMarkerRef.current = null;
      }
      drawRouteOnMap([]);
    }
  }, [selectedCoordinates]);

  const resolveRouteToPoint = async (
    destination: LngLatPoint,
    knownAddress?: Partial<MapboxAddressSuggestion>,
    fallbackSource: SelectedDeliveryLocation['source'] = 'STUDIO_MAP_PIN'
  ) => {
    const shop = activeShopRef.current;
    setLocationError(null);

    if (mapRef.current && mapboxToken) {
      if (destMarkerRef.current) {
        destMarkerRef.current.setLngLat([destination.lng, destination.lat]);
      } else {
        const marker = new mapboxgl.Marker({
          element: createDestinationMarkerElement(),
          draggable: true,
        })
          .setLngLat([destination.lng, destination.lat])
          .addTo(mapRef.current);

        marker.on('dragend', () => {
          const pos = marker.getLngLat();
          void resolveRouteToPoint({ lng: pos.lng, lat: pos.lat });
        });
        destMarkerRef.current = marker;
      }

      const bounds = new mapboxgl.LngLatBounds()
        .extend([shop.coordinates.lng, shop.coordinates.lat])
        .extend([destination.lng, destination.lat]);
      mapRef.current.fitBounds(bounds, {
        padding: { top: 48, bottom: 42, left: 48, right: 54 },
        maxZoom: 14,
        duration: 550,
      });
    }

    if (!mapboxToken) {
      const estKm = estimateRoadDistanceKm(shop.coordinates, destination);
      const nearest = findNearestLandmarkForShop(destination, shop);
      const placeLabel =
        knownAddress?.placeName ||
        (fallbackSource === 'GPS_ESTIMATE'
          ? 'Current GPS location'
          : `Near ${nearest.area}`);
      setRouteInfo({
        placeName: placeLabel,
        distanceKm: estKm,
      });
      onSelectRef.current({
        coordinates: destination,
        streetAddress: knownAddress?.streetAddress,
        city: knownAddress?.city ?? shop.city,
        postalCode: knownAddress?.postalCode,
        distanceKm: estKm,
        placeName: placeLabel,
        source: fallbackSource,
      });
      return;
    }

    let resolvedStreet = knownAddress?.streetAddress;
    let resolvedCity = knownAddress?.city;
    let resolvedPostal = knownAddress?.postalCode;
    let resolvedPlaceName = knownAddress?.placeName;

    if (!resolvedStreet) {
      try {
        const reverseRes = await fetch(
          buildMapboxReverseGeocodeUrl(destination, mapboxToken)
        );
        if (reverseRes.ok) {
          const reverseData = await reverseRes.json();
          const parsed = parseMapboxGeocodeFeatures(reverseData)[0];
          if (parsed) {
            resolvedStreet = parsed.streetAddress;
            resolvedCity = parsed.city;
            resolvedPostal = parsed.postalCode;
            resolvedPlaceName = parsed.placeName;
          }
        }
      } catch {
        // Keep coordinate fallback cleanly
      }
    }

    try {
      const dirRes = await fetch(
        buildMapboxDirectionsUrl(shop.coordinates, destination, mapboxToken)
      );
      if (dirRes.ok) {
        const dirJson = await dirRes.json();
        const parsedRoute = parseMapboxDirectionsResult(dirJson);
        if (parsedRoute) {
          drawRouteOnMap(parsedRoute.routeCoordinates);
          setRouteInfo({
            placeName: resolvedPlaceName || 'Pinned delivery spot',
            distanceKm: parsedRoute.distanceKm,
            durationMin: parsedRoute.durationMin,
          });
          onSelectRef.current({
            coordinates: destination,
            streetAddress: resolvedStreet,
            city: resolvedCity || shop.city,
            postalCode: resolvedPostal,
            distanceKm: parsedRoute.distanceKm,
            durationMin: parsedRoute.durationMin,
            placeName: resolvedPlaceName,
            source: 'MAPBOX_ROUTE',
          });
          return;
        }
      }
    } catch {
      // Fallback to road-adjusted geodesic estimate below
    }

    const fallbackKm = estimateRoadDistanceKm(shop.coordinates, destination);
    drawRouteOnMap([
      [shop.coordinates.lng, shop.coordinates.lat],
      [destination.lng, destination.lat],
    ]);
    setRouteInfo({
      placeName: resolvedPlaceName || 'Pinned delivery spot',
      distanceKm: fallbackKm,
    });
    onSelectRef.current({
      coordinates: destination,
      streetAddress: resolvedStreet,
      city: resolvedCity || shop.city,
      postalCode: resolvedPostal,
      distanceKm: fallbackKm,
      placeName: resolvedPlaceName,
      source: 'MAPBOX_PIN',
    });
  };
  const resolveRouteToPointRef = useRef(resolveRouteToPoint);
  resolveRouteToPointRef.current = resolveRouteToPoint;
  const selectedCoordinatesRef = useRef(selectedCoordinates);
  selectedCoordinatesRef.current = selectedCoordinates;

  // Initialize Mapbox GL map only when a valid pk.* token is present
  useEffect(() => {
    if (!mapboxToken || !mapContainerRef.current) return;

    let cancelled = false;
    let mapInstance: mapboxgl.Map | null = null;
    const initialShop = activeShopRef.current;

    try {
      mapboxgl.accessToken = mapboxToken;
      mapInstance = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: 'mapbox://styles/mapbox/light-v11',
        center: [initialShop.coordinates.lng, initialShop.coordinates.lat],
        zoom: 12.2,
        attributionControl: false,
      });

      mapInstance.addControl(
        new mapboxgl.NavigationControl({ showCompass: false }),
        'bottom-right'
      );

      const originEl = createStudioOriginMarkerElement(
        initialShop.shortLabel || initialShop.name
      );
      originMarkerElRef.current = originEl;
      const originMarker = new mapboxgl.Marker({
        element: originEl,
        anchor: 'bottom',
      })
        .setLngLat([initialShop.coordinates.lng, initialShop.coordinates.lat])
        .addTo(mapInstance);
      originMarkerRef.current = originMarker;

      mapInstance.on('load', () => {
        if (!cancelled) {
          setMapReady(true);
          setMapRuntimeError(null);
          if (selectedCoordinatesRef.current) {
            void resolveRouteToPointRef.current(selectedCoordinatesRef.current);
          }
        }
      });

      mapInstance.on('error', () => {
        if (!cancelled) {
          setMapRuntimeError(
            'Live Mapbox street tiles unavailable — using studio dispatch map.'
          );
        }
      });

      mapInstance.on('click', (event) => {
        void resolveRouteToPointRef.current({
          lng: event.lngLat.lng,
          lat: event.lngLat.lat,
        });
      });

      mapRef.current = mapInstance;
    } catch {
      setMapRuntimeError(
        'Live Mapbox GL unavailable in this browser — using studio dispatch map.'
      );
    }

    return () => {
      cancelled = true;
      originMarkerRef.current = null;
      originMarkerElRef.current = null;
      destMarkerRef.current = null;
      mapRef.current = null;
      setMapReady(false);
      if (mapInstance) {
        mapInstance.remove();
      }
    };
  }, [mapboxToken]);

  // Re-center Mapbox map & origin marker dynamically when Admin switches active shop
  useEffect(() => {
    const map = mapRef.current;
    if (originMarkerRef.current) {
      originMarkerRef.current.setLngLat([
        activeShop.coordinates.lng,
        activeShop.coordinates.lat,
      ]);
    }
    if (originMarkerElRef.current) {
      originMarkerElRef.current.textContent =
        activeShop.shortLabel || activeShop.name;
    }
    if (map) {
      map.flyTo({
        center: [activeShop.coordinates.lng, activeShop.coordinates.lat],
        zoom: 12.2,
        duration: 600,
      });
    }
  }, [
    activeShop.id,
    activeShop.coordinates.lng,
    activeShop.coordinates.lat,
    activeShop.shortLabel,
    activeShop.name,
  ]);

  // Debounced Mapbox Geocoding autocomplete biased around activeShop
  useEffect(() => {
    if (!mapboxToken) {
      setSuggestions([]);
      return;
    }
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          buildMapboxForwardGeocodeUrl(
            trimmed,
            mapboxToken,
            activeShopRef.current.coordinates
          ),
          { signal: controller.signal }
        );
        if (!res.ok) {
          setSuggestions([]);
          return;
        }
        const json = await res.json();
        setSuggestions(parseMapboxGeocodeFeatures(json));
      } catch {
        if (!controller.signal.aborted) {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 260);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    searchQuery,
    mapboxToken,
    activeShop.coordinates.lng,
    activeShop.coordinates.lat,
  ]);

  const handleUseMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setPermissionPromptState('denied');
      setLocationError(
        'Location services are unavailable in this browser. Click or drag directly on the map.'
      );
      return;
    }
    setLocating(true);
    setLocationError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        setPermissionPromptState('granted');
        void resolveRouteToPoint(
          {
            lng: position.coords.longitude,
            lat: position.coords.latitude,
          },
          undefined,
          'GPS_ESTIMATE'
        );
      },
      (error) => {
        setLocating(false);
        if (error && error.code === error.PERMISSION_DENIED) {
          setPermissionPromptState('denied');
          setLocationError(
            'Browser location permission was denied. Pin your spot directly on the map or search an address.'
          );
        } else {
          setPermissionPromptState('dismissed');
          setLocationError(
            'Could not read GPS location right now. Click anywhere on the map to set your drop-off pin.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleUseMyLocationRef = useRef(handleUseMyLocation);
  handleUseMyLocationRef.current = handleUseMyLocation;

  useEffect(() => {
    if (selectedCoordinatesRef.current) {
      setPermissionPromptState('dismissed');
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.permissions ||
      typeof navigator.permissions.query !== 'function'
    ) {
      setPermissionPromptState('prompt');
      return;
    }

    let cancelled = false;
    let statusObj: PermissionStatus | null = null;

    navigator.permissions
      .query({ name: 'geolocation' })
      .then((status) => {
        if (cancelled) return;
        statusObj = status;
        const applyState = (state: PermissionState) => {
          if (cancelled) return;
          if (state === 'granted') {
            setPermissionPromptState('granted');
            if (!autoLocatedRef.current && !selectedCoordinatesRef.current) {
              autoLocatedRef.current = true;
              handleUseMyLocationRef.current();
            }
          } else if (state === 'denied') {
            setPermissionPromptState('denied');
          } else {
            setPermissionPromptState('prompt');
          }
        };
        applyState(status.state);
        status.onchange = () => applyState(status.state);
      })
      .catch(() => {
        if (!cancelled) {
          setPermissionPromptState('prompt');
        }
      });

    return () => {
      cancelled = true;
      if (statusObj) {
        statusObj.onchange = null;
      }
    };
  }, []);

  const handlePickSuggestion = (suggestion: MapboxAddressSuggestion) => {
    setSuggestions([]);
    setSearchQuery(suggestion.placeName);
    void resolveRouteToPoint(suggestion.coordinates, suggestion, 'MAPBOX_ROUTE');
  };

  const pickPointFromSurfaceEvent = (
    clientX: number,
    clientY: number,
    source: SelectedDeliveryLocation['source'] = 'STUDIO_MAP_PIN'
  ) => {
    const surface = studioSurfaceRef.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const xPct = ((clientX - rect.left) / rect.width) * 100;
    const yPct = ((clientY - rect.top) / rect.height) * 100;
    const point = unprojectMapPercentToPoint(xPct, yPct, mapBounds);
    const estKm = estimateRoadDistanceKm(activeShop.coordinates, point);
    const nearest = findNearestLandmarkForShop(point, activeShop);
    const label = `Near ${nearest.area}`;

    setLocationError(null);
    setRouteInfo({ placeName: label, distanceKm: estKm });
    onSelectRef.current({
      coordinates: point,
      city: activeShop.city,
      postalCode: nearest.postalCode || activeShop.postalCode,
      distanceKm: estKm,
      placeName: label,
      source,
    });
  };

  const handleSurfacePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (event.button !== 0) return;
    isDraggingPinRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    pickPointFromSurfaceEvent(event.clientX, event.clientY);
  };

  const handleSurfacePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (!isDraggingPinRef.current) return;
    pickPointFromSurfaceEvent(event.clientX, event.clientY);
  };

  const handleSurfacePointerUp = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (!isDraggingPinRef.current) return;
    isDraggingPinRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handlePickLandmark = (landmark: StudioMapLandmark) => {
    const estKm = estimateRoadDistanceKm(
      activeShop.coordinates,
      landmark.coordinates
    );
    const label = `${landmark.area} (${landmark.postalCode})`;
    setLocationError(null);
    setRouteInfo({ placeName: label, distanceKm: estKm });
    onSelectRef.current({
      coordinates: landmark.coordinates,
      city: activeShop.city,
      postalCode: landmark.postalCode,
      distanceKm: estKm,
      placeName: label,
      source: 'STUDIO_MAP_PIN',
    });
  };

  const isMapboxLive = Boolean(mapboxToken && !mapRuntimeError);
  const displayDistanceKm = routeInfo?.distanceKm ?? currentDistanceKm;
  const computedDriverFee =
    displayDistanceKm !== null ? calculateDeliveryFee(displayDistanceKm) : null;
  const isOutsideDeliveryZone =
    displayDistanceKm !== null && !isWithinDeliveryZone(displayDistanceKm);
  const showPermissionBanner =
    (permissionPromptState === 'prompt' || permissionPromptState === 'denied') &&
    (!selectedCoordinates || permissionPromptState === 'denied');

  return (
    <div
      data-testid="mapbox-delivery-picker"
      data-mapbox-active={isMapboxLive}
      data-active-shop={activeShop.id}
      className="bg-[#E8E7E0] border border-[#101010]/25 p-3.5 flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Navigation
            className="w-3.5 h-3.5 text-[#101010] shrink-0"
            aria-hidden="true"
          />
          <span className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010] truncate">
            PICK DELIVERY SPOT · {activeShop.city.toUpperCase()}
          </span>
        </div>

        <button
          type="button"
          disabled={locating}
          onClick={handleUseMyLocation}
          className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] disabled:opacity-50 text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer whitespace-nowrap"
        >
          {locating ? (
            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          ) : (
            <Crosshair className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{locating ? 'LOCATING...' : 'USE MY LOCATION'}</span>
        </button>
      </div>

      {showPermissionBanner && (
        <div
          data-testid="location-permission-banner"
          className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-3 flex flex-col gap-2.5"
        >
          <div className="flex items-start gap-2">
            <Crosshair
              className="w-4 h-4 text-[#C1FF00] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex flex-col gap-0.5 min-w-0">
              <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#C1FF00]">
                {permissionPromptState === 'denied'
                  ? 'BROWSER LOCATION PERMISSION BLOCKED'
                  : 'ALLOW LOCATION TO PINPOINT DELIVERY SPOT'}
              </p>
              <p className="font-body text-[11px] leading-[1.4] text-[#F1F0EA]/80">
                {permissionPromptState === 'denied'
                  ? 'Location access was declined. Enable location in browser settings to retry, or click anywhere on the map below to set your drop-off pin manually.'
                  : `Share your current location once so we can pinpoint your drop-off spot on the map and calculate driver distance from ${activeShop.name} (${activeShop.city}).`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={locating}
              onClick={handleUseMyLocation}
              className="bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
            >
              {locating
                ? 'REQUESTING LOCATION...'
                : permissionPromptState === 'denied'
                  ? 'RETRY PERMISSION'
                  : 'ALLOW & PINPOINT'}
            </button>
            <button
              type="button"
              onClick={() => setPermissionPromptState('dismissed')}
              className="border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] cursor-pointer"
            >
              {permissionPromptState === 'denied' ? 'DISMISS' : 'PICK MANUALLY'}
            </button>
          </div>
        </div>
      )}

      {isMapboxLive ? (
        <>
          <div className="relative">
            <label htmlFor="mapbox-address-search" className="sr-only">
              Search delivery address via Mapbox
            </label>
            <div className="relative flex items-center">
              <Search
                className="w-3.5 h-3.5 text-[#101010]/55 absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="mapbox-address-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${activeShop.city} street, postcode, or drop pin on map...`}
                className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] pl-8 pr-8 py-2 font-body text-[12.5px] text-[#101010] outline-none"
              />
              {searching && (
                <Loader2
                  className="w-3.5 h-3.5 text-[#101010]/60 animate-spin absolute right-3"
                  aria-hidden="true"
                />
              )}
            </div>

            {suggestions.length > 0 && (
              <ul
                role="listbox"
                aria-label="Mapbox address suggestions"
                className="absolute left-0 right-0 top-full z-20 mt-1 bg-white border border-[#101010] shadow-lg divide-y divide-[#101010]/10 max-h-48 overflow-y-auto"
              >
                {suggestions.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handlePickSuggestion(item)}
                      className="w-full text-left px-3 py-2 font-body text-[12px] text-[#101010] hover:bg-[#C1FF00]/35 flex items-start gap-2 cursor-pointer"
                    >
                      <MapPin
                        className="w-3.5 h-3.5 text-[#101010]/65 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="leading-[1.35]">{item.placeName}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div
            className={`relative w-full ${
              compact ? 'h-[165px]' : 'h-[205px] sm:h-[225px]'
            } border border-[#101010]/25 bg-[#D8D7D2] overflow-hidden`}
          >
            <div ref={mapContainerRef} className="w-full h-full" />
            {!mapReady && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#D8D7D2]/80 font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                LOADING {activeShop.city.toUpperCase()} STREET MAP...
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <div
            ref={studioSurfaceRef}
            data-testid="studio-interactive-map"
            onPointerDown={handleSurfacePointerDown}
            onPointerMove={handleSurfacePointerMove}
            onPointerUp={handleSurfacePointerUp}
            className={`relative w-full ${
              compact ? 'h-[175px]' : 'h-[215px] sm:h-[235px]'
            } border border-[#101010] bg-[#F4F3EE] overflow-hidden select-none touch-none cursor-crosshair`}
          >
            {/* Architectural Dispatch Grid, Compass Crosshairs & Concentric Distance Rings */}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {/* Grid lines */}
              {[20, 40, 60, 80].map((pos) => (
                <g key={pos}>
                  <line
                    x1={pos}
                    y1={0}
                    x2={pos}
                    y2={100}
                    stroke="#101010"
                    strokeOpacity="0.08"
                    strokeWidth="0.3"
                  />
                  <line
                    x1={0}
                    y1={pos}
                    x2={100}
                    y2={pos}
                    stroke="#101010"
                    strokeOpacity="0.08"
                    strokeWidth="0.3"
                  />
                </g>
              ))}

              {/* Principal studio axes */}
              <line
                x1={originMapPos.xPct}
                y1={0}
                x2={originMapPos.xPct}
                y2={100}
                stroke="#101010"
                strokeOpacity="0.1"
                strokeDasharray="1 1.5"
                strokeWidth="0.35"
              />
              <line
                x1={0}
                y1={originMapPos.yPct}
                x2={100}
                y2={originMapPos.yPct}
                stroke="#101010"
                strokeOpacity="0.1"
                strokeDasharray="1 1.5"
                strokeWidth="0.35"
              />

              {/* Distance rings centered on Active Studio Origin */}
              <circle
                cx={originMapPos.xPct}
                cy={originMapPos.yPct}
                r="13"
                fill="none"
                stroke="#101010"
                strokeOpacity="0.14"
                strokeDasharray="1.2 1.2"
                strokeWidth="0.35"
              />
              <circle
                cx={originMapPos.xPct}
                cy={originMapPos.yPct}
                r="26"
                fill="none"
                stroke="#101010"
                strokeOpacity="0.14"
                strokeDasharray="1.2 1.2"
                strokeWidth="0.35"
              />
              <circle
                cx={originMapPos.xPct}
                cy={originMapPos.yPct}
                r="42"
                fill="none"
                stroke="#101010"
                strokeOpacity="0.14"
                strokeDasharray="1.2 1.2"
                strokeWidth="0.35"
              />

              {/* River Thames contour when London Shoreditch Studio is selected */}
              {thamesSvgPath && (
                <path
                  d={thamesSvgPath}
                  fill="none"
                  stroke="#101010"
                  strokeOpacity="0.2"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Active route vector from Studio to Pinned Drop-off */}
              {activeDestMapPos && (
                <line
                  x1={originMapPos.xPct}
                  y1={originMapPos.yPct}
                  x2={activeDestMapPos.xPct}
                  y2={activeDestMapPos.yPct}
                  stroke="#101010"
                  strokeWidth="1.2"
                  strokeDasharray="2.2 1.4"
                />
              )}
            </svg>

            {/* Map Scale / Active City Studio Badge */}
            <div className="absolute top-2 left-2 pointer-events-none bg-[#101010]/85 text-[#F1F0EA] px-2 py-0.5 font-body text-[9px] tracking-[0.05em]">
              {activeShop.city.toUpperCase()} STUDIO DISPATCH MAP · CLICK OR DRAG TO PIN
            </div>

            {/* Clickable City Area Markers directly on the map */}
            {landmarks.map((landmark) => {
              const pos = projectPointToMapPercent(
                landmark.coordinates,
                mapBounds
              );
              const isSelectedLandmark =
                selectedCoordinates !== null &&
                Math.abs(selectedCoordinates.lng - landmark.coordinates.lng) <
                  0.005 &&
                Math.abs(selectedCoordinates.lat - landmark.coordinates.lat) <
                  0.005;
              return (
                <button
                  key={landmark.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePickLandmark(landmark);
                  }}
                  style={{ left: `${pos.xPct}%`, top: `${pos.yPct}%` }}
                  aria-label={`Pin delivery location at ${landmark.area}`}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 border font-body text-[9px] tracking-[0.04em] cursor-pointer transition-colors whitespace-nowrap ${
                    isSelectedLandmark
                      ? 'bg-[#C1FF00] text-[#101010] border-[#101010] font-semibold z-10 shadow-sm'
                      : 'bg-white/90 hover:bg-[#C1FF00] text-[#101010] border-[#101010]/40 z-[5]'
                  }`}
                >
                  {landmark.label}
                </button>
              );
            })}

            {/* Active Studio Origin Pin */}
            <div
              style={{
                left: `${originMapPos.xPct}%`,
                top: `${originMapPos.yPct}%`,
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10 flex flex-col items-center"
            >
              <span className="bg-[#101010] text-[#C1FF00] border border-[#C1FF00] px-1.5 py-0.5 font-body text-[9px] font-semibold tracking-[0.04em] whitespace-nowrap shadow">
                {activeShop.shortLabel || activeShop.name}
              </span>
            </div>

            {/* Dropped Customer Delivery Pin */}
            {activeDestMapPos && (
              <div
                data-testid="map-delivery-pin"
                style={{
                  left: `${activeDestMapPos.xPct}%`,
                  top: `${activeDestMapPos.yPct}%`,
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-20 flex flex-col items-center"
              >
                {displayDistanceKm !== null && (
                  <span className="mb-1 bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[9px] font-semibold tracking-[0.04em] tabular-nums whitespace-nowrap shadow">
                    {displayDistanceKm} KM
                  </span>
                )}
                <span className="w-4 h-4 rounded-full bg-[#C1FF00] border-[3px] border-[#101010] shadow-md" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Live Map Route & Distance Readout */}
      <div className="bg-[#F8F7F3] border border-[#101010]/20 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-body text-[11px] font-semibold text-[#101010] truncate">
            {displayDistanceKm !== null
              ? routeInfo?.placeName || 'Pinned delivery location'
              : 'No spot pinned on the map yet'}
          </p>
          <p className="font-body text-[10.5px] text-[#101010]/70">
            {displayDistanceKm !== null
              ? `From ${activeShop.name} (${activeShop.city} ${activeShop.postalCode}) · click or drag map to move pin`
              : isMapboxLive
                ? 'Search an address, click the map, or tap Use My Location.'
                : `Click anywhere on the ${activeShop.city} map or tap a district to set distance.`}
          </p>
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          {displayDistanceKm !== null && computedDriverFee !== null ? (
            <span
              data-testid="map-distance-badge"
              className="bg-[#101010] text-[#C1FF00] px-2 py-1 font-body text-[10.5px] font-semibold tracking-[0.04em] tabular-nums whitespace-nowrap"
            >
              {displayDistanceKm} KM · {formatCurrency(computedDriverFee)} DRIVER
            </span>
          ) : (
            <span className="border border-[#101010]/30 bg-white text-[#101010] px-2 py-1 font-body text-[10px] tracking-[0.04em] whitespace-nowrap">
              PIN LOCATION
            </span>
          )}
        </div>
      </div>

      {isOutsideDeliveryZone && (
        <div
          data-testid="out-of-delivery-zone-banner"
          role="alert"
          className="bg-[#fee2e2] border border-[#991b1b] text-[#991b1b] p-3 flex flex-col gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <p className="font-body text-[11px] font-semibold tracking-[0.04em]">
                OUTSIDE {MAX_COURIER_DELIVERY_RADIUS_KM} KM COURIER DELIVERY ZONE (
                {displayDistanceKm} KM)
              </p>
              <p className="font-body text-[11px] leading-[1.4]">
                Local courier dispatch serves within{' '}
                {MAX_COURIER_DELIVERY_RADIUS_KM} km of {activeShop.name} (
                {activeShop.city}). Move the pin closer or switch to free studio
                pick up.
              </p>
            </div>
          </div>
          {onSwitchToPickup && (
            <button
              type="button"
              onClick={onSwitchToPickup}
              className="self-start bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer"
            >
              SWITCH TO PICK UP (FREE)
            </button>
          )}
        </div>
      )}

      {!isMapboxLive && (
        <p className="font-body text-[10.5px] leading-[1.35] text-[#101010]/65">
          {mapRuntimeError
            ? mapRuntimeError
            : tokenStatus.reason === 'SECRET_TOKEN_NOT_ALLOWED'
              ? 'VITE_MAPBOX_ACCESS_TOKEN must be a public pk.* token to switch to live Mapbox street tiles.'
              : 'Live Mapbox street search & turn-by-turn routing activate automatically once VITE_MAPBOX_ACCESS_TOKEN is set.'}
        </p>
      )}

      {locationError && (
        <p role="alert" className="font-body text-[11px] text-[#B91C1C]">
          {locationError}
        </p>
      )}
    </div>
  );
}
