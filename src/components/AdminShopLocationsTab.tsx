import { useState, type FormEvent } from 'react';
import {
  Check,
  Crosshair,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { ShopLocation } from '../data/shops';
import {
  buildGoogleMapsPinUrl,
  buildMapboxForwardGeocodeUrl,
  buildMapboxReverseGeocodeUrl,
  formatCoordinatesShort,
  getConfiguredMapboxToken,
  parseMapboxGeocodeFeatures,
  type MapboxAddressSuggestion,
} from '../utils/mapboxDelivery';

interface AdminShopLocationsTabProps {
  shops: ShopLocation[];
  activeShop: ShopLocation;
  deletedDefaultShopIds?: string[];
  isAdminManager: boolean;
  onSelectActiveShop: (shopId: string) => Promise<void>;
  onSaveCustomShop: (input: {
    id?: string;
    name: string;
    shortLabel?: string;
    address: string;
    city: string;
    country: string;
    postalCode?: string;
    phoneHint?: string;
    coordinates: { lng: number; lat: number };
    setActive?: boolean;
  }) => Promise<void>;
  onDeleteCustomShop: (shopId: string) => Promise<void>;
  onRestoreDefaultShops?: () => Promise<void>;
}

export function AdminShopLocationsTab({
  shops,
  activeShop,
  deletedDefaultShopIds = [],
  isAdminManager,
  onSelectActiveShop,
  onSaveCustomShop,
  onDeleteCustomShop,
  onRestoreDefaultShops,
}: AdminShopLocationsTabProps) {
  const tokenStatus = getConfiguredMapboxToken();
  const mapboxToken = tokenStatus.valid ? tokenStatus.token : null;

  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [restoringDefaults, setRestoringDefaults] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<MapboxAddressSuggestion[]>([]);
  const [locatingGps, setLocatingGps] = useState(false);

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [phoneHint, setPhoneHint] = useState('');
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [activateOnSave, setActivateOnSave] = useState(true);
  const [savingShop, setSavingShop] = useState(false);

  const canRemoveAnyShop = isAdminManager && shops.length > 1;

  const handleSelectShop = async (shop: ShopLocation) => {
    if (!isAdminManager || shop.id === activeShop.id) return;
    setSelectingId(shop.id);
    setConfirmRemoveId(null);
    setActionError(null);
    setActionMsg(null);
    try {
      await onSelectActiveShop(shop.id);
      setActionMsg(
        `Storefront map & checkout origin switched to ${shop.name} (${shop.city}, ${shop.country}).`
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not update active shop location.'
      );
    } finally {
      setSelectingId(null);
    }
  };

  const handleDeleteShop = async (shop: ShopLocation) => {
    if (!canRemoveAnyShop) return;
    setDeletingId(shop.id);
    setActionError(null);
    setActionMsg(null);
    try {
      await onDeleteCustomShop(shop.id);
      setConfirmRemoveId(null);
      setActionMsg(`Removed shop location ${shop.name} (${shop.city}).`);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not remove shop location.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleRestoreDefaults = async () => {
    if (!isAdminManager || !onRestoreDefaultShops || restoringDefaults) return;
    setRestoringDefaults(true);
    setActionError(null);
    setActionMsg(null);
    try {
      await onRestoreDefaultShops();
      setConfirmRemoveId(null);
      setActionMsg('Restored removed flagship studio locations.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not restore preset shops.'
      );
    } finally {
      setRestoringDefaults(false);
    }
  };

  const handleSearchPlace = async () => {
    if (!mapboxToken || searchQuery.trim().length < 2) return;
    setSearching(true);
    try {
      const res = await fetch(
        buildMapboxForwardGeocodeUrl(
          searchQuery.trim(),
          mapboxToken,
          activeShop.coordinates
        )
      );
      if (res.ok) {
        const json = await res.json();
        setSuggestions(parseMapboxGeocodeFeatures(json));
      } else {
        setSuggestions([]);
      }
    } catch {
      setSuggestions([]);
    } finally {
      setSearching(false);
    }
  };

  const handlePickSuggestion = (item: MapboxAddressSuggestion) => {
    setSuggestions([]);
    const parts = item.placeName.split(',').map((p) => p.trim());
    const guessCountry = parts.length >= 2 ? parts[parts.length - 1] : '';
    const resolvedCity = item.city || parts[1] || '';

    if (!name.trim() && resolvedCity) {
      setName(`BERNOS ${resolvedCity.toUpperCase()} STUDIO`);
    }
    setAddress(item.streetAddress);
    if (resolvedCity) setCity(resolvedCity);
    if (item.postalCode) setPostalCode(item.postalCode);
    if (guessCountry && !country.trim()) setCountry(guessCountry);
    setLatInput(item.coordinates.lat.toFixed(4));
    setLngInput(item.coordinates.lng.toFixed(4));
    setSearchQuery(item.placeName);
  };

  const handleFillFromGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setActionError('GPS location services are unavailable in this browser.');
      return;
    }
    setLocatingGps(true);
    setActionError(null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lng = Math.round(pos.coords.longitude * 10000) / 10000;
        const lat = Math.round(pos.coords.latitude * 10000) / 10000;
        setLatInput(String(lat));
        setLngInput(String(lng));

        if (mapboxToken) {
          try {
            const res = await fetch(
              buildMapboxReverseGeocodeUrl({ lng, lat }, mapboxToken)
            );
            if (res.ok) {
              const json = await res.json();
              const parsed = parseMapboxGeocodeFeatures(json)[0];
              if (parsed) {
                if (!address.trim()) setAddress(parsed.streetAddress);
                if (!city.trim() && parsed.city) setCity(parsed.city);
                if (!postalCode.trim() && parsed.postalCode) {
                  setPostalCode(parsed.postalCode);
                }
                const parts = parsed.placeName.split(',').map((p) => p.trim());
                const lastPart = parts[parts.length - 1];
                if (!country.trim() && parts.length >= 2 && lastPart) {
                  setCountry(lastPart);
                }
              }
            }
          } catch {
            // Keep coordinates filled cleanly
          }
        }
        setLocatingGps(false);
      },
      () => {
        setLocatingGps(false);
        setActionError(
          'Could not read current GPS location. Enter coordinates manually or allow browser location permission.'
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSubmitCustomShop = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAdminManager || savingShop) return;

    const lat = Number(latInput);
    const lng = Number(lngInput);
    const cleanPostal = postalCode.trim();
    const cleanPhone = phoneHint.trim();
    const phoneDigits = cleanPhone.replace(/\D/g, '').length;
    if (
      name.trim().length < 2 ||
      address.trim().length < 3 ||
      city.trim().length < 2 ||
      country.trim().length < 2 ||
      cleanPostal.length < 2 ||
      /^0+$/.test(cleanPostal) ||
      phoneDigits < 6 ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -85 ||
      lat > 85 ||
      lng < -180 ||
      lng > 180
    ) {
      setActionError(
        'Enter studio name, street address, city, country, non-placeholder postal code, contact phone (6+ digits), and valid coordinates (lat -85..85, lng -180..180).'
      );
      return;
    }

    setSavingShop(true);
    setActionError(null);
    setActionMsg(null);
    try {
      await onSaveCustomShop({
        name: name.trim().toUpperCase(),
        address: address.trim(),
        city: city.trim(),
        country: country.trim(),
        postalCode: cleanPostal,
        phoneHint: cleanPhone,
        coordinates: { lat, lng },
        setActive: activateOnSave,
      });
      setActionMsg(
        `${name.trim().toUpperCase()} saved${activateOnSave ? ' and set as active dispatch & pickup origin.' : '.'}`
      );
      setName('');
      setAddress('');
      setCity('');
      setCountry('');
      setPostalCode('');
      setPhoneHint('');
      setLatInput('');
      setLngInput('');
      setSearchQuery('');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not save custom shop location.'
      );
    } finally {
      setSavingShop(false);
    }
  };

  return (
    <div className="flex flex-col gap-6" data-testid="admin-shop-locations-tab">
      {/* Active Shop Hero Banner */}
      <section className="bg-[#101010] text-[#F1F0EA] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.05em]">
              ACTIVE STUDIO DISPATCH ORIGIN
            </span>
            <span className="font-body text-[11px] tracking-[0.04em] text-[#F1F0EA]/70">
              {activeShop.city.toUpperCase()} · {activeShop.country.toUpperCase()}
            </span>
          </div>
          <h3 className="font-display font-black text-[24px] sm:text-[30px] leading-[1.05] tracking-[-0.03em] text-[#F1F0EA]">
            {activeShop.name}
          </h3>
          <p className="font-body text-[13px] text-[#F1F0EA]/85">
            {activeShop.address}, {activeShop.city} {activeShop.postalCode} ·{' '}
            <span className="tabular-nums text-[#C1FF00]">
              {formatCoordinatesShort(activeShop.coordinates)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <a
            href={buildGoogleMapsPinUrl(activeShop.coordinates)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 border border-[#F1F0EA]/35 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3.5 py-2 font-body text-[11px] tracking-[0.04em] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>VIEW ON MAPS</span>
          </a>
        </div>
      </section>

      {actionMsg && (
        <div
          role="status"
          className="bg-[#C1FF00]/45 border border-[#101010] px-4 py-3 font-body text-[12px] text-[#101010]"
        >
          {actionMsg}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="bg-[#fee2e2] border border-[#991b1b] px-4 py-3 font-body text-[12px] text-[#991b1b]"
        >
          {actionError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Shop Selector Directory */}
        <div className="lg:col-span-7 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
          <div className="border-b border-[#101010]/15 pb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                SELECT DISPATCH &amp; PICKUP CITY
              </p>
              <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
                SHOP LOCATIONS ({shops.length})
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {isAdminManager &&
                deletedDefaultShopIds.length > 0 &&
                onRestoreDefaultShops && (
                  <button
                    type="button"
                    disabled={restoringDefaults}
                    onClick={() => void handleRestoreDefaults()}
                    className="inline-flex items-center gap-1.5 border border-[#101010]/30 hover:border-[#101010] bg-white px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>
                      {restoringDefaults
                        ? 'RESTORING...'
                        : `RESTORE PRESETS (${deletedDefaultShopIds.length})`}
                    </span>
                  </button>
                )}
              <Globe className="w-5 h-5 text-[#101010]/70" aria-hidden="true" />
            </div>
          </div>

          <p className="font-body text-[12px] leading-[1.45] text-[#101010]/75">
            Select the active storefront dispatch studio, or add and remove shop locations. At least 1 active shop must remain.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {shops.map((shop) => {
              const isSelected = shop.id === activeShop.id;
              const isBusy = selectingId === shop.id;
              const isConfirmingRemove = confirmRemoveId === shop.id;
              const isDeleting = deletingId === shop.id;

              return (
                <div
                  key={shop.id}
                  data-testid={`shop-card-${shop.id}`}
                  className={`border p-4 flex flex-col justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'border-[#101010] bg-[#101010] text-[#F1F0EA]'
                      : 'border-[#101010]/25 bg-white text-[#101010]'
                  }`}
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-1.5 py-0.5 font-body text-[9.5px] font-semibold tracking-[0.05em] ${
                          isSelected
                            ? 'bg-[#C1FF00] text-[#101010]'
                            : shop.isCustom
                              ? 'bg-[#E8E7E0] text-[#101010]'
                              : 'bg-[#101010]/10 text-[#101010]'
                        }`}
                      >
                        {shop.city.toUpperCase()} ·{' '}
                        {shop.isCustom ? 'CUSTOM' : 'STUDIO'}
                      </span>
                      <span
                        className={`font-body text-[10px] tabular-nums ${
                          isSelected ? 'text-[#F1F0EA]/70' : 'text-[#101010]/60'
                        }`}
                      >
                        {formatCoordinatesShort(shop.coordinates)}
                      </span>
                    </div>

                    <h4 className="mt-1 font-body text-[13px] font-semibold tracking-[0.02em]">
                      {shop.name}
                    </h4>
                    <p
                      className={`font-body text-[12px] leading-[1.35] ${
                        isSelected ? 'text-[#F1F0EA]/80' : 'text-[#101010]/75'
                      }`}
                    >
                      {shop.address}, {shop.city} {shop.postalCode}
                    </p>
                    <p
                      className={`font-body text-[11px] ${
                        isSelected ? 'text-[#F1F0EA]/65' : 'text-[#101010]/55'
                      }`}
                    >
                      {shop.country}
                    </p>
                  </div>

                  {isConfirmingRemove && canRemoveAnyShop ? (
                    <div
                      className={`pt-2 border-t flex flex-col gap-2 ${
                        isSelected ? 'border-white/20' : 'border-[#101010]/15'
                      }`}
                    >
                      <p
                        className={`font-body text-[11px] leading-[1.35] ${
                          isSelected ? 'text-[#F1F0EA]/85' : 'text-[#991b1b]'
                        }`}
                      >
                        Remove {shop.name} from storefront shop locations?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteShop(shop)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 bg-[#991b1b] hover:bg-[#7f1d1d] text-white py-2 px-3 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{isDeleting ? 'REMOVING...' : 'CONFIRM REMOVE'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmRemoveId(null)}
                          className={`border py-2 px-3 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer ${
                            isSelected
                              ? 'border-white/30 text-white hover:border-[#C1FF00]'
                              : 'border-[#101010]/30 text-[#101010] hover:border-[#101010]'
                          }`}
                        >
                          CANCEL
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={!isAdminManager || isSelected || isBusy}
                        onClick={() => void handleSelectShop(shop)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 font-body text-[10.5px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:cursor-default ${
                          isSelected
                            ? 'bg-[#C1FF00] text-[#101010]'
                            : isAdminManager
                              ? 'bg-[#101010] hover:bg-[#262626] text-[#C1FF00] disabled:opacity-50'
                              : 'bg-[#E8E7E0] text-[#101010]/55'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : isSelected ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isBusy
                            ? 'SWITCHING...'
                            : isSelected
                              ? 'ACTIVE SHOP'
                              : 'SELECT SHOP'}
                        </span>
                      </button>

                      {isAdminManager && (
                        <button
                          type="button"
                          disabled={!canRemoveAnyShop || isDeleting}
                          onClick={() => setConfirmRemoveId(shop.id)}
                          aria-label={`Remove shop ${shop.name}`}
                          title={
                            canRemoveAnyShop
                              ? `Remove ${shop.name}`
                              : 'At least one shop location is required'
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-2 border font-body text-[10px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            isSelected
                              ? 'border-white/30 text-white hover:border-[#C1FF00] hover:text-[#C1FF00]'
                              : 'border-[#101010]/25 text-[#101010]/80 hover:border-[#991b1b] hover:text-[#991b1b]'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>REMOVE</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Add Custom Shop Location */}
        <div className="lg:col-span-5 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
          <div className="border-b border-[#101010]/15 pb-3">
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              NEW CITY / POP-UP STUDIO
            </p>
            <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              ADD CUSTOM SHOP
            </h3>
          </div>

          {!isAdminManager ? (
            <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 font-body text-[13px] leading-[1.5] text-[#101010]/80">
              Only the primary owner or delegated <strong>ADMIN</strong> accounts can switch the active shop location or register new studios.
            </div>
          ) : (
            <form onSubmit={handleSubmitCustomShop} className="flex flex-col gap-3.5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={locatingGps}
                  onClick={handleFillFromGps}
                  className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-2 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
                >
                  {locatingGps ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {locatingGps ? 'READING GPS...' : 'USE MY CURRENT GPS'}
                  </span>
                </button>
              </div>

              {mapboxToken && (
                <div className="relative">
                  <label
                    htmlFor="admin-shop-mapbox-search"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/75 mb-1"
                  >
                    SEARCH ADDRESS VIA MAPBOX (OPTIONAL)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="admin-shop-mapbox-search"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search street, district, or city..."
                      className="flex-1 bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                    />
                    <button
                      type="button"
                      disabled={searching}
                      onClick={() => void handleSearchPlace()}
                      className="border border-[#101010] bg-white hover:bg-[#C1FF00] px-3 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer"
                    >
                      {searching ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  {suggestions.length > 0 && (
                    <ul className="mt-1 bg-white border border-[#101010] divide-y divide-[#101010]/10 max-h-40 overflow-y-auto">
                      {suggestions.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => handlePickSuggestion(item)}
                            className="w-full text-left px-3 py-2 font-body text-[12px] hover:bg-[#C1FF00]/35 cursor-pointer"
                          >
                            {item.placeName}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="shop-name-input"
                  className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                >
                  STUDIO NAME
                </label>
                <input
                  id="shop-name-input"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="BERNOS NAIROBI STUDIO"
                  className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="shop-address-input"
                  className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                >
                  STREET ADDRESS
                </label>
                <input
                  id="shop-address-input"
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Riverside Drive 14, Westlands"
                  className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="shop-city-input"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                  >
                    CITY
                  </label>
                  <input
                    id="shop-city-input"
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Nairobi"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="shop-country-input"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                  >
                    COUNTRY
                  </label>
                  <input
                    id="shop-country-input"
                    type="text"
                    required
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="Kenya"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="shop-postal-input"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                  >
                    POSTAL CODE
                  </label>
                  <input
                    id="shop-postal-input"
                    type="text"
                    required
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder="00100"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="shop-phone-input"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                  >
                    STUDIO PHONE
                  </label>
                  <input
                    id="shop-phone-input"
                    type="text"
                    required
                    value={phoneHint}
                    onChange={(e) => setPhoneHint(e.target.value)}
                    placeholder="+254 700 000000"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="shop-lat-input"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                  >
                    LATITUDE
                  </label>
                  <input
                    id="shop-lat-input"
                    type="number"
                    step="0.0001"
                    min="-85"
                    max="85"
                    required
                    value={latInput}
                    onChange={(e) => setLatInput(e.target.value)}
                    placeholder="-1.2674"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] tabular-nums outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="shop-lng-input"
                    className="block font-body text-[11px] tracking-[0.03em] text-[#101010]/80 mb-1"
                  >
                    LONGITUDE
                  </label>
                  <input
                    id="shop-lng-input"
                    type="number"
                    step="0.0001"
                    min="-180"
                    max="180"
                    required
                    value={lngInput}
                    onChange={(e) => setLngInput(e.target.value)}
                    placeholder="36.8035"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] tabular-nums outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 font-body text-[12px] text-[#101010] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={activateOnSave}
                  onChange={(e) => setActivateOnSave(e.target.checked)}
                  className="w-4 h-4 accent-[#101010]"
                />
                <span>Set as active shop location immediately</span>
              </label>

              <button
                type="submit"
                disabled={savingShop}
                className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3 px-4 font-body text-[12px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>
                  {savingShop
                    ? 'SAVING SHOP LOCATION...'
                    : activateOnSave
                      ? 'SAVE & ACTIVATE SHOP'
                      : 'SAVE SHOP LOCATION'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
