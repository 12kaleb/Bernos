import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  ArrowRight,
  BarChart3,
  Check,
  CheckSquare,
  Copy,
  Crown,
  Download,
  ExternalLink,
  Heart,
  Layers,
  Lock,
  Mail,
  MapPin,
  Minus,
  Package,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Square,
  Store,
  Trash2,
  Truck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  FIT_SLOT_CATEGORIES,
  type FitPreset,
  type FitProfile,
  type FitSlotCategory,
  type GarmentSilhouette,
  type LookbookEntry,
  type ProductItem,
} from '../data/collection';
import { AdminDispatchTab } from './AdminDispatchTab';
import { AdminShopLocationsTab } from './AdminShopLocationsTab';
import { AdminStyledFitsTab } from './AdminStyledFitsTab';
import { OrderQrScannerModal } from './OrderQrScannerModal';
import {
  DEFAULT_SHOP_LOCATION,
  DEFAULT_SHOP_LOCATIONS,
  type ShopLocation,
} from '../data/shops';
import type {
  RemoteFitPreset,
  StyledFitUpdatePayload,
  StyledFitWritePayload,
} from '../utils/styledFits';
import { auth, googleProvider } from '../firebase';
import {
  ADMIN_EMAIL,
  ALLOWED_CLOTH_SIZES,
  buildClothDocumentPayload,
  buildClothUpdatePayload,
  CLOTH_SILHOUETTES_BY_CATEGORY,
  generateNextSku,
  isAdminEmail,
  isValidImageSource,
  MAX_CLOTH_IMAGE_URL_LENGTH,
  productToClothFormInput,
  sumSizeStockMap,
  validateNewClothInput,
  type ClothDocumentUpdatePayload,
  type ClothDocumentWritePayload,
  type NewClothFormErrors,
  type NewClothFormInput,
  type RemoteProductItem,
} from '../utils/adminCatalog';
import {
  buildTeamMemberPayload,
  computeStorefrontSummary,
  DEFAULT_BRANCH_ID,
  DEFAULT_BRANCH_NAME,
  findLocalGuestOrderByCode,
  findOrderByVerificationCode,
  formatOrderStatusLabel,
  getEffectiveSizeStockMap,
  normalizeBranchId,
  normalizeVerificationCode,
  ORDER_STATUS_OPTIONS,
  orderMatchesBranch,
  resolveBranchShortLabel,
  updateLocalGuestOrderStatus,
  validateTeamMemberInput,
  type NewTeamMemberInput,
  type OrderRecordSummary,
  type OrderStatus,
  type ProductStatsRecord,
  type TeamMemberFormErrors,
  type TeamMemberRecord,
  type TeamMemberRole,
  type TeamMemberStatus,
  type TeamMemberWritePayload,
} from '../utils/adminOperations';
import {
  createTeamInviteOnBackend,
  downloadOrdersCsvFromBackend,
  fetchBackendAuditLogs,
  fetchTeamInvitesFromBackend,
  revokeTeamInvitesOnBackend,
  uploadImageToBackend,
  type BackendAuditEntry,
  type BackendCreateInviteResponse,
  type BackendTeamInviteSummary,
} from '../utils/backendApi';
import { formatTeamInviteMessage } from '../utils/passwordPolicy';
import { formatCurrency } from '../utils/catalog';
import {
  buildTopCustomerLeaderboard,
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
  type ExclusiveWaitlistEntry,
  type WaitlistStatus,
} from '../utils/exclusiveWaitlist';
import {
  MAX_CATALOG_IMAGE_DATA_LENGTH,
  MAX_CATALOG_IMAGE_DIMENSION,
  readImportedImageFileAsDataUrl,
} from '../utils/imageImport';
import {
  buildGoogleMapsPinUrl,
  formatCoordinatesShort,
} from '../utils/mapboxDelivery';
import {
  filterAdminOrders,
  getNextOrderStatusAction,
  getOrderWorkflowStepIndex,
  getOrderWorkflowSteps,
  summarizeOrderPipelineCounts,
  type AdminOrderFulfillmentFilter,
  type AdminOrderStatusFilter,
} from '../utils/orderManagement';
import { formatShortTimestamp } from '../utils/reviews';
import {
  getStudioRoleCapabilities,
  resolveStudioActiveTab,
  type StudioWorkspaceTab,
} from '../utils/rolePermissions';

export type AdminStudioTab = StudioWorkspaceTab;

interface AdminClothModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  isTeamAuthorized: boolean;
  isAdminManager: boolean;
  isRootAdmin?: boolean;
  teamMembership: TeamMemberRecord | null;
  allProducts: ProductItem[];
  remoteProducts: RemoteProductItem[];
  styledFits: FitPreset[];
  remoteStyledFits: RemoteFitPreset[];
  lookbookFrames?: LookbookEntry[];
  deletedDefaultLookbookIds?: string[];
  statsMap: Record<string, ProductStatsRecord>;
  unsyncedLikedIds: Set<string>;
  teamMembers: TeamMemberRecord[];
  orders: OrderRecordSummary[];
  waitlistEntries: ExclusiveWaitlistEntry[];
  onCreateCloth: (payload: ClothDocumentWritePayload) => Promise<void>;
  onUpdateCloth?: (
    clothId: string,
    payload: ClothDocumentUpdatePayload,
    clearSizeStock?: boolean
  ) => Promise<void>;
  onDeleteCloth: (clothId: string) => Promise<void>;
  onCreateStyledFit: (payload: StyledFitWritePayload) => Promise<void>;
  onUpdateStyledFit?: (
    fitId: string,
    payload: StyledFitUpdatePayload,
    clearImage?: boolean
  ) => Promise<void>;
  onDeleteStyledFit: (fitId: string) => Promise<void>;
  onPreviewStyledFit: (preset: FitPreset) => void;
  onUpdateStock: (product: ProductItem, nextStock: number) => Promise<void>;
  onUpdateSizeStock?: (
    product: ProductItem,
    nextSizeStock: Record<string, number>
  ) => Promise<void>;
  onAddTeamMember: (payload: TeamMemberWritePayload) => Promise<void>;
  onUpdateTeamMember: (
    memberId: string,
    patch: {
      role?: TeamMemberRole;
      status?: TeamMemberStatus;
      branchId?: string;
      branchName?: string;
    }
  ) => Promise<void>;
  onRemoveTeamMember: (memberId: string) => Promise<void>;
  onUpdateOrderStatus: (orderId: string, status: OrderStatus) => Promise<void>;
  onCancelOrder?: (order: OrderRecordSummary) => Promise<void>;
  onRefreshLookbook?: () => Promise<void>;
  onUpdateWaitlistStatus: (
    userId: string,
    status: WaitlistStatus
  ) => Promise<void>;
  onInviteAllWaiting: () => Promise<number>;
  onLookupOrderByCode?: (code: string) => Promise<OrderRecordSummary | null>;
  shops?: ShopLocation[];
  activeShop?: ShopLocation;
  onSelectActiveShop?: (shopId: string) => Promise<void>;
  onSaveCustomShop?: (input: {
    id?: string;
    name: string;
    shortLabel?: string;
    address: string;
    city: string;
    country: string;
    postalCode?: string;
    phoneHint?: string;
    coordinates: { lng: number; lat: number };
    setActive?: boolean;
  }) => Promise<void>;
  onDeleteCustomShop?: (shopId: string) => Promise<void>;
  deletedDefaultShopIds?: string[];
  onRestoreDefaultShops?: () => Promise<void>;
  onSelectProduct: (product: ProductItem) => void;
  onOpenArchive: () => void;
  disableEscape?: boolean;
}

const FIT_PROFILES: FitProfile[] = ['REGULAR', 'RELAXED', 'BOXY', 'OVERSIZED'];

function createInitialForm(
  products: ProductItem[],
  category: FitSlotCategory = 'OUTERWEAR'
): NewClothFormInput {
  const defaultSilhouette = CLOTH_SILHOUETTES_BY_CATEGORY[category][0];

  return {
    name: '',
    sku: generateNextSku(products),
    priceAmount: '',
    stockAmount: '25',
    category,
    sizes: category === 'BOTTOMS' ? ['28', '30', '32', '34'] : ['S', 'M', 'L', 'XL'],
    colorway: '',
    specs: '',
    fabric: '',
    fit: '',
    fitProfile: 'BOXY',
    image: '',
    description: '',
    craftDetailsText: '',
    modelNote: '',
    care: '',
    silhouette: defaultSilhouette,
    isExclusive: false,
  };
}

function getFriendlyAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in window was closed before completing.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Popup blocked by browser. Allow popups and try again.';
  }
  return 'Could not authenticate with Google right now. Please try again.';
}

export function AdminClothModal({
  isOpen,
  onClose,
  user,
  isTeamAuthorized,
  isAdminManager,
  isRootAdmin,
  teamMembership,
  allProducts,
  remoteProducts,
  styledFits,
  remoteStyledFits,
  lookbookFrames = [],
  statsMap,
  unsyncedLikedIds,
  teamMembers,
  orders,
  waitlistEntries,
  onCreateCloth,
  onUpdateCloth,
  onDeleteCloth,
  onCreateStyledFit,
  onUpdateStyledFit,
  onDeleteStyledFit,
  onPreviewStyledFit,
  onUpdateStock,
  onUpdateSizeStock,
  onAddTeamMember,
  onUpdateTeamMember,
  onRemoveTeamMember,
  onUpdateOrderStatus,
  onCancelOrder,
  onRefreshLookbook,
  onUpdateWaitlistStatus,
  onInviteAllWaiting,
  onLookupOrderByCode,
  shops = DEFAULT_SHOP_LOCATIONS,
  activeShop = DEFAULT_SHOP_LOCATION,
  onSelectActiveShop,
  onSaveCustomShop,
  onDeleteCustomShop,
  deletedDefaultShopIds = [],
  onRestoreDefaultShops,
  onSelectProduct,
  onOpenArchive,
  disableEscape = false,
}: AdminClothModalProps) {
  const resolvedIsRootAdmin = isRootAdmin ?? isAdminEmail(user?.email);
  const callerBranchId = resolvedIsRootAdmin
    ? 'ALL'
    : normalizeBranchId(teamMembership?.branchId);
  const callerBranchName = resolvedIsRootAdmin
    ? 'ALL BRANCHES'
    : teamMembership?.branchName ||
      resolveBranchShortLabel(callerBranchId, shops);
  const roleCaps = getStudioRoleCapabilities(isAdminManager, isTeamAuthorized, {
    isRootAdmin: resolvedIsRootAdmin,
    branchId: callerBranchId,
    branchName: callerBranchName,
  });
  const [selectedBranchFilter, setSelectedBranchFilter] =
    useState<string>('ALL');
  const activeBranchFilter = roleCaps.canViewAllBranches
    ? selectedBranchFilter
    : roleCaps.branchId;
  const [activeTab, setActiveTab] = useState<AdminStudioTab>(roleCaps.defaultTab);
  const [editingCloth, setEditingCloth] = useState<RemoteProductItem | null>(
    null
  );
  const [useSizeStock, setUseSizeStock] = useState(false);
  const [form, setForm] = useState<NewClothFormInput>(() =>
    createInitialForm(allProducts)
  );
  const [errors, setErrors] = useState<NewClothFormErrors>({});
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [lastPublishedName, setLastPublishedName] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewImageError, setPreviewImageError] = useState(false);
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const [imageImportBusy, setImageImportBusy] = useState(false);
  const [isImageDragOver, setIsImageDragOver] = useState(false);
  const [imageImportError, setImageImportError] = useState<string | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const galleryFileInputRef = useRef<HTMLInputElement>(null);
  const [galleryUploadBusy, setGalleryUploadBusy] = useState(false);
  const [galleryUrlDraft, setGalleryUrlDraft] = useState('');
  const [galleryError, setGalleryError] = useState<string | null>(null);

  // Inventory stock inline edit state
  const [updatingStockId, setUpdatingStockId] = useState<string | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [recordsNotice, setRecordsNotice] = useState<string | null>(null);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<BackendAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  // Verification code lookup state
  const [codeInput, setCodeInput] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupAttemptedCode, setLookupAttemptedCode] = useState<string | null>(
    null
  );
  const [matchedLookupOrder, setMatchedLookupOrder] =
    useState<OrderRecordSummary | null>(null);

  // Customer Orders pipeline & QR scanner state
  const [orderStatusFilter, setOrderStatusFilter] =
    useState<AdminOrderStatusFilter>('ALL');
  const [orderFulfillmentFilter, setOrderFulfillmentFilter] =
    useState<AdminOrderFulfillmentFilter>('ALL');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [bulkUpdatingOrders, setBulkUpdatingOrders] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrScannerTargetOrder, setQrScannerTargetOrder] =
    useState<OrderRecordSummary | null>(null);

  // Team member invite form state
  const defaultInviteBranchId = resolvedIsRootAdmin
    ? activeShop?.id || shops[0]?.id || DEFAULT_BRANCH_ID
    : callerBranchId;
  const defaultInviteBranchName = resolvedIsRootAdmin
    ? resolveBranchShortLabel(defaultInviteBranchId, shops)
    : callerBranchName;
  const [teamForm, setTeamForm] = useState<NewTeamMemberInput>({
    name: '',
    email: '',
    role: 'TEAM',
    branchId: defaultInviteBranchId,
    branchName: defaultInviteBranchName,
  });
  const [teamErrors, setTeamErrors] = useState<TeamMemberFormErrors>({});
  const [teamSubmitting, setTeamSubmitting] = useState(false);
  const [teamActionId, setTeamActionId] = useState<string | null>(null);
  const [teamSuccessMsg, setTeamSuccessMsg] = useState<string | null>(null);
  const [teamActionError, setTeamActionError] = useState<string | null>(null);
  const [teamInvites, setTeamInvites] = useState<BackendTeamInviteSummary[]>([]);
  const [issuedInvite, setIssuedInvite] = useState<
    (BackendCreateInviteResponse & {
      name: string;
      email: string;
      role: TeamMemberRole;
      branchId?: string;
      branchName?: string;
    }) | null
  >(null);
  const [inviteCopiedType, setInviteCopiedType] = useState<'LINK' | 'MESSAGE' | null>(null);

  // Exclusive waitlist operations state
  const [updatingWaitlistUid, setUpdatingWaitlistUid] = useState<string | null>(
    null
  );
  const [copiedWaitlistUid, setCopiedWaitlistUid] = useState<string | null>(
    null
  );
  const [invitingAllWaitlist, setInvitingAllWaitlist] = useState(false);
  const [waitlistNotice, setWaitlistNotice] = useState<string | null>(null);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);

  const loadAuditLogs = async (branchOverride?: string) => {
    setAuditLoading(true);
    try {
      const targetBranch = branchOverride ?? activeBranchFilter;
      const logs = await fetchBackendAuditLogs(targetBranch);
      setAuditLogs(logs);
    } catch {
      // Optional backend audit log
    } finally {
      setAuditLoading(false);
    }
  };

  const loadTeamInvites = async () => {
    if (!isAdminManager) return;
    try {
      const invites = await fetchTeamInvitesFromBackend();
      setTeamInvites(invites);
    } catch {
      // Optional invite status lookup
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab((prev) =>
      resolveStudioActiveTab(prev, isAdminManager, isTeamAuthorized, {
        isRootAdmin: resolvedIsRootAdmin,
        branchId: callerBranchId,
        branchName: callerBranchName,
      })
    );
  }, [
    isOpen,
    isAdminManager,
    isTeamAuthorized,
    resolvedIsRootAdmin,
    callerBranchId,
    callerBranchName,
  ]);

  useEffect(() => {
    if (roleCaps.canManageBranchAdmins) return;
    setTeamForm((prev) => {
      if (
        prev.role === 'TEAM' &&
        prev.branchId === callerBranchId &&
        prev.branchName === callerBranchName
      ) {
        return prev;
      }
      return {
        ...prev,
        role: 'TEAM',
        branchId: callerBranchId,
        branchName: callerBranchName,
      };
    });
  }, [roleCaps.canManageBranchAdmins, callerBranchId, callerBranchName]);

  useEffect(() => {
    if (isOpen && roleCaps.canViewAuditLogs && activeTab === 'RECORDS') {
      void loadAuditLogs(activeBranchFilter);
    }
    if (isOpen && isAdminManager && activeTab === 'TEAM') {
      void loadTeamInvites();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, roleCaps.canViewAuditLogs, isAdminManager, activeTab, activeBranchFilter]);

  useEffect(() => {
    if (!isOpen) {
      setAuthError(null);
      setPublishError(null);
      setTeamActionError(null);
      setTeamSuccessMsg(null);
      setIssuedInvite(null);
      setInviteCopiedType(null);
      setWaitlistNotice(null);
      setWaitlistError(null);
      return;
    }
    setForm((prev) => ({
      ...prev,
      sku: prev.sku?.trim() ? prev.sku : generateNextSku(allProducts),
    }));
  }, [isOpen, allProducts]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disableEscape && !qrScannerOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, disableEscape, qrScannerOpen]);

  useEffect(() => {
    setPreviewImageError(false);
  }, [form.image]);

  if (!isOpen) return null;

  const branchScopedOrders =
    activeBranchFilter === 'ALL'
      ? orders
      : orders.filter((order) =>
          orderMatchesBranch(order.branchId, activeBranchFilter)
        );
  const branchScopedTeam =
    activeBranchFilter === 'ALL'
      ? teamMembers
      : teamMembers.filter((member) =>
          orderMatchesBranch(member.branchId, activeBranchFilter)
        );

  const summary = computeStorefrontSummary({
    products: allProducts,
    statsMap,
    orders: branchScopedOrders,
    teamMembers: branchScopedTeam,
    unsyncedLikedIds,
  });

  const handleGoogleSignIn = async () => {
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      setAuthError(getFriendlyAuthError(error));
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      await signOut(auth);
    } catch {
      setAuthError('Could not sign out right now.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleCategoryChange = (nextCategory: FitSlotCategory) => {
    const allowedSilhouettes = CLOTH_SILHOUETTES_BY_CATEGORY[nextCategory];

    setForm((prev) => {
      const currentIsDefaultSizes =
        prev.sizes.join(',') === 'S,M,L,XL' ||
        prev.sizes.join(',') === '28,30,32,34';
      const nextSizes = currentIsDefaultSizes
        ? nextCategory === 'BOTTOMS'
          ? ['28', '30', '32', '34']
          : ['S', 'M', 'L', 'XL']
        : prev.sizes;

      return {
        ...prev,
        category: nextCategory,
        sizes: nextSizes,
        silhouette: allowedSilhouettes[0],
      };
    });
  };

  const handleToggleSize = (size: string) => {
    setForm((prev) => {
      const exists = prev.sizes.includes(size);
      const nextSizes = exists
        ? prev.sizes.filter((item) => item !== size)
        : [...prev.sizes, size].slice(0, 6);

      if (!useSizeStock) {
        return { ...prev, sizes: nextSizes };
      }

      const nextMap: Record<string, number> = {};
      for (const s of nextSizes) {
        nextMap[s] = prev.sizeStock?.[s] ?? 5;
      }
      return {
        ...prev,
        sizes: nextSizes,
        sizeStock: nextMap,
        stockAmount: String(sumSizeStockMap(nextMap)),
      };
    });
    if (errors.sizes) {
      setErrors((prev) => ({ ...prev, sizes: undefined }));
    }
  };

  const handleToggleUseSizeStock = () => {
    setUseSizeStock((prevEnabled) => {
      const nextEnabled = !prevEnabled;
      setForm((prevForm) => {
        if (!nextEnabled) {
          return { ...prevForm, sizeStock: undefined };
        }
        const totalStock = Math.max(
          0,
          Math.round(Number(prevForm.stockAmount || '25') || 0)
        );
        const count = Math.max(1, prevForm.sizes.length);
        const perSizeBase = Math.floor(totalStock / count);
        let remainder = totalStock - perSizeBase * count;
        const seeded: Record<string, number> = {};
        for (const sz of prevForm.sizes) {
          const existingVal = prevForm.sizeStock?.[sz];
          if (typeof existingVal === 'number') {
            seeded[sz] = existingVal;
          } else {
            seeded[sz] = perSizeBase + (remainder > 0 ? 1 : 0);
            if (remainder > 0) remainder -= 1;
          }
        }
        return {
          ...prevForm,
          sizeStock: seeded,
          stockAmount: String(sumSizeStockMap(seeded)),
        };
      });
      setErrors((prevErr) => ({ ...prevErr, sizeStock: undefined }));
      return nextEnabled;
    });
  };

  const handleSizeStockInputChange = (size: string, rawValue: string) => {
    const parsed = rawValue.trim() === '' ? 0 : Math.round(Number(rawValue));
    const bounded = Number.isFinite(parsed)
      ? Math.max(0, Math.min(100000, parsed))
      : 0;
    setForm((prev) => {
      const nextMap: Record<string, number> = { ...(prev.sizeStock ?? {}) };
      for (const s of prev.sizes) {
        if (nextMap[s] === undefined) nextMap[s] = 0;
      }
      nextMap[size] = bounded;
      return {
        ...prev,
        sizeStock: nextMap,
        stockAmount: String(sumSizeStockMap(nextMap)),
      };
    });
    if (errors.sizeStock) {
      setErrors((prev) => ({ ...prev, sizeStock: undefined }));
    }
  };

  const handleStartEditCloth = (item: RemoteProductItem) => {
    const stats = statsMap[item.id];
    const hasPerSize = Boolean(stats?.sizeStock || item.sizeStock);
    setEditingCloth(item);
    setUseSizeStock(hasPerSize);
    setForm(
      productToClothFormInput(item, stats?.sizeStock, stats?.stockOverride)
    );
    setErrors({});
    setPublishError(null);
    setLastPublishedName(null);
    setImportedFileName(null);
    setImageImportError(null);
  };

  const handleCancelEditCloth = () => {
    setEditingCloth(null);
    setUseSizeStock(false);
    setForm(createInitialForm(allProducts));
    setErrors({});
    setPublishError(null);
    setImportedFileName(null);
    setImageImportError(null);
  };

  const handleFieldChange = <K extends keyof NewClothFormInput>(
    field: K,
    value: NewClothFormInput[K]
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field in errors) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (lastPublishedName) {
      setLastPublishedName(null);
    }
    if (publishError) {
      setPublishError(null);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !roleCaps.canManageCatalog) return;

    const preparedForm: NewClothFormInput = useSizeStock
      ? form
      : { ...form, sizeStock: undefined };

    const validation = validateNewClothInput(preparedForm);
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    setPublishing(true);
    setPublishError(null);
    try {
      if (editingCloth && onUpdateCloth) {
        const updatePayload = buildClothUpdatePayload(editingCloth, preparedForm);
        const hadSizeStock = Boolean(
          editingCloth.sizeStock || statsMap[editingCloth.id]?.sizeStock
        );
        const clearSizeStock = hadSizeStock && !useSizeStock;
        await onUpdateCloth(editingCloth.id, updatePayload, clearSizeStock);
        setLastPublishedName(`${updatePayload.name} (UPDATED)`);
        setEditingCloth(null);
        setUseSizeStock(false);
        setErrors({});
        setImportedFileName(null);
        setImageImportError(null);
        setForm(createInitialForm(allProducts, updatePayload.category));
      } else {
        const payload = buildClothDocumentPayload(
          preparedForm,
          user.uid,
          allProducts
        );
        await onCreateCloth(payload);
        setLastPublishedName(payload.name);
        setErrors({});
        setImportedFileName(null);
        setImageImportError(null);
        const refreshedProducts = [
          ...allProducts,
          { ...payload, sizes: payload.sizes },
        ];
        setUseSizeStock(false);
        setForm(createInitialForm(refreshedProducts, form.category));
      }
    } catch {
      setPublishError(
        'Could not save garment to Firestore. Confirm team access and try again.'
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleImportImageFile = async (file: File) => {
    setImageImportError(null);
    setImageImportBusy(true);
    try {
      const dataUrl = await readImportedImageFileAsDataUrl(file, {
        maxDimension: MAX_CATALOG_IMAGE_DIMENSION,
        maxLength: MAX_CATALOG_IMAGE_DATA_LENGTH,
      });
      handleFieldChange('image', dataUrl);
      setImportedFileName(file.name);
    } catch (error) {
      setImageImportError(
        error instanceof Error ? error.message : 'Could not import image.'
      );
    } finally {
      setImageImportBusy(false);
    }
  };

  const handleImageFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void handleImportImageFile(file);
    }
  };

  const handleImageDragOver = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!isImageDragOver) {
      setIsImageDragOver(true);
    }
  };

  const handleImageDragLeave = () => {
    setIsImageDragOver(false);
  };

  const handleImageDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setIsImageDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleImportImageFile(file);
    }
  };

  const handleClearImportedImage = () => {
    handleFieldChange('image', '');
    setImportedFileName(null);
    setImageImportError(null);
  };

  const handleGalleryFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if ((form.galleryImages?.length ?? 0) >= 6) {
      setGalleryError('Maximum of 6 extra gallery photos per garment.');
      return;
    }
    setGalleryUploadBusy(true);
    setGalleryError(null);
    try {
      const dataUrl = await readImportedImageFileAsDataUrl(file, {
        maxDimension: MAX_CATALOG_IMAGE_DIMENSION,
        maxLength: MAX_CATALOG_IMAGE_DATA_LENGTH,
      });
      const uploaded = await uploadImageToBackend(dataUrl);
      setForm((prev) => ({
        ...prev,
        galleryImages: [...(prev.galleryImages ?? []), uploaded.url].slice(0, 6),
      }));
    } catch (err) {
      setGalleryError(
        err instanceof Error
          ? err.message
          : 'Could not upload gallery photo to server.'
      );
    } finally {
      setGalleryUploadBusy(false);
    }
  };

  const handleAddGalleryUrl = () => {
    const candidate = galleryUrlDraft.trim();
    if (!candidate) return;
    if ((form.galleryImages?.length ?? 0) >= 6) {
      setGalleryError('Maximum of 6 extra gallery photos per garment.');
      return;
    }
    if (
      candidate.startsWith('data:') ||
      candidate.length > MAX_CLOTH_IMAGE_URL_LENGTH ||
      !isValidImageSource(candidate)
    ) {
      setGalleryError(
        'Enter an https:// or /images/... path (500 chars max), or upload a file directly.'
      );
      return;
    }
    if (candidate === form.image.trim() || form.galleryImages?.includes(candidate)) {
      setGalleryError('That angle photo is already added.');
      return;
    }
    setGalleryError(null);
    setGalleryUrlDraft('');
    setForm((prev) => ({
      ...prev,
      galleryImages: [...(prev.galleryImages ?? []), candidate].slice(0, 6),
    }));
  };

  const handleRemoveGalleryImage = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      galleryImages: (prev.galleryImages ?? []).filter((_, i) => i !== idx),
    }));
  };

  const handleDelete = async (item: RemoteProductItem) => {
    if (!roleCaps.canManageCatalog) return;
    setDeletingId(item.id);
    setPublishError(null);
    try {
      await onDeleteCloth(item.id);
      if (editingCloth?.id === item.id) {
        handleCancelEditCloth();
      }
    } catch {
      setPublishError(`Could not remove ${item.name}. Please try again.`);
    } finally {
      setDeletingId(null);
    }
  };

  const handleAdjustStock = async (product: ProductItem, nextStock: number) => {
    setUpdatingStockId(product.id);
    setPublishError(null);
    try {
      await onUpdateStock(product, Math.max(0, Math.min(100000, nextStock)));
    } catch {
      setPublishError(`Could not update stock for ${product.name}.`);
    } finally {
      setUpdatingStockId(null);
    }
  };

  const handleAdjustSizeStock = async (
    product: ProductItem,
    size: string,
    nextSizeQty: number
  ) => {
    if (!onUpdateSizeStock) return;
    const currentMap = getEffectiveSizeStockMap(product, statsMap) ?? {};
    const nextMap: Record<string, number> = {};
    for (const s of product.sizes) {
      nextMap[s] = currentMap[s] ?? 0;
    }
    nextMap[size] = Math.max(0, Math.min(100000, nextSizeQty));
    setUpdatingStockId(product.id);
    setPublishError(null);
    try {
      await onUpdateSizeStock(product, nextMap);
    } catch {
      setPublishError(`Could not update size ${size} stock for ${product.name}.`);
    } finally {
      setUpdatingStockId(null);
    }
  };

  const handleSplitStockBySize = async (
    product: ProductItem,
    totalStock: number
  ) => {
    if (!onUpdateSizeStock || product.sizes.length === 0) return;
    const base = Math.floor(totalStock / product.sizes.length);
    let rem = totalStock - base * product.sizes.length;
    const splitMap: Record<string, number> = {};
    for (const sz of product.sizes) {
      splitMap[sz] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
    }
    setUpdatingStockId(product.id);
    setPublishError(null);
    try {
      await onUpdateSizeStock(product, splitMap);
    } catch {
      setPublishError(`Could not split per-size stock for ${product.name}.`);
    } finally {
      setUpdatingStockId(null);
    }
  };

  const canManageMemberRow = (member: TeamMemberRecord): boolean => {
    if (!isAdminManager) return false;
    if (roleCaps.canManageBranchAdmins) return true;
    return (
      member.role === 'TEAM' &&
      orderMatchesBranch(member.branchId, callerBranchId)
    );
  };

  const handleCopyIssuedInvite = async (mode: 'LINK' | 'MESSAGE') => {
    if (!issuedInvite) return;
    const inviteBranchLabel =
      issuedInvite.branchName ||
      resolveBranchShortLabel(issuedInvite.branchId, shops);
    const textToCopy =
      mode === 'LINK'
        ? issuedInvite.inviteUrl
        : formatTeamInviteMessage({
            name: issuedInvite.name,
            email: issuedInvite.email,
            role: issuedInvite.role,
            branchName: inviteBranchLabel,
            inviteUrl: issuedInvite.inviteUrl,
          });
    try {
      await navigator.clipboard.writeText(textToCopy);
      setInviteCopiedType(mode);
      window.setTimeout(() => {
        setInviteCopiedType((prev) => (prev === mode ? null : prev));
      }, 2200);
    } catch {
      setTeamActionError('Could not copy to clipboard. Copy the link directly from the field.');
    }
  };

  const handleTeamSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !isAdminManager) return;

    const effectiveRole: TeamMemberRole = roleCaps.canManageBranchAdmins
      ? teamForm.role === 'ADMIN'
        ? 'ADMIN'
        : 'TEAM'
      : 'TEAM';
    const effectiveBranchId = roleCaps.canManageBranchAdmins
      ? normalizeBranchId(teamForm.branchId || defaultInviteBranchId)
      : callerBranchId;
    const matchedShop = shops.find((s) => s.id === effectiveBranchId);
    const effectiveBranchName =
      matchedShop?.name ||
      resolveBranchShortLabel(effectiveBranchId, shops) ||
      DEFAULT_BRANCH_NAME;

    const submissionInput: NewTeamMemberInput = {
      name: teamForm.name,
      email: teamForm.email,
      role: effectiveRole,
      branchId: effectiveBranchId,
      branchName: effectiveBranchName,
    };

    const validation = validateTeamMemberInput(submissionInput);
    if (!validation.isValid) {
      setTeamErrors(validation.errors);
      return;
    }

    setTeamSubmitting(true);
    setTeamActionError(null);
    setTeamSuccessMsg(null);
    setIssuedInvite(null);
    try {
      const payload = buildTeamMemberPayload(
        submissionInput,
        user.uid,
        user.email || ADMIN_EMAIL
      );
      await onAddTeamMember(payload);
      const inviteResponse = await createTeamInviteOnBackend({
        email: payload.email,
        name: payload.name,
        role: payload.role,
        branchId: payload.branchId,
        branchName: payload.branchName,
      });
      setIssuedInvite({
        ...inviteResponse,
        name: payload.name,
        email: payload.email,
        role: payload.role,
        branchId: payload.branchId,
        branchName: payload.branchName,
      });
      const roleLabel =
        payload.role === 'ADMIN' ? 'BRANCH ADMIN' : 'BRANCH TEAM';
      setTeamSuccessMsg(
        `${payload.name.toUpperCase()} (${payload.email}) assigned as ${roleLabel} at ${effectiveBranchName.toUpperCase()}. ${inviteResponse.emailStatusMessage}`
      );
      setTeamForm({
        name: '',
        email: '',
        role: 'TEAM',
        branchId: defaultInviteBranchId,
        branchName: defaultInviteBranchName,
      });
      setTeamErrors({});
      void loadTeamInvites();
    } catch (err) {
      setTeamActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not save team member or generate invitation link. Confirm admin permissions and try again.'
      );
    } finally {
      setTeamSubmitting(false);
    }
  };

  const handleResendTeamInvite = async (member: TeamMemberRecord) => {
    if (!canManageMemberRow(member)) {
      setTeamActionError(
        'Branch Admins can only manage TEAM staff in their assigned branch.'
      );
      return;
    }
    const memberBranchId = normalizeBranchId(member.branchId);
    const memberBranchName =
      member.branchName || resolveBranchShortLabel(memberBranchId, shops);
    setTeamActionId(member.id);
    setTeamActionError(null);
    setTeamSuccessMsg(null);
    try {
      const inviteResponse = await createTeamInviteOnBackend({
        email: member.email,
        name: member.name,
        role: member.role,
        branchId: memberBranchId,
        branchName: memberBranchName,
      });
      setIssuedInvite({
        ...inviteResponse,
        name: member.name,
        email: member.email,
        role: member.role,
        branchId: memberBranchId,
        branchName: memberBranchName,
      });
      setTeamSuccessMsg(
        `Fresh invitation link issued for ${member.name.toUpperCase()} (${member.email}) · ${memberBranchName.toUpperCase()}. ${inviteResponse.emailStatusMessage}`
      );
      void loadTeamInvites();
    } catch (err) {
      setTeamActionError(
        err instanceof Error
          ? err.message
          : `Could not resend invitation link for ${member.name}.`
      );
    } finally {
      setTeamActionId(null);
    }
  };

  const handleToggleTeamStatus = async (member: TeamMemberRecord) => {
    if (!canManageMemberRow(member)) {
      setTeamActionError(
        'Only the Root Admin can pause or activate Branch Admins or staff in other branches.'
      );
      return;
    }
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      const nextStatus: TeamMemberStatus =
        member.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
      await onUpdateTeamMember(member.id, { status: nextStatus });
    } catch {
      setTeamActionError(`Could not update status for ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleChangeTeamRole = async (
    member: TeamMemberRecord,
    nextRole: TeamMemberRole
  ) => {
    if (!roleCaps.canManageBranchAdmins) {
      setTeamActionError('Only the Root Admin can assign or change Branch Admin roles.');
      return;
    }
    if (member.role === nextRole) return;
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      await onUpdateTeamMember(member.id, { role: nextRole });
    } catch {
      setTeamActionError(`Could not change role for ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleChangeTeamBranch = async (
    member: TeamMemberRecord,
    nextBranchIdRaw: string
  ) => {
    if (!roleCaps.canManageBranchAdmins) {
      setTeamActionError('Only the Root Admin can reassign branch locations.');
      return;
    }
    const nextBranchId = normalizeBranchId(nextBranchIdRaw);
    if (normalizeBranchId(member.branchId) === nextBranchId) return;
    const matchedShop = shops.find((s) => s.id === nextBranchId);
    const nextBranchName =
      matchedShop?.name || resolveBranchShortLabel(nextBranchId, shops);
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      await onUpdateTeamMember(member.id, {
        branchId: nextBranchId,
        branchName: nextBranchName,
      });
    } catch {
      setTeamActionError(`Could not change branch for ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleRemoveMember = async (member: TeamMemberRecord) => {
    if (!canManageMemberRow(member)) {
      setTeamActionError(
        'Only the Root Admin can remove Branch Admins or staff from other branches.'
      );
      return;
    }
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      await onRemoveTeamMember(member.id);
      await revokeTeamInvitesOnBackend(member.email).catch(() => {
        // Optional invite cleanup
      });
      setIssuedInvite((prev) =>
        prev && prev.email.toLowerCase() === member.email.toLowerCase() ? null : prev
      );
      void loadTeamInvites();
    } catch {
      setTeamActionError(`Could not remove ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleOrderStatusChange = async (
    orderId: string,
    status: OrderStatus,
    isLocalGuestPreview = false
  ) => {
    if (!roleCaps.canManageActiveOrderFulfillment) return;
    if (status === 'CANCELLED' && !roleCaps.canCancelAndRestockOrders) {
      setRecordsError('Cancelling and restocking orders is restricted to Admin accounts.');
      return;
    }
    setUpdatingOrderId(orderId);
    setRecordsError(null);
    try {
      if (isLocalGuestPreview) {
        updateLocalGuestOrderStatus(orderId, status);
      } else {
        await onUpdateOrderStatus(orderId, status);
      }
      setMatchedLookupOrder((prev) =>
        prev && prev.id === orderId ? { ...prev, status } : prev
      );
      if (roleCaps.canViewAuditLogs) {
        void loadAuditLogs();
      }
    } catch {
      setRecordsError('Could not update order status.');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleCancelAndRestockOrder = async (order: OrderRecordSummary) => {
    if (!onCancelOrder || !roleCaps.canCancelAndRestockOrders) return;
    setCancellingOrderId(order.id);
    setRecordsError(null);
    setRecordsNotice(null);
    try {
      await onCancelOrder(order);
      setMatchedLookupOrder((prev) =>
        prev && prev.id === order.id ? { ...prev, status: 'CANCELLED' } : prev
      );
      setRecordsNotice(
        `ORDER #${order.orderNumber} CANCELLED & INVENTORY RESTOCKED (${order.itemCount} PCS).`
      );
      if (roleCaps.canViewAuditLogs) {
        void loadAuditLogs();
      }
    } catch (err) {
      setRecordsError(
        err instanceof Error
          ? err.message
          : `Could not cancel & restock #${order.orderNumber}.`
      );
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleExportOrdersCsv = async () => {
    if (!roleCaps.canExportOrdersCsv) return;
    setExportingCsv(true);
    setRecordsError(null);
    try {
      await downloadOrdersCsvFromBackend(activeBranchFilter);
      setRecordsNotice('EXPORTED ORDERS CSV FROM BACKEND.');
    } catch (err) {
      setRecordsError(
        err instanceof Error ? err.message : 'Could not export CSV right now.'
      );
    } finally {
      setExportingCsv(false);
    }
  };

  const handleLookupVerificationCode = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const canonical = normalizeVerificationCode(codeInput);
    if (!canonical) {
      setLookupError('Enter a customer verification code (e.g. BRN-7K4M9P).');
      setMatchedLookupOrder(null);
      setLookupAttemptedCode(null);
      return;
    }

    setLookupError(null);
    setLookupAttemptedCode(canonical);

    const localMatch = findOrderByVerificationCode(branchScopedOrders, canonical);
    if (localMatch) {
      setMatchedLookupOrder(localMatch);
      return;
    }

    if (onLookupOrderByCode) {
      setLookupLoading(true);
      try {
        const remoteMatch = await onLookupOrderByCode(canonical);
        if (remoteMatch) {
          if (
            !roleCaps.canViewAllBranches &&
            !orderMatchesBranch(remoteMatch.branchId, callerBranchId)
          ) {
            setMatchedLookupOrder(null);
            setLookupError(
              `Order #${remoteMatch.orderNumber} belongs to ${remoteMatch.branchName || resolveBranchShortLabel(remoteMatch.branchId, shops)}. Only that branch or Root Admin can process it.`
            );
            return;
          }
          setMatchedLookupOrder(remoteMatch);
          return;
        }
      } catch {
        const fallbackGuest = findLocalGuestOrderByCode(canonical);
        if (
          fallbackGuest &&
          (roleCaps.canViewAllBranches ||
            orderMatchesBranch(fallbackGuest.branchId, callerBranchId))
        ) {
          setMatchedLookupOrder(fallbackGuest);
          return;
        }
        setMatchedLookupOrder(null);
        setLookupError(
          'Could not verify that code right now. Confirm active team permissions and try again.'
        );
        return;
      } finally {
        setLookupLoading(false);
      }
    }

    const guestPreviewMatch = findLocalGuestOrderByCode(canonical);
    if (
      guestPreviewMatch &&
      !roleCaps.canViewAllBranches &&
      !orderMatchesBranch(guestPreviewMatch.branchId, callerBranchId)
    ) {
      setMatchedLookupOrder(null);
      setLookupError(
        `Order #${guestPreviewMatch.orderNumber} belongs to ${guestPreviewMatch.branchName || resolveBranchShortLabel(guestPreviewMatch.branchId, shops)}.`
      );
      return;
    }
    setMatchedLookupOrder(guestPreviewMatch);
  };

  const handleClearVerificationLookup = () => {
    setCodeInput('');
    setMatchedLookupOrder(null);
    setLookupAttemptedCode(null);
    setLookupError(null);
  };

  const openQrScannerForOrder = (target?: OrderRecordSummary | null) => {
    setQrScannerTargetOrder(target ?? null);
    setQrScannerOpen(true);
  };

  const handleToggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((id) => id !== orderId)
        : [...prev, orderId]
    );
  };

  const handleBulkOrderStatusChange = async (
    nextStatus: OrderStatus,
    targetOrders: OrderRecordSummary[]
  ) => {
    if (targetOrders.length === 0) return;
    setBulkUpdatingOrders(true);
    setRecordsError(null);
    setRecordsNotice(null);
    let updatedCount = 0;
    try {
      for (const order of targetOrders) {
        if (order.status === nextStatus) continue;
        if (order.isLocalGuestPreview) {
          updateLocalGuestOrderStatus(order.id, nextStatus);
        } else {
          await onUpdateOrderStatus(order.id, nextStatus);
        }
        updatedCount += 1;
      }
      setSelectedOrderIds([]);
      if (updatedCount > 0) {
        setRecordsNotice(
          `UPDATED ${updatedCount} ORDER${updatedCount === 1 ? '' : 'S'} TO ${formatOrderStatusLabel(nextStatus)}.`
        );
        if (roleCaps.canViewAuditLogs) {
          void loadAuditLogs();
        }
      }
    } catch {
      setRecordsError('Could not update all selected orders.');
    } finally {
      setBulkUpdatingOrders(false);
    }
  };

  const handleToggleWaitlistStatus = async (entry: ExclusiveWaitlistEntry) => {
    const nextStatus: WaitlistStatus =
      entry.status === 'INVITED' ? 'WAITING' : 'INVITED';
    setUpdatingWaitlistUid(entry.userId);
    setWaitlistError(null);
    setWaitlistNotice(null);
    try {
      await onUpdateWaitlistStatus(entry.userId, nextStatus);
      setWaitlistNotice(
        `${entry.customerName.toUpperCase()} marked ${nextStatus}.`
      );
    } catch {
      setWaitlistError(
        `Could not update waitlist status for ${entry.customerName}.`
      );
    } finally {
      setUpdatingWaitlistUid(null);
    }
  };

  const handleInviteAllWaiting = async () => {
    if (invitingAllWaitlist) return;
    setInvitingAllWaitlist(true);
    setWaitlistError(null);
    setWaitlistNotice(null);
    try {
      const invitedCount = await onInviteAllWaiting();
      setWaitlistNotice(
        invitedCount > 0
          ? `NOTIFIED ${invitedCount} TOP CUSTOMER${invitedCount === 1 ? '' : 'S'} ON THE EXCLUSIVE WAITLIST.`
          : 'ALL TOP CUSTOMERS ON THE WAITLIST ARE ALREADY INVITED.'
      );
    } catch {
      setWaitlistError(
        'Could not batch-invite waitlist members. Confirm admin permissions and retry.'
      );
    } finally {
      setInvitingAllWaitlist(false);
    }
  };

  const buildWaitlistInviteMessage = (entry: ExclusiveWaitlistEntry) =>
    `Hi ${entry.customerName}, you are invited to Bernos Studio Exclusive Access (${entry.preferredCategory}, preferred size ${entry.preferredSize}). Sign in with your verified Google account at Bernos to unlock exclusive VIP pieces before general release.`;

  const buildWaitlistMailtoHref = (entry: ExclusiveWaitlistEntry) => {
    const subject = 'BERNOS VIP EXCLUSIVE DROP INVITE';
    const body = buildWaitlistInviteMessage(entry);
    return `mailto:${encodeURIComponent(entry.email)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
  };

  const handleCopyInviteNote = async (entry: ExclusiveWaitlistEntry) => {
    try {
      await navigator.clipboard.writeText(buildWaitlistInviteMessage(entry));
      setCopiedWaitlistUid(entry.userId);
      setWaitlistNotice(
        `COPIED VIP INVITE NOTE FOR ${entry.customerName.toUpperCase()}.`
      );
      window.setTimeout(() => {
        setCopiedWaitlistUid((prev) => (prev === entry.userId ? null : prev));
      }, 2000);
    } catch {
      setWaitlistError('Could not copy invite note to clipboard.');
    }
  };

  const exclusiveProducts = allProducts.filter((item) => item.isExclusive);
  const waitingVipCount = waitlistEntries.filter(
    (entry) => entry.status === 'WAITING'
  ).length;
  const topCustomerLeaderboard = buildTopCustomerLeaderboard(
    branchScopedOrders,
    waitlistEntries
  );

  const previewName = form.name.trim().toUpperCase() || 'NEW ARCHIVE PIECE';
  const previewPrice = form.priceAmount.trim()
    ? `$${Math.max(1, Math.round(Number(form.priceAmount.trim()) || 0))}`
    : '$0';
  const previewStock = form.stockAmount?.trim()
    ? Math.max(0, Math.round(Number(form.stockAmount.trim()) || 0))
    : 25;
  const previewSpecs =
    form.specs?.trim() ||
    (form.colorway.trim() || form.fabric.trim()
      ? `${form.colorway.trim() || 'Colorway'} / ${form.fabric.trim() || 'Fabric'}`
      : 'Washed heavyweight / Specs');

  const roleBadgeLabel = roleCaps.headerBadgeLabel;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-studio-heading"
      className="fixed inset-0 z-[65] bg-[#F1F0EA] text-[#101010] overflow-y-auto"
    >
      <div className="min-h-full w-full bg-[#F1F0EA] text-[#101010] flex flex-col">
        <div className="sticky top-0 z-20 bg-[#101010] text-[#F1F0EA] px-4 sm:px-8 py-3.5 sm:py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display font-black text-[16px] sm:text-[22px] tracking-[-0.04em] text-[#F1F0EA] whitespace-nowrap">
              BERNOS®
              <span className="hidden sm:inline"> / {roleCaps.workspaceTitle}</span>
            </span>
            {user && isTeamAuthorized && (
              <span className="hidden md:inline-flex items-center gap-1 bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] tracking-[0.04em] font-semibold">
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                <span>{roleBadgeLabel}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenArchive();
              }}
              className="border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-2.5 sm:px-3.5 py-1.5 sm:py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
            >
              VIEW ARCHIVE ({allProducts.length})
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${roleCaps.workspaceTitle.toLowerCase()}`}
              className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 sm:px-4 py-1.5 sm:py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>CLOSE</span>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!user ? (
          <div className="flex-1 flex items-center justify-center p-5 sm:p-8">
            <div className="w-full max-w-[540px] bg-[#E8E7E0] border border-[#101010] p-6 sm:p-8 flex flex-col gap-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 bg-[#101010] text-[#C1FF00] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                    ADMIN STUDIO &amp; TEAM PORTAL GATE
                  </p>
                  <h2
                    id="admin-studio-heading"
                    className="font-display font-black text-[24px] sm:text-[28px] tracking-[-0.03em] leading-[1.05] text-[#101010]"
                  >
                    ADMIN / TEAM SIGN-IN REQUIRED
                  </h2>
                </div>
              </div>

              <p className="font-body text-[13px] leading-[1.55] text-[#101010]/85">
                Sign in with an administrator Google account for full catalog, pricing, financial analytics, and team management — or with an authorized Bernos team email for customer QR verification, fulfillment dispatch, and SKU stock counts.
              </p>

              <div className="bg-[#F1F0EA] border border-[#101010]/20 px-4 py-3 font-body text-[12px] text-[#101010]/75">
                PRIMARY ADMIN EMAIL:{' '}
                <strong className="text-[#101010]">{ADMIN_EMAIL}</strong>
              </div>

              {authError && (
                <p
                  role="alert"
                  className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                >
                  {authError}
                </p>
              )}

              <button
                type="button"
                disabled={authSubmitting}
                onClick={handleGoogleSignIn}
                className="w-full bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
              >
                {authSubmitting
                  ? 'VERIFYING GOOGLE...'
                  : 'SIGN IN AS ADMIN / TEAM WITH GOOGLE'}
              </button>
            </div>
          </div>
        ) : !isTeamAuthorized ? (
          <div className="flex-1 flex items-center justify-center p-5 sm:p-8">
            <div className="w-full max-w-[540px] bg-[#E8E7E0] border border-[#101010] p-6 sm:p-8 flex flex-col gap-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 bg-[#101010] text-[#C1FF00] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-body text-[11px] tracking-[0.04em] text-[#991b1b]">
                    RESTRICTED ACCESS
                  </p>
                  <h2
                    id="admin-studio-heading"
                    className="font-display font-black text-[24px] sm:text-[28px] tracking-[-0.03em] leading-[1.05] text-[#101010]"
                  >
                    NOT AUTHORIZED FOR TEAM STUDIO
                  </h2>
                </div>
              </div>

              <p className="font-body text-[13px] leading-[1.55] text-[#101010]/85">
                You are signed in as{' '}
                <strong className="text-[#101010]">
                  {user.email || 'an unverified account'}
                </strong>
                . Ask the primary admin ({ADMIN_EMAIL}) to add your email under{' '}
                <strong>Team Access</strong> with Active status, or switch to an authorized Google account.
              </p>

              {authError && (
                <p
                  role="alert"
                  className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                >
                  {authError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={authSubmitting}
                  onClick={handleGoogleSignIn}
                  className="bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-4 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {authSubmitting ? 'SWITCHING...' : 'SWITCH GOOGLE ACCOUNT'}
                </button>
                <button
                  type="button"
                  disabled={authSubmitting}
                  onClick={handleSignOut}
                  className="border border-[#101010] hover:bg-[#101010] hover:text-[#F1F0EA] py-3.5 px-4 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50"
                >
                  SIGN OUT
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-w-[1320px] w-full mx-auto px-5 sm:px-8 py-7 sm:py-9 flex-1 flex flex-col gap-7">
            {/* Header + Role Context */}
            <div className="border-b border-[#101010]/15 pb-5 flex flex-col gap-4">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/70">
                    {roleCaps.workspaceTitle} / SIGNED IN AS {user.email?.toUpperCase()}
                  </p>
                  <h2
                    id="admin-studio-heading"
                    className="mt-1.5 font-display font-black text-[28px] sm:text-[40px] leading-[1] tracking-[-0.04em] text-[#101010]"
                  >
                    BERNOS {roleCaps.workspaceTitle}
                  </h2>
                  {roleCaps.canManageShops ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('SHOPS')}
                      className="mt-2.5 inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer"
                    >
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      <span>
                        ACTIVE SHOP: {activeShop.shortLabel} ({activeShop.city.toUpperCase()})
                      </span>
                    </button>
                  ) : (
                    <span className="mt-2.5 inline-flex items-center gap-1.5 bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10.5px] font-semibold tracking-[0.04em]">
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      <span>
                        ACTIVE SHOP: {activeShop.shortLabel} ({activeShop.city.toUpperCase()})
                      </span>
                    </span>
                  )}
                </div>

                {/* Navigation Tabs (Role-Gated) */}
                <div
                  role="tablist"
                  aria-label={`${roleCaps.workspaceTitle} workspace tabs`}
                  className="flex flex-wrap gap-2"
                >
                  {roleCaps.canManageCatalog && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'CATALOG'}
                      onClick={() => setActiveTab('CATALOG')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                        activeTab === 'CATALOG'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>ADD CLOTH ({allProducts.length})</span>
                    </button>
                  )}
                  {roleCaps.canManageStyledFits && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'STYLED_FITS'}
                      onClick={() => setActiveTab('STYLED_FITS')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        activeTab === 'STYLED_FITS'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>STYLED FITS ({styledFits.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'DISPATCH'}
                    onClick={() => setActiveTab('DISPATCH')}
                    className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      activeTab === 'DISPATCH'
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {roleCaps.canManageLookbook
                        ? 'DISPATCH & LOOKBOOK'
                        : 'COURIER DISPATCH'}
                    </span>
                  </button>
                  {roleCaps.canManageShops && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'SHOPS'}
                      onClick={() => setActiveTab('SHOPS')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        activeTab === 'SHOPS'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>SHOP LOCATIONS ({shops.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'RECORDS'}
                    onClick={() => setActiveTab('RECORDS')}
                    className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'RECORDS'
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {roleCaps.canViewFullOrdersDirectory
                        ? 'RECORDS & INVENTORY'
                        : 'ORDER VERIFY & STOCK'}
                    </span>
                  </button>
                  {roleCaps.canViewWaitlist && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'WAITLIST'}
                      onClick={() => setActiveTab('WAITLIST')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        activeTab === 'WAITLIST'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>VIP WAITLIST ({waitlistEntries.length})</span>
                    </button>
                  )}
                  {roleCaps.canManageTeam && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'TEAM'}
                      onClick={() => setActiveTab('TEAM')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                        activeTab === 'TEAM'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>TEAM ({summary.activeTeamCount})</span>
                    </button>
                  )}
                </div>
              </div>

              <div
                data-testid="studio-role-scope-banner"
                className={`px-3.5 py-2.5 border font-body text-[11.5px] leading-[1.45] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                  isAdminManager
                    ? 'bg-[#101010]/5 border-[#101010]/20 text-[#101010]/85'
                    : 'bg-[#E8E7E0] border-[#101010]/30 text-[#101010]'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 text-[10px] font-semibold tracking-[0.04em] shrink-0">
                    {roleCaps.headerBadgeLabel}
                  </span>
                  <span>{roleCaps.roleSummaryText}</span>
                </div>

                {roleCaps.canViewAllBranches ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      htmlFor="root-admin-branch-filter"
                      className="font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010]/70 whitespace-nowrap"
                    >
                      BRANCH VIEW:
                    </label>
                    <select
                      id="root-admin-branch-filter"
                      aria-label="Filter studio workspace by branch"
                      value={selectedBranchFilter}
                      onChange={(e) => {
                        setSelectedBranchFilter(e.target.value);
                        setSelectedOrderIds([]);
                      }}
                      className="bg-white border border-[#101010] px-2.5 py-1.5 font-body text-[11px] font-semibold tracking-[0.03em] text-[#101010] cursor-pointer"
                    >
                      <option value="ALL">ALL BRANCHES (GLOBAL)</option>
                      {shops.map((shop) => (
                        <option key={shop.id} value={shop.id}>
                          {shop.shortLabel} — {shop.city.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 bg-white border border-[#101010]/25 px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010] shrink-0 self-start lg:self-auto">
                    <Lock className="w-3 h-3" aria-hidden="true" />
                    <span>BRANCH LOCKED: {roleCaps.branchName}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Total Records KPI Summary Strip */}
            <section
              aria-label={
                isAdminManager
                  ? 'Storefront total records'
                  : 'Team operations summary'
              }
              className={`grid gap-3 sm:gap-4 ${
                roleCaps.canViewFinancialMetrics && roleCaps.canManageTeam
                  ? 'grid-cols-2 lg:grid-cols-4'
                  : 'grid-cols-1 sm:grid-cols-3'
              }`}
            >
              <div className="bg-[#101010] text-[#F1F0EA] p-4 sm:p-5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
                    ITEMS IN INVENTORY
                  </span>
                  <Package className="w-4 h-4 text-[#C1FF00]" aria-hidden="true" />
                </div>
                <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] tabular-nums">
                  {summary.totalInventoryUnits}
                </p>
                <p className="font-body text-[11px] text-[#F1F0EA]/70 tabular-nums">
                  {summary.activeSkuCount} ACTIVE SKUS
                  {summary.lowStockCount > 0
                    ? ` · ${summary.lowStockCount} LOW STOCK`
                    : ''}
                  {summary.outOfStockCount > 0
                    ? ` · ${summary.outOfStockCount} OUT`
                    : ''}
                </p>
              </div>

              {roleCaps.canViewFinancialMetrics && (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                      TOTAL SALES
                    </span>
                    <ShoppingBag
                      className="w-4 h-4 text-[#101010]"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010] tabular-nums">
                    {formatCurrency(summary.totalSalesRevenue)}
                  </p>
                  <p className="font-body text-[11px] text-[#101010]/70 tabular-nums">
                    {summary.totalUnitsSold} UNITS SOLD · {summary.totalOrdersCount}{' '}
                    ORDER{summary.totalOrdersCount === 1 ? '' : 'S'}
                  </p>
                </div>
              )}

              <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                    TOTAL LIKES
                  </span>
                  <Heart className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                </div>
                <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010] tabular-nums">
                  {summary.totalLikesCount}
                </p>
                <p className="font-body text-[11px] text-[#101010]/70 truncate">
                  {summary.topLikedProduct
                    ? `TOP: ${summary.topLikedProduct.product.name} (${summary.topLikedProduct.likesCount})`
                    : 'NO GARMENT LIKES YET'}
                </p>
              </div>

              {roleCaps.canManageTeam ? (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                      TEAM ROSTER
                    </span>
                    <Users className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                  </div>
                  <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010] tabular-nums">
                    {summary.activeTeamCount}
                  </p>
                  <p className="font-body text-[11px] text-[#101010]/70">
                    {roleCaps.canViewAllBranches
                      ? `1 ROOT OWNER + ${branchScopedTeam.filter((m) => m.status === 'ACTIVE').length} ACTIVE STAFF`
                      : `${branchScopedTeam.filter((m) => m.status === 'ACTIVE').length} ACTIVE IN ${roleCaps.branchName}`}
                  </p>
                </div>
              ) : (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                      ACTIVE PICKUP SHOP
                    </span>
                    <Store className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                  </div>
                  <p className="font-display font-black text-[20px] sm:text-[22px] leading-[1.1] tracking-[-0.03em] text-[#101010] truncate">
                    {activeShop.shortLabel}
                  </p>
                  <p className="font-body text-[11px] text-[#101010]/70 truncate">
                    {activeShop.city.toUpperCase()} · COUNTER PICK UP READY
                  </p>
                </div>
              )}
            </section>

            {lastPublishedName && (
              <div
                role="status"
                className="bg-[#101010] text-[#F1F0EA] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#101010]"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 bg-[#C1FF00] text-[#101010] flex items-center justify-center shrink-0">
                    <Check className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <p className="font-body text-[13px] tracking-[0.02em]">
                    <strong className="text-[#C1FF00]">{lastPublishedName}</strong> is now live in the Bernos Archive, Fit Studio, and Shopping Bag.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArchive();
                  }}
                  className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>VIEW IN ARCHIVE</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {publishError && (
              <p
                role="alert"
                className="font-body text-[13px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-4 py-3"
              >
                {publishError}
              </p>
            )}

            {activeTab === 'CATALOG' && roleCaps.canManageCatalog && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
                {/* Left: New / Edit Garment Form */}
                <form
                  onSubmit={handleSubmit}
                  noValidate
                  className="lg:col-span-7 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-5"
                >
                  {editingCloth && (
                    <div className="bg-[#101010] text-[#F1F0EA] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00]">
                          EDITING CLOUD GARMENT · SKU {editingCloth.sku}
                        </p>
                        <p className="font-display font-black text-[16px] tracking-[-0.02em]">
                          {editingCloth.name}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleCancelEditCloth}
                        className="border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer"
                      >
                        CANCEL EDIT
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                    <div className="sm:col-span-6">
                      <label
                        htmlFor="admin-cloth-name"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        GARMENT NAME *
                      </label>
                      <input
                        id="admin-cloth-name"
                        type="text"
                        maxLength={80}
                        value={form.name}
                        onChange={(e) => handleFieldChange('name', e.target.value)}
                        placeholder="OBSIDIAN WORK JACKET"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                      {errors.name && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.name}
                        </p>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="admin-cloth-price"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        PRICE ($) *
                      </label>
                      <input
                        id="admin-cloth-price"
                        type="number"
                        min={1}
                        max={99999}
                        step={1}
                        value={form.priceAmount}
                        onChange={(e) =>
                          handleFieldChange('priceAmount', e.target.value)
                        }
                        placeholder="135"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2.5 font-body text-[13px] text-[#101010] tabular-nums focus:outline-none"
                      />
                      {errors.priceAmount && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.priceAmount}
                        </p>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="admin-cloth-stock"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        {useSizeStock ? 'TOTAL STOCK' : 'STOCK QTY'}
                      </label>
                      <input
                        id="admin-cloth-stock"
                        type="number"
                        min={0}
                        max={100000}
                        step={1}
                        readOnly={useSizeStock}
                        value={form.stockAmount ?? '25'}
                        onChange={(e) =>
                          handleFieldChange('stockAmount', e.target.value)
                        }
                        placeholder="25"
                        className={`w-full border border-[#101010]/25 focus:border-[#101010] px-3 py-2.5 font-body text-[13px] text-[#101010] tabular-nums focus:outline-none ${
                          useSizeStock ? 'bg-[#E8E7E0] cursor-not-allowed' : 'bg-white'
                        }`}
                      />
                      {errors.stockAmount && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.stockAmount}
                        </p>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="admin-cloth-sku"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        SKU
                      </label>
                      <input
                        id="admin-cloth-sku"
                        type="text"
                        maxLength={16}
                        value={form.sku ?? ''}
                        onChange={(e) => handleFieldChange('sku', e.target.value)}
                        placeholder={generateNextSku(allProducts)}
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2.5 font-body text-[13px] text-[#101010] tabular-nums focus:outline-none"
                      />
                      {errors.sku && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.sku}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <span className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5">
                        CATEGORY *
                      </span>
                      <div
                        role="group"
                        aria-label="Garment category"
                        className="grid grid-cols-3 gap-1.5"
                      >
                        {FIT_SLOT_CATEGORIES.map((category) => {
                          const active = form.category === category;
                          return (
                            <button
                              key={category}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleCategoryChange(category)}
                              className={`border py-2.5 px-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                              }`}
                            >
                              {category}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5">
                        FIT PROFILE *
                      </span>
                      <div
                        role="group"
                        aria-label="Fit profile"
                        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                      >
                        {FIT_PROFILES.map((profile) => {
                          const active = form.fitProfile === profile;
                          return (
                            <button
                              key={profile}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                handleFieldChange('fitProfile', profile)
                              }
                              className={`border py-2.5 px-1 font-body text-[10px] tracking-[0.02em] transition-colors cursor-pointer whitespace-nowrap ${
                                active
                                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                              }`}
                            >
                              {profile}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]">
                        AVAILABLE SIZES * (PICK 1–6)
                      </span>
                      <span className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                        {form.sizes.length}/6 SELECTED
                      </span>
                    </div>
                    <div
                      role="group"
                      aria-label="Available sizes"
                      className="flex flex-wrap gap-1.5"
                    >
                      {ALLOWED_CLOTH_SIZES.map((size) => {
                        const active = form.sizes.includes(size);
                        return (
                          <button
                            key={size}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleToggleSize(size)}
                            className={`min-w-[44px] border px-3 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer ${
                              active
                                ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                            }`}
                          >
                            {size}
                          </button>
                        );
                      })}
                    </div>
                    {errors.sizes && (
                      <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                        {errors.sizes}
                      </p>
                    )}

                    <div className="mt-3 bg-white border border-[#101010]/20 p-3 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010]">
                            PER-SIZE INVENTORY TRACKING
                          </span>
                          <p className="font-body text-[11px] text-[#101010]/65">
                            Set exact unit counts for each size ({form.sizes.join(', ') || 'none'}).
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={useSizeStock}
                          onClick={handleToggleUseSizeStock}
                          className={`px-3 py-1.5 border font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap ${
                            useSizeStock
                              ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                              : 'border-[#101010]/25 bg-[#E8E7E0] text-[#101010]/75 hover:border-[#101010]'
                          }`}
                        >
                          {useSizeStock ? 'PER-SIZE: ON' : 'SHARED POOL'}
                        </button>
                      </div>

                      {useSizeStock && form.sizes.length > 0 && (
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                          {form.sizes.map((size) => (
                            <div key={size} className="flex flex-col gap-1">
                              <label
                                htmlFor={`admin-cloth-size-stock-${size}`}
                                className="font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010]/75"
                              >
                                SIZE {size}
                              </label>
                              <input
                                id={`admin-cloth-size-stock-${size}`}
                                type="number"
                                min={0}
                                max={100000}
                                step={1}
                                value={form.sizeStock?.[size] ?? 0}
                                onChange={(e) =>
                                  handleSizeStockInputChange(size, e.target.value)
                                }
                                className="w-full bg-[#F8F7F3] border border-[#101010]/25 focus:border-[#101010] px-2.5 py-1.5 font-body text-[12px] text-[#101010] tabular-nums focus:outline-none"
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {errors.sizeStock && (
                        <p className="font-body text-[11px] text-[#B91C1C]">
                          {errors.sizeStock}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="admin-cloth-colorway"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        COLORWAY *
                      </label>
                      <input
                        id="admin-cloth-colorway"
                        type="text"
                        maxLength={60}
                        value={form.colorway}
                        onChange={(e) =>
                          handleFieldChange('colorway', e.target.value)
                        }
                        placeholder="Washed Charcoal"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                      {errors.colorway && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.colorway}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="admin-cloth-fabric"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        FABRIC &amp; WEIGHT *
                      </label>
                      <input
                        id="admin-cloth-fabric"
                        type="text"
                        maxLength={120}
                        value={form.fabric}
                        onChange={(e) =>
                          handleFieldChange('fabric', e.target.value)
                        }
                        placeholder="100% Heavy Cotton Twill (420 GSM)"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                      {errors.fabric && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.fabric}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="admin-cloth-fit"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        FIT DESCRIPTION *
                      </label>
                      <input
                        id="admin-cloth-fit"
                        type="text"
                        maxLength={120}
                        value={form.fit}
                        onChange={(e) => handleFieldChange('fit', e.target.value)}
                        placeholder="Boxy dropped shoulder, slightly cropped"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                      {errors.fit && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {errors.fit}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="admin-cloth-silhouette"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        STUDIO SILHOUETTE BLOCK
                      </label>
                      <select
                        id="admin-cloth-silhouette"
                        value={form.silhouette}
                        onChange={(e) =>
                          handleFieldChange(
                            'silhouette',
                            e.target.value as GarmentSilhouette
                          )
                        }
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none cursor-pointer"
                      >
                        {CLOTH_SILHOUETTES_BY_CATEGORY[form.category].map(
                          (sil) => (
                            <option key={sil} value={sil}>
                              {sil.toUpperCase()}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-cloth-image"
                      className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                    >
                      GARMENT IMAGE *
                    </label>

                    <input
                      ref={imageFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                      onChange={handleImageFileChange}
                      aria-label="Import garment image file"
                      className="sr-only"
                    />

                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={imageImportBusy}
                          onClick={() => imageFileInputRef.current?.click()}
                          onDragOver={handleImageDragOver}
                          onDragLeave={handleImageDragLeave}
                          onDrop={handleImageDrop}
                          className={`inline-flex items-center justify-center gap-2 border px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 ${
                            isImageDragOver
                              ? 'border-[#101010] bg-[#C1FF00] text-[#101010]'
                              : 'border-[#101010] bg-[#101010] text-[#C1FF00] hover:bg-[#262626]'
                          }`}
                        >
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {imageImportBusy
                              ? 'IMPORTING...'
                              : isImageDragOver
                                ? 'DROP IMAGE HERE'
                                : form.image.startsWith('data:image/')
                                  ? 'REPLACE IMPORTED IMAGE'
                                  : 'IMPORT IMAGE'}
                          </span>
                        </button>

                        {form.image.startsWith('data:image/') ? (
                          <div className="flex items-center gap-2 border border-[#101010]/20 bg-white px-3 py-2">
                            <span className="font-body text-[11px] text-[#101010] truncate max-w-[200px]">
                              {importedFileName || 'Imported photo ready'}
                            </span>
                            <button
                              type="button"
                              onClick={handleClearImportedImage}
                              aria-label="Remove imported garment image"
                              className="text-[#101010]/60 hover:text-[#991b1b] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <span className="font-body text-[11px] text-[#101010]/65">
                            PNG, JPG, WEBP, GIF, AVIF · Drag &amp; drop or browse
                          </span>
                        )}
                      </div>

                      {imageImportError && (
                        <p
                          role="alert"
                          className="font-body text-[11px] text-[#B91C1C]"
                        >
                          {imageImportError}
                        </p>
                      )}

                      <input
                        id="admin-cloth-image"
                        type="text"
                        maxLength={MAX_CLOTH_IMAGE_URL_LENGTH}
                        value={
                          form.image.startsWith('data:image/') ? '' : form.image
                        }
                        onChange={(e) => {
                          setImportedFileName(null);
                          setImageImportError(null);
                          handleFieldChange('image', e.target.value);
                        }}
                        placeholder="Or paste image URL (https://... or /images/...)"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                    </div>

                    {errors.image && (
                      <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                        {errors.image}
                      </p>
                    )}

                    {/* Multi-Photo Gallery Angles */}
                    <div className="mt-4 bg-white border border-[#101010]/20 p-3.5 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010]">
                            GALLERY ANGLES (OPTIONAL · UP TO 6 EXTRA PHOTOS)
                          </span>
                          <p className="font-body text-[11px] text-[#101010]/65">
                            Add back, detail, or fit angles shown as thumbnails in the product modal.
                          </p>
                        </div>
                        <span className="font-body text-[10.5px] text-[#101010]/70 tabular-nums">
                          {form.galleryImages?.length ?? 0}/6
                        </span>
                      </div>

                      <input
                        ref={galleryFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handleGalleryFileChange}
                        aria-label="Upload garment gallery angle image"
                        className="sr-only"
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={
                            galleryUploadBusy ||
                            (form.galleryImages?.length ?? 0) >= 6
                          }
                          onClick={() => galleryFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 border border-[#101010] bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-2 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45"
                        >
                          <Upload className="w-3 h-3" aria-hidden="true" />
                          <span>
                            {galleryUploadBusy ? 'UPLOADING...' : 'UPLOAD ANGLE PHOTO'}
                          </span>
                        </button>
                        <div className="flex-1 min-w-[180px] flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={MAX_CLOTH_IMAGE_URL_LENGTH}
                            value={galleryUrlDraft}
                            onChange={(e) => setGalleryUrlDraft(e.target.value)}
                            placeholder="Or paste /images/... or https://..."
                            className="flex-1 bg-[#F8F7F3] border border-[#101010]/25 focus:border-[#101010] px-2.5 py-1.5 font-body text-[12px] text-[#101010] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={!galleryUrlDraft.trim()}
                            onClick={handleAddGalleryUrl}
                            className="border border-[#101010] bg-[#E8E7E0] hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-2.5 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-40"
                          >
                            ADD
                          </button>
                        </div>
                      </div>

                      {galleryError && (
                        <p className="font-body text-[11px] text-[#B91C1C]">
                          {galleryError}
                        </p>
                      )}

                      {form.galleryImages && form.galleryImages.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {form.galleryImages.map((galSrc, idx) => (
                            <div
                              key={`${galSrc}-${idx}`}
                              className="relative w-16 h-20 bg-[#D8D7D2] border border-[#101010]/25 overflow-hidden group"
                            >
                              <img
                                src={galSrc}
                                alt={`Gallery angle ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                              <button
                                type="button"
                                onClick={() => handleRemoveGalleryImage(idx)}
                                aria-label={`Remove gallery angle ${idx + 1}`}
                                className="absolute top-0.5 right-0.5 w-5 h-5 bg-[#101010] text-[#C1FF00] flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-cloth-description"
                      className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                    >
                      EDITORIAL DESCRIPTION *
                    </label>
                    <textarea
                      id="admin-cloth-description"
                      rows={3}
                      maxLength={500}
                      value={form.description}
                      onChange={(e) =>
                        handleFieldChange('description', e.target.value)
                      }
                      placeholder="Cut from heavyweight brushed cotton with dropped shoulders and tonal hardware."
                      className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                    />
                    {errors.description && (
                      <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                        {errors.description}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="admin-cloth-craft"
                      className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                    >
                      CRAFT DETAILS * (ONE PER LINE, 1–6 BULLETS)
                    </label>
                    <textarea
                      id="admin-cloth-craft"
                      rows={3}
                      value={form.craftDetailsText}
                      onChange={(e) =>
                        handleFieldChange('craftDetailsText', e.target.value)
                      }
                      placeholder={
                        'Double-layered structured hood\nEnzyme garment-washed seams\nCustom matte-black hardware'
                      }
                      className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                    />
                    {errors.craftDetailsText && (
                      <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                        {errors.craftDetailsText}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="admin-cloth-specs"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        SHORT SPECS LINE (OPTIONAL)
                      </label>
                      <input
                        id="admin-cloth-specs"
                        type="text"
                        maxLength={100}
                        value={form.specs ?? ''}
                        onChange={(e) =>
                          handleFieldChange('specs', e.target.value)
                        }
                        placeholder="Auto-filled from colorway + fabric"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="admin-cloth-care"
                        className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                      >
                        CARE NOTE (OPTIONAL)
                      </label>
                      <input
                        id="admin-cloth-care"
                        type="text"
                        maxLength={120}
                        value={form.care ?? ''}
                        onChange={(e) =>
                          handleFieldChange('care', e.target.value)
                        }
                        placeholder="Machine wash cold inside out, hang dry"
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-cloth-model-note"
                      className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                    >
                      MODEL / SIZING NOTE (OPTIONAL)
                    </label>
                    <input
                      id="admin-cloth-model-note"
                      type="text"
                      maxLength={200}
                      value={form.modelNote ?? ''}
                      onChange={(e) =>
                        handleFieldChange('modelNote', e.target.value)
                      }
                      placeholder="Model is 6'1 wearing size L for an effortless boxy drape."
                      className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                    />
                    {errors.modelNote && (
                      <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                        {errors.modelNote}
                      </p>
                    )}
                  </div>

                  <div className="bg-white border border-[#101010]/25 p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Crown className="w-3.5 h-3.5 text-[#101010]" aria-hidden="true" />
                        <span className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]">
                          EXCLUSIVE RELEASE (TOP CUSTOMERS ONLY)
                        </span>
                      </div>
                      <p className="mt-1 font-body text-[11.5px] text-[#101010]/70">
                        Restricts waitlist &amp; checkout to verified repeat or high-spend buyers ({TOP_CUSTOMER_MIN_ORDERS}+ orders, ${TOP_CUSTOMER_MIN_SPENT}+ spent, or {TOP_CUSTOMER_MIN_UNITS}+ pieces).
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(form.isExclusive)}
                      onClick={() =>
                        handleFieldChange('isExclusive', !form.isExclusive)
                      }
                      className={`px-3.5 py-2 border font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                        form.isExclusive
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/30 bg-[#E8E7E0] text-[#101010]/75 hover:border-[#101010]'
                      }`}
                    >
                      {form.isExclusive ? 'VIP ONLY: ON' : 'PUBLIC DROP'}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={publishing}
                    className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-4 px-6 font-body text-[13px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {editingCloth ? (
                      <Check className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Plus className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      {publishing
                        ? editingCloth
                          ? 'SAVING GARMENT CHANGES...'
                          : 'PUBLISHING TO BERNOS CATALOG...'
                        : editingCloth
                          ? 'SAVE GARMENT CHANGES'
                          : 'PUBLISH CLOTH TO STOREFRONT'}
                    </span>
                  </button>
                </form>

                {/* Right: Live Storefront Card Preview + Cloud Catalog */}
                <div className="lg:col-span-5 flex flex-col gap-6">
                  <div className="bg-[#E8E7E0] border border-[#101010]/20 p-5 flex flex-col gap-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                        LIVE CARD PREVIEW
                      </span>
                      <span className="font-body text-[11px] tracking-[0.03em] text-[#101010] tabular-nums">
                        SKU {form.sku?.trim() || generateNextSku(allProducts)} ·{' '}
                        {previewStock} IN STOCK
                      </span>
                    </div>

                    <div className="relative w-full aspect-[427/460] bg-[#D8D7D2] overflow-hidden">
                      {!previewImageError && form.image.trim() ? (
                        <img
                          src={form.image.trim()}
                          alt={previewName}
                          referrerPolicy="no-referrer"
                          onError={() => setPreviewImageError(true)}
                          className="w-full h-full object-cover object-center"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-[#CECDC6] p-6 text-center">
                          <span className="font-display font-black text-[20px] tracking-[-0.02em] text-[#101010]">
                            {previewName}
                          </span>
                          <span className="mt-1 font-body text-[12px] text-[#101010]/70">
                            {previewSpecs}
                          </span>
                        </div>
                      )}
                      {form.isExclusive && (
                        <span className="pointer-events-none absolute top-3 right-3 bg-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]">
                          VIP EXCLUSIVE
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="font-body text-[17px] leading-[1.2] tracking-[0.03em] text-[#101010]">
                          {previewName}
                        </h3>
                        <span className="font-body text-[17px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums shrink-0">
                          {previewPrice}
                        </span>
                      </div>
                      <p className="mt-1.5 font-body text-[12px] text-[#101010]/70">
                        {previewSpecs} · {form.category}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-1">
                        {form.sizes.map((size) => (
                          <span
                            key={size}
                            className="border border-[#101010]/25 bg-[#F1F0EA] px-2 py-0.5 font-body text-[11px] text-[#101010]"
                          >
                            {size}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="bg-[#F8F7F3] border border-[#101010]/20 p-5 flex flex-col gap-4">
                    <div className="flex items-center justify-between gap-2 border-b border-[#101010]/15 pb-3">
                      <div>
                        <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                          ADMIN &amp; TEAM GARMENTS
                        </p>
                        <h3 className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010]">
                          CLOUD CATALOG ({remoteProducts.length})
                        </h3>
                      </div>
                    </div>

                    {remoteProducts.length === 0 ? (
                      <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-2">
                        No custom clothes added yet. Publish your first piece using the form to make it shoppable across the Bernos Archive and Fit Studio.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#101010]/15">
                        {remoteProducts.map((item) => (
                          <li
                            key={item.id}
                            className="py-3 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <img
                                src={item.image}
                                alt={item.alt}
                                referrerPolicy="no-referrer"
                                className="w-12 h-14 object-cover bg-[#D8D7D2] shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-body text-[13px] font-medium text-[#101010] truncate">
                                    {item.name}
                                  </p>
                                  {item.isExclusive && (
                                    <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[9px] font-semibold tracking-[0.04em]">
                                      VIP
                                    </span>
                                  )}
                                </div>
                                <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                                  SKU {item.sku} · {item.price} ·{' '}
                                  {statsMap[item.id]?.stockOverride ??
                                    item.stock ??
                                    25}{' '}
                                  IN STOCK
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {onUpdateCloth && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditCloth(item)}
                                  aria-label={`Edit ${item.name}`}
                                  className={`inline-flex items-center gap-1 border px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] cursor-pointer ${
                                    editingCloth?.id === item.id
                                      ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                      : 'border-[#101010]/25 hover:border-[#101010] text-[#101010]'
                                  }`}
                                >
                                  <Pencil className="w-3 h-3" aria-hidden="true" />
                                  <span>EDIT</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onSelectProduct(item)}
                                className="border border-[#101010]/25 hover:border-[#101010] px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] text-[#101010] cursor-pointer"
                              >
                                VIEW
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={() => handleDelete(item)}
                                aria-label={`Delete ${item.name} from catalog`}
                                className="p-1.5 border border-[#101010]/25 hover:border-[#991b1b] hover:text-[#991b1b] text-[#101010]/75 transition-colors cursor-pointer disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'STYLED_FITS' && roleCaps.canManageStyledFits && (
              <AdminStyledFitsTab
                userUid={user.uid}
                allProducts={allProducts}
                styledFits={styledFits}
                remoteStyledFits={remoteStyledFits}
                onCreateStyledFit={onCreateStyledFit}
                onUpdateStyledFit={onUpdateStyledFit}
                onDeleteStyledFit={onDeleteStyledFit}
                onPreviewFit={onPreviewStyledFit}
              />
            )}

            {activeTab === 'DISPATCH' && (
              <AdminDispatchTab
                allProducts={allProducts}
                lookbookFrames={lookbookFrames}
                isAdminManager={isAdminManager}
                branchFilter={activeBranchFilter}
                onRefreshLookbook={onRefreshLookbook}
                onUpdateOrderStatus={(orderId, status) =>
                  handleOrderStatusChange(orderId, status, false)
                }
              />
            )}

            {activeTab === 'RECORDS' && (
              <div className="flex flex-col gap-8">
                {/* Team Purchase Verification Code Cross-Check */}
                <section
                  aria-labelledby="records-verify-code-heading"
                  className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-5 sm:p-6 flex flex-col gap-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/15 pb-4">
                    <div>
                      <p className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
                        <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>PICK UP &amp; CARRIER ARRIVAL CROSS-CHECK</span>
                      </p>
                      <h3
                        id="records-verify-code-heading"
                        className="mt-1 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#F1F0EA]"
                      >
                        VERIFY CUSTOMER PURCHASE CODE
                      </h3>
                    </div>
                    <button
                      type="button"
                      data-testid="open-global-qr-scanner-btn"
                      onClick={() => openQrScannerForOrder(null)}
                      className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2.5 font-body text-[11.5px] font-semibold tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <QrCode className="w-4 h-4" aria-hidden="true" />
                      <span>SCAN ACCOUNT QR CODE</span>
                    </button>
                  </div>

                  <p className="font-body text-[12px] text-[#F1F0EA]/70">
                    Scan the QR pass from a customer&apos;s Account or Receipt (works for both Studio Pick Up &amp; Courier Delivery), or enter their code manually below.
                  </p>

                  <form
                    onSubmit={handleLookupVerificationCode}
                    noValidate
                    className="flex flex-col sm:flex-row gap-2.5"
                  >
                    <label htmlFor="team-verify-code-input" className="sr-only">
                      Customer verification code
                    </label>
                    <input
                      id="team-verify-code-input"
                      type="text"
                      maxLength={24}
                      value={codeInput}
                      onChange={(e) => {
                        setCodeInput(e.target.value.toUpperCase());
                        if (lookupError) setLookupError(null);
                      }}
                      placeholder="ENTER CODE (E.G. BRN-7K4M9P OR 7K4M9P)"
                      className="flex-1 bg-[#1B1B1B] border border-white/25 focus:border-[#C1FF00] px-4 py-3 font-body text-[13px] tracking-[0.05em] text-[#F1F0EA] placeholder:text-[#F1F0EA]/40 focus:outline-none uppercase"
                    />
                    <button
                      type="submit"
                      disabled={lookupLoading}
                      className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-5 py-3 font-body text-[12px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Search className="w-4 h-4" aria-hidden="true" />
                      <span>{lookupLoading ? 'CHECKING...' : 'LOOKUP CODE'}</span>
                    </button>
                    {(codeInput || matchedLookupOrder || lookupAttemptedCode) && (
                      <button
                        type="button"
                        onClick={handleClearVerificationLookup}
                        className="border border-white/25 hover:border-[#C1FF00] hover:text-[#C1FF00] text-[#F1F0EA] px-4 py-3 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        CLEAR
                      </button>
                    )}
                  </form>

                  {lookupError && (
                    <p
                      role="alert"
                      className="font-body text-[12px] text-[#fca5a5] bg-[#7f1d1d]/40 border border-[#f87171]/40 px-3.5 py-2.5"
                    >
                      {lookupError}
                    </p>
                  )}

                  {!lookupLoading &&
                    lookupAttemptedCode &&
                    !matchedLookupOrder &&
                    !lookupError && (
                      <div
                        role="status"
                        className="bg-[#1B1B1B] border border-white/20 p-4 font-body text-[13px] text-[#F1F0EA]/80"
                      >
                        No recorded order matches code{' '}
                        <span className="text-[#C1FF00] font-semibold">
                          {lookupAttemptedCode}
                        </span>
                        . Ask the customer to double-check their confirmation receipt.
                      </div>
                    )}

                  {matchedLookupOrder && (
                    <div
                      data-testid="verified-order-result"
                      className="bg-[#F8F7F3] text-[#101010] border-2 border-[#C1FF00] p-4 sm:p-5 flex flex-col gap-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#101010]/15 pb-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[11px] font-semibold tracking-[0.04em] tabular-nums">
                              CODE {matchedLookupOrder.verificationCode}
                            </span>
                            <span className="border border-[#101010] bg-white text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                              BRANCH:{' '}
                              {matchedLookupOrder.branchName ||
                                resolveBranchShortLabel(
                                  matchedLookupOrder.branchId,
                                  shops
                                )}
                            </span>
                            <span className="bg-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]">
                              {matchedLookupOrder.fulfillmentType === 'PICKUP'
                                ? 'STUDIO PICK UP · PAY AT COUNTER'
                                : typeof matchedLookupOrder.driverDeliveryFee ===
                                      'number' &&
                                    matchedLookupOrder.driverDeliveryFee > 0
                                  ? `DELIVERY (${matchedLookupOrder.deliveryDistanceKm ?? 0} KM) · ${formatCurrency(matchedLookupOrder.driverDeliveryFee)} TO DRIVER`
                                  : 'DELIVERY · DRIVER FEE PAID TO DRIVER'}
                            </span>
                            {matchedLookupOrder.isLocalGuestPreview && (
                              <span className="bg-[#E8E7E0] border border-[#101010] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                                LOCAL GUEST PREVIEW (THIS BROWSER)
                              </span>
                            )}
                            <span className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                              ORDER #{matchedLookupOrder.orderNumber}
                            </span>
                          </div>
                          <p className="mt-2 font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                            {matchedLookupOrder.customerName.toUpperCase()}
                          </p>
                          <p className="font-body text-[12px] text-[#101010]/75">
                            {matchedLookupOrder.email} ·{' '}
                            {matchedLookupOrder.shippingAddress}
                          </p>
                          {matchedLookupOrder.deliveryCoordinates && (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 bg-white border border-[#101010]/20 px-2 py-0.5 font-body text-[10.5px] text-[#101010] tabular-nums">
                                <MapPin className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {formatCoordinatesShort(
                                    matchedLookupOrder.deliveryCoordinates
                                  )}
                                </span>
                              </span>
                              <a
                                href={buildGoogleMapsPinUrl(
                                  matchedLookupOrder.deliveryCoordinates
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]"
                              >
                                <span>OPEN DROP-OFF PIN IN MAPS</span>
                                <ExternalLink
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                              </a>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <div className="text-right">
                            <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                              {matchedLookupOrder.fulfillmentType === 'PICKUP'
                                ? 'COLLECT AT PICK UP'
                                : 'GOODS TOTAL (TO BERNOS)'}
                            </span>
                            <span className="font-display font-black text-[22px] text-[#101010] tabular-nums">
                              {formatCurrency(matchedLookupOrder.total)}
                            </span>
                            {matchedLookupOrder.fulfillmentType === 'DELIVERY' &&
                              typeof matchedLookupOrder.driverDeliveryFee ===
                                'number' &&
                              matchedLookupOrder.driverDeliveryFee > 0 && (
                                <span className="block font-body text-[11px] text-[#101010]/75 tabular-nums">
                                  + {formatCurrency(matchedLookupOrder.driverDeliveryFee)} driver fee ({matchedLookupOrder.deliveryDistanceKm ?? 0} km)
                                </span>
                              )}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <select
                              aria-label={`Fulfillment status for verified order ${matchedLookupOrder.orderNumber}`}
                              disabled={
                                updatingOrderId === matchedLookupOrder.id ||
                                (!roleCaps.canModifyFinalizedOrders &&
                                  (matchedLookupOrder.status === 'COMPLETED' ||
                                    matchedLookupOrder.status === 'CANCELLED'))
                              }
                              value={matchedLookupOrder.status}
                              onChange={(e) =>
                                handleOrderStatusChange(
                                  matchedLookupOrder.id,
                                  e.target.value as OrderStatus,
                                  Boolean(matchedLookupOrder.isLocalGuestPreview)
                                )
                              }
                              className="bg-white border border-[#101010] px-2.5 py-1.5 font-body text-[11px] tracking-[0.03em] text-[#101010] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {ORDER_STATUS_OPTIONS.filter(
                                (statusOpt) =>
                                  roleCaps.canCancelAndRestockOrders ||
                                  statusOpt !== 'CANCELLED'
                              ).map((statusOpt) => (
                                <option key={statusOpt} value={statusOpt}>
                                  {formatOrderStatusLabel(statusOpt)}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              disabled={
                                updatingOrderId === matchedLookupOrder.id ||
                                matchedLookupOrder.status === 'COMPLETED' ||
                                matchedLookupOrder.status === 'CANCELLED'
                              }
                              onClick={() =>
                                handleOrderStatusChange(
                                  matchedLookupOrder.id,
                                  'COMPLETED',
                                  Boolean(matchedLookupOrder.isLocalGuestPreview)
                                )
                              }
                              className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] disabled:bg-[#C1FF00] disabled:text-[#101010] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:cursor-default whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {matchedLookupOrder.status === 'COMPLETED'
                                  ? 'HANDED OFF · COMPLETED'
                                  : matchedLookupOrder.status === 'CANCELLED'
                                    ? 'ORDER CANCELLED'
                                    : 'MARK HANDED OFF & SETTLED'}
                              </span>
                            </button>

                            {roleCaps.canCancelAndRestockOrders &&
                              onCancelOrder &&
                              !matchedLookupOrder.isLocalGuestPreview &&
                              matchedLookupOrder.status !== 'CANCELLED' &&
                              matchedLookupOrder.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  disabled={
                                    cancellingOrderId === matchedLookupOrder.id
                                  }
                                  onClick={() =>
                                    void handleCancelAndRestockOrder(
                                      matchedLookupOrder
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 border border-[#991b1b]/50 hover:bg-[#991b1b] hover:text-white text-[#991b1b] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                >
                                  <RotateCcw
                                    className="w-3.5 h-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {cancellingOrderId === matchedLookupOrder.id
                                      ? 'RESTOCKING...'
                                      : 'CANCEL & RESTOCK'}
                                  </span>
                                </button>
                              )}
                          </div>
                        </div>
                      </div>

                      <div>
                        <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]/70 mb-2">
                          PURCHASED GOODS TO HAND OFF ({matchedLookupOrder.itemCount}{' '}
                          PIECE{matchedLookupOrder.itemCount === 1 ? '' : 'S'})
                        </p>
                        <ul className="divide-y divide-[#101010]/15 bg-white border border-[#101010]/15">
                          {matchedLookupOrder.items.map((item, idx) => (
                            <li
                              key={`${matchedLookupOrder.id}-${item.productId}-${item.size}-${idx}`}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="font-body text-[13px] font-medium text-[#101010]">
                                  {item.name}
                                </p>
                                <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                                  SKU {item.sku} · SIZE {item.size} · QTY{' '}
                                  {item.quantity}
                                </p>
                              </div>
                              <span className="font-body text-[13px] font-semibold text-[#101010] tabular-nums shrink-0">
                                {formatCurrency(item.lineTotal)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </section>

                {/* Per-SKU Inventory, Sales & Likes Table */}
                <section
                  aria-labelledby="records-inventory-heading"
                  className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-[#101010]/15 pb-4">
                    <div>
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        LIVE SKU BREAKDOWN
                      </p>
                      <h3
                        id="records-inventory-heading"
                        className="mt-0.5 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#101010]"
                      >
                        {roleCaps.canViewFinancialMetrics
                          ? 'INVENTORY, SALES & LIKES LEDGER'
                          : 'INVENTORY STOCK & LIKES LEDGER'}
                      </h3>
                    </div>
                    <p className="font-body text-[12px] text-[#101010]/70 tabular-nums">
                      TOTAL INVENTORY: {summary.totalInventoryUnits} UNITS ·{' '}
                      {summary.totalLikesCount} LIKES
                    </p>
                  </div>

                  <div className="divide-y divide-[#101010]/15">
                    {summary.perProductMetrics.map(
                      ({ product, stock, salesCount, revenueTotal, likesCount }) => {
                        const activeSizeStock = getEffectiveSizeStockMap(
                          product,
                          statsMap
                        );

                        return (
                          <div
                            key={product.id}
                            className="py-4 flex flex-col gap-3"
                          >
                            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                              <div className="flex items-center gap-3.5 min-w-0">
                                <img
                                  src={product.image}
                                  alt={product.alt}
                                  referrerPolicy="no-referrer"
                                  className="w-12 h-14 object-cover bg-[#D8D7D2] shrink-0"
                                />
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => onSelectProduct(product)}
                                    className="font-body text-[14px] font-medium text-[#101010] hover:underline underline-offset-4 text-left cursor-pointer truncate block"
                                  >
                                    {product.name}
                                  </button>
                                  <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                                    SKU {product.sku} · {product.category} ·{' '}
                                    {product.price}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                                {/* Inventory Stock Stepper / Total */}
                                <div className="flex items-center gap-2">
                                  <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                                    INVENTORY
                                  </span>
                                  {activeSizeStock ? (
                                    <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[11px] font-semibold tabular-nums">
                                      {stock} TOTAL (BY SIZE)
                                    </span>
                                  ) : (
                                    <>
                                      <div className="inline-flex items-center border border-[#101010]/25 bg-white">
                                        <button
                                          type="button"
                                          disabled={
                                            updatingStockId === product.id ||
                                            stock <= 0
                                          }
                                          onClick={() =>
                                            handleAdjustStock(product, stock - 1)
                                          }
                                          aria-label={`Decrease inventory for ${product.name}`}
                                          className="w-8 h-8 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-40"
                                        >
                                          <Minus className="w-3.5 h-3.5" />
                                        </button>
                                        <span className="min-w-[42px] text-center font-body text-[13px] tabular-nums px-1.5">
                                          {stock}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={updatingStockId === product.id}
                                          onClick={() =>
                                            handleAdjustStock(product, stock + 1)
                                          }
                                          aria-label={`Increase inventory for ${product.name}`}
                                          className="w-8 h-8 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-40"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                      {onUpdateSizeStock && (
                                        <button
                                          type="button"
                                          disabled={updatingStockId === product.id}
                                          onClick={() =>
                                            handleSplitStockBySize(product, stock)
                                          }
                                          className="border border-[#101010]/25 hover:border-[#101010] bg-white px-2 py-1.5 font-body text-[9.5px] tracking-[0.03em] text-[#101010] cursor-pointer whitespace-nowrap disabled:opacity-40"
                                        >
                                          SPLIT BY SIZE
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>

                                <div className="min-w-[84px]">
                                  <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                                    {roleCaps.canViewFinancialMetrics
                                      ? 'SALES'
                                      : 'UNITS SOLD'}
                                  </span>
                                  <span className="font-body text-[13px] text-[#101010] tabular-nums">
                                    {roleCaps.canViewFinancialMetrics
                                      ? `${formatCurrency(revenueTotal)} (${salesCount})`
                                      : `${salesCount} PCS`}
                                  </span>
                                </div>

                                <div className="min-w-[56px]">
                                  <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                                    LIKES
                                  </span>
                                  <span className="inline-flex items-center gap-1 font-body text-[13px] text-[#101010] tabular-nums">
                                    <Heart
                                      className="w-3.5 h-3.5 text-[#101010]"
                                      aria-hidden="true"
                                    />
                                    <span>{likesCount}</span>
                                  </span>
                                </div>
                              </div>
                            </div>

                            {activeSizeStock && onUpdateSizeStock && (
                              <div className="pl-0 md:pl-[62px] flex flex-wrap items-center gap-2">
                                {product.sizes.map((size) => {
                                  const sizeQty = activeSizeStock[size] ?? 0;
                                  return (
                                    <div
                                      key={size}
                                      className="inline-flex items-center border border-[#101010]/20 bg-white"
                                    >
                                      <span className="px-2 py-1 bg-[#E8E7E0] font-body text-[10px] font-semibold tracking-[0.03em] text-[#101010]">
                                        {size}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={
                                          updatingStockId === product.id ||
                                          sizeQty <= 0
                                        }
                                        onClick={() =>
                                          handleAdjustSizeStock(
                                            product,
                                            size,
                                            sizeQty - 1
                                          )
                                        }
                                        aria-label={`Decrease ${product.name} size ${size} stock`}
                                        className="w-6 h-7 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-35"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="min-w-[26px] text-center font-body text-[11px] tabular-nums px-1">
                                        {sizeQty}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={updatingStockId === product.id}
                                        onClick={() =>
                                          handleAdjustSizeStock(
                                            product,
                                            size,
                                            sizeQty + 1
                                          )
                                        }
                                        aria-label={`Increase ${product.name} size ${size} stock`}
                                        className="w-6 h-7 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-35"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      }
                    )}
                  </div>
                </section>

                {/* Customer Orders Pipeline Management (Admin Directory vs Team Workflow Guide) */}
                {roleCaps.canViewFullOrdersDirectory ? (
                <section
                  aria-labelledby="records-orders-heading"
                  data-testid="admin-customer-orders-section"
                  className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
                >
                  <div className="border-b border-[#101010]/15 pb-3 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        STAGE PIPELINE &amp; PICK UP VERIFICATION
                      </p>
                      <h3
                        id="records-orders-heading"
                        className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]"
                      >
                        CUSTOMER ORDERS ({branchScopedOrders.length})
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openQrScannerForOrder(null)}
                        className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] border border-[#101010] text-[#101010] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap"
                      >
                        <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>SCAN QR TO MATCH</span>
                      </button>

                      {roleCaps.canExportOrdersCsv && (
                        <button
                          type="button"
                          disabled={exportingCsv}
                          onClick={() => void handleExportOrdersCsv()}
                          className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {exportingCsv ? 'EXPORTING CSV...' : 'EXPORT ORDERS CSV'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {recordsNotice && (
                    <p
                      role="status"
                      className="bg-[#C1FF00]/40 border border-[#101010] px-3.5 py-2 font-body text-[12px] text-[#101010]"
                    >
                      {recordsNotice}
                    </p>
                  )}

                  {recordsError && (
                    <p
                      role="alert"
                      className="bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2 font-body text-[12px] text-[#991b1b]"
                    >
                      {recordsError}
                    </p>
                  )}

                  {branchScopedOrders.length === 0 ? (
                    <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-2">
                      No signed-in customer orders recorded for this branch scope yet. Verified checkout orders will appear here automatically with live stage filters and QR verification.
                    </p>
                  ) : (
                    (() => {
                      const pipelineCounts = summarizeOrderPipelineCounts(
                        branchScopedOrders
                      );
                      const filteredOrders = filterAdminOrders(
                        branchScopedOrders,
                        {
                          statusFilter: orderStatusFilter,
                          fulfillmentFilter: orderFulfillmentFilter,
                          searchQuery: orderSearchQuery,
                          branchFilter: activeBranchFilter,
                        }
                      );
                      const visibleIds = new Set(filteredOrders.map((o) => o.id));
                      const selectedVisibleOrders = filteredOrders.filter((o) =>
                        selectedOrderIds.includes(o.id)
                      );
                      const allVisibleSelected =
                        filteredOrders.length > 0 &&
                        filteredOrders.every((o) =>
                          selectedOrderIds.includes(o.id)
                        );

                      const statusFilterOptions: Array<{
                        key: AdminOrderStatusFilter;
                        label: string;
                        count: number;
                      }> = [
                        { key: 'ALL', label: 'ALL', count: pipelineCounts.ALL },
                        {
                          key: 'ACTIVE',
                          label: 'ACTIVE QUEUE',
                          count: pipelineCounts.ACTIVE,
                        },
                        {
                          key: 'CONFIRMED',
                          label: 'CONFIRMED',
                          count: pipelineCounts.CONFIRMED,
                        },
                        {
                          key: 'PROCESSING',
                          label: 'PREPARING',
                          count: pipelineCounts.PROCESSING,
                        },
                        {
                          key: 'READY_FOR_PICKUP',
                          label: 'READY PICK UP',
                          count: pipelineCounts.READY_FOR_PICKUP,
                        },
                        {
                          key: 'OUT_FOR_DELIVERY',
                          label: 'OUT DELIVERY',
                          count: pipelineCounts.OUT_FOR_DELIVERY,
                        },
                        {
                          key: 'COMPLETED',
                          label: 'COMPLETED',
                          count: pipelineCounts.COMPLETED,
                        },
                        {
                          key: 'CANCELLED',
                          label: 'CANCELLED',
                          count: pipelineCounts.CANCELLED,
                        },
                      ];

                      const fulfillmentFilterOptions: Array<{
                        key: AdminOrderFulfillmentFilter;
                        label: string;
                        count: number;
                      }> = [
                        {
                          key: 'ALL',
                          label: 'ALL FULFILLMENT',
                          count: pipelineCounts.ALL,
                        },
                        {
                          key: 'PICKUP',
                          label: 'STUDIO PICK UP',
                          count: pipelineCounts.PICKUP,
                        },
                        {
                          key: 'DELIVERY',
                          label: 'COURIER DELIVERY',
                          count: pipelineCounts.DELIVERY,
                        },
                      ];

                      return (
                        <div className="flex flex-col gap-3.5">
                          {/* Fulfillment Filter + Search */}
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              {fulfillmentFilterOptions.map((opt) => {
                                const active =
                                  orderFulfillmentFilter === opt.key;
                                return (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() =>
                                      setOrderFulfillmentFilter(opt.key)
                                    }
                                    className={`px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] border transition-colors cursor-pointer tabular-nums ${
                                      active
                                        ? 'bg-[#101010] text-[#C1FF00] border-[#101010]'
                                        : 'bg-white text-[#101010] border-[#101010]/25 hover:border-[#101010]'
                                    }`}
                                  >
                                    {opt.label} ({opt.count})
                                  </button>
                                );
                              })}
                            </div>

                            <div className="relative flex-1 lg:max-w-[360px]">
                              <label
                                htmlFor="admin-orders-search-input"
                                className="sr-only"
                              >
                                Search customer orders
                              </label>
                              <Search
                                className="w-3.5 h-3.5 text-[#101010]/55 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                                aria-hidden="true"
                              />
                              <input
                                id="admin-orders-search-input"
                                type="text"
                                value={orderSearchQuery}
                                onChange={(e) =>
                                  setOrderSearchQuery(e.target.value)
                                }
                                placeholder="SEARCH ORDER #, CODE, NAME, ITEM..."
                                className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] pl-8 pr-8 py-2 font-body text-[11.5px] tracking-[0.03em] text-[#101010] outline-none"
                              />
                              {orderSearchQuery && (
                                <button
                                  type="button"
                                  aria-label="Clear order search"
                                  onClick={() => setOrderSearchQuery('')}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#101010]/55 hover:text-[#101010] cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Status Pipeline Tabs */}
                          <div
                            role="tablist"
                            aria-label="Filter orders by fulfillment stage"
                            className="flex flex-wrap gap-1.5 pb-1 border-b border-[#101010]/15"
                          >
                            {statusFilterOptions.map((tab) => {
                              const active = orderStatusFilter === tab.key;
                              return (
                                <button
                                  key={tab.key}
                                  type="button"
                                  role="tab"
                                  aria-selected={active}
                                  onClick={() => setOrderStatusFilter(tab.key)}
                                  className={`px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] border transition-colors cursor-pointer tabular-nums ${
                                    active
                                      ? 'bg-[#C1FF00] text-[#101010] border-[#101010]'
                                      : 'bg-[#E8E7E0] text-[#101010]/80 border-transparent hover:border-[#101010]/30'
                                  }`}
                                >
                                  {tab.label} ({tab.count})
                                </button>
                              );
                            })}
                          </div>

                          {/* Bulk Selection & Batch Controls */}
                          {filteredOrders.length > 0 && (
                            <div className="bg-[#E8E7E0] border border-[#101010]/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (allVisibleSelected) {
                                      setSelectedOrderIds((prev) =>
                                        prev.filter((id) => !visibleIds.has(id))
                                      );
                                    } else {
                                      setSelectedOrderIds((prev) =>
                                        Array.from(
                                          new Set([
                                            ...prev,
                                            ...filteredOrders.map((o) => o.id),
                                          ])
                                        )
                                      );
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer"
                                >
                                  {allVisibleSelected ? (
                                    <CheckSquare
                                      className="w-4 h-4 text-[#101010]"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Square
                                      className="w-4 h-4 text-[#101010]/70"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>
                                    {allVisibleSelected
                                      ? 'DESELECT VISIBLE'
                                      : `SELECT ALL (${filteredOrders.length})`}
                                  </span>
                                </button>
                                <span className="font-body text-[10.5px] text-[#101010]/65 tabular-nums">
                                  SHOWING {filteredOrders.length} OF{' '}
                                  {branchScopedOrders.length}
                                </span>
                              </div>

                              {selectedVisibleOrders.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="bg-[#101010] text-[#C1FF00] px-2 py-1 font-body text-[10px] font-semibold tracking-[0.04em] tabular-nums">
                                    {selectedVisibleOrders.length} SELECTED
                                  </span>
                                  <button
                                    type="button"
                                    disabled={bulkUpdatingOrders}
                                    onClick={() =>
                                      void handleBulkOrderStatusChange(
                                        'PROCESSING',
                                        selectedVisibleOrders
                                      )
                                    }
                                    className="bg-white border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                                  >
                                    SET PREPARING
                                  </button>
                                  <button
                                    type="button"
                                    disabled={bulkUpdatingOrders}
                                    onClick={() =>
                                      void handleBulkOrderStatusChange(
                                        'READY_FOR_PICKUP',
                                        selectedVisibleOrders
                                      )
                                    }
                                    className="bg-white border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                                  >
                                    READY PICK UP
                                  </button>
                                  <button
                                    type="button"
                                    disabled={bulkUpdatingOrders}
                                    onClick={() =>
                                      void handleBulkOrderStatusChange(
                                        'OUT_FOR_DELIVERY',
                                        selectedVisibleOrders
                                      )
                                    }
                                    className="bg-white border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                                  >
                                    OUT DELIVERY
                                  </button>
                                  <button
                                    type="button"
                                    disabled={bulkUpdatingOrders}
                                    onClick={() =>
                                      void handleBulkOrderStatusChange(
                                        'COMPLETED',
                                        selectedVisibleOrders
                                      )
                                    }
                                    className="bg-[#C1FF00] border border-[#101010] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                                  >
                                    MARK HANDED OFF
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedOrderIds([])}
                                    className="px-2 py-1 font-body text-[10px] text-[#101010]/70 hover:text-[#101010] cursor-pointer"
                                  >
                                    CLEAR
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {filteredOrders.length === 0 ? (
                            <div className="bg-white border border-[#101010]/15 p-5 flex flex-col items-start gap-2.5">
                              <p className="font-body text-[12.5px] text-[#101010]/80">
                                No customer orders match the selected stage or search filter.
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  setOrderStatusFilter('ALL');
                                  setOrderFulfillmentFilter('ALL');
                                  setOrderSearchQuery('');
                                }}
                                className="bg-[#101010] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer"
                              >
                                RESET ORDER FILTERS
                              </button>
                            </div>
                          ) : (
                            <ul className="flex flex-col gap-3">
                              {filteredOrders.map((order) => {
                                const isSelected = selectedOrderIds.includes(
                                  order.id
                                );
                                const nextAction = getNextOrderStatusAction(
                                  order.status,
                                  order.fulfillmentType
                                );
                                const workflowSteps = getOrderWorkflowSteps(
                                  order.fulfillmentType
                                );
                                const activeStepIdx = getOrderWorkflowStepIndex(
                                  order.status,
                                  order.fulfillmentType
                                );

                                return (
                                  <li
                                    key={order.id}
                                    className={`bg-white border p-4 flex flex-col gap-3 transition-colors ${
                                      isSelected
                                        ? 'border-[#101010] ring-1 ring-[#101010]'
                                        : 'border-[#101010]/20'
                                    }`}
                                  >
                                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                                      <div className="flex items-start gap-3 min-w-0 flex-1">
                                        <button
                                          type="button"
                                          aria-label={`Select order ${order.orderNumber}`}
                                          aria-pressed={isSelected}
                                          onClick={() =>
                                            handleToggleSelectOrder(order.id)
                                          }
                                          className="mt-0.5 text-[#101010] cursor-pointer shrink-0"
                                        >
                                          {isSelected ? (
                                            <CheckSquare className="w-4 h-4" />
                                          ) : (
                                            <Square className="w-4 h-4 text-[#101010]/50 hover:text-[#101010]" />
                                          )}
                                        </button>

                                        <div className="min-w-0 flex-1">
                                          <div className="flex flex-wrap items-center gap-2">
                                            <p className="font-display font-black text-[15px] tracking-[-0.02em] text-[#101010] tabular-nums">
                                              #{order.orderNumber} ·{' '}
                                              {order.customerName.toUpperCase()}
                                            </p>
                                            <span className="bg-[#E8E7E0] border border-[#101010]/25 text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                                              {order.branchName ||
                                                resolveBranchShortLabel(
                                                  order.branchId,
                                                  shops
                                                )}
                                            </span>
                                            {order.verificationCode && (
                                              <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em] tabular-nums">
                                                {order.verificationCode}
                                              </span>
                                            )}
                                            <span className="inline-flex items-center gap-1 border border-[#101010]/25 px-2 py-0.5 font-body text-[10px] tracking-[0.03em] text-[#101010] tabular-nums">
                                              {order.fulfillmentType ===
                                              'PICKUP' ? (
                                                <Store
                                                  className="w-3 h-3"
                                                  aria-hidden="true"
                                                />
                                              ) : (
                                                <Truck
                                                  className="w-3 h-3"
                                                  aria-hidden="true"
                                                />
                                              )}
                                              <span>
                                                {order.fulfillmentType ===
                                                'PICKUP'
                                                  ? 'PICK UP'
                                                  : typeof order.driverDeliveryFee ===
                                                        'number' &&
                                                      order.driverDeliveryFee > 0
                                                    ? `DELIVERY · ${order.deliveryDistanceKm ?? 0}KM (${formatCurrency(order.driverDeliveryFee)} DRIVER)`
                                                    : 'DELIVERY (DRIVER FEE)'}
                                              </span>
                                            </span>
                                            <span
                                              className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                                                order.paymentStatus === 'PAID'
                                                  ? 'bg-[#C1FF00] text-[#101010] border border-[#101010] font-semibold'
                                                  : order.paymentMethod ===
                                                      'PAYPAL_BRAINTREE'
                                                    ? 'bg-[#101010] text-[#F1F0EA]'
                                                    : 'bg-[#E8E7E0] text-[#101010]'
                                              }`}
                                            >
                                              {order.paymentMethod ===
                                              'PAYPAL_BRAINTREE'
                                                ? order.paymentStatus === 'PAID'
                                                  ? 'BRAINTREE PAID'
                                                  : 'BRAINTREE PENDING'
                                                : 'PAY ON ARRIVAL'}
                                            </span>
                                            {order.deliveryCoordinates && (
                                              <a
                                                href={buildGoogleMapsPinUrl(
                                                  order.deliveryCoordinates
                                                )}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="font-body text-[10px] font-semibold tracking-[0.03em] text-[#101010] underline underline-offset-4 hover:text-[#101010]/70"
                                              >
                                                DROP PIN
                                              </a>
                                            )}
                                          </div>
                                          <p className="mt-1 font-body text-[11px] text-[#101010]/70 truncate">
                                            {order.email}
                                            {order.customerPhone
                                              ? ` · ${order.customerPhone}`
                                              : ''}{' '}
                                            · {order.itemCount} PIECE
                                            {order.itemCount === 1 ? '' : 'S'} ·{' '}
                                            {order.items
                                              .map(
                                                (i) =>
                                                  `${i.name} (${i.size}×${i.quantity})`
                                              )
                                              .join(', ')}
                                          </p>
                                          {order.deliveryNote && (
                                            <p className="mt-0.5 font-body text-[11px] text-[#101010]/80 truncate">
                                              NOTE: {order.deliveryNote}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                                        <span className="font-display font-black text-[16px] text-[#101010] tabular-nums mr-1">
                                          {formatCurrency(order.total)}
                                        </span>

                                        {nextAction && (
                                          <button
                                            type="button"
                                            disabled={
                                              updatingOrderId === order.id
                                            }
                                            onClick={() =>
                                              void handleOrderStatusChange(
                                                order.id,
                                                nextAction.nextStatus,
                                                Boolean(
                                                  order.isLocalGuestPreview
                                                )
                                              )
                                            }
                                            className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45 whitespace-nowrap"
                                          >
                                            <span>{nextAction.buttonLabel}</span>
                                            <ArrowRight
                                              className="w-3 h-3"
                                              aria-hidden="true"
                                            />
                                          </button>
                                        )}

                                        {order.status !== 'CANCELLED' &&
                                          order.status !== 'COMPLETED' && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openQrScannerForOrder(order)
                                              }
                                              className="inline-flex items-center gap-1 border border-[#101010] bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap"
                                            >
                                              <QrCode
                                                className="w-3 h-3"
                                                aria-hidden="true"
                                              />
                                              <span>SCAN QR</span>
                                            </button>
                                          )}

                                        <select
                                          aria-label={`Fulfillment status for order ${order.orderNumber}`}
                                          disabled={
                                            updatingOrderId === order.id
                                          }
                                          value={order.status}
                                          onChange={(e) =>
                                            void handleOrderStatusChange(
                                              order.id,
                                              e.target.value as OrderStatus,
                                              Boolean(order.isLocalGuestPreview)
                                            )
                                          }
                                          className="bg-[#F8F7F3] border border-[#101010]/25 px-2.5 py-1.5 font-body text-[10.5px] tracking-[0.03em] text-[#101010] cursor-pointer"
                                        >
                                          {ORDER_STATUS_OPTIONS.map(
                                            (statusOpt) => (
                                              <option
                                                key={statusOpt}
                                                value={statusOpt}
                                              >
                                                {formatOrderStatusLabel(
                                                  statusOpt
                                                )}
                                              </option>
                                            )
                                          )}
                                        </select>

                                        {onCancelOrder &&
                                          order.status !== 'CANCELLED' &&
                                          order.status !== 'COMPLETED' && (
                                            <button
                                              type="button"
                                              disabled={
                                                cancellingOrderId === order.id
                                              }
                                              onClick={() =>
                                                void handleCancelAndRestockOrder(
                                                  order
                                                )
                                              }
                                              className="inline-flex items-center gap-1 border border-[#991b1b]/40 hover:bg-[#991b1b] hover:text-white text-[#991b1b] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45 whitespace-nowrap"
                                            >
                                              <RotateCcw
                                                className="w-3 h-3"
                                                aria-hidden="true"
                                              />
                                              <span>
                                                {cancellingOrderId === order.id
                                                  ? 'RESTOCKING...'
                                                  : 'CANCEL & RESTOCK'}
                                              </span>
                                            </button>
                                          )}
                                      </div>
                                    </div>

                                    {/* Visual 4-Step Pipeline Rail */}
                                    {order.status === 'CANCELLED' ? (
                                      <div className="bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] text-[#991b1b]">
                                        ORDER CANCELLED &amp; STOCK RETURNED
                                      </div>
                                    ) : (
                                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                                        {workflowSteps.map((step, sIdx) => {
                                          const reached = sIdx <= activeStepIdx;
                                          const isCurrent =
                                            sIdx === activeStepIdx;
                                          return (
                                            <button
                                              key={step.status}
                                              type="button"
                                              disabled={
                                                updatingOrderId === order.id
                                              }
                                              onClick={() =>
                                                void handleOrderStatusChange(
                                                  order.id,
                                                  step.status,
                                                  Boolean(
                                                    order.isLocalGuestPreview
                                                  )
                                                )
                                              }
                                              className={`px-2.5 py-1.5 border text-left font-body text-[9.5px] font-semibold tracking-[0.04em] flex items-center justify-between gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                                                isCurrent
                                                  ? 'bg-[#101010] text-[#C1FF00] border-[#101010]'
                                                  : reached
                                                    ? 'bg-[#C1FF00]/45 text-[#101010] border-[#101010]/40'
                                                    : 'bg-[#F8F7F3] text-[#101010]/50 border-[#101010]/15 hover:border-[#101010]'
                                              }`}
                                            >
                                              <span className="truncate">
                                                0{sIdx + 1} · {step.label}
                                              </span>
                                              {reached && (
                                                <Check
                                                  className="w-3 h-3 shrink-0"
                                                  aria-hidden="true"
                                                />
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })()
                  )}
                </section>
                ) : (
                  <section
                    aria-labelledby="team-operations-guide-heading"
                    data-testid="team-orders-scope-card"
                    className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        TEAM PORTAL · SCOPED ORDER ACCESS
                      </p>
                      <h3
                        id="team-operations-guide-heading"
                        className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010]"
                      >
                        STOREWIDE ORDER DIRECTORY RESTRICTED TO ADMIN
                      </h3>
                      <p className="mt-1 font-body text-[12px] leading-[1.5] text-[#101010]/75">
                        Use <strong>Verify Customer Purchase Code</strong> or <strong>Scan Account QR Code</strong> above to match and advance any Studio Pick Up order, or switch to <strong>Courier Dispatch</strong> for active deliveries.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('DISPATCH')}
                      className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>OPEN COURIER DISPATCH</span>
                    </button>
                  </section>
                )}

                {/* Backend Audit Log (Admin Only) */}
                {roleCaps.canViewAuditLogs && (
                <section
                  aria-labelledby="records-audit-log-heading"
                  className="bg-[#E8E7E0] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
                >
                  <div className="border-b border-[#101010]/15 pb-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        EXPRESS SERVER ACTIVITY TRAIL
                      </p>
                      <h3
                        id="records-audit-log-heading"
                        className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010]"
                      >
                        BACKEND AUDIT LOG ({auditLogs.length})
                      </h3>
                    </div>
                    <button
                      type="button"
                      disabled={auditLoading}
                      onClick={() => void loadAuditLogs()}
                      className="inline-flex items-center gap-1.5 border border-[#101010]/30 hover:border-[#101010] bg-white px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${auditLoading ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>REFRESH</span>
                    </button>
                  </div>

                  {auditLogs.length === 0 ? (
                    <p className="font-body text-[12.5px] text-[#101010]/70">
                      {auditLoading
                        ? 'Loading server audit trail...'
                        : 'No backend events logged yet in this server instance.'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#101010]/10 max-h-[280px] overflow-y-auto bg-white border border-[#101010]/15">
                      {auditLogs.slice(0, 30).map((entry) => (
                        <li
                          key={entry.id}
                          className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                        >
                          <div className="min-w-0">
                            <span className="inline-block bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[9px] font-semibold tracking-[0.04em] mr-2">
                              {entry.action}
                            </span>
                            <span className="font-body text-[12px] text-[#101010]">
                              {entry.summary}
                            </span>
                          </div>
                          <span className="font-body text-[10.5px] text-[#101010]/60 tabular-nums shrink-0">
                            {entry.actorLabel} ·{' '}
                            {formatShortTimestamp(entry.createdAtMs)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                )}
              </div>
            )}

            {activeTab === 'WAITLIST' && roleCaps.canViewWaitlist && (
              <div className="flex flex-col gap-8">
                {/* Exclusive Production & Waitlist Dispatch Banner */}
                <section
                  aria-labelledby="vip-waitlist-dispatch-heading"
                  className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-5 sm:p-6 flex flex-col gap-5"
                >
                  <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/15 pb-4">
                    <div>
                      <p className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
                        <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>EXCLUSIVE CLOTHES PRODUCTION &amp; VIP QUEUE</span>
                      </p>
                      <h3
                        id="vip-waitlist-dispatch-heading"
                        className="mt-1 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#F1F0EA]"
                      >
                        TOP-CUSTOMER WAITLIST DISPATCH
                      </h3>
                      <p className="mt-1 font-body text-[12px] text-[#F1F0EA]/75">
                        Qualification rule: {TOP_CUSTOMER_MIN_ORDERS}+ orders, $
                        {TOP_CUSTOMER_MIN_SPENT}+ spent, or{' '}
                        {TOP_CUSTOMER_MIN_UNITS}+ pieces bought.
                      </p>
                    </div>

                    {isAdminManager && (
                      <button
                        type="button"
                        disabled={invitingAllWaitlist || waitingVipCount === 0}
                        onClick={handleInviteAllWaiting}
                        className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] disabled:bg-white/15 disabled:text-white/40 text-[#101010] px-4 py-3 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {invitingAllWaitlist
                            ? 'INVITING...'
                            : `NOTIFY ALL WAITING (${waitingVipCount})`}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-[#1B1B1B] border border-white/15 p-3.5">
                      <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/65">
                        EXCLUSIVE PIECES PRODUCED
                      </span>
                      <p className="mt-1 font-display font-black text-[26px] text-[#C1FF00] tabular-nums">
                        {exclusiveProducts.length}
                      </p>
                    </div>
                    <div className="bg-[#1B1B1B] border border-white/15 p-3.5">
                      <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/65">
                        VIP WAITLIST MEMBERS
                      </span>
                      <p className="mt-1 font-display font-black text-[26px] text-[#F1F0EA] tabular-nums">
                        {waitlistEntries.length}
                      </p>
                    </div>
                    <div className="bg-[#1B1B1B] border border-white/15 p-3.5">
                      <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/65">
                        WAITING FOR INVITE
                      </span>
                      <p className="mt-1 font-display font-black text-[26px] text-[#F1F0EA] tabular-nums">
                        {waitingVipCount}
                      </p>
                    </div>
                  </div>

                  {exclusiveProducts.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {exclusiveProducts.map((piece) => (
                        <button
                          key={piece.id}
                          type="button"
                          onClick={() => onSelectProduct(piece)}
                          className="inline-flex items-center gap-2 border border-[#C1FF00]/50 bg-[#1B1B1B] hover:border-[#C1FF00] px-3 py-1.5 font-body text-[11px] text-[#F1F0EA] cursor-pointer"
                        >
                          <span className="text-[#C1FF00] font-semibold">
                            {piece.sku}
                          </span>
                          <span>{piece.name}</span>
                          <span className="text-[#F1F0EA]/60 tabular-nums">
                            ({statsMap[piece.id]?.stockOverride ?? piece.stock ?? 25} LEFT)
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="font-body text-[12px] text-[#F1F0EA]/70">
                      No exclusive garments published yet. Enable &ldquo;EXCLUSIVE RELEASE (TOP CUSTOMERS ONLY)&rdquo; in the Add Cloth tab when producing VIP drops.
                    </p>
                  )}

                  {!isAdminManager && (
                    <div className="bg-[#1B1B1B] border border-white/15 px-3.5 py-2.5 font-body text-[11.5px] text-[#F1F0EA]/80">
                      Storewide VIP waitlist directories and one-click invitations are managed by the primary/root admin ({ADMIN_EMAIL}).
                    </div>
                  )}

                  {waitlistNotice && (
                    <p
                      role="status"
                      className="font-body text-[12px] bg-[#C1FF00] text-[#101010] px-3.5 py-2.5 font-semibold"
                    >
                      {waitlistNotice}
                    </p>
                  )}

                  {waitlistError && (
                    <p
                      role="alert"
                      className="font-body text-[12px] text-[#fca5a5] bg-[#7f1d1d]/40 border border-[#f87171]/40 px-3.5 py-2.5"
                    >
                      {waitlistError}
                    </p>
                  )}
                </section>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                  {/* Left: VIP Waitlist Roster */}
                  <section
                    aria-labelledby="vip-waitlist-roster-heading"
                    className="lg:col-span-6 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
                  >
                    <div className="border-b border-[#101010]/15 pb-3">
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        VERIFIED SIGN-UPS
                      </p>
                      <h3
                        id="vip-waitlist-roster-heading"
                        className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]"
                      >
                        WAITLIST QUEUE ({waitlistEntries.length})
                      </h3>
                    </div>

                    {waitlistEntries.length === 0 ? (
                      <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-3">
                        No verified Top Customers have joined the exclusive waitlist yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#101010]/15">
                        {waitlistEntries.map((entry) => (
                          <li
                            key={entry.userId}
                            className="py-3.5 flex flex-col gap-3"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="font-body text-[13px] font-semibold text-[#101010]">
                                    {entry.customerName.toUpperCase()}
                                  </p>
                                  <span
                                    className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                                      entry.status === 'INVITED'
                                        ? 'bg-[#C1FF00] text-[#101010] font-semibold'
                                        : 'bg-[#101010] text-[#F1F0EA]'
                                    }`}
                                  >
                                    {entry.status}
                                  </span>
                                </div>
                                <p className="font-body text-[12px] text-[#101010]/70 truncate">
                                  {entry.email}
                                </p>
                                <p className="mt-0.5 font-body text-[11px] text-[#101010]/75 tabular-nums">
                                  {entry.ordersCount} ORDERS · $
                                  {entry.totalSpent} · {entry.totalUnitsBought}{' '}
                                  PCS · PREF {entry.preferredCategory} (
                                  {entry.preferredSize})
                                </p>
                              </div>

                              {isAdminManager && (
                                <button
                                  type="button"
                                  disabled={updatingWaitlistUid === entry.userId}
                                  onClick={() => handleToggleWaitlistStatus(entry)}
                                  className="border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 self-start"
                                >
                                  {updatingWaitlistUid === entry.userId
                                    ? 'SAVING...'
                                    : entry.status === 'INVITED'
                                      ? 'SET WAITING'
                                      : 'MARK INVITED'}
                                </button>
                              )}
                            </div>

                            {isAdminManager && (
                              <div className="flex flex-wrap items-center gap-2">
                                <a
                                  href={buildWaitlistMailtoHref(entry)}
                                  className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em]"
                                >
                                  <Mail className="w-3 h-3" aria-hidden="true" />
                                  <span>EMAIL VIP INVITE</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleCopyInviteNote(entry)}
                                  className="inline-flex items-center gap-1.5 border border-[#101010]/25 hover:border-[#101010] bg-white px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
                                >
                                  {copiedWaitlistUid === entry.userId ? (
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                  ) : (
                                    <Copy className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>
                                    {copiedWaitlistUid === entry.userId
                                      ? 'COPIED NOTE'
                                      : 'COPY INVITE NOTE'}
                                  </span>
                                </button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {/* Right: Top Buyers Leaderboard */}
                  <section
                    aria-labelledby="top-buyers-leaderboard-heading"
                    className="lg:col-span-6 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
                  >
                    <div className="border-b border-[#101010]/15 pb-3">
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        ORDER HISTORY STANDINGS
                      </p>
                      <h3
                        id="top-buyers-leaderboard-heading"
                        className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]"
                      >
                        TOP BUYERS LEADERBOARD ({topCustomerLeaderboard.length})
                      </h3>
                    </div>

                    {topCustomerLeaderboard.length === 0 ? (
                      <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-3">
                        Customer purchase standings appear automatically as orders are recorded.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#101010]/15">
                        {topCustomerLeaderboard.map((buyer, idx) => (
                          <li
                            key={buyer.buyerUid}
                            className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-body text-[11px] font-semibold text-[#101010]/55 tabular-nums">
                                  #{idx + 1}
                                </span>
                                <p className="font-body text-[13px] font-semibold text-[#101010] truncate">
                                  {buyer.customerName.toUpperCase()}
                                </p>
                                <span
                                  className={`px-2 py-0.5 font-body text-[9px] tracking-[0.04em] ${
                                    buyer.isEligible
                                      ? 'bg-[#C1FF00] text-[#101010] font-semibold'
                                      : 'bg-[#E8E7E0] text-[#101010]/65'
                                  }`}
                                >
                                  {buyer.isEligible
                                    ? 'VIP QUALIFIED'
                                    : 'BELOW THRESHOLD'}
                                </span>
                                {buyer.onWaitlist && (
                                  <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[9px] tracking-[0.04em]">
                                    WAITLIST: {buyer.waitlistStatus}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 font-body text-[11px] text-[#101010]/70 truncate">
                                {buyer.email}
                              </p>
                            </div>

                            <div className="text-right tabular-nums shrink-0">
                              <p className="font-display font-black text-[16px] text-[#101010]">
                                {formatCurrency(buyer.totalSpent)}
                              </p>
                              <p className="font-body text-[10px] text-[#101010]/65">
                                {buyer.ordersCount} ORDERS ·{' '}
                                {buyer.totalUnitsBought} PCS
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              </div>
            )}

            {activeTab === 'TEAM' && roleCaps.canManageTeam && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left: Add Team Member Form (Root Admin assigns Branch Admins & Team; Branch Admin assigns Branch Team only) */}
                <div className="lg:col-span-5 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-5">
                  <div className="border-b border-[#101010]/15 pb-3">
                    <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                      {roleCaps.canManageBranchAdmins
                        ? 'ROOT ADMIN · BRANCH ADMIN & TEAM INVITATIONS'
                        : `BRANCH ADMIN (${roleCaps.branchName}) · TEAM INVITATIONS`}
                    </p>
                    <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
                      {roleCaps.canManageBranchAdmins
                        ? 'INVITE BRANCH ADMIN OR TEAM'
                        : 'INVITE BRANCH TEAM'}
                    </h3>
                  </div>

                  {isAdminManager ? (
                    <form
                      onSubmit={handleTeamSubmit}
                      noValidate
                      className="flex flex-col gap-4"
                    >
                      <div>
                        <label
                          htmlFor="team-member-name"
                          className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                        >
                          TEAM MEMBER NAME *
                        </label>
                        <input
                          id="team-member-name"
                          type="text"
                          maxLength={80}
                          value={teamForm.name}
                          onChange={(e) => {
                            setTeamForm((prev) => ({
                              ...prev,
                              name: e.target.value,
                            }));
                            if (teamErrors.name) {
                              setTeamErrors((prev) => ({
                                ...prev,
                                name: undefined,
                              }));
                            }
                          }}
                          placeholder="Maya Lin"
                          className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                        />
                        {teamErrors.name && (
                          <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                            {teamErrors.name}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="team-member-email"
                          className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                        >
                          MEMBER ACCOUNT EMAIL *
                        </label>
                        <input
                          id="team-member-email"
                          type="email"
                          maxLength={120}
                          value={teamForm.email}
                          onChange={(e) => {
                            setTeamForm((prev) => ({
                              ...prev,
                              email: e.target.value,
                            }));
                            if (teamErrors.email) {
                              setTeamErrors((prev) => ({
                                ...prev,
                                email: undefined,
                              }));
                            }
                          }}
                          placeholder="teammate@bernos.studio"
                          className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
                        />
                        {teamErrors.email && (
                          <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                            {teamErrors.email}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="team-member-branch"
                          className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                        >
                          ASSIGNED BRANCH *
                        </label>
                        {roleCaps.canManageBranchAdmins ? (
                          <select
                            id="team-member-branch"
                            value={teamForm.branchId || defaultInviteBranchId}
                            onChange={(e) => {
                              const nextId = normalizeBranchId(e.target.value);
                              const shopMatch = shops.find(
                                (s) => s.id === nextId
                              );
                              setTeamForm((prev) => ({
                                ...prev,
                                branchId: nextId,
                                branchName:
                                  shopMatch?.name ||
                                  resolveBranchShortLabel(nextId, shops),
                              }));
                            }}
                            className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none cursor-pointer"
                          >
                            {shops.map((shop) => (
                              <option key={shop.id} value={shop.id}>
                                {shop.shortLabel} — {shop.city.toUpperCase()} ({shop.country.toUpperCase()})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div
                            id="team-member-branch"
                            className="w-full bg-[#E8E7E0] border border-[#101010]/25 px-3.5 py-2.5 font-body text-[12px] font-semibold tracking-[0.03em] text-[#101010] flex items-center justify-between"
                          >
                            <span>{roleCaps.branchName}</span>
                            <Lock className="w-3.5 h-3.5 text-[#101010]/60" aria-hidden="true" />
                          </div>
                        )}
                      </div>

                      <div>
                        <span className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5">
                          ACCESS ROLE
                        </span>
                        {roleCaps.canManageBranchAdmins ? (
                          <div className="grid grid-cols-2 gap-2">
                            {(['TEAM', 'ADMIN'] as TeamMemberRole[]).map(
                              (role) => {
                                const active = teamForm.role === role;
                                return (
                                  <button
                                    key={role}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() =>
                                      setTeamForm((prev) => ({ ...prev, role }))
                                    }
                                    className={`border py-2.5 px-3 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer text-left ${
                                      active
                                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                                    }`}
                                  >
                                    <span className="block font-semibold">
                                      {role === 'ADMIN' ? 'BRANCH ADMIN' : 'BRANCH TEAM'}
                                    </span>
                                    <span className="block text-[10px] opacity-75 mt-0.5">
                                      {role === 'ADMIN'
                                        ? 'Runs assigned branch · Staff, Orders, Catalog, Dispatch'
                                        : 'Operations Only · Branch Orders, QR Verify, Stock'}
                                    </span>
                                  </button>
                                );
                              }
                            )}
                          </div>
                        ) : (
                          <div className="border border-[#101010] bg-[#101010] text-[#C1FF00] py-2.5 px-3 font-body text-[11px] tracking-[0.03em]">
                            <span className="block font-semibold">
                              BRANCH TEAM ({roleCaps.branchName})
                            </span>
                            <span className="block text-[10px] text-[#F1F0EA]/75 mt-0.5">
                              Branch Admins are appointed exclusively by Root Admin ({ADMIN_EMAIL}).
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="bg-[#E8E7E0] border border-[#101010]/15 px-3.5 py-2.5 font-body text-[11px] leading-[1.45] text-[#101010]/80">
                        Colleagues receive a single-use setup link scoped to their assigned branch (valid 72h) and must set a strong password (10+ chars, uppercase, lowercase, number, special character, no spaces).
                      </div>

                      {teamSuccessMsg && (
                        <p
                          role="status"
                          className="font-body text-[12px] text-[#101010] bg-[#C1FF00]/40 border border-[#101010] px-3.5 py-2.5"
                        >
                          {teamSuccessMsg}
                        </p>
                      )}

                      {issuedInvite && (
                        <div className="bg-[#101010] text-[#F1F0EA] border-2 border-[#C1FF00] p-4 flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-body text-[10px] font-semibold tracking-[0.05em] text-[#C1FF00]">
                              {issuedInvite.emailSent
                                ? 'INVITE EMAIL SENT + SETUP LINK READY'
                                : 'SINGLE-USE SETUP LINK READY'}
                            </span>
                            <span className="font-body text-[10px] text-white/75">
                              {issuedInvite.role === 'ADMIN' ? 'BRANCH ADMIN' : 'TEAM'} ·{' '}
                              {issuedInvite.branchName ||
                                resolveBranchShortLabel(issuedInvite.branchId, shops)}
                            </span>
                          </div>
                          <input
                            type="text"
                            readOnly
                            aria-label="Generated team invitation link"
                            value={issuedInvite.inviteUrl}
                            onFocus={(e) => e.currentTarget.select()}
                            className="w-full bg-black/50 border border-white/25 px-3 py-2 font-body text-[11px] text-[#C1FF00] select-all outline-none"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopyIssuedInvite('LINK')}
                              className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer"
                            >
                              {inviteCopiedType === 'LINK' ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {inviteCopiedType === 'LINK' ? 'LINK COPIED' : 'COPY INVITE LINK'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyIssuedInvite('MESSAGE')}
                              className="inline-flex items-center gap-1.5 border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer"
                            >
                              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {inviteCopiedType === 'MESSAGE' ? 'MESSAGE COPIED' : 'COPY INVITE NOTE'}
                              </span>
                            </button>
                            <a
                              href={issuedInvite.inviteUrl}
                              className="inline-flex items-center gap-1 border border-white/20 hover:border-white text-white/80 hover:text-white px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em]"
                            >
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              <span>OPEN</span>
                            </a>
                          </div>
                        </div>
                      )}

                      {teamActionError && (
                        <p
                          role="alert"
                          className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                        >
                          {teamActionError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={teamSubmitting}
                        className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {teamSubmitting
                            ? 'SENDING INVITATION...'
                            : 'SEND INVITATION LINK'}
                        </span>
                      </button>
                    </form>
                  ) : (
                    <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 font-body text-[13px] leading-[1.5] text-[#101010]/80">
                      You have <strong>TEAM</strong> access to verify customer QR codes, advance active order fulfillment, settle courier handoffs, and update SKU inventory counts. Only the Root Admin or Branch Admin can manage branch staff.
                    </div>
                  )}
                </div>

                {/* Right: Active Team Directory */}
                <div className="lg:col-span-7 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
                  <div className="border-b border-[#101010]/15 pb-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                        {roleCaps.canViewAllBranches
                          ? activeBranchFilter === 'ALL'
                            ? 'ALL BRANCHES · ROOT ADMIN HIERARCHY'
                            : `FILTERED BRANCH: ${resolveBranchShortLabel(activeBranchFilter, shops)}`
                          : `SCOPED BRANCH ROSTER: ${roleCaps.branchName}`}
                      </p>
                      <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
                        TEAM DIRECTORY ({summary.activeTeamCount} ACTIVE)
                      </h3>
                    </div>
                  </div>

                  <ul className="divide-y divide-[#101010]/15">
                    {/* Root Owner */}
                    <li className="py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-body text-[13px] font-semibold text-[#101010]">
                            PRIMARY ROOT OWNER
                          </p>
                          <span className="border border-[#101010] bg-white px-2 py-0.5 font-body text-[9.5px] font-semibold tracking-[0.04em] text-[#101010]">
                            ALL BRANCHES
                          </span>
                        </div>
                        <p className="font-body text-[12px] text-[#101010]/70 truncate">
                          {ADMIN_EMAIL}
                        </p>
                      </div>
                      <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] shrink-0">
                        ROOT ADMIN
                      </span>
                    </li>

                    {branchScopedTeam.length === 0 ? (
                      <li className="py-6 font-body text-[13px] text-[#101010]/70">
                        No branch staff assigned in this view yet. Invite a colleague on the left so they can set their password and activate access for their branch.
                      </li>
                    ) : (
                      branchScopedTeam.map((member) => {
                        const memberBranchId = normalizeBranchId(member.branchId);
                        const memberBranchLabel =
                          member.branchName ||
                          resolveBranchShortLabel(memberBranchId, shops);
                        const memberManageable = canManageMemberRow(member);
                        const latestInvite = teamInvites.find(
                          (inv) => inv.email.toLowerCase() === member.email.toLowerCase()
                        );
                        const inviteBadge =
                          latestInvite?.status === 'CONSUMED'
                            ? {
                                label: 'PASSWORD SET',
                                cls: 'bg-[#101010] text-[#C1FF00]',
                              }
                            : latestInvite?.status === 'PENDING'
                              ? {
                                  label: 'INVITE PENDING',
                                  cls: 'border border-[#101010] bg-white text-[#101010]',
                                }
                              : latestInvite?.status === 'EXPIRED'
                                ? {
                                    label: 'INVITE EXPIRED',
                                    cls: 'bg-[#fee2e2] text-[#991b1b]',
                                  }
                                : null;

                        return (
                          <li
                            key={member.id}
                            className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-body text-[13px] font-semibold text-[#101010]">
                                  {member.name.toUpperCase()}
                                </p>
                                <span className="border border-[#101010]/30 bg-white px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.03em] text-[#101010]">
                                  {memberBranchLabel}
                                </span>
                                <span
                                  className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                                    member.role === 'ADMIN'
                                      ? 'bg-[#101010] text-[#C1FF00]'
                                      : 'bg-[#E8E7E0] text-[#101010]'
                                  }`}
                                >
                                  {member.role === 'ADMIN'
                                    ? 'BRANCH ADMIN'
                                    : 'TEAM'}
                                </span>
                                <span
                                  className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                                    member.status === 'ACTIVE'
                                      ? 'bg-[#C1FF00] text-[#101010]'
                                      : 'bg-[#101010]/15 text-[#101010]/70'
                                  }`}
                                >
                                  {member.status}
                                </span>
                                {inviteBadge && (
                                  <span
                                    className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${inviteBadge.cls}`}
                                  >
                                    {inviteBadge.label}
                                  </span>
                                )}
                              </div>
                              <p className="font-body text-[12px] text-[#101010]/70 truncate">
                                {member.email}
                              </p>
                            </div>

                            {memberManageable ? (
                              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                <button
                                  type="button"
                                  disabled={teamActionId === member.id}
                                  onClick={() => handleResendTeamInvite(member)}
                                  aria-label={`Send or resend invitation link for ${member.name}`}
                                  title="Send or regenerate single-use password setup link"
                                  className="inline-flex items-center gap-1 border border-[#101010]/30 hover:border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] bg-white px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] text-[#101010] transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Send className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {latestInvite ? 'RESEND' : 'SEND INVITE'}
                                  </span>
                                </button>
                                {roleCaps.canManageBranchAdmins && (
                                  <>
                                    <select
                                      aria-label={`Branch for ${member.name}`}
                                      disabled={teamActionId === member.id}
                                      value={memberBranchId}
                                      onChange={(e) =>
                                        void handleChangeTeamBranch(
                                          member,
                                          e.target.value
                                        )
                                      }
                                      className="bg-white border border-[#101010]/25 px-2 py-1.5 font-body text-[10.5px] tracking-[0.03em] text-[#101010] cursor-pointer max-w-[160px]"
                                    >
                                      {!shops.some(
                                        (s) => s.id === memberBranchId
                                      ) && (
                                        <option value={memberBranchId}>
                                          {memberBranchLabel}
                                        </option>
                                      )}
                                      {shops.map((shop) => (
                                        <option key={shop.id} value={shop.id}>
                                          {shop.shortLabel}
                                        </option>
                                      ))}
                                    </select>
                                    <select
                                      aria-label={`Role for ${member.name}`}
                                      disabled={teamActionId === member.id}
                                      value={member.role}
                                      onChange={(e) =>
                                        handleChangeTeamRole(
                                          member,
                                          e.target.value as TeamMemberRole
                                        )
                                      }
                                      className="bg-white border border-[#101010]/25 px-2.5 py-1.5 font-body text-[11px] tracking-[0.03em] text-[#101010] cursor-pointer"
                                    >
                                      <option value="TEAM">TEAM</option>
                                      <option value="ADMIN">BRANCH ADMIN</option>
                                    </select>
                                  </>
                                )}
                                <button
                                  type="button"
                                  disabled={teamActionId === member.id}
                                  onClick={() => handleToggleTeamStatus(member)}
                                  aria-label={
                                    member.status === 'ACTIVE'
                                      ? `Pause access for ${member.name}`
                                      : `Activate access for ${member.name}`
                                  }
                                  title={
                                    member.status === 'ACTIVE'
                                      ? 'Pause access'
                                      : 'Reactivate access'
                                  }
                                  className="p-1.5 border border-[#101010]/25 hover:border-[#101010] text-[#101010] cursor-pointer disabled:opacity-40"
                                >
                                  {member.status === 'ACTIVE' ? (
                                    <PauseCircle className="w-4 h-4" />
                                  ) : (
                                    <PlayCircle className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={teamActionId === member.id}
                                  onClick={() => handleRemoveMember(member)}
                                  aria-label={`Remove ${member.name} from team`}
                                  className="p-1.5 border border-[#101010]/25 hover:border-[#991b1b] hover:text-[#991b1b] text-[#101010]/75 cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <span className="border border-[#101010]/25 bg-white px-2.5 py-1 font-body text-[10px] tracking-[0.03em] text-[#101010]/75 shrink-0">
                                {member.role === 'ADMIN'
                                  ? 'BRANCH ADMIN · ROOT ONLY'
                                  : member.role}
                              </span>
                            )}
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              </div>
            )}

            {activeTab === 'SHOPS' && roleCaps.canManageShops && (
              <AdminShopLocationsTab
                shops={shops}
                activeShop={activeShop}
                deletedDefaultShopIds={deletedDefaultShopIds}
                isAdminManager={isAdminManager}
                onSelectActiveShop={
                  onSelectActiveShop ?? (async () => Promise.resolve())
                }
                onSaveCustomShop={
                  onSaveCustomShop ?? (async () => Promise.resolve())
                }
                onDeleteCustomShop={
                  onDeleteCustomShop ?? (async () => Promise.resolve())
                }
                onRestoreDefaultShops={onRestoreDefaultShops}
              />
            )}
          </div>
        )}
      </div>

      <OrderQrScannerModal
        isOpen={qrScannerOpen}
        onClose={() => {
          setQrScannerOpen(false);
          setQrScannerTargetOrder(null);
        }}
        orders={branchScopedOrders}
        targetOrder={qrScannerTargetOrder}
        onLookupRemoteByCode={onLookupOrderByCode}
        onOrderMatched={(matchedOrder) => {
          setMatchedLookupOrder(matchedOrder);
          setCodeInput(matchedOrder.verificationCode);
          setLookupAttemptedCode(matchedOrder.verificationCode);
          setLookupError(null);
        }}
        onAdvanceOrderStatus={async (matchedOrder, nextStatus) => {
          await handleOrderStatusChange(
            matchedOrder.id,
            nextStatus,
            Boolean(matchedOrder.isLocalGuestPreview)
          );
          setRecordsNotice(
            `QR VERIFIED & UPDATED ORDER #${matchedOrder.orderNumber} TO ${formatOrderStatusLabel(nextStatus)}.`
          );
        }}
      />
    </div>
  );
}
