import assert from 'node:assert/strict';
import test from 'node:test';
import { resetServerEnvCacheForTests } from './config/env.ts';
import {
  extractSentryConnectOrigin,
  isValidSentryDsn,
  redactSensitiveSentryRecord,
  sanitizeBackendSentryEvent,
} from './services/sentry.ts';

test('isValidSentryDsn validates well-formed Sentry DSNs and rejects invalid values', () => {
  assert.equal(
    isValidSentryDsn('https://abc123@o12345.ingest.us.sentry.io/4567890'),
    true
  );
  assert.equal(isValidSentryDsn('https://example.com'), false);
  assert.equal(isValidSentryDsn('not-a-url'), false);
  assert.equal(isValidSentryDsn(''), false);
  assert.equal(isValidSentryDsn(undefined), false);
});

test('extractSentryConnectOrigin returns CSP-safe origin for valid Sentry DSNs', () => {
  assert.equal(
    extractSentryConnectOrigin('https://abc123@o12345.ingest.de.sentry.io/4567890'),
    'https://o12345.ingest.de.sentry.io'
  );
  assert.equal(extractSentryConnectOrigin('invalid-dsn'), null);
});

test('sanitizeBackendSentryEvent and redactSensitiveSentryRecord scrub secrets and PII headers', () => {
  const scrubbedRecord = redactSensitiveSentryRecord({
    authorization: 'Bearer secret-jwt',
    verificationCode: '123456',
    nested: {
      paymentMethodNonce: 'fake-nonce',
      orderNumber: 'BRN-1001',
    },
    branchId: 'addis-ababa',
  });

  assert.deepEqual(scrubbedRecord, {
    authorization: '[Filtered]',
    verificationCode: '[Filtered]',
    nested: {
      paymentMethodNonce: '[Filtered]',
      orderNumber: 'BRN-1001',
    },
    branchId: 'addis-ababa',
  });

  const event = sanitizeBackendSentryEvent({
    request: {
      headers: {
        authorization: 'Bearer secret',
        'idempotency-key': 'idem-123',
        'user-agent': 'bernos-client',
      },
      cookies: { session: 'abc' },
      data: {
        password: 'hunter2',
        email: 'customer@example.com',
      },
    },
  });

  assert.equal(event.request?.headers?.authorization, '[Filtered]');
  assert.equal(event.request?.headers?.['idempotency-key'], '[Filtered]');
  assert.equal(event.request?.headers?.['user-agent'], 'bernos-client');
  assert.deepEqual(event.request?.cookies, { redacted: '[Filtered]' });
  assert.deepEqual(event.request?.data, {
    password: '[Filtered]',
    email: 'customer@example.com',
  });
});

test('env validation keeps optional VITE_SENTRY_DSN normalized and ignores placeholders', async () => {
  const prev = process.env.VITE_SENTRY_DSN;
  try {
    process.env.VITE_SENTRY_DSN = 'https://publickey@o99.ingest.sentry.io/123';
    resetServerEnvCacheForTests();
    const { getServerEnv } = await import('./config/env.ts');
    assert.equal(
      getServerEnv(true).VITE_SENTRY_DSN,
      'https://publickey@o99.ingest.sentry.io/123'
    );

    process.env.VITE_SENTRY_DSN = 'YOUR_SENTRY_DSN';
    assert.equal(getServerEnv(true).VITE_SENTRY_DSN, undefined);
  } finally {
    if (prev === undefined) {
      delete process.env.VITE_SENTRY_DSN;
    } else {
      process.env.VITE_SENTRY_DSN = prev;
    }
    resetServerEnvCacheForTests();
  }
});

test('env validation gracefully handles invalid, quoted, placeholder, and schemeless SUPABASE_URL values', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevViteUrl = process.env.VITE_SUPABASE_URL;
  try {
    const { getServerEnv } = await import('./config/env.ts');

    process.env.SUPABASE_URL = 'not-a-valid-url';
    process.env.VITE_SUPABASE_URL = '__AISTUDIO_SECRET_12345__';
    let resolved = getServerEnv(true);
    assert.equal(resolved.SUPABASE_URL, undefined);
    assert.equal(resolved.VITE_SUPABASE_URL, undefined);

    process.env.SUPABASE_URL = 'xyzabc.supabase.co';
    process.env.VITE_SUPABASE_URL = '"https://xyzabc.supabase.co"';
    resolved = getServerEnv(true);
    assert.equal(resolved.SUPABASE_URL, 'https://xyzabc.supabase.co');
    assert.equal(resolved.VITE_SUPABASE_URL, 'https://xyzabc.supabase.co');
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevViteUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevViteUrl;
    resetServerEnvCacheForTests();
  }
});
