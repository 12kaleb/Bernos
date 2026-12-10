import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type ServerOrderStatus =
  | 'CONFIRMED'
  | 'PROCESSING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED';

export interface ServerOrderLineItem {
  productId: string;
  name: string;
  sku: string;
  size: string;
  quantity: number;
  lineTotal: number;
}

export type ServerPaymentMethod =
  | 'PAY_AT_PICKUP'
  | 'PAY_CARRIER_AT_ARRIVAL'
  | 'PAYPAL_BRAINTREE';

export type ServerPaymentStatus =
  | 'UNPAID_ON_ARRIVAL'
  | 'PENDING_BRAINTREE'
  | 'PAID'
  | 'CANCELLED';

export interface ServerOrderRecord {
  id: string;
  orderNumber: string;
  buyerUid: string;
  buyerAuthProvider: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: 'PICKUP' | 'DELIVERY';
  paymentMethod: ServerPaymentMethod;
  paymentStatus: ServerPaymentStatus;
  braintreeTransactionId?: string;
  braintreePaymentInstrument?: string;
  paidAtMs?: number;
  branchId?: string;
  branchName?: string;
  verificationCode: string;
  itemCount: number;
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  deliveryCoordinates?: { lng: number; lat: number };
  total: number;
  items: ServerOrderLineItem[];
  status: ServerOrderStatus;
  createdAtMs: number;
  updatedAtMs: number;
  cancelledAtMs?: number;
  cancelledBy?: string;
  cancelReason?: string;
  handoffSettledAtMs?: number;
  handoffSettledBy?: string;
  isGuestOrder: boolean;
}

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

export interface ServerAuditEntry {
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
  role: 'ADMIN' | 'TEAM';
  status: 'ACTIVE' | 'PAUSED';
  branchId?: string;
  branchName?: string;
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
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'bernos-backend.json');

const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_STATUSES: ServerOrderStatus[] = [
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
  };
}

let cachedState: BackendDatabaseState | null = null;

export function loadBackendState(): BackendDatabaseState {
  if (cachedState) return cachedState;
  ensureDirectories();
  try {
    if (!fs.existsSync(DB_FILE)) {
      cachedState = createEmptyState();
      return cachedState;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BackendDatabaseState>;
    cachedState = {
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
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
    };
    return cachedState;
  } catch {
    cachedState = createEmptyState();
    return cachedState;
  }
}

export function saveBackendState(state: BackendDatabaseState): void {
  ensureDirectories();
  cachedState = state;
  const tempPath = path.resolve(
    DATA_DIR,
    `bernos-backend.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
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
  if (state.auditLogs.length > 300) {
    state.auditLogs.length = 300;
  }
  return fullEntry;
}

export function isValidOrderStatusValue(val: unknown): val is ServerOrderStatus {
  return typeof val === 'string' && ALLOWED_STATUSES.includes(val as ServerOrderStatus);
}

export function saveUploadedImageFromDataUrl(dataUrl: string): {
  filename: string;
  url: string;
  bytes: number;
} {
  ensureDirectories();
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(
    trimmed
  );
  if (!match) {
    throw new Error('INVALID_IMAGE_FORMAT');
  }
  const mime = match[1].toLowerCase();
  const ext = ALLOWED_IMAGE_MIME_TO_EXT[mime];
  if (!ext) {
    throw new Error('UNSUPPORTED_IMAGE_TYPE');
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('IMAGE_SIZE_OUT_OF_BOUNDS');
  }

  const filename = `bernos-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  const destination = path.resolve(UPLOADS_DIR, filename);
  if (!destination.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('INVALID_PATH');
  }
  fs.writeFileSync(destination, buffer);
  return {
    filename,
    url: `/api/uploads/${filename}`,
    bytes: buffer.length,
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
  const headers = [
    'Order Number',
    'Verification Code',
    'Status',
    'Branch',
    'Fulfillment',
    'Payment Method',
    'Payment Status',
    'Braintree Transaction ID',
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
    'Item Count',
    'Created At (ISO)',
  ];

  const rows = orders.map((order) => [
    order.orderNumber,
    order.verificationCode,
    order.status,
    order.branchName ?? order.branchId ?? DEFAULT_BACKEND_SHOP_ID,
    order.fulfillmentType,
    order.paymentMethod,
    order.paymentStatus ?? 'UNPAID_ON_ARRIVAL',
    order.braintreeTransactionId ?? '',
    order.customerName,
    order.email,
    order.customerPhone ?? '',
    order.shippingAddress,
    order.deliveryNote ?? '',
    order.deliveryDistanceKm,
    order.driverDeliveryFee,
    order.subtotal,
    order.bundleDiscount,
    order.total,
    order.itemCount,
    new Date(order.createdAtMs).toISOString(),
  ]);

  return [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ].join('\n');
}
