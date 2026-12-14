export type BraintreePayPalStatus =
  | 'ready'
  | 'sandbox_not_linked'
  | 'disabled'
  | 'unknown';

export interface BraintreeClientTokenInspection {
  paypalCheckoutReady: boolean;
  paypalStatus: BraintreePayPalStatus;
}

interface RawBraintreeClientTokenPayload {
  paypalEnabled?: boolean;
  paypal?: {
    environment?: string;
    environmentNoNetwork?: boolean;
    clientId?: string | null;
  } | null;
}

function decodeBase64Utf8(raw: string): string {
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLength);

  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  return Buffer.from(padded, 'base64').toString('utf8');
}

export function inspectBraintreeClientToken(
  clientToken: string | null | undefined
): BraintreeClientTokenInspection {
  if (!clientToken || typeof clientToken !== 'string') {
    return { paypalCheckoutReady: false, paypalStatus: 'unknown' };
  }

  try {
    const decoded = decodeBase64Utf8(clientToken.trim());
    const parsed = JSON.parse(decoded) as RawBraintreeClientTokenPayload;
    if (!parsed || typeof parsed !== 'object') {
      return { paypalCheckoutReady: false, paypalStatus: 'unknown' };
    }

    if (parsed.paypalEnabled !== true) {
      return { paypalCheckoutReady: false, paypalStatus: 'disabled' };
    }

    const paypalCfg = parsed.paypal;
    const isOfflineSandbox =
      !paypalCfg ||
      paypalCfg.environmentNoNetwork === true ||
      paypalCfg.environment === 'offline' ||
      (!paypalCfg.clientId && paypalCfg.environment !== 'live');

    if (isOfflineSandbox) {
      return { paypalCheckoutReady: false, paypalStatus: 'sandbox_not_linked' };
    }

    return { paypalCheckoutReady: true, paypalStatus: 'ready' };
  } catch {
    return { paypalCheckoutReady: false, paypalStatus: 'unknown' };
  }
}
