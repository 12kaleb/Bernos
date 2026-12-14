import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  RecaptchaVerifier,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updateProfile,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Mail,
  Package,
  Phone,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { ALL_CLOTHES, type ProductItem } from '../data/collection';
import type { DisplayCurrency } from '../../../shared/types';
import { DEFAULT_USD_TO_ETB_RATE } from '../../../shared/money';
import { auth, googleProvider } from '../firebase';
import {
  clearLocalGuestOrders,
  clearPersistedDeliverySelection,
  formatOrderStatusLabel,
  type OrderRecordSummary,
} from '../utils/adminOperations';
import {
  getAuthProviderKind,
  getUserDisplayHandle,
  getUserSecondaryContact,
  isPendingEmailVerification,
  isVerifiedFirebaseUser,
  normalizeE164Phone,
  validateEmailPasswordInputs,
  validatePhoneE164,
} from '../utils/authVerification';
import { deleteAccountOnBackend } from '../utils/backendApi';
import {
  formatCurrency,
  formatPaymentMethodLabel,
} from '../utils/catalog';
import {
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
  type ExclusiveWaitlistEntry,
  type TopCustomerEvaluation,
} from '../utils/exclusiveWaitlist';
import { deleteAllUserFirestoreData } from '../utils/firebaseTeamStats';
import {
  buildGoogleMapsPinUrl,
  formatCoordinatesShort,
} from '../utils/mapboxDelivery';
import { OrderQrPassCard } from './OrderQrPassCard';
import { formatShortTimestamp } from '../utils/reviews';
import { filterOrderHistory } from '../utils/orderAnalytics';
import { formatOrderCredentialsText } from '../utils/orderCodes';
import { OrderHistorySearchBar } from './OrderHistorySearchBar';
import { PasswordRulesChecklist } from './PasswordRulesChecklist';
import { evaluatePasswordPolicy } from '../utils/passwordPolicy';

const LazyPurchaseTrendsSection = lazy(() =>
  import('./PurchaseTrendsSection').then((mod) => ({
    default: mod.PurchaseTrendsSection,
  }))
);

export type AccountModalTab = 'OVERVIEW' | 'ORDERS';
type AuthMethodTab = 'GOOGLE' | 'EMAIL' | 'PHONE';

interface AccountAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  isAdmin?: boolean;
  isAdminManager?: boolean;
  isRootAdmin?: boolean;
  branchLabel?: string;
  orders?: OrderRecordSummary[];
  products?: ProductItem[];
  initialTab?: AccountModalTab;
  topCustomerEval?: TopCustomerEvaluation;
  waitlistEntry?: ExclusiveWaitlistEntry | null;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
  onGoToWaitlist?: () => void;
  onOpenAdmin?: () => void;
  onRefreshUser?: () => Promise<void>;
  onCancelOrder?: (order: OrderRecordSummary) => Promise<void>;
  onSelectProductForReview?: (product: ProductItem) => void;
  onExploreClothes?: () => void;
  onTrackOrder?: (orderNumber: string, verificationCode: string) => void;
  onAccountDeleted?: () => void;
  disableEscape?: boolean;
}

function getFriendlyAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-up window was closed before completing. Click below to try again.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Browser blocked the sign-in popup. Allow popups for this site and try again.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Could not complete registration with that email. If you already have a Bernos member account, switch to Sign In or reset your password.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Email or password does not match an active account.';
  }
  if (code === 'auth/weak-password') {
    return 'Use a stronger password (at least 6 characters).';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address.';
  }
  if (code === 'auth/invalid-phone-number') {
    return 'Enter a valid international phone number including country code (e.g. +44 7700 900077).';
  }
  if (code === 'auth/invalid-verification-code') {
    return 'That 6-digit SMS code is incorrect. Check your messages and try again.';
  }
  if (code === 'auth/code-expired') {
    return 'SMS verification code expired. Request a new code below.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many verification attempts. Wait a moment and try again.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'This sign-in method must be enabled in Firebase Console -> Authentication -> Sign-in method.';
  }
  if (code === 'auth/captcha-check-failed' || code === 'auth/missing-client-identifier') {
    return 'reCAPTCHA phone check could not verify this domain. Add localhost to Firebase Authorized Domains or try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while connecting to Firebase Auth. Check your connection and retry.';
  }
  return 'Could not complete authentication right now. Please try again.';
}

function getOrderStatusBadgeClass(status: OrderRecordSummary['status']): string {
  if (status === 'COMPLETED' || status === 'SHIPPED') {
    return 'bg-[#C1FF00] text-[#101010] border border-[#101010] font-semibold';
  }
  if (status === 'OUT_FOR_DELIVERY' || status === 'READY_FOR_PICKUP') {
    return 'bg-[#101010] text-[#C1FF00] border border-[#101010]';
  }
  if (status === 'PROCESSING') {
    return 'bg-[#101010] text-[#F1F0EA] border border-[#101010]';
  }
  return 'bg-[#E8E7E0] text-[#101010] border border-[#101010]/30';
}

export function AccountAuthModal({
  isOpen,
  onClose,
  user,
  isAdmin = false,
  isAdminManager = false,
  isRootAdmin = false,
  branchLabel,
  orders = [],
  products = ALL_CLOTHES,
  initialTab = 'OVERVIEW',
  topCustomerEval,
  waitlistEntry = null,
  displayCurrency = 'USD',
  usdToEtbRate = DEFAULT_USD_TO_ETB_RATE,
  onGoToWaitlist,
  onOpenAdmin,
  onRefreshUser,
  onCancelOrder,
  onSelectProductForReview,
  onExploreClothes,
  onTrackOrder,
  onAccountDeleted,
  disableEscape = false,
}: AccountAuthModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AccountModalTab>(initialTab);
  const [authMethodTab, setAuthMethodTab] = useState<AuthMethodTab>('GOOGLE');
  const [emailMode, setEmailMode] = useState<'SIGNUP' | 'SIGNIN'>('SIGNUP');
  const [emailName, setEmailName] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [phoneConfirmResult, setPhoneConfirmResult] =
    useState<ConfirmationResult | null>(null);
  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [orderActionError, setOrderActionError] = useState<string | null>(null);
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [orderDateFilter, setOrderDateFilter] = useState('');
  const [showDeletePanel, setShowDeletePanel] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const passwordPolicyEvaluation = useMemo(
    () => evaluatePasswordPolicy(passwordInput, emailInput),
    [passwordInput, emailInput]
  );

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  const clearRecaptcha = () => {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // Ignore cleanup errors
      }
      recaptchaVerifierRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen || authMethodTab !== 'PHONE' || user) {
      clearRecaptcha();
    }
    return () => {
      clearRecaptcha();
    };
  }, [isOpen, authMethodTab, user]);

  const handleCopyCode = async (orderId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedOrderId(orderId);
      window.setTimeout(() => {
        setCopiedOrderId((prev) => (prev === orderId ? null : prev));
      }, 2000);
    } catch {
      setCopiedOrderId(null);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setErrorMessage(null);
      setNoticeMessage(null);
      setOrderActionError(null);
      setSubmitting(false);
      setPhoneConfirmResult(null);
      setOtpInput('');
      setOrderSearchQuery('');
      setOrderDateFilter('');
      setShowDeletePanel(false);
      setDeleteConfirmText('');
      setDeletingAccount(false);
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disableEscape) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, disableEscape]);

  const filteredOrders = useMemo(
    () => filterOrderHistory(orders, orderSearchQuery, orderDateFilter),
    [orders, orderSearchQuery, orderDateFilter]
  );

  if (!isOpen) return null;

  const handleGoogleSignUp = async () => {
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await signInWithPopup(auth, googleProvider);
      onClose();
    } catch (error) {
      setErrorMessage(getFriendlyAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!user || deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      return;
    }
    setDeletingAccount(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await deleteAccountOnBackend();
      await deleteAllUserFirestoreData(user.uid);
      await user.delete();
      onAccountDeleted?.();
      onClose();
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/requires-recent-login') {
        setErrorMessage(
          'Your order PII and profile records were erased. For security, sign out and sign back in once to complete deleting your Firebase login credential.'
        );
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Could not erase your account data right now. Please try again.'
        );
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleEmailPasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const fieldErrors = validateEmailPasswordInputs({
      email: emailInput,
      password: passwordInput,
      displayName: emailName,
      isSignUp: emailMode === 'SIGNUP',
    });
    const firstError =
      fieldErrors.displayName || fieldErrors.email || fieldErrors.password;
    if (firstError) {
      setErrorMessage(firstError);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      if (emailMode === 'SIGNUP') {
        const cred = await createUserWithEmailAndPassword(
          auth,
          emailInput.trim(),
          passwordInput
        );
        if (emailName.trim()) {
          await updateProfile(cred.user, { displayName: emailName.trim() });
        }
        await sendEmailVerification(cred.user);
        await onRefreshUser?.();
        setNoticeMessage(
          `Verification link sent to ${cred.user.email}. Click the link in your inbox, then tap "I Verified — Refresh".`
        );
      } else {
        const cred = await signInWithEmailAndPassword(
          auth,
          emailInput.trim(),
          passwordInput
        );
        await onRefreshUser?.();
        if (isVerifiedFirebaseUser(cred.user)) {
          onClose();
        } else {
          setNoticeMessage(
            'Your email address is not verified yet. Check your inbox or resend the verification email below.'
          );
        }
      }
    } catch (error) {
      setErrorMessage(getFriendlyAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendPhoneOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const phoneError = validatePhoneE164(phoneInput);
    if (phoneError) {
      setErrorMessage(phoneError);
      return;
    }

    const containerEl = recaptchaContainerRef.current;
    if (!containerEl) {
      setErrorMessage('Phone verification widget is not ready. Retry in a second.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      clearRecaptcha();
      const verifier = new RecaptchaVerifier(auth, containerEl, {
        size: 'invisible',
      });
      recaptchaVerifierRef.current = verifier;
      const normalized = normalizeE164Phone(phoneInput);
      const confirmation = await signInWithPhoneNumber(auth, normalized, verifier);
      setPhoneConfirmResult(confirmation);
      setNoticeMessage(`SMS verification code sent to ${normalized}.`);
    } catch (error) {
      clearRecaptcha();
      setErrorMessage(getFriendlyAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPhoneOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !phoneConfirmResult) return;

    const cleanCode = otpInput.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrorMessage('Enter the 6-digit SMS code sent to your phone.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await phoneConfirmResult.confirm(cleanCode);
      await onRefreshUser?.();
      clearRecaptcha();
      setPhoneConfirmResult(null);
      setOtpInput('');
      onClose();
    } catch (error) {
      setErrorMessage(getFriendlyAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendEmailVerification = async () => {
    if (!user || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await sendEmailVerification(user);
      setNoticeMessage(
        `Fresh Firebase verification email sent to ${user.email}.`
      );
    } catch (error) {
      setErrorMessage(getFriendlyAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    if (!user || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await user.reload();
      await onRefreshUser?.();
      if (auth.currentUser?.emailVerified) {
        setNoticeMessage('Email verified. Your Bernos member account is now unlocked.');
      } else {
        setErrorMessage(
          'Email is still marked unverified by Firebase. Click the verification link in your inbox first, then refresh.'
        );
      }
    } catch {
      setErrorMessage('Could not refresh Firebase verification status right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await signOut(auth);
      clearLocalGuestOrders();
      clearPersistedDeliverySelection();
      onClose();
    } catch {
      setErrorMessage('Could not sign out right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const displayName = getUserDisplayHandle(user);
  const secondaryContact = getUserSecondaryContact(user);
  const providerKind = getAuthProviderKind(user);
  const userIsVerified = isVerifiedFirebaseUser(user);
  const pendingEmailVerification = isPendingEmailVerification(user);
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const productById = new Map(products.map((item) => [item.id, item]));
  const modalWidthClass = user ? 'max-w-[660px]' : 'max-w-[540px]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-auth-modal-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[75] bg-[#101010]/75 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
    >
      <div
        className={`w-full ${modalWidthClass} max-h-[90vh] bg-[#F1F0EA] text-[#101010] border border-[#101010] shadow-2xl overflow-hidden my-auto flex flex-col`}
      >
        <div className="bg-[#101010] text-[#F1F0EA] px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00]">
              {user ? 'BERNOS MEMBER ACCOUNT' : 'MEMBER ACCESS / ORDERS & VIP'}
            </p>
            <h2
              id="account-auth-modal-heading"
              className="mt-1 font-display font-black text-[20px] sm:text-[24px] tracking-[-0.03em] leading-[1.05]"
            >
              {user ? 'ACCOUNT & ORDERS' : 'SIGN UP FOR MEMBER ACCESS'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer shrink-0"
          >
            <span>CLOSE</span>
            <X className="w-4 h-4" />
          </button>
        </div>

        {user && (
          <div
            role="tablist"
            aria-label="Member account sections"
            className="grid grid-cols-2 border-b border-[#101010]/20 bg-[#E8E7E0] shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'OVERVIEW'}
              onClick={() => setActiveTab('OVERVIEW')}
              className={`py-3 px-4 font-body text-[11px] sm:text-[12px] tracking-[0.04em] transition-colors cursor-pointer ${
                activeTab === 'OVERVIEW'
                  ? 'bg-[#F1F0EA] text-[#101010] font-bold border-b-2 border-[#101010]'
                  : 'text-[#101010]/65 hover:text-[#101010]'
              }`}
            >
              OVERVIEW
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ORDERS'}
              onClick={() => setActiveTab('ORDERS')}
              className={`py-3 px-4 font-body text-[11px] sm:text-[12px] tracking-[0.04em] transition-colors cursor-pointer tabular-nums ${
                activeTab === 'ORDERS'
                  ? 'bg-[#F1F0EA] text-[#101010] font-bold border-b-2 border-[#101010]'
                  : 'text-[#101010]/65 hover:text-[#101010]'
              }`}
            >
              ORDER HISTORY ({orders.length})
            </button>
          </div>
        )}

        <div className="p-5 sm:p-6 flex flex-col gap-5 overflow-y-auto flex-1">
          {user ? (
            activeTab === 'OVERVIEW' ? (
              <>
                {pendingEmailVerification && (
                  <div
                    role="status"
                    className="bg-[#101010] text-[#F1F0EA] border-2 border-[#C1FF00] p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle
                        className="w-4 h-4 text-[#C1FF00] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#C1FF00]">
                          FIREBASE EMAIL VERIFICATION PENDING
                        </p>
                        <p className="mt-1 font-body text-[12px] leading-[1.45] text-[#F1F0EA]/85">
                          Firebase sent a verification link to{' '}
                          <strong className="text-white">{user.email}</strong>.
                          Verify your email to unlock cloud orders, likes, reviews,
                          and VIP eligibility.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleCheckEmailVerified}
                        className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>I VERIFIED — REFRESH</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleResendEmailVerification}
                        className="border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3.5 py-2 font-body text-[11px] tracking-[0.03em] cursor-pointer disabled:opacity-50"
                      >
                        RESEND EMAIL LINK
                      </button>
                    </div>
                  </div>
                )}

                {noticeMessage && (
                  <p
                    role="status"
                    className="font-body text-[12px] text-[#101010] bg-[#C1FF00] border border-[#101010] px-3.5 py-2.5"
                  >
                    {noticeMessage}
                  </p>
                )}

                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 flex items-center gap-3.5">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={displayName}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 object-cover border border-[#101010] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 bg-[#101010] text-[#C1FF00] flex items-center justify-center font-display font-black text-[16px] shrink-0">
                      {initials || 'BM'}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display font-black text-[17px] tracking-[-0.02em] text-[#101010] truncate">
                        {displayName}
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                          userIsVerified
                            ? 'bg-[#101010] text-[#C1FF00]'
                            : 'bg-[#fee2e2] text-[#991b1b] border border-[#991b1b]/30'
                        }`}
                      >
                        <UserCheck className="w-3 h-3" aria-hidden="true" />
                        <span>
                          {!userIsVerified
                            ? 'UNVERIFIED EMAIL'
                            : providerKind === 'phone'
                              ? 'PHONE SMS VERIFIED'
                              : providerKind === 'password'
                                ? 'EMAIL VERIFIED'
                                : 'GOOGLE VERIFIED'}
                        </span>
                      </span>
                    </div>
                    {secondaryContact && (
                      <p className="mt-0.5 font-body text-[12px] text-[#101010]/70 truncate">
                        {secondaryContact}
                      </p>
                    )}
                  </div>
                </div>

                <div className="bg-[#F8F7F3] border border-[#101010]/15 p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/60">
                      ORDER HISTORY
                    </p>
                    <p className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010] tabular-nums">
                      {orders.length} {orders.length === 1 ? 'ORDER' : 'ORDERS'} PLACED
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ORDERS')}
                    className="inline-flex items-center gap-1.5 border border-[#101010] bg-transparent hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-4 py-2.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Package className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>VIEW ORDERS</span>
                  </button>
                </div>

                <Suspense
                  fallback={
                    <div className="bg-[#F8F7F3] border border-[#101010]/20 p-4 font-body text-[11px] text-[#101010]/65">
                      LOADING PURCHASE ANALYTICS...
                    </div>
                  }
                >
                  <LazyPurchaseTrendsSection
                    orders={orders}
                    displayCurrency={displayCurrency}
                    usdToEtbRate={usdToEtbRate}
                    onExploreClothes={
                      onExploreClothes
                        ? () => {
                            onClose();
                            onExploreClothes();
                          }
                        : undefined
                    }
                  />
                </Suspense>

                {topCustomerEval && (
                  <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#101010]">
                        {topCustomerEval.isEligible ? (
                          <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>VIP EXCLUSIVE STANDING</span>
                      </span>

                      <span
                        className={`px-2 py-0.5 font-body text-[10px] tracking-[0.04em] ${
                          waitlistEntry?.status === 'INVITED'
                            ? 'bg-[#C1FF00] text-[#101010] font-semibold'
                            : topCustomerEval.isEligible
                              ? 'bg-[#101010] text-[#C1FF00]'
                              : 'bg-white text-[#101010]/70 border border-[#101010]/20'
                        }`}
                      >
                        {waitlistEntry
                          ? waitlistEntry.status === 'INVITED'
                            ? 'INVITED'
                            : 'ON WAITLIST'
                          : topCustomerEval.isEligible
                            ? 'VIP ELIGIBLE'
                            : 'IN PROGRESS'}
                      </span>
                    </div>

                    <p className="font-body text-[12px] text-[#101010]/85 tabular-nums">
                      {topCustomerEval.summaryLine}
                    </p>

                    {!topCustomerEval.isEligible ? (
                      <p className="font-body text-[11px] text-[#101010]/70">
                        Unlock Exclusive Drops &amp; VIP Waitlist with{' '}
                        {TOP_CUSTOMER_MIN_ORDERS}+ orders, $
                        {TOP_CUSTOMER_MIN_SPENT}+ spent, or{' '}
                        {TOP_CUSTOMER_MIN_UNITS}+ pieces purchased.
                      </p>
                    ) : waitlistEntry ? (
                      <p className="font-body text-[11px] text-[#101010]/75">
                        Registered for{' '}
                        <strong>{waitlistEntry.preferredCategory}</strong> drops
                        · Size <strong>{waitlistEntry.preferredSize}</strong>.
                      </p>
                    ) : null}

                    {waitlistEntry?.status === 'INVITED' && (
                      <div className="bg-[#101010] text-[#F1F0EA] p-3 flex flex-col gap-2">
                        <p className="font-body text-[11px] font-semibold text-[#C1FF00]">
                          PRIORITY VIP INVITE ACTIVE — You are invited to shop current exclusive releases.
                        </p>
                        {onExploreClothes && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onExploreClothes();
                            }}
                            className="self-start bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer"
                          >
                            EXPLORE EXCLUSIVE DROPS
                          </button>
                        )}
                      </div>
                    )}

                    {onGoToWaitlist && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onGoToWaitlist();
                        }}
                        className="self-start bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-3.5 py-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer"
                      >
                        {waitlistEntry
                          ? 'MANAGE WAITLIST STATUS'
                          : topCustomerEval.isEligible
                            ? 'JOIN EXCLUSIVE WAITLIST'
                            : 'VIEW WAITLIST PROGRESS'}
                      </button>
                    )}
                  </div>
                )}

                {isAdmin && onOpenAdmin && (
                  <div className="bg-[#101010] text-[#F1F0EA] p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
                        {isRootAdmin && isAdminManager
                          ? 'BERNOS ROOT ADMIN STUDIO · ALL BRANCHES'
                          : isAdminManager
                            ? `BERNOS BRANCH ADMIN STUDIO${branchLabel ? ` · ${branchLabel}` : ''}`
                            : `BERNOS TEAM PORTAL${branchLabel ? ` · ${branchLabel}` : ''}`}
                      </p>
                      <p className="mt-0.5 font-body text-[12px] text-[#F1F0EA]/80">
                        {isRootAdmin && isAdminManager
                          ? 'Global root authority over shop locations, branch admins, catalog, revenue & all-branch dispatch.'
                          : isAdminManager
                            ? 'Manage your branch team, orders, dispatch, catalog garments, pricing & VIP waitlist.'
                            : 'Verify customer QR passes, manage branch active order handoffs & adjust SKU stock.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAdmin();
                      }}
                      className="bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3.5 py-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isRootAdmin && isAdminManager
                        ? 'ROOT ADMIN'
                        : isAdminManager
                          ? 'BRANCH ADMIN'
                          : 'TEAM PORTAL'}
                    </button>
                  </div>
                )}

                {errorMessage && (
                  <p
                    role="alert"
                    className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                  >
                    {errorMessage}
                  </p>
                )}

                <button
                  type="button"
                  disabled={submitting || deletingAccount}
                  onClick={handleSignOut}
                  className="w-full inline-flex items-center justify-center gap-2 border border-[#101010] hover:bg-[#101010] hover:text-[#F1F0EA] py-3 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'SIGNING OUT...' : 'SIGN OUT'}</span>
                </button>

                <div className="border border-[#991b1b]/35 bg-[#fee2e2]/35 p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#991b1b]">
                        PRIVACY &amp; DATA ERASURE
                      </p>
                      <p className="font-body text-[11.5px] text-[#101010]/80">
                        Erase your profile, saved fits, waitlist entry, and anonymize past order PII.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDeletePanel((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 border border-[#991b1b] text-[#991b1b] hover:bg-[#991b1b] hover:text-white px-3 py-1.5 font-body text-[10.5px] tracking-[0.03em] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{showDeletePanel ? 'CANCEL' : 'DELETE ACCOUNT'}</span>
                    </button>
                  </div>

                  {showDeletePanel && (
                    <div className="border-t border-[#991b1b]/20 pt-3 flex flex-col gap-2.5">
                      <label
                        htmlFor="delete-account-confirm"
                        className="font-body text-[11px] font-semibold text-[#101010]"
                      >
                        Type <span className="font-mono text-[#991b1b]">DELETE</span> to permanently erase your account and personal records:
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="delete-account-confirm"
                          type="text"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          placeholder="Type DELETE"
                          className="flex-1 bg-white border border-[#991b1b]/45 focus:border-[#991b1b] px-3 py-2 font-body text-[12px] text-[#101010] outline-none"
                        />
                        <button
                          type="button"
                          disabled={
                            deletingAccount ||
                            deleteConfirmText.trim().toUpperCase() !== 'DELETE'
                          }
                          onClick={() => void handleDeleteAccount()}
                          className="bg-[#991b1b] hover:bg-[#7f1d1d] disabled:opacity-45 text-white px-4 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          {deletingAccount
                            ? 'ERASING DATA...'
                            : 'PERMANENTLY DELETE'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-4">
                {orders.length === 0 ? (
                  <div className="bg-[#E8E7E0] border border-[#101010]/15 p-6 flex flex-col items-start gap-4">
                    <div className="w-10 h-10 bg-[#101010] text-[#C1FF00] flex items-center justify-center">
                      <Package className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
                        NO ORDERS RECORDED YET.
                      </p>
                      <p className="mt-1.5 font-body text-[13px] leading-[1.5] text-[#101010]/75 max-w-[44ch]">
                        Orders placed while signed in appear here automatically with fulfillment status and quick 5-star review links for every garment.
                      </p>
                    </div>
                    {onExploreClothes && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onExploreClothes();
                        }}
                        className="bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-5 py-2.5 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer"
                      >
                        EXPLORE CLOTHES
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <OrderHistorySearchBar
                      inputIdPrefix="account"
                      searchQuery={orderSearchQuery}
                      onSearchQueryChange={setOrderSearchQuery}
                      dateFilter={orderDateFilter}
                      onDateFilterChange={setOrderDateFilter}
                      totalCount={orders.length}
                      filteredCount={filteredOrders.length}
                    />
                    {filteredOrders.length === 0 ? (
                      <div className="bg-[#E8E7E0] border border-[#101010]/15 p-5 flex flex-col items-start gap-3">
                        <p className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                          NO MATCHING ORDERS FOUND
                        </p>
                        <p className="font-body text-[12px] text-[#101010]/75">
                          No orders matched that product name or order date. Try another garment keyword or clear your filters.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setOrderSearchQuery('');
                            setOrderDateFilter('');
                          }}
                          className="bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-4 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer"
                        >
                          RESET SEARCH
                        </button>
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-4">
                        {filteredOrders.map((order) => (
                          <li
                            key={order.id}
                            className="bg-[#F8F7F3] border border-[#101010]/20 p-4 sm:p-5 flex flex-col gap-3.5"
                          >
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#101010]/15 pb-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-display font-black text-[16px] tracking-[-0.02em] text-[#101010] tabular-nums">
                                ORDER #{order.orderNumber}
                              </span>
                              <span
                                className={`px-2 py-0.5 font-body text-[10px] tracking-[0.04em] ${getOrderStatusBadgeClass(order.status)}`}
                              >
                                {formatOrderStatusLabel(order.status)}
                              </span>
                            </div>
                            <p className="mt-1 font-body text-[11px] tracking-[0.03em] text-[#101010]/65">
                              {formatShortTimestamp(order.createdAtMs)} ·{' '}
                              {order.itemCount}{' '}
                              {order.itemCount === 1 ? 'PIECE' : 'PIECES'}
                            </p>
                          </div>

                          <div className="text-right">
                            <p className="font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                              {order.paymentStatus === 'PAID'
                                ? 'GOODS PAID'
                                : order.paymentMethod === 'PAY_AT_PICKUP'
                                  ? 'DUE AT PICK UP'
                                  : 'GOODS TOTAL (TO BERNOS)'}
                            </p>
                            <p className="font-display font-black text-[17px] tracking-[-0.02em] text-[#101010] tabular-nums">
                              {formatCurrency(order.total, displayCurrency, usdToEtbRate)}
                            </p>
                            {order.fulfillmentType === 'DELIVERY' &&
                              typeof order.driverDeliveryFee === 'number' &&
                              order.driverDeliveryFee > 0 && (
                                <p className="font-body text-[10px] tracking-[0.03em] text-[#101010]/70 tabular-nums">
                                  + {formatCurrency(order.driverDeliveryFee, displayCurrency, usdToEtbRate)} TO DRIVER ({order.deliveryDistanceKm ?? 0} KM)
                                </p>
                              )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#101010]/15 px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em]">
                              {order.fulfillmentType === 'PICKUP'
                                ? `STUDIO PICK UP · ${formatPaymentMethodLabel(order.paymentMethod, order.paymentStatus)}`
                                : typeof order.driverDeliveryFee === 'number' &&
                                    order.driverDeliveryFee > 0
                                  ? `DELIVERY (${order.deliveryDistanceKm ?? 0} KM) · ${formatCurrency(order.driverDeliveryFee, displayCurrency, usdToEtbRate)} TO DRIVER`
                                  : 'DELIVERY · DRIVER FEE PAID BY CUSTOMER'}
                            </span>
                            {order.paymentMethod === 'PAYPAL_BRAINTREE' && (
                              <span
                                className={`px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em] ${
                                  order.paymentStatus === 'PAID'
                                    ? 'bg-[#C1FF00] text-[#101010] border border-[#101010]'
                                    : 'bg-[#E8E7E0] text-[#101010] border border-[#101010]/30'
                                }`}
                              >
                                {formatPaymentMethodLabel(
                                  order.paymentMethod,
                                  order.paymentStatus
                                )}
                              </span>
                            )}
                            {order.verificationCode && (
                              <span className="font-body text-[12px] font-semibold tracking-[0.05em] text-[#101010] tabular-nums">
                                CODE: {order.verificationCode}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {order.verificationCode && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyCode(
                                      order.id,
                                      order.verificationCode
                                    )
                                  }
                                  className="inline-flex items-center gap-1 border border-[#101010]/25 hover:border-[#101010] px-2 py-1 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
                                >
                                  {copiedOrderId === order.id ? (
                                    <>
                                      <Check
                                        className="w-3 h-3"
                                        aria-hidden="true"
                                      />
                                      <span>COPIED</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy
                                        className="w-3 h-3"
                                        aria-hidden="true"
                                      />
                                      <span>COPY CODE</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyCode(
                                      `${order.id}-both`,
                                      formatOrderCredentialsText(
                                        order.orderNumber,
                                        order.verificationCode
                                      )
                                    )
                                  }
                                  className="inline-flex items-center gap-1 border border-[#101010]/25 hover:border-[#101010] px-2 py-1 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
                                >
                                  {copiedOrderId === `${order.id}-both` ? (
                                    <>
                                      <Check
                                        className="w-3 h-3"
                                        aria-hidden="true"
                                      />
                                      <span>COPIED BOTH</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy
                                        className="w-3 h-3"
                                        aria-hidden="true"
                                      />
                                      <span>COPY BOTH</span>
                                    </>
                                  )}
                                </button>
                              </>
                            )}
                            {onTrackOrder && order.verificationCode && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onTrackOrder(
                                    order.orderNumber,
                                    order.verificationCode
                                  );
                                }}
                                className="bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer"
                              >
                                TRACK LIVE
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-body text-[12px] text-[#101010]/75">
                              {order.fulfillmentType === 'PICKUP'
                                ? 'PICK UP AT: '
                                : 'SHIPPING TO: '}
                              {order.shippingAddress}
                              {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                            </p>
                            {order.deliveryNote && (
                              <p className="mt-1 font-body text-[11px] text-[#101010]/70">
                                NOTE: {order.deliveryNote}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {order.deliveryCoordinates && (
                              <a
                                href={buildGoogleMapsPinUrl(order.deliveryCoordinates)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={formatCoordinatesShort(order.deliveryCoordinates)}
                                className="font-body text-[10.5px] font-semibold tracking-[0.03em] text-[#101010] underline underline-offset-4 hover:text-[#101010]/70 whitespace-nowrap"
                              >
                                VIEW DROP PIN
                              </a>
                            )}
                            {onCancelOrder &&
                              order.status !== 'CANCELLED' &&
                              order.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  disabled={cancellingOrderId === order.id}
                                  onClick={async () => {
                                    setCancellingOrderId(order.id);
                                    setOrderActionError(null);
                                    try {
                                      await onCancelOrder(order);
                                    } catch (err) {
                                      setOrderActionError(
                                        err instanceof Error
                                          ? err.message
                                          : 'Could not cancel this order right now.'
                                      );
                                    } finally {
                                      setCancellingOrderId(null);
                                    }
                                  }}
                                  className="border border-[#991b1b]/45 hover:bg-[#991b1b] hover:text-white text-[#991b1b] px-2.5 py-1 font-body text-[10px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  {cancellingOrderId === order.id
                                    ? 'CANCELLING...'
                                    : 'CANCEL ORDER'}
                                </button>
                              )}
                          </div>
                        </div>

                        {orderActionError && cancellingOrderId === null && (
                          <p
                            role="alert"
                            className="font-body text-[11px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-2.5 py-1.5"
                          >
                            {orderActionError}
                          </p>
                        )}

                        {order.verificationCode && (
                          <OrderQrPassCard
                            orderNumber={order.orderNumber}
                            verificationCode={order.verificationCode}
                            fulfillmentType={order.fulfillmentType}
                            collapsible={true}
                            defaultExpanded={
                              order.status !== 'COMPLETED' &&
                              order.status !== 'CANCELLED'
                            }
                            compact={true}
                          />
                        )}

                        <ul className="divide-y divide-[#101010]/10 border-t border-[#101010]/10">
                          {order.items.map((item, idx) => {
                            const matchedProduct = productById.get(item.productId);
                            return (
                              <li
                                key={`${order.id}-${item.productId}-${item.size}-${idx}`}
                                className="py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  {matchedProduct && onSelectProductForReview ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        onSelectProductForReview(matchedProduct);
                                      }}
                                      className="font-body text-[13px] tracking-[0.02em] text-[#101010] hover:underline underline-offset-4 text-left cursor-pointer"
                                    >
                                      {item.name}
                                    </button>
                                  ) : (
                                    <p className="font-body text-[13px] tracking-[0.02em] text-[#101010]">
                                      {item.name}
                                    </p>
                                  )}
                                  <p className="font-body text-[11px] text-[#101010]/60 tabular-nums">
                                    {item.sku} · SIZE {item.size} · QTY{' '}
                                    {item.quantity} ·{' '}
                                    {formatCurrency(item.lineTotal, displayCurrency, usdToEtbRate)}
                                  </p>
                                </div>

                                {matchedProduct && onSelectProductForReview ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onSelectProductForReview(matchedProduct);
                                    }}
                                    className="inline-flex items-center gap-1.5 border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <Star className="w-3 h-3" aria-hidden="true" />
                                    <span>RATE &amp; REVIEW</span>
                                  </button>
                                ) : (
                                  <span className="font-body text-[10px] tracking-[0.03em] text-[#101010]/50">
                                    ARCHIVED ITEM
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <p className="font-body text-[13px] leading-[1.5] text-[#101010]/85">
                  Verify once with Google, standard Email &amp; Password (Firebase verification link), or Phone SMS OTP to track orders, post reviews, and unlock VIP member drops.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Choose verification method"
                className="grid grid-cols-3 border border-[#101010] bg-[#E8E7E0]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMethodTab === 'GOOGLE'}
                  onClick={() => {
                    setAuthMethodTab('GOOGLE');
                    setErrorMessage(null);
                    setNoticeMessage(null);
                  }}
                  className={`py-2.5 px-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer ${
                    authMethodTab === 'GOOGLE'
                      ? 'bg-[#101010] text-[#C1FF00] font-semibold'
                      : 'text-[#101010] hover:bg-white/60'
                  }`}
                >
                  GOOGLE
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMethodTab === 'EMAIL'}
                  onClick={() => {
                    setAuthMethodTab('EMAIL');
                    setErrorMessage(null);
                    setNoticeMessage(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 border-l border-[#101010]/20 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer ${
                    authMethodTab === 'EMAIL'
                      ? 'bg-[#101010] text-[#C1FF00] font-semibold'
                      : 'text-[#101010] hover:bg-white/60'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>EMAIL</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMethodTab === 'PHONE'}
                  onClick={() => {
                    setAuthMethodTab('PHONE');
                    setErrorMessage(null);
                    setNoticeMessage(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 border-l border-[#101010]/20 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer ${
                    authMethodTab === 'PHONE'
                      ? 'bg-[#101010] text-[#C1FF00] font-semibold'
                      : 'text-[#101010] hover:bg-white/60'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>PHONE SMS</span>
                </button>
              </div>

              {noticeMessage && (
                <p
                  role="status"
                  className="font-body text-[12px] text-[#101010] bg-[#C1FF00] border border-[#101010] px-3.5 py-2.5"
                >
                  {noticeMessage}
                </p>
              )}

              {errorMessage && (
                <p
                  role="alert"
                  className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                >
                  {errorMessage}
                </p>
              )}

              {authMethodTab === 'GOOGLE' && (
                <div className="flex flex-col gap-4">
                  <ul className="bg-[#E8E7E0] border border-[#101010]/15 divide-y divide-[#101010]/10">
                    <li className="px-4 py-3 flex items-start gap-2.5">
                      <Check
                        className="w-4 h-4 text-[#101010] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="font-body text-[12px] text-[#101010]/85">
                        Unlock priority VIP waitlist access and exclusive garment releases.
                      </span>
                    </li>
                    <li className="px-4 py-3 flex items-start gap-2.5">
                      <Check
                        className="w-4 h-4 text-[#101010] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="font-body text-[12px] text-[#101010]/85">
                        Track live orders, cancel &amp; restock, and post 5-star reviews.
                      </span>
                    </li>
                    <li className="px-4 py-3 flex items-start gap-2.5">
                      <ShieldCheck
                        className="w-4 h-4 text-[#101010] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="font-body text-[12px] text-[#101010]/85">
                        Instant Firebase identity verification — zero extra passwords.
                      </span>
                    </li>
                  </ul>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogleSignUp}
                    className="w-full bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {submitting
                      ? 'CONNECTING GOOGLE...'
                      : 'SIGN UP / CONTINUE WITH GOOGLE'}
                  </button>
                </div>
              )}

              {authMethodTab === 'EMAIL' && (
                <form
                  onSubmit={handleEmailPasswordSubmit}
                  noValidate
                  className="bg-[#E8E7E0] border border-[#101010]/20 p-4 flex flex-col gap-3.5"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('SIGNUP');
                        setErrorMessage(null);
                      }}
                      className={`py-2 px-3 border font-body text-[11px] tracking-[0.03em] cursor-pointer ${
                        emailMode === 'SIGNUP'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010]'
                      }`}
                    >
                      CREATE ACCOUNT
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('SIGNIN');
                        setErrorMessage(null);
                      }}
                      className={`py-2 px-3 border font-body text-[11px] tracking-[0.03em] cursor-pointer ${
                        emailMode === 'SIGNIN'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010]'
                      }`}
                    >
                      SIGN IN
                    </button>
                  </div>

                  {emailMode === 'SIGNUP' && (
                    <div>
                      <label
                        htmlFor="auth-email-name"
                        className="block font-body text-[11px] tracking-[0.03em] text-[#101010] mb-1"
                      >
                        FULL NAME
                      </label>
                      <input
                        id="auth-email-name"
                        type="text"
                        value={emailName}
                        onChange={(e) => setEmailName(e.target.value)}
                        placeholder="Alex Mercer"
                        className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-email-address"
                      className="block font-body text-[11px] tracking-[0.03em] text-[#101010] mb-1"
                    >
                      EMAIL ADDRESS
                    </label>
                    <input
                      id="auth-email-address"
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="member@domain.com"
                      className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="auth-email-password"
                      className="block font-body text-[11px] tracking-[0.03em] text-[#101010] mb-1"
                    >
                      {emailMode === 'SIGNUP'
                        ? 'CREATE STRONG PASSWORD (10+ CHARS)'
                        : 'PASSWORD'}
                    </label>
                    <div className="relative">
                      <input
                        id="auth-email-password"
                        type={showEmailPassword ? 'text' : 'password'}
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder={
                          emailMode === 'SIGNUP'
                            ? 'Min 10 chars, A-Z, a-z, 0-9, symbol'
                            : '••••••••'
                        }
                        className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white pl-3 pr-10 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowEmailPassword((prev) => !prev)}
                        aria-label={
                          showEmailPassword ? 'Hide password' : 'Show password'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#101010]/65 hover:text-[#101010] cursor-pointer"
                      >
                        {showEmailPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {emailMode === 'SIGNUP' && (
                    <PasswordRulesChecklist
                      evaluation={passwordPolicyEvaluation}
                      password={passwordInput}
                    />
                  )}

                  <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
                    {emailMode === 'SIGNUP'
                      ? 'Firebase will email a verification link immediately after sign-up to activate your account.'
                      : 'Sign in with your verified email & password.'}
                  </p>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {submitting
                      ? 'PROCESSING...'
                      : emailMode === 'SIGNUP'
                        ? 'CREATE ACCOUNT & SEND VERIFY LINK'
                        : 'SIGN IN WITH EMAIL'}
                  </button>
                </form>
              )}

              {authMethodTab === 'PHONE' && (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 flex flex-col gap-3.5">
                  <div ref={recaptchaContainerRef} id="firebase-phone-recaptcha" />
                  {!phoneConfirmResult ? (
                    <form
                      onSubmit={handleSendPhoneOtp}
                      noValidate
                      className="flex flex-col gap-3"
                    >
                      <div>
                        <label
                          htmlFor="auth-phone-number"
                          className="block font-body text-[11px] tracking-[0.03em] text-[#101010] mb-1"
                        >
                          MOBILE NUMBER (WITH COUNTRY CODE)
                        </label>
                        <input
                          id="auth-phone-number"
                          type="tel"
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value)}
                          placeholder="+44 7700 900077"
                          className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                        />
                      </div>
                      <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
                        Firebase Phone Auth sends a one-time 6-digit SMS code to verify your mobile number.
                      </p>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {submitting ? 'SENDING SMS...' : 'SEND SMS VERIFICATION CODE'}
                      </button>
                    </form>
                  ) : (
                    <form
                      onSubmit={handleConfirmPhoneOtp}
                      noValidate
                      className="flex flex-col gap-3"
                    >
                      <div>
                        <label
                          htmlFor="auth-phone-otp"
                          className="block font-body text-[11px] tracking-[0.03em] text-[#101010] mb-1"
                        >
                          ENTER 6-DIGIT SMS CODE
                        </label>
                        <input
                          id="auth-phone-otp"
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={otpInput}
                          onChange={(e) =>
                            setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder="123456"
                          className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3 py-2.5 font-display font-black text-[18px] tracking-[0.2em] text-[#101010] outline-none tabular-nums"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="submit"
                          disabled={submitting}
                          className="flex-1 bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] py-3 px-4 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {submitting ? 'VERIFYING...' : 'CONFIRM CODE'}
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setPhoneConfirmResult(null);
                            setOtpInput('');
                            setNoticeMessage(null);
                            setErrorMessage(null);
                          }}
                          className="border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#F1F0EA] px-4 py-3 font-body text-[11px] tracking-[0.03em] cursor-pointer"
                        >
                          CHANGE NUMBER
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

