import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  OrderLineItem,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ProductStockEntry,
  PromoCodeRecord,
  RestockAlertRecord,
  ReturnRequestRecord,
  SharedOrderRecord,
} from '../shared/types.ts';

export type ServerOrderStatus = OrderStatus;
export type ServerOrderLineItem = OrderLineItem;
export type ServerPaymentMethod = PaymentMethod;
export type ServerPaymentStatus = PaymentStatus;
export type ServerOrderRecord = SharedOrderRecord;

export interface ServerLookbookFrame {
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

export type ServerAuditAction =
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
  | 'STOCK_UPDATED'
  | 'ORDERS_CSV_EXPORTED'
  | 'ACCOUNT_DELETED'
  | 'RECONCILIATION_RUN'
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
  | 'WAITLIST_JOINED'
  | 'WAITLIST_LEFT'
  | 'WAITLIST_STATUS_UPDATED'
  | 'WAITLIST_INVITE_ALL'
  | 'CLOTH_SAVED'
  | 'CLOTH_DELETED'
  | 'STYLED_FIT_SAVED'
  | 'STYLED_FIT_DELETED'
  | 'PROMO_SAVED'
  | 'PROMO_DELETED'
  | 'RESTOCK_ALERT_CREATED'
  | 'RESTOCK_ALERT_REMOVED'
  | 'RESTOCK_ALERT_NOTIFIED'
  | 'BULK_STOCK_UPDATED'
  | 'BULK_CATALOG_UPDATED'
  | 'ORDER_STATUS_EMAIL_SENT'
  | 'RETURN_REQUEST_CREATED'
  | 'RETURN_REQUEST_UPDATED';

export interface ServerAuditEntry {
  id: string;
  action: ServerAuditAction;
  actorUid: string;
  actorLabel: string;
  targetId: string;
  branchId?: string;
  summary: string;
  createdAtMs: number;
}

export interface ServerShopLandmark {
  id: string;
  label: string;
  area: string;
  postalCode: string;
  coordinates: { lng: number; lat: number };
}

export interface ServerShopLocation {
  id: string;
  name: string;
  shortLabel: string;
  address: string;
  city: string;
  country: string;
  postalCode: string;
  phoneHint: string;
  coordinates: { lng: number; lat: number };
  landmarks: ServerShopLandmark[];
  isCustom?: boolean;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface ServerTeamAccessEntry {
  email: string;
  name?: string;
  role: 'ADMIN' | 'TEAM';
  status: 'ACTIVE' | 'PAUSED';
  branchId?: string;
  branchName?: string;
  updatedAtMs?: number;
}

export interface ServerTeamInviteRecord {
  id: string;
  tokenHash: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'TEAM';
  branchId?: string;
  branchName?: string;
  createdByUid: string;
  createdByEmail: string;
  createdAtMs: number;
  expiresAtMs: number;
  consumedAtMs?: number;
  consumedByUid?: string;
  revokedAtMs?: number;
  emailDeliveryStatus: 'SENT' | 'LINK_ONLY';
  emailDeliveryNote?: string;
}

export interface IdempotencyRecord {
  key: string;
  route: string;
  orderId: string;
  buyerUid?: string;
  email?: string;
  createdAtMs: number;
  updatedAtMs?: number;
  status: 'IN_PROGRESS' | 'PENDING_GATEWAY' | 'COMPLETED' | 'FAILED';
  errorMessage?: string;
}

export interface ServerWaitlistEntry {
  id: string;
  userId: string;
  customerName: string;
  email: string;
  preferredCategory: 'ALL' | 'OUTERWEAR' | 'TOPS' | 'BOTTOMS';
  preferredSize: string;
  ordersCount: number;
  totalSpent: number;
  totalUnitsBought: number;
  proofOrderIds: string[];
  status: 'WAITING' | 'INVITED';
  dropId?: string;
  invitedAtMs?: number;
  expiresAtMs?: number;
  maxUnits?: number;
  unitsClaimed?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface BackendDatabaseState {
  orders: ServerOrderRecord[];
  lookbook: ServerLookbookFrame[];
  auditLogs: ServerAuditEntry[];
  teamAccess: ServerTeamAccessEntry[];
  teamInvites: ServerTeamInviteRecord[];
  deletedDefaultLookbookIds: string[];
  shops: ServerShopLocation[];
  deletedDefaultShopIds: string[];
  activeShopId: string;
  productStock: Record<string, ProductStockEntry>;
  idempotencyRecords: IdempotencyRecord[];
  waitlist: ServerWaitlistEntry[];
  promoCodes?: PromoCodeRecord[];
  restockAlerts?: RestockAlertRecord[];
  returnRequests?: ReturnRequestRecord[];
  localClothes?: Array<Record<string, unknown>>;
  localStyledFits?: Array<Record<string, unknown>>;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'bernos-backend.json');
const AUDIT_ARCHIVE_FILE = path.resolve(DATA_DIR, 'bernos-audit-log.ndjson');

const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, 'png' | 'jpg' | 'webp' | 'gif'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_STATUSES: ServerOrderStatus[] = [
  'AWAITING_STAFF_CONFIRMATION',
  'CONFIRMED',
  'PROCESSING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'SHIPPED',
  'COMPLETED',
  'CANCELLED',
];

function ensureDirectories(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export const DEFAULT_BACKEND_SHOP_ID = 'addis-bole';

function createEmptyState(): BackendDatabaseState {
  return {
    orders: [],
    lookbook: [],
    auditLogs: [],
    teamAccess: [],
    teamInvites: [],
    deletedDefaultLookbookIds: [],
    shops: [],
    deletedDefaultShopIds: [],
    activeShopId: DEFAULT_BACKEND_SHOP_ID,
    productStock: {},
    idempotencyRecords: [],
    waitlist: [],
    promoCodes: [],
    restockAlerts: [],
    returnRequests: [],
  };
}

let cachedState: BackendDatabaseState | null = null;

function normalizeLoadedOrder(raw: Record<string, unknown>): ServerOrderRecord {
  const rec = raw as unknown as Partial<ServerOrderRecord>;
  const subtotalCents =
    typeof rec.subtotalCents === 'number'
      ? Math.round(rec.subtotalCents)
      : Math.round((typeof rec.subtotal === 'number' ? rec.subtotal : 0) * 100);
  const bundleDiscountCents =
    typeof rec.bundleDiscountCents === 'number'
      ? Math.round(rec.bundleDiscountCents)
      : Math.round((typeof rec.bundleDiscount === 'number' ? rec.bundleDiscount : 0) * 100);
  const shippingCents =
    typeof rec.shippingCents === 'number'
      ? Math.round(rec.shippingCents)
      : Math.round((typeof rec.shipping === 'number' ? rec.shipping : 0) * 100);
  const driverDeliveryFeeCents =
    typeof rec.driverDeliveryFeeCents === 'number'
      ? Math.round(rec.driverDeliveryFeeCents)
      : Math.round((typeof rec.driverDeliveryFee === 'number' ? rec.driverDeliveryFee : 0) * 100);
  const totalCents =
    typeof rec.totalCents === 'number'
      ? Math.round(rec.totalCents)
      : Math.round((typeof rec.total === 'number' ? rec.total : 0) * 100);

  const items: ServerOrderLineItem[] = Array.isArray(rec.items)
    ? rec.items.map((item) => {
        const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
        const lineTotalCents =
          typeof item.lineTotalCents === 'number'
            ? Math.round(item.lineTotalCents)
            : Math.round((typeof item.lineTotal === 'number' ? item.lineTotal : 0) * 100);
        const unitPriceCents =
          typeof item.unitPriceCents === 'number'
            ? Math.round(item.unitPriceCents)
            : Math.round(lineTotalCents / qty);
        return {
          productId: item.productId,
          name: item.name,
          sku: item.sku,
          size: item.size,
          quantity: qty,
          unitPriceCents,
          lineTotalCents,
          lineTotal: Math.round(lineTotalCents) / 100,
        };
      })
    : [];

  return {
    ...(rec as ServerOrderRecord),
    branchId: rec.branchId || DEFAULT_BACKEND_SHOP_ID,
    currency: 'USD',
    subtotalCents,
    bundleDiscountCents,
    shippingCents,
    driverDeliveryFeeCents,
    totalCents,
    subtotal: Math.round(subtotalCents) / 100,
    bundleDiscount: Math.round(bundleDiscountCents) / 100,
    shipping: Math.round(shippingCents) / 100,
    driverDeliveryFee: Math.round(driverDeliveryFeeCents) / 100,
    total: Math.round(totalCents) / 100,
    items,
  };
}

function normalizeLoadedState(parsed: Partial<BackendDatabaseState>): BackendDatabaseState {
  return {
    orders: Array.isArray(parsed.orders)
      ? parsed.orders.map((o) => normalizeLoadedOrder(o as unknown as Record<string, unknown>))
      : [],
    lookbook: Array.isArray(parsed.lookbook) ? parsed.lookbook : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    teamAccess: Array.isArray(parsed.teamAccess) ? parsed.teamAccess : [],
    teamInvites: Array.isArray(parsed.teamInvites) ? parsed.teamInvites : [],
    deletedDefaultLookbookIds: Array.isArray(parsed.deletedDefaultLookbookIds)
      ? parsed.deletedDefaultLookbookIds
      : [],
    shops: Array.isArray(parsed.shops) ? parsed.shops : [],
    deletedDefaultShopIds: Array.isArray(parsed.deletedDefaultShopIds)
      ? parsed.deletedDefaultShopIds
      : [],
    activeShopId:
      typeof parsed.activeShopId === 'string' && parsed.activeShopId.trim()
        ? parsed.activeShopId.trim()
        : DEFAULT_BACKEND_SHOP_ID,
    productStock:
      parsed.productStock &&
      typeof parsed.productStock === 'object' &&
      !Array.isArray(parsed.productStock)
        ? parsed.productStock
        : {},
    idempotencyRecords: Array.isArray(parsed.idempotencyRecords)
      ? parsed.idempotencyRecords
      : [],
    waitlist: Array.isArray(parsed.waitlist) ? parsed.waitlist : [],
    ...(Array.isArray(parsed.localClothes) ? { localClothes: parsed.localClothes } : {}),
    ...(Array.isArray(parsed.localStyledFits) ? { localStyledFits: parsed.localStyledFits } : {}),
  };
}

export function assertLocalFileStoreAllowed(operation: string): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `PRODUCTION_LOCAL_STORE_FORBIDDEN: Refused local JSON file storage (${operation}) while NODE_ENV=production.`
    );
  }
}

export function loadBackendState(): BackendDatabaseState {
  assertLocalFileStoreAllowed('loadBackendState');
  if (cachedState) return cachedState;
  ensureDirectories();
  try {
    if (!fs.existsSync(DB_FILE)) {
      cachedState = createEmptyState();
      return cachedState;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BackendDatabaseState>;
    cachedState = normalizeLoadedState(parsed);
    return cachedState;
  } catch {
    cachedState = createEmptyState();
    return cachedState;
  }
}

function writeLocalStateFile(state: BackendDatabaseState): void {
  assertLocalFileStoreAllowed('writeLocalStateFile');
  ensureDirectories();
  cachedState = state;
  const tempPath = path.resolve(
    DATA_DIR,
    `bernos-backend.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  fs.writeFileSync(tempPath, JSON.stringify(state), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
}

export function saveBackendStateLocally(state: BackendDatabaseState): void {
  assertLocalFileStoreAllowed('saveBackendStateLocally');
  writeLocalStateFile(state);
}

export function saveBackendState(state: BackendDatabaseState): void {
  assertLocalFileStoreAllowed('saveBackendState');
  writeLocalStateFile(state);
}

export function resetBackendStateCacheForTests(): void {
  cachedState = null;
}

export function appendAuditLog(
  state: BackendDatabaseState,
  entry: Omit<ServerAuditEntry, 'id' | 'createdAtMs'>
): ServerAuditEntry {
  const fullEntry: ServerAuditEntry = {
    id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    createdAtMs: Date.now(),
    ...entry,
  };
  state.auditLogs.unshift(fullEntry);
  if (state.auditLogs.length > 5000) {
    state.auditLogs.length = 5000;
  }
  try {
    ensureDirectories();
    fs.appendFileSync(AUDIT_ARCHIVE_FILE, `${JSON.stringify(fullEntry)}\n`, 'utf8');
  } catch {
    // Non-fatal in read-only test contexts
  }
  return fullEntry;
}

export function isValidOrderStatusValue(val: unknown): val is ServerOrderStatus {
  return typeof val === 'string' && ALLOWED_STATUSES.includes(val as ServerOrderStatus);
}

export function detectImageMagicBytes(
  buffer: Buffer
): 'png' | 'jpg' | 'webp' | 'gif' | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }

  // WEBP: RIFF .... WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  // GIF: GIF87a or GIF89a
  const gifHeader = buffer.subarray(0, 6).toString('ascii');
  if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
    return 'gif';
  }

  return null;
}

export function saveUploadedImageFromDataUrl(dataUrl: string): {
  filename: string;
  url: string;
  bytes: number;
  mimeType: string;
} {
  ensureDirectories();
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(
    trimmed
  );
  if (!match) {
    throw new Error('INVALID_IMAGE_FORMAT');
  }
  const declaredMime = (match[1] ?? '').toLowerCase();
  const declaredExt = ALLOWED_IMAGE_MIME_TO_EXT[declaredMime];
  if (!declaredExt) {
    throw new Error('UNSUPPORTED_IMAGE_TYPE');
  }

  const buffer = Buffer.from(match[2] ?? '', 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('IMAGE_SIZE_OUT_OF_BOUNDS');
  }

  const actualExt = detectImageMagicBytes(buffer);
  if (!actualExt || actualExt !== declaredExt) {
    throw new Error('MAGIC_BYTES_MISMATCH');
  }

  const filename = `bernos-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${actualExt}`;
  const destination = path.resolve(UPLOADS_DIR, filename);
  if (!destination.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('INVALID_PATH');
  }
  fs.writeFileSync(destination, buffer);

  const mimeMap: Record<'png' | 'jpg' | 'webp' | 'gif', string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
  };

  return {
    filename,
    url: `/api/uploads/${filename}`,
    bytes: buffer.length,
    mimeType: mimeMap[actualExt],
  };
}

export function resolveSafeUploadPath(requestedFilename: string): string | null {
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|webp|gif)$/.test(requestedFilename)) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, requestedFilename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return resolved;
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function formatOrdersToCsv(orders: ServerOrderRecord[]): string {
  // Privacy protection: Verification Code & Gateway Transaction ID are kept out of bulk CSV exports.
  const headers = [
    'Order Number',
    'Status',
    'Branch',
    'Fulfillment',
    'Payment Method',
    'Payment Status',
    'Customer Name',
    'Email',
    'Phone',
    'Shipping Address',
    'Delivery Note',
    'Distance (km)',
    'Driver Fee ($)',
    'Subtotal ($)',
    'Bundle Discount ($)',
    'Goods Total ($)',
    'Currency',
    'Item Count',
    'Created At (ISO)',
  ];

  const rows = orders.map((order) => [
    order.orderNumber,
    order.status,
    order.branchName ?? order.branchId ?? DEFAULT_BACKEND_SHOP_ID,
    order.fulfillmentType,
    order.paymentMethod,
    order.paymentStatus ?? 'UNPAID_ON_ARRIVAL',
    order.customerName,
    order.email,
    order.customerPhone ?? '',
    order.shippingAddress,
    order.deliveryNote ?? '',
    order.deliveryDistanceKm,
    (order.driverDeliveryFeeCents / 100).toFixed(2),
    (order.subtotalCents / 100).toFixed(2),
    (order.bundleDiscountCents / 100).toFixed(2),
    (order.totalCents / 100).toFixed(2),
    order.currency ?? 'USD',
    order.itemCount,
    new Date(order.createdAtMs).toISOString(),
  ]);

  return [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ].join('\n');
}
