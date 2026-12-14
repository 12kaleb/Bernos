import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { JSDOM } from 'jsdom';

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
const { cleanup, fireEvent, render, screen } = await import(
  '@testing-library/react'
);
const { ALL_CLOTHES } = await import('../data/collection');
const { AdminCatalogTab } = await import('./AdminCatalogTab');
const { ProductDetailsModal } = await import('./ProductDetailsModal');

beforeEach(() => {
  dom.window.localStorage.clear();
  cleanup();
});

after(() => {
  cleanup();
  dom.window.close();
});

test('AdminCatalogTab enforces max 4 photos total (1 primary + 3 extra), supports SET AS MAIN, and previews all 4 angles', async () => {
  let publishedPayload: unknown = null;

  render(
    React.createElement(AdminCatalogTab, {
      isOpen: true,
      userUid: 'admin-1',
      allProducts: ALL_CLOTHES,
      remoteProducts: [],
      statsMap: {},
      onCreateCloth: async (payload) => {
        publishedPayload = payload;
      },
      onDeleteCloth: async () => undefined,
      onSelectProduct: () => undefined,
      onPublished: () => undefined,
      onError: () => undefined,
    })
  );

  fireEvent.change(screen.getByLabelText(/GARMENT NAME \*/i), {
    target: { value: 'Studio Multi Angle Jacket' },
  });
  fireEvent.change(screen.getByLabelText(/PRICE \(\$\) \*/i), {
    target: { value: '165' },
  });
  fireEvent.change(screen.getByLabelText(/COLORWAY \*/i), {
    target: { value: 'Washed Black' },
  });
  fireEvent.change(screen.getByLabelText(/FABRIC & WEIGHT \*/i), {
    target: { value: '100% Heavy Twill (420 GSM)' },
  });
  fireEvent.change(screen.getByLabelText(/FIT DESCRIPTION \*/i), {
    target: { value: 'Relaxed cropped studio shell' },
  });
  fireEvent.change(screen.getByLabelText(/PRIMARY GARMENT PHOTO/i), {
    target: { value: '/images/product-hoodie.png' },
  });
  fireEvent.change(screen.getByLabelText(/EDITORIAL DESCRIPTION \*/i), {
    target: { value: 'Constructed with reinforced seams and matte brass snaps.' },
  });
  fireEvent.change(screen.getByLabelText(/CRAFT DETAILS \*/i), {
    target: { value: 'Double-needle seams\nMatte hardware' },
  });

  const urlInput = screen.getByPlaceholderText(
    'Or paste /images/... or https://...'
  ) as HTMLInputElement;
  const addButton = screen.getByRole('button', { name: 'ADD' }) as HTMLButtonElement;

  const extraUrls = [
    '/images/product-tee.png',
    '/images/product-cargo.png',
    'https://cdn.bernos.studio/angle-4.jpg',
  ];

  for (const url of extraUrls) {
    fireEvent.change(urlInput, { target: { value: url } });
    fireEvent.click(addButton);
  }

  assert.ok(screen.getByText('4/4 PHOTOS (3/3 EXTRA)'));
  assert.equal(urlInput.disabled, true);
  assert.equal(addButton.disabled, true);
  assert.equal(
    (
      screen.getByRole('button', {
        name: /UPLOAD ANGLES \(0 LEFT\)/i,
      }) as HTMLButtonElement
    ).disabled,
    true
  );

  // Live Card Preview shows 4 clickable angle buttons
  const previewThumbButtons = screen.getAllByRole('button', {
    name: /^Preview photo \d+ of 4$/i,
  });
  assert.equal(previewThumbButtons.length, 4);
  fireEvent.click(previewThumbButtons[2]!);
  assert.ok(screen.getByText('PHOTO 3/4'));

  // Promote 2nd extra photo (/images/product-cargo.png) to primary
  const promoteButtons = screen.getAllByRole('button', { name: 'SET AS MAIN' });
  assert.equal(promoteButtons.length, 3);
  fireEvent.click(promoteButtons[1]!);

  const primaryInput = screen.getByLabelText(
    /PRIMARY GARMENT PHOTO/i
  ) as HTMLInputElement;
  assert.equal(primaryInput.value, '/images/product-cargo.png');

  fireEvent.click(
    screen.getByRole('button', { name: /PUBLISH CLOTH TO STOREFRONT/i })
  );

  await Promise.resolve();
  assert.ok(publishedPayload);
  const saved = publishedPayload as {
    image: string;
    galleryImages?: string[];
  };
  assert.equal(saved.image, '/images/product-cargo.png');
  assert.equal(saved.galleryImages?.length, 3);
});

test('ProductDetailsModal caps gallery viewer at 4 photos and cycles cleanly', () => {
  const multiPhotoProduct = {
    ...ALL_CLOTHES[0]!,
    galleryImages: [
      '/images/product-tee.png',
      '/images/product-cargo.png',
      'https://cdn.bernos.studio/angle-4.jpg',
      'https://cdn.bernos.studio/angle-5-ignored.jpg',
    ],
  };

  render(
    React.createElement(ProductDetailsModal, {
      product: multiPhotoProduct,
      products: ALL_CLOTHES,
      onClose: () => undefined,
      onSelectProduct: () => undefined,
      onAddToBag: () => undefined,
      onOpenCart: () => undefined,
      bagCount: 0,
      subscribeReviews: () => () => undefined,
    })
  );

  assert.ok(screen.getByText('PHOTO 1 / 4'));
  const thumbButtons = screen.getAllByRole('button', {
    name: new RegExp(`^View photo \\d+ of ${multiPhotoProduct.name}$`, 'i'),
  });
  assert.equal(thumbButtons.length, 4);

  fireEvent.click(screen.getByRole('button', { name: 'Next garment photo' }));
  assert.ok(screen.getByText('PHOTO 2 / 4'));

  fireEvent.click(thumbButtons[3]!);
  assert.ok(screen.getByText('PHOTO 4 / 4'));

  fireEvent.click(screen.getByRole('button', { name: 'Previous garment photo' }));
  assert.ok(screen.getByText('PHOTO 3 / 4'));
});
