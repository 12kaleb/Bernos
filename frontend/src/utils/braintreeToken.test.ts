import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectBraintreeClientToken } from './braintreeToken.ts';

function encodePayload(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

test('inspectBraintreeClientToken detects ready PayPal configuration', () => {
  const token = encodePayload({
    paypalEnabled: true,
    paypal: {
      environment: 'sandbox',
      environmentNoNetwork: false,
      clientId: 'AV1234567890_sandbox_client_id',
    },
  });
  assert.deepEqual(inspectBraintreeClientToken(token), {
    paypalCheckoutReady: true,
    paypalStatus: 'ready',
  });
});

test('inspectBraintreeClientToken detects unlinked PayPal sandbox offline state', () => {
  const token = encodePayload({
    paypalEnabled: true,
    paypal: {
      environment: 'offline',
      environmentNoNetwork: true,
      clientId: null,
    },
  });
  assert.deepEqual(inspectBraintreeClientToken(token), {
    paypalCheckoutReady: false,
    paypalStatus: 'sandbox_not_linked',
  });
});

test('inspectBraintreeClientToken detects disabled PayPal merchant config', () => {
  const token = encodePayload({
    paypalEnabled: false,
    paypal: null,
  });
  assert.deepEqual(inspectBraintreeClientToken(token), {
    paypalCheckoutReady: false,
    paypalStatus: 'disabled',
  });
});

test('inspectBraintreeClientToken handles empty and invalid tokens safely', () => {
  assert.deepEqual(inspectBraintreeClientToken(null), {
    paypalCheckoutReady: false,
    paypalStatus: 'unknown',
  });
  assert.deepEqual(inspectBraintreeClientToken('not-valid-base64-json!!!'), {
    paypalCheckoutReady: false,
    paypalStatus: 'unknown',
  });
});
