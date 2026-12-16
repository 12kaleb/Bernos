import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseFrontendSentryDsn,
  scrubFrontendSentryEvent,
} from './sentry.ts';

test('parseFrontendSentryDsn accepts real DSNs and rejects placeholders or invalid URLs', () => {
  assert.equal(
    parseFrontendSentryDsn('https://public@o123.ingest.us.sentry.io/998877'),
    'https://public@o123.ingest.us.sentry.io/998877'
  );
  assert.equal(parseFrontendSentryDsn('MY_SENTRY_DSN'), null);
  assert.equal(parseFrontendSentryDsn('YOUR_REACT_SENTRY_DSN'), null);
  assert.equal(parseFrontendSentryDsn('https://sentry.io'), null);
  assert.equal(parseFrontendSentryDsn(''), null);
});

test('scrubFrontendSentryEvent redacts sensitive headers, URL query tokens, and extras', () => {
  const scrubbed = scrubFrontendSentryEvent({
    request: {
      url: 'https://bernos.shop/invite?token=secret-invite-token&branch=addis',
      headers: {
        Authorization: 'Bearer jwt-token',
        'Content-Type': 'application/json',
      },
    },
    extra: {
      verificationCode: '884422',
      componentStack: 'at CheckoutForm',
    },
  });

  assert.equal(scrubbed.request?.headers?.Authorization, '[Filtered]');
  assert.equal(scrubbed.request?.headers?.['Content-Type'], 'application/json');
  assert.equal(
    scrubbed.request?.url,
    'https://bernos.shop/invite?token=%5BFiltered%5D&branch=addis'
  );
  assert.equal(scrubbed.extra?.verificationCode, '[Filtered]');
  assert.equal(scrubbed.extra?.componentStack, 'at CheckoutForm');
});
