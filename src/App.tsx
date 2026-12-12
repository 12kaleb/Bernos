import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Heart } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import type { AccountModalTab } from './components/AccountAuthModal';
import { BagToast } from './components/BagToast';
import { BestSellersSection } from './components/BestSellersSection';
import { DropSection } from './components/DropSection';
import { FitBuilderSection } from './components/FitBuilderSection';
import { FlyToBagLayer } from './components/FlyToBagLayer';
import { Footer } from './components/Footer';
import { HeroSection } from './components/HeroSection';
import { LookbookSection } from './components/LookbookSection';
import { Navbar } from './components/Navbar';
import { StatementBanner } from './components/StatementBanner';
import { StorySection } from './components/StorySection';
import type { OrderRecordedResult } from './hooks/useCheckout';

const AccountAuthModal = lazy(() =>
  import('./components/AccountAuthModal').then((m) => ({
    default: m.AccountAuthModal,
  }))
);
const AdminClothModal = lazy(() =>
  import('./components/AdminClothModal').then((m) => ({
    default: m.AdminClothModal,
  }))
);
const CartDrawer = lazy(() =>
  import('./components/CartDrawer').then((m) => ({
    default: m.CartDrawer,
  }))
);
const ExploreClothesModal = lazy(() =>
  import('./components/ExploreClothesModal').then((m) => ({
    default: m.ExploreClothesModal,
  }))
);
const OrderTrackingModal = lazy(() =>
  import('./components/OrderTrackingModal').then((m) => ({
    default: m.OrderTrackingModal,
  }))
);
const PrivacyPolicyModal = lazy(() =>
  import('./components/PrivacyPolicyModal').then((m) => ({
    default: m.PrivacyPolicyModal,
  }))
);
const ProductDetailsModal = lazy(() =>
  import('./components/ProductDetailsModal').then((m) => ({
    default: m.ProductDetailsModal,
  }))
);
const TeamInviteAcceptModal = lazy(() =>
  import('./components/TeamInviteAcceptModal').then((m) => ({
    default: m.TeamInviteAcceptModal,
  }))
);
import type { DisplayCurrency } from '../shared/types';
import type {
  FitPreset,
  ModelGender,
  ProductItem,
} from './data/collection';
import { useBagManager } from './hooks/useBagManager';
import { useProductRouting } from './hooks/useProductRouting';
import { useStorefrontSync } from './hooks/useStorefrontSync';
import type {
  ClothDocumentUpdatePayload,
  ClothDocumentWritePayload,
} from './utils/adminCatalog';
import {
  getEffectiveProductLikes,
  getEffectiveProductStock,
  type OrderRecordSummary,
  type OrderStatus,
  type TeamMemberRole,
  type TeamMemberStatus,
  type TeamMemberWritePayload,
} from './utils/adminOperations';
import {
  addTeamMemberOnBackend,
  cancelOrderOnBackend,
  fetchMyOrdersFromBackend,
  lookupOrderByCodeOnBackend,
  removeTeamMemberOnBackend,
  updateBackendOrderStatus,
  updateTeamMemberOnBackend,
  type BackendOrderRecord,
} from './utils/backendApi';
import { getDetailedBagItems, type FitSelectionMap } from './utils/catalog';
import type {
  WaitlistPreferredCategory,
  WaitlistStatus,
} from './utils/exclusiveWaitlist';
import {
  createRemoteCloth,
  createRemoteStyledFit,
  deleteRemoteCloth,
  deleteRemoteStyledFit,
  updateRemoteCloth,
  updateRemoteStyledFit,
} from './utils/firebaseCatalog';
import {
  cancelAndRestockOrderRemote,
  deleteTeamMemberRemote,
  inviteAllWaitingTopCustomersRemote,
  joinExclusiveWaitlistRemote,
  leaveExclusiveWaitlistRemote,
  lookupOrderByVerificationCodeRemote,
  recordCheckoutOrderRemote,
  toggleProductLikeRemote,
  updateOrderStatusRemote,
  updateProductSizeStockRemote,
  updateProductStockRemote,
  updateTeamMemberRemote,
  updateWaitlistMemberStatusRemote,
  upsertTeamMemberRemote,
} from './utils/firebaseTeamStats';
import {
  getActiveSectionId,
  scrollToSection,
  type ActiveSection,
} from './utils/navigation';
import { extractInviteTokenFromSearch } from './utils/passwordPolicy';
import {
  fitPresetToSelectionMap,
  type StyledFitUpdatePayload,
  type StyledFitWritePayload,
} from './utils/styledFits';

const DISPLAY_CURRENCY_STORAGE_KEY = 'bernos_display_currency_v1';

const INITIAL_FIT_SELECTIONS: FitSelectionMap = {
  OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
  TOPS: { productId: 'everyday-tee', size: 'M' },
  BOTTOMS: { productId: 'utility-cargo', size: '32' },
};

function loadInitialDisplayCurrency(): DisplayCurrency {
  if (typeof window === 'undefined') return 'USD';
  try {
    return window.localStorage.getItem(DISPLAY_CURRENCY_STORAGE_KEY) === 'ETB'
      ? 'ETB'
      : 'USD';
  } catch {
    return 'USD';
  }
}

export default function App() {
  const [isExploreOpen, setIsExploreOpen] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [hasOpenedCart, setHasOpenedCart] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AccountModalTab>('OVERVIEW');
  const [isTrackOrderOpen, setIsTrackOrderOpen] = useState(false);
  const [trackOrderPrefill, setTrackOrderPrefill] = useState<{
    orderNumber: string;
    verificationCode: string;
  }>({ orderNumber: '', verificationCode: '' });
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? extractInviteTokenFromSearch(window.location.search)
      : null
  );
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>(
    loadInitialDisplayCurrency
  );
  const [selectedProduct, setSelectedProduct] = useState<ProductItem | null>(
    null
  );
  const [activeSection, setActiveSection] = useState<ActiveSection>('top');
  const [fitGender, setFitGender] = useState<ModelGender>('MEN');
  const [fitSelections, setFitSelections] = useState<FitSelectionMap>(
    INITIAL_FIT_SELECTIONS
  );

  const lookedUpOrdersRef = useRef<Map<string, OrderRecordSummary>>(new Map());

  const sync = useStorefrontSync();
  const bagManager = useBagManager({
    allClothes: sync.allClothes,
    statsMap: sync.statsMap,
    hasExclusiveAccess: sync.hasExclusiveAccess,
  });

  useProductRouting({
    products: sync.allClothes,
    selectedProduct,
    setSelectedProduct,
    isPrivacyOpen,
    setIsPrivacyOpen,
  });

  useEffect(() => {
    if (isCartOpen) {
      setHasOpenedCart(true);
    }
  }, [isCartOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DISPLAY_CURRENCY_STORAGE_KEY,
        displayCurrency
      );
    } catch (err) {
      console.warn(
        'Could not persist display currency:',
        err instanceof Error ? err.message : err
      );
    }
  }, [displayCurrency]);

  useEffect(() => {
    const updateActiveSection = () => {
      const dropEl = document.getElementById('drop');
      const lookbookEl = document.getElementById('lookbook');
      const fitBuilderEl = document.getElementById('fit-builder');
      const storyEl = document.getElementById('story');
      if (!dropEl || !storyEl) return;

      const scrollY = window.scrollY;
      const sections: Array<{
        id: 'drop' | 'lookbook' | 'fit-builder' | 'story';
        top: number;
      }> = [{ id: 'drop', top: dropEl.offsetTop }];
      if (lookbookEl) {
        sections.push({ id: 'lookbook', top: lookbookEl.offsetTop });
      }
      if (fitBuilderEl) {
        sections.push({ id: 'fit-builder', top: fitBuilderEl.offsetTop });
      }
      sections.push({ id: 'story', top: storyEl.offsetTop });
      const next = getActiveSectionId(scrollY, sections);
      setActiveSection(next);
    };

    updateActiveSection();
    window.addEventListener('scroll', updateActiveSection, { passive: true });
    return () => window.removeEventListener('scroll', updateActiveSection);
  }, []);

  const handleOpenAuthModal = (tab: AccountModalTab = 'OVERVIEW') => {
    setAuthModalTab(tab);
    setIsAuthOpen(true);
  };

  const handleOpenTrackOrder = (
    orderNumber = '',
    verificationCode = ''
  ) => {
    setTrackOrderPrefill({ orderNumber, verificationCode });
    setIsTrackOrderOpen(true);
  };

  const handleCreateRemoteCloth = async (payload: ClothDocumentWritePayload) => {
    await createRemoteCloth(payload);
    await sync.refreshRemoteCatalog();
  };

  const handleUpdateRemoteCloth = async (
    clothId: string,
    payload: ClothDocumentUpdatePayload,
    clearSizeStock = false
  ) => {
    await updateRemoteCloth(clothId, payload, clearSizeStock);
    await sync.refreshRemoteCatalog();
  };

  const handleDeleteRemoteCloth = async (clothId: string) => {
    await deleteRemoteCloth(clothId);
    setSelectedProduct((prev) => (prev?.id === clothId ? null : prev));
    await sync.refreshRemoteCatalog();
  };

  const handleCreateRemoteStyledFit = async (
    payload: StyledFitWritePayload
  ) => {
    await createRemoteStyledFit(payload);
    await sync.refreshRemoteCatalog();
  };

  const handleUpdateRemoteStyledFit = async (
    fitId: string,
    payload: StyledFitUpdatePayload,
    clearImage = false
  ) => {
    await updateRemoteStyledFit(fitId, payload, clearImage);
    await sync.refreshRemoteCatalog();
  };

  const handleDeleteRemoteStyledFit = async (fitId: string) => {
    await deleteRemoteStyledFit(fitId);
    await sync.refreshRemoteCatalog();
  };

  const handlePreviewStyledFit = (preset: FitPreset) => {
    setFitSelections(fitPresetToSelectionMap(preset, sync.allClothes));
    setIsAdminOpen(false);
    window.setTimeout(() => {
      scrollToSection('fit-builder');
    }, 60);
  };

  const handleToggleLike = (productId: string) => {
    if (sync.authUser && sync.isVerifiedMember) {
      const currentlyLiked =
        sync.remoteLikedIds.has(productId) || sync.guestLikedIds.has(productId);
      const nextLiked = !currentlyLiked;
      sync.setRemoteLikedIds((prev) => {
        const next = new Set(prev);
        if (nextLiked) {
          next.add(productId);
        } else {
          next.delete(productId);
        }
        return next;
      });
      if (sync.guestLikedIds.has(productId)) {
        sync.setGuestLikedIds((prev) => {
          const next = new Set(prev);
          next.delete(productId);
          return next;
        });
      }
      void toggleProductLikeRemote({
        productId,
        userId: sync.authUser.uid,
        shouldLike: nextLiked,
      })
        .then(() => sync.refreshProductStats())
        .catch((err) => {
          console.warn(
            'Could not toggle remote product like:',
            err instanceof Error ? err.message : err
          );
        });
      return;
    }

    sync.setGuestLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const handleUpdateStock = async (product: ProductItem, nextStock: number) => {
    await updateProductStockRemote({
      product,
      nextStock,
      existingStats: sync.statsMap[product.id],
    });
    await sync.refreshProductStats();
  };

  const handleUpdateSizeStock = async (
    product: ProductItem,
    nextSizeStock: Record<string, number>
  ) => {
    await updateProductSizeStockRemote({
      product,
      nextSizeStock,
    });
    await sync.refreshProductStats();
  };

  const handleAddTeamMember = async (payload: TeamMemberWritePayload) => {
    await upsertTeamMemberRemote(payload);
    await addTeamMemberOnBackend({
      email: payload.email,
      name: payload.name,
      role: payload.role,
      status: payload.status,
      branchId: payload.branchId,
    }).catch(async () => {
      await updateTeamMemberOnBackend(payload.email, {
        name: payload.name,
        role: payload.role,
        status: payload.status,
        branchId: payload.branchId,
      }).catch(() => undefined);
    });
  };

  const handleUpdateTeamMember = async (
    memberId: string,
    patch: {
      role?: TeamMemberRole;
      status?: TeamMemberStatus;
      branchId?: string;
      branchName?: string;
    }
  ) => {
    const memberEmail = sync.teamMembers.find((m) => m.id === memberId)?.email;
    await updateTeamMemberRemote(memberId, patch);
    if (memberEmail) {
      await updateTeamMemberOnBackend(memberEmail, {
        role: patch.role,
        status: patch.status,
        branchId: patch.branchId,
      }).catch(() => undefined);
    }
  };

  const handleRemoveTeamMember = async (memberId: string) => {
    const memberEmail = sync.teamMembers.find((m) => m.id === memberId)?.email;
    await deleteTeamMemberRemote(memberId);
    if (memberEmail) {
      await removeTeamMemberOnBackend(memberEmail).catch(() => undefined);
    }
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    status: OrderStatus
  ) => {
    const matchedOrder =
      sync.orders.find((o) => o.id === orderId) ??
      lookedUpOrdersRef.current.get(orderId);
    let firestoreUpdated = false;
    let firestoreError: unknown = null;
    try {
      await updateOrderStatusRemote(orderId, status);
      firestoreUpdated = true;
    } catch (err) {
      firestoreError = err;
    }
    let backendUpdated = false;
    let backendError: unknown = null;
    try {
      await updateBackendOrderStatus(
        matchedOrder?.orderNumber ?? orderId,
        status
      );
      backendUpdated = true;
    } catch (err) {
      backendError = err;
    }
    if (!firestoreUpdated && !backendUpdated) {
      throw (
        firestoreError ??
        backendError ??
        new Error('Could not update order status.')
      );
    }
  };

  const handleAdminCancelOrder = async (order: OrderRecordSummary) => {
    await cancelAndRestockOrderRemote({
      orderId: order.id,
      order,
      products: sync.allClothes,
    });
    await cancelOrderOnBackend(
      order.orderNumber,
      'Cancelled & restocked by studio'
    ).catch((err) => {
      console.warn(
        'Backend order cancellation sync deferred:',
        err instanceof Error ? err.message : err
      );
    });
    void sync.refreshProductStats();
  };

  const handleCustomerCancelOrder = async (order: OrderRecordSummary) => {
    await cancelOrderOnBackend(order.orderNumber, 'Cancelled by customer');
    if (sync.isAdminManager) {
      await cancelAndRestockOrderRemote({
        orderId: order.id,
        order,
        products: sync.allClothes,
      }).catch((err) => {
        console.warn(
          'Firestore restock deferred on customer cancel:',
          err instanceof Error ? err.message : err
        );
      });
    }
    const mine = await fetchMyOrdersFromBackend().catch((err) => {
      console.warn(
        'Could not refresh user orders after cancel:',
        err instanceof Error ? err.message : err
      );
      return null;
    });
    if (mine) {
      sync.setBackendMyOrders(mine);
    }
    void sync.refreshProductStats();
  };

  const handleLookupOrderByCode = async (
    code: string
  ): Promise<OrderRecordSummary | null> => {
    const remoteMatch = await lookupOrderByVerificationCodeRemote(code).catch(
      (err) => {
        console.warn(
          'Firestore order lookup failed:',
          err instanceof Error ? err.message : err
        );
        return null;
      }
    );
    if (remoteMatch) {
      lookedUpOrdersRef.current.set(remoteMatch.id, remoteMatch);
      return remoteMatch;
    }
    const backendOrder = await lookupOrderByCodeOnBackend(code).catch((err) => {
      console.warn(
        'Backend order lookup failed:',
        err instanceof Error ? err.message : err
      );
      return null;
    });
    if (!backendOrder) {
      return null;
    }
    const mapped: OrderRecordSummary = {
      id: backendOrder.id,
      orderNumber: backendOrder.orderNumber,
      buyerUid: backendOrder.buyerUid,
      customerName: backendOrder.customerName,
      email: backendOrder.email,
      customerPhone: backendOrder.customerPhone,
      shippingAddress: backendOrder.shippingAddress,
      deliveryNote: backendOrder.deliveryNote,
      fulfillmentType: backendOrder.fulfillmentType,
      paymentMethod: backendOrder.paymentMethod,
      paymentStatus: backendOrder.paymentStatus,
      braintreeTransactionId: backendOrder.braintreeTransactionId,
      branchId: backendOrder.branchId,
      branchName: backendOrder.branchName,
      verificationCode: backendOrder.verificationCode,
      itemCount: backendOrder.itemCount,
      subtotal: backendOrder.subtotal,
      bundleDiscount: backendOrder.bundleDiscount,
      shipping: backendOrder.shipping,
      deliveryDistanceKm: backendOrder.deliveryDistanceKm,
      driverDeliveryFee: backendOrder.driverDeliveryFee,
      deliveryCoordinates: backendOrder.deliveryCoordinates,
      total: backendOrder.total,
      items: backendOrder.items,
      status: backendOrder.status,
      createdAtMs: backendOrder.createdAtMs,
    };
    lookedUpOrdersRef.current.set(mapped.id, mapped);
    return mapped;
  };

  const handleOrderRecorded = async (
    serverOrder: BackendOrderRecord
  ): Promise<OrderRecordedResult> => {
    if (!sync.authUser || !sync.isVerifiedMember) {
      void sync.refreshProductStats();
      return { syncedToCloud: false };
    }

    let syncedToCloud = false;
    let syncError: string | undefined;

    if (
      serverOrder.status === 'CONFIRMED' &&
      serverOrder.paymentMethod !== 'CHAPA_TELEBIRR'
    ) {
      const detailedItems = getDetailedBagItems(
        serverOrder.items.map((line) => ({
          productId: line.productId,
          size: line.size,
          quantity: line.quantity,
        })),
        sync.allClothes
      );
      if (detailedItems.length > 0) {
        try {
          await recordCheckoutOrderRemote({
            orderNumber: serverOrder.orderNumber,
            buyerUid: sync.authUser.uid,
            customerName: serverOrder.customerName,
            email: serverOrder.email,
            customerPhone: serverOrder.customerPhone,
            shippingAddress: serverOrder.shippingAddress,
            deliveryNote: serverOrder.deliveryNote,
            fulfillmentType: serverOrder.fulfillmentType,
            branchId: serverOrder.branchId,
            branchName: serverOrder.branchName,
            paymentMethod: serverOrder.paymentMethod,
            paymentStatus: serverOrder.paymentStatus,
            braintreeTransactionId: serverOrder.braintreeTransactionId,
            verificationCode: serverOrder.verificationCode,
            detailedItems,
            subtotal: Math.round(serverOrder.subtotal),
            bundleDiscount: Math.round(serverOrder.bundleDiscount),
            shipping: Math.round(serverOrder.shipping),
            deliveryDistanceKm: serverOrder.deliveryDistanceKm,
            driverDeliveryFee: serverOrder.driverDeliveryFee,
            deliveryCoordinates: serverOrder.deliveryCoordinates,
            total: Math.round(serverOrder.total),
            products: sync.allClothes,
            statsMap: sync.statsMap,
          });
          syncedToCloud = true;
        } catch (err) {
          syncError = err instanceof Error ? err.message : 'Cloud sync failed';
          console.warn('Firestore order sync deferred:', syncError);
        }
      }
    }

    const mine = await fetchMyOrdersFromBackend().catch((err) => {
      console.warn(
        'Could not refresh user orders after checkout:',
        err instanceof Error ? err.message : err
      );
      return null;
    });
    if (mine) {
      sync.setBackendMyOrders(mine);
    }
    void sync.refreshProductStats();
    return { syncedToCloud, ...(syncError ? { syncError } : {}) };
  };

  const handleJoinWaitlist = async (
    preferredCategory: WaitlistPreferredCategory,
    preferredSize: string
  ) => {
    if (!sync.authUser || !sync.isVerifiedMember) {
      throw new Error('Sign in with a verified Bernos member account first.');
    }
    if (!sync.topCustomerEval.isEligible) {
      throw new Error('Top-customer purchase threshold not yet met.');
    }
    const waitlistEmail =
      sync.authUser.email?.trim() ||
      `${sync.authUser.uid.slice(0, 12).toLowerCase()}@phone.bernos.studio`;
    await joinExclusiveWaitlistRemote({
      userId: sync.authUser.uid,
      customerName:
        sync.authUser.displayName?.trim() ||
        sync.authUser.phoneNumber?.trim() ||
        waitlistEmail.split('@')[0] ||
        'VIP',
      email: waitlistEmail,
      preferredCategory,
      preferredSize,
      evaluation: sync.topCustomerEval,
    });
  };

  const handleLeaveWaitlist = async () => {
    if (!sync.authUser || !sync.isVerifiedMember) return;
    await leaveExclusiveWaitlistRemote(sync.authUser.uid);
  };

  const handleUpdateWaitlistStatus = async (
    userId: string,
    status: WaitlistStatus
  ) => {
    await updateWaitlistMemberStatusRemote(userId, status);
  };

  const handleInviteAllWaiting = async (): Promise<number> => {
    return inviteAllWaitingTopCustomersRemote(sync.waitlistEntries);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div id="top" className="min-h-screen w-full bg-[#101010] flex flex-col">
        <header className="contents">
          <Navbar
            onExploreClothes={() => setIsExploreOpen(true)}
            onOpenTrackOrder={() => handleOpenTrackOrder()}
            onOpenCart={() => setIsCartOpen(true)}
            onOpenAuth={() => handleOpenAuthModal('OVERVIEW')}
            onOpenAdmin={() => setIsAdminOpen(true)}
            user={sync.authUser}
            isAdmin={sync.isTeamAuthorized}
            isAdminManager={sync.isAdminManager}
            isRootAdmin={sync.isRootAdmin}
            bagCount={bagManager.bagCount}
            bagPulseKey={bagManager.bagPulseByScope.navbar}
            activeSection={activeSection}
            displayCurrency={displayCurrency}
            onChangeDisplayCurrency={setDisplayCurrency}
          />
        </header>

        <main className="w-full flex-1">
          <HeroSection />
          <StatementBanner />
          <DropSection
            onSelectProduct={setSelectedProduct}
            statsMap={sync.statsMap}
            likedProductIds={sync.likedProductIds}
            unsyncedLikedIds={sync.unsyncedLikedIds}
            onToggleLike={handleToggleLike}
            displayCurrency={displayCurrency}
            usdToEtbRate={sync.usdToEtbRate}
          />

          {sync.remoteClothes.length > 0 && (
            <section
              aria-labelledby="studio-releases-heading"
              className="w-full bg-[#F1F0EA] border-t border-[#101010]/15 px-5 sm:px-8 py-12 sm:py-16"
            >
              <div className="max-w-[1320px] mx-auto flex flex-col gap-6 sm:gap-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/70">
                      STUDIO RELEASES / JUST ADDED
                    </p>
                    <h2
                      id="studio-releases-heading"
                      className="mt-1.5 font-display font-black text-[28px] sm:text-[40px] leading-[1] tracking-[-0.04em] text-[#101010]"
                    >
                      LATEST STUDIO ADDITIONS
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsExploreOpen(true)}
                    className="self-start sm:self-auto border border-[#101010] bg-transparent hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3.5 py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    VIEW FULL ARCHIVE ({sync.allClothes.length})
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 lg:gap-5">
                  {sync.remoteClothes.map((product) => {
                    const liked = sync.likedProductIds.has(product.id);
                    const likesCount = getEffectiveProductLikes(
                      product.id,
                      sync.statsMap,
                      sync.unsyncedLikedIds
                    );
                    const stockCount = getEffectiveProductStock(
                      product,
                      sync.statsMap
                    );

                    return (
                      <article key={product.id} className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => setSelectedProduct(product)}
                          aria-label={`View details for ${product.name}`}
                          className="group text-left flex flex-col w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#101010]"
                        >
                          <div className="relative w-full aspect-[427/460] bg-[#D8D7D2] overflow-hidden">
                            <img
                              src={product.image}
                              alt={product.alt}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                            />
                            {stockCount <= 0 && (
                              <span className="pointer-events-none absolute top-3 left-3 bg-[#101010] text-[#F1F0EA] px-2.5 py-1 font-body text-[10px] tracking-[0.04em]">
                                SOLD OUT
                              </span>
                            )}
                            {product.isExclusive && (
                              <span className="pointer-events-none absolute top-3 right-3 bg-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]">
                                VIP EXCLUSIVE
                              </span>
                            )}
                          </div>
                          <div className="mt-4 w-full flex items-baseline justify-between gap-4">
                            <h3 className="font-body text-[17px] leading-[1.2] tracking-[0.03em] text-[#101010] group-hover:underline underline-offset-4">
                              {product.name}
                            </h3>
                            <span className="font-body text-[17px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums shrink-0">
                              {product.price}
                            </span>
                          </div>
                          <p className="mt-2 font-body text-[13px] leading-[1.2] tracking-[0.03em] text-[#101010]/75">
                            {product.specs} · {product.category}
                          </p>
                        </button>

                        <div className="mt-3 pt-2.5 border-t border-[#101010]/10 flex items-center justify-between gap-2">
                          <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/65 tabular-nums">
                            {product.isExclusive && !sync.hasExclusiveAccess
                              ? 'TOP CUSTOMERS ONLY · '
                              : ''}
                            {stockCount <= 0
                              ? 'SOLD OUT'
                              : stockCount <= 5
                                ? `LOW STOCK · ${stockCount}`
                                : `STOCK · ${stockCount}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleLike(product.id)}
                            aria-pressed={liked}
                            aria-label={`${liked ? 'Unlike' : 'Like'} ${product.name}`}
                            className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer tabular-nums ${
                              liked
                                ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                : 'border-[#101010]/20 bg-transparent text-[#101010]/75 hover:border-[#101010] hover:text-[#101010]'
                            }`}
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${liked ? 'fill-[#C1FF00] text-[#C1FF00]' : ''}`}
                              aria-hidden="true"
                            />
                            <span>{likesCount}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          <BestSellersSection
            onSelectProduct={setSelectedProduct}
            onExploreClothes={() => setIsExploreOpen(true)}
            statsMap={sync.statsMap}
            likedProductIds={sync.likedProductIds}
            unsyncedLikedIds={sync.unsyncedLikedIds}
            onToggleLike={handleToggleLike}
            displayCurrency={displayCurrency}
            usdToEtbRate={sync.usdToEtbRate}
          />
          <LookbookSection
            products={sync.allClothes}
            looks={sync.activeLookbookEntries}
            onSelectProduct={setSelectedProduct}
            onExploreClothes={() => setIsExploreOpen(true)}
            displayCurrency={displayCurrency}
            usdToEtbRate={sync.usdToEtbRate}
          />
          <FitBuilderSection
            products={sync.allClothes}
            presets={sync.allStyledFits}
            gender={fitGender}
            onChangeGender={setFitGender}
            selections={fitSelections}
            onChangeSelections={setFitSelections}
            onAddFitToBag={bagManager.handleAddFitToBag}
            onSelectProduct={setSelectedProduct}
            statsMap={sync.statsMap}
            bag={bagManager.bag}
            hasExclusiveAccess={sync.hasExclusiveAccess}
            displayCurrency={displayCurrency}
            usdToEtbRate={sync.usdToEtbRate}
          />
          <StorySection />
        </main>

        <Footer
          onExploreClothes={() => setIsExploreOpen(true)}
          onOpenTrackOrder={() => handleOpenTrackOrder()}
          onOpenCart={() => setIsCartOpen(true)}
          onOpenAdmin={() => setIsAdminOpen(true)}
          onOpenPrivacy={() => setIsPrivacyOpen(true)}
          displayCurrency={displayCurrency}
          onChangeDisplayCurrency={setDisplayCurrency}
          isAdminManager={sync.isAdminManager}
          isTeamAuthorized={sync.isTeamAuthorized}
          isRootAdmin={sync.isRootAdmin}
          bagCount={bagManager.bagCount}
          user={sync.authUser}
          topCustomerEval={sync.topCustomerEval}
          waitlistEntry={sync.waitlistEntry}
          exclusiveClothesCount={sync.exclusiveClothesCount}
          onSignIn={() => handleOpenAuthModal('OVERVIEW')}
          onJoinWaitlist={handleJoinWaitlist}
          onLeaveWaitlist={handleLeaveWaitlist}
        />

        <Suspense fallback={null}>
          {isExploreOpen && (
            <ExploreClothesModal
              isOpen={isExploreOpen}
              onClose={() => setIsExploreOpen(false)}
              products={sync.allClothes}
              onAddToBag={bagManager.handleAddToBag}
              onSelectProduct={setSelectedProduct}
              onOpenCart={() => setIsCartOpen(true)}
              bag={bagManager.bag}
              bagCount={bagManager.bagCount}
              bagPulseKey={bagManager.bagPulseByScope.explore}
              statsMap={sync.statsMap}
              likedProductIds={sync.likedProductIds}
              unsyncedLikedIds={sync.unsyncedLikedIds}
              hasExclusiveAccess={sync.hasExclusiveAccess}
              onToggleLike={handleToggleLike}
              displayCurrency={displayCurrency}
              usdToEtbRate={sync.usdToEtbRate}
              disableEscape={
                Boolean(selectedProduct) || isCartOpen || isTrackOrderOpen
              }
            />
          )}

          {isAuthOpen && (
            <AccountAuthModal
              isOpen={isAuthOpen}
              onClose={() => setIsAuthOpen(false)}
              user={sync.authUser}
              isAdmin={sync.isTeamAuthorized}
              isAdminManager={sync.isAdminManager}
              isRootAdmin={sync.isRootAdmin}
              branchLabel={sync.callerBranchName}
              orders={sync.mergedUserOrders}
              products={sync.allClothes}
              initialTab={authModalTab}
              topCustomerEval={sync.topCustomerEval}
              waitlistEntry={sync.waitlistEntry}
              displayCurrency={displayCurrency}
              usdToEtbRate={sync.usdToEtbRate}
              onGoToWaitlist={() => scrollToSection('contact')}
              onOpenAdmin={() => setIsAdminOpen(true)}
              onRefreshUser={sync.handleRefreshAuthUser}
              onCancelOrder={handleCustomerCancelOrder}
              onSelectProductForReview={setSelectedProduct}
              onExploreClothes={() => setIsExploreOpen(true)}
              onTrackOrder={(orderNumber, verificationCode) =>
                handleOpenTrackOrder(orderNumber, verificationCode)
              }
              onAccountDeleted={() => {
                sync.setUserOrders([]);
                sync.setBackendMyOrders([]);
              }}
              disableEscape={
                Boolean(selectedProduct) || isCartOpen || isTrackOrderOpen
              }
            />
          )}

          {isAdminOpen && (
            <AdminClothModal
              isOpen={isAdminOpen}
              onClose={() => setIsAdminOpen(false)}
              user={sync.authUser}
              isTeamAuthorized={sync.isTeamAuthorized}
              isAdminManager={sync.isAdminManager}
              isRootAdmin={sync.isRootAdmin}
              teamMembership={sync.teamMembership}
              allProducts={sync.allClothes}
              remoteProducts={sync.remoteClothes}
              styledFits={sync.allStyledFits}
              remoteStyledFits={sync.remoteStyledFits}
              statsMap={sync.statsMap}
              unsyncedLikedIds={sync.unsyncedLikedIds}
              teamMembers={sync.teamMembers}
              orders={sync.orders}
              waitlistEntries={sync.waitlistEntries}
              lookbookFrames={sync.activeLookbookEntries}
              deletedDefaultLookbookIds={sync.backendLookbook.deletedDefaultIds}
              displayCurrency={displayCurrency}
              usdToEtbRate={sync.usdToEtbRate}
              onCreateCloth={handleCreateRemoteCloth}
              onUpdateCloth={handleUpdateRemoteCloth}
              onDeleteCloth={handleDeleteRemoteCloth}
              onCreateStyledFit={handleCreateRemoteStyledFit}
              onUpdateStyledFit={handleUpdateRemoteStyledFit}
              onDeleteStyledFit={handleDeleteRemoteStyledFit}
              onPreviewStyledFit={handlePreviewStyledFit}
              onUpdateStock={handleUpdateStock}
              onUpdateSizeStock={handleUpdateSizeStock}
              onAddTeamMember={handleAddTeamMember}
              onUpdateTeamMember={handleUpdateTeamMember}
              onRemoveTeamMember={handleRemoveTeamMember}
              onUpdateOrderStatus={handleUpdateOrderStatus}
              onCancelOrder={handleAdminCancelOrder}
              onRefreshLookbook={sync.refreshLookbookFrames}
              onUpdateWaitlistStatus={handleUpdateWaitlistStatus}
              onInviteAllWaiting={handleInviteAllWaiting}
              onLookupOrderByCode={handleLookupOrderByCode}
              shops={sync.shopLocations}
              activeShop={sync.activeShop}
              deletedDefaultShopIds={sync.deletedDefaultShopIds}
              onSelectActiveShop={sync.handleSelectActiveShop}
              onSaveCustomShop={sync.handleSaveCustomShop}
              onDeleteCustomShop={sync.handleDeleteCustomShop}
              onRestoreDefaultShops={sync.handleRestoreDefaultShops}
              onSelectProduct={setSelectedProduct}
              onOpenArchive={() => setIsExploreOpen(true)}
              disableEscape={
                Boolean(selectedProduct) || isCartOpen || isTrackOrderOpen
              }
            />
          )}

          {selectedProduct && (
            <ProductDetailsModal
              product={selectedProduct}
              products={sync.allClothes}
              onClose={() => setSelectedProduct(null)}
              onSelectProduct={setSelectedProduct}
              onAddToBag={bagManager.handleAddToBag}
              onOpenCart={() => setIsCartOpen(true)}
              bag={bagManager.bag}
              bagCount={bagManager.bagCount}
              bagPulseKey={bagManager.bagPulseByScope.product}
              statsMap={sync.statsMap}
              user={sync.authUser}
              userOrders={sync.mergedUserOrders}
              liked={sync.likedProductIds.has(selectedProduct.id)}
              likesCount={getEffectiveProductLikes(
                selectedProduct.id,
                sync.statsMap,
                sync.unsyncedLikedIds
              )}
              stockCount={getEffectiveProductStock(
                selectedProduct,
                sync.statsMap
              )}
              hasExclusiveAccess={sync.hasExclusiveAccess}
              topCustomerEval={sync.topCustomerEval}
              onOpenAuth={() => {
                setSelectedProduct(null);
                handleOpenAuthModal('OVERVIEW');
              }}
              onToggleLike={handleToggleLike}
              displayCurrency={displayCurrency}
              usdToEtbRate={sync.usdToEtbRate}
              disableEscape={isCartOpen || isTrackOrderOpen}
            />
          )}

          {hasOpenedCart && (
            <CartDrawer
              isOpen={isCartOpen}
              onClose={() => setIsCartOpen(false)}
              activeShop={sync.activeShop}
              shopsLoaded={sync.shopsLoaded}
              products={sync.allClothes}
              bag={bagManager.bag}
              authUser={sync.authUser}
              statsMap={sync.statsMap}
              hasExclusiveAccess={sync.hasExclusiveAccess}
              ordersCount={sync.mergedUserOrders.length}
              displayCurrency={displayCurrency}
              usdToEtbRate={sync.usdToEtbRate}
              onOpenAuth={() => handleOpenAuthModal('OVERVIEW')}
              onOpenOrderHistory={() => handleOpenAuthModal('ORDERS')}
              onTrackOrder={(orderNumber, verificationCode) =>
                handleOpenTrackOrder(orderNumber, verificationCode)
              }
              onOrderRecorded={handleOrderRecorded}
              onUpdateQuantity={bagManager.handleUpdateQuantity}
              onRemoveItem={bagManager.handleRemoveItem}
              onClearBag={bagManager.handleClearBag}
              onExploreClothes={() => setIsExploreOpen(true)}
              onSelectProduct={setSelectedProduct}
            />
          )}

          {isTrackOrderOpen && (
            <OrderTrackingModal
              isOpen={isTrackOrderOpen}
              onClose={() => setIsTrackOrderOpen(false)}
              orders={sync.mergedUserOrders}
              isSignedIn={Boolean(sync.authUser)}
              displayCurrency={displayCurrency}
              usdToEtbRate={sync.usdToEtbRate}
              onOpenAuth={() => {
                setIsTrackOrderOpen(false);
                handleOpenAuthModal('OVERVIEW');
              }}
              initialOrderNumber={trackOrderPrefill.orderNumber}
              initialVerificationCode={trackOrderPrefill.verificationCode}
            />
          )}

          {isPrivacyOpen && (
            <PrivacyPolicyModal
              isOpen={isPrivacyOpen}
              onClose={() => setIsPrivacyOpen(false)}
              isSignedIn={Boolean(sync.authUser && sync.isVerifiedMember)}
              onOpenAccountDeletion={() => {
                setIsPrivacyOpen(false);
                handleOpenAuthModal('OVERVIEW');
              }}
            />
          )}

          {pendingInviteToken && (
            <TeamInviteAcceptModal
              inviteToken={pendingInviteToken}
              onClose={() => {
                setPendingInviteToken(null);
                if (typeof window !== 'undefined') {
                  const url = new URL(window.location.href);
                  if (url.searchParams.has('invite')) {
                    url.searchParams.delete('invite');
                    window.history.replaceState(
                      {},
                      '',
                      url.pathname + (url.search ? url.search : '') + url.hash
                    );
                  }
                }
              }}
              onRefreshUser={sync.handleRefreshAuthUser}
              onOpenAuthSignIn={() => handleOpenAuthModal('OVERVIEW')}
              onOpenStudio={() => setIsAdminOpen(true)}
            />
          )}
        </Suspense>

        <BagToast
          toast={isCartOpen ? null : bagManager.bagToast}
          onDismiss={() => bagManager.setBagToast(null)}
          onOpenCart={() => {
            bagManager.setBagToast(null);
            setIsCartOpen(true);
          }}
        />

        <FlyToBagLayer
          items={bagManager.flyingItems}
          onFlightComplete={bagManager.handleFlightComplete}
        />
      </div>
    </MotionConfig>
  );
}
