import type { ProductItem } from '../data/collection';
import { parsePriceToCents } from '../../../shared/money';

export interface ParsedRoute {
  type: 'HOME' | 'PRODUCT' | 'PRIVACY';
  productId?: string;
}

export function parseStorefrontPath(pathname: string): ParsedRoute {
  const cleaned = pathname.replace(/\/+$/, '') || '/';
  if (cleaned === '/privacy') {
    return { type: 'PRIVACY' };
  }
  const productMatch = /^\/product\/([a-zA-Z0-9_-]{1,120})$/.exec(cleaned);
  if (productMatch && productMatch[1]) {
    return { type: 'PRODUCT', productId: productMatch[1] };
  }
  return { type: 'HOME' };
}

export function buildProductPath(productId: string): string {
  return `/product/${encodeURIComponent(productId)}`;
}

export function buildProductJsonLd(
  product: ProductItem,
  originUrl: string
): Record<string, unknown> {
  const cents = parsePriceToCents(product.price);
  const cleanOrigin = originUrl.replace(/\/+$/, '');
  const imageUrl = product.image.startsWith('http')
    ? product.image
    : `${cleanOrigin}${product.image}`;

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    sku: product.sku,
    description: product.description,
    image: [imageUrl],
    brand: {
      '@type': 'Brand',
      name: 'BERNOS',
    },
    offers: {
      '@type': 'Offer',
      url: `${cleanOrigin}${buildProductPath(product.id)}`,
      priceCurrency: 'USD',
      price: (cents / 100).toFixed(2),
      availability:
        typeof product.stock === 'number' && product.stock <= 0
          ? 'https://schema.org/OutOfStock'
          : 'https://schema.org/InStock',
    },
  };
}
