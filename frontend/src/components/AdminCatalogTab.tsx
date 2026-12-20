import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  Check,
  Crown,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  FIT_SLOT_CATEGORIES,
  type FitProfile,
  type FitSlotCategory,
  type GarmentSilhouette,
  type ProductColorVariant,
  type ProductItem,
} from '../data/collection';
import {
  ALLOWED_CLOTH_SIZES,
  buildClothDocumentPayload,
  buildClothUpdatePayload,
  CLOTH_SILHOUETTES_BY_CATEGORY,
  generateNextSku,
  getProductGalleryPhotos,
  isValidImageSource,
  MAX_CLOTH_EXTRA_GALLERY_IMAGES,
  MAX_CLOTH_IMAGE_URL_LENGTH,
  MAX_CLOTH_TOTAL_IMAGES,
  productToClothFormInput,
  promoteGalleryImageToPrimary,
  sumSizeStockMap,
  validateNewClothInput,
  type ClothDocumentUpdatePayload,
  type ClothDocumentWritePayload,
  type NewClothFormErrors,
  type NewClothFormInput,
  type RemoteProductItem,
} from '../utils/adminCatalog';
import type { ProductStatsRecord } from '../utils/adminOperations';
import { uploadImageToBackend } from '../utils/backendApi';
import { formatCurrency, formatUsdPriceString } from '../utils/catalog';
import {
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
} from '../utils/exclusiveWaitlist';
import {
  MAX_CATALOG_IMAGE_DATA_LENGTH,
  MAX_CATALOG_IMAGE_DIMENSION,
  readImportedImageFileAsDataUrl,
} from '../utils/imageImport';
import { ResponsiveImage } from './ResponsiveImage';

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
    stockAmount: '0',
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

interface AdminCatalogTabProps {
  isOpen: boolean;
  userUid: string;
  allProducts: ProductItem[];
  remoteProducts: RemoteProductItem[];
  statsMap: Record<string, ProductStatsRecord>;
  onCreateCloth: (payload: ClothDocumentWritePayload) => Promise<void>;
  onUpdateCloth?: (
    clothId: string,
    payload: ClothDocumentUpdatePayload,
    clearSizeStock?: boolean
  ) => Promise<void>;
  onDeleteCloth: (clothId: string) => Promise<void>;
  onSelectProduct: (product: ProductItem) => void;
  onPublished: (name: string) => void;
  onError: (msg: string | null) => void;
}

export function AdminCatalogTab({
  isOpen,
  userUid,
  allProducts,
  remoteProducts,
  statsMap,
  onCreateCloth,
  onUpdateCloth,
  onDeleteCloth,
  onSelectProduct,
  onPublished,
  onError,
}: AdminCatalogTabProps) {
  const [editingCloth, setEditingCloth] = useState<RemoteProductItem | null>(null);
  const [useSizeStock, setUseSizeStock] = useState(false);
  const [form, setForm] = useState<NewClothFormInput>(() =>
    createInitialForm(allProducts)
  );
  const [errors, setErrors] = useState<NewClothFormErrors>({});
  const [publishing, setPublishing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewImageError, setPreviewImageError] = useState(false);
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const [imageImportBusy, setImageImportBusy] = useState(false);
  const [isImageDragOver, setIsImageDragOver] = useState(false);
  const [imageImportError, setImageImportError] = useState<string | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const galleryFileInputRef = useRef<HTMLInputElement>(null);
  const [galleryUploadBusy, setGalleryUploadBusy] = useState(false);
  const [isGalleryDragOver, setIsGalleryDragOver] = useState(false);
  const [galleryUrlDraft, setGalleryUrlDraft] = useState('');
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [previewPhotoIndex, setPreviewPhotoIndex] = useState(0);
  const [previewVariantId, setPreviewVariantId] = useState<string | null>(null);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [uploadingVariantId, setUploadingVariantId] = useState<string | null>(null);

  useEffect(() => {
    setPreviewImageError(false);
    setPreviewPhotoIndex(0);
  }, [form.image, form.galleryImages?.length, previewVariantId]);

  useEffect(() => {
    if (!isOpen) return;
    setForm((prev) => ({
      ...prev,
      sku: prev.sku?.trim() ? prev.sku : generateNextSku(allProducts),
    }));
  }, [isOpen, allProducts]);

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

  const syncTotalsFromVariants = (
    variants: ProductColorVariant[],
    sizes: string[]
  ): { sizeStock?: Record<string, number>; stockAmount: string } => {
    if (variants.length === 0) {
      return { stockAmount: form.stockAmount ?? '0' };
    }
    const agg: Record<string, number> = {};
    for (const s of sizes) agg[s] = 0;
    for (const v of variants) {
      for (const s of sizes) {
        agg[s] = (agg[s] ?? 0) + Math.max(0, Math.round(v.sizeStock?.[s] ?? 0));
      }
    }
    return {
      sizeStock: agg,
      stockAmount: String(sumSizeStockMap(agg)),
    };
  };

  const handleToggleSize = (size: string) => {
    setForm((prev) => {
      const exists = prev.sizes.includes(size);
      const nextSizes = exists
        ? prev.sizes.filter((item) => item !== size)
        : [...prev.sizes, size].slice(0, 6);

      const nextVariants = (prev.colorVariants ?? []).map((variant) => {
        const nextVarSizes: Record<string, number> = {};
        for (const s of nextSizes) {
          nextVarSizes[s] = variant.sizeStock?.[s] ?? 0;
        }
        const vTotal = sumSizeStockMap(nextVarSizes);
        return { ...variant, sizeStock: nextVarSizes, stock: vTotal };
      });

      if (nextVariants.length > 0) {
        const synced = syncTotalsFromVariants(nextVariants, nextSizes);
        return {
          ...prev,
          sizes: nextSizes,
          colorVariants: nextVariants,
          sizeStock: synced.sizeStock,
          stockAmount: synced.stockAmount,
        };
      }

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

  const handleAddColorVariant = () => {
    setVariantError(null);
    const current = form.colorVariants ?? [];
    if (current.length >= 8) {
      setVariantError('Maximum of 8 color variants per garment.');
      return;
    }
    const seededSizes: Record<string, number> = {};
    for (const s of form.sizes) {
      seededSizes[s] = 0;
    }
    const idx = current.length + 1;
    const newVariant: ProductColorVariant = {
      id: `color-${Date.now().toString(36)}-${idx}`,
      name: `Color ${idx}`,
      hex: idx === 1 ? '#101010' : idx === 2 ? '#C1FF00' : '#6B7280',
      sizeStock: seededSizes,
      stock: 0,
    };
    setUseSizeStock(true);
    setForm((prev) => {
      const nextVariants = [...(prev.colorVariants ?? []), newVariant];
      const synced = syncTotalsFromVariants(nextVariants, prev.sizes);
      return {
        ...prev,
        colorVariants: nextVariants,
        sizeStock: synced.sizeStock,
        stockAmount: synced.stockAmount,
      };
    });
    setPreviewVariantId(newVariant.id);
  };

  const handleUpdateColorVariant = (
    variantId: string,
    patch: Partial<ProductColorVariant>
  ) => {
    setVariantError(null);
    setForm((prev) => {
      const nextVariants = (prev.colorVariants ?? []).map((v) =>
        v.id === variantId ? { ...v, ...patch } : v
      );
      return { ...prev, colorVariants: nextVariants };
    });
  };

  const handleVariantSizeStockChange = (
    variantId: string,
    size: string,
    rawValue: string
  ) => {
    const parsed = rawValue.trim() === '' ? 0 : Math.round(Number(rawValue));
    const bounded = Number.isFinite(parsed)
      ? Math.max(0, Math.min(100000, parsed))
      : 0;
    setForm((prev) => {
      const nextVariants = (prev.colorVariants ?? []).map((v) => {
        if (v.id !== variantId) return v;
        const nextVarSizes: Record<string, number> = { ...(v.sizeStock ?? {}) };
        for (const s of prev.sizes) {
          if (nextVarSizes[s] === undefined) nextVarSizes[s] = 0;
        }
        nextVarSizes[size] = bounded;
        return {
          ...v,
          sizeStock: nextVarSizes,
          stock: sumSizeStockMap(nextVarSizes),
        };
      });
      const synced = syncTotalsFromVariants(nextVariants, prev.sizes);
      return {
        ...prev,
        colorVariants: nextVariants,
        sizeStock: synced.sizeStock,
        stockAmount: synced.stockAmount,
      };
    });
  };

  const handleRemoveColorVariant = (variantId: string) => {
    setVariantError(null);
    setForm((prev) => {
      const nextVariants = (prev.colorVariants ?? []).filter(
        (v) => v.id !== variantId
      );
      if (nextVariants.length === 0) {
        return { ...prev, colorVariants: [] };
      }
      const synced = syncTotalsFromVariants(nextVariants, prev.sizes);
      return {
        ...prev,
        colorVariants: nextVariants,
        sizeStock: synced.sizeStock,
        stockAmount: synced.stockAmount,
      };
    });
    if (previewVariantId === variantId) {
      setPreviewVariantId(null);
    }
  };

  const handleVariantImageFileUpload = async (
    variantId: string,
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingVariantId(variantId);
    setVariantError(null);
    try {
      const dataUrl = await readImportedImageFileAsDataUrl(file, {
        maxDimension: MAX_CATALOG_IMAGE_DIMENSION,
        maxLength: MAX_CATALOG_IMAGE_DATA_LENGTH,
      });
      let resolvedUrl = dataUrl;
      try {
        const uploaded = await uploadImageToBackend(dataUrl);
        resolvedUrl = uploaded.url;
      } catch {
        resolvedUrl = dataUrl;
      }
      handleUpdateColorVariant(variantId, { image: resolvedUrl });
      setPreviewVariantId(variantId);
    } catch (err) {
      setVariantError(
        err instanceof Error ? err.message : 'Unable to load variant image.'
      );
    } finally {
      setUploadingVariantId(null);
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
          Math.round(Number(prevForm.stockAmount || '0') || 0)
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
    onError(null);
    setImportedFileName(null);
    setImageImportError(null);
    setGalleryError(null);
    setGalleryUrlDraft('');
    setPreviewPhotoIndex(0);
    setPreviewVariantId(item.colorVariants?.[0]?.id ?? null);
    setVariantError(null);
  };

  const handleCancelEditCloth = () => {
    setEditingCloth(null);
    setUseSizeStock(false);
    setForm(createInitialForm(allProducts));
    setErrors({});
    onError(null);
    setImportedFileName(null);
    setImageImportError(null);
    setGalleryError(null);
    setGalleryUrlDraft('');
    setPreviewPhotoIndex(0);
    setPreviewVariantId(null);
    setVariantError(null);
  };

  const handleFieldChange = <K extends keyof NewClothFormInput>(
    field: K,
    value: NewClothFormInput[K]
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field in errors) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    onError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const preparedForm: NewClothFormInput = useSizeStock
      ? form
      : { ...form, sizeStock: undefined };

    const validation = validateNewClothInput(preparedForm);
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    setPublishing(true);
    onError(null);
    try {
      if (editingCloth && onUpdateCloth) {
        const updatePayload = buildClothUpdatePayload(editingCloth, preparedForm);
        const hadSizeStock = Boolean(
          editingCloth.sizeStock || statsMap[editingCloth.id]?.sizeStock
        );
        const clearSizeStock = hadSizeStock && !useSizeStock;
        await onUpdateCloth(editingCloth.id, updatePayload, clearSizeStock);
        onPublished(`${updatePayload.name} (UPDATED)`);
        setEditingCloth(null);
        setUseSizeStock(false);
        setErrors({});
        setImportedFileName(null);
        setImageImportError(null);
        setGalleryError(null);
        setGalleryUrlDraft('');
        setPreviewPhotoIndex(0);
        setForm(createInitialForm(allProducts, updatePayload.category));
      } else {
        const payload = buildClothDocumentPayload(
          preparedForm,
          userUid,
          allProducts
        );
        await onCreateCloth(payload);
        onPublished(payload.name);
        setErrors({});
        setImportedFileName(null);
        setImageImportError(null);
        setGalleryError(null);
        setGalleryUrlDraft('');
        setPreviewPhotoIndex(0);
        const refreshedProducts = [
          ...allProducts,
          { ...payload, sizes: payload.sizes },
        ];
        setUseSizeStock(false);
        setForm(createInitialForm(refreshedProducts, form.category));
      }
    } catch {
      onError('Could not save garment. Confirm Root Admin access and try again.');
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
      const uploaded = await uploadImageToBackend(dataUrl);
      handleFieldChange('image', uploaded.url);
      setImportedFileName(file.name);
    } catch (error) {
      setImageImportError(
        error instanceof Error ? error.message : 'Could not upload image.'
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
    if (!isImageDragOver) setIsImageDragOver(true);
  };

  const handleImageDragLeave = () => {
    setIsImageDragOver(false);
  };

  const handleImageDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setIsImageDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleImportImageFile(file);
  };

  const handleClearImportedImage = () => {
    handleFieldChange('image', '');
    setImportedFileName(null);
    setImageImportError(null);
  };

  const handleImportGalleryFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const currentCount = form.galleryImages?.length ?? 0;
    const remainingSlots = MAX_CLOTH_EXTRA_GALLERY_IMAGES - currentCount;
    if (remainingSlots <= 0) {
      setGalleryError(
        `Maximum of ${MAX_CLOTH_TOTAL_IMAGES} photos total per garment (1 primary + ${MAX_CLOTH_EXTRA_GALLERY_IMAGES} extra angles).`
      );
      return;
    }

    const filesToUpload = files.slice(0, remainingSlots);
    const truncatedByCap = files.length > remainingSlots;

    setGalleryUploadBusy(true);
    setGalleryError(null);
    setErrors((prev) => ({ ...prev, galleryImages: undefined }));

    const uploadedUrls: string[] = [];
    let uploadErrorMsg: string | null = null;

    try {
      for (const file of filesToUpload) {
        try {
          const dataUrl = await readImportedImageFileAsDataUrl(file, {
            maxDimension: MAX_CATALOG_IMAGE_DIMENSION,
            maxLength: MAX_CATALOG_IMAGE_DATA_LENGTH,
          });
          const uploaded = await uploadImageToBackend(dataUrl);
          if (
            uploaded.url &&
            uploaded.url !== form.image.trim() &&
            !form.galleryImages?.includes(uploaded.url) &&
            !uploadedUrls.includes(uploaded.url)
          ) {
            uploadedUrls.push(uploaded.url);
          }
        } catch (err) {
          uploadErrorMsg =
            err instanceof Error
              ? err.message
              : 'Could not upload gallery photo to server.';
        }
      }

      if (uploadedUrls.length > 0) {
        setForm((prev) => ({
          ...prev,
          galleryImages: [...(prev.galleryImages ?? []), ...uploadedUrls].slice(
            0,
            MAX_CLOTH_EXTRA_GALLERY_IMAGES
          ),
        }));
      }

      if (uploadErrorMsg) {
        setGalleryError(uploadErrorMsg);
      } else if (truncatedByCap) {
        setGalleryError(
          `Uploaded ${uploadedUrls.length} photo${uploadedUrls.length === 1 ? '' : 's'}. Maximum is ${MAX_CLOTH_TOTAL_IMAGES} photos total (1 primary + ${MAX_CLOTH_EXTRA_GALLERY_IMAGES} extra).`
        );
      }
    } finally {
      setGalleryUploadBusy(false);
    }
  };

  const handleGalleryFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (files.length > 0) {
      await handleImportGalleryFiles(files);
    }
  };

  const handleGalleryDragOver = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!isGalleryDragOver) setIsGalleryDragOver(true);
  };

  const handleGalleryDragLeave = () => {
    setIsGalleryDragOver(false);
  };

  const handleGalleryDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setIsGalleryDragOver(false);
    const files = event.dataTransfer.files ? Array.from(event.dataTransfer.files) : [];
    if (files.length > 0) {
      void handleImportGalleryFiles(files);
    }
  };

  const handleAddGalleryUrl = () => {
    const candidate = galleryUrlDraft.trim();
    if (!candidate) return;
    if ((form.galleryImages?.length ?? 0) >= MAX_CLOTH_EXTRA_GALLERY_IMAGES) {
      setGalleryError(
        `Maximum of ${MAX_CLOTH_TOTAL_IMAGES} photos total per garment (1 primary + ${MAX_CLOTH_EXTRA_GALLERY_IMAGES} extra angles).`
      );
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
    setErrors((prev) => ({ ...prev, galleryImages: undefined }));
    setGalleryUrlDraft('');
    setForm((prev) => ({
      ...prev,
      galleryImages: [...(prev.galleryImages ?? []), candidate].slice(
        0,
        MAX_CLOTH_EXTRA_GALLERY_IMAGES
      ),
    }));
  };

  const handleRemoveGalleryImage = (idx: number) => {
    setGalleryError(null);
    setErrors((prev) => ({ ...prev, galleryImages: undefined }));
    setForm((prev) => ({
      ...prev,
      galleryImages: (prev.galleryImages ?? []).filter((_, i) => i !== idx),
    }));
  };

  const handlePromoteGalleryImage = (idx: number) => {
    setGalleryError(null);
    setErrors((prev) => ({
      ...prev,
      image: undefined,
      galleryImages: undefined,
    }));
    setImportedFileName(null);
    setForm((prev) => {
      const promoted = promoteGalleryImageToPrimary(
        prev.image,
        prev.galleryImages,
        idx
      );
      return {
        ...prev,
        image: promoted.image,
        galleryImages: promoted.galleryImages,
      };
    });
    setPreviewPhotoIndex(0);
  };

  const handleDelete = async (item: RemoteProductItem) => {
    setDeletingId(item.id);
    onError(null);
    try {
      await onDeleteCloth(item.id);
      if (editingCloth?.id === item.id) {
        handleCancelEditCloth();
      }
    } catch {
      onError(`Could not remove ${item.name}. Please try again.`);
    } finally {
      setDeletingId(null);
    }
  };

  const previewName = form.name.trim().toUpperCase() || 'NEW ARCHIVE PIECE';
  const numericPreviewAmount = form.priceAmount.trim()
    ? Math.max(1, Math.round(Number(form.priceAmount.trim()) || 0))
    : 0;
  const previewPrice = formatCurrency(numericPreviewAmount);
  const previewStock = form.stockAmount?.trim()
    ? Math.max(0, Math.round(Number(form.stockAmount.trim()) || 0))
    : 0;
  const previewSpecs =
    form.specs?.trim() ||
    (form.colorway.trim() || form.fabric.trim()
      ? `${form.colorway.trim() || 'Colorway'} / ${form.fabric.trim() || 'Fabric'}`
      : 'Washed heavyweight / Specs');
  const previewVariants = form.colorVariants ?? [];
  const activePreviewVariant = previewVariantId
    ? previewVariants.find((v) => v.id === previewVariantId) ?? null
    : null;
  const previewPhotos = getProductGalleryPhotos(
    { image: form.image, galleryImages: form.galleryImages },
    MAX_CLOTH_TOTAL_IMAGES
  );
  const safePreviewIndex =
    previewPhotos.length > 0
      ? Math.min(previewPhotoIndex, previewPhotos.length - 1)
      : 0;
  const activePreviewPhoto =
    activePreviewVariant?.image || previewPhotos[safePreviewIndex] || '';
  const extraGalleryCount = form.galleryImages?.length ?? 0;
  const totalPhotosCount =
    (form.image.trim() ? 1 : 0) + extraGalleryCount;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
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
              onChange={(e) => handleFieldChange('priceAmount', e.target.value)}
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
              value={form.stockAmount ?? '0'}
              onChange={(e) => handleFieldChange('stockAmount', e.target.value)}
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
            <div role="group" aria-label="Garment category" className="grid grid-cols-3 gap-1.5">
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
            <div role="group" aria-label="Fit profile" className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {FIT_PROFILES.map((profile) => {
                const active = form.fitProfile === profile;
                return (
                  <button
                    key={profile}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleFieldChange('fitProfile', profile)}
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
          <div role="group" aria-label="Available sizes" className="flex flex-wrap gap-1.5">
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
              onChange={(e) => handleFieldChange('colorway', e.target.value)}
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
              onChange={(e) => handleFieldChange('fabric', e.target.value)}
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

        {/* Per-Color Variants (Optional) */}
        <div className="bg-white border border-[#101010]/20 p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]">
                COLOR VARIANTS (OPTIONAL · {previewVariants.length}/8)
              </span>
              <p className="font-body text-[11px] text-[#101010]/65">
                Configure separate swatches, photos, and per-size stock counts per color. Totals update automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddColorVariant}
              disabled={previewVariants.length >= 8}
              className="inline-flex items-center gap-1 border border-[#101010] bg-[#101010] text-[#C1FF00] hover:bg-[#262626] px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              <span>ADD COLOR</span>
            </button>
          </div>

          {variantError && (
            <p role="alert" className="font-body text-[11px] text-[#B91C1C]">
              {variantError}
            </p>
          )}

          {previewVariants.length === 0 ? (
            <p className="font-body text-[11.5px] text-[#101010]/60">
              Single colorway mode active. Add colors to track per-color images and size inventory.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {previewVariants.map((variant) => (
                <div
                  key={variant.id}
                  className="bg-[#F8F7F3] border border-[#101010]/20 p-3 flex flex-col gap-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="color"
                      aria-label={`Color swatch for ${variant.name}`}
                      value={/^#[0-9a-fA-F]{6}$/.test(variant.hex) ? variant.hex : '#101010'}
                      onChange={(e) =>
                        handleUpdateColorVariant(variant.id, {
                          hex: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-9 h-9 border border-[#101010]/25 bg-white cursor-pointer p-0.5 shrink-0"
                    />
                    <input
                      type="text"
                      maxLength={60}
                      value={variant.name}
                      onChange={(e) =>
                        handleUpdateColorVariant(variant.id, { name: e.target.value })
                      }
                      placeholder="Color name (e.g. Obsidian)"
                      aria-label="Color variant name"
                      className="flex-1 min-w-[140px] bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[12px] text-[#101010] focus:border-[#101010] focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={7}
                      value={variant.hex}
                      onChange={(e) =>
                        handleUpdateColorVariant(variant.id, {
                          hex: e.target.value.toUpperCase(),
                        })
                      }
                      aria-label="Color variant hex code"
                      className="w-24 bg-white border border-[#101010]/25 px-2 py-2 font-body text-[12px] text-[#101010] tabular-nums focus:border-[#101010] focus:outline-none"
                    />
                    <span className="font-body text-[10.5px] text-[#101010]/65 tabular-nums">
                      {variant.stock ?? 0} PCS
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveColorVariant(variant.id)}
                      aria-label={`Remove color variant ${variant.name}`}
                      className="p-1.5 border border-[#101010]/20 hover:border-[#991b1b] hover:text-[#991b1b] text-[#101010]/65 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 border border-[#101010]/30 bg-white hover:border-[#101010] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer">
                      <Upload className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {uploadingVariantId === variant.id
                          ? 'UPLOADING...'
                          : variant.image
                            ? 'REPLACE PHOTO'
                            : 'UPLOAD PHOTO'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                        className="sr-only"
                        onChange={(e) => void handleVariantImageFileUpload(variant.id, e)}
                      />
                    </label>
                    <input
                      type="text"
                      maxLength={MAX_CLOTH_IMAGE_URL_LENGTH}
                      value={variant.image?.startsWith('data:image/') ? '' : variant.image ?? ''}
                      onChange={(e) =>
                        handleUpdateColorVariant(variant.id, {
                          image: e.target.value.trim() || undefined,
                        })
                      }
                      placeholder="Or paste variant photo URL (https://...)"
                      aria-label={`Image URL for ${variant.name}`}
                      className="flex-1 min-w-[180px] bg-white border border-[#101010]/25 px-2.5 py-1.5 font-body text-[11.5px] text-[#101010] focus:border-[#101010] focus:outline-none"
                    />
                    {variant.image && (
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateColorVariant(variant.id, { image: undefined })
                        }
                        aria-label={`Clear image for ${variant.name}`}
                        className="text-[10px] font-body text-[#991b1b] hover:underline cursor-pointer"
                      >
                        CLEAR
                      </button>
                    )}
                  </div>

                  {form.sizes.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {form.sizes.map((size) => (
                        <div key={size} className="flex flex-col gap-0.5">
                          <label
                            htmlFor={`var-${variant.id}-size-${size}`}
                            className="font-body text-[9.5px] font-semibold tracking-[0.04em] text-[#101010]/70"
                          >
                            {size}
                          </label>
                          <input
                            id={`var-${variant.id}-size-${size}`}
                            type="number"
                            min={0}
                            max={100000}
                            step={1}
                            value={variant.sizeStock?.[size] ?? 0}
                            onChange={(e) =>
                              handleVariantSizeStockChange(
                                variant.id,
                                size,
                                e.target.value
                              )
                            }
                            className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-2 py-1 font-body text-[11.5px] text-[#101010] tabular-nums focus:outline-none"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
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
              {CLOTH_SILHOUETTES_BY_CATEGORY[form.category].map((sil) => (
                <option key={sil} value={sil}>
                  {sil.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label
            htmlFor="admin-cloth-image"
            className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
          >
            PRIMARY GARMENT PHOTO * (MAIN COVER · 1 OF {MAX_CLOTH_TOTAL_IMAGES} MAX)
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
                    ? 'UPLOADING...'
                    : isImageDragOver
                      ? 'DROP IMAGE HERE'
                      : form.image.startsWith('data:image/') ||
                          form.image.startsWith('/api/uploads/')
                        ? 'REPLACE UPLOADED IMAGE'
                        : 'UPLOAD IMAGE'}
                </span>
              </button>

              {form.image.startsWith('data:image/') ||
              form.image.startsWith('/api/uploads/') ? (
                <div className="flex items-center gap-2 border border-[#101010]/20 bg-white px-3 py-2">
                  <span className="font-body text-[11px] text-[#101010] truncate max-w-[200px]">
                    {importedFileName || 'Uploaded photo ready'}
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
              <p role="alert" className="font-body text-[11px] text-[#B91C1C]">
                {imageImportError}
              </p>
            )}

            <input
              id="admin-cloth-image"
              type="text"
              maxLength={MAX_CLOTH_IMAGE_URL_LENGTH}
              value={form.image.startsWith('data:image/') ? '' : form.image}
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

          <div className="mt-4 bg-white border border-[#101010]/20 p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010]">
                  ADDITIONAL GARMENT PHOTOS (OPTIONAL · UP TO {MAX_CLOTH_EXTRA_GALLERY_IMAGES} EXTRA, {MAX_CLOTH_TOTAL_IMAGES} MAX TOTAL)
                </span>
                <p className="font-body text-[11px] text-[#101010]/65">
                  Upload back, detail, or fit views. Drag &amp; drop multiple files or paste URLs.
                </p>
              </div>
              <span className="font-body text-[10.5px] font-semibold text-[#101010] tabular-nums whitespace-nowrap">
                {totalPhotosCount}/{MAX_CLOTH_TOTAL_IMAGES} PHOTOS ({extraGalleryCount}/{MAX_CLOTH_EXTRA_GALLERY_IMAGES} EXTRA)
              </span>
            </div>

            <input
              ref={galleryFileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              onChange={handleGalleryFileChange}
              aria-label="Upload additional garment photos"
              className="sr-only"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={
                  galleryUploadBusy ||
                  extraGalleryCount >= MAX_CLOTH_EXTRA_GALLERY_IMAGES
                }
                onClick={() => galleryFileInputRef.current?.click()}
                onDragOver={handleGalleryDragOver}
                onDragLeave={handleGalleryDragLeave}
                onDrop={handleGalleryDrop}
                className={`inline-flex items-center gap-1.5 border px-3 py-2 font-body text-[10.5px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap ${
                  isGalleryDragOver
                    ? 'border-[#101010] bg-[#C1FF00] text-[#101010]'
                    : 'border-[#101010] bg-[#101010] hover:bg-[#262626] text-[#C1FF00]'
                }`}
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                <span>
                  {galleryUploadBusy
                    ? 'UPLOADING...'
                    : isGalleryDragOver
                      ? 'DROP ANGLE PHOTOS'
                      : `UPLOAD ANGLES (${MAX_CLOTH_EXTRA_GALLERY_IMAGES - extraGalleryCount} LEFT)`}
                </span>
              </button>
              <div className="flex-1 min-w-[180px] flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={MAX_CLOTH_IMAGE_URL_LENGTH}
                  value={galleryUrlDraft}
                  disabled={extraGalleryCount >= MAX_CLOTH_EXTRA_GALLERY_IMAGES}
                  onChange={(e) => setGalleryUrlDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddGalleryUrl();
                    }
                  }}
                  placeholder="Or paste /images/... or https://..."
                  className="flex-1 bg-[#F8F7F3] border border-[#101010]/25 focus:border-[#101010] px-2.5 py-1.5 font-body text-[12px] text-[#101010] focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={
                    !galleryUrlDraft.trim() ||
                    extraGalleryCount >= MAX_CLOTH_EXTRA_GALLERY_IMAGES
                  }
                  onClick={handleAddGalleryUrl}
                  className="border border-[#101010] bg-[#E8E7E0] hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-2.5 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  ADD
                </button>
              </div>
            </div>

            {(galleryError || errors.galleryImages) && (
              <p role="alert" className="font-body text-[11px] text-[#B91C1C]">
                {galleryError || errors.galleryImages}
              </p>
            )}

            {form.galleryImages && form.galleryImages.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                {form.galleryImages.map((galSrc, idx) => (
                  <div
                    key={`${galSrc}-${idx}`}
                    className="flex flex-col border border-[#101010]/25 bg-[#F8F7F3] overflow-hidden"
                  >
                    <div className="relative aspect-[4/5] bg-[#D8D7D2] overflow-hidden">
                      <ResponsiveImage
                        src={galSrc}
                        alt={`Extra garment photo ${idx + 2}`}
                        sizes="96px"
                        className="w-full h-full object-cover"
                      />
                      <span className="pointer-events-none absolute bottom-1 left-1 bg-[#101010]/85 text-[#F1F0EA] px-1.5 py-0.5 font-body text-[9px] tracking-[0.04em] tabular-nums">
                        PHOTO {idx + 2}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveGalleryImage(idx)}
                        aria-label={`Remove photo ${idx + 2}`}
                        className="absolute top-1 right-1 w-5 h-5 bg-[#101010] hover:bg-[#991b1b] text-[#C1FF00] flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePromoteGalleryImage(idx)}
                      className="w-full py-1 px-1.5 border-t border-[#101010]/15 hover:bg-[#101010] hover:text-[#C1FF00] font-body text-[9.5px] font-semibold tracking-[0.04em] text-[#101010] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      SET AS MAIN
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
            onChange={(e) => handleFieldChange('description', e.target.value)}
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
              onChange={(e) => handleFieldChange('specs', e.target.value)}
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
              onChange={(e) => handleFieldChange('care', e.target.value)}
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
            onChange={(e) => handleFieldChange('modelNote', e.target.value)}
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
              Restricts waitlist &amp; checkout to verified repeat or high-spend buyers (
              {TOP_CUSTOMER_MIN_ORDERS}+ orders, ${TOP_CUSTOMER_MIN_SPENT}+ spent, or{' '}
              {TOP_CUSTOMER_MIN_UNITS}+ pieces).
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(form.isExclusive)}
            onClick={() => handleFieldChange('isExclusive', !form.isExclusive)}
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
            {!previewImageError && activePreviewPhoto ? (
              <img
                src={activePreviewPhoto}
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
            {previewPhotos.length > 1 && (
              <span className="pointer-events-none absolute bottom-2.5 right-2.5 bg-[#101010]/90 text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em] tabular-nums">
                PHOTO {safePreviewIndex + 1}/{previewPhotos.length}
              </span>
            )}
          </div>

          {previewPhotos.length > 1 && (
            <div
              role="group"
              aria-label="Preview garment photo angles"
              className="grid grid-cols-4 gap-2"
            >
              {previewPhotos.map((src, idx) => {
                const isSelected = idx === safePreviewIndex;
                return (
                  <button
                    key={`${src}-${idx}`}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Preview photo ${idx + 1} of ${previewPhotos.length}`}
                    onClick={() => {
                      setPreviewImageError(false);
                      setPreviewPhotoIndex(idx);
                    }}
                    className={`aspect-square overflow-hidden border-2 bg-[#D8D7D2] cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-[#101010] ring-2 ring-[#C1FF00]'
                        : 'border-transparent hover:border-[#101010]/50 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={src}
                      alt={`${previewName} angle ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-center"
                    />
                  </button>
                );
              })}
            </div>
          )}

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
            {previewVariants.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {previewVariants.map((variant) => {
                  const selected = activePreviewVariant?.id === variant.id;
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setPreviewVariantId(variant.id)}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 border font-body text-[10px] tracking-[0.03em] cursor-pointer ${
                        selected
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-[#F1F0EA] text-[#101010]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 border border-black/30 shrink-0"
                        style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(variant.hex) ? variant.hex : '#101010' }}
                      />
                      <span>{variant.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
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
                    <ResponsiveImage
                      src={item.image}
                      alt={item.alt}
                      sizes="48px"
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
                        SKU {item.sku} ·{' '}
                        {formatUsdPriceString(item.price)}{' '}
                        · {statsMap[item.id]?.stockOverride ?? item.stock ?? 0} IN STOCK
                        {getProductGalleryPhotos(item).length > 1
                          ? ` · ${getProductGalleryPhotos(item).length} PHOTOS`
                          : ''}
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
  );
}
