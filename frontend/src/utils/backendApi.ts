import { getBernosAccessToken } from '../supabase';
import type { ShopLocation } from '../data/shops';
import type {
  OrderStatus,
  PaymentMethod,
  ProductStockEntry,
  PublicOrderTrackView,
  SharedOrderRecord,
  SharedTeamMember,
  TeamMemberRole,
  TeamMemberStatus,
} from '../../../shared/types';
import type { FulfillmentType } from './catalog';
import type {
  ExclusiveWaitlistEntry,
  WaitlistPreferredCategory,
  WaitlistStatus,
} from './exclusiveWaitlist';
import type { LngLatPoint } from './mapboxDelivery';

export type BackendOrderStatus = OrderStatus;
export type BackendOrderLineItem = SharedOrderRecord['items'][number];
export type BackendOrderRecord = SharedOrderRecord;
export type BackendPublicOrderTrackResult = PublicOrderTrackView;

export interface BackendPaymentConfig {
  braintreeConfigured: boolean;
  gateway: 'PAYPAL_BRAINTREE';
  currency: 'usd';
  mode: 'live' | 'sandbox' | 'unconfigured';
  methods: Array<'PAY_ON_ARRIVAL' | 'PAYPAL_BRAINTREE'>;
  supportsPayPal: boolean;
  supportsCard: boolean;
}

export interface BackendLookbookFrame {
  id: string;
  number: string;
  title: string;
  location: string;
  image: string;
  alt: string;
  caption: string;
  featuredProductIds: string[];
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface BackendAuditEntry {
  id: string;
  action:
    | 'ORDER_CREATED'
    | 'ORDER_STATUS_UPDATED'
    | 'ORDER_CANCELLED_RESTOCKED'
    | 'DRIVER_HANDOFF_SETTLED'
    | 'BRAINTREE_CLIENT_TOKEN_ISSUED'
    | 'BRAINTREE_PAYMENT_SUCCEEDED'
    | 'BRAINTREE_WEBHOOK_SETTLED'
    | 'BRAINTREE_WEBHOOK_DISPUTED'
    | 'BRAINTREE_TRANSACTION_VOIDED'
    | 'BRAINTREE_TRANSACTION_REFUNDED'
    | 'BRAINTREE_PAYMENT_DISCREPANCY'
    | 'LOOKBOOK_SAVED'
    | 'LOOKBOOK_DELETED'
    | 'MEDIA_UPLOADED'
    | 'SHOP_LOCATION_SELECTED'
    | 'SHOP_LOCATION_SAVED'
    | 'SHOP_LOCATION_DELETED'
    | 'SHOP_LOCATION_RESTORED'
    | 'TEAM_MEMBER_ADDED'
    | 'TEAM_MEMBER_UPDATED'
    | 'TEAM_MEMBER_REMOVED'
    | 'TEAM_INVITE_CREATED'
    | 'TEAM_INVITE_ACCEPTED'
    | 'TEAM_INVITE_REVOKED'
    | 'STOCK_UPDATED'
    | 'ORDERS_CSV_EXPORTED'
    | 'ACCOUNT_DELETED'
    | 'RECONCILIATION_RUN'
    | 'PAYMENT_RECONCILIATION_RAN'
    | 'WAITLIST_JOINED'
    | 'WAITLIST_LEFT'
    | 'WAITLIST_STATUS_UPDATED'
    | 'WAITLIST_INVITE_ALL'
    | 'CLOTH_SAVED'
    | 'CLOTH_DELETED'
    | 'STYLED_FIT_SAVED'
    | 'STYLED_FIT_DELETED';
  actorUid: string;
  actorLabel: string;
  targetId: string;
  branchId?: string;
  summary: string;
  createdAtMs: number;
}

export type BackendInviteStatus =
  | 'PENDING'
  | 'CONSUMED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'NOT_FOUND';

export interface BackendTeamInviteSummary {
  id: string;
  email: string;
  name: string;
  role: TeamMemberRole;
  branchId?: string;
  branchName?: string;
  createdByEmail: string;
  createdAtMs: number;
  expiresAtMs: number;
  consumedAtMs?: number;
  revokedAtMs?: number;
  emailDeliveryStatus: 'SENT' | 'LINK_ONLY';
  emailDeliveryNote?: string;
  status: Exclude<BackendInviteStatus, 'NOT_FOUND'>;
}

export interface BackendCreateInviteResponse {
  invite: BackendTeamInviteSummary;
  inviteUrl: string;
  expiresAtMs: number;
  emailSent: boolean;
  emailStatusMessage: string;
}

export interface BackendInviteVerifyResponse {
  valid: boolean;
  status: BackendInviteStatus;
  email?: string;
  name?: string;
  role?: TeamMemberRole;
  branchId?: string;
  branchName?: string;
  expiresAtMs?: number;
  error?: string;
}

export interface BackendShopLocationsResponse {
  shops: ShopLocation[];
  activeShopId: string;
  activeShop: ShopLocation;
  deletedDefaultIds?: string[];
}

export interface BackendDriverDispatchResponse {
  activeQueue: BackendOrderRecord[];
  completedCount: number;
  totalDriverFeesActive: number;
  totalGoodsDueActive: number;
}

export interface BackendSessionInfo {
  authenticated: boolean;
  rootAdminEmail?: string | null;
  user: {
    uid: string;
    email: string;
    emailVerified: boolean;
    phoneNumber: string;
    provider: string;
    isVerified: boolean;
    isRootAdmin: boolean;
    isAdminManager: boolean;
    isTeamAuthorized: boolean;
    branchId?: string;
    branchName?: string;
  } | null;
}

export interface CheckoutOrderPayload {
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod?: PaymentMethod;
  branchId?: string;
  branchName?: string;
  deliveryDistanceKm: number;
  deliveryCoordinates?: LngLatPoint;
  promoCode?: string;
  idempotencyKey?: string;
  items: Array<{
    productId: string;
    name?: string;
    sku?: string;
    size: string;
    quantity: number;
    bundleId?: string;
  }>;
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idemp_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  isTimeout: boolean;
  isNetworkError: boolean;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      isTimeout?: boolean;
      isNetworkError?: boolean;
    } = {}
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = options.status ?? 0;
    this.code = options.code;
    this.isTimeout = Boolean(options.isTimeout);
    this.isNetworkError = Boolean(options.isNetworkError);
  }
}

export function resolveApiBaseUrl(
  rawOverride?: string
): string {
  const fromMeta =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined;
  const raw = (rawOverride ?? fromMeta ?? '').trim().replace(/\/+$/, '');
  if (!raw || !/^https?:\/\//i.test(raw)) return '';
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
      return '';
    }
    return raw;
  } catch {
    return '';
  }
}

export function resolveApiUrl(pathOrUrl: string, rawBaseUrlOverride?: string): string {
  if (!pathOrUrl.startsWith('/api/') && pathOrUrl !== '/api') {
    return pathOrUrl;
  }
  const base = resolveApiBaseUrl(rawBaseUrlOverride);
  return base ? `${base}${pathOrUrl}` : pathOrUrl;
}

const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, signal: externalSignal, ...rest } = init;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const resolvedInput = typeof input === 'string' ? resolveApiUrl(input) : input;

  try {
    return await fetch(resolvedInput, { ...rest, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new ApiRequestError(
        'Request timed out while contacting the Bernos server. Please try again.',
        { status: 0, code: 'REQUEST_TIMEOUT', isTimeout: true, isNetworkError: true }
      );
    }
    throw new ApiRequestError(
      err instanceof Error && err.message
        ? err.message
        : 'Network connection error while contacting the Bernos server.',
      { status: 0, code: 'NETWORK_ERROR', isTimeout: false, isNetworkError: true }
    );
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function getBearerHeaders(
  includeJsonContentType = true,
  extraHeaders?: Record<string, string>,
  requireAuthToken = false
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  try {
    const token = await getBernosAccessToken();
    if (!token) {
      if (requireAuthToken) {
        throw new ApiRequestError(
          'Sign in with a verified Bernos member account to complete this action.',
          { status: 401, code: 'AUTH_REQUIRED' }
        );
      }
      return headers;
    }
    headers.Authorization = `Bearer ${token}`;
    return headers;
  } catch (err) {
    if (err instanceof ApiRequestError) throw err;
    throw new ApiRequestError(
      'Could not refresh your session token. Please sign in again.',
      { status: 401, code: 'AUTH_TOKEN_FAILED' }
    );
  }
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  let parsedBody: { error?: string; code?: string } = {};
  try {
    parsedBody = (await response.json()) as { error?: string; code?: string };
  } catch {
    // Non-JSON response body (e.g., 502 HTML or empty body) handled by response.ok check below
  }
  if (!response.ok) {
    throw new ApiRequestError(
      parsedBody.error || `Request failed (${response.status})`,
      { status: response.status, code: parsedBody.code }
    );
  }
  return parsedBody as T;
}

export async function fetchBackendSession(): Promise<BackendSessionInfo> {
  const headers = await getBearerHeaders(false);
  const res = await fetchWithTimeout('/api/auth/session', { headers });
  return parseJsonOrThrow<BackendSessionInfo>(res);
}

export async function deleteAccountOnBackend(): Promise<{
  ok: boolean;
  scrubbedOrders?: number;
  anonymizedOrders: number;
  deletedAtMs?: number;
}> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/account/me', {
    method: 'DELETE',
    headers,
  });
  return parseJsonOrThrow<{
    ok: boolean;
    scrubbedOrders?: number;
    anonymizedOrders: number;
    deletedAtMs?: number;
  }>(res);
}

export async function fetchTeamMembersFromBackend(
  branchId?: string
): Promise<SharedTeamMember[]> {
  const headers = await getBearerHeaders(false, undefined, true);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetchWithTimeout(`/api/team/members${query}`, { headers });
  const data = await parseJsonOrThrow<{ members: SharedTeamMember[] }>(res);
  return data.members;
}

export async function addTeamMemberOnBackend(input: {
  email: string;
  name?: string;
  role: TeamMemberRole;
  status?: TeamMemberStatus;
  branchId?: string;
}): Promise<SharedTeamMember> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/team/members', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ member: SharedTeamMember }>(res);
  return data.member;
}

export async function updateTeamMemberOnBackend(
  email: string,
  patch: {
    name?: string;
    role?: TeamMemberRole;
    status?: TeamMemberStatus;
    branchId?: string;
  }
): Promise<SharedTeamMember> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/team/members/${encodeURIComponent(email)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    }
  );
  const data = await parseJsonOrThrow<{ member: SharedTeamMember }>(res);
  return data.member;
}

export async function removeTeamMemberOnBackend(email: string): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/team/members/${encodeURIComponent(email)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchTeamInvitesFromBackend(): Promise<
  BackendTeamInviteSummary[]
> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/team/invites', { headers });
  const data = await parseJsonOrThrow<{ invites: BackendTeamInviteSummary[] }>(
    res
  );
  return data.invites;
}

export async function createTeamInviteOnBackend(input: {
  email: string;
  name: string;
  role: TeamMemberRole;
  branchId?: string;
  branchName?: string;
}): Promise<BackendCreateInviteResponse> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/team/invites', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<BackendCreateInviteResponse>(res);
}

export async function revokeTeamInvitesOnBackend(email: string): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/team/invites/${encodeURIComponent(email)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function verifyTeamInviteToken(
  token: string
): Promise<BackendInviteVerifyResponse> {
  const res = await fetchWithTimeout(
    `/api/team/invites/verify?token=${encodeURIComponent(token)}`
  );
  let data: BackendInviteVerifyResponse = {
    valid: false,
    status: 'NOT_FOUND',
  };
  try {
    data = (await res.json()) as BackendInviteVerifyResponse;
  } catch {
    // Handle empty/non-JSON responses below
  }
  if (!res.ok && !data.status) {
    return {
      valid: false,
      status: 'NOT_FOUND',
      error: data.error || 'Could not verify invitation link.',
    };
  }
  return data;
}

export async function consumeTeamInviteToken(
  token: string,
  idTokenOverride?: string
): Promise<{
  ok: boolean;
  email: string;
  name: string;
  role: TeamMemberRole;
  branchId?: string;
  branchName?: string;
  emailVerified: boolean;
}> {
  const headers = idTokenOverride
    ? {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idTokenOverride}`,
      }
    : await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/team/invites/consume', {
    method: 'POST',
    headers,
    body: JSON.stringify({ token }),
  });
  return parseJsonOrThrow<{
    ok: boolean;
    email: string;
    name: string;
    role: TeamMemberRole;
    branchId?: string;
    branchName?: string;
    emailVerified: boolean;
  }>(res);
}

export async function uploadImageToBackend(
  dataUrl: string
): Promise<{ filename: string; url: string; bytes: number }> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/uploads', {
    method: 'POST',
    headers,
    body: JSON.stringify({ dataUrl }),
    timeoutMs: 30_000,
  });
  const uploaded = await parseJsonOrThrow<{
    filename: string;
    url: string;
    bytes: number;
  }>(res);
  return {
    ...uploaded,
    url: resolveApiUrl(uploaded.url),
  };
}

export async function fetchBackendCatalogStock(): Promise<
  Record<string, ProductStockEntry>
> {
  const res = await fetchWithTimeout('/api/catalog/stock');
  const data = await parseJsonOrThrow<{
    stock: Record<string, ProductStockEntry>;
  }>(res);
  return data.stock;
}

export async function updateBackendCatalogStock(
  productId: string,
  patch: { stock?: number; sizeStock?: Record<string, number> }
): Promise<ProductStockEntry> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/catalog/stock/${encodeURIComponent(productId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    }
  );
  const data = await parseJsonOrThrow<{ entry: ProductStockEntry }>(res);
  return data.entry;
}

export async function fetchLookbookFramesFromBackend(): Promise<{
  frames: BackendLookbookFrame[];
  deletedDefaultIds: string[];
}> {
  const res = await fetchWithTimeout('/api/lookbook');
  return parseJsonOrThrow<{
    frames: BackendLookbookFrame[];
    deletedDefaultIds: string[];
  }>(res);
}

export async function saveLookbookFrameOnBackend(input: {
  id?: string;
  number: string;
  title: string;
  location: string;
  image: string;
  alt?: string;
  caption: string;
  featuredProductIds: string[];
}): Promise<BackendLookbookFrame> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/lookbook', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ frame: BackendLookbookFrame }>(res);
  return data.frame;
}

export async function deleteLookbookFrameOnBackend(
  frameId: string
): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/lookbook/${encodeURIComponent(frameId)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchShopLocationsFromBackend(): Promise<BackendShopLocationsResponse> {
  const res = await fetchWithTimeout('/api/shops');
  return parseJsonOrThrow<BackendShopLocationsResponse>(res);
}

export async function selectActiveShopOnBackend(
  shopId: string
): Promise<BackendShopLocationsResponse> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/shops/active', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ shopId }),
  });
  return parseJsonOrThrow<BackendShopLocationsResponse>(res);
}

export async function saveCustomShopOnBackend(input: {
  id?: string;
  name: string;
  shortLabel?: string;
  address: string;
  city: string;
  country: string;
  postalCode?: string;
  phoneHint?: string;
  coordinates: LngLatPoint;
  setActive?: boolean;
}): Promise<{ shop: ShopLocation } & BackendShopLocationsResponse> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/shops', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<
    { shop: ShopLocation } & BackendShopLocationsResponse
  >(res);
}

export async function deleteCustomShopOnBackend(
  shopId: string
): Promise<{ ok: boolean } & BackendShopLocationsResponse> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/shops/${encodeURIComponent(shopId)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  return parseJsonOrThrow<{ ok: boolean } & BackendShopLocationsResponse>(res);
}

export async function restoreDefaultShopsOnBackend(): Promise<
  { ok: boolean; restoredCount: number } & BackendShopLocationsResponse
> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/shops/restore', {
    method: 'POST',
    headers,
  });
  return parseJsonOrThrow<
    { ok: boolean; restoredCount: number } & BackendShopLocationsResponse
  >(res);
}

export async function fetchPaymentConfig(
  branchId?: string
): Promise<BackendPaymentConfig> {
  const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
  const res = await fetchWithTimeout(`/api/payments/config${query}`);
  return parseJsonOrThrow<BackendPaymentConfig>(res);
}

export async function fetchBraintreeClientToken(): Promise<{
  clientToken: string;
  mode: 'live' | 'sandbox' | 'unconfigured';
}> {
  const res = await fetchWithTimeout('/api/payments/braintree/client-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: 20_000,
  });
  return parseJsonOrThrow<{
    clientToken: string;
    mode: 'live' | 'sandbox' | 'unconfigured';
  }>(res);
}

export async function checkoutWithBraintreeOnBackend(
  payload: CheckoutOrderPayload & {
    paymentMethodNonce: string;
    deviceData?: string;
  }
): Promise<{
  order: BackendOrderRecord;
  transaction: {
    id: string;
    status: string;
    paymentInstrumentType: string;
  };
}> {
  const idempotencyKey = payload.idempotencyKey || createIdempotencyKey();
  const headers = await getBearerHeaders(true, {
    'Idempotency-Key': idempotencyKey,
  });
  const res = await fetchWithTimeout('/api/payments/braintree/checkout', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, idempotencyKey }),
    timeoutMs: 30_000,
  });
  return parseJsonOrThrow<{
    order: BackendOrderRecord;
    transaction: {
      id: string;
      status: string;
      paymentInstrumentType: string;
    };
  }>(res);
}

export async function recordOrderToBackend(
  payload: CheckoutOrderPayload
): Promise<BackendOrderRecord> {
  const idempotencyKey = payload.idempotencyKey || createIdempotencyKey();
  const headers = await getBearerHeaders(true, {
    'Idempotency-Key': idempotencyKey,
  });
  const res = await fetchWithTimeout('/api/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, idempotencyKey }),
    timeoutMs: 20_000,
  });
  const data = await parseJsonOrThrow<{ order: BackendOrderRecord }>(res);
  return data.order;
}

export async function trackOrderOnBackend(
  orderNumber: string,
  verificationCode: string
): Promise<BackendPublicOrderTrackResult> {
  const params = new URLSearchParams({
    orderNumber: orderNumber.trim().toUpperCase(),
    code: verificationCode.trim().toUpperCase(),
  });
  const res = await fetchWithTimeout(`/api/orders/track?${params.toString()}`);
  const data = await parseJsonOrThrow<{ order: BackendPublicOrderTrackResult }>(
    res
  );
  return data.order;
}

export async function fetchMyOrdersFromBackend(): Promise<
  BackendOrderRecord[]
> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/orders/mine', { headers });
  const data = await parseJsonOrThrow<{ orders: BackendOrderRecord[] }>(res);
  return data.orders;
}

export async function cancelOrderOnBackend(
  orderIdOrNumber: string,
  reason?: string
): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/orders/${encodeURIComponent(orderIdOrNumber)}/cancel`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        reason: reason?.trim() || 'Cancelled by request',
      }),
      timeoutMs: 25_000,
    }
  );
  const data = await parseJsonOrThrow<{ order: BackendOrderRecord }>(res);
  return data.order;
}

export async function lookupOrderByCodeOnBackend(
  code: string
): Promise<BackendOrderRecord | null> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/team/orders/lookup?code=${encodeURIComponent(code)}`,
    { headers }
  );
  if (res.status === 404) {
    return null;
  }
  const data = await parseJsonOrThrow<{ order: BackendOrderRecord }>(res);
  return data.order;
}

export async function fetchAdminOrdersFromBackend(
  branchId?: string
): Promise<BackendOrderRecord[]> {
  const headers = await getBearerHeaders(false, undefined, true);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetchWithTimeout(`/api/admin/orders${query}`, { headers });
  const data = await parseJsonOrThrow<{ orders: BackendOrderRecord[] }>(res);
  return data.orders;
}

export async function updateBackendOrderStatus(
  orderIdOrNumber: string,
  status: BackendOrderStatus
): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/orders/${encodeURIComponent(orderIdOrNumber)}/status`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status }),
    }
  );
  const data = await parseJsonOrThrow<{ order: BackendOrderRecord }>(res);
  return data.order;
}

export async function fetchDriverDispatchQueue(
  branchId?: string
): Promise<BackendDriverDispatchResponse> {
  const headers = await getBearerHeaders(false, undefined, true);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetchWithTimeout(`/api/admin/driver-dispatch${query}`, {
    headers,
  });
  return parseJsonOrThrow<BackendDriverDispatchResponse>(res);
}

export async function settleDriverHandoffOnBackend(
  orderIdOrNumber: string,
  verificationCode: string
): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/driver-dispatch/${encodeURIComponent(orderIdOrNumber)}/handoff`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ verificationCode }),
    }
  );
  const data = await parseJsonOrThrow<{ order: BackendOrderRecord }>(res);
  return data.order;
}

export async function fetchBackendAuditLogs(
  branchId?: string
): Promise<BackendAuditEntry[]> {
  const headers = await getBearerHeaders(false, undefined, true);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetchWithTimeout(`/api/admin/audit-logs${query}`, {
    headers,
  });
  const data = await parseJsonOrThrow<{ logs: BackendAuditEntry[] }>(res);
  return data.logs;
}

export async function runPaymentReconciliationOnBackend(): Promise<{
  checked: number;
  reconciledPaid: number;
  expiredCancelled: number;
}> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/reconcile', {
    method: 'POST',
    headers,
    timeoutMs: 30_000,
  });
  return parseJsonOrThrow<{
    checked: number;
    reconciledPaid: number;
    expiredCancelled: number;
  }>(res);
}

export async function downloadOrdersCsvFromBackend(
  branchId?: string
): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetchWithTimeout(`/api/admin/export/orders.csv${query}`, {
    headers,
    timeoutMs: 30_000,
  });
  if (!res.ok) {
    let errMsg = 'Could not export orders CSV.';
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody.error) errMsg = errBody.error;
    } catch {
      // Non-JSON CSV error response
    }
    throw new ApiRequestError(errMsg, { status: res.status });
  }
  const csvText = await res.text();
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `bernos-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export interface BackendMyWaitlistResponse {
  eligibility: {
    isEligible: boolean;
    ordersCount: number;
    totalSpent: number;
    totalUnitsBought: number;
    proofOrderIds: string[];
  };
  entry: ExclusiveWaitlistEntry | null;
}

export async function fetchMyWaitlistFromBackend(): Promise<BackendMyWaitlistResponse> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/waitlist/me', { headers });
  return parseJsonOrThrow<BackendMyWaitlistResponse>(res);
}

export async function joinWaitlistOnBackend(input: {
  preferredCategory: WaitlistPreferredCategory;
  preferredSize: string;
  customerName?: string;
  email?: string;
}): Promise<ExclusiveWaitlistEntry> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/waitlist/join', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ entry: ExclusiveWaitlistEntry }>(res);
  return data.entry;
}

export async function leaveWaitlistOnBackend(): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/waitlist/me', {
    method: 'DELETE',
    headers,
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchAdminWaitlistFromBackend(): Promise<
  ExclusiveWaitlistEntry[]
> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/admin/waitlist', { headers });
  const data = await parseJsonOrThrow<{ entries: ExclusiveWaitlistEntry[] }>(
    res
  );
  return data.entries;
}

export async function updateWaitlistStatusOnBackend(
  userId: string,
  status: WaitlistStatus,
  options?: {
    dropId?: string;
    expiresInHours?: number;
    maxUnits?: number;
  }
): Promise<ExclusiveWaitlistEntry> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/waitlist/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status, ...(options ?? {}) }),
    }
  );
  const data = await parseJsonOrThrow<{ entry: ExclusiveWaitlistEntry }>(res);
  return data.entry;
}

export async function inviteAllWaitingOnBackend(options?: {
  dropId?: string;
  expiresInHours?: number;
  maxUnits?: number;
  limit?: number;
}): Promise<{
  invitedCount: number;
  entries: ExclusiveWaitlistEntry[];
}> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/waitlist/invite-all', {
    method: 'POST',
    headers,
    body: JSON.stringify(options ?? {}),
  });
  return parseJsonOrThrow<{
    invitedCount: number;
    entries: ExclusiveWaitlistEntry[];
  }>(res);
}

export async function createClothOnBackend(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/clothes', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ item: Record<string, unknown> }>(res);
  return data.item;
}

export async function updateClothOnBackend(
  clothId: string,
  patch: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/clothes/${encodeURIComponent(clothId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    }
  );
  const data = await parseJsonOrThrow<{ item: Record<string, unknown> }>(res);
  return data.item;
}

export async function deleteClothOnBackend(clothId: string): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/clothes/${encodeURIComponent(clothId)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function createStyledFitOnBackend(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/styled-fits', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ item: Record<string, unknown> }>(res);
  return data.item;
}

export async function updateStyledFitOnBackend(
  fitId: string,
  patch: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/styled-fits/${encodeURIComponent(fitId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    }
  );
  const data = await parseJsonOrThrow<{ item: Record<string, unknown> }>(res);
  return data.item;
}

export async function deleteStyledFitOnBackend(fitId: string): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/styled-fits/${encodeURIComponent(fitId)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

// ---------------------------------------------------------------------------
// Back-in-stock alerts, promo codes & bulk stock operations
// ---------------------------------------------------------------------------

export async function subscribeRestockAlertOnBackend(payload: {
  productId: string;
  size: string;
  email: string;
}): Promise<{
  alert: import('../../../shared/types').RestockAlertRecord;
  alreadySubscribed: boolean;
}> {
  const headers = await getBearerHeaders(true);
  const res = await fetchWithTimeout('/api/alerts/restock', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function fetchRestockAlertsFromBackend(): Promise<{
  alerts: import('../../../shared/types').RestockAlertRecord[];
  demand: Array<{ productId: string; productName: string; size: string; count: number }>;
}> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/admin/alerts/restock', {
    method: 'GET',
    headers,
  });
  return parseJsonOrThrow(res);
}

export async function deleteRestockAlertOnBackend(alertId: string): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/alerts/restock/${encodeURIComponent(alertId)}`,
    { method: 'DELETE', headers }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function validatePromoCodeOnBackend(payload: {
  code: string;
  items: Array<{ productId: string; size: string; quantity: number; bundleId?: string }>;
}): Promise<import('../../../shared/types').PromoValidationQuote> {
  const res = await fetchWithTimeout('/api/promos/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{
    promo: import('../../../shared/types').PromoValidationQuote;
  }>(res);
  return data.promo;
}

export async function fetchAdminPromosFromBackend(): Promise<
  import('../../../shared/types').PromoCodeRecord[]
> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/admin/promos', {
    method: 'GET',
    headers,
  });
  const data = await parseJsonOrThrow<{
    promos: import('../../../shared/types').PromoCodeRecord[];
  }>(res);
  return data.promos;
}

export async function saveAdminPromoOnBackend(payload: {
  code: string;
  label: string;
  type: import('../../../shared/types').PromoDiscountType;
  value: number;
  minSubtotalCents?: number;
  maxUses?: number;
  active?: boolean;
}): Promise<import('../../../shared/types').PromoCodeRecord> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/promos', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{
    promo: import('../../../shared/types').PromoCodeRecord;
  }>(res);
  return data.promo;
}

export async function updateAdminPromoOnBackend(
  code: string,
  patch: { active?: boolean; label?: string; maxUses?: number | null }
): Promise<import('../../../shared/types').PromoCodeRecord> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/promos/${encodeURIComponent(code)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    }
  );
  const data = await parseJsonOrThrow<{
    promo: import('../../../shared/types').PromoCodeRecord;
  }>(res);
  return data.promo;
}

export async function deleteAdminPromoOnBackend(code: string): Promise<void> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout(
    `/api/admin/promos/${encodeURIComponent(code)}`,
    { method: 'DELETE', headers }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function bulkUpdateCatalogStockOnBackend(
  updates: Array<{ productId: string; stock?: number; sizeStock?: Record<string, number> }>
): Promise<{
  updated: Array<{
    productId: string;
    stock: number;
    sizeStock?: Record<string, number>;
    updatedAtMs: number;
  }>;
  count: number;
  restockAlertsTriggered?: number;
}> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/catalog/stock/bulk', {
    method: 'POST',
    headers,
    body: JSON.stringify({ updates }),
  });
  return parseJsonOrThrow(res);
}

export async function bulkEditCatalogOnBackend(
  updates: Array<{
    productId: string;
    price?: number | string;
    stock?: number;
    sizeStock?: Record<string, number>;
  }>
): Promise<{
  updated: Array<{
    productId: string;
    price?: string;
    priceCents?: number;
    stock?: number;
    sizeStock?: Record<string, number>;
  }>;
  count: number;
  priceUpdatedCount: number;
  restockAlertsTriggered?: number;
}> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout('/api/admin/catalog/bulk-edit', {
    method: 'POST',
    headers,
    body: JSON.stringify({ updates }),
  });
  return parseJsonOrThrow(res);
}

export async function submitReturnRequestOnBackend(input: {
  orderNumber: string;
  verificationCode?: string;
  kind: 'RETURN' | 'EXCHANGE';
  productId: string;
  size: string;
  requestedSize?: string;
  reason: string;
}): Promise<import('../../../shared/types').ReturnRequestRecord> {
  const headers = await getBearerHeaders(true, undefined, false);
  const res = await fetchWithTimeout(
    `/api/orders/${encodeURIComponent(input.orderNumber)}/returns`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    }
  );
  const data = await parseJsonOrThrow<{
    request: import('../../../shared/types').ReturnRequestRecord;
  }>(res);
  return data.request;
}

export async function fetchAdminReturnRequestsOnBackend(): Promise<
  import('../../../shared/types').ReturnRequestRecord[]
> {
  const headers = await getBearerHeaders(false, undefined, true);
  const res = await fetchWithTimeout('/api/admin/returns', { headers });
  const data = await parseJsonOrThrow<{
    returns: import('../../../shared/types').ReturnRequestRecord[];
  }>(res);
  return data.returns;
}

export async function updateAdminReturnRequestOnBackend(
  id: string,
  input: {
    status: import('../../../shared/types').ReturnRequestStatus;
    staffNote?: string;
  }
): Promise<import('../../../shared/types').ReturnRequestRecord> {
  const headers = await getBearerHeaders(true, undefined, true);
  const res = await fetchWithTimeout(`/api/admin/returns/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{
    request: import('../../../shared/types').ReturnRequestRecord;
  }>(res);
  return data.request;
}
export async function fetchAdminAnalyticsFromBackend(
  branchFilter?: string,
  days = 30
): Promise<import('../../../shared/types').AdminAnalyticsSummary> {
  const headers = await getBearerHeaders(false, undefined, true);
  const params = new URLSearchParams();
  params.set('days', String(days));
  if (branchFilter && branchFilter !== 'ALL') {
    params.set('branchId', branchFilter);
  }
  const res = await fetchWithTimeout(`/api/admin/analytics?${params.toString()}`, {
    headers,
  });
  const data = await parseJsonOrThrow<{
    analytics: import('../../../shared/types').AdminAnalyticsSummary;
  }>(res);
  return data.analytics;
}
