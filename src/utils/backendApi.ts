import { auth } from '../firebase';
import type { ShopLocation } from '../data/shops';
import type {
  DisplayCurrency,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ProductStockEntry,
  PublicOrderTrackView,
  SharedOrderRecord,
  SharedTeamMember,
  TeamMemberRole,
  TeamMemberStatus,
} from '../../shared/types';
import type { FulfillmentType } from './catalog';
import type { LngLatPoint } from './mapboxDelivery';

export type BackendOrderStatus = OrderStatus;
export type BackendOrderLineItem = SharedOrderRecord['items'][number];
export type BackendOrderRecord = SharedOrderRecord;
export type BackendPublicOrderTrackResult = PublicOrderTrackView;

export interface BackendPaymentConfig {
  braintreeConfigured: boolean;
  chapaConfigured: boolean;
  activeBranchGateway: 'PAYPAL_BRAINTREE' | 'CHAPA';
  gateway: 'PAYPAL_BRAINTREE' | 'CHAPA';
  currency: 'usd' | 'etb';
  usdToEtbRate: number;
  mode: 'live' | 'sandbox' | 'unconfigured';
  methods: Array<'PAY_ON_ARRIVAL' | 'PAYPAL_BRAINTREE' | 'CHAPA_TELEBIRR'>;
  supportsPayPal: boolean;
  supportsCard: boolean;
  supportsChapaTelebirr: boolean;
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
    | 'CHAPA_PAYMENT_INITIALIZED'
    | 'CHAPA_PAYMENT_SUCCEEDED'
    | 'CHAPA_WEBHOOK_VERIFIED'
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
    | 'ACCOUNT_DELETED_ERASED'
    | 'PAYMENT_RECONCILIATION_RAN';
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
  currency?: DisplayCurrency;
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

async function getBearerHeaders(
  includeJsonContentType = true,
  extraHeaders?: Record<string, string>
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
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

export async function deleteAccountOnBackend(): Promise<{
  ok: boolean;
  anonymizedOrders: number;
}> {
  const headers = await getBearerHeaders(false);
  const res = await fetch('/api/account/me', {
    method: 'DELETE',
    headers,
  });
  return parseJsonOrThrow<{ ok: boolean; anonymizedOrders: number }>(res);
}

export async function fetchTeamMembersFromBackend(
  branchId?: string
): Promise<SharedTeamMember[]> {
  const headers = await getBearerHeaders(false);
  const query =
    branchId && branchId !== 'ALL'
      ? `?branchId=${encodeURIComponent(branchId)}`
      : '';
  const res = await fetch(`/api/team/members${query}`, { headers });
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
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/team/members', {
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
  const headers = await getBearerHeaders(true);
  const res = await fetch(`/api/team/members/${encodeURIComponent(email)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJsonOrThrow<{ member: SharedTeamMember }>(res);
  return data.member;
}

export async function removeTeamMemberOnBackend(email: string): Promise<void> {
  const headers = await getBearerHeaders(false);
  const res = await fetch(`/api/team/members/${encodeURIComponent(email)}`, {
    method: 'DELETE',
    headers,
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchTeamInvitesFromBackend(): Promise<
  BackendTeamInviteSummary[]
> {
  const headers = await getBearerHeaders(false);
  const res = await fetch('/api/team/invites', { headers });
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
  role: TeamMemberRole;
  branchId?: string;
  branchName?: string;
  emailVerified: boolean;
}> {
  const headers = await getBearerHeaders(true);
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
    role: TeamMemberRole;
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
  return parseJsonOrThrow<{ filename: string; url: string; bytes: number }>(
    res
  );
}

export async function fetchBackendCatalogStock(): Promise<
  Record<string, ProductStockEntry>
> {
  const res = await fetch('/api/catalog/stock');
  const data = await parseJsonOrThrow<{
    stock: Record<string, ProductStockEntry>;
  }>(res);
  return data.stock;
}

export async function updateBackendCatalogStock(
  productId: string,
  patch: { stock?: number; sizeStock?: Record<string, number> }
): Promise<ProductStockEntry> {
  const headers = await getBearerHeaders(true);
  const res = await fetch(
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

export async function deleteLookbookFrameOnBackend(
  frameId: string
): Promise<void> {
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
  return parseJsonOrThrow<
    { shop: ShopLocation } & BackendShopLocationsResponse
  >(res);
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

export async function fetchPaymentConfig(
  branchId?: string
): Promise<BackendPaymentConfig> {
  const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
  const res = await fetch(`/api/payments/config${query}`);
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
  const res = await fetch('/api/payments/braintree/checkout', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, idempotencyKey }),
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

export async function initializeChapaCheckoutOnBackend(
  payload: CheckoutOrderPayload
): Promise<{
  order: BackendOrderRecord;
  checkoutUrl: string;
  txRef: string;
}> {
  const idempotencyKey = payload.idempotencyKey || createIdempotencyKey();
  const headers = await getBearerHeaders(true, {
    'Idempotency-Key': idempotencyKey,
  });
  const res = await fetch('/api/payments/chapa/initialize', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, idempotencyKey }),
  });
  return parseJsonOrThrow<{
    order: BackendOrderRecord;
    checkoutUrl: string;
    txRef: string;
  }>(res);
}

export async function verifyChapaPaymentOnBackend(txRef: string): Promise<{
  verified: boolean;
  order: BackendOrderRecord;
}> {
  const res = await fetch('/api/payments/chapa/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ txRef }),
  });
  return parseJsonOrThrow<{ verified: boolean; order: BackendOrderRecord }>(
    res
  );
}

export async function recordOrderToBackend(
  payload: CheckoutOrderPayload
): Promise<BackendOrderRecord> {
  const idempotencyKey = payload.idempotencyKey || createIdempotencyKey();
  const headers = await getBearerHeaders(true, {
    'Idempotency-Key': idempotencyKey,
  });
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, idempotencyKey }),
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

export async function fetchMyOrdersFromBackend(): Promise<
  BackendOrderRecord[]
> {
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
      body: JSON.stringify({
        reason: reason?.trim() || 'Cancelled by request',
      }),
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

export async function runPaymentReconciliationOnBackend(): Promise<{
  checked: number;
  reconciledPaid: number;
  expiredCancelled: number;
}> {
  const headers = await getBearerHeaders(true);
  const res = await fetch('/api/admin/reconcile', {
    method: 'POST',
    headers,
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
