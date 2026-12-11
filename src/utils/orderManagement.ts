import {
  formatOrderStatusLabel,
  normalizeVerificationCode,
  orderMatchesBranch,
  type OrderRecordSummary,
  type OrderStatus,
} from './adminOperations';
import type { FulfillmentType } from './catalog';

export type AdminOrderStatusFilter = 'ALL' | 'ACTIVE' | OrderStatus;
export type AdminOrderFulfillmentFilter = 'ALL' | FulfillmentType;

export interface AdminOrderFilterCriteria {
  statusFilter: AdminOrderStatusFilter;
  fulfillmentFilter: AdminOrderFulfillmentFilter;
  searchQuery: string;
  branchFilter?: string;
}

export interface OrderNextStageAction {
  nextStatus: OrderStatus;
  buttonLabel: string;
}

export interface OrderWorkflowStepInfo {
  status: OrderStatus;
  label: string;
}

export interface OrderPipelineSummaryCounts {
  ALL: number;
  ACTIVE: number;
  AWAITING_STAFF_CONFIRMATION: number;
  CONFIRMED: number;
  PROCESSING: number;
  READY_FOR_PICKUP: number;
  OUT_FOR_DELIVERY: number;
  SHIPPED: number;
  COMPLETED: number;
  CANCELLED: number;
  PICKUP: number;
  DELIVERY: number;
}

export function isActiveOrderStatus(status: OrderStatus): boolean {
  return status !== 'COMPLETED' && status !== 'CANCELLED';
}

export function getOrderWorkflowSteps(
  fulfillmentType: FulfillmentType
): OrderWorkflowStepInfo[] {
  if (fulfillmentType === 'PICKUP') {
    return [
      { status: 'CONFIRMED', label: 'CONFIRMED' },
      { status: 'PROCESSING', label: 'PREPARING' },
      { status: 'READY_FOR_PICKUP', label: 'READY PICK UP' },
      { status: 'COMPLETED', label: 'HANDED OFF' },
    ];
  }
  return [
    { status: 'CONFIRMED', label: 'CONFIRMED' },
    { status: 'PROCESSING', label: 'PREPARING' },
    { status: 'OUT_FOR_DELIVERY', label: 'COURIER OUT' },
    { status: 'COMPLETED', label: 'HANDED OFF' },
  ];
}

export function getOrderWorkflowStepIndex(
  status: OrderStatus,
  fulfillmentType: FulfillmentType
): number {
  if (status === 'CANCELLED') return -1;
  if (status === 'AWAITING_STAFF_CONFIRMATION') return 0;
  if (status === 'SHIPPED') return 2;
  const steps = getOrderWorkflowSteps(fulfillmentType);
  const idx = steps.findIndex((s) => s.status === status);
  if (idx !== -1) return idx;
  if (status === 'READY_FOR_PICKUP' || status === 'OUT_FOR_DELIVERY') return 2;
  return 0;
}

export function getNextOrderStatusAction(
  status: OrderStatus,
  fulfillmentType: FulfillmentType
): OrderNextStageAction | null {
  switch (status) {
    case 'AWAITING_STAFF_CONFIRMATION':
      return {
        nextStatus: 'CONFIRMED',
        buttonLabel: 'CONFIRM COD ORDER',
      };
    case 'CONFIRMED':
      return {
        nextStatus: 'PROCESSING',
        buttonLabel: 'START PREPARING',
      };
    case 'PROCESSING':
      return fulfillmentType === 'PICKUP'
        ? {
            nextStatus: 'READY_FOR_PICKUP',
            buttonLabel: 'READY FOR PICK UP',
          }
        : {
            nextStatus: 'OUT_FOR_DELIVERY',
            buttonLabel: 'OUT FOR DELIVERY',
          };
    case 'READY_FOR_PICKUP':
      return {
        nextStatus: 'COMPLETED',
        buttonLabel: 'MARK PICKED UP',
      };
    case 'OUT_FOR_DELIVERY':
    case 'SHIPPED':
      return {
        nextStatus: 'COMPLETED',
        buttonLabel: 'MARK DELIVERED',
      };
    case 'COMPLETED':
    case 'CANCELLED':
      return null;
  }
}

export function summarizeOrderPipelineCounts(
  orders: OrderRecordSummary[]
): OrderPipelineSummaryCounts {
  const counts: OrderPipelineSummaryCounts = {
    ALL: orders.length,
    ACTIVE: 0,
    AWAITING_STAFF_CONFIRMATION: 0,
    CONFIRMED: 0,
    PROCESSING: 0,
    READY_FOR_PICKUP: 0,
    OUT_FOR_DELIVERY: 0,
    SHIPPED: 0,
    COMPLETED: 0,
    CANCELLED: 0,
    PICKUP: 0,
    DELIVERY: 0,
  };

  for (const order of orders) {
    if (isActiveOrderStatus(order.status)) {
      counts.ACTIVE += 1;
    }
    counts[order.status] = (counts[order.status] ?? 0) + 1;
    if (order.fulfillmentType === 'PICKUP') {
      counts.PICKUP += 1;
    } else {
      counts.DELIVERY += 1;
    }
  }

  return counts;
}

export function filterAdminOrders(
  orders: OrderRecordSummary[],
  criteria: AdminOrderFilterCriteria
): OrderRecordSummary[] {
  const query = criteria.searchQuery.trim().toLowerCase();
  const compactQuery = query.replace(/[^a-z0-9]/g, '');

  return orders.filter((order) => {
    if (criteria.statusFilter === 'ACTIVE') {
      if (!isActiveOrderStatus(order.status)) return false;
    } else if (criteria.statusFilter !== 'ALL') {
      if (order.status !== criteria.statusFilter) return false;
    }

    if (
      criteria.fulfillmentFilter !== 'ALL' &&
      order.fulfillmentType !== criteria.fulfillmentFilter
    ) {
      return false;
    }

    if (
      criteria.branchFilter &&
      criteria.branchFilter !== 'ALL' &&
      !orderMatchesBranch(order.branchId, criteria.branchFilter)
    ) {
      return false;
    }

    if (!query) return true;

    const haystacks = [
      order.orderNumber,
      order.verificationCode,
      order.customerName,
      order.email,
      order.customerPhone ?? '',
      order.shippingAddress,
      order.branchName ?? '',
      order.branchId ?? '',
      formatOrderStatusLabel(order.status),
      ...order.items.flatMap((item) => [item.name, item.sku, item.size]),
    ];

    for (const rawField of haystacks) {
      const lower = rawField.toLowerCase();
      if (lower.includes(query)) return true;
      if (compactQuery) {
        const compactField = lower.replace(/[^a-z0-9]/g, '');
        if (compactField.includes(compactQuery)) return true;
      }
    }

    return false;
  });
}

export function normalizeOrderNumber(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/^#/, '');
  if (!cleaned) return '';
  const compact = cleaned.replace(/[^A-Z0-9]/g, '');
  if (compact.startsWith('BRN') && compact.length >= 6) {
    return `BRN-${compact.slice(3, 11)}`;
  }
  if (/^\d{4}$/.test(compact)) {
    return `BRN-${compact}`;
  }
  return cleaned.replace(/[^A-Z0-9-]+/g, '-').slice(0, 16);
}

export function encodeOrderQrPayload(
  orderNumber: string,
  verificationCode: string
): string {
  const normOrder = normalizeOrderNumber(orderNumber);
  const normCode = normalizeVerificationCode(verificationCode);
  if (!normOrder && !normCode) return '';
  return `BERNOS-ORDER|${normOrder}|${normCode}`;
}

export interface ParsedOrderQrPayload {
  raw: string;
  orderNumber?: string;
  verificationCode?: string;
  format: 'BERNOS_QR' | 'JSON' | 'TEXT' | 'CODE_ONLY' | 'INVALID';
}

export function parseOrderQrPayload(rawInput: string): ParsedOrderQrPayload {
  const raw = rawInput.trim();
  if (!raw) {
    return { raw: '', format: 'INVALID' };
  }

  // 1. Canonical pipe-delimited format: BERNOS-ORDER|BRN-4455|BRN-T62050
  if (raw.toUpperCase().startsWith('BERNOS-ORDER|')) {
    const parts = raw.split('|').map((p) => p.trim());
    const orderNumber = parts[1] ? normalizeOrderNumber(parts[1]) : undefined;
    const verificationCode = parts[2]
      ? normalizeVerificationCode(parts[2])
      : undefined;
    if (orderNumber || verificationCode) {
      return {
        raw,
        orderNumber: orderNumber || undefined,
        verificationCode: verificationCode || undefined,
        format: 'BERNOS_QR',
      };
    }
  }

  // 2. JSON QR payload format
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const rawOrder =
        typeof parsed.orderNumber === 'string'
          ? parsed.orderNumber
          : typeof parsed.orderNo === 'string'
            ? parsed.orderNo
            : '';
      const rawCode =
        typeof parsed.verificationCode === 'string'
          ? parsed.verificationCode
          : typeof parsed.code === 'string'
            ? parsed.code
            : '';
      const orderNumber = rawOrder ? normalizeOrderNumber(rawOrder) : undefined;
      const verificationCode = rawCode
        ? normalizeVerificationCode(rawCode)
        : undefined;
      if (orderNumber || verificationCode) {
        return {
          raw,
          orderNumber,
          verificationCode,
          format: 'JSON',
        };
      }
    } catch {
      // Fall through to text / single-code parser
    }
  }

  // 3. Multi-field copied credentials string: "Order #: BRN-4455 | Verification Code: BRN-T62050"
  const orderMatch = raw.match(/BRN-(\d{4})\b/i);
  const codeMatch = raw.match(/BRN-([A-Z0-9]{5,8})\b/i);
  if (orderMatch || codeMatch) {
    const orderGroup = orderMatch?.[1];
    const codeGroup = codeMatch?.[1];
    const orderNumber = orderGroup ? `BRN-${orderGroup.toUpperCase()}` : undefined;
    let verificationCode: string | undefined;
    if (codeGroup && codeGroup.length >= 5) {
      verificationCode = `BRN-${codeGroup.toUpperCase()}`;
    } else {
      // Check for bare 6-char code after Verification Code label
      const labelCodeMatch = raw.match(
        /VERIFICATION\s*CODE\s*[:#-]?\s*(?:BRN-)?([A-Z0-9]{6})\b/i
      );
      const labelCodeGroup = labelCodeMatch?.[1];
      if (labelCodeGroup) {
        verificationCode = `BRN-${labelCodeGroup.toUpperCase()}`;
      }
    }
    if (orderNumber || verificationCode) {
      return {
        raw,
        orderNumber,
        verificationCode,
        format: raw.includes('|') || raw.includes(':') ? 'TEXT' : 'CODE_ONLY',
      };
    }
  }

  // 4. Bare code without BRN prefix (e.g. T62050 -> BRN-T62050, or 4455 -> BRN-4455)
  const stripped = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d{4}$/.test(stripped)) {
    return {
      raw,
      orderNumber: `BRN-${stripped}`,
      format: 'CODE_ONLY',
    };
  }
  if (/^[A-Z0-9]{5,8}$/.test(stripped)) {
    return {
      raw,
      verificationCode: normalizeVerificationCode(stripped),
      format: 'CODE_ONLY',
    };
  }

  return { raw, format: 'INVALID' };
}

export type QrMatchReason =
  | 'EXACT_MATCH'
  | 'CODE_MATCH'
  | 'MISMATCH'
  | 'NOT_FOUND'
  | 'VERIFICATION_CODE_REQUIRED'
  | 'INVALID_QR';

export interface QrOrderMatchResult {
  matched: boolean;
  reason: QrMatchReason;
  parsed: ParsedOrderQrPayload;
  order?: OrderRecordSummary;
  message: string;
}

function compactUpper(value?: string): string {
  return (value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function sameVerificationCode(a?: string, b?: string): boolean {
  const ca = compactUpper(a ? normalizeVerificationCode(a) : '');
  const cb = compactUpper(b ? normalizeVerificationCode(b) : '');
  return Boolean(ca && cb && ca === cb);
}

function sameOrderNumber(a?: string, b?: string): boolean {
  const oa = compactUpper(a ? normalizeOrderNumber(a) : '');
  const ob = compactUpper(b ? normalizeOrderNumber(b) : '');
  return Boolean(oa && ob && oa === ob);
}

export function matchScannedOrderQr(
  orders: OrderRecordSummary[],
  rawQrText: string,
  expectedOrderId?: string
): QrOrderMatchResult {
  const parsed = parseOrderQrPayload(rawQrText);
  if (parsed.format === 'INVALID' || (!parsed.verificationCode && !parsed.orderNumber)) {
    return {
      matched: false,
      reason: 'INVALID_QR',
      parsed,
      message:
        'Unrecognized QR payload. Scan a Bernos Account / Receipt QR pass or enter the BRN-XXXXXX code.',
    };
  }

  if (expectedOrderId) {
    const targetOrder = orders.find((o) => o.id === expectedOrderId);
    if (!targetOrder) {
      return {
        matched: false,
        reason: 'NOT_FOUND',
        parsed,
        message: 'Target order is no longer in the active records list.',
      };
    }

    if (!parsed.verificationCode) {
      return {
        matched: false,
        reason: 'VERIFICATION_CODE_REQUIRED',
        parsed,
        message: `Order #${targetOrder.orderNumber} requires the customer Verification Code or full Account QR pass.`,
      };
    }

    const codeMatches = sameVerificationCode(
      parsed.verificationCode,
      targetOrder.verificationCode
    );
    const orderMatches = parsed.orderNumber
      ? sameOrderNumber(parsed.orderNumber, targetOrder.orderNumber)
      : true;

    if (codeMatches && orderMatches) {
      return {
        matched: true,
        reason: parsed.orderNumber ? 'EXACT_MATCH' : 'CODE_MATCH',
        parsed,
        order: targetOrder,
        message: `MATCH CONFIRMED · Order #${targetOrder.orderNumber} (${targetOrder.customerName}) verified for ${
          targetOrder.fulfillmentType === 'PICKUP'
            ? 'Studio Pick Up'
            : 'Courier Delivery Pick Up'
        }.`,
      };
    }

    const scannedLabel = [parsed.orderNumber, parsed.verificationCode]
      .filter(Boolean)
      .join(' / ');
    return {
      matched: false,
      reason: 'MISMATCH',
      parsed,
      message: `QR MISMATCH · Scanned pass (${scannedLabel}) does NOT match Order #${targetOrder.orderNumber} (${targetOrder.verificationCode}).`,
    };
  }

  if (!parsed.verificationCode) {
    return {
      matched: false,
      reason: 'VERIFICATION_CODE_REQUIRED',
      parsed,
      message: `Order #${parsed.orderNumber} alone cannot confirm handoff. Scan the customer Account QR pass or provide the Verification Code.`,
    };
  }

  // Global search across all orders
  if (parsed.orderNumber) {
    const exactMatch = orders.find(
      (o) =>
        sameOrderNumber(parsed.orderNumber, o.orderNumber) &&
        sameVerificationCode(parsed.verificationCode, o.verificationCode)
    );
    if (exactMatch) {
      return {
        matched: true,
        reason: 'EXACT_MATCH',
        parsed,
        order: exactMatch,
        message: `MATCH CONFIRMED · Order #${exactMatch.orderNumber} (${exactMatch.customerName}) verified.`,
      };
    }

    const conflictingOrder = orders.find(
      (o) =>
        sameOrderNumber(parsed.orderNumber, o.orderNumber) ||
        sameVerificationCode(parsed.verificationCode, o.verificationCode)
    );
    if (conflictingOrder) {
      return {
        matched: false,
        reason: 'MISMATCH',
        parsed,
        message: `QR MISMATCH · Scanned Order # (${parsed.orderNumber}) and Verification Code (${parsed.verificationCode}) do not belong to the same order.`,
      };
    }
  } else {
    const codeMatch = orders.find((o) =>
      sameVerificationCode(parsed.verificationCode, o.verificationCode)
    );
    if (codeMatch) {
      return {
        matched: true,
        reason: 'CODE_MATCH',
        parsed,
        order: codeMatch,
        message: `MATCH CONFIRMED · Order #${codeMatch.orderNumber} (${codeMatch.customerName}) verified by code ${codeMatch.verificationCode}.`,
      };
    }
  }

  return {
    matched: false,
    reason: 'NOT_FOUND',
    parsed,
    message: `No recorded order matches ${[parsed.orderNumber, parsed.verificationCode]
      .filter(Boolean)
      .join(' / ')}.`,
  };
}
