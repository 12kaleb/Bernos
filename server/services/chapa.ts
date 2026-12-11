import crypto from 'crypto';
import { getServerEnv } from '../config/env.ts';

export interface ChapaInitRequest {
  amountEtb: number;
  currency?: 'ETB' | 'USD';
  email: string;
  firstName: string;
  lastName: string;
  phoneNumber?: string;
  txRef: string;
  callbackUrl: string;
  returnUrl: string;
  title: string;
  description: string;
}

export interface ChapaInitResult {
  ok: boolean;
  checkoutUrl?: string;
  txRef: string;
  error?: string;
}

export function isChapaConfigured(): boolean {
  const env = getServerEnv();
  return Boolean(env.CHAPA_SECRET_KEY && env.CHAPA_SECRET_KEY.trim().length >= 8);
}

export function verifyChapaWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean {
  const env = getServerEnv();
  const secret = env.CHAPA_WEBHOOK_SECRET;
  if (!secret || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'utf8'),
      Buffer.from(signatureHeader.trim(), 'utf8')
    );
  } catch {
    return false;
  }
}

export async function initializeChapaTransaction(
  payload: ChapaInitRequest
): Promise<ChapaInitResult> {
  const env = getServerEnv();
  if (!env.CHAPA_SECRET_KEY) {
    return {
      ok: false,
      txRef: payload.txRef,
      error:
        'Chapa online payment is ready on the server. Add CHAPA_SECRET_KEY in AI Studio Secrets to activate Telebirr & ETB card checkout, or select Pay on Arrival.',
    };
  }

  try {
    const resp = await fetch('https://api.chapa.co/v1/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.CHAPA_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: String(payload.amountEtb),
        currency: payload.currency ?? 'ETB',
        email: payload.email,
        first_name: payload.firstName,
        last_name: payload.lastName,
        ...(payload.phoneNumber ? { phone_number: payload.phoneNumber } : {}),
        tx_ref: payload.txRef,
        callback_url: payload.callbackUrl,
        return_url: payload.returnUrl,
        customization: {
          title: payload.title.slice(0, 16),
          description: payload.description.slice(0, 50),
        },
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: { checkout_url?: string };
    };
    if (!resp.ok || json.status !== 'success' || !json.data?.checkout_url) {
      return {
        ok: false,
        txRef: payload.txRef,
        error: json.message || 'Chapa could not initialize payment.',
      };
    }
    return {
      ok: true,
      checkoutUrl: json.data.checkout_url,
      txRef: payload.txRef,
    };
  } catch {
    return {
      ok: false,
      txRef: payload.txRef,
      error: 'Could not connect to Chapa payment gateway.',
    };
  }
}

export async function verifyChapaTransaction(txRef: string): Promise<{
  verified: boolean;
  status: string;
  amount?: number;
  currency?: string;
  reference?: string;
  error?: string;
}> {
  const env = getServerEnv();
  if (!env.CHAPA_SECRET_KEY) {
    return { verified: false, status: 'unconfigured', error: 'CHAPA_SECRET_KEY is not configured.' };
  }

  try {
    const resp = await fetch(
      `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(txRef)}`,
      {
        headers: {
          Authorization: `Bearer ${env.CHAPA_SECRET_KEY}`,
        },
      }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: {
        status?: string;
        amount?: number;
        currency?: string;
        reference?: string;
      };
    };
    if (!resp.ok || json.status !== 'success' || !json.data) {
      return {
        verified: false,
        status: 'failed',
        error: json.message || 'Chapa transaction verification failed.',
      };
    }
    const txStatus = String(json.data.status || '').toLowerCase();
    return {
      verified: txStatus === 'success',
      status: txStatus,
      amount: typeof json.data.amount === 'number' ? json.data.amount : undefined,
      currency: typeof json.data.currency === 'string' ? json.data.currency : undefined,
      reference: typeof json.data.reference === 'string' ? json.data.reference : undefined,
    };
  } catch {
    return {
      verified: false,
      status: 'error',
      error: 'Could not reach Chapa verification API.',
    };
  }
}
