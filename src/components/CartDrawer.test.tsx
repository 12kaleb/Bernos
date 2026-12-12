import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { JSDOM } from 'jsdom';

// Allow lazy components importing library stylesheets (.css) to run in Node tests.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', source: '', shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:3000/',
});

const globalRef = globalThis as Record<string, unknown>;
globalRef.window = dom.window;
globalRef.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});
globalRef.HTMLElement = dom.window.HTMLElement;
globalRef.Element = dom.window.Element;
globalRef.Node = dom.window.Node;
globalRef.Event = dom.window.Event;
globalRef.CustomEvent = dom.window.CustomEvent;
globalRef.KeyboardEvent = dom.window.KeyboardEvent;
globalRef.PointerEvent = dom.window.MouseEvent;
globalRef.URL = dom.window.URL;
globalRef.Blob = dom.window.Blob;
globalRef.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalRef.requestAnimationFrame = (cb: (ts: number) => void) =>
  setTimeout(() => cb(Date.now()), 0) as unknown as number;
globalRef.cancelAnimationFrame = (id: number) => clearTimeout(id);

const React = await import('react');
const { cleanup, fireEvent, render, screen, waitFor } = await import(
  '@testing-library/react'
);
const { ALL_CLOTHES } = await import('../data/collection');
const { DEFAULT_SHOP_LOCATIONS } = await import('../data/shops');
const { CartDrawer } = await import('./CartDrawer');
const { useCheckout } = await import('../hooks/useCheckout');
const { ApiRequestError } = await import('../utils/backendApi');
const { DELIVERY_SELECTION_STORAGE_KEY, GUEST_PREVIEW_ORDERS_STORAGE_KEY } =
  await import('../utils/adminOperations');

const londonShop = DEFAULT_SHOP_LOCATIONS.find(
  (s) => s.id === 'london-shoreditch'
)!;

const sampleBag = [
  { productId: 'signature-hoodie', size: 'L', quantity: 1 },
];

const mockPaymentConfig: import('../utils/backendApi').BackendPaymentConfig = {
  braintreeConfigured: true,
  chapaConfigured: false,
  activeBranchGateway: 'PAYPAL_BRAINTREE',
  gateway: 'PAYPAL_BRAINTREE',
  currency: 'usd',
  usdToEtbRate: 135,
  mode: 'sandbox',
  methods: ['PAY_ON_ARRIVAL', 'PAYPAL_BRAINTREE'],
  supportsPayPal: true,
  supportsCard: true,
  supportsChapaTelebirr: false,
};

function makeServerOrder(
  overrides: Partial<import('../utils/backendApi').BackendOrderRecord> = {}
): import('../utils/backendApi').BackendOrderRecord {
  return {
    id: 'ord-server-1',
    orderNumber: 'BRN-884422',
    buyerUid: 'guest-local',
    buyerAuthProvider: 'guest',
    customerName: 'Alex Mercer',
    email: 'alex@example.com',
    customerPhone: '+44 7700 900123',
    shippingAddress: '18 Redchurch St, London E2 7DP',
    fulfillmentType: 'DELIVERY',
    branchId: londonShop.id,
    branchName: londonShop.name,
    paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
    paymentStatus: 'UNPAID_ON_ARRIVAL',
    verificationCode: 'BRN-9X2M4Q7K',
    itemCount: 1,
    subtotalCents: 9500,
    bundleDiscountCents: 0,
    shippingCents: 0,
    driverDeliveryFeeCents: 475,
    totalCents: 9500,
    subtotal: 95,
    bundleDiscount: 0,
    shipping: 0,
    deliveryDistanceKm: 2.5,
    driverDeliveryFee: 4.75,
    total: 95,
    currency: 'USD',
    items: [
      {
        productId: 'signature-hoodie',
        name: 'SIGNATURE HOODIE',
        sku: '001',
        size: 'L',
        quantity: 1,
        unitPriceCents: 9500,
        lineTotalCents: 9500,
        lineTotal: 95,
      },
    ],
    status: 'AWAITING_STAFF_CONFIRMATION',
    isGuestOrder: true,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    ...overrides,
  };
}

beforeEach(() => {
  dom.window.localStorage.clear();
  cleanup();
});

after(() => {
  dom.window.close();
});

test('CartDrawer blocks order confirmation and keeps bag intact when backend order write fails', async () => {
  let clearedBag = false;

  dom.window.localStorage.setItem(
    DELIVERY_SELECTION_STORAGE_KEY,
    JSON.stringify({
      shopId: londonShop.id,
      fulfillmentType: 'DELIVERY',
      paymentChoice: 'PAY_ON_ARRIVAL',
      phone: '+44 7700 900123',
      address: '18 Redchurch St',
      city: 'London',
      postalCode: 'E2 7DP',
      distanceKm: '2.5',
      deliveryNote: '',
      selectedMapPoint: { lng: -0.075, lat: 51.524 },
      selectedMapLabel: 'Near Shoreditch',
    })
  );

  render(
    React.createElement(CartDrawer, {
      isOpen: true,
      onClose: () => undefined,
      activeShop: londonShop,
      shopsLoaded: true,
      products: ALL_CLOTHES,
      bag: sampleBag,
      authUser: null,
      statsMap: {},
      hasExclusiveAccess: true,
      onUpdateQuantity: () => undefined,
      onRemoveItem: () => undefined,
      onClearBag: () => {
        clearedBag = true;
      },
      onExploreClothes: () => undefined,
      onSelectProduct: () => undefined,
      services: {
        fetchPaymentConfig: async () => mockPaymentConfig,
        recordOrderToBackend: async () => {
          throw new ApiRequestError('Server unavailable for checkout', {
            status: 503,
          });
        },
      },
    })
  );

  const proceedBtn = await screen.findByRole('button', {
    name: /PROCEED TO CHECKOUT/i,
  });
  fireEvent.click(proceedBtn);

  const fullNameInput = await screen.findByLabelText(/FULL NAME/i);
  const emailInput = screen.getByLabelText(/EMAIL ADDRESS/i);
  fireEvent.change(fullNameInput, { target: { value: 'Alex Mercer' } });
  fireEvent.change(emailInput, { target: { value: 'alex@example.com' } });

  const submitBtn = screen.getByRole('button', {
    name: /PLACE GUEST COD ORDER/i,
  });
  fireEvent.click(submitBtn);

  const alert = await screen.findByRole('alert');
  assert.match(alert.textContent ?? '', /Server unavailable for checkout/i);
  assert.equal(screen.queryByText(/ORDER RECEIPT/i), null);
  assert.equal(clearedBag, false);
  assert.equal(dom.window.localStorage.getItem(GUEST_PREVIEW_ORDERS_STORAGE_KEY), null);
});

test('CartDrawer renders confirmed receipt and omits cloud-sync CTA when onOrderRecorded reports syncedToCloud: false', async () => {
  let clearedBag = false;

  dom.window.localStorage.setItem(
    DELIVERY_SELECTION_STORAGE_KEY,
    JSON.stringify({
      shopId: londonShop.id,
      fulfillmentType: 'DELIVERY',
      paymentChoice: 'PAY_ON_ARRIVAL',
      phone: '+44 7700 900123',
      address: '18 Redchurch St',
      city: 'London',
      postalCode: 'E2 7DP',
      distanceKm: '2.5',
      deliveryNote: '',
      selectedMapPoint: { lng: -0.075, lat: 51.524 },
      selectedMapLabel: 'Near Shoreditch',
    })
  );

  const serverOrder = makeServerOrder();

  render(
    React.createElement(CartDrawer, {
      isOpen: true,
      onClose: () => undefined,
      activeShop: londonShop,
      shopsLoaded: true,
      products: ALL_CLOTHES,
      bag: sampleBag,
      authUser: null,
      statsMap: {},
      hasExclusiveAccess: true,
      onOpenOrderHistory: () => undefined,
      onOrderRecorded: async () => ({ syncedToCloud: false }),
      onUpdateQuantity: () => undefined,
      onRemoveItem: () => undefined,
      onClearBag: () => {
        clearedBag = true;
      },
      onExploreClothes: () => undefined,
      onSelectProduct: () => undefined,
      services: {
        fetchPaymentConfig: async () => mockPaymentConfig,
        recordOrderToBackend: async () => serverOrder,
      },
    })
  );

  fireEvent.click(
    await screen.findByRole('button', { name: /PROCEED TO CHECKOUT/i })
  );
  fireEvent.change(await screen.findByLabelText(/FULL NAME/i), {
    target: { value: 'Alex Mercer' },
  });
  fireEvent.change(screen.getByLabelText(/EMAIL ADDRESS/i), {
    target: { value: 'alex@example.com' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: /PLACE GUEST COD ORDER/i })
  );

  await screen.findByText('ORDER RECEIPT');
  assert.equal(
    screen.getByTestId('receipt-order-number').textContent,
    'BRN-884422'
  );
  assert.equal(
    screen.getByTestId('purchase-verification-code').textContent,
    'BRN-9X2M4Q7K'
  );
  assert.equal(clearedBag, true);
  // Because syncedToCloud was false, member order history button must not appear
  assert.equal(screen.queryByRole('button', { name: /VIEW ORDER HISTORY/i }), null);
});

test('useCheckout preserves Braintree idempotencyKey across timeout retries and rotates on explicit 402 decline', async () => {
  const sentKeys: string[] = [];
  let attempt = 0;

  function BraintreeHarness() {
    const checkout = useCheckout({
      isOpen: true,
      onClose: () => undefined,
      activeShop: londonShop,
      shopsLoaded: true,
      products: ALL_CLOTHES,
      bag: sampleBag,
      authUser: null,
      statsMap: {},
      hasExclusiveAccess: true,
      displayCurrency: 'USD',
      usdToEtbRate: 135,
      onRemoveItem: () => undefined,
      onClearBag: () => undefined,
      services: {
        fetchPaymentConfig: async () => mockPaymentConfig,
        fetchBraintreeClientToken: async () => ({
          clientToken: Buffer.from(
            JSON.stringify({ paypalEnabled: false })
          ).toString('base64'),
          mode: 'sandbox',
        }),
        checkoutWithBraintreeOnBackend: async (payload) => {
          sentKeys.push(payload.idempotencyKey ?? '');
          attempt += 1;
          if (attempt === 1) {
            throw new ApiRequestError('Gateway timeout while confirming', {
              status: 0,
              isTimeout: true,
            });
          }
          if (attempt === 2) {
            throw new ApiRequestError('Card was declined by processor', {
              status: 402,
              code: 'BRAINTREE_DECLINED',
            });
          }
          return {
            order: makeServerOrder({
              fulfillmentType: 'PICKUP',
              paymentMethod: 'PAYPAL_BRAINTREE',
              paymentStatus: 'PAID',
              braintreeTransactionId: 'tx-braintree-99',
              status: 'CONFIRMED',
            }),
            transaction: {
              id: 'tx-braintree-99',
              status: 'submitted_for_settlement',
              paymentInstrumentType: 'credit_card',
            },
          };
        },
      },
    });

    return React.createElement(
      'div',
      null,
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            checkout.handleSelectFulfillment('PICKUP');
            checkout.handleSelectPaymentChoice('PAYPAL_BRAINTREE');
            checkout.handleFieldChange('fullName', 'Alex Mercer');
            checkout.handleFieldChange('email', 'alex@example.com');
            checkout.handleBraintreeInstanceChange({
              requestPaymentMethod: async () => ({
                nonce: 'fake-valid-nonce',
                type: 'CreditCard',
                details: {},
              }),
              teardown: async () => undefined,
              isPaymentMethodRequestable: () => true,
              on: () => undefined,
              off: () => undefined,
              clearSelectedPaymentMethod: () => undefined,
            } as unknown as import('braintree-web-drop-in').BraintreeDropinInstance);
            checkout.proceedToCheckout();
          },
        },
        'PREPARE_CHECKOUT'
      ),
      React.createElement(
        'form',
        { onSubmit: (e: React.FormEvent<HTMLFormElement>) => void checkout.handleSubmitCheckout(e) },
        React.createElement('button', { type: 'submit' }, 'SUBMIT_PAYMENT')
      ),
      checkout.checkoutError
        ? React.createElement('p', { role: 'alert' }, checkout.checkoutError)
        : null,
      React.createElement('span', { 'data-testid': 'step' }, checkout.step)
    );
  }

  render(React.createElement(BraintreeHarness));

  fireEvent.click(screen.getByText('PREPARE_CHECKOUT'));

  // Wait for paymentConfig to load before submitting
  await waitFor(() => assert.equal(screen.getByTestId('step').textContent, 'checkout'));

  // Attempt 1: timeout error must keep the exact same idempotencyKey
  fireEvent.click(screen.getByText('SUBMIT_PAYMENT'));
  const timeoutAlert = await screen.findByRole('alert');
  assert.match(timeoutAlert.textContent ?? '', /not be charged twice/i);

  // Attempt 2 (retry after timeout): sends identical key, then receives 402 decline
  fireEvent.click(screen.getByText('SUBMIT_PAYMENT'));
  await waitFor(() => assert.equal(sentKeys.length, 2));
  assert.equal(sentKeys[0], sentKeys[1]);
  assert.match(
    (await screen.findByRole('alert')).textContent ?? '',
    /Card was declined/i
  );

  // Attempt 3 (new attempt after explicit 402): must send a fresh rotated idempotencyKey
  fireEvent.click(screen.getByText('SUBMIT_PAYMENT'));
  await waitFor(() => assert.equal(screen.getByTestId('step').textContent, 'confirmed'));
  assert.equal(sentKeys.length, 3);
  assert.notEqual(sentKeys[2], sentKeys[1]);
});
