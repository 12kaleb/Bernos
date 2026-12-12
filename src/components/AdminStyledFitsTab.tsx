import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  Check,
  Eye,
  Layers,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  FIT_SLOT_CATEGORIES,
  type FitPreset,
  type FitSlotCategory,
  type ModelGender,
  type ProductItem,
} from '../data/collection';
import { MAX_CLOTH_IMAGE_URL_LENGTH } from '../utils/adminCatalog';
import { uploadImageToBackend } from '../utils/backendApi';
import {
  calculateFitBundleQuote,
  formatCurrency,
  type FitSelectionMap,
} from '../utils/catalog';
import {
  MAX_CATALOG_IMAGE_DATA_LENGTH,
  MAX_CATALOG_IMAGE_DIMENSION,
  readImportedImageFileAsDataUrl,
} from '../utils/imageImport';
import {
  buildStyledFitDocumentPayload,
  buildStyledFitUpdatePayload,
  deriveFitSubtitle,
  generateNextFitCode,
  styledFitToFormInput,
  validateNewStyledFitInput,
  type NewStyledFitErrors,
  type NewStyledFitInput,
  type RemoteFitPreset,
  type StyledFitUpdatePayload,
  type StyledFitWritePayload,
} from '../utils/styledFits';
import { StudioDummyPreview } from './StudioDummyPreview';

interface AdminStyledFitsTabProps {
  userUid: string;
  allProducts: ProductItem[];
  styledFits: FitPreset[];
  remoteStyledFits: RemoteFitPreset[];
  onCreateStyledFit: (payload: StyledFitWritePayload) => Promise<void>;
  onUpdateStyledFit?: (
    fitId: string,
    payload: StyledFitUpdatePayload,
    clearImage?: boolean
  ) => Promise<void>;
  onDeleteStyledFit: (fitId: string) => Promise<void>;
  onPreviewFit: (preset: FitPreset) => void;
}

const OCCASION_SUGGESTIONS = [
  'EVERYDAY STREET',
  'CLEAN LAYERED',
  'NIGHT LAYERED',
  'OFF-DUTY HEAVYWEIGHT',
] as const;

function createInitialFitInput(
  products: ProductItem[],
  presets: FitPreset[]
): NewStyledFitInput {
  const firstOuter = products.find((p) => p.category === 'OUTERWEAR');
  const firstTop = products.find((p) => p.category === 'TOPS');
  const firstBottom = products.find((p) => p.category === 'BOTTOMS');

  const selections: FitSelectionMap = {};
  if (firstOuter) {
    selections.OUTERWEAR = {
      productId: firstOuter.id,
      size: firstOuter.sizes[1] ?? firstOuter.sizes[0] ?? 'M',
    };
  }
  if (firstTop) {
    selections.TOPS = {
      productId: firstTop.id,
      size: firstTop.sizes[1] ?? firstTop.sizes[0] ?? 'M',
    };
  }
  if (firstBottom) {
    selections.BOTTOMS = {
      productId: firstBottom.id,
      size: firstBottom.sizes[1] ?? firstBottom.sizes[0] ?? '32',
    };
  }

  return {
    name: '',
    code: generateNextFitCode(presets),
    occasion: 'EVERYDAY STREET',
    stylistNote: '',
    image: '',
    selections,
  };
}

export function AdminStyledFitsTab({
  userUid,
  allProducts,
  styledFits,
  remoteStyledFits,
  onCreateStyledFit,
  onUpdateStyledFit,
  onDeleteStyledFit,
  onPreviewFit,
}: AdminStyledFitsTabProps) {
  const [editingFit, setEditingFit] = useState<RemoteFitPreset | null>(null);
  const [form, setForm] = useState<NewStyledFitInput>(() =>
    createInitialFitInput(allProducts, styledFits)
  );
  const [previewGender, setPreviewGender] = useState<ModelGender>('MEN');
  const [errors, setErrors] = useState<NewStyledFitErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [publishSuccess, setPublishSuccess] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const wholeImageFileInputRef = useRef<HTMLInputElement | null>(null);
  const [wholeImageImportBusy, setWholeImageImportBusy] = useState(false);
  const [wholeImageImportError, setWholeImageImportError] = useState<
    string | null
  >(null);
  const [wholeImageFileName, setWholeImageFileName] = useState<string | null>(
    null
  );
  const [isWholeImageDragOver, setIsWholeImageDragOver] = useState(false);

  const productById = useMemo(
    () => new Map(allProducts.map((p) => [p.id, p])),
    [allProducts]
  );

  // Keep auto-code synchronized when existing fits load/change if user hasn't typed custom text
  useEffect(() => {
    if (editingFit) return;
    const nextCode = generateNextFitCode(styledFits);
    setForm((prev) => {
      if (!prev.name.trim() && !prev.stylistNote.trim()) {
        return { ...prev, code: nextCode };
      }
      return prev;
    });
  }, [styledFits, editingFit]);

  const previewQuote = useMemo(
    () => calculateFitBundleQuote(form.selections, allProducts),
    [form.selections, allProducts]
  );

  const previewOuterwear = form.selections.OUTERWEAR
    ? (productById.get(form.selections.OUTERWEAR.productId) ?? null)
    : null;
  const previewTop = form.selections.TOPS
    ? (productById.get(form.selections.TOPS.productId) ?? null)
    : null;
  const previewBottoms = form.selections.BOTTOMS
    ? (productById.get(form.selections.BOTTOMS.productId) ?? null)
    : null;

  const previewSizes: Partial<Record<FitSlotCategory, string>> = {
    OUTERWEAR: form.selections.OUTERWEAR?.size,
    TOPS: form.selections.TOPS?.size,
    BOTTOMS: form.selections.BOTTOMS?.size,
  };

  const handleSlotProductChange = (
    slot: FitSlotCategory,
    productId: string
  ) => {
    setErrors((prev) => ({ ...prev, slots: undefined }));
    setSubmitError(null);
    setPublishSuccess(null);

    setForm((prev) => {
      const nextSelections: FitSelectionMap = { ...prev.selections };
      if (!productId) {
        delete nextSelections[slot];
      } else {
        const product = productById.get(productId);
        if (product) {
          nextSelections[slot] = {
            productId: product.id,
            size:
              product.sizes[1] ??
              product.sizes[0] ??
              (slot === 'BOTTOMS' ? '32' : 'M'),
          };
        }
      }
      return { ...prev, selections: nextSelections };
    });
  };

  const handleSlotSizeChange = (slot: FitSlotCategory, size: string) => {
    setErrors((prev) => ({ ...prev, slots: undefined }));
    setForm((prev) => {
      const current = prev.selections[slot];
      if (!current) return prev;
      return {
        ...prev,
        selections: {
          ...prev.selections,
          [slot]: { ...current, size },
        },
      };
    });
  };

  const handleImportWholeImageFile = async (file: File) => {
    setWholeImageImportError(null);
    setWholeImageImportBusy(true);
    try {
      const dataUrl = await readImportedImageFileAsDataUrl(file, {
        maxDimension: MAX_CATALOG_IMAGE_DIMENSION,
        maxLength: MAX_CATALOG_IMAGE_DATA_LENGTH,
      });
      const uploaded = await uploadImageToBackend(dataUrl);
      setForm((prev) => ({ ...prev, image: uploaded.url }));
      setWholeImageFileName(file.name);
      setErrors((prev) => ({ ...prev, image: undefined }));
      setPublishSuccess(null);
    } catch (error) {
      setWholeImageImportError(
        error instanceof Error
          ? error.message
          : 'Could not upload whole-fit image.'
      );
    } finally {
      setWholeImageImportBusy(false);
    }
  };

  const handleWholeImageFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void handleImportWholeImageFile(file);
    }
  };

  const handleWholeImageDragOver = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!isWholeImageDragOver) {
      setIsWholeImageDragOver(true);
    }
  };

  const handleWholeImageDragLeave = () => {
    setIsWholeImageDragOver(false);
  };

  const handleWholeImageDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setIsWholeImageDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleImportWholeImageFile(file);
    }
  };

  const handleClearWholeImage = () => {
    setForm((prev) => ({ ...prev, image: '' }));
    setWholeImageFileName(null);
    setWholeImageImportError(null);
    setErrors((prev) => ({ ...prev, image: undefined }));
  };

  const handleStartEditFit = (fit: RemoteFitPreset) => {
    setEditingFit(fit);
    setForm(styledFitToFormInput(fit, allProducts));
    setErrors({});
    setSubmitError(null);
    setPublishSuccess(null);
    setWholeImageFileName(null);
    setWholeImageImportError(null);
  };

  const handleCancelEditFit = () => {
    setEditingFit(null);
    setForm(createInitialFitInput(allProducts, styledFits));
    setErrors({});
    setSubmitError(null);
    setWholeImageFileName(null);
    setWholeImageImportError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setPublishSuccess(null);

    const validation = validateNewStyledFitInput(form, allProducts);
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      if (editingFit && onUpdateStyledFit) {
        const { payload, clearImage } = buildStyledFitUpdatePayload(
          editingFit,
          form,
          allProducts
        );
        await onUpdateStyledFit(editingFit.id, payload, clearImage);
        setPublishSuccess(
          `${payload.code} · ${payload.name} updated in House Suggested Fits.`
        );
        setEditingFit(null);
        setWholeImageFileName(null);
        setWholeImageImportError(null);
        setForm(createInitialFitInput(allProducts, styledFits));
      } else {
        const payload = buildStyledFitDocumentPayload(
          form,
          userUid,
          styledFits,
          allProducts
        );
        await onCreateStyledFit(payload);
        setPublishSuccess(
          `${payload.code} · ${payload.name} (${payload.subtitle}) is now live in House Suggested Fits.`
        );
        setWholeImageFileName(null);
        setWholeImageImportError(null);
        setForm(
          createInitialFitInput(allProducts, [
            ...styledFits,
            {
              id: payload.id,
              code: payload.code,
              name: payload.name,
              subtitle: payload.subtitle,
              occasion: payload.occasion,
              stylistNote: payload.stylistNote,
              ...(payload.image ? { image: payload.image } : {}),
              slots: payload.slots,
              recommendedSizes: payload.recommendedSizes,
            },
          ])
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to save styled fit.';
      setSubmitError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (fit: RemoteFitPreset) => {
    setSubmitError(null);
    setPublishSuccess(null);
    setDeletingId(fit.id);
    try {
      await onDeleteStyledFit(fit.id);
      if (editingFit?.id === fit.id) {
        handleCancelEditFit();
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to delete styled fit.';
      setSubmitError(msg);
    } finally {
      setDeletingId(null);
    }
  };

  const derivedSubtitle = deriveFitSubtitle(
    Object.fromEntries(
      FIT_SLOT_CATEGORIES.flatMap((slot) =>
        form.selections[slot]?.productId
          ? [[slot, form.selections[slot]!.productId]]
          : []
      )
    )
  );

  return (
    <div
      role="tabpanel"
      aria-label="Manage Styled Fits"
      className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
    >
      {/* Left: Publish / Edit Styled Fit Form */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="lg:col-span-7 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-7 flex flex-col gap-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#101010]/15 pb-3">
          <div>
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              {editingFit
                ? `EDITING CLOUD FIT (${editingFit.code})`
                : 'HOUSE CURATED UNIFORMS / BUNDLE BUILDER'}
            </p>
            <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              {editingFit ? 'EDIT STYLED FIT' : 'ADD STYLED FIT'}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {editingFit && (
              <button
                type="button"
                onClick={handleCancelEditFit}
                className="border border-[#101010]/30 hover:border-[#101010] bg-white px-2.5 py-1 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
              >
                CANCEL EDIT
              </button>
            )}
            <span className="inline-flex items-center gap-1.5 bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em]">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span>{derivedSubtitle}</span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="sm:col-span-3 flex flex-col gap-1.5">
            <label
              htmlFor="styled-fit-name"
              className="font-body text-[11px] tracking-[0.04em] text-[#101010]"
            >
              FIT NAME *
            </label>
            <input
              id="styled-fit-name"
              type="text"
              value={form.name}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, name: e.target.value }));
                setErrors((prev) => ({ ...prev, name: undefined }));
              }}
              placeholder="AFTER HOURS SLATE"
              maxLength={80}
              className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] focus:outline-none px-3.5 py-2.5 font-body text-[13px] text-[#101010] uppercase"
            />
            {errors.name && (
              <p className="font-body text-[11px] text-[#b91c1c]">
                {errors.name}
              </p>
            )}
          </div>

          <div className="sm:col-span-1 flex flex-col gap-1.5">
            <label
              htmlFor="styled-fit-code"
              className="font-body text-[11px] tracking-[0.04em] text-[#101010]"
            >
              FIT CODE
            </label>
            <input
              id="styled-fit-code"
              type="text"
              value={form.code}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, code: e.target.value }));
                setErrors((prev) => ({ ...prev, code: undefined }));
              }}
              placeholder="04"
              maxLength={16}
              className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] focus:outline-none px-3.5 py-2.5 font-body text-[13px] text-[#101010] uppercase tabular-nums"
            />
            {errors.code && (
              <p className="font-body text-[11px] text-[#b91c1c]">
                {errors.code}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="styled-fit-occasion"
            className="font-body text-[11px] tracking-[0.04em] text-[#101010]"
          >
            OCCASION TAG *
          </label>
          <input
            id="styled-fit-occasion"
            type="text"
            value={form.occasion}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, occasion: e.target.value }));
              setErrors((prev) => ({ ...prev, occasion: undefined }));
            }}
            placeholder="NIGHT LAYERED"
            maxLength={40}
            className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] focus:outline-none px-3.5 py-2.5 font-body text-[13px] text-[#101010] uppercase"
          />
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {OCCASION_SUGGESTIONS.map((tag) => {
              const active = form.occasion.trim().toUpperCase() === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    setForm((prev) => ({ ...prev, occasion: tag }));
                    setErrors((prev) => ({ ...prev, occasion: undefined }));
                  }}
                  className={`border px-2.5 py-1 font-body text-[10px] tracking-[0.03em] transition-colors cursor-pointer ${
                    active
                      ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                      : 'border-[#101010]/20 bg-white text-[#101010]/75 hover:border-[#101010]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
          {errors.occasion && (
            <p className="font-body text-[11px] text-[#b91c1c]">
              {errors.occasion}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="styled-fit-note"
            className="font-body text-[11px] tracking-[0.04em] text-[#101010]"
          >
            STYLIST NOTE * (EXPLAIN PROPORTIONS &amp; LAYERING)
          </label>
          <textarea
            id="styled-fit-note"
            rows={3}
            value={form.stylistNote}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, stylistNote: e.target.value }));
              setErrors((prev) => ({ ...prev, stylistNote: undefined }));
            }}
            placeholder="Structured bull-twill overshirt over washed slate longsleeve and open-hem heavyweight sweatpants."
            maxLength={260}
            className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] focus:outline-none px-3.5 py-2.5 font-body text-[13px] text-[#101010] resize-y"
          />
          {errors.stylistNote && (
            <p className="font-body text-[11px] text-[#b91c1c]">
              {errors.stylistNote}
            </p>
          )}
        </div>

        {/* Whole Fit Look Image (Optional) */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="styled-fit-whole-image"
            className="block font-body text-[11px] tracking-[0.04em] text-[#101010]"
          >
            WHOLE FIT IMAGE (OPTIONAL)
          </label>

          <input
            ref={wholeImageFileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            onChange={handleWholeImageFileChange}
            aria-label="Import whole styled fit image file"
            className="sr-only"
          />

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={wholeImageImportBusy}
                onClick={() => wholeImageFileInputRef.current?.click()}
                onDragOver={handleWholeImageDragOver}
                onDragLeave={handleWholeImageDragLeave}
                onDrop={handleWholeImageDrop}
                className={`inline-flex items-center justify-center gap-2 border px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 ${
                  isWholeImageDragOver
                    ? 'border-[#101010] bg-[#C1FF00] text-[#101010]'
                    : 'border-[#101010] bg-[#101010] text-[#C1FF00] hover:bg-[#262626]'
                }`}
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {wholeImageImportBusy
                    ? 'UPLOADING...'
                    : isWholeImageDragOver
                      ? 'DROP WHOLE IMAGE HERE'
                      : (form.image ?? '').startsWith('data:image/') ||
                          (form.image ?? '').startsWith('/api/uploads/')
                        ? 'REPLACE WHOLE IMAGE'
                        : 'UPLOAD WHOLE IMAGE'}
                </span>
              </button>

              {(form.image ?? '').startsWith('data:image/') ||
              (form.image ?? '').startsWith('/api/uploads/') ? (
                <div className="flex items-center gap-2 border border-[#101010]/20 bg-white px-3 py-2">
                  <span className="font-body text-[11px] text-[#101010] truncate max-w-[200px]">
                    {wholeImageFileName || 'Whole-fit photo uploaded'}
                  </span>
                  <button
                    type="button"
                    onClick={handleClearWholeImage}
                    aria-label="Remove imported whole-fit image"
                    className="text-[#101010]/60 hover:text-[#991b1b] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <span className="font-body text-[11px] text-[#101010]/65">
                  Full outfit look photo · Drag &amp; drop or browse
                </span>
              )}
            </div>

            {wholeImageImportError && (
              <p
                role="alert"
                className="font-body text-[11px] text-[#b91c1c]"
              >
                {wholeImageImportError}
              </p>
            )}

            <div className="flex items-center gap-2">
              <input
                id="styled-fit-whole-image"
                type="text"
                maxLength={MAX_CLOTH_IMAGE_URL_LENGTH}
                value={
                  (form.image ?? '').startsWith('data:image/')
                    ? ''
                    : (form.image ?? '')
                }
                onChange={(e) => {
                  setWholeImageFileName(null);
                  setWholeImageImportError(null);
                  setErrors((prev) => ({ ...prev, image: undefined }));
                  setForm((prev) => ({ ...prev, image: e.target.value }));
                }}
                placeholder="Or paste whole-fit image URL (https://... or /images/...)"
                className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] focus:outline-none px-3.5 py-2.5 font-body text-[13px] text-[#101010]"
              />
              {(form.image ?? '').trim().length > 0 &&
                !(form.image ?? '').startsWith('data:image/') && (
                  <button
                    type="button"
                    onClick={handleClearWholeImage}
                    aria-label="Clear whole-fit image URL"
                    className="border border-[#101010]/25 bg-white hover:border-[#101010] px-3 py-2.5 font-body text-[11px] tracking-[0.03em] text-[#101010] cursor-pointer whitespace-nowrap"
                  >
                    CLEAR
                  </button>
                )}
            </div>

            {errors.image && (
              <p className="font-body text-[11px] text-[#b91c1c]">
                {errors.image}
              </p>
            )}
          </div>
        </div>

        {/* 3 Slot Selectors */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]">
              GARMENT SLOTS * (SELECT 2 OR 3 PIECES)
            </span>
            <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/70 tabular-nums">
              {previewQuote.pieceCount} / 3 SLOTS PICKED
            </span>
          </div>

          <div className="divide-y divide-[#101010]/15 border border-[#101010]/20 bg-white">
            {FIT_SLOT_CATEGORIES.map((slot) => {
              const slotProducts = allProducts.filter(
                (item) => item.category === slot
              );
              const choice = form.selections[slot];
              const chosenProduct = choice
                ? (productById.get(choice.productId) ?? null)
                : null;
              const selectId = `styled-fit-slot-${slot.toLowerCase()}`;

              return (
                <div key={slot} className="p-3.5 sm:p-4 flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label
                      htmlFor={selectId}
                      className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]"
                    >
                      {slot}
                    </label>
                    <select
                      id={selectId}
                      value={choice?.productId ?? ''}
                      onChange={(e) =>
                        handleSlotProductChange(slot, e.target.value)
                      }
                      className="w-full sm:w-[290px] bg-[#F8F7F3] border border-[#101010]/25 focus:border-[#101010] focus:outline-none px-3 py-2 font-body text-[12px] text-[#101010] cursor-pointer"
                    >
                      <option value="">
                        NONE (LEAVE EMPTY FOR 2-PIECE)
                      </option>
                      {slotProducts.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name} — {product.price}
                          {product.isExclusive ? ' (VIP)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {chosenProduct && choice && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F1F0EA] px-3 py-2.5 border border-[#101010]/10">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={chosenProduct.image}
                          alt={chosenProduct.alt}
                          referrerPolicy="no-referrer"
                          className="w-10 h-12 object-cover bg-[#D8D7D2] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-body text-[12px] font-medium text-[#101010] truncate">
                            {chosenProduct.name}
                          </p>
                          <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                            {chosenProduct.price} · {chosenProduct.specs}
                          </p>
                        </div>
                      </div>

                      <div
                        role="group"
                        aria-label={`Recommended size for ${chosenProduct.name}`}
                        className="flex flex-wrap items-center gap-1"
                      >
                        <span className="font-body text-[10px] tracking-[0.03em] text-[#101010]/60 mr-1">
                          REC SIZE:
                        </span>
                        {chosenProduct.sizes.map((size) => {
                          const active = choice.size === size;
                          return (
                            <button
                              key={size}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleSlotSizeChange(slot, size)}
                              className={`min-w-[28px] h-7 px-1.5 border font-body text-[11px] transition-colors cursor-pointer ${
                                active
                                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                  : 'border-[#101010]/20 bg-white text-[#101010] hover:border-[#101010]'
                              }`}
                            >
                              {size}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {errors.slots && (
            <p className="font-body text-[11px] text-[#b91c1c]">
              {errors.slots}
            </p>
          )}
        </div>

        {/* Live Bundle Pricing Bar */}
        <div className="bg-[#101010] text-[#F1F0EA] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00]">
              {previewQuote.statusLabel}
            </p>
            <div className="mt-1 flex items-baseline gap-2.5">
              <span className="font-display font-black text-[22px] tracking-[-0.03em] tabular-nums">
                {formatCurrency(previewQuote.finalPrice)}
              </span>
              {previewQuote.discountAmount > 0 && (
                <>
                  <span className="font-body text-[12px] text-[#F1F0EA]/55 line-through tabular-nums">
                    {formatCurrency(previewQuote.originalSubtotal)}
                  </span>
                  <span className="font-body text-[11px] text-[#C1FF00] tabular-nums">
                    SAVE {formatCurrency(previewQuote.discountAmount)}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:opacity-50 text-[#101010] px-5 py-3 font-body text-[12px] font-semibold tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
          >
            {editingFit ? (
              <Check className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Plus className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {isSubmitting
                ? editingFit
                  ? 'SAVING FIT...'
                  : 'PUBLISHING FIT...'
                : editingFit
                  ? 'SAVE FIT CHANGES'
                  : 'PUBLISH STYLED FIT'}
            </span>
          </button>
        </div>

        {submitError && (
          <div className="border border-[#991b1b] bg-[#fee2e2] text-[#991b1b] px-4 py-3 font-body text-[12px]">
            {submitError}
          </div>
        )}

        {publishSuccess && (
          <div className="border border-[#101010] bg-[#C1FF00]/25 text-[#101010] px-4 py-3 font-body text-[12px] flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{publishSuccess}</span>
          </div>
        )}
      </form>

      {/* Right: Studio Fit Preview & Cloud Styled Fits List */}
      <div className="lg:col-span-5 flex flex-col gap-6">
        <div className="bg-[#E8E7E0] border border-[#101010]/20 p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
              STUDIO FIT PREVIEW
            </span>
            <div
              role="group"
              aria-label="Preview fit on Men or Women model"
              className="inline-flex border border-[#101010]"
            >
              {(['MEN', 'WOMEN'] as ModelGender[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={previewGender === g}
                  onClick={() => setPreviewGender(g)}
                  className={`px-2.5 py-1 font-body text-[10px] tracking-[0.03em] transition-colors cursor-pointer ${
                    previewGender === g
                      ? 'bg-[#101010] text-[#C1FF00]'
                      : 'bg-transparent text-[#101010]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <StudioDummyPreview
            gender={previewGender}
            outerwear={previewOuterwear}
            top={previewTop}
            bottoms={previewBottoms}
            selectedSizes={previewSizes}
            wholeImage={form.image?.trim() || null}
            wholeImageAlt={
              form.name.trim()
                ? `${form.name.trim()} whole styled fit`
                : 'Whole styled fit preview'
            }
            compact
          />
        </div>

        <div className="bg-[#F8F7F3] border border-[#101010]/20 p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#101010]/15 pb-3">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                ADMIN &amp; TEAM UNIFORMS
              </p>
              <h3 className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010]">
                PUBLISHED STYLED FITS ({remoteStyledFits.length})
              </h3>
            </div>
            <Layers className="w-4 h-4 text-[#101010]/60" aria-hidden="true" />
          </div>

          {remoteStyledFits.length === 0 ? (
            <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-2">
              No custom styled fits published yet. The 3 house starter uniforms
              (01—03) are live, and any fit you publish here immediately
              appears in House Suggested Fits.
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/15">
              {remoteStyledFits.map((fit) => {
                const pieceSummary = FIT_SLOT_CATEGORIES.flatMap((slot) => {
                  const id = fit.slots[slot];
                  if (!id) return [];
                  const item = productById.get(id);
                  const sz = fit.recommendedSizes[slot];
                  return [
                    `${item ? item.name : id}${sz ? ` (${sz})` : ''}`,
                  ];
                }).join(' · ');

                return (
                  <li
                    key={fit.id}
                    className="py-3.5 flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-3 min-w-0">
                        {fit.image && (
                          <img
                            src={fit.image}
                            alt={`${fit.name} whole fit look`}
                            referrerPolicy="no-referrer"
                            className="w-12 h-14 object-cover bg-[#D8D7D2] border border-[#101010]/15 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[10px] tracking-[0.04em] tabular-nums">
                              {fit.code}
                            </span>
                            <p className="font-body text-[13px] font-semibold text-[#101010] truncate">
                              {fit.name}
                            </p>
                          </div>
                          <p className="mt-0.5 font-body text-[11px] tracking-[0.03em] text-[#101010]/65">
                            {fit.subtitle} · {fit.occasion}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {onUpdateStyledFit && (
                          <button
                            type="button"
                            onClick={() => handleStartEditFit(fit)}
                            aria-label={`Edit styled fit ${fit.name}`}
                            className={`inline-flex items-center gap-1 border px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] cursor-pointer ${
                              editingFit?.id === fit.id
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
                          onClick={() => onPreviewFit(fit)}
                          aria-label={`View ${fit.name} in House Suggested Fits`}
                          className="inline-flex items-center gap-1 border border-[#101010]/25 hover:border-[#101010] px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] text-[#101010] cursor-pointer"
                        >
                          <Eye className="w-3 h-3" aria-hidden="true" />
                          <span>OPEN</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === fit.id}
                          onClick={() => handleDelete(fit)}
                          aria-label={`Delete styled fit ${fit.name}`}
                          className="p-1.5 border border-[#101010]/25 hover:border-[#991b1b] hover:text-[#991b1b] text-[#101010]/75 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <p className="font-body text-[11px] text-[#101010]/75 leading-[1.45]">
                      {pieceSummary}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
