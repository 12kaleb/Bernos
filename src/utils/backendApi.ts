import { auth } from '../firebase';
import type { ShopLocation } from '../data/shops';
import type { FulfillmentType, PaymentMethod, PaymentStatus } from './catalog';
import type { LngLatPoint } from './mapboxDelivery';

export type BackendOrderStatus =
  | 'CONFIRMED'
  | 'PROCESSING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED';

export interface BackendOrderLineItem {
  productId: string;
  name: string;
  sku: string;
  size: string;
  quantity: number;
  lineTotal: number;
}

export interface BackendOrderRecord {
  id: string;
  orderNumber: string;
  buyerUid: string;
  buyerAuthProvider: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  paidAtMs?: number;
  braintreeTransactionId?: string;
  braintreePaymentInstrument?: string;
  branchId?: string;
  branchName?: string;
  verificationCode: string;
  itemCount: number;
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  deliveryCoordinates?: LngLatPoint;
  total: number;
  items: BackendOrderLineItem[];
  status: BackendOrderStatus;
  createdAtMs: number;
  updatedAtMs: number;
  cancelledAtMs?: number;
  cancelledBy?: string;
  cancelReason?: string;
  handoffSettledAtMs?: number;
  handoffSettledBy?: string;
  isGuestOrder: boolean;
}

export interface BackendPublicOrderTrackResult {
  id: string;
  orderNumber: string;
  verificationCode: string;
  status: BackendOrderStatus;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  paidAtMs?: number;
  customerFirstName: string;
  deliveryArea: string;
  deliveryNote: string;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  subtotal: number;
  bundleDiscount: number;
  total: number;
  itemCount: number;
  items: BackendOrderLineItem[];
  createdAtMs: number;
  updatedAtMs: number;
  cancelledAtMs?: number;
  cancelReason?: string;
  handoffSettledAtMs?: number;
}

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
    | 'LOOKBOOK_SAVED'
    | 'LOOKBOOK_DELETED'
    | 'MEDIA_UPLOADED'
    | 'SHOP_LOCATION_SELECTED'
    | 'SHOP_LOCATION_SAVED'
    | 'SHOP_LOCATION_DELETED'
    | 'SHOP_LOCATION_RESTORED'
    | 'TEAM_INVITE_CREATED'
    | 'TEAM_INVITE_ACCEPTED'
    | 'TEAM_INVITE_REVOKED';
  actorUid: string;
  actorLabel: string;
  targetId: string;
  summary: string;
  createdAtMs: number;
}

export type BackendInviteStatus = 'PENDING' | 'CONSUMED' | 'EXPIRED' | 'REVOKED' | 'NOT_FOUND';

export interface BackendTeamInviteSummary {
  id: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'TEAM';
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
  role?: 'ADMIN' | 'TEAM';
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

async function getBearerHeaders(includeJsonContentType = true): Promise<HeadersInit> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const token = await currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Proceed without token if unavailable
    }
  }
  return headers;
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data as T;
}

export async function fetchBackendSession(): Promise<BackendSessionInfo> {
  const headers = await getBearerHeaders(false);
  const res = await fetch('/api/auth/session', { headers });
  return parseJsonOrThrow<BackendSessionInfo>(res);
}

export async function syncTeamAccessToBackend(
  members: Array<{
    email: string;
    role: 'ADMIN' | 'TEAM';
    status: 'ACTIVE' | 'PAUSED';
    branchId?: string;
    branchName?: string;
  }>
): Promise<void> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/team/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({ members }),
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchTeamInvitesFromBackend(): Promise<BackendTeamInviteSummary[]> {
  const headers = await getBearerHeaders(false);
  const res = await fetch('/api/team/invites', { headers });
  const data = await parseJsonOrThrow<{ invites: BackendTeamInviteSummary[] }>(res);
  return data.invites;
}

export async function createTeamInviteOnBackend(input: {
  email: string;
  name: string;
  role: 'ADMIN' | 'TEAM';
  branchId?: string;
  branchName?: string;
}): Promise<BackendCreateInviteResponse> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/team/invites', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<BackendCreateInviteResponse>(res);
}

export async function revokeTeamInvitesOnBackend(email: string): Promise<void> {
  const headers = await getBearerHeaders(false);
  const res = await fetch(`/api/team/invites/${encodeURIComponent(email)}`, {
    method: 'DELETE',
    headers,
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function verifyTeamInviteToken(
  token: string
): Promise<BackendInviteVerifyResponse> {
  const res = await fetch(
    `/api/team/invites/verify?token=${encodeURIComponent(token)}`
  );
  const data = (await res.json().catch(() => ({}))) as BackendInviteVerifyResponse;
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
  role: 'ADMIN' | 'TEAM';
  branchId?: string;
  branchName?: string;
  emailVerified: boolean;
}> {
  const headers = (await getBearerHeaders(true)) as Record<string, string>;
  if (idTokenOverride) {
    headers.Authorization = `Bearer ${idTokenOverride}`;
  }
  const res = await fetch('/api/team/invites/consume', {
    method: 'POST',
    headers,
    body: JSON.stringify({ token }),
  });
  return parseJsonOrThrow<{
    ok: boolean;
    email: string;
    name: string;
    role: 'ADMIN' | 'TEAM';
    branchId?: string;
    branchName?: string;
    emailVerified: boolean;
  }>(res);
}

export async function uploadImageToBackend(
  dataUrl: string
): Promise<{ filename: string; url: string; bytes: number }> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers,
    body: JSON.stringify({ dataUrl }),
  });
  return parseJsonOrThrow<{ filename: string; url: string; bytes: number }>(res);
}

export async function fetchLookbookFramesFromBackend(): Promise<{
  frames: BackendLookbookFrame[];
  deletedDefaultIds: string[];
}> {
  const res = await fetch('/api/lookbook');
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
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/lookbook', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJsonOrThrow<{ frame: BackendLookbookFrame }>(res);
  return data.frame;
}

export async function deleteLookbookFrameOnBackend(frameId: string): Promise<void> {
  const headers = await getBearerHeaders(false);
  const res = await fetch(`/api/lookbook/${encodeURIComponent(frameId)}`, {
    method: 'DELETE',
    headers,
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchShopLocationsFromBackend(): Promise<BackendShopLocationsResponse> {
  const res = await fetch('/api/shops');
  return parseJsonOrThrow<BackendShopLocationsResponse>(res);
}

export async function selectActiveShopOnBackend(
  shopId: string
): Promise<BackendShopLocationsResponse> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/shops/active', {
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
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/shops', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<{ shop: ShopLocation } & BackendShopLocationsResponse>(
    res
  );
}

export async function deleteCustomShopOnBackend(
  shopId: string
): Promise<{ ok: boolean } & BackendShopLocationsResponse> {
  const headers = await getBearerHeaders(false);
  const res = await fetch(`/api/shops/${encodeURIComponent(shopId)}`, {
    method: 'DELETE',
    headers,
  });
  return parseJsonOrThrow<{ ok: boolean } & BackendShopLocationsResponse>(res);
}

export async function restoreDefaultShopsOnBackend(): Promise<
  { ok: boolean; restoredCount: number } & BackendShopLocationsResponse
> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/shops/restore', {
    method: 'POST',
    headers,
  });
  return parseJsonOrThrow<
    { ok: boolean; restoredCount: number } & BackendShopLocationsResponse
  >(res);
}

export async function fetchPaymentConfig(): Promise<BackendPaymentConfig> {
  const res = await fetch('/api/payments/config');
  return parseJsonOrThrow<BackendPaymentConfig>(res);
}

export async function fetchBraintreeClientToken(): Promise<{
  clientToken: string;
  mode: 'live' | 'sandbox' | 'unconfigured';
}> {
  const res = await fetch('/api/payments/braintree/client-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return parseJsonOrThrow<{
    clientToken: string;
    mode: 'live' | 'sandbox' | 'unconfigured';
  }>(res);
}

export async function checkoutWithBraintreeOnBackend(payload: {
  id?: string;
  orderNumber: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  branchId?: string;
  branchName?: string;
  verificationCode: string;
  deliveryDistanceKm: number;
  deliveryCoordinates?: LngLatPoint;
  paymentMethodNonce: string;
  deviceData?: string;
  items: Array<BackendOrderLineItem & { bundleId?: string }>;
}): Promise<{
  order: BackendOrderRecord;
  transaction: {
    id: string;
    status: string;
    paymentInstrumentType: string;
  };
}> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/payments/braintree/checkout', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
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

export async function recordOrderToBackend(payload: {
  id?: string;
  orderNumber: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod?: PaymentMethod;
  paymentStatus?: PaymentStatus;
  braintreeTransactionId?: string;
  braintreePaymentInstrument?: string;
  branchId?: string;
  branchName?: string;
  verificationCode: string;
  deliveryDistanceKm: number;
  deliveryCoordinates?: LngLatPoint;
  subtotal: number;
  bundleDiscount: number;
  total: number;
  items: BackendOrderLineItem[];
}): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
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
  const res = await fetch(`/api/orders/track?${params.toString()}`);
  const data = await parseJsonOrThrow<{ order: BackendPublicOrderTrackResult }>(
    res
  );
  return data.order;
}

export async function fetchMyOrdersFromBackend(): Promise<BackendOrderRecord[]> {
  const headers = await getBearerHeaders(false);
  const res = await fetch('/api/orders/mine', { headers });
  const data = await parseJsonOrThrow<{ orders: BackendOrderRecord[] }>(res);
  return data.orders;
}

export async function cancelOrderOnBackend(
  orderIdOrNumber: string,
  reason?: string
): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true);
  const res = await fetch(
    `/api/orders/${encodeURIComponent(orderIdOrNumber)}/cancel`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason: reason?.trim() || 'Cancelled by request' }),
    }
  );
  const data = await parseJsonOrThrow<{ order: BackendOrderRecord }>(res);
  return data.order;
}

export async function lookupOrderByCodeOnBackend(
  code: string
): Promise<BackendOrderRecord | null> {
  const headers = await getBearerHeaders(false);
  const res = await fetch(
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
  const headers = await getBearerHeaders(false);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetch(`/api/admin/orders${query}`, { headers });
  const data = await parseJsonOrThrow<{ orders: BackendOrderRecord[] }>(res);
  return data.orders;
}

export async function updateBackendOrderStatus(
  orderIdOrNumber: string,
  status: BackendOrderStatus
): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true);
  const res = await fetch(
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
  const headers = await getBearerHeaders(false);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetch(`/api/admin/driver-dispatch${query}`, { headers });
  return parseJsonOrThrow<BackendDriverDispatchResponse>(res);
}

export async function settleDriverHandoffOnBackend(
  orderIdOrNumber: string,
  verificationCode: string
): Promise<BackendOrderRecord> {
  const headers = await getBearerHeaders(true);
  const res = await fetch(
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
  const headers = await getBearerHeaders(false);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetch(`/api/admin/audit-logs${query}`, { headers });
  const data = await parseJsonOrThrow<{ logs: BackendAuditEntry[] }>(res);
  return data.logs;
}

export async function downloadOrdersCsvFromBackend(
  branchId?: string
): Promise<void> {
  const headers = await getBearerHeaders(false);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetch(`/api/admin/export/orders.csv${query}`, { headers });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Could not export orders CSV.');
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
