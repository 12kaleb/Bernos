import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { ALL_CLOTHES, type ProductItem } from './src/data/collection.ts';
import {
  DEFAULT_SHOP_LOCATIONS,
  mergeShopLocations,
  removeShopFromState,
  resolveActiveShop,
  type ShopLocation,
} from './src/data/shops.ts';
import {
  computeAuthoritativeCartPricing,
  formatBraintreeDeclineMessage,
  getBraintreeGateway,
  getBraintreePaymentConfig,
} from './server/payments.ts';
import {
  appendAuditLog,
  DEFAULT_BACKEND_SHOP_ID,
  formatOrdersToCsv,
  isValidOrderStatusValue,
  loadBackendState,
  resolveSafeUploadPath,
  saveBackendState,
  saveUploadedImageFromDataUrl,
  type BackendDatabaseState,
  type ServerLookbookFrame,
  type ServerOrderLineItem,
  type ServerOrderRecord,
  type ServerOrderStatus,
  type ServerPaymentMethod,
  type ServerPaymentStatus,
  type ServerShopLandmark,
  type ServerShopLocation,
  type ServerTeamAccessEntry,
  type ServerTeamInviteRecord,
} from './server/store.ts';

const ROOT_ADMIN_EMAIL = 'kalebteshome94@gmail.com';
const DELIVERY_BASE_FEE = 5;
const DELIVERY_PER_KM_RATE = 0.5;
const MAX_COURIER_DELIVERY_RADIUS_KM = 40;
const TEAM_INVITE_TTL_MS = 72 * 60 * 60 * 1000;
const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
  firestoreDatabaseId?: string;
};

const firebaseAdminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const firebaseAdminAuth = getAuth(firebaseAdminApp);

function readFirestoreStringField(
  fields: Record<string, Record<string, unknown>> | undefined,
  key: string
): string {
  const raw = fields?.[key]?.stringValue;
  return typeof raw === 'string' ? raw : '';
}

async function resolveExtraCatalogProducts(rawItems: unknown[]): Promise<ProductItem[]> {
  const knownIds = new Set(ALL_CLOTHES.map((item) => item.id));
  const unknownIds = new Set<string>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const pid = (item as Record<string, unknown>).productId;
    if (typeof pid === 'string' && pid.trim() && !knownIds.has(pid.trim())) {
      unknownIds.add(pid.trim());
    }
  }
  if (unknownIds.size === 0) return [];
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  try {
    const docs = await Promise.all(
      Array.from(unknownIds).map(async (id) => {
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
        const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/clothes/${encodeURIComponent(id)}`;
        const resp = await fetch(url).catch(() => null);
        if (!resp || !resp.ok) return null;
        return (await resp.json().catch(() => null)) as {
          fields?: Record<string, Record<string, unknown>>;
        } | null;
      })
    );
    const extra: ProductItem[] = [];
    Array.from(unknownIds).forEach((id, idx) => {
      const docJson = docs[idx];
      const fields = docJson?.fields;
      if (!fields) return;
      const status = readFirestoreStringField(fields, 'status');
      const price = readFirestoreStringField(fields, 'price');
      const name = readFirestoreStringField(fields, 'name');
      if (status !== 'PUBLISHED' || !price || !name) return;
      const cat = readFirestoreStringField(fields, 'category');
      extra.push({
        id,
        sku: readFirestoreStringField(fields, 'sku') || '000',
        name,
        price,
        specs: readFirestoreStringField(fields, 'specs'),
        image: readFirestoreStringField(fields, 'image'),
        alt: readFirestoreStringField(fields, 'alt') || name,
        category:
          cat === 'OUTERWEAR' || cat === 'TOPS' || cat === 'BOTTOMS' ? cat : 'TOPS',
        sizes: ['S', 'M', 'L', 'XL'],
        description: readFirestoreStringField(fields, 'description'),
        fabric: readFirestoreStringField(fields, 'fabric'),
        fit: readFirestoreStringField(fields, 'fit'),
        fitProfile: 'BOXY',
        modelNote: '',
        craftDetails: [],
        colorway: readFirestoreStringField(fields, 'colorway'),
        care: readFirestoreStringField(fields, 'care'),
        silhouette: 'tee',
        visualTone: { base: '#101010', shade: '#1F1F1F', accent: '#C1FF00' },
      });
    });
    return extra;
  } catch {
    return [];
  }
}

function sanitizeBranchId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function resolveBranchInfo(
  state: BackendDatabaseState,
  requestedBranchId?: unknown,
  fallbackToActiveShop = false
): { branchId: string; branchName: string } {
  const resolved = getResolvedShopsState(state);
  const candidate = sanitizeBranchId(requestedBranchId);
  if (candidate) {
    const matched = resolved.shops.find((s) => s.id === candidate);
    if (matched) {
      return {
        branchId: matched.id,
        branchName: (matched.shortLabel || matched.name || matched.id).toUpperCase(),
      };
    }
  }
  if (fallbackToActiveShop) {
    return {
      branchId: resolved.activeShop.id,
      branchName: (
        resolved.activeShop.shortLabel ||
        resolved.activeShop.name ||
        resolved.activeShop.id
      ).toUpperCase(),
    };
  }
  const defaultShop =
    resolved.shops.find((s) => s.id === DEFAULT_BACKEND_SHOP_ID) ||
    resolved.activeShop;
  return {
    branchId: candidate || defaultShop.id,
    branchName: (
      defaultShop.shortLabel ||
      defaultShop.name ||
      defaultShop.id
    ).toUpperCase(),
  };
}

function orderBelongsToBranch(
  order: ServerOrderRecord,
  targetBranchId: string
): boolean {
  const effectiveOrderBranch =
    sanitizeBranchId(order.branchId) || DEFAULT_BACKEND_SHOP_ID;
  const effectiveTarget = sanitizeBranchId(targetBranchId) || DEFAULT_BACKEND_SHOP_ID;
  return effectiveOrderBranch === effectiveTarget;
}

function getCallerBranchId(caller?: VerifiedCaller | null): string {
  return sanitizeBranchId(caller?.branchId) || DEFAULT_BACKEND_SHOP_ID;
}

interface VerifiedCaller {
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
}

interface AuthenticatedRequest extends Request {
  caller?: VerifiedCaller | null;
}

function buildVerifiedCaller(decoded: DecodedIdToken): VerifiedCaller {
  const email =
    typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  const emailVerified = decoded.email_verified === true;
  const phoneNumber =
    typeof decoded.phone_number === 'string' ? decoded.phone_number.trim() : '';
  const provider =
    typeof decoded.firebase?.sign_in_provider === 'string'
      ? decoded.firebase.sign_in_provider
      : 'unknown';

  const isPhoneVerified = phoneNumber.length >= 7 && provider === 'phone';
  const isVerified = emailVerified || isPhoneVerified;
  const isRootAdmin = emailVerified && email === ROOT_ADMIN_EMAIL;

  const state = loadBackendState();
  const rosterMatch = emailVerified
    ? state.teamAccess.find(
        (member) =>
          member.email.toLowerCase() === email && member.status === 'ACTIVE'
      )
    : undefined;

  const isAdminManager = isRootAdmin || rosterMatch?.role === 'ADMIN';
  const isTeamAuthorized = isAdminManager || Boolean(rosterMatch);

  let branchId: string | undefined;
  let branchName: string | undefined;
  if (isRootAdmin) {
    branchId = 'ALL';
    branchName = 'ALL BRANCHES';
  } else if (rosterMatch) {
    const resolvedBranch = resolveBranchInfo(
      state,
      rosterMatch.branchId || DEFAULT_BACKEND_SHOP_ID
    );
    branchId = resolvedBranch.branchId;
    branchName = (rosterMatch.branchName || resolvedBranch.branchName).toUpperCase();
  }

  return {
    uid: decoded.uid,
    email,
    emailVerified,
    phoneNumber,
    provider,
    isVerified,
    isRootAdmin,
    isAdminManager,
    isTeamAuthorized,
    ...(branchId ? { branchId } : {}),
    ...(branchName ? { branchName } : {}),
  };
}

export interface BackendAppOptions {
  verifyToken?: (token: string) => Promise<{
    uid: string;
    email?: string;
    email_verified?: boolean;
    phone_number?: string;
    firebase?: { sign_in_provider?: string };
  }>;
  disableEmailSend?: boolean;
}

function buildTokenResolver(options?: BackendAppOptions) {
  const verifyFn =
    options?.verifyToken ?? ((token: string) => firebaseAdminAuth.verifyIdToken(token));

  async function resolveDecodedTokenFromHeader(req: Request): Promise<DecodedIdToken | null> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return null;
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) return null;
    try {
      const decoded = await verifyFn(token);
      return decoded as DecodedIdToken;
    } catch {
      return null;
    }
  }

  async function resolveCallerFromHeader(req: Request): Promise<VerifiedCaller | null> {
    const decoded = await resolveDecodedTokenFromHeader(req);
    if (!decoded) return null;
    return buildVerifiedCaller(decoded);
  }

  return { resolveDecodedTokenFromHeader, resolveCallerFromHeader };
}

function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function resolveInviteOrigin(req: Request): string {
  const envOrigin = process.env.APP_URL?.trim();
  if (
    envOrigin &&
    envOrigin !== 'MY_APP_URL' &&
    /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?/.test(envOrigin)
  ) {
    return envOrigin.replace(/\/+$/, '');
  }
  const forwardedProto = sanitizeShortText(req.headers['x-forwarded-proto'], 16).split(',')[0]?.trim();
  const proto = forwardedProto === 'https' || req.protocol === 'https' ? 'https' : 'http';
  const rawHost = sanitizeShortText(req.headers['x-forwarded-host'] || req.get('host'), 120)
    .split(',')[0]
    ?.trim();
  if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost)) {
    return `${proto}://${rawHost}`;
  }
  return 'http://localhost:3000';
}

type TeamInviteLifecycleStatus = 'PENDING' | 'CONSUMED' | 'EXPIRED' | 'REVOKED';

function computeInviteLifecycleStatus(
  invite: ServerTeamInviteRecord,
  now = Date.now()
): TeamInviteLifecycleStatus {
  if (invite.consumedAtMs) return 'CONSUMED';
  if (invite.revokedAtMs) return 'REVOKED';
  if (now > invite.expiresAtMs) return 'EXPIRED';
  return 'PENDING';
}

function toSanitizedInviteSummary(invite: ServerTeamInviteRecord, now = Date.now()) {
  return {
    id: invite.id,
    email: invite.email,
    name: invite.name,
    role: invite.role,
    branchId: invite.branchId || DEFAULT_BACKEND_SHOP_ID,
    branchName: invite.branchName,
    createdByEmail: invite.createdByEmail,
    createdAtMs: invite.createdAtMs,
    expiresAtMs: invite.expiresAtMs,
    consumedAtMs: invite.consumedAtMs,
    revokedAtMs: invite.revokedAtMs,
    emailDeliveryStatus: invite.emailDeliveryStatus,
    emailDeliveryNote: invite.emailDeliveryNote,
    status: computeInviteLifecycleStatus(invite, now),
  };
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendTeamInviteEmail(params: {
  toEmail: string;
  toName: string;
  role: 'ADMIN' | 'TEAM';
  branchName?: string;
  inviteUrl: string;
  invitedByEmail: string;
  disableEmailSend?: boolean;
}): Promise<{ sent: boolean; note: string }> {
  if (params.disableEmailSend) {
    return {
      sent: false,
      note: 'Single-use invitation link generated. Share it directly with your teammate.',
    };
  }
  const resendApiKey = process.env.RESEND_API_KEY?.trim() ?? '';
  if (!resendApiKey || resendApiKey.startsWith('MY_')) {
    return {
      sent: false,
      note: 'Single-use setup link generated. Copy and send it to your colleague (add RESEND_API_KEY in Secrets to send emails automatically).',
    };
  }
  const fromAddress =
    process.env.EMAIL_FROM?.trim() || 'Bernos Studio <onboarding@resend.dev>';
  const branchLabel = params.branchName || 'Assigned Studio Branch';
  const roleSummary =
    params.role === 'ADMIN'
      ? `BRANCH ADMIN (${branchLabel} — Branch catalog, orders, dispatch & staff)`
      : `TEAM (${branchLabel} — Customer orders, QR pickup verification, dispatch & SKU stock)`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.toEmail],
        subject: `You're invited to BERNOS Studio · ${branchLabel} (${params.role})`,
        text: [
          `Hi ${params.toName},`,
          '',
          `${params.invitedByEmail} invited you to join the BERNOS Studio Workspace as ${roleSummary}.`,
          `Branch Scope: ${branchLabel}`,
          '',
          `Set your password using this single-use link (expires in 72 hours):`,
          params.inviteUrl,
          '',
          'Password rules: min 10 characters, uppercase, lowercase, number, special character, no spaces.',
        ].join('\n'),
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#F1F0EA;color:#101010;border:2px solid #101010;">
            <p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 8px;">BERNOS STUDIO INVITATION · ${escapeHtmlText(branchLabel)}</p>
            <h1 style="font-size:24px;margin:0 0 16px;">SET YOUR TEAM PASSWORD</h1>
            <p style="font-size:14px;line-height:1.5;">Hi <strong>${escapeHtmlText(params.toName)}</strong>,</p>
            <p style="font-size:14px;line-height:1.5;"><strong>${escapeHtmlText(params.invitedByEmail)}</strong> added your account (<strong>${escapeHtmlText(params.toEmail)}</strong>) with <strong>${escapeHtmlText(roleSummary)}</strong> access.</p>
            <p style="margin:24px 0;"><a href="${escapeHtmlText(params.inviteUrl)}" style="display:inline-block;background:#101010;color:#C1FF00;padding:12px 22px;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:0.06em;">SET PASSWORD &amp; ACTIVATE</a></p>
            <p style="font-size:12px;line-height:1.5;color:#444;">Password requirements: at least 10 characters, 1 uppercase, 1 lowercase, 1 number, 1 special symbol, no spaces.</p>
          </div>
        `,
      }),
    });
    if (!resp.ok) {
      return {
        sent: false,
        note: `Email dispatch returned ${resp.status}. Share the single-use setup link directly below.`,
      };
    }
    return {
      sent: true,
      note: `Invitation email sent to ${params.toEmail}. You can also copy the link below.`,
    };
  } catch {
    return {
      sent: false,
      note: 'Could not reach email service. Share the single-use setup link directly below.',
    };
  }
}

function sanitizeShortText(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function isValidSafeUrlOrAsset(value: string): boolean {
  if (value.length < 5 || value.length > 500000) return false;
  if (value.startsWith('/api/uploads/') || value.startsWith('/images/') || value.startsWith('/src/assets/')) {
    return !value.includes('..');
  }
  if (value.startsWith('https://') || value.startsWith('http://')) {
    return value.length <= 500;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) {
    return true;
  }
  return false;
}

function maskAddressForPublicTracker(address: string): string {
  const parts = address
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return address;
  return parts.slice(1).join(', ');
}

function buildPublicOrderView(order: ServerOrderRecord) {
  const paymentStatus: ServerPaymentStatus =
    order.paymentStatus ??
    (order.paymentMethod === 'PAYPAL_BRAINTREE'
      ? 'PENDING_BRAINTREE'
      : 'UNPAID_ON_ARRIVAL');

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    verificationCode: order.verificationCode,
    status: order.status,
    branchId: order.branchId || DEFAULT_BACKEND_SHOP_ID,
    branchName: order.branchName,
    fulfillmentType: order.fulfillmentType,
    paymentMethod: order.paymentMethod,
    paymentStatus,
    ...(order.braintreeTransactionId
      ? { braintreeTransactionId: order.braintreeTransactionId }
      : {}),
    ...(order.braintreePaymentInstrument
      ? { braintreePaymentInstrument: order.braintreePaymentInstrument }
      : {}),
    paidAtMs: order.paidAtMs,
    customerFirstName: order.customerName.split(/\s+/)[0] || 'Customer',
    deliveryArea:
      order.fulfillmentType === 'PICKUP'
        ? order.shippingAddress
        : maskAddressForPublicTracker(order.shippingAddress),
    deliveryNote: order.deliveryNote ?? '',
    deliveryDistanceKm: order.deliveryDistanceKm,
    driverDeliveryFee: order.driverDeliveryFee,
    subtotal: order.subtotal,
    bundleDiscount: order.bundleDiscount,
    total: order.total,
    itemCount: order.itemCount,
    items: order.items,
    createdAtMs: order.createdAtMs,
    updatedAtMs: order.updatedAtMs,
    cancelledAtMs: order.cancelledAtMs,
    cancelReason: order.cancelReason,
    handoffSettledAtMs: order.handoffSettledAtMs,
  };
}

function getResolvedShopsState(state: BackendDatabaseState): {
  shops: ShopLocation[];
  activeShopId: string;
  activeShop: ShopLocation;
  deletedDefaultIds: string[];
} {
  const shops = mergeShopLocations(
    DEFAULT_SHOP_LOCATIONS,
    state.shops,
    state.deletedDefaultShopIds
  );
  const activeShop = resolveActiveShop(shops, state.activeShopId);
  return {
    shops,
    activeShopId: activeShop.id,
    activeShop,
    deletedDefaultIds: state.deletedDefaultShopIds,
  };
}

export function createBernosBackendApp(options?: BackendAppOptions) {
  const app = express();
  app.disable('x-powered-by');
  const { resolveDecodedTokenFromHeader, resolveCallerFromHeader } = buildTokenResolver(options);

  const attachOptionalAuth = async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    req.caller = await resolveCallerFromHeader(req);
    next();
  };

  const requireVerifiedAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required. Sign in with Firebase.' });
      return;
    }
    if (!caller.isVerified) {
      res.status(403).json({
        error:
          'Account verification pending. Verify your email link or phone OTP with Firebase first.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  const requireTeamAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Team sign-in required.' });
      return;
    }
    if (!caller.isTeamAuthorized) {
      res.status(403).json({ error: 'Authorized Bernos studio team access required.' });
      return;
    }
    req.caller = caller;
    next();
  };

  const requireAdminAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Admin sign-in required.' });
      return;
    }
    if (!caller.isAdminManager) {
      res.status(403).json({
        error: 'Root Admin or Branch Admin role required for this action.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  const requireRootAdminAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Root Admin sign-in required.' });
      return;
    }
    if (!caller.isRootAdmin) {
      res.status(403).json({
        error:
          'Primary Root Admin is above all branches and exclusively controls global shop locations and branch admin assignments.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'bernos-custom-backend',
      timestamp: Date.now(),
    });
  });

  // Multi-shop locations: public read, Root-Admin-only selection & CRUD
  app.get('/api/shops', (_req, res) => {
    const state = loadBackendState();
    res.json(getResolvedShopsState(state));
  });

  app.put('/api/shops/active', requireRootAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedShopId = sanitizeShortText(req.body?.shopId, 80);
    if (!requestedShopId) {
      res.status(400).json({ error: 'Select a valid shopId.' });
      return;
    }

    const state = loadBackendState();
    const resolved = getResolvedShopsState(state);
    const matched = resolved.shops.find((s) => s.id === requestedShopId);
    if (!matched) {
      res.status(404).json({ error: 'Selected shop location does not exist.' });
      return;
    }

    state.activeShopId = matched.id;
    appendAuditLog(state, {
      action: 'SHOP_LOCATION_SELECTED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: matched.id,
      branchId: matched.id,
      summary: `Active shop switched to ${matched.name} (${matched.city}, ${matched.country})`,
    });
    saveBackendState(state);

    res.json(getResolvedShopsState(state));
  });

  app.post('/api/shops', requireRootAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;

    const body = req.body ?? {};
    const name = sanitizeShortText(body.name, 80).toUpperCase();
    const city = sanitizeShortText(body.city, 64);
    const country = sanitizeShortText(body.country, 64);
    const address = sanitizeShortText(body.address, 140);
    const postalCode = sanitizeShortText(body.postalCode, 24) || '00000';
    const phoneHint = sanitizeShortText(body.phoneHint, 32) || '+251 91 100 0000';
    const shortLabel =
      sanitizeShortText(body.shortLabel, 32).toUpperCase() ||
      `${city.toUpperCase().slice(0, 14)} STUDIO`;

    const coordsRaw = body.coordinates ?? {};
    const lat = Number(coordsRaw.lat);
    const lng = Number(coordsRaw.lng);

    if (
      name.length < 2 ||
      city.length < 2 ||
      country.length < 2 ||
      address.length < 3 ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -85 ||
      lat > 85 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({
        error:
          'Provide a studio name, street address, city, country, and valid coordinates (lat -85..85, lng -180..180).',
      });
      return;
    }

    const rawId = sanitizeShortText(body.id, 64)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    const slugBase = `${city}-${name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const id = rawId || `shop-${slugBase || 'studio'}-${Date.now().toString(36)}`;

    const rawLandmarks: unknown[] = Array.isArray(body.landmarks)
      ? body.landmarks
      : [];
    const landmarks: ServerShopLandmark[] = rawLandmarks
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 10)
      .map((item, idx) => {
        const lmCoords =
          item.coordinates && typeof item.coordinates === 'object'
            ? (item.coordinates as Record<string, unknown>)
            : {};
        const lmLng = Number(lmCoords.lng);
        const lmLat = Number(lmCoords.lat);
        if (!Number.isFinite(lmLng) || !Number.isFinite(lmLat)) return null;
        const lmLabel = sanitizeShortText(item.label, 32).toUpperCase();
        const lmArea = sanitizeShortText(item.area, 64);
        if (!lmLabel || !lmArea) return null;
        return {
          id: sanitizeShortText(item.id, 40) || `lm-${idx + 1}`,
          label: lmLabel,
          area: lmArea,
          postalCode: sanitizeShortText(item.postalCode, 20) || postalCode,
          coordinates: {
            lng: Math.round(lmLng * 10000) / 10000,
            lat: Math.round(lmLat * 10000) / 10000,
          },
        };
      })
      .filter((item): item is ServerShopLandmark => item !== null);

    const state = loadBackendState();
    const existingIdx = state.shops.findIndex((s) => s.id === id);
    const isBuiltIn = DEFAULT_SHOP_LOCATIONS.some((b) => b.id === id);
    const now = Date.now();

    const savedShop: ServerShopLocation = {
      id,
      name,
      shortLabel,
      address,
      city,
      country,
      postalCode,
      phoneHint,
      coordinates: {
        lng: Math.round(lng * 10000) / 10000,
        lat: Math.round(lat * 10000) / 10000,
      },
      landmarks,
      isCustom: !isBuiltIn,
      createdAtMs: existingIdx >= 0 ? state.shops[existingIdx].createdAtMs : now,
      updatedAtMs: now,
    };

    if (existingIdx >= 0) {
      state.shops[existingIdx] = savedShop;
    } else {
      state.shops.push(savedShop);
    }
    state.deletedDefaultShopIds = state.deletedDefaultShopIds.filter(
      (deletedId) => deletedId !== savedShop.id
    );

    if (body.setActive === true) {
      state.activeShopId = savedShop.id;
    }

    appendAuditLog(state, {
      action: 'SHOP_LOCATION_SAVED',
      actorUid: req.caller?.uid ?? 'admin',
      actorLabel: req.caller?.email || req.caller?.uid || 'admin',
      targetId: savedShop.id,
      summary: `${savedShop.name} (${savedShop.city}, ${savedShop.country})${body.setActive ? ' saved & activated' : ' saved'}`,
    });
    saveBackendState(state);

    res.status(existingIdx >= 0 ? 200 : 201).json({
      shop: savedShop,
      ...getResolvedShopsState(state),
    });
  });

  app.post('/api/shops/restore', requireRootAdminAuth, (req: AuthenticatedRequest, res) => {
    const state = loadBackendState();
    const restoredCount = state.deletedDefaultShopIds.length;
    state.deletedDefaultShopIds = [];
    if (restoredCount > 0) {
      appendAuditLog(state, {
        action: 'SHOP_LOCATION_RESTORED',
        actorUid: req.caller!.uid,
        actorLabel: req.caller!.email || req.caller!.uid,
        targetId: 'default-shops',
        summary: `Restored ${restoredCount} preset studio location${restoredCount === 1 ? '' : 's'}`,
      });
      saveBackendState(state);
    }

    res.json({
      ok: true,
      restoredCount,
      ...getResolvedShopsState(state),
    });
  });

  app.delete('/api/shops/:id', requireRootAdminAuth, (req: AuthenticatedRequest, res) => {
    const id = sanitizeShortText(req.params.id, 80);
    if (!id) {
      res.status(400).json({ error: 'Invalid shop location ID.' });
      return;
    }

    const state = loadBackendState();
    const outcome = removeShopFromState({
      customShops: state.shops,
      deletedDefaultIds: state.deletedDefaultShopIds,
      activeShopId: state.activeShopId,
      shopIdToRemove: id,
    });

    if (outcome.ok === false) {
      if (outcome.code === 'CANNOT_REMOVE_LAST_SHOP') {
        res.status(400).json({
          error: 'At least one active shop location must remain on the storefront.',
        });
        return;
      }
      res.status(404).json({ error: 'Shop location not found.' });
      return;
    }

    state.shops = outcome.customShops as ServerShopLocation[];
    state.deletedDefaultShopIds = outcome.deletedDefaultIds;
    state.activeShopId = outcome.activeShopId;

    appendAuditLog(state, {
      action: 'SHOP_LOCATION_DELETED',
      actorUid: req.caller?.uid ?? 'admin',
      actorLabel: req.caller?.email || req.caller?.uid || 'admin',
      targetId: id,
      summary: `Removed shop location ${outcome.removedShop.name} (${outcome.removedShop.city})`,
    });
    saveBackendState(state);

    res.json({
      ok: true,
      ...getResolvedShopsState(state),
    });
  });

  app.get('/api/payments/config', (_req, res) => {
    res.json(getBraintreePaymentConfig());
  });

  app.post(
    '/api/payments/braintree/client-token',
    async (_req, res) => {
      const gateway = getBraintreeGateway();
      if (!gateway) {
        res.status(503).json({
          code: 'BRAINTREE_NOT_CONFIGURED',
          error:
            'PayPal Braintree is ready on the backend. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets to accept PayPal and card payments, or switch to Pay on Arrival.',
        });
        return;
      }

      try {
        const result = await gateway.clientToken.generate({});
        if (!result.success || !result.clientToken) {
          res.status(502).json({
            error:
              result.message ||
              'Could not generate a PayPal Braintree client token right now.',
          });
          return;
        }
        const cfg = getBraintreePaymentConfig();
        res.json({
          clientToken: result.clientToken,
          mode: cfg.mode,
        });
      } catch {
        res.status(502).json({
          error: 'Could not reach PayPal Braintree to initialize checkout.',
        });
      }
    }
  );

  app.post(
    '/api/payments/braintree/checkout',
    attachOptionalAuth,
    async (req: AuthenticatedRequest, res) => {
      const body = req.body ?? {};
      const orderNumber = sanitizeShortText(body.orderNumber, 32).toUpperCase();
      const verificationCode = sanitizeShortText(body.verificationCode, 20)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '');
      const customerName = sanitizeShortText(body.customerName, 80);
      const email = sanitizeShortText(body.email, 120).toLowerCase();
      const customerPhone = sanitizeShortText(body.customerPhone, 32);
      const shippingAddress = sanitizeShortText(body.shippingAddress, 240);
      const deliveryNote = sanitizeShortText(body.deliveryNote, 240);
      const paymentMethodNonce = sanitizeShortText(body.paymentMethodNonce, 256);
      const deviceData = sanitizeShortText(body.deviceData, 4096);
      const fulfillmentType =
        body.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';

      const distanceRaw = Number(body.deliveryDistanceKm ?? 0);
      const deliveryDistanceKm =
        fulfillmentType === 'PICKUP' || !Number.isFinite(distanceRaw) || distanceRaw < 0
          ? 0
          : Math.round(distanceRaw * 100) / 100;

      if (
        fulfillmentType === 'DELIVERY' &&
        deliveryDistanceKm > MAX_COURIER_DELIVERY_RADIUS_KM
      ) {
        res.status(400).json({
          error: `Delivery destination exceeds our ${MAX_COURIER_DELIVERY_RADIUS_KM} km courier delivery zone.`,
        });
        return;
      }

      if (
        !orderNumber ||
        !verificationCode ||
        customerName.length < 2 ||
        !email.includes('@') ||
        shippingAddress.length < 5
      ) {
        res.status(400).json({
          error: 'Incomplete checkout details for PayPal Braintree payment.',
        });
        return;
      }

      const rawItems: unknown[] = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Your shopping bag is empty.' });
        return;
      }

      const gateway = getBraintreeGateway();
      if (!gateway) {
        res.status(503).json({
          code: 'BRAINTREE_NOT_CONFIGURED',
          error:
            'PayPal Braintree is ready on the backend. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets to accept PayPal & cards, or switch to Pay on Arrival.',
        });
        return;
      }

      if (!paymentMethodNonce) {
        res.status(400).json({
          error: 'Select a card or PayPal account in the payment widget first.',
        });
        return;
      }

      let pricing;
      try {
        const extraProducts = await resolveExtraCatalogProducts(rawItems);
        pricing = computeAuthoritativeCartPricing(rawItems, extraProducts);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        res.status(400).json({
          error: msg.startsWith('UNKNOWN_PRODUCT:')
            ? 'One or more garments could not be verified in the catalog.'
            : 'Could not verify cart pricing for PayPal Braintree checkout.',
        });
        return;
      }

      const driverDeliveryFee =
        fulfillmentType === 'DELIVERY'
          ? Math.round((DELIVERY_BASE_FEE + deliveryDistanceKm * DELIVERY_PER_KM_RATE) * 100) / 100
          : 0;

      const coordsRaw = body.deliveryCoordinates;
      const deliveryCoordinates =
        coordsRaw &&
        typeof coordsRaw.lng === 'number' &&
        typeof coordsRaw.lat === 'number' &&
        Number.isFinite(coordsRaw.lng) &&
        Number.isFinite(coordsRaw.lat)
          ? { lng: coordsRaw.lng, lat: coordsRaw.lat }
          : undefined;

      const caller = req.caller;
      const isVerifiedCaller = Boolean(caller?.isVerified);
      const buyerUid = isVerifiedCaller && caller ? caller.uid : 'guest-web';
      const now = Date.now();
      const orderId =
        sanitizeShortText(body.id, 100).replace(/[^a-zA-Z0-9_-]/g, '-') ||
        `ord_${now}_${verificationCode}`;

      const nameParts = customerName.split(/\s+/).filter(Boolean);
      const firstName = nameParts[0] || customerName;
      const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

      try {
        const saleResult = await gateway.transaction.sale({
          amount: pricing.amountUsd,
          paymentMethodNonce,
          ...(deviceData ? { deviceData } : {}),
          orderId: orderNumber,
          customer: {
            firstName,
            ...(lastName ? { lastName } : {}),
            email,
            ...(customerPhone ? { phone: customerPhone } : {}),
          },
          options: {
            submitForSettlement: true,
            paypal: {
              customField: `BERNOS ${fulfillmentType} · CODE ${verificationCode}`,
              description: `Bernos Studio (${pricing.itemCount} piece${pricing.itemCount === 1 ? '' : 's'}) · Order #${orderNumber}`,
            },
          },
        });

        if (!saleResult.success || !saleResult.transaction?.id) {
          const paymentMode = getBraintreePaymentConfig().mode;
          res.status(402).json({
            code: 'BRAINTREE_PAYMENT_DECLINED',
            error: formatBraintreeDeclineMessage(
              saleResult.message,
              paymentMode,
              fulfillmentType
            ),
          });
          return;
        }

        const state = loadBackendState();
        const branchInfo = resolveBranchInfo(state, body.branchId, true);
        const braintreeTransactionId = saleResult.transaction.id;
        const braintreePaymentInstrument =
          saleResult.transaction.paymentInstrumentType || 'braintree';

        const record: ServerOrderRecord = {
          id: orderId,
          orderNumber,
          buyerUid,
          buyerAuthProvider: isVerifiedCaller && caller ? caller.provider : 'guest',
          customerName,
          email,
          ...(customerPhone ? { customerPhone } : {}),
          shippingAddress,
          ...(deliveryNote ? { deliveryNote } : {}),
          fulfillmentType,
          paymentMethod: 'PAYPAL_BRAINTREE',
          paymentStatus: 'PAID',
          braintreeTransactionId,
          braintreePaymentInstrument,
          paidAtMs: now,
          branchId: branchInfo.branchId,
          branchName: branchInfo.branchName,
          verificationCode,
          itemCount: pricing.itemCount,
          subtotal: pricing.subtotal,
          bundleDiscount: pricing.bundleDiscount,
          shipping: 0,
          deliveryDistanceKm,
          driverDeliveryFee,
          ...(deliveryCoordinates ? { deliveryCoordinates } : {}),
          total: pricing.total,
          items: pricing.items,
          status: 'CONFIRMED',
          createdAtMs: now,
          updatedAtMs: now,
          isGuestOrder: !isVerifiedCaller,
        };

        const existingIdx = state.orders.findIndex(
          (item) => item.id === record.id || item.verificationCode === record.verificationCode
        );
        if (existingIdx >= 0) {
          state.orders[existingIdx] = record;
        } else {
          state.orders.unshift(record);
        }

        appendAuditLog(state, {
          action: 'BRAINTREE_PAYMENT_SUCCEEDED',
          actorUid: record.buyerUid,
          actorLabel: isVerifiedCaller
            ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
            : `Guest (${customerName})`,
          targetId: record.orderNumber,
          branchId: branchInfo.branchId,
          summary: `PayPal Braintree settled ${record.orderNumber} [${branchInfo.branchName}] (${braintreeTransactionId} · $${record.total} goods${record.driverDeliveryFee > 0 ? ` · $${record.driverDeliveryFee.toFixed(2)} driver fee separate` : ''})`,
        });
        saveBackendState(state);

        res.status(201).json({
          order: record,
          transaction: {
            id: braintreeTransactionId,
            status: saleResult.transaction.status,
            paymentInstrumentType: braintreePaymentInstrument,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Could not process PayPal Braintree transaction right now.';
        res.status(502).json({ error: message });
      }
    }
  );

  app.post(
    '/api/payments/braintree/webhook',
    express.urlencoded({ extended: false, limit: '1mb' }),
    async (req, res) => {
      const gateway = getBraintreeGateway();
      if (!gateway) {
        res.status(503).json({
          code: 'BRAINTREE_NOT_CONFIGURED',
          error: 'PayPal Braintree credentials are not configured on this server.',
        });
        return;
      }

      const btSignature =
        typeof req.body?.bt_signature === 'string' ? req.body.bt_signature : '';
      const btPayload =
        typeof req.body?.bt_payload === 'string' ? req.body.bt_payload : '';

      if (!btSignature || !btPayload) {
        res.status(400).json({ error: 'Missing Braintree webhook signature or payload.' });
        return;
      }

      try {
        const notification = await gateway.webhookNotification.parse(
          btSignature,
          btPayload
        );
        const kind = String(notification.kind ?? '');
        const txId =
          'transaction' in notification && notification.transaction?.id
            ? notification.transaction.id
            : 'dispute' in notification && notification.dispute?.transaction?.id
              ? notification.dispute.transaction.id
              : undefined;

        if (txId) {
          const state = loadBackendState();
          const idx = state.orders.findIndex(
            (item) => item.braintreeTransactionId === txId
          );
          if (idx >= 0) {
            const prev = state.orders[idx];
            if (kind.includes('dispute_opened') || kind.includes('settlement_declined')) {
              state.orders[idx] = {
                ...prev,
                paymentStatus: 'CANCELLED',
                updatedAtMs: Date.now(),
              };
              appendAuditLog(state, {
                action: 'BRAINTREE_WEBHOOK_DISPUTED',
                actorUid: prev.buyerUid,
                actorLabel: 'braintree-webhook',
                targetId: prev.orderNumber,
                summary: `Braintree webhook (${kind}) flagged ${prev.orderNumber} (${txId})`,
              });
              saveBackendState(state);
            } else if (kind.includes('settled') || kind.includes('disbursed')) {
              state.orders[idx] = {
                ...prev,
                paymentStatus: 'PAID',
                paidAtMs: prev.paidAtMs ?? Date.now(),
                updatedAtMs: Date.now(),
              };
              appendAuditLog(state, {
                action: 'BRAINTREE_WEBHOOK_SETTLED',
                actorUid: prev.buyerUid,
                actorLabel: 'braintree-webhook',
                targetId: prev.orderNumber,
                summary: `Braintree webhook (${kind}) confirmed settlement for ${prev.orderNumber} (${txId})`,
              });
              saveBackendState(state);
            }
          }
        }

        res.json({ received: true, kind });
      } catch {
        res.status(400).json({ error: 'Braintree webhook verification failed.' });
      }
    }
  );

  app.get('/api/auth/session', attachOptionalAuth, (req: AuthenticatedRequest, res) => {
    if (!req.caller) {
      res.json({ authenticated: false, user: null });
      return;
    }
    res.json({
      authenticated: true,
      user: req.caller,
    });
  });

  app.post('/api/team/sync', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const membersRaw = Array.isArray(req.body?.members) ? req.body.members : [];

    if (caller.isRootAdmin) {
      const cleaned: ServerTeamAccessEntry[] = [];
      for (const item of membersRaw) {
        const email = sanitizeShortText(item?.email, 120).toLowerCase();
        if (!email || !email.includes('@')) continue;
        const role: 'ADMIN' | 'TEAM' = item?.role === 'ADMIN' ? 'ADMIN' : 'TEAM';
        const status: 'ACTIVE' | 'PAUSED' = item?.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
        const branchInfo = resolveBranchInfo(state, item?.branchId);
        cleaned.push({
          email,
          role,
          status,
          branchId: branchInfo.branchId,
          branchName:
            sanitizeShortText(item?.branchName, 64).toUpperCase() ||
            branchInfo.branchName,
        });
      }
      state.teamAccess = cleaned;
      saveBackendState(state);
      res.json({ ok: true, count: cleaned.length });
      return;
    }

    // Branch Admin: can only sync TEAM staff within their own assigned branch
    const callerBranchId = getCallerBranchId(caller);
    const callerBranchName = caller.branchName || resolveBranchInfo(state, callerBranchId).branchName;
    const syncedBranchTeam: ServerTeamAccessEntry[] = [];

    for (const item of membersRaw) {
      const email = sanitizeShortText(item?.email, 120).toLowerCase();
      if (!email || !email.includes('@')) continue;
      if (email === ROOT_ADMIN_EMAIL) {
        res.status(403).json({
          error: 'Branch Admins cannot modify the primary Root Admin.',
        });
        return;
      }
      const requestedRole: 'ADMIN' | 'TEAM' = item?.role === 'ADMIN' ? 'ADMIN' : 'TEAM';
      const requestedBranch = sanitizeBranchId(item?.branchId);
      if (requestedBranch && requestedBranch !== callerBranchId) {
        res.status(403).json({
          error: 'Branch Admins can only manage staff inside their own branch.',
        });
        return;
      }
      const existing = state.teamAccess.find(
        (entry) => entry.email.toLowerCase() === email
      );
      if (existing && (existing.role === 'ADMIN' || sanitizeBranchId(existing.branchId || DEFAULT_BACKEND_SHOP_ID) !== callerBranchId)) {
        if (email === caller.email && requestedRole === 'ADMIN') {
          continue;
        }
        res.status(403).json({
          error: 'Branch Admins cannot modify Branch Admin accounts or staff from other branches.',
        });
        return;
      }
      if (requestedRole === 'ADMIN') {
        if (email === caller.email) continue;
        res.status(403).json({
          error: 'Only the Root Admin can grant or edit Branch Admin access.',
        });
        return;
      }
      const status: 'ACTIVE' | 'PAUSED' = item?.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
      syncedBranchTeam.push({
        email,
        role: 'TEAM',
        status,
        branchId: callerBranchId,
        branchName: callerBranchName,
      });
    }

    const preservedOutsideBranchTeam = state.teamAccess.filter((entry) => {
      if (entry.role === 'ADMIN') return true;
      const entryBranch = sanitizeBranchId(entry.branchId) || DEFAULT_BACKEND_SHOP_ID;
      return entryBranch !== callerBranchId;
    });
    state.teamAccess = [...preservedOutsideBranchTeam, ...syncedBranchTeam];
    saveBackendState(state);
    res.json({ ok: true, count: syncedBranchTeam.length });
  });

  // Admin-only: list sanitized invite status summaries (Root Admin sees all; Branch Admin sees own branch TEAM)
  app.get('/api/team/invites', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const now = Date.now();
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const callerBranchId = getCallerBranchId(caller);

    const invites = state.teamInvites
      .filter((item) => {
        const itemBranch = sanitizeBranchId(item.branchId) || DEFAULT_BACKEND_SHOP_ID;
        if (caller.isRootAdmin) {
          if (requestedBranch && requestedBranch !== 'all') {
            return itemBranch === requestedBranch;
          }
          return true;
        }
        return item.role === 'TEAM' && itemBranch === callerBranchId;
      })
      .slice()
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 100)
      .map((item) => toSanitizedInviteSummary(item, now));
    res.json({ invites });
  });

  // Create or re-issue a single-use invitation link (Root Admin: any branch/role; Branch Admin: own branch TEAM only)
  app.post('/api/team/invites', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const email = sanitizeShortText(req.body?.email, 120).toLowerCase();
    const name = sanitizeShortText(req.body?.name, 80);
    const role: 'ADMIN' | 'TEAM' = req.body?.role === 'ADMIN' ? 'ADMIN' : 'TEAM';

    if (!name || name.length < 1 || !email || !SIMPLE_EMAIL_PATTERN.test(email)) {
      res.status(400).json({ error: 'Provide a valid team member name and email address.' });
      return;
    }
    if (email === ROOT_ADMIN_EMAIL) {
      res.status(400).json({ error: `${ROOT_ADMIN_EMAIL} is already the primary root admin.` });
      return;
    }

    const state = loadBackendState();
    const callerBranchId = getCallerBranchId(caller);
    const requestedBranchId = sanitizeBranchId(req.body?.branchId);

    if (!caller.isRootAdmin) {
      if (role === 'ADMIN') {
        res.status(403).json({
          error: 'Only the primary Root Admin can invite or assign Branch Admins.',
        });
        return;
      }
      if (requestedBranchId && requestedBranchId !== callerBranchId) {
        res.status(403).json({
          error: 'Branch Admins can only invite TEAM staff to their own assigned branch.',
        });
        return;
      }
    }

    const existingAccessIdx = state.teamAccess.findIndex(
      (entry) => entry.email.toLowerCase() === email
    );
    if (!caller.isRootAdmin && existingAccessIdx >= 0) {
      const existingEntry = state.teamAccess[existingAccessIdx];
      const existingBranch = sanitizeBranchId(existingEntry.branchId) || DEFAULT_BACKEND_SHOP_ID;
      if (existingEntry.role === 'ADMIN' || existingBranch !== callerBranchId) {
        res.status(403).json({
          error: 'Branch Admins cannot re-invite or modify Branch Admins or staff in another branch.',
        });
        return;
      }
    }

    const branchInfo = resolveBranchInfo(
      state,
      caller.isRootAdmin
        ? requestedBranchId || state.activeShopId
        : callerBranchId
    );
    const now = Date.now();

    if (existingAccessIdx >= 0) {
      state.teamAccess[existingAccessIdx] = {
        email,
        role,
        status: 'ACTIVE',
        branchId: branchInfo.branchId,
        branchName: branchInfo.branchName,
      };
    } else {
      state.teamAccess.push({
        email,
        role,
        status: 'ACTIVE',
        branchId: branchInfo.branchId,
        branchName: branchInfo.branchName,
      });
    }

    // Revoke any earlier unconsumed pending invites for this email so only newest link works
    for (const prev of state.teamInvites) {
      if (
        prev.email.toLowerCase() === email &&
        !prev.consumedAtMs &&
        !prev.revokedAtMs
      ) {
        prev.revokedAtMs = now;
      }
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashInviteToken(rawToken);
    const origin = resolveInviteOrigin(req);
    const inviteUrl = `${origin}/?invite=${encodeURIComponent(rawToken)}`;

    const delivery = await sendTeamInviteEmail({
      toEmail: email,
      toName: name,
      role,
      branchName: branchInfo.branchName,
      inviteUrl,
      invitedByEmail: caller.email || caller.uid,
      disableEmailSend: options?.disableEmailSend,
    });

    const record: ServerTeamInviteRecord = {
      id: `inv_${now}_${crypto.randomBytes(4).toString('hex')}`,
      tokenHash,
      email,
      name,
      role,
      branchId: branchInfo.branchId,
      branchName: branchInfo.branchName,
      createdByUid: caller.uid,
      createdByEmail: caller.email || caller.uid,
      createdAtMs: now,
      expiresAtMs: now + TEAM_INVITE_TTL_MS,
      emailDeliveryStatus: delivery.sent ? 'SENT' : 'LINK_ONLY',
      emailDeliveryNote: delivery.note,
    };

    state.teamInvites.unshift(record);
    if (state.teamInvites.length > 250) {
      state.teamInvites = state.teamInvites.slice(0, 250);
    }

    appendAuditLog(state, {
      action: 'TEAM_INVITE_CREATED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: email,
      branchId: branchInfo.branchId,
      summary: `Issued ${role} invite link for ${name} (${email}) · ${branchInfo.branchName}${delivery.sent ? ' · Email dispatched' : ''}`,
    });
    saveBackendState(state);

    res.status(201).json({
      invite: toSanitizedInviteSummary(record, now),
      inviteUrl,
      expiresAtMs: record.expiresAtMs,
      emailSent: delivery.sent,
      emailStatusMessage: delivery.note,
    });
  });

  // Public invite verification endpoint (token lookup via SHA-256 hash)
  app.get('/api/team/invites/verify', (req, res) => {
    const rawToken = sanitizeShortText(req.query.token, 200);
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({
        valid: false,
        status: 'NOT_FOUND',
        error: 'Invitation link is missing or malformed.',
      });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const state = loadBackendState();
    const invite = state.teamInvites.find((item) => item.tokenHash === tokenHash);
    if (!invite) {
      res.status(404).json({
        valid: false,
        status: 'NOT_FOUND',
        error: 'This invitation link is invalid or has expired.',
      });
      return;
    }

    const inviteBranch = resolveBranchInfo(
      state,
      invite.branchId || DEFAULT_BACKEND_SHOP_ID
    );
    const inviteBranchName = invite.branchName || inviteBranch.branchName;

    const now = Date.now();
    const status = computeInviteLifecycleStatus(invite, now);
    if (status === 'REVOKED') {
      res.status(410).json({
        valid: false,
        status: 'REVOKED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'This invitation link was replaced or revoked by an Admin. Request a new link.',
      });
      return;
    }
    if (status === 'CONSUMED') {
      res.status(409).json({
        valid: false,
        status: 'CONSUMED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'This invitation link has already been used. Sign in with your email and password.',
      });
      return;
    }
    if (status === 'EXPIRED') {
      res.status(410).json({
        valid: false,
        status: 'EXPIRED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'This invitation link expired after 72 hours. Ask an Admin to send a new invite.',
      });
      return;
    }

    const rosterEntry = state.teamAccess.find(
      (entry) => entry.email.toLowerCase() === invite.email.toLowerCase()
    );
    if (rosterEntry && rosterEntry.status === 'PAUSED') {
      res.status(403).json({
        valid: false,
        status: 'REVOKED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'Access for this team account is currently paused by an Admin.',
      });
      return;
    }

    res.json({
      valid: true,
      status: 'PENDING',
      email: invite.email,
      name: invite.name,
      role: invite.role,
      branchId: inviteBranch.branchId,
      branchName: inviteBranchName,
      expiresAtMs: invite.expiresAtMs,
    });
  });

  // Consume invite once Firebase account has been created/authenticated for the matching invited email
  app.post('/api/team/invites/consume', async (req, res) => {
    const decoded = await resolveDecodedTokenFromHeader(req);
    if (!decoded) {
      res.status(401).json({ error: 'Firebase session token required to complete setup.' });
      return;
    }
    const rawToken = sanitizeShortText(req.body?.token, 200);
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'Invitation token is required.' });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const state = loadBackendState();
    const idx = state.teamInvites.findIndex((item) => item.tokenHash === tokenHash);
    if (idx < 0) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }

    const invite = state.teamInvites[idx];
    const now = Date.now();
    const status = computeInviteLifecycleStatus(invite, now);
    if (status === 'CONSUMED') {
      res.status(409).json({ error: 'This invitation link has already been used.' });
      return;
    }
    if (status === 'REVOKED') {
      res.status(410).json({ error: 'This invitation was revoked or replaced.' });
      return;
    }
    if (status === 'EXPIRED') {
      res.status(410).json({ error: 'This invitation link has expired.' });
      return;
    }

    const callerEmail =
      typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    if (!callerEmail || callerEmail !== invite.email.toLowerCase()) {
      res.status(403).json({
        error: `Signed-in account (${callerEmail || 'unknown'}) does not match invited email (${invite.email}).`,
      });
      return;
    }

    const inviteBranch = resolveBranchInfo(
      state,
      invite.branchId || DEFAULT_BACKEND_SHOP_ID
    );
    const inviteBranchName = invite.branchName || inviteBranch.branchName;

    const accessIdx = state.teamAccess.findIndex(
      (entry) => entry.email.toLowerCase() === invite.email.toLowerCase()
    );
    if (accessIdx >= 0) {
      if (state.teamAccess[accessIdx].status === 'PAUSED') {
        res.status(403).json({ error: 'Team access for this email is currently paused.' });
        return;
      }
      state.teamAccess[accessIdx].role = invite.role;
      state.teamAccess[accessIdx].branchId = inviteBranch.branchId;
      state.teamAccess[accessIdx].branchName = inviteBranchName;
    } else {
      state.teamAccess.push({
        email: invite.email.toLowerCase(),
        role: invite.role,
        status: 'ACTIVE',
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
      });
    }

    state.teamInvites[idx] = {
      ...invite,
      consumedAtMs: now,
      consumedByUid: decoded.uid,
    };

    appendAuditLog(state, {
      action: 'TEAM_INVITE_ACCEPTED',
      actorUid: decoded.uid,
      actorLabel: callerEmail,
      targetId: invite.email,
      branchId: inviteBranch.branchId,
      summary: `${invite.name} (${callerEmail}) completed ${invite.role} setup for ${inviteBranchName}`,
    });
    saveBackendState(state);

    res.json({
      ok: true,
      email: invite.email,
      name: invite.name,
      role: invite.role,
      branchId: inviteBranch.branchId,
      branchName: inviteBranchName,
      emailVerified: decoded.email_verified === true,
    });
  });

  // Revoke pending invites for an email (Root Admin: any; Branch Admin: own branch TEAM only)
  app.delete('/api/team/invites/:email', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const email = sanitizeShortText(req.params.email, 120).toLowerCase();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Invalid team email.' });
      return;
    }
    const state = loadBackendState();
    const callerBranchId = getCallerBranchId(caller);
    if (!caller.isRootAdmin) {
      const existingAccess = state.teamAccess.find(
        (entry) => entry.email.toLowerCase() === email
      );
      const hasForbiddenInvite = state.teamInvites.some(
        (inv) =>
          inv.email.toLowerCase() === email &&
          !inv.consumedAtMs &&
          !inv.revokedAtMs &&
          (inv.role === 'ADMIN' ||
            (sanitizeBranchId(inv.branchId) || DEFAULT_BACKEND_SHOP_ID) !==
              callerBranchId)
      );
      if (
        (existingAccess &&
          (existingAccess.role === 'ADMIN' ||
            (sanitizeBranchId(existingAccess.branchId) || DEFAULT_BACKEND_SHOP_ID) !==
              callerBranchId)) ||
        hasForbiddenInvite
      ) {
        res.status(403).json({
          error:
            'Branch Admins can only revoke invitations for TEAM staff within their assigned branch.',
        });
        return;
      }
    }

    const now = Date.now();
    let revokedCount = 0;
    for (const inv of state.teamInvites) {
      if (inv.email.toLowerCase() === email && !inv.consumedAtMs && !inv.revokedAtMs) {
        inv.revokedAtMs = now;
        revokedCount += 1;
      }
    }
    if (revokedCount > 0) {
      appendAuditLog(state, {
        action: 'TEAM_INVITE_REVOKED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: email,
        branchId: caller.isRootAdmin ? undefined : callerBranchId,
        summary: `Revoked ${revokedCount} pending team invite(s) for ${email}`,
      });
      saveBackendState(state);
    }
    res.json({ ok: true, revokedCount });
  });

  // Upload raster image to local backend storage (Admin-only editorial & catalog media)
  app.post('/api/uploads', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    if (!dataUrl) {
      res.status(400).json({ error: 'Image dataUrl payload is required.' });
      return;
    }
    try {
      const uploaded = saveUploadedImageFromDataUrl(dataUrl);
      const state = loadBackendState();
      appendAuditLog(state, {
        action: 'MEDIA_UPLOADED',
        actorUid: req.caller?.uid ?? 'admin',
        actorLabel: req.caller?.email || req.caller?.uid || 'admin',
        targetId: uploaded.filename,
        summary: `Uploaded ${uploaded.filename} (${Math.round(uploaded.bytes / 1024)} KB)`,
      });
      saveBackendState(state);
      res.status(201).json(uploaded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'UPLOAD_FAILED';
      res.status(400).json({
        error:
          msg === 'IMAGE_SIZE_OUT_OF_BOUNDS'
            ? 'Image must be non-empty and under 5 MB.'
            : 'Unsupported image format. Upload PNG, JPEG, WEBP, or GIF.',
      });
    }
  });

  app.get('/api/uploads/:filename', (req, res) => {
    const resolved = resolveSafeUploadPath(req.params.filename);
    if (!resolved) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // Lookbook CRUD (public read, Admin-only editorial publishing & delete)
  app.get('/api/lookbook', (_req, res) => {
    const state = loadBackendState();
    res.json({
      frames: state.lookbook,
      deletedDefaultIds: state.deletedDefaultLookbookIds,
    });
  });

  app.post('/api/lookbook', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const id =
      sanitizeShortText(req.body?.id, 80).replace(/[^a-zA-Z0-9_-]/g, '-') ||
      `look-${Date.now()}`;
    const number = sanitizeShortText(req.body?.number, 24).toUpperCase();
    const title = sanitizeShortText(req.body?.title, 80).toUpperCase();
    const location = sanitizeShortText(req.body?.location, 80).toUpperCase();
    const image = sanitizeShortText(req.body?.image, 500000);
    const alt = sanitizeShortText(req.body?.alt, 200) || `${title} studio lookbook`;
    const caption = sanitizeShortText(req.body?.caption, 320);
    const featuredProductIds = Array.isArray(req.body?.featuredProductIds)
      ? req.body.featuredProductIds
          .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 6)
      : [];

    if (!number || !title || !location || !caption || !isValidSafeUrlOrAsset(image)) {
      res.status(400).json({
        error: 'Provide look number, title, location, caption, and a valid lookbook image.',
      });
      return;
    }

    const state = loadBackendState();
    const existingIndex = state.lookbook.findIndex((item) => item.id === id);
    const now = Date.now();
    const nextFrame: ServerLookbookFrame = {
      id,
      number,
      title,
      location,
      image,
      alt,
      caption,
      featuredProductIds,
      createdBy: req.caller?.uid ?? 'team',
      createdAtMs: existingIndex >= 0 ? state.lookbook[existingIndex].createdAtMs : now,
      updatedAtMs: now,
    };

    if (existingIndex >= 0) {
      state.lookbook[existingIndex] = nextFrame;
    } else {
      state.lookbook.unshift(nextFrame);
    }
    state.deletedDefaultLookbookIds = state.deletedDefaultLookbookIds.filter(
      (deletedId) => deletedId !== id
    );

    appendAuditLog(state, {
      action: 'LOOKBOOK_SAVED',
      actorUid: req.caller?.uid ?? 'team',
      actorLabel: req.caller?.email || req.caller?.uid || 'team',
      targetId: nextFrame.id,
      summary: `${nextFrame.number} — ${nextFrame.title} saved`,
    });
    saveBackendState(state);
    res.status(existingIndex >= 0 ? 200 : 201).json({ frame: nextFrame });
  });

  app.delete('/api/lookbook/:id', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const id = sanitizeShortText(req.params.id, 80);
    if (!id) {
      res.status(400).json({ error: 'Invalid lookbook frame ID.' });
      return;
    }
    const state = loadBackendState();
    const prevLen = state.lookbook.length;
    state.lookbook = state.lookbook.filter((frame) => frame.id !== id);
    if (prevLen === state.lookbook.length && !state.deletedDefaultLookbookIds.includes(id)) {
      state.deletedDefaultLookbookIds.push(id);
    }
    appendAuditLog(state, {
      action: 'LOOKBOOK_DELETED',
      actorUid: req.caller?.uid ?? 'team',
      actorLabel: req.caller?.email || req.caller?.uid || 'team',
      targetId: id,
      summary: `Removed lookbook frame ${id}`,
    });
    saveBackendState(state);
    res.json({ ok: true });
  });

  // Orders: record order (optional Firebase auth; attaches caller identity if present)
  app.post('/api/orders', attachOptionalAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body ?? {};
    const orderNumber = sanitizeShortText(body.orderNumber, 32).toUpperCase();
    const verificationCode = sanitizeShortText(body.verificationCode, 20)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');
    const customerName = sanitizeShortText(body.customerName, 80);
    const email = sanitizeShortText(body.email, 120).toLowerCase();
    const customerPhone = sanitizeShortText(body.customerPhone, 32);
    const shippingAddress = sanitizeShortText(body.shippingAddress, 240);
    const deliveryNote = sanitizeShortText(body.deliveryNote, 240);
    const fulfillmentType =
      body.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
    if (
      fulfillmentType === 'PICKUP' &&
      body.paymentMethod !== 'PAYPAL_BRAINTREE'
    ) {
      res.status(400).json({
        error:
          'Studio pick-up orders must be paid online via PayPal / Braintree. Pay at the shop is no longer available.',
      });
      return;
    }
    const paymentMethod: ServerPaymentMethod =
      body.paymentMethod === 'PAYPAL_BRAINTREE'
        ? 'PAYPAL_BRAINTREE'
        : 'PAY_CARRIER_AT_ARRIVAL';
    const paymentStatus: ServerPaymentStatus =
      body.paymentStatus === 'PAID' && paymentMethod === 'PAYPAL_BRAINTREE'
        ? 'PAID'
        : paymentMethod === 'PAYPAL_BRAINTREE'
          ? 'PENDING_BRAINTREE'
          : 'UNPAID_ON_ARRIVAL';
    const braintreeTransactionId = sanitizeShortText(
      body.braintreeTransactionId,
      64
    );
    const braintreePaymentInstrument = sanitizeShortText(
      body.braintreePaymentInstrument,
      40
    );

    const distanceRaw = Number(body.deliveryDistanceKm ?? 0);
    const deliveryDistanceKm =
      fulfillmentType === 'PICKUP' || !Number.isFinite(distanceRaw) || distanceRaw < 0
        ? 0
        : Math.round(distanceRaw * 100) / 100;

    if (
      fulfillmentType === 'DELIVERY' &&
      deliveryDistanceKm > MAX_COURIER_DELIVERY_RADIUS_KM
    ) {
      res.status(400).json({
        error: `Delivery destination exceeds our ${MAX_COURIER_DELIVERY_RADIUS_KM} km courier delivery zone.`,
      });
      return;
    }

    const driverDeliveryFee =
      fulfillmentType === 'DELIVERY'
        ? Math.round((DELIVERY_BASE_FEE + deliveryDistanceKm * DELIVERY_PER_KM_RATE) * 100) / 100
        : 0;

    const rawItems: unknown[] = Array.isArray(body.items) ? body.items : [];
    const items: ServerOrderLineItem[] = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 30)
      .map((item: Record<string, unknown>) => ({
        productId: sanitizeShortText(item.productId, 80),
        name: sanitizeShortText(item.name, 80),
        sku: sanitizeShortText(item.sku, 20),
        size: sanitizeShortText(item.size, 12),
        quantity: Math.max(1, Math.min(100, Math.round(Number(item.quantity) || 1))),
        lineTotal: Math.max(0, Math.round(Number(item.lineTotal) || 0)),
      }))
      .filter((item: ServerOrderLineItem) => Boolean(item.productId && item.name));

    if (
      !orderNumber ||
      !verificationCode ||
      customerName.length < 2 ||
      !email.includes('@') ||
      shippingAddress.length < 5 ||
      items.length === 0
    ) {
      res.status(400).json({ error: 'Incomplete checkout payload.' });
      return;
    }

    const subtotal = Math.max(0, Math.round(Number(body.subtotal) || 0));
    const bundleDiscount = Math.max(0, Math.round(Number(body.bundleDiscount) || 0));
    const total = Math.max(0, Math.round(Number(body.total) || 0));
    const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

    const coordsRaw = body.deliveryCoordinates;
    const deliveryCoordinates =
      coordsRaw &&
      typeof coordsRaw.lng === 'number' &&
      typeof coordsRaw.lat === 'number' &&
      Number.isFinite(coordsRaw.lng) &&
      Number.isFinite(coordsRaw.lat)
        ? { lng: coordsRaw.lng, lat: coordsRaw.lat }
        : undefined;

    const now = Date.now();
    const caller = req.caller;
    const isVerifiedCaller = Boolean(caller?.isVerified);
    const id =
      sanitizeShortText(body.id, 100).replace(/[^a-zA-Z0-9_-]/g, '-') ||
      `ord_${now}_${verificationCode}`;

    const state = loadBackendState();
    const branchInfo = resolveBranchInfo(state, body.branchId, true);

    const record: ServerOrderRecord = {
      id,
      orderNumber,
      buyerUid: isVerifiedCaller && caller ? caller.uid : 'guest-web',
      buyerAuthProvider: isVerifiedCaller && caller ? caller.provider : 'guest',
      customerName,
      email,
      ...(customerPhone ? { customerPhone } : {}),
      shippingAddress,
      ...(deliveryNote ? { deliveryNote } : {}),
      fulfillmentType,
      paymentMethod,
      paymentStatus,
      ...(braintreeTransactionId ? { braintreeTransactionId } : {}),
      ...(braintreePaymentInstrument ? { braintreePaymentInstrument } : {}),
      ...(paymentStatus === 'PAID' ? { paidAtMs: now } : {}),
      branchId: branchInfo.branchId,
      branchName: branchInfo.branchName,
      verificationCode,
      itemCount,
      subtotal,
      bundleDiscount,
      shipping: 0,
      deliveryDistanceKm,
      driverDeliveryFee,
      ...(deliveryCoordinates ? { deliveryCoordinates } : {}),
      total,
      items,
      status: 'CONFIRMED',
      createdAtMs: now,
      updatedAtMs: now,
      isGuestOrder: !isVerifiedCaller,
    };

    const existingIdx = state.orders.findIndex(
      (item) => item.id === record.id || item.verificationCode === record.verificationCode
    );
    if (existingIdx >= 0) {
      state.orders[existingIdx] = record;
    } else {
      state.orders.unshift(record);
    }

    appendAuditLog(state, {
      action: 'ORDER_CREATED',
      actorUid: record.buyerUid,
      actorLabel: isVerifiedCaller ? caller?.email || caller?.phoneNumber || caller?.uid || 'member' : `Guest (${customerName})`,
      targetId: record.orderNumber,
      branchId: branchInfo.branchId,
      summary: `${record.orderNumber} (${record.verificationCode}) · [${branchInfo.branchName}] · ${record.fulfillmentType} · Goods $${record.total}${record.driverDeliveryFee > 0 ? ` + Driver $${record.driverDeliveryFee.toFixed(2)}` : ''}`,
    });
    saveBackendState(state);

    res.status(201).json({ order: record });
  });

  // Public tracker requiring BOTH Order # and Verification Code
  app.get('/api/orders/track', (req, res) => {
    const orderNumber = sanitizeShortText(req.query.orderNumber, 32).toUpperCase();
    const code = sanitizeShortText(req.query.code, 20)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');

    if (!orderNumber || !code) {
      res.status(400).json({
        error: 'Enter both your Order # (e.g. BRN-1234) and Verification Code.',
      });
      return;
    }

    const state = loadBackendState();
    const matched = state.orders.find(
      (item) =>
        item.orderNumber.toUpperCase() === orderNumber &&
        item.verificationCode.toUpperCase() === code
    );
    if (!matched) {
      res.status(404).json({
        error: 'No order matched that Order # and Verification Code combination.',
      });
      return;
    }

    res.json({ order: buildPublicOrderView(matched) });
  });

  // Signed-in user can fetch their own synced custom-backend orders
  app.get('/api/orders/mine', requireVerifiedAuth, (req: AuthenticatedRequest, res) => {
    const state = loadBackendState();
    const uid = req.caller?.uid;
    const owned = state.orders.filter((item) => item.buyerUid === uid);
    res.json({ orders: owned });
  });

  // Cancel & Restock order (order owner, Root Admin, or matching Branch Admin)
  app.post('/api/orders/:id/cancel', requireVerifiedAuth, (req: AuthenticatedRequest, res) => {
    const orderId = sanitizeShortText(req.params.id, 100);
    const reason = sanitizeShortText(req.body?.reason, 200) || 'Cancelled by request';
    const caller = req.caller!;
    const state = loadBackendState();
    const idx = state.orders.findIndex(
      (item) => item.id === orderId || item.orderNumber === orderId
    );
    if (idx < 0) {
      res.status(404).json({ error: 'Order record not found on server.' });
      return;
    }

    const target = state.orders[idx];
    const isOwner = target.buyerUid === caller.uid;
    if (!caller.isAdminManager && !isOwner) {
      res.status(403).json({
        error: 'Only the order owner or an Admin can cancel & restock this order.',
      });
      return;
    }
    if (
      !isOwner &&
      !caller.isRootAdmin &&
      !orderBelongsToBranch(target, getCallerBranchId(caller))
    ) {
      res.status(403).json({
        error: 'Branch Admins can only cancel orders belonging to their assigned branch.',
      });
      return;
    }
    if (target.status === 'COMPLETED' && !caller.isAdminManager) {
      res.status(400).json({ error: 'Completed orders can only be cancelled by an admin.' });
      return;
    }
    if (target.status === 'CANCELLED') {
      res.json({ order: target, alreadyCancelled: true });
      return;
    }

    const now = Date.now();
    const updated: ServerOrderRecord = {
      ...target,
      status: 'CANCELLED',
      updatedAtMs: now,
      cancelledAtMs: now,
      cancelledBy: caller.email || caller.phoneNumber || caller.uid,
      cancelReason: reason,
    };
    state.orders[idx] = updated;
    appendAuditLog(state, {
      action: 'ORDER_CANCELLED_RESTOCKED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.phoneNumber || caller.uid,
      targetId: updated.orderNumber,
      branchId: updated.branchId || DEFAULT_BACKEND_SHOP_ID,
      summary: `${updated.orderNumber} cancelled (${reason}); ${updated.itemCount} unit(s) marked for restock`,
    });
    saveBackendState(state);
    res.json({ order: updated });
  });

  // Scoped single-order lookup for TEAM & ADMIN QR/code verification (branch-isolated unless Root Admin)
  app.get('/api/team/orders/lookup', requireTeamAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const rawCode = sanitizeShortText(req.query.code, 32)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');

    if (!rawCode || rawCode.length < 4) {
      res.status(400).json({ error: 'Enter a valid order verification code or order number.' });
      return;
    }

    const bare = rawCode.replace(/^BRN-/, '');
    const prefixed = rawCode.startsWith('BRN-') ? rawCode : `BRN-${bare}`;

    const state = loadBackendState();
    const matched = state.orders.find((item) => {
      const itemCode = item.verificationCode.toUpperCase();
      const itemOrderNo = item.orderNumber.toUpperCase();
      return (
        itemCode === rawCode ||
        itemCode === prefixed ||
        itemOrderNo === rawCode ||
        itemOrderNo === prefixed
      );
    });

    if (!matched) {
      res.status(404).json({ error: 'No order matched that verification code.' });
      return;
    }

    if (!caller.isRootAdmin && !orderBelongsToBranch(matched, getCallerBranchId(caller))) {
      res.status(403).json({
        error: `Order #${matched.orderNumber} belongs to ${matched.branchName || matched.branchId || 'another branch'}. Cross-branch verification requires Root Admin.`,
      });
      return;
    }

    res.json({ order: matched });
  });

  // Admin customer order directory (Root Admin: all branches + ?branchId filter; Branch Admin: own branch only)
  app.get('/api/admin/orders', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const orders = targetBranch
      ? state.orders.filter((order) => orderBelongsToBranch(order, targetBranch))
      : state.orders;
    res.json({ orders });
  });

  app.patch('/api/admin/orders/:id/status', requireTeamAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const id = sanitizeShortText(req.params.id, 100);
    const nextStatus = req.body?.status;
    if (!isValidOrderStatusValue(nextStatus)) {
      res.status(400).json({ error: 'Invalid order status value.' });
      return;
    }
    if (nextStatus === 'CANCELLED' && !caller.isAdminManager) {
      res.status(403).json({
        error: 'Only Admins can mark an order cancelled.',
      });
      return;
    }
    const state = loadBackendState();
    const idx = state.orders.findIndex((item) => item.id === id || item.orderNumber === id);
    if (idx < 0) {
      res.status(404).json({ error: 'Order not found on custom backend.' });
      return;
    }
    const prev = state.orders[idx];
    if (!caller.isRootAdmin && !orderBelongsToBranch(prev, getCallerBranchId(caller))) {
      res.status(403).json({
        error: 'Cannot update orders belonging to another branch studio.',
      });
      return;
    }
    if ((prev.status === 'COMPLETED' || prev.status === 'CANCELLED') && !caller.isAdminManager) {
      res.status(403).json({ error: 'Only admins can modify finalized orders.' });
      return;
    }
    const updated: ServerOrderRecord = {
      ...prev,
      status: nextStatus as ServerOrderStatus,
      updatedAtMs: Date.now(),
    };
    state.orders[idx] = updated;
    appendAuditLog(state, {
      action: 'ORDER_STATUS_UPDATED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: updated.orderNumber,
      branchId: updated.branchId || DEFAULT_BACKEND_SHOP_ID,
      summary: `${updated.orderNumber} moved ${prev.status} -> ${nextStatus}`,
    });
    saveBackendState(state);
    res.json({ order: updated });
  });

  app.get('/api/admin/driver-dispatch', requireTeamAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const deliveries = state.orders.filter(
      (order) =>
        order.fulfillmentType === 'DELIVERY' &&
        order.status !== 'CANCELLED' &&
        (!targetBranch || orderBelongsToBranch(order, targetBranch))
    );
    const activeQueue = deliveries.filter((order) => order.status !== 'COMPLETED');
    const completedDeliveries = deliveries.filter((order) => order.status === 'COMPLETED');
    const totalDriverFeesActive = activeQueue.reduce(
      (sum, item) => sum + (item.driverDeliveryFee || 0),
      0
    );
    const totalGoodsDueActive = activeQueue.reduce(
      (sum, item) => (item.paymentStatus === 'PAID' ? sum : sum + item.total),
      0
    );

    res.json({
      activeQueue,
      completedCount: completedDeliveries.length,
      totalDriverFeesActive: Math.round(totalDriverFeesActive * 100) / 100,
      totalGoodsDueActive,
    });
  });

  app.post(
    '/api/admin/driver-dispatch/:orderId/handoff',
    requireTeamAuth,
    (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const orderId = sanitizeShortText(req.params.orderId, 100);
      const verificationCode = sanitizeShortText(req.body?.verificationCode, 20)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '');

      const state = loadBackendState();
      const idx = state.orders.findIndex(
        (item) => item.id === orderId || item.orderNumber === orderId
      );
      if (idx < 0) {
        res.status(404).json({ error: 'Delivery order not found.' });
        return;
      }
      const order = state.orders[idx];
      if (!caller.isRootAdmin && !orderBelongsToBranch(order, getCallerBranchId(caller))) {
        res.status(403).json({
          error: 'Cannot settle dispatch handoffs belonging to another branch studio.',
        });
        return;
      }
      if (
        verificationCode &&
        order.verificationCode.toUpperCase() !== verificationCode
      ) {
        res.status(400).json({
          error: `Verification code mismatch for ${order.orderNumber}.`,
        });
        return;
      }

      const now = Date.now();
      const settled: ServerOrderRecord = {
        ...order,
        paymentStatus: 'PAID',
        paidAtMs: order.paidAtMs ?? now,
        status: 'COMPLETED',
        updatedAtMs: now,
        handoffSettledAtMs: now,
        handoffSettledBy: caller.email || caller.uid || 'team',
      };
      state.orders[idx] = settled;
      appendAuditLog(state, {
        action: 'DRIVER_HANDOFF_SETTLED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: settled.orderNumber,
        branchId: settled.branchId || DEFAULT_BACKEND_SHOP_ID,
        summary: `Courier handoff settled ${settled.orderNumber} (${settled.paymentMethod === 'PAYPAL_BRAINTREE' ? 'Goods pre-paid (Braintree)' : `Goods $${settled.total}`} + Driver $${settled.driverDeliveryFee.toFixed(2)})`,
      });
      saveBackendState(state);
      res.json({ order: settled });
    }
  );

  app.get('/api/admin/audit-logs', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const logs = targetBranch
      ? state.auditLogs.filter(
          (entry) =>
            (sanitizeBranchId(entry.branchId) || DEFAULT_BACKEND_SHOP_ID) === targetBranch
        )
      : state.auditLogs;
    res.json({ logs: logs.slice(0, 100) });
  });

  app.get('/api/admin/export/orders.csv', requireAdminAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const orders = targetBranch
      ? state.orders.filter((order) => orderBelongsToBranch(order, targetBranch))
      : state.orders;
    const csv = formatOrdersToCsv(orders);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="bernos-orders-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

async function startServer(): Promise<void> {
  const app = createBernosBackendApp();
  const port = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === 'production';

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Bernos custom backend + storefront listening on http://0.0.0.0:${port}`);
  });
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(process.cwd(), 'server.ts');

if (isDirectExecution) {
  void startServer();
}
