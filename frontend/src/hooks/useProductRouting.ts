import { useEffect, useRef } from 'react';
import type { ProductItem } from '../data/collection';
import {
  buildProductJsonLd,
  buildProductPath,
  parseStorefrontPath,
} from '../utils/router';

type PendingUrlSyncTarget =
  | { type: 'PRODUCT'; productId: string }
  | { type: 'PRIVACY' }
  | null;

export function useProductRouting(params: {
  products: ProductItem[];
  selectedProduct: ProductItem | null;
  setSelectedProduct: (product: ProductItem | null) => void;
  isPrivacyOpen: boolean;
  setIsPrivacyOpen: (open: boolean) => void;
}) {
  const {
    products,
    selectedProduct,
    setSelectedProduct,
    isPrivacyOpen,
    setIsPrivacyOpen,
  } = params;
  const hasHydratedUrlRef = useRef(false);
  const pendingTargetRef = useRef<PendingUrlSyncTarget>(null);

  // Sync URL -> initial state + browser Back/Forward popstate
  useEffect(() => {
    const syncFromUrl = () => {
      const route = parseStorefrontPath(window.location.pathname);
      if (route.type === 'PRIVACY') {
        pendingTargetRef.current = { type: 'PRIVACY' };
        setSelectedProduct(null);
        setIsPrivacyOpen(true);
        hasHydratedUrlRef.current = true;
        return;
      }
      if (route.type === 'PRODUCT' && route.productId) {
        const matched = products.find((p) => p.id === route.productId) ?? null;
        if (matched) {
          pendingTargetRef.current = { type: 'PRODUCT', productId: matched.id };
        } else {
          pendingTargetRef.current = null;
        }
        setIsPrivacyOpen(false);
        setSelectedProduct(matched);
        if (matched || products.length > 0) {
          hasHydratedUrlRef.current = true;
        }
        return;
      }
      pendingTargetRef.current = null;
      setIsPrivacyOpen(false);
      setSelectedProduct(null);
      hasHydratedUrlRef.current = true;
    };

    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [products, setIsPrivacyOpen, setSelectedProduct]);

  // Sync state -> URL, <title>, meta description, canonical, and Product JSON-LD
  useEffect(() => {
    if (!hasHydratedUrlRef.current) {
      return;
    }

    const pending = pendingTargetRef.current;
    if (pending) {
      if (pending.type === 'PRIVACY' && !isPrivacyOpen) {
        return;
      }
      if (
        pending.type === 'PRODUCT' &&
        selectedProduct?.id !== pending.productId
      ) {
        return;
      }
      pendingTargetRef.current = null;
    }

    const origin = window.location.origin;
    let targetPath = '/';
    let title = 'Bernos — Not made to fit in';
    let description =
      'For the ones who move different. Heavyweight essentials. Uncompromising attitude.';

    if (isPrivacyOpen) {
      targetPath = '/privacy';
      title = 'Privacy Policy & Data Rights — Bernos';
      description =
        'Bernos privacy policy, order data retention rules, and account deletion rights.';
    } else if (selectedProduct) {
      targetPath = buildProductPath(selectedProduct.id);
      title = `${selectedProduct.name} (${selectedProduct.price}) — Bernos`;
      description = selectedProduct.description;
    }

    if (window.location.pathname !== targetPath) {
      const nextUrl = `${targetPath}${window.location.search}`;
      window.history.pushState({ path: targetPath }, '', nextUrl);
    }

    document.title = title;
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) descMeta.setAttribute('content', description);
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', title);
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', description);
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute('href', `${origin}${targetPath}`);

    const scriptId = 'bernos-product-jsonld';
    let jsonLdScript = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (selectedProduct) {
      if (!jsonLdScript) {
        jsonLdScript = document.createElement('script');
        jsonLdScript.id = scriptId;
        jsonLdScript.type = 'application/ld+json';
        document.head.appendChild(jsonLdScript);
      }
      jsonLdScript.textContent = JSON.stringify(
        buildProductJsonLd(selectedProduct, origin)
      );
    } else if (jsonLdScript) {
      jsonLdScript.remove();
    }
  }, [selectedProduct, isPrivacyOpen]);
}
